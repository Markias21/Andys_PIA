/**
 * 금과 국내 채권 ETF 가 평소보다 비싸거나 싼지 판정한다. 저장소나 네트워크에 의존하지 않는다.
 *
 * 채권 ETF 는 시장 가격과 NAV 의 차이(괴리율)를 본다. 금은 다르다. 금 ETF 의 NAV 는 국내 금값을 따르므로,
 * 국내 금값이 국제 금값보다 20% 비쌀 때도 괴리율은 0% 에 가깝다. 그래서 국제 금값과 비교한 웃돈을 본다.
 *
 * 알리기만 하며 주문안과 목표 비중에는 쓰지 않는다.
 */

import { addDays, koreanDate } from "../../../public/core/dates.js";
import { ZERO, compare, dec, divide, multiply, subtract, sum } from "../../../public/core/decimal.js";
import { YAHOO_CHART } from "./rankData.js";

export const LIMIT_PCT = dec("1"); // 평균에서 이만큼(%p) 벗어나면 알린다
export const GOLD_KEY = "gold"; // 국내 금은 종목이 달라도 웃돈이 같으므로 하나로 본다

const AVERAGE_DAYS = 60; // 거래일. 석 달쯤이다
const MIN_DAYS = 20; // 이보다 적게 쌓였으면 평균을 믿지 않고 판정을 미룬다
const FRESH_DAYS = 7; // 연휴를 감안해, 마지막 거래가 이보다 오래되었으면 받지 못한 것으로 본다
const SCALE = 12;
const HUNDRED = dec("100");
const HOUR = 3600;
const LAST_BAR_HOUR = 14; // 날마다 14시 봉의 끝(15시)을 쓴다. 15시 봉은 국내 장이 먼저 끝나 시각이 어긋난다
const KST_OFFSET_HOURS = 9;

/** 국제 금값은 온스당 달러라 단위가 다르지만, 평균과의 비율만 쓰므로 맞추지 않는다. */
export const GOLD_URLS = ["411060.KS", "GC=F", "KRW=X"].map((code) => `${YAHOO_CHART}/${encodeURIComponent(code)}?range=6mo&interval=60m`);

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
export function bondExcess(fund, history) {
  const average = averageOf(history.filter(({ date }) => date < fund.date).reverse().map(({ pct }) => dec(pct)));
  return average === null ? null : subtract(deviationPct(fund), average);
}

/** @param {import("../../../public/core/decimal.js").Dec[]} values 날짜순 */
function averageOf(values) {
  const recent = values.slice(-AVERAGE_DAYS);
  return recent.length < MIN_DAYS ? null : divide(sum(recent), dec(String(recent.length)), SCALE);
}

/**
 * 새 상태와 알릴 말. 한 번 벗어나면 평균에 닿을 때까지 같은 상태로 본다. 그래야 기준선을 오가며 되풀이해 알리지 않는다.
 * @param {{key: string, name: string, excess: import("../../../public/core/decimal.js").Dec}} item
 * @param {"high" | "low" | null} notified 마지막으로 알린 상태
 * @returns {{side: "high" | "low" | null, message: {title: string, body: string, path: string} | null}}
 */
export function premiumNoticeFor({ key, name, excess }, notified) {
  const side = sideOf(excess, notified);
  if (side === notified) return { side, message: null };
  const gap = `${Math.abs(Number(excess)).toFixed(1)}%${key === GOLD_KEY ? "" : "p"}`;
  const standard = key === GOLD_KEY ? "국제 금값과 비교한 최근 석 달의 평균" : "최근 석 달의 평균 괴리율";
  const texts = {
    high: [`${name} 가격이 평소보다 비쌉니다`, `${standard}보다 ${gap} 높습니다.\n팔았다가 다시 살 수도 있지만, 그 사이에 가격이 오르면 더 비싸게 사게 됩니다.`],
    low: [`${name} 가격이 평소보다 쌉니다`, `${standard}보다 ${gap} 낮습니다.\n살 계획이 있다면 지금이 유리합니다.`],
  };
  if (side !== null) return { side, message: toMessage(texts[side]) };
  // 쌌다가 돌아온 때에는 할 일이 없으므로 상태만 지운다.
  return {
    side,
    message: notified === "high" ? toMessage([`${name} 가격이 평소 수준으로 돌아왔습니다`, `${standard}과 비슷해졌습니다.\n비쌀 때 팔아 두었다면 다시 살 때입니다.`]) : null,
  };
}

function sideOf(excess, notified) {
  if (compare(excess, LIMIT_PCT) >= 0) return "high";
  if (compare(excess, subtract(ZERO, LIMIT_PCT)) <= 0) return "low";
  const direction = compare(excess, ZERO);
  return (notified === "high" && direction > 0) || (notified === "low" && direction < 0) ? notified : null;
}

const toMessage = ([title, body]) => ({ title, body, path: "investments" });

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
