/**
 * 자산군별 매수·매도 금액을 계좌별 주문안으로 나눈다.
 *
 * 한 투자가 여러 계좌에 걸쳐 있고, 계좌 사이의 돈은 자동으로 옮길 수 없다.
 * 그래서 각 계좌·통화의 현금 안에서만 매수하고, 모자라면 옮길 금액을 따로 알려준다.
 *
 * 저장소나 네트워크에 의존하지 않는 순수 계산 모듈이다. 같은 입력에는 항상 같은 결과가 나온다.
 * 수수료와 세금은 계산에 넣지 않는다.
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
import { roundMoney } from "./rebalance.js";

const AMOUNT_SCALE = 2; // 외화 금액은 소수점 둘째 자리(센트)까지

/** 돈을 빼면 세제 혜택을 잃을 수 있어, 다른 계좌로 옮기라고 제안하지 않는 계좌 종류. */
export const PROTECTED_ACCOUNT_KINDS = new Set(["isa", "pension", "irp"]);

/**
 * @typedef {{id: number, name: string, accountId: number, kind: "security" | "cash",
 *            currency: string, quantity: Dec, price: Dec, rate: Dec, value: Dec,
 *            isBuyTarget: boolean}} PlanHolding
 *          rate 는 통화 1단위당 원화, value 는 원화 평가액이다.
 *
 * @param {{name: string, difference: Dec, holdings: PlanHolding[]}[]} classes
 *        difference 는 목표까지 필요한 원화 금액. 양수면 매수, 음수면 매도다.
 * @param {Map<number, string>} accountKinds 계좌 id → 계좌 종류
 * @returns {{orders: object[], transfers: object[], shortages: object[], missingTargets: string[]}}
 */
export function buildOrderPlan(classes, accountKinds) {
  const cash = new CashByAccount(classes);
  const deficits = classes.filter(needsBuying);

  const sells = planSells(classes, cash, bucketsNeedingCash(deficits));
  const spendable = add(sum(sells.map((order) => order.value)), cashToSpend(classes));
  const { buys, shortages, missingTargets } = planBuys(deficits, cash, spendable);

  return {
    orders: [...sells, ...buys],
    ...planTransfers(shortages, cash, accountKinds),
    missingTargets,
  };
}

/* ── 자산군 분류 ────────────────────────────────────────────── */

function isSecurity(holding) {
  return holding.kind === "security";
}

function cashValueOf(assetClass) {
  return sum(assetClass.holdings.filter((item) => !isSecurity(item)).map((item) => item.value));
}

function hasCash(assetClass) {
  return assetClass.holdings.some((item) => !isSecurity(item));
}

/** 현금이 든 자산군은 사지 않는다. 다른 자산을 판 돈이 현금으로 남으면 저절로 채워진다. */
function needsBuying(assetClass) {
  return compare(assetClass.difference, ZERO) > 0 && !hasCash(assetClass);
}

/** 현금 비중이 목표보다 클 때 매수에 쓸 수 있는 금액. */
function cashToSpend(classes) {
  return sum(
    classes
      .filter((assetClass) => compare(assetClass.difference, ZERO) < 0)
      .map((assetClass) => minimum(abs(assetClass.difference), cashValueOf(assetClass))),
  );
}

function buyTargetsOf(assetClass) {
  return assetClass.holdings.filter((item) => isSecurity(item) && item.isBuyTarget);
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
  constructor(classes) {
    this.buckets = new Map();
    for (const holding of classes.flatMap((assetClass) => assetClass.holdings)) {
      if (!isSecurity(holding)) this.change(holding, holding.quantity);
    }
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

function planSells(classes, cash, neededBuckets) {
  return classes
    .filter((assetClass) => compare(assetClass.difference, ZERO) < 0)
    .flatMap((assetClass) => sellFrom(assetClass, cash, neededBuckets));
}

function sellFrom(assetClass, cash, neededBuckets) {
  // 현금을 먼저 줄이고, 그래도 남는 만큼만 종목을 판다.
  const excess = abs(assetClass.difference);
  let remaining = subtract(excess, minimum(excess, cashValueOf(assetClass)));

  const orders = [];
  for (const holding of assetClass.holdings.filter(isSecurity).sort(sellOrder(neededBuckets))) {
    const sellable = wholeQuotient(holding.quantity, 1);
    const quantity = minimum(wholeQuotient(remaining, unitValue(holding)), sellable);
    if (isZero(quantity)) continue;

    const order = toOrder("sell", holding, quantity);
    orders.push(order);
    cash.change(holding, order.amount);
    remaining = subtract(remaining, multiply(quantity, unitValue(holding)));
  }
  return orders;
}

/** 매도 대금을 그 계좌에서 바로 쓸 수 있는 종목부터, 그다음은 평가액이 큰 종목부터 판다. */
function sellOrder(neededBuckets) {
  return (a, b) => {
    const needed = Number(neededBuckets.has(bucketOf(b))) - Number(neededBuckets.has(bucketOf(a)));
    return needed || compare(b.value, a.value) || a.id - b.id;
  };
}

/* ── 매수 ───────────────────────────────────────────────────── */

function planBuys(deficits, cash, spendable) {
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
    for (const holding of targets) {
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
        !PROTECTED_ACCOUNT_KINDS.has(accountKinds.get(bucket.accountId));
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
