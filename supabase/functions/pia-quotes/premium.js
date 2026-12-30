/**
 * 금과 국내 채권 ETF 가 제값보다 얼마나 비싼지 계산한다. 저장소나 네트워크에 의존하지 않는다.
 *
 * 채권 ETF 는 시장 가격과 NAV 의 차이(괴리율)를 본다. 금은 다르다. 금 ETF 의 NAV 는 국내 금값을 따르므로,
 * 국내 금값이 국제 금값보다 20% 비쌀 때도 괴리율은 0% 에 가깝다. 그래서 국제 금값과 비교한 웃돈을 본다.
 */

import { addDays } from "../../../public/core/dates.js";
import { dec, divide, multiply, subtract, sum } from "../../../public/core/decimal.js";
import { YAHOO_CHART } from "./yahoo.js";

const AVERAGE_DAYS = 60; // 거래일. 석 달쯤이다
const MIN_DAYS = 20; // 이보다 적게 쌓였으면 평균을 믿지 않고 판정을 미룬다
const SCALE = 12;
const HUNDRED = dec("100");
const GRAMS_PER_OUNCE = dec("31.1034768"); // 금을 재는 트로이온스
const MAX_GAP_SECONDS = 24 * 60 * 60; // 미국의 휴일에는 하루 가까이 새 가격이 없다

/** 국제 금값(온스당 달러)과 원/달러 환율의 15분 봉. 국내 장의 긴 연휴를 감안해 한 달치를 읽는다. */
export const WORLD_GOLD_URLS = ["GC=F", "KRW=X"].map((code) => `${YAHOO_CHART}/${encodeURIComponent(code)}?range=1mo&interval=15m`);

/** 지켜볼 기간의 첫날. 휴일을 감안해 거래일의 두 배를 읽는다. */
export const historyFrom = (today) => addDays(today, -AVERAGE_DAYS * 2);

/**
 * 국내 금값이 원화로 바꾼 국제 금값보다 몇 % 비싼지. 국내 장이 끝난 뒤에도 국제 금값은 움직이므로, 국내에서 거래된 시각의 값과 견준다.
 * @param {{price: string, traded_at: string | null}} quote KRX 금현물의 1g 당 가격
 * @param {object[]} payloads WORLD_GOLD_URLS 순서대로 받은 시세
 */
export function goldPremiumPct({ price, traded_at }, payloads) {
  const tradedAt = Date.parse(traded_at) / 1000;
  if (Number.isNaN(tradedAt)) throw new Error("국내 금의 거래 시각이 없습니다.");
  const [ounce, dollar] = payloads.map((payload) => priceAt(payload, tradedAt));
  return subtract(multiply(divide(multiply(dec(price), GRAMS_PER_OUNCE), multiply(ounce, dollar), SCALE), HUNDRED), HUNDRED);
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

/** 그 시각의 가격. 그때 열려 있던 봉이나 바로 앞의 봉을 쓴다. */
function priceAt(payload, seconds) {
  const result = payload?.chart?.result?.[0];
  const closes = result?.indicators?.quote?.[0]?.close;
  if (!Array.isArray(result?.timestamp) || !Array.isArray(closes)) throw new Error("국제 금값과 환율을 읽지 못했습니다.");
  const index = result.timestamp.findLastIndex((at, position) => at <= seconds && closes[position] > 0);
  if (index < 0 || seconds - result.timestamp[index] > MAX_GAP_SECONDS) throw new Error("국내 금이 거래된 시각의 국제 금값이나 환율이 없습니다.");
  return dec(String(closes[index]));
}
