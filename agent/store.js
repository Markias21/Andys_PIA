/** 실행기가 쓰는 Supabase 창구. 웹앱과 같은 계정으로 로그인하므로 RLS 가 그대로 적용된다. */

import { api } from "../public/api.js";
import { dec } from "../public/core/decimal.js";
import { roundMoney } from "../public/core/rebalance.js";
import { fetchCloses, fetchPastRates } from "../public/quotes.js";
import { callFunction, currentUser, insert, rpc, select, signIn, update } from "../public/supabase.js";

export { isConfigured } from "../public/supabase.js";

const byId = (id) => ({ id: `eq.${id}` });

export const store = {
  loadSnapshot: api.loadSnapshot,
  refreshPrices: api.refreshPrices,
  searchAssets: api.searchAssets,
  loadCloses: fetchCloses,
  loadPastRates: fetchPastRates,

  signIn: ({ email, password }) => signIn(email, password),

  /** 오래 켜 두면 세션이 끊길 수 있다. 거부된 경우에만 다시 로그인한다. */
  async keepSignedIn(login) {
    if ((await currentUser()) === null) await signIn(login.email, login.password);
  },

  /** @param {{name: string, broker: string, kind: string, tail: string}} account */
  async createAccount({ tail, ...account }) {
    await insert("pia_accounts", [{ ...account, account_tail: tail }]);
  },

  async linkAccount(id, tail) {
    await update("pia_accounts", byId(id), { account_tail: tail });
  },

  async applySync(accountId, { updates, inserts }) {
    await rpc("pia_apply_sync", { p_account_id: accountId, p_updates: updates, p_inserts: inserts });
  },

  async applyTransactions(accountId, from, to, transactions) {
    const rows = transactions.map(({ tradedOn, ...row }) => ({ ...row, traded_on: tradedOn }));
    await rpc("pia_apply_transactions", { p_account_id: accountId, p_from: from, p_to: to, p_rows: rows });
  },

  async saveOverseasGain(accountId, { year, amount }) {
    await update("pia_accounts", byId(accountId), {
      overseas_gain_year: year,
      overseas_gain: roundMoney(amount),
    });
  },

  async reportSyncError(accountId, message) {
    await update("pia_accounts", byId(accountId), { sync_error: message });
  },

  /** 이미 확정된 날은 추정값으로 바뀌지 않는다. */
  async recordDaily(rows) {
    await rpc("pia_record_daily", {
      p_rows: rows.map(({ accountId, date, value, isEstimate, balance }) => ({
        account_id: accountId,
        date,
        value,
        is_estimate: isEstimate,
        balance,
      })),
    });
  },

  /** @returns {Promise<Map<string, import("./reconstruct.js").Balance | null>>} 날짜별 잔고 */
  async loadBalances(accountId, dates) {
    const rows = await select("pia_daily_snapshots", {
      select: "date,balance",
      account_id: `eq.${accountId}`,
      date: `in.(${dates})`,
    });
    return new Map(rows.map(({ date, balance }) => [date, balance]));
  },

  /** 거래가 많아 PostgREST 의 행 제한에 잘리면 잔고와 맞지 않아 확정하지 않게 된다. */
  async loadLedger(accountId, since) {
    const rows = await select("pia_transactions", {
      select: "date,number,traded_on,flow,symbol,currency,quantity::text,amount::text",
      account_id: `eq.${accountId}`,
      date: `gte.${since}`,
      order: "date,number",
    });
    return rows.map(({ traded_on: tradedOn, quantity, amount, ...row }) => ({
      ...row,
      tradedOn,
      quantity: quantity === null ? null : dec(quantity),
      amount: dec(amount),
    }));
  },

  /** 실행기가 꺼진 동안 추정값을 남길 예약 작업이 서버 함수의 주소를 알게 한다. */
  async prepareServer() {
    await callFunction("pia-notify");
  },
};
