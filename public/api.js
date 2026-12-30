/**
 * 화면이 쓰는 데이터 창구. 입력 검증 → 저장 → 자산 현황 조립을 잇는다.
 *
 * 한 사람이 쓰는 앱이라 데이터가 적다. 그래서 화면마다 따로 조회하지 않고
 * 전체를 한 번에 읽어 자산 현황(snapshot) 하나로 만든다.
 */

import { BASE_CURRENCY } from "./core/currency.js";
import { dec } from "./core/decimal.js";
import { ApiError } from "./core/errors.js";
import { buildSnapshot } from "./core/snapshot.js";
import { normalizeAccount, normalizeHolding, normalizeInvestment } from "./core/validate.js";
import { fetchPremiums, fetchQuotes, fetchRates, searchAssets } from "./quotes.js";
import { currentUser, insert, remove, rpc, select, signIn, signOut, update } from "./supabase.js";

const byId = (id) => ({ id: `eq.${id}` });

export const api = {
  currentUser,
  signIn,
  signOut,
  searchAssets,
  loadPremiums: fetchPremiums,

  async loadSnapshot() {
    // NUMERIC 을 JSON 숫자로 받으면 부동소수점을 거치므로 문자열로 바꿔 받는다.
    const [accounts, holdings, investments, classes, rebuys, rankings, history, cashFlows] = await Promise.all([
      select("pia_accounts", { select: "*", order: "id" }),
      select("pia_holdings", {
        select:
          "id,account_id,asset_class_id,is_buy_target,is_excluded,kind,name,symbol,currency," +
          "quantity::text,price::text,price_updated_at,average_cost::text,is_gain_taxed",
        order: "kind.desc,id",
      }),
      select("pia_investments", {
        select: "id,name,kind,warning_pct::text,warning_above_pct::text,caution_pct::text,caution_above_pct::text,cash_limit_pct::text,rank_shift_pct::text",
        order: "id",
      }),
      select("pia_asset_classes", {
        select: "id,investment_id,name,target_ratio::text,expected_return,rank_role",
        order: "position,id",
      }),
      select("pia_rebuys", {
        select: "holding_id,held_quantity::text,sell_quantity::text,planned_on,sold_on,bought_on,is_notified",
        order: "holding_id",
      }),
      select("pia_rankings", { select: "month,leader,laggard,details", order: "month.desc", limit: "1" }),
      optional("pia_daily_history", []),
      optional("pia_cash_flows", null),
    ]);
    const rates = await loadRates(holdings.map((holding) => holding.currency));
    return buildSnapshot({ accounts, holdings, investments, classes, rebuys, rankings, history, cashFlows }, rates);
  },

  /** 거래내역 한 쪽. 최근 것부터 준다. */
  async loadTransactions(accountId, offset, limit) {
    const rows = await select("pia_transactions", {
      select: "date,flow,remark,name,currency,quantity::text,amount::text",
      account_id: `eq.${accountId}`,
      order: "date.desc,number.desc,id.desc",
      limit: String(limit),
      offset: String(offset),
    });
    return rows.map((row) => ({
      ...row,
      quantity: row.quantity === null ? null : dec(row.quantity),
      amount: dec(row.amount),
    }));
  },

  /** 종목 하나의 현재가. 시세가 없으면 null. */
  async getQuote(symbol) {
    return (await fetchQuotes([symbol])).get(symbol) ?? null;
  },

  /** 시세를 받아 저장한다. @returns {Promise<number>} 새로 받은 종목 수 */
  async refreshPrices(symbols) {
    const quotes = [...(await fetchQuotes(symbols)).values()];
    const now = new Date().toISOString();
    await Promise.all(
      quotes.map((quote) =>
        // 통화가 다르면 다른 종목이거나 잘못 입력한 것이다. 단가를 덮어쓰지 않는다.
        update(
          "pia_holdings",
          { symbol: `eq.${quote.symbol}`, currency: `eq.${quote.currency}` },
          { price: quote.price, price_updated_at: now, ...taxednessOf(quote) },
        ),
      ),
    );
    return quotes.length;
  },

  async saveAccount(id, input) {
    const { openedOn, isaType, ...account } = normalizeAccount(input);
    const row = { ...account, opened_on: openedOn, isa_type: isaType };
    const [saved] = id ? await update("pia_accounts", byId(id), row) : await insert("pia_accounts", [row]);
    return found(saved).id;
  },

  async deleteAccount(id) {
    await remove("pia_accounts", byId(id));
  },

  /** pricedAt 은 단가를 시세에서 가져온 시각이다. 직접 입력한 단가면 비운다. */
  async addHolding(accountId, input, pricedAt = null) {
    const row = normalizeHolding(input);
    await insert("pia_holdings", [{ ...row, account_id: accountId, price_updated_at: pricedAt }]);
  },

  async updateHolding(id, input, pricedAt = null) {
    const { name, symbol, currency, quantity, price } = normalizeHolding(input);
    const patch = { name, symbol, currency, quantity, price, price_updated_at: pricedAt };
    found((await update("pia_holdings", byId(id), patch))[0]);
  },

  async deleteHolding(id) {
    await remove("pia_holdings", byId(id));
  },

  /** 투자에 등록한 계좌의 자산을 자산군에 넣거나 투자에서 제외한다. */
  async assignHolding(id, { assetClassId, isBuyTarget, isExcluded }) {
    const patch = { asset_class_id: assetClassId, is_buy_target: isBuyTarget, is_excluded: isExcluded };
    found((await update("pia_holdings", byId(id), patch))[0]);
  },

  async saveInvestment(id, input) {
    const { name, kind, accountIds, warningPct, cautionPct, cashLimitPct, rankShiftPct, classes } = normalizeInvestment(input);
    return rpc("pia_save_investment", {
      p_id: id,
      p_name: name,
      p_kind: kind,
      p_account_ids: accountIds,
      p_warning_pct: warningPct.below,
      p_warning_above_pct: warningPct.above,
      p_caution_pct: cautionPct.below,
      p_caution_above_pct: cautionPct.above,
      p_cash_limit_pct: cashLimitPct,
      p_rank_shift_pct: rankShiftPct,
      p_classes: classes.map((row) => ({
        id: row.id,
        name: row.name,
        target_ratio: row.targetRatio,
        expected_return: row.expectedReturn,
        rank_role: row.rankRole,
      })),
    });
  },

  async deleteInvestment(id) {
    await remove("pia_investments", byId(id));
  },

  /** 절세를 위해 팔았다가 다시 살 종목을 적어 둔다. 앞서 끝난 기록은 지운다. */
  async planRebuys(sales) {
    await this.cancelRebuys();
    await insert(
      "pia_rebuys",
      sales.map(({ holdingId, heldQuantity, quantity }) => ({
        holding_id: holdingId,
        held_quantity: heldQuantity.toString(),
        sell_quantity: quantity.toString(),
      })),
    );
  },

  async cancelRebuys() {
    await remove("pia_rebuys", { holding_id: "not.is.null" });
  },
};

/** 과세 여부를 모르는 응답이면 이미 저장한 값을 지우지 않는다. */
function taxednessOf({ is_gain_taxed: isGainTaxed = null }) {
  return isGainTaxed === null ? {} : { is_gain_taxed: isGainTaxed };
}

/** 환율 조회가 실패해도 화면은 떠야 한다. 빠진 통화는 자산 현황이 '알 수 없음' 으로 다룬다. */
async function loadRates(currencies) {
  try {
    return await fetchRates(currencies);
  } catch {
    return new Map([[BASE_CURRENCY, dec("1")]]);
  }
}

/** 추이나 입출금을 읽지 못해도 현재 자산은 보여야 한다. */
async function optional(name, fallback) {
  try {
    return await rpc(name);
  } catch {
    return fallback;
  }
}

function found(row) {
  if (!row) throw new ApiError(404, "이미 삭제되었거나 찾을 수 없는 항목입니다.");
  return row;
}
