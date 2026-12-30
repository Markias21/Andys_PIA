/**
 * 순위를 정할 월별 수익률. 국내에 상장된 ETF 의 종가와 분배금으로 계산한다.
 *
 * 채권 ETF 는 한 해의 이자를 한두 번에 나누어 주므로, 분배금을 빼면 순위가 틀린다.
 * 네이버의 지난 시세에는 분배금이 없어 야후 파이낸스를 쓴다. 응답 모양을 아는 곳은 여기뿐이다.
 */

import { addDays, koreanDate } from "../../../public/core/dates.js";
import { add, divide, sum } from "../../../public/core/decimal.js";
import { RANK_ROLES } from "../../../public/core/ranking.js";

/** 자산마다 기준으로 삼는 ETF. 여러 개면 수익률을 똑같이 나누어 평균한다. 주식은 백테스트처럼 환노출과 환헤지가 절반씩이다. */
export const REFERENCES = {
  stock: ["379800", "449180"], // KODEX 미국S&P500, KODEX 미국S&P500(H)
  gold: ["411060"], // ACE KRX금현물
  bond10: ["471230"], // KODEX 국고채10년액티브. 분배금이 12월 중순에 나와 월말 전에 반영된다
};

export const YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart";
// 야후는 브라우저의 긴 User-Agent 를 흉내 내면 429 로 거부하고, 이 값은 받아 준다.
export const YAHOO_HEADERS = { "User-Agent": "Mozilla/5.0" };

const GROWTH_SCALE = 12;
const LAST_DAYS = 7; // 월말의 연휴를 감안해, 그달의 마지막 거래일이 이 안에 있어야 다 받은 것으로 본다

export const chartUrl = (code) => `${YAHOO_CHART}/${code}.KS?range=3y&interval=1d&events=div`;

/** @returns {{closes: [string, string][], dividends: [string, string][]}} 한국 날짜와 금액 */
export function parseChart(payload) {
  const result = payload?.chart?.result?.[0];
  const values = result?.indicators?.quote?.[0]?.close;
  if (!Array.isArray(result?.timestamp) || !Array.isArray(values)) throw new Error("순위를 정할 시세를 읽지 못했습니다.");
  const dateOf = (seconds) => koreanDate(new Date(seconds * 1000));
  return {
    closes: result.timestamp.flatMap((seconds, index) => (values[index] > 0 ? [[dateOf(seconds), String(values[index])]] : [])),
    dividends: Object.values(result.events?.dividends ?? {}).map(({ date, amount }) => [dateOf(date), String(amount)]),
  };
}

/**
 * 달마다 몇 배가 되었는지. through 까지만 계산하며, 그달의 시세가 끝까지 없으면 오류로 알린다.
 * @param {string} through 순위를 정할 달 (예: "2026-12")
 * @returns {Map<string, import("../../../public/core/decimal.js").Dec>}
 */
export function monthlyGrowths({ closes, dividends }, through) {
  const last = new Map(closes.map(([date, close]) => [date.slice(0, 7), { date, close }]));
  if (!last.has(through) || last.get(through).date < addDays(monthEnd(through), -LAST_DAYS)) {
    throw new Error(`${through} 월말 시세가 아직 없습니다.`);
  }
  const months = [...last.keys()].filter((month) => month <= through).sort();
  return new Map(
    months.slice(1).map((month, index) => {
      const paid = sum(dividends.filter(([date]) => date.startsWith(month)).map(([, amount]) => amount));
      return [month, divide(add(last.get(month).close, paid), last.get(months[index]).close, GROWTH_SCALE)];
    }),
  );
}

/** 모든 ETF 에 있는 달만 남기고, 자산마다 하나로 평균한다. 중간에 빠진 달이 있으면 오류로 알린다. */
export function combineGrowths(byCode) {
  const all = [...byCode.values()];
  const months = [...all[0].keys()].filter((month) => all.every((growths) => growths.has(month)));
  if (months.some((month, index) => index > 0 && nextMonth(months[index - 1]) !== month)) throw new Error("빠진 달의 시세가 있습니다.");
  const growths = Object.fromEntries(
    RANK_ROLES.map(({ code }) => [
      code,
      months.map((month) => divide(sum(REFERENCES[code].map((etf) => byCode.get(etf).get(month))), REFERENCES[code].length, GROWTH_SCALE)),
    ]),
  );
  return { months, growths };
}

const nextMonth = (month) => addDays(monthEnd(month), 1).slice(0, 7);

function monthEnd(month) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}
