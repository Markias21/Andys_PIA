/**
 * 세금 계산과 절세 제안. 저장소나 네트워크에 의존하지 않는 순수 계산 모듈이다.
 *
 * 매입가나 과세 여부를 모르는 종목은 세금을 0 으로 치지 않고 null(알 수 없음)로 둔다.
 * 세율과 한도는 taxRules.js 에만 있다.
 */

import { TAX_SHELTERED_KINDS } from "./accounts.js";
import { BASE_CURRENCY } from "./currency.js";
import { ZERO, add, compare, dec, divide, isZero, minimum, multiply, subtract, sum, wholeQuotient } from "./decimal.js";
import { roundMoney } from "./rebalance.js";
import {
  EARLY_LAST_SALE_DAY,
  FUND_RATE_PCT,
  ISA,
  LAST_US_SALE_DATES,
  OVERSEAS,
  ROUND_TRIP_COST_PCT,
} from "./taxRules.js";
import { kindOf } from "./transactions.js";

const HUNDRED = dec("100");
const ONE = dec("1");
const BURDEN_SCALE = 6;
const DECEMBER = "12";

const isPositive = (value) => compare(value, ZERO) > 0;
const percentOf = (value, pct) => divide(multiply(value, pct), HUNDRED, BURDEN_SCALE);
const larger = (a, b) => (compare(a, b) >= 0 ? a : b);
const yearOf = (date) => Number(date.slice(0, 4));

/* ── 종목 하나 ──────────────────────────────────────────────── */

/**
 * 팔 때 내는 세금의 종류.
 * @returns {"none" | "fund" | "overseas" | null} 알 수 없으면 null
 */
export function saleTaxKind(holding, accountKind) {
  // 절세 계좌는 팔 때 세금을 떼지 않는다. ISA 는 해지할 때, 연금은 받을 때 낸다.
  if (accountKind === "gold" || TAX_SHELTERED_KINDS.has(accountKind)) return "none";
  if (holding.currency !== BASE_CURRENCY) return "overseas";
  if (holding.isGainTaxed === null) return null;
  return holding.isGainTaxed ? "fund" : "none";
}

/** 1주를 지금 팔 때의 이익(원). 매입가를 모르면 null. */
export function gainPerShare({ price, rate, averageCost }) {
  if (averageCost === null || rate === null) return null;
  return subtract(multiply(price, rate), averageCost);
}

function yearlyOverseasTax(gain) {
  return percentOf(larger(subtract(gain, OVERSEAS.deduction), ZERO), OVERSEAS.ratePct);
}

function fundTax(gain) {
  return percentOf(larger(gain, ZERO), FUND_RATE_PCT);
}

/**
 * 주문안의 매도에 붙는 세금. 해외주식은 한 해의 손익을 합쳐 계산하므로 판 순서대로 쌓는다.
 * @param {Map<number, string>} accountKinds 계좌 id → 계좌 종류
 * @param {import("./decimal.js").Dec | null} overseasGain 올해 이미 확정한 해외주식 손익. 모르면 null
 */
export class SaleTaxes {
  constructor(accountKinds, overseasGain) {
    this.accountKinds = accountKinds;
    this.overseasGain = overseasGain;
  }

  /** 이 수량을 팔아 늘어나는 세금. 손실이면 줄어들어 음수가 될 수 있고, 알 수 없으면 null. */
  estimate(holding, quantity) {
    const kind = saleTaxKind(holding, this.accountKinds.get(holding.accountId));
    if (kind === "none") return ZERO;
    const unitGain = gainPerShare(holding);
    if (kind === null || unitGain === null) return null;

    const gain = multiply(unitGain, quantity);
    if (kind === "fund") return roundMoney(fundTax(gain));
    if (this.overseasGain === null) return null;
    const after = yearlyOverseasTax(add(this.overseasGain, gain));
    return roundMoney(subtract(after, yearlyOverseasTax(this.overseasGain)));
  }

  /** 주문안에 넣은 매도를 반영하고 그 세금을 준다. */
  sell(holding, quantity) {
    const tax = this.estimate(holding, quantity);
    const isOverseas = saleTaxKind(holding, this.accountKinds.get(holding.accountId)) === "overseas";
    if (isOverseas && this.overseasGain !== null) {
      const unitGain = gainPerShare(holding);
      // 하나라도 모르면 그 뒤의 해외주식 세금도 알 수 없다.
      this.overseasGain = unitGain === null ? null : add(this.overseasGain, multiply(unitGain, quantity));
    }
    return tax;
  }

  /** 전부 팔 때 평가액에서 세금이 차지하는 비율. 어느 종목부터 팔지 정하는 데 쓴다. */
  burden(holding) {
    const tax = this.estimate(holding, holding.quantity);
    if (tax === null || !isPositive(holding.value)) return tax;
    return divide(tax, holding.value, BURDEN_SCALE);
  }
}

/* ── 해외주식 ───────────────────────────────────────────────── */

/** 그해의 손익에 넣을 수 있는 마지막 매도일. isConfirmed 가 아니면 여유를 둔 날짜다. */
export function lastSaleOf(year) {
  const confirmed = LAST_US_SALE_DATES[year];
  return { date: confirmed ?? `${year}-${EARLY_LAST_SALE_DAY}`, isConfirmed: confirmed !== undefined };
}

/**
 * 올해 해외주식 손익과 세금, 그리고 줄이는 방법.
 *
 * 이익이 공제를 넘으면 손실 중인 종목을 팔아 줄이고, 공제가 남으면 이익 중인 종목을 공제만큼 팔았다가
 * 다시 사서 매입가를 높인다. 아끼는 세금이 거래 비용보다 적은 종목은 권하지 않는다.
 *
 * @param {object[]} accounts 자산 현황(snapshot)의 계좌
 * @param {string} today "2026-12-26"
 */
export function overseasStatus(accounts, today) {
  const year = yearOf(today);
  const lastSale = lastSaleOf(year);
  const tradable = accounts.filter(({ kind }) => kind === "general");
  const linked = tradable.filter(({ tail }) => tail !== null);
  const unknownAccounts = linked.filter(({ overseasGain }) => overseasGain?.year !== year);
  const holdings = tradable
    .flatMap((account) => account.holdings.map((holding) => ({ ...holding, accountName: account.name })))
    .filter((item) => item.kind === "security" && item.currency !== BASE_CURRENCY && !isZero(item.quantity));

  const gain = unknownAccounts.length > 0 ? null : sum(linked.map(({ overseasGain }) => overseasGain.amount));
  const isClosed = today > lastSale.date;
  return {
    year,
    lastSale,
    isClosed,
    isRelevant: holdings.length > 0 || unknownAccounts.length > 0 || !isZero(gain),
    gain,
    tax: gain && roundMoney(yearlyOverseasTax(gain)),
    deductionLeft: gain && minimum(larger(subtract(OVERSEAS.deduction, gain), ZERO), OVERSEAS.deduction),
    unknownAccountNames: unknownAccounts.map(({ name }) => name),
    unknownCostNames: holdings.filter((item) => gainPerShare(item) === null).map(({ name }) => name),
    proposal: gain === null || isClosed ? null : propose(holdings, gain),
    isUrgent: today.slice(5, 7) === DECEMBER,
  };
}

/** @returns {{kind: "loss" | "gain", sales: object[], saving: import("./decimal.js").Dec} | null} */
function propose(holdings, gain) {
  const excess = subtract(gain, OVERSEAS.deduction);
  const kind = isPositive(excess) ? "loss" : "gain";
  const candidates = holdings
    .map((holding) => ({ ...holding, unitGain: gainPerShare(holding), shares: wholeQuotient(holding.quantity, 1) }))
    .filter(({ unitGain, shares }) => unitGain !== null && !isZero(shares) && isPositive(unitGain) === (kind === "gain"))
    .map((item) => ({ ...item, size: kind === "gain" ? item.unitGain : multiply(item.unitGain, -1) }))
    .filter(isWorthTrading)
    .sort((a, b) => compare(returnRate(b), returnRate(a)) || a.id - b.id);

  let left = kind === "loss" ? excess : multiply(excess, -1);
  const sales = [];
  for (const item of candidates) {
    if (!isPositive(left)) break;
    const fitting = wholeQuotient(left, item.size);
    // 손실은 넘치게 팔아야 초과한 이익이 모두 지워지고, 이익은 공제를 넘지 않게 판다.
    const wanted = kind === "loss" && compare(multiply(fitting, item.size), left) < 0 ? add(fitting, ONE) : fitting;
    const quantity = minimum(wanted, item.shares);
    if (isZero(quantity)) continue;
    const { id, accountName, name, currency, price, unitGain } = item;
    sales.push({
      holdingId: id,
      accountName,
      name,
      currency,
      price,
      quantity,
      heldQuantity: item.quantity,
      gain: roundMoney(multiply(unitGain, quantity)),
    });
    left = subtract(left, multiply(item.size, quantity));
  }
  if (sales.length === 0) return null;

  const change = sum(sales.map((sale) => sale.gain));
  const saving =
    kind === "loss"
      ? subtract(yearlyOverseasTax(gain), yearlyOverseasTax(add(gain, change)))
      : percentOf(change, OVERSEAS.ratePct);
  return { kind, sales, saving: roundMoney(saving) };
}

/** 평가액에서 이익이나 손실이 차지하는 비율. 클수록 적게 팔고도 효과가 크다. */
function returnRate({ size, price, rate }) {
  return divide(size, multiply(price, rate), BURDEN_SCALE);
}

function isWorthTrading({ size, price, rate }) {
  return compare(percentOf(size, OVERSEAS.ratePct), percentOf(multiply(price, rate), ROUND_TRIP_COST_PCT)) > 0;
}

/* ── ISA ────────────────────────────────────────────────────── */

/**
 * ISA 하나의 한도와 지금까지의 이익. 가입일을 모르면 날짜와 한도를, 가입한 뒤의 거래내역이 모두 없으면
 * 넣은 돈과 이익을 null 로 둔다.
 */
export function isaStatus(account, today) {
  const { openedOn, isaType, cashFlows, transactionsFrom, total } = account;
  const status = { accountId: account.id, name: account.name, type: isaType, taxFree: ISA.taxFree[isaType] };
  const unknown = { deposited: null, depositLeft: null, profit: null, tax: null };
  if (openedOn === null) return { ...status, openedOn, maturesOn: null, ...unknown };

  const maturesOn = `${yearOf(openedOn) + ISA.minimumYears}${openedOn.slice(4)}`;
  const isComplete = cashFlows !== null && transactionsFrom !== null && transactionsFrom <= openedOn;
  if (!isComplete) return { ...status, openedOn, maturesOn, ...unknown };

  const amountOf = (kind) => sum(cashFlows.filter((flow) => kindOf(flow) === kind).map(({ amount }) => amount));
  const deposited = amountOf("deposit");
  const carriedYears = Math.min(yearOf(today) - yearOf(openedOn), ISA.maxCarriedYears);
  const limit = multiply(ISA.yearlyDeposit, dec(carriedYears + 1));
  // 뺀 돈만큼 납입 한도가 되살아나지는 않는다.
  const profit = total && subtract(total, subtract(deposited, amountOf("withdrawal")));
  return {
    ...status,
    openedOn,
    maturesOn,
    deposited,
    depositLeft: larger(subtract(limit, deposited), ZERO),
    profit,
    tax: profit && roundMoney(percentOf(larger(subtract(profit, status.taxFree), ZERO), ISA.ratePct)),
  };
}

/* ── 계좌 배치 ──────────────────────────────────────────────── */

/** 절세 계좌 밖에 있는, 이익에 세금이 붙는 국내 상장 ETF. tax 는 지금 전부 팔 때의 최대 세금이다. */
export function fundsOutsideShelter(accounts) {
  return accounts.flatMap((account) =>
    account.holdings
      .filter((item) => item.kind === "security" && !isZero(item.quantity) && saleTaxKind(item, account.kind) === "fund")
      .map((item) => {
        const unitGain = gainPerShare(item);
        const tax = unitGain && roundMoney(fundTax(multiply(unitGain, item.quantity)));
        return { accountName: account.name, name: item.name, value: item.value, tax };
      }),
  );
}

/** 모든 계좌의 절세 현황. */
export function taxStatus(accounts, today) {
  return {
    overseas: overseasStatus(accounts, today),
    isas: accounts.filter(({ kind }) => kind === "isa").map((account) => isaStatus(account, today)),
    funds: fundsOutsideShelter(accounts),
  };
}
