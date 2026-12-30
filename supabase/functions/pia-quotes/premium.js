/**
 * 금과 국내 채권 ETF 가 평소보다 얼마나 비싼지 계산한다. 저장소나 네트워크에 의존하지 않는다.
 *
 * 채권 ETF 는 시장 가격과 NAV 의 차이(괴리율)를 본다. 금은 다르다. 금 ETF 의 NAV 는 국내 금값을 따르므로,
 * 국내 금값이 국제 금값보다 20% 비쌀 때도 괴리율은 0% 에 가깝다. 그래서 국제 금값과 비교한 웃돈을 본다.
 */

import { addDays, koreanDate } from "../../../public/core/dates.js";
import { dec, divide, multiply, subtract, sum } from "../../../public/core/decimal.js";
import { GOLD_REFERENCE } from "../../../public/core/premium.js";
import { YAHOO_CHART } from "./yahoo.js";

const AVERAGE_DAYS = 60; // 거래일. 석 달쯤이다
const MIN_DAYS = 20; // 이보다 적게 쌓였으면 평균을 믿지 않고 판정을 미룬다
const FRESH_DAYS = 7; // 연휴를 감안해, 마지막 거래가 이보다 오래되었으면 받지 못한 것으로 본다
const SCALE = 12;
const HUNDRED = dec("100");
const HOUR = 3600;
const LAST_BAR_HOUR = 14; // 날마다 14시 봉의 끝(15시)을 쓴다. 15시 봉은 국내 장이 먼저 끝나 시각이 어긋난다
const KST_OFFSET_HOURS = 9;

/** 국제 금값은 온스당 달러라 단위가 다르지만, 평균과의 비율만 쓰므로 맞추지 않는다. */
export const GOLD_URLS = [`${GOLD_REFERENCE}.KS`, "GC=F", "KRW=X"].map((code) => `${YAHOO_CHART}/${encodeURIComponent(code)}?range=6mo&interval=60m`);

/** 지켜볼 기간의 첫날. 휴일을 감안해 거래일의 두 배를 읽는다. */
export const historyFrom = (today) => addDays(today, -AVERAGE_DAYS * 2);

/**
 * 국내 금값이 국제 금값과 견주어 평균보다 몇 % 비싼지.
 * @param {object[]} payloads GOLD_URLS 순서대로 받은 시간별 시세
 */
export function goldExcess(payloads, today = koreanDate(new Date())) {
  const [domestic, world, dollar] = payloads.map(hourlyCloses);
  const byDay = new Map();
  for (const [hour, price] of domestic) {
    if (koreanHour(hour) > LAST_BAR_HOUR || !world.has(hour) || !dollar.has(hour)) continue;
    // 시각 순서로 오므로 그날의 마지막 값이 남는다.
    byDay.set(koreanDate(new Date(hour * HOUR * 1000)), divide(divide(price, world.get(hour), SCALE), dollar.get(hour), SCALE));
  }
  const days = [...byDay];
  if (days.length === 0 || days.at(-1)[0] < addDays(today, -FRESH_DAYS)) throw new Error("금의 웃돈을 계산할 최근 시세가 없습니다.");
  const average = averageOf(days.slice(0, -1).map(([, ratio]) => ratio));
  if (average === null) throw new Error("금의 평균 웃돈을 계산할 만큼 시세가 없습니다.");
  return subtract(multiply(divide(days.at(-1)[1], average, SCALE), HUNDRED), HUNDRED);
}

/** 괴리율(%). 양수면 시장 가격이 NAV 보다 비싸다. */
export const deviationPct = ({ price, nav }) => subtract(multiply(divide(dec(price), dec(nav), SCALE), HUNDRED), HUNDRED);

/**
 * 지금의 괴리율이 평균보다 몇 %p 높은지. 기록이 모자라면 null.
 * @param {{date: string, pct: string}[]} history 날짜의 역순. 오늘의 행은 평균에서 뺀다
 */
export function bondExcess({ date: today, pct }, history) {
  const average = averageOf(history.filter(({ date }) => date < today).reverse().map((row) => dec(row.pct)));
  return average === null ? null : subtract(pct, average);
}

/** @param {import("../../../public/core/decimal.js").Dec[]} values 날짜순 */
function averageOf(values) {
  const recent = values.slice(-AVERAGE_DAYS);
  return recent.length < MIN_DAYS ? null : divide(sum(recent), dec(String(recent.length)), SCALE);
}

/** 시각(1970년부터의 시간 수) → 그 시간의 마지막 가격. 정각이 아닌 마지막 봉도 그 시간의 값으로 본다. */
function hourlyCloses(payload) {
  const result = payload?.chart?.result?.[0];
  const closes = result?.indicators?.quote?.[0]?.close;
  if (!Array.isArray(result?.timestamp) || !Array.isArray(closes)) throw new Error("금의 웃돈을 계산할 시세를 읽지 못했습니다.");
  return new Map(
    result.timestamp.flatMap((seconds, index) => (closes[index] > 0 ? [[Math.floor(seconds / HOUR), dec(String(closes[index]))]] : [])),
  );
}

const koreanHour = (hour) => (hour + KST_OFFSET_HOURS) % 24;
