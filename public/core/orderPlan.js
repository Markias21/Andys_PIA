/**
 * 자산군별 매수·매도 금액을 계좌별 주문안으로 나눈다.
 *
 * 한 투자가 여러 계좌와 통화에 걸쳐 있으므로, 판 돈을 바로 쓸 수 있는 곳에서 먼저 산다.
 * 1. 매수 대상 종목이 있는 계좌의 같은 통화 현금
 * 2. 매수 대상 종목이 없는 계좌의 현금 (같은 종목을 그 계좌에서 새로 산다)
 * 3. 환전하거나 다른 계좌에서 옮긴 현금 (사용자가 할 일로 함께 알려준다)
 *
 * 저장소나 네트워크에 의존하지 않는 순수 계산 모듈이다. 같은 입력에는 항상 같은 결과가 나온다.
 * 수수료는 계산에 넣지 않는다. 세금은 팔 종목과 살 계좌를 고를 때만 쓰고, 금액에서 빼지 않는다.
 */

import { TAX_SHELTERED_KINDS } from "./accounts.js";
import { BASE_CURRENCY } from "./currency.js";
import {
  ZERO,
  abs,
  add,
  compare,
  divide,
  isZero,
  minimum,
  multiply,
  subtract,
  sum,
  wholeQuotient,
} from "./decimal.js";
import { roundMoney } from "./rebalance.js";
import { SaleTaxes } from "./tax.js";

const AMOUNT_SCALE = 2; // 외화 금액은 소수점 둘째 자리(센트)까지
const EXACT_SCALE = 10; // 계산에 쓰는 외화 금액. 센트로 반올림하면 살 수 있는 수량이 달라질 수 있다
const LISTED_KINDS = new Set(["general", "isa"]); // 국내 상장 종목을 살 수 있는 것이 확실한 계좌
const FOREIGN_KINDS = new Set(["general"]); // 해외 종목을 살 수 있는 계좌

/**
 * @typedef {{id: number, name: string, symbol: string, accountId: number, currency: string,
 *            quantity: Dec, price: Dec, rate: Dec, value: Dec,
 *            averageCost: Dec | null, isGainTaxed: boolean | null, isBuyTarget: boolean}} PlanHolding
 *          rate 는 통화 1단위당 원화, value 는 원화 평가액, averageCost 는 원화 매입단가다.
 *
 * @param {{name: string, difference: Dec, holdings: PlanHolding[]}[]} classes
 *        종목만 담은 자산군. difference 는 목표까지 필요한 원화 금액. 양수면 매수, 음수면 매도다.
 * @param {PlanHolding[]} cashHoldings 계좌·통화별 현금. 남기지 않고 매수에 쓴다.
 * @param {Map<number, string>} accountKinds 계좌 id → 계좌 종류
 * @param {Dec | null} overseasGain 올해 이미 확정한 해외주식 손익. 모르면 null 이고 해외주식의 세금도 모른다.
 * @returns {{orders: object[], exchanges: object[], transfers: object[], shortages: object[], missingTargets: string[]}}
 *          exchanges 와 transfers 를 마쳐야 orders 의 매수를 모두 할 수 있다.
 */
export function buildOrderPlan(classes, cashHoldings, accountKinds, overseasGain) {
  const cash = new CashByAccount(cashHoldings);
  const deficits = classes
    .filter((assetClass) => compare(assetClass.difference, ZERO) > 0)
    .map((assetClass) => {
      const targets = buyTargetsOf(assetClass);
      return { name: assetClass.name, remaining: assetClass.difference, targets, extras: extraPlaces(assetClass, accountKinds) };
    });

  const sells = planSells(classes, cash, {
    neededBuckets: new Set(deficits.flatMap(({ targets, extras }) => [...targets, ...extras]).map(bucketOf)),
    accountKinds,
    taxes: new SaleTaxes(accountKinds, overseasGain),
  });
  const budget = sum([...sells, ...cashHoldings].map((item) => item.value));
  const { buys, ...rest } = new BuyPlanner(deficits, cash, budget, accountKinds).run();
  return { orders: [...sells, ...buys], ...rest };
}

function buyTargetsOf(assetClass) {
  return assetClass.holdings.filter((item) => item.isBuyTarget);
}

/** 매수 대상 종목을 아직 넣지 않은 계좌 중에서 그 종목을 새로 살 수 있는 곳. */
function extraPlaces(assetClass, accountKinds) {
  const isHeld = ({ symbol }, accountId) =>
    assetClass.holdings.some((item) => item.accountId === accountId && item.symbol === symbol);
  const places = new Map();
  for (const target of buyTargetsOf(assetClass)) {
    if (!target.symbol || accountKinds.get(target.accountId) === "gold") continue;
    const kinds = target.currency === BASE_CURRENCY ? LISTED_KINDS : FOREIGN_KINDS;
    for (const [accountId, kind] of accountKinds) {
      const key = `${accountId}:${target.symbol}`;
      if (!kinds.has(kind) || isHeld(target, accountId) || places.has(key)) continue;
      places.set(key, { ...target, id: null, accountId });
    }
  }
  return [...places.values()];
}

/* ── 계좌·통화별 현금 ───────────────────────────────────────── */

function bucketOf({ accountId, currency }) {
  return `${accountId}:${currency}`;
}

/** 계좌·통화마다 매수에 쓸 수 있는 현금. 금액은 그 통화 단위이고 rate 는 통화 1단위당 원화다. */
class CashByAccount {
  constructor(cashHoldings) {
    this.buckets = new Map();
    for (const holding of cashHoldings) this.change(holding, holding.quantity);
  }

  of(place) {
    return this.buckets.get(bucketOf(place))?.amount ?? ZERO;
  }

  change({ accountId, currency, rate }, amount) {
    const key = bucketOf({ accountId, currency });
    const before = this.buckets.get(key)?.amount ?? ZERO;
    this.buckets.set(key, { accountId, currency, rate, amount: add(before, amount) });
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
    symbol: holding.symbol,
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

class BuyPlanner {
  constructor(deficits, cash, budget, accountKinds) {
    this.deficits = [...deficits].sort(buyOrder);
    this.cash = cash;
    this.budget = budget; // 아직 쓰지 않은 돈(원). 갈 곳이 없는 돈도 들어 있다
    this.accountKinds = accountKinds;
    this.buys = [];
    this.exchanges = [];
    this.transfers = [];
  }

  run() {
    const buyable = this.deficits.filter(({ targets }) => targets.length > 0);
    // 다른 자산군이 그 계좌에서 꼭 써야 할 현금을 먼저 쓰지 않도록, 단계마다 모든 자산군을 돈다.
    for (const deficit of buyable) this.buyEach(deficit, shelteredFirst(deficit.targets, this.accountKinds));
    for (const deficit of buyable) this.buyEach(deficit, shelteredFirst(deficit.extras, this.accountKinds));
    for (const deficit of buyable) {
      for (const place of deficit.targets) {
        this.fund(deficit, place, this.cash.list().filter(({ accountId }) => accountId === place.accountId));
      }
    }
    for (const deficit of buyable) this.fundFromOtherAccounts(deficit);
    return {
      buys: this.buys,
      exchanges: this.exchanges,
      transfers: this.transfers,
      shortages: buyable.flatMap((deficit) => this.shortageOf(deficit)),
      missingTargets: this.deficits.filter(({ targets }) => targets.length === 0).map(({ name }) => name),
    };
  }

  buyEach(deficit, places) {
    for (const place of places) this.buy(deficit, place, this.affordable(deficit, place, this.valueAt(place)));
  }

  /** 환전한 금액의 끝자리를 반올림해 생긴 아주 작은 음수는 0 으로 본다. */
  valueAt(place) {
    const value = multiply(this.cash.of(place), place.rate);
    return compare(value, ZERO) > 0 ? value : ZERO;
  }

  /** 이 돈으로 살 수 있는 수량. 부족액과 남은 돈을 넘지 않는다. */
  affordable({ remaining }, place, value) {
    return wholeQuotient(minimum(minimum(remaining, this.budget), value), unitValue(place));
  }

  buy(deficit, place, quantity) {
    if (isZero(quantity)) return;
    const isSame = (order) =>
      order.accountId === place.accountId && order.holdingId === place.id && order.symbol === place.symbol;
    const before = this.buys.find(isSame);
    const order = toOrder("buy", place, add(before?.quantity ?? ZERO, quantity));
    if (before) Object.assign(before, order);
    else this.buys.push(order);

    this.cash.change(place, multiply(multiply(quantity, place.price), -1));
    const spent = multiply(quantity, unitValue(place));
    deficit.remaining = subtract(deficit.remaining, spent);
    this.budget = subtract(this.budget, spent);
  }

  /** 돈을 옮길 때는 납입 한도가 있는 절세 계좌보다 일반 계좌로 옮긴다. */
  fundFromOtherAccounts(deficit) {
    const isSheltered = ({ accountId }) => TAX_SHELTERED_KINDS.has(this.accountKinds.get(accountId));
    const place = deficit.targets.find((target) => !isSheltered(target)) ?? deficit.targets[0];
    const sources = this.cash
      .list()
      .filter((bucket) => bucket.accountId !== place.accountId && !isSheltered(bucket))
      // 환전하지 않아도 되는 돈부터 쓴다.
      .sort((a, b) => Number(b.currency === place.currency) - Number(a.currency === place.currency));
    this.fund(deficit, place, sources);
  }

  /** sources 의 돈을 환전하거나 옮겨, 살 수 있는 수량만큼만 place 로 가져와 산다. */
  fund(deficit, place, sources) {
    const others = sources
      .filter((bucket) => bucketOf(bucket) !== bucketOf(place))
      .map((bucket) => ({ ...bucket, value: multiply(bucket.amount, bucket.rate) }))
      .filter((bucket) => compare(toCurrency(bucket.value, bucket), ZERO) > 0);
    const available = sum([this.valueAt(place), ...others.map(({ value }) => value)]);
    const quantity = this.affordable(deficit, place, available);
    if (isZero(quantity)) return;

    let missing = subtract(multiply(quantity, unitValue(place)), this.valueAt(place));
    for (const bucket of others) {
      if (compare(toCurrency(missing, place), ZERO) <= 0) break;
      const value = minimum(missing, bucket.value);
      this.bring(bucket, place, value);
      missing = subtract(missing, value);
    }
    this.buy(deficit, place, quantity);
  }

  /** 원화로 value 만큼을 place 로 가져온다. 계좌 사이에는 되도록 원화로 옮긴다. */
  bring(from, place, value) {
    const isExchanged = from.currency !== place.currency;
    const isMoved = from.accountId !== place.accountId;
    const isExchangedLast = from.currency === BASE_CURRENCY;
    if (isExchanged) {
      accumulate(
        this.exchanges,
        { accountId: isExchangedLast ? place.accountId : from.accountId, currency: from.currency, toCurrency: place.currency },
        toCurrency(value, from),
      );
    }
    if (isMoved) {
      const moved = isExchangedLast ? from : place;
      accumulate(
        this.transfers,
        { fromAccountId: from.accountId, toAccountId: place.accountId, currency: moved.currency },
        toCurrency(value, moved),
      );
    }
    this.cash.change(from, multiply(divide(value, from.rate, EXACT_SCALE), -1));
    this.cash.change(place, divide(value, place.rate, EXACT_SCALE));
  }

  /** 살 돈은 있는데 그 종목을 살 수 없는 계좌에 있는 경우만 부족으로 본다. 1주보다 작은 차이는 넘긴다. */
  shortageOf({ name, remaining, targets, extras }) {
    const [first] = targets;
    const places = new Set([...targets, ...extras].map(bucketOf));
    const stranded = this.cash.list().filter((bucket) => !places.has(bucketOf(bucket)));
    const elsewhere = sum(stranded.map(({ amount, rate }) => multiply(amount, rate)));
    const missing = minimum(minimum(remaining, this.budget), elsewhere);
    if (compare(missing, unitValue(first)) < 0) return [];
    this.budget = subtract(this.budget, missing);
    return [{ className: name, name: first.name, accountId: first.accountId, currency: first.currency, amount: toCurrency(missing, first) }];
  }
}

/** 같은 자산군이면 이익과 분배금의 세금이 적은 절세 계좌에서 먼저 산다. 나머지 순서는 그대로다. */
function shelteredFirst(places, accountKinds) {
  const isSheltered = ({ accountId }) => Number(TAX_SHELTERED_KINDS.has(accountKinds.get(accountId)));
  return [...places].sort((a, b) => isSheltered(b) - isSheltered(a));
}

/** 살 수 있는 계좌가 적은 자산군부터 산다. 선택지가 많은 자산군이 현금을 먼저 써 버리지 않게 한다. */
function buyOrder(a, b) {
  const placesOf = ({ targets, extras }) => new Set([...targets, ...extras].map(bucketOf)).size;
  return placesOf(a) - placesOf(b) || compare(b.remaining, a.remaining);
}

function toCurrency(value, { currency, rate }) {
  return divide(value, rate, currency === BASE_CURRENCY ? 0 : AMOUNT_SCALE);
}

/** 같은 곳 사이의 환전이나 이체는 하나로 합친다. */
function accumulate(moves, route, amount) {
  const before = moves.find((move) => Object.keys(route).every((key) => move[key] === route[key]));
  if (before) before.amount = add(before.amount, amount);
  else moves.push({ ...route, amount });
}
