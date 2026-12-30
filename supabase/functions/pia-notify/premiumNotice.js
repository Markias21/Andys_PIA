/**
 * 금과 국내 채권 ETF 의 가격이 평소와 다를 때 알릴 말. 저장소나 네트워크에 의존하지 않는다.
 * 알리기만 하며 주문안과 목표 비중에는 쓰지 않는다.
 */

import { ZERO, compare } from "../../../public/core/decimal.js";
import { alertSide } from "../../../public/core/premium.js";

const TEXTS = {
  gold: {
    standard: "국제 금값과 비교한 최근 석 달의 평균",
    unit: "%",
    high: "국내 금의 일부를 해외 금 ETF 로 잠시 바꾸는 것을 고려해 보세요. 새로 사는 것은 미루는 편이 좋습니다.",
    back: "해외 금 ETF 로 바꿔 둔 것이 있다면 국내 금으로 되돌릴 때입니다.",
  },
  bond: {
    standard: "최근 석 달의 평균 괴리율",
    unit: "%p",
    high: "새로 사는 것은 미루는 편이 좋습니다.",
    back: "미뤄 둔 매수가 있다면 이제 사도 됩니다.",
  },
};
const LOW_TEXT = "살 계획이 있다면 지금이 유리합니다.";

/**
 * 새 상태와 알릴 말. 한 번 벗어나면 평균에 닿을 때까지 같은 상태로 본다. 그래야 기준선을 오가며 되풀이해 알리지 않는다.
 * @param {{kind: "gold" | "bond", name: string, excess: import("../../../public/core/decimal.js").Dec}} item
 * @param {"high" | "low" | null} notified 마지막으로 알린 상태
 * @returns {{side: "high" | "low" | null, message: {title: string, body: string, path: string} | null}}
 */
export function premiumNoticeFor({ kind, name, excess }, notified) {
  const side = alertSide(kind, excess) ?? (isBack(excess, notified) ? null : notified);
  if (side === notified) return { side, message: null };
  const { standard, unit, high, back } = TEXTS[kind];
  const gap = `${Math.abs(Number(excess)).toFixed(1)}${unit}`;
  if (side === "high") return { side, message: toMessage(`${name} 가격이 평소보다 비쌉니다`, `${standard}보다 ${gap} 높습니다.\n${high}`) };
  if (side === "low") return { side, message: toMessage(`${name} 가격이 평소보다 쌉니다`, `${standard}보다 ${gap} 낮습니다.\n${LOW_TEXT}`) };
  // 쌌다가 돌아온 때에는 할 일이 없으므로 상태만 지운다.
  return { side, message: notified === "high" ? toMessage(`${name} 가격이 평소 수준으로 돌아왔습니다`, back) : null };
}

function isBack(excess, notified) {
  const direction = compare(excess, ZERO);
  return notified === "high" ? direction <= 0 : direction >= 0;
}

const toMessage = (title, body) => ({ title, body, path: "investments" });
