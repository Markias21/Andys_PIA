/**
 * 자산군별 매수·매도 금액을 계좌별 주문안으로 나눈다.
 *
 * 한 투자가 여러 계좌에 걸쳐 있고, 계좌 사이의 돈은 자동으로 옮길 수 없다.
 * 그래서 각 계좌·통화의 현금 안에서만 매수하고, 모자라면 옮길 금액을 따로 알려준다.
 *
 * 저장소나 네트워크에 의존하지 않는 순수 계산 모듈이다. 같은 입력에는 항상 같은 결과가 나온다.
 * 수수료는 계산에 넣지 않는다. 세금은 팔 종목과 살 계좌를 고를 때만 쓰고, 금액에서 빼지 않는다.
 */

import {
  ZERO,
  abs,
  add,
  compare,
  dec,
  divide,
  isZero,
  minimum,
  multiply,
  quantize,
  subtract,
  sum,
  wholeQuotient,
} from "./decimal.js";
import { TAX_SHELTERED_KINDS } from "./accounts.js";
import { roundMoney } from "./rebalance.js";
import { SaleTaxes } from "./tax.js";

const AMOUNT_SCALE = 2; // 외화 금액은 소수점 둘째 자리(센트)까지

/**
 * @typedef {{id: number, name: string, accountId: number, currency: string,
 *            quantity: Dec, price: Dec, rate: Dec, value: Dec,
 *            averageCost: Dec | null, isGainTaxed: boolean | null, isBuyTarget: boolean}} PlanHolding
 *          rate 는 통화 1단위당 원화, value 는 원화 평가액, averageCost 는 원화 매입단가다.
 *
 * @param {{name: string, difference: Dec, holdings: PlanHolding[]}[]} classes
 *        종목만 담은 자산군. difference 는 목표까지 필요한 원화 금액. 양수면 매수, 음수면 매도다.
 * @param {PlanHolding[]} cashHoldings 계좌·통화별 현금. 남기지 않고 매수에 쓴다.
 * @param {Map<number, string>} accountKinds 계좌 id → 계좌 종류
 * @param {Dec | null} overseasGain 올해 이미 확정한 해외주식 손익. 모르면 null 이고 해외주식의 세금도 모른다.
 * @returns {{orders: object[], transfers: object[], shortages: object[], missingTargets: string[]}}
 */
export function buildOrderPlan(classes, cashHoldings, accountKinds, overseasGain) {
  const cash = new CashByAccount(cashHoldings);
  const deficits = classes.filter((assetClass) => compare(assetClass.difference, ZERO) > 0);

  const sells = planSells(classes, cash, {
    neededBuckets: bucketsNeedingCash(deficits),
    accountKinds,
    taxes: new SaleTaxes(accountKinds, overseasGain),
  });
  const spendable = sum([...sells, ...cashHoldings].map((item) => item.value));
  const { buys, shortages, missingTargets } = planBuys(deficits, cash, spendable, accountKinds);

  return {
    orders: [...sells, ...buys],
    ...planTransfers(shortages, cash, accountKinds),
    missingTargets,
  };
}

function buyTargetsOf(assetClass) {
  return assetClass.holdings.filter((item) => item.isBuyTarget);
}

function bucketsNeedingCash(deficits) {
  return new Set(deficits.flatMap(buyTargetsOf).map(bucketOf));
}

/* ── 계좌·통화별 현금 ───────────────────────────────────────── */

function bucketOf({ accountId, currency }) {
  return `${accountId}:${currency}`;
}

/** 계좌·통화마다 매수에 쓸 수 있는 현금. 금액은 그 통화 단위다. */
class CashByAccount {
  constructor(cashHoldings) {
    this.buckets = new Map();
    for (const holding of cashHoldings) this.change(holding, holding.quantity);
  }

  of(place) {
    return this.buckets.get(bucketOf(place))?.amount ?? ZERO;
  }

  change({ accountId, currency }, amount) {
    const key = bucketOf({ accountId, currency });
    const before = this.buckets.get(key)?.amount ?? ZERO;
    this.buckets.set(key, { accountId, currency, amount: add(before, amount) });
  }

  list() {
    return [...this.buckets.values()];
  }
}

/* ── 매도 ───────────────────────────────────────────────────── */

function unitValue(holding) {
  return multiply(holding.price, holding.rate);
}

function toOrder(action, holding, quantity) {
  const amount = multiply(quantity, holding.price);
  return {
    action,
    holdingId: holding.id,
    accountId: holding.accountId,
    name: holding.name,
    quantity,
    price: holding.price,
    currency: holding.currency,
    amount,
    value: roundMoney(multiply(amount, holding.rate)),
  };
}

function planSells(classes, cash, context) {
  return classes
    .filter((assetClass) => compare(assetClass.difference, ZERO) < 0)
    .flatMap((assetClass) => sellFrom(assetClass, cash, context));
}

function sellFrom(assetClass, cash, context) {
  let remaining = abs(assetClass.difference);
  const orders = [];
  for (const holding of [...assetClass.holdings].sort(sellOrder(context))) {
    const sellable = wholeQuotient(holding.quantity, 1);
    const quantity = minimum(wholeQuotient(remaining, unitValue(holding)), sellable);
    if (isZero(quantity)) continue;

    const order = { ...toOrder("sell", holding, quantity), tax: context.taxes.sell(holding, quantity) };
    orders.push(order);
    cash.change(holding, order.amount);
    remaining = subtract(remaining, multiply(quantity, unitValue(holding)));
  }
  return orders;
}

/** 매도 대금을 그 계좌에서 바로 쓸 수 있는 종목부터, 그다음은 세금이 적은 종목, 평가액이 큰 종목부터 판다. */
function sellOrder({ neededBuckets, accountKinds, taxes }) {
  const usefulness = (holding) => {
    if (neededBuckets.has(bucketOf(holding))) return 2;
    // 절세 계좌에서 판 돈은 다른 계좌로 옮기라고 하지 않으므로, 살 종목이 없으면 현금으로 남는다.
    return TAX_SHELTERED_KINDS.has(accountKinds.get(holding.accountId)) ? 0 : 1;
  };
  return (a, b) =>
    usefulness(b) - usefulness(a) ||
    compareBurden(taxes.burden(a), taxes.burden(b)) ||
    compare(b.value, a.value) ||
    a.id - b.id;
}

/** 세금을 모르는 종목은 적다고 볼 수 없으므로 뒤로 보낸다. */
function compareBurden(a, b) {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return compare(a, b);
}

/* ── 매수 ───────────────────────────────────────────────────── */

function planBuys(deficits, cash, spendable, accountKinds) {
  const buys = [];
  const shortages = [];
  const missingTargets = [];
  let budget = spendable;

  for (const assetClass of [...deficits].sort(buyOrder)) {
    const targets = buyTargetsOf(assetClass);
    if (targets.length === 0) {
      missingTargets.push(assetClass.name);
      continue;
    }

    let remaining = assetClass.difference;
    for (const holding of shelteredFirst(targets, accountKinds)) {
      const available = multiply(cash.of(holding), holding.rate);
      const limit = minimum(minimum(remaining, budget), available);
      const quantity = wholeQuotient(limit, unitValue(holding));
      if (isZero(quantity)) continue;

      const order = toOrder("buy", holding, quantity);
      const spent = multiply(quantity, unitValue(holding));
      buys.push(order);
      cash.change(holding, multiply(order.amount, -1));
      remaining = subtract(remaining, spent);
      budget = subtract(budget, spent);
    }

    // 살 돈은 있는데 그 계좌에 없어서 못 산 경우만 부족으로 본다. 1주보다 작은 차이는 넘긴다.
    const [first] = targets;
    const missing = minimum(remaining, budget);
    if (compare(missing, unitValue(first)) >= 0) {
      shortages.push({
        className: assetClass.name,
        accountId: first.accountId,
        currency: first.currency,
        amount: toCurrency(missing, first),
        unitPrice: first.price,
      });
      budget = subtract(budget, missing);
    }
  }
  return { buys, shortages, missingTargets };
}

/** 같은 자산군이면 이익과 분배금의 세금이 적은 절세 계좌에서 먼저 산다. 나머지 순서는 그대로다. */
function shelteredFirst(holdings, accountKinds) {
  const isSheltered = ({ accountId }) => Number(TAX_SHELTERED_KINDS.has(accountKinds.get(accountId)));
  return [...holdings].sort((a, b) => isSheltered(b) - isSheltered(a));
}

/** 살 수 있는 계좌가 적은 자산군부터 산다. 선택지가 많은 자산군이 현금을 먼저 써 버리지 않게 한다. */
function buyOrder(a, b) {
  const placesOf = (assetClass) => new Set(buyTargetsOf(assetClass).map(bucketOf)).size;
  return placesOf(a) - placesOf(b) || compare(b.difference, a.difference);
}

function toCurrency(value, holding) {
  const scale = holding.currency === "KRW" ? 0 : AMOUNT_SCALE;
  return divide(value, holding.rate, scale);
}

/* ── 계좌 사이의 이체 안내 ──────────────────────────────────── */

/** 부족한 현금을 다른 계좌의 같은 통화 현금으로 채울 수 있으면 이체를 제안한다. */
function planTransfers(shortages, cash, accountKinds) {
  const transfers = [];
  const unresolved = [];

  for (const shortage of shortages) {
    let missing = shortage.amount;
    for (const bucket of cash.list()) {
      const isSource =
        bucket.currency === shortage.currency &&
        bucket.accountId !== shortage.accountId &&
        !TAX_SHELTERED_KINDS.has(accountKinds.get(bucket.accountId));
      if (!isSource) continue;

      const amount = quantize(minimum(missing, bucket.amount), dec(shortage.amount).scale);
      if (compare(amount, ZERO) <= 0) continue;
      transfers.push({
        className: shortage.className,
        fromAccountId: bucket.accountId,
        toAccountId: shortage.accountId,
        currency: shortage.currency,
        amount,
      });
      cash.change(bucket, multiply(amount, -1));
      missing = subtract(missing, amount);
    }
    // 옮긴 뒤 남은 부족액으로 1주도 못 산다면 알릴 필요가 없다.
    if (compare(missing, shortage.unitPrice) >= 0) unresolved.push({ ...shortage, amount: missing });
  }
  return { transfers, shortages: unresolved };
}
