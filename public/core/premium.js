/** 금과 채권 ETF 가 비싸거나 싼지 가리는 기준. 웹앱과 알림 함수가 같은 기준을 쓴다. */

import { ZERO, compare, dec, subtract } from "./decimal.js";

/** KRX 금현물 1kg. 가격은 1g 당 원화이며, 국내 금값을 대표한다. */
export const GOLD_SYMBOL = "M04020000";

/**
 * 차이가 cautionPct 이상이면 새로 살 때 주의하고, alertPct 이상이면 휴대폰으로 알린다. 그 뒤 backPct 이하가 되면 돌아온 것으로 본다.
 * 금은 국제 금값보다, 채권은 평균 괴리율보다 비싼 정도다. 금의 기준은 2014년부터의 시세로 정했다(Decisions.md).
 */
const LIMITS = {
  gold: { cautionPct: dec("3"), alertPct: dec("5"), backPct: dec("0.5") },
  bond: { cautionPct: dec("1"), alertPct: dec("1"), backPct: ZERO },
};

/**
 * 알림의 새 상태. 한 번 벗어나면 돌아올 때까지 같은 상태로 본다. 그래야 기준선을 오가며 되풀이해 알리지 않는다.
 * @param {"high" | "low" | null} notified 마지막으로 알린 상태
 */
export function alertSide(kind, excess, notified) {
  const { alertPct, backPct } = LIMITS[kind];
  const side = sideOf(excess, alertPct);
  if (side !== null || notified === null) return side;
  const isBack = notified === "high" ? compare(excess, backPct) <= 0 : compare(excess, subtract(ZERO, backPct)) >= 0;
  return isBack ? null : notified;
}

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
