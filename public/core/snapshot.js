/**
 * 저장소에서 읽은 행을 화면과 실행기가 쓰는 자산 현황으로 조립한다.
 *
 * 평가액은 모두 원화다. 환율을 모르는 자산은 0 으로 치지 않고 평가액을 null 로 두며,
 * 그 자산이 든 계좌와 투자의 합계도 null 이 된다. 그래야 틀린 비중으로 거래를 권하지 않는다.
 */

import { ZERO, compare, dec, isZero, sum } from "./decimal.js";
import { buildOrderPlan } from "./orderPlan.js";
import { buildRebalancePlan, holdingValue } from "./rebalance.js";

const STALE_PRICE_MS = 10 * 60 * 1000;
const LEVELS = ["ok", "caution", "warning"];

/**
 * @param {{accounts: object[], holdings: object[], investments: object[], classes: object[],
 *          history: [string, number, string][],
 *          cashFlows: [string, number, string, string, string, string][] | null}} rows
 *        DB 행. 숫자 컬럼은 십진 문자열이다. history 는 [날짜, 계좌 id, 평가액] 이며 날짜순이다.
 *        cashFlows 는 [날짜, 계좌 id, 구분, 적요, 통화, 금액] 이고, 읽지 못했으면 null 이다.
 * @param {Map<string, import("./decimal.js").Dec>} rates 통화 1단위당 원화
 */
export function buildSnapshot(rows, rates) {
  const holdings = rows.holdings.map((row) => toHolding(row, rates));
  const accounts = rows.accounts.map((row) => toAccount(row, holdings, rows));
  const accountKinds = new Map(accounts.map((account) => [account.id, account.kind]));

  return {
    accounts,
    investments: rows.investments.map((investment) =>
      toInvestment(investment, rows.classes, holdings, accountKinds),
    ),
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
    // 실행기와 연동한 계좌만 값이 있다.
    tail,
    syncedAt,
    syncError: row.sync_error ?? null,
    holdings: own,
    total: isUnknown ? null : totalOf(own),
    history: history
      .filter(([, accountId]) => accountId === row.id)
      .map(([date, , value]) => ({ date, value: dec(value) })),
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
    kind: row.kind,
    name: row.name,
    symbol: row.symbol,
    currency: row.currency,
    priceUpdatedAt: row.price_updated_at,
    quantity,
    price,
    rate,
    value: rate === null ? null : holdingValue(quantity, price, rate),
  };
}

/** 하나라도 평가액을 모르면 합계도 모른다. */
function totalOf(holdings) {
  return holdings.some((holding) => holding.value === null)
    ? null
    : sum(holdings.map((holding) => holding.value));
}

function toInvestment(row, classRows, holdings, accountKinds) {
  const own = classRows
    .filter((assetClass) => assetClass.investment_id === row.id)
    .map((assetClass) => ({
      id: assetClass.id,
      name: assetClass.name,
      targetRatio: dec(assetClass.target_ratio),
      holdings: holdings.filter((holding) => holding.assetClassId === assetClass.id),
    }));
  const total = totalOf(own.flatMap((assetClass) => assetClass.holdings));
  const base = {
    id: row.id,
    name: row.name,
    warningPct: row.warning_pct,
    cautionPct: row.caution_pct,
    total,
  };
  if (total === null) return { ...base, classes: own, level: "unknown", plan: null };

  const rebalance = buildRebalancePlan(
    own.map((assetClass) => ({ ...assetClass, currentValue: totalOf(assetClass.holdings) })),
    { warningThresholdPct: row.warning_pct, cautionThresholdPct: row.caution_pct },
  );
  const classes = own.map((assetClass, index) => ({ ...assetClass, ...rebalance[index] }));
  return {
    ...base,
    classes,
    level: worstLevel(classes),
    plan: compare(total, ZERO) > 0 ? buildOrderPlan(classes, accountKinds) : null,
  };
}

/**
 * 계좌들의 날짜별 합계. 어떤 날의 기록이 없는 계좌는 그 전의 마지막 값으로 채운다.
 * 처음 기록하기 전의 계좌는 알 수 없으므로 더하지 않는다.
 * @returns {{date: string, value: import("./decimal.js").Dec}[]}
 */
export function totalHistory(accounts) {
  const dates = [...new Set(accounts.flatMap(({ history }) => history.map(({ date }) => date)))].sort();
  const latest = new Map();
  const byDate = accounts.map(({ history }) => new Map(history.map(({ date, value }) => [date, value])));
  return dates.map((date) => {
    byDate.forEach((values, index) => {
      if (values.has(date)) latest.set(index, values.get(date));
    });
    return { date, value: sum([...latest.values()]) };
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

/** 시세를 다시 받아올 종목 코드. 코드가 없는 종목은 직접 입력한 값을 그대로 쓴다. */
export function staleSymbols(snapshot, now = Date.now(), maxAgeMs = STALE_PRICE_MS) {
  const isStale = ({ priceUpdatedAt }) =>
    priceUpdatedAt === null || now - Date.parse(priceUpdatedAt) > maxAgeMs;
  return symbolsOf(snapshot, isStale);
}

export function symbolsOf(snapshot, filter = () => true) {
  const holdings = snapshot.accounts.flatMap((account) => account.holdings);
  return [
    ...new Set(holdings.filter((item) => item.symbol !== "" && filter(item)).map((item) => item.symbol)),
  ];
}
