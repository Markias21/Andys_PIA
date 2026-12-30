/**
 * 저장소에서 읽은 행을 화면과 실행기가 쓰는 자산 현황으로 조립한다.
 *
 * 평가액은 모두 원화다. 환율을 모르는 자산은 0 으로 치지 않고 평가액을 null 로 두며,
 * 그 자산이 든 계좌와 투자의 합계도 null 이 된다. 그래야 틀린 비중으로 거래를 권하지 않는다.
 */

import { TAX_SHELTERED_KINDS } from "./accounts.js";
import { BASE_CURRENCY } from "./currency.js";
import { koreanDate, lastMonth, newYorkDate } from "./dates.js";
import { ZERO, compare, dec, divide, isZero, multiply, sum } from "./decimal.js";
import { buildOrderPlan } from "./orderPlan.js";
import { guessExpectedReturn, shelterOrder } from "./placement.js";
import { tiltTargets } from "./ranking.js";
import { buildRebalancePlan, holdingValue, roundRatio } from "./rebalance.js";
import { isAwaitingRebuy, rebuyItems } from "./rebuys.js";
import { taxStatus } from "./tax.js";

const STALE_PRICE_MS = 10 * 60 * 1000;
const LEVELS = ["ok", "caution", "warning"];
const HUNDRED = dec("100");
const RATIO_SCALE = 2;

/**
 * @param {{accounts: object[], holdings: object[], investments: object[], classes: object[],
 *          history: [string, number, string, boolean][],
 *          cashFlows: [string, number, string, string, string, string][] | null, rebuys: object[],
 *          rankings: {month: string, leader: string, laggard: string, details: object}[]}} rows
 *        DB 행. 숫자 컬럼은 십진 문자열이다. history 는 [날짜, 계좌 id, 평가액, 추정 여부] 이며 날짜순이다.
 *        cashFlows 는 [날짜, 계좌 id, 구분, 적요, 통화, 금액] 이고, 읽지 못했으면 null 이다.
 * @param {Map<string, import("./decimal.js").Dec>} rates 통화 1단위당 원화
 * @param {string} today 한국 날짜. 세금은 해마다 새로 계산한다.
 * @param {string} usToday 미국 동부 날짜. 절세를 위해 판 종목을 다시 살 수 있는 날인지 가린다.
 */
export function buildSnapshot(rows, rates, today = koreanDate(new Date()), usToday = newYorkDate(new Date())) {
  const holdings = rows.holdings.map((row) => toHolding(row, rates));
  const accounts = rows.accounts.map((row) => toAccount(row, holdings, rows));
  const status = taxStatus(accounts, today);
  const rebuys = rebuyItems(rows.rebuys, accounts, { isClosed: status.overseas.isClosed, usToday });
  // 팔고 다시 사는 동안의 손익은 아직 바뀌는 중이므로 새로 추천하지 않는다.
  const overseas = rebuys.length > 0 ? { ...status.overseas, proposal: null } : status.overseas;
  const tax = { ...status, overseas, rebuys };
  // 올해분이 마감된 뒤에 팔면 내년의 손익이 되므로 처음부터 센다.
  const overseasGain = tax.overseas.isClosed ? ZERO : tax.overseas.gain;
  // 이번 달에는 지난달 말의 순위를 쓴다. 더 오래된 순위로 대신하지 않는다.
  const ranking = rows.rankings.find(({ month }) => month === lastMonth(today)) ?? null;

  return {
    accounts,
    investments: rows.investments.map((row) => {
      const investment = toInvestment(row, rows.classes, accounts, tax.rebuys, overseasGain, ranking);
      return { ...investment, nextYearSale: nextYearSaleOf(investment, status.overseas) };
    }),
    tax,
    total: totalOf(holdings),
    missingCurrencies: [
      ...new Set(holdings.filter((item) => item.value === null).map((item) => item.currency)),
    ],
  };
}

function toAccount(row, holdings, { history, cashFlows }) {
  const own = holdings.filter((holding) => holding.accountId === row.id);
  const tail = row.account_tail ?? null;
  const syncedAt = row.synced_at ?? null;
  // 연동했지만 아직 한 번도 읽지 못한 계좌는 비어 있는 것이 아니라 모르는 것이다.
  const isUnknown = tail !== null && syncedAt === null && own.length === 0;
  return {
    id: row.id,
    name: row.name,
    broker: row.broker,
    kind: row.kind,
    investmentId: row.investment_id,
    // ISA 만 쓰는 값. 가입일은 사용자가 적어야 안다.
    openedOn: row.opened_on ?? null,
    isaType: row.isa_type ?? "general",
    // 실행기와 연동한 계좌만 값이 있다.
    tail,
    syncedAt,
    syncError: row.sync_error ?? null,
    overseasGain: (row.overseas_gain ?? null) === null ? null : { year: row.overseas_gain_year, amount: dec(row.overseas_gain) },
    holdings: own,
    total: isUnknown ? null : totalOf(own),
    cash: isUnknown ? null : totalOf(own.filter(isCash)),
    history: history
      .filter(([, accountId]) => accountId === row.id)
      .map(([date, , value, isEstimate]) => ({ date, value: dec(value), isEstimate })),
    transactionsFrom: row.transactions_from ?? null,
    transactionsThrough: row.transactions_through ?? null,
    cashFlows:
      cashFlows &&
      cashFlows
        .filter(([, accountId]) => accountId === row.id)
        .map(([date, , flow, remark, currency, amount]) => ({ date, flow, remark, currency, amount: dec(amount) })),
  };
}

function toHolding(row, rates) {
  const quantity = dec(row.quantity);
  const price = dec(row.price);
  const rate = rates.get(row.currency) ?? null;
  return {
    id: row.id,
    accountId: row.account_id,
    assetClassId: row.asset_class_id,
    isBuyTarget: row.is_buy_target,
    isExcluded: row.is_excluded,
    kind: row.kind,
    name: row.name,
    symbol: row.symbol,
    currency: row.currency,
    priceUpdatedAt: row.price_updated_at,
    quantity,
    price,
    rate,
    averageCost: (row.average_cost ?? null) === null ? null : dec(row.average_cost),
    isGainTaxed: row.is_gain_taxed ?? null,
    value: rate === null ? null : holdingValue(quantity, price, rate),
  };
}

function isCash(holding) {
  return holding.kind === "cash";
}

/** 하나라도 평가액을 모르면 합계도 모른다. */
function totalOf(holdings) {
  return holdings.some((holding) => holding.value === null)
    ? null
    : sum(holdings.map((holding) => holding.value));
}

/**
 * 투자에 등록한 계좌로 투자의 현황을 만든다.
 *
 * 패시브 투자의 자산군 비중은 종목끼리 계산하고, 현금은 전체에서 차지하는 비율(cash.ratio)로 따로 본다.
 * 현금의 목표는 0% 이지만 기준(cash.limitPct)보다 적으면 문제 삼지 않는다. 비중에 섞으면 적은 현금 때문에
 * 다른 자산군이 부족해 보인다. total 은 자산군에 넣은 종목과 현금의 합이다.
 *
 * 다음 경우에는 unknownReason 을 채우고 주문안을 만들지 않는다. 틀린 비중으로 거래를 권하지 않기 위해서다.
 * - "account": 아직 한 번도 읽지 못한 계좌가 있다
 * - "rate": 환율을 몰라 평가액을 모르는 자산이 있다
 * - "ranking": 강한 자산에 더하는 투자인데 지난달의 순위를 아직 모른다
 * - "targets": 목표 비중의 합이 100% 가 아니다 (현금을 자산군으로 두던 투자를 옮긴 직후)
 * - "undecided": 자산군을 정하지 않은 종목이 있다
 * - "rebuy": 절세를 위해 팔고 아직 다시 사지 않은 종목이 있다. 그 돈으로 다른 종목을 사라고 하면 안 된다
 */
function toInvestment(row, classRows, accounts, rebuys, overseasGain, ranking) {
  const registered = accounts.filter((account) => account.investmentId === row.id);
  const base = {
    id: row.id,
    name: row.name,
    kind: row.kind,
    accounts: registered,
    warningPct: { below: row.warning_pct, above: row.warning_above_pct },
    cautionPct: { below: row.caution_pct, above: row.caution_above_pct },
    classes: [],
    undecided: [],
    rank: null, // 강한 자산에 더하는 투자만 값이 있다. ranking 은 아직 모르면 null 이다
    unknownReason: null,
    level: "ok",
    plan: null,
  };
  if (row.kind === "active") {
    const totals = registered.map((account) => account.total);
    return { ...base, total: totals.includes(null) ? null : sum(totals) };
  }

  const all = registered.flatMap((account) => account.holdings);
  const cashHoldings = all.filter(isCash);
  const holdings = all.filter((holding) => !isCash(holding));
  const shiftPct = (row.rank_shift_pct ?? null) === null ? null : dec(row.rank_shift_pct);
  const chosen = classRows
    .filter((assetClass) => assetClass.investment_id === row.id)
    .map((assetClass) => ({
      id: assetClass.id,
      name: assetClass.name,
      baseRatio: dec(assetClass.target_ratio), // 사용자가 정한 비중
      targetRatio: dec(assetClass.target_ratio),
      rankRole: assetClass.rank_role ?? null,
      expectedReturnChoice: assetClass.expected_return ?? null, // 사용자가 정하지 않았으면 null
      expectedReturn: assetClass.expected_return ?? guessExpectedReturn(assetClass.name),
      holdings: holdings.filter((holding) => holding.assetClassId === assetClass.id),
    }));
  const targets = shiftPct !== null && ranking !== null ? tiltTargets(chosen, shiftPct, ranking) : null;
  const own = targets === null ? chosen : chosen.map((assetClass, index) => ({ ...assetClass, targetRatio: targets[index] }));
  const undecided = holdings.filter(
    (holding) => !holding.isExcluded && !isZero(holding.quantity) && !own.some(({ id }) => id === holding.assetClassId),
  );
  const total = totalOf([...own.flatMap((assetClass) => assetClass.holdings), ...cashHoldings]);
  const cash = cashStatus(cashHoldings, total, row.cash_limit_pct);
  const accountKinds = new Map(registered.map((account) => [account.id, account.kind]));
  const rank = shiftPct === null ? null : { shiftPct, ranking };
  const passive = { ...base, rank, classes: own, cash, undecided, total, taxOrder: taxOrderOf(own, accountKinds) };
  if (total === null) return { ...passive, level: "unknown", unknownReason: "rate" };

  const rebalance = buildRebalancePlan(
    own.map((assetClass) => ({ ...assetClass, currentValue: totalOf(assetClass.holdings) })),
    { warning: base.warningPct, caution: base.cautionPct },
    cash.value,
  );
  const classes = own.map((assetClass, index) => ({ ...assetClass, ...rebalance[index] }));
  const unknownReason =
    (registered.some((account) => account.total === null && account.holdings.length === 0) && "account") ||
    (rank !== null && ranking === null && "ranking") ||
    (compare(sum(own.map((assetClass) => assetClass.targetRatio)), HUNDRED) !== 0 && "targets") ||
    (undecided.length > 0 && "undecided") ||
    (rebuys.some((item) => item.investmentId === row.id && isAwaitingRebuy(item)) && "rebuy") ||
    null;
  if (unknownReason) return { ...passive, classes, level: "unknown", unknownReason };

  return {
    ...passive,
    classes,
    level: worstLevel([...classes, cash]),
    plan: compare(total, ZERO) > 0 ? buildOrderPlan(classes, cashHoldings, accountKinds, overseasGain) : null,
  };
}

/**
 * 세금을 아끼려면 어느 자산군을 어디에 담아야 하는지. 그런 계좌가 없으면 null.
 * shelter 는 ISA 와 연금 계좌에 먼저 담을 순서, gold 는 금현물 계좌에서 살 자산군이다.
 */
function taxOrderOf(classes, accountKinds) {
  const kinds = [...accountKinds.values()];
  const hasShelter = kinds.some((kind) => TAX_SHELTERED_KINDS.has(kind));
  if (!hasShelter && !kinds.includes("gold")) return null;
  const isInGold = ({ holdings }) => holdings.some((item) => item.isBuyTarget && accountKinds.get(item.accountId) === "gold");
  return {
    shelter: hasShelter
      ? shelterOrder(classes, accountKinds)
          .filter(({ assetClass }) => !isInGold(assetClass))
          .map(({ assetClass: { name, expectedReturn }, isTaxed }) => ({ name, expectedReturn, isTaxed }))
      : [],
    gold: classes.filter(isInGold).map(({ name }) => name),
  };
}

/**
 * 12월에 해외주식을 팔아 세금이 생긴다면, 조금 기다려 내년의 공제를 쓸 수 있다.
 * @returns {{lastSale: {date: string, isConfirmed: boolean}, tax: import("./decimal.js").Dec} | null} tax 는 올해 팔면 낼 세금
 */
function nextYearSaleOf({ plan }, { isUrgent, isClosed, lastSale }) {
  if (!plan || !isUrgent || isClosed) return null;
  const sales = plan.orders.filter(({ action, currency }) => action === "sell" && currency !== BASE_CURRENCY);
  const tax = sum(sales.map((order) => order.tax ?? ZERO));
  return compare(tax, ZERO) > 0 ? { lastSale, tax } : null;
}

function cashStatus(holdings, total, limit) {
  const value = totalOf(holdings);
  const limitPct = dec(limit);
  const hasValue = total !== null && compare(total, ZERO) > 0;
  const ratio = hasValue ? divide(multiply(value, HUNDRED), total, RATIO_SCALE) : roundRatio(ZERO);
  const alertLevel = hasValue && compare(ratio, limitPct) >= 0 ? "warning" : "ok";
  return { value, ratio, limitPct, alertLevel, holdings };
}

/**
 * 계좌들의 날짜별 합계. 어떤 날의 기록이 없는 계좌는 그 전의 마지막 값으로 채운다.
 * 처음 기록하기 전의 계좌는 알 수 없으므로 더하지 않는다. 추정값이 하나라도 들어간 합계는 추정이다.
 * @returns {{date: string, value: import("./decimal.js").Dec, isEstimate: boolean}[]}
 */
export function totalHistory(accounts) {
  const dates = [...new Set(accounts.flatMap(({ history }) => history.map(({ date }) => date)))].sort();
  const latest = new Map();
  const byDate = accounts.map(({ history }) => new Map(history.map((point) => [point.date, point])));
  return dates.map((date) => {
    byDate.forEach((values, index) => {
      if (values.has(date)) latest.set(index, values.get(date));
    });
    const points = [...latest.values()];
    return { date, value: sum(points.map(({ value }) => value)), isEstimate: points.some(({ isEstimate }) => isEstimate) };
  });
}

/**
 * 여러 계좌에 나뉜 같은 종목을 하나로 합친다. 평가액이 큰 것부터 준다.
 * @returns {{name: string, value: import("./decimal.js").Dec | null, accountNames: string[]}[]}
 */
export function mergeHoldings(accounts) {
  const groups = new Map();
  for (const account of accounts) {
    for (const holding of account.holdings) {
      if (isZero(holding.quantity)) continue;
      const identity = holding.kind === "cash" ? "" : holding.symbol || holding.name;
      const key = [holding.kind, holding.currency, identity].join("|");
      const group = groups.get(key) ?? { name: holding.name, holdings: [], accountNames: [] };
      group.holdings.push(holding);
      group.accountNames.push(account.name);
      groups.set(key, group);
    }
  }
  return [...groups.values()]
    .map(({ name, holdings, accountNames }) => ({ name, value: totalOf(holdings), accountNames }))
    .sort((a, b) => compare(b.value ?? ZERO, a.value ?? ZERO));
}

function worstLevel(classes) {
  return LEVELS[Math.max(0, ...classes.map((item) => LEVELS.indexOf(item.alertLevel)))];
}

/**
 * 시세를 다시 받아올 종목 코드. 코드가 없는 종목은 직접 입력한 값을 그대로 쓴다.
 * 국내 종목의 과세 여부도 시세와 함께 오므로, 아직 모르는 종목은 오래되지 않았어도 다시 받는다.
 */
export function staleSymbols(snapshot, now = Date.now(), maxAgeMs = STALE_PRICE_MS) {
  const isStale = ({ priceUpdatedAt, currency, isGainTaxed }) =>
    priceUpdatedAt === null ||
    (currency === BASE_CURRENCY && isGainTaxed === null) ||
    now - Date.parse(priceUpdatedAt) > maxAgeMs;
  return symbolsOf(snapshot, isStale);
}

export function symbolsOf(snapshot, filter = () => true) {
  const holdings = snapshot.accounts.flatMap((account) => account.holdings);
  return [
    ...new Set(holdings.filter((item) => item.symbol !== "" && filter(item)).map((item) => item.symbol)),
  ];
}
