/**
 * 저장소에서 읽은 행을 화면과 실행기가 쓰는 자산 현황으로 조립한다.
 *
 * 평가액은 모두 원화다. 환율을 모르는 자산은 0 으로 치지 않고 평가액을 null 로 두며,
 * 그 자산이 든 계좌와 투자의 합계도 null 이 된다. 그래야 틀린 비중으로 거래를 권하지 않는다.
 */

import { ZERO, compare, dec, sum } from "./decimal.js";
import { buildOrderPlan } from "./orderPlan.js";
import { buildRebalancePlan, holdingValue } from "./rebalance.js";

const STALE_PRICE_MS = 10 * 60 * 1000;
const LEVELS = ["ok", "caution", "warning"];

/**
 * @param {{accounts: object[], holdings: object[], investments: object[], classes: object[]}} rows
 *        DB 행. 숫자 컬럼은 십진 문자열이다.
 * @param {Map<string, import("./decimal.js").Dec>} rates 통화 1단위당 원화
 */
export function buildSnapshot(rows, rates) {
  const holdings = rows.holdings.map((row) => toHolding(row, rates));
  const accounts = rows.accounts.map((account) => {
    const own = holdings.filter((holding) => holding.accountId === account.id);
    return { ...account, holdings: own, total: totalOf(own) };
  });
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
