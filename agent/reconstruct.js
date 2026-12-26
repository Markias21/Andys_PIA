/**
 * 실행기가 꺼져 있던 날의 잔고와 평가액을 거래내역으로 되살린다. 저장소를 부르지 않는 순수 계산이다.
 *
 * 꺼지기 전의 잔고에 그 사이의 거래를 더한 결과가 다시 켠 뒤의 잔고와 수량, 현금까지 정확히 같을 때만 답한다.
 * 결제되지 않은 매매는 거래내역에 아직 없을 수 있어 맞지 않는다. 그때는 결제된 뒤에 다시 계산하면 된다.
 */

import { BASE_CURRENCY } from "../public/core/currency.js";
import { ZERO, add, compare, dec, isZero, subtract, sum } from "../public/core/decimal.js";
import { holdingValue } from "../public/core/rebalance.js";
import { addDays } from "../public/core/dates.js";
import { isSameSymbol } from "./symbols.js";

/**
 * 하루의 잔고. 현금은 종목 코드가 비어 있고 수량이 금액이다. 수량이 0 인 것은 없다.
 * @typedef {[currency: string, symbol: string, quantity: string][]} Balance
 */

const CASH = "";
const ONE = dec("1");
const RETRY_DAYS = 30; // 다시 켠 뒤 이만큼 지나도 맞지 않으면 더 시도하지 않는다. 결제는 길어도 며칠이면 끝난다.

/** 그날 이전의 마지막 종가를 찾는 범위. 가장 긴 연휴보다 길다. */
export const PRICE_LOOKBACK_DAYS = 14;

/** 코드 없이 직접 입력한 종목이 있으면 과거 시세를 알 수 없으므로 null. @returns {Balance | null} */
export function balanceOf(holdings) {
  const owned = holdings.filter(({ quantity }) => !isZero(quantity));
  if (owned.some(({ kind, symbol }) => kind === "security" && symbol === "")) return null;
  const changes = owned.map(({ kind, currency, symbol, quantity }) => [
    currency,
    kind === "cash" ? CASH : symbol,
    quantity,
  ]);
  return toBalance(combine(changes));
}

/**
 * 확정된 기록 사이에 비었거나 추정값만 있는 기간.
 * @param {{date: string, isEstimate: boolean}[]} history 날짜순
 * @returns {{before: string, after: string}[]} 기간 바로 앞과 뒤의 확정된 날짜
 */
export function gapsOf(history, today) {
  const dates = history.filter(({ isEstimate }) => !isEstimate).map(({ date }) => date);
  const oldest = addDays(today, -RETRY_DAYS);
  return dates
    .slice(1)
    .map((after, index) => ({ before: dates[index], after }))
    .filter(({ before, after }) => after >= oldest && addDays(before, 1) < after);
}

/**
 * 두 기록 사이 날들의 하루가 끝났을 때의 잔고. 거래내역으로 설명되지 않으면 null.
 *
 * 두 기록은 하루 중 아무 때나 남긴 것이라, 그날의 거래 중 일부만 들어 있을 수 있다. 앞 기록 뒤에 일어난 거래와
 * 뒤 기록 전에 일어난 거래를 차례로 나누어 보고, 맞는 경우가 하나로 정해질 때만 답한다.
 *
 * @param {{date: string, balance: Balance}} before
 * @param {{date: string, balance: Balance}} after
 * @param {object[]} transactions 앞 기록의 날짜부터 받은 거래내역
 * @returns {{date: string, balance: Balance}[] | null}
 */
export function balancesBetween(before, after, transactions) {
  const known = [...before.balance, ...after.balance];
  const effects = transactions
    .toSorted((a, b) => `${a.date}|${a.number}`.localeCompare(`${b.date}|${b.number}`))
    .map((row) => ({ date: effectiveDate(row), changes: changesOf(row, known) }))
    .filter(({ date }) => date === null || (date >= before.date && date <= after.date));
  if (effects.some(({ date, changes }) => date === null || changes === null)) return null;

  const changesOn = (filter) => effects.filter(({ date }) => filter(date)).map(({ changes }) => changes);
  const firstDay = changesOn((date) => date === before.date);
  const middle = changesOn((date) => date > before.date && date < after.date).flat();
  const lastDay = changesOn((date) => date === after.date);

  const missing = [...after.balance, ...negated([...before.balance, ...middle])];
  const wanted = new Set(
    range(lastDay.length).map((count) => keyOf([...missing, ...negated(lastDay.slice(0, count).flat())])),
  );
  const matches = new Map(
    range(firstDay.length)
      .map((count) => firstDay.slice(count).flat())
      .map((changes) => [keyOf(changes), changes]),
  );
  const found = [...matches].filter(([key]) => wanted.has(key));
  if (found.length !== 1) return null;

  const start = [...before.balance, ...found[0][1]];
  const days = [];
  for (let date = addDays(before.date, 1); date < after.date; date = addDays(date, 1)) {
    const total = combine([...start, ...changesOn((day) => day > before.date && day <= date).flat()]);
    // 갖고 있지 않은 것을 판 셈이 되면 거래의 날짜를 잘못 읽은 것이다.
    if ([...total.values()].some((quantity) => compare(quantity, ZERO) < 0)) return null;
    days.push({ date, balance: toBalance(total) });
  }
  return days;
}

/**
 * 그날의 원화 평가액. 필요한 종가나 환율이 하나라도 없으면 null.
 * @param {Map<string, [string, import("../public/core/decimal.js").Dec][]>} closes 종목별 [날짜, 종가], 날짜순
 * @param {Map<string, [string, import("../public/core/decimal.js").Dec][]>} rates 통화별 [날짜, 1단위당 원화], 날짜순
 */
export function valueOn(date, balance, closes, rates) {
  const values = balance.map(([currency, symbol, quantity]) => {
    const rate = currency === BASE_CURRENCY ? ONE : latest(rates.get(currency), date);
    const price = symbol === CASH ? ONE : latest(closes.get(symbol), lastSession(currency, date));
    return rate === null || price === null ? null : holdingValue(dec(quantity), price, rate);
  });
  return values.includes(null) ? null : sum(values);
}

/** 한국에서 하루가 끝날 때 미국의 그날 장은 아직 끝나지 않았다. */
function lastSession(currency, date) {
  return currency === "USD" ? addDays(date, -1) : date;
}

function latest(days = [], date) {
  const day = days.findLast(([at]) => at <= date);
  return day && day[0] >= addDays(date, -PRICE_LOOKBACK_DAYS) ? day[1] : null;
}

/**
 * 잔고가 바뀐 날. 잔고의 수량과 현금은 매매가 체결되면 바로 바뀌지만 거래내역의 날짜는 결제일이다.
 * 체결일을 모르는 매매는 언제 반영되었는지 알 수 없어 null.
 */
function effectiveDate({ flow, date, tradedOn }) {
  return flow === "buy" || flow === "sell" ? tradedOn : date;
}

/** 거래 하나가 잔고에 더하고 뺀 것. 환전이나 입출고처럼 방향을 알 수 없는 거래는 null. */
function changesOf({ flow, currency, symbol, quantity, amount }, known) {
  const [came, went] = [[[currency, CASH, amount]], negated([[currency, CASH, amount]])];
  if (flow === "in") return came;
  if (flow === "out") return went;
  if (flow === "other") return quantity === null && isZero(amount) ? [] : null;
  if (quantity === null) return null;
  const saved = known.find(([unit, code]) => unit === currency && code !== CASH && isSameSymbol(code, symbol));
  const stock = [[currency, saved?.[1] ?? symbol, quantity]];
  return flow === "buy" ? [...stock, ...went] : [...negated(stock), ...came];
}

function negated(changes) {
  return changes.map(([currency, symbol, quantity]) => [currency, symbol, subtract(ZERO, dec(quantity))]);
}

/** 같은 종목과 같은 통화의 변화를 더한다. 남는 것이 없으면 뺀다. */
function combine(changes) {
  const total = new Map();
  for (const [currency, symbol, quantity] of changes) {
    const key = `${currency}|${symbol}`;
    total.set(key, add(total.get(key) ?? ZERO, dec(quantity)));
  }
  return new Map([...total].filter(([, quantity]) => !isZero(quantity)));
}

/** @returns {Balance} */
function toBalance(total) {
  return [...total].map(([key, quantity]) => [...key.split("|"), plainText(quantity)]);
}

/** 순서와 표기가 달라도 내용이 같으면 같은 문자열. */
function keyOf(changes) {
  return [...combine(changes)].map(([key, quantity]) => `${key}|${plainText(quantity)}`).sort().join(" ");
}

/** "80.500" → "80.5" */
function plainText(quantity) {
  const text = String(quantity);
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

/** 0 부터 count 까지. */
function range(count) {
  return Array.from({ length: count + 1 }, (_, index) => index);
}
