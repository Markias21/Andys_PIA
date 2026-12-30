/** 금과 채권 ETF 가 평소보다 비싸거나 싼지 가리는 기준. 웹앱과 알림 함수가 같은 기준을 쓴다. */

import { ZERO, compare, dec, subtract } from "./decimal.js";

/** 국내 금값을 대표하는 종목(ACE KRX금현물). 국내 금은 종목이 달라도 웃돈이 같다. */
export const GOLD_REFERENCE = "411060";

/**
 * 평소와의 차이가 cautionPct 이상이면 새로 살 때 주의하고, alertPct 이상이면 휴대폰으로 알린다.
 * 금은 하루에도 1% 가까이 움직이므로 채권보다 넓게 잡는다.
 */
const LIMITS = {
  gold: { cautionPct: dec("3"), alertPct: dec("10") },
  bond: { cautionPct: dec("1"), alertPct: dec("1") },
};

/** @returns {"high" | "low" | null} */
export const alertSide = (kind, excess) => sideOf(excess, LIMITS[kind].alertPct);

/** @returns {{side: "high" | "low" | null, level: "ok" | "caution" | "warning"}} */
export function premiumState(kind, excess) {
  const { cautionPct, alertPct } = LIMITS[kind];
  const side = sideOf(excess, cautionPct);
  const level = side === null ? "ok" : sideOf(excess, alertPct) === null ? "caution" : "warning";
  return { side, level };
}

function sideOf(excess, limit) {
  if (compare(excess, limit) >= 0) return "high";
  return compare(excess, subtract(ZERO, limit)) <= 0 ? "low" : null;
}
