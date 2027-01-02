/**
 * 자산군 비중 계산과 리밸런싱 제안.
 *
 * 저장소나 네트워크에 의존하지 않는 순수 계산 모듈이다.
 * 모든 금액·비율은 Dec 로 다루어 부동소수점 오차를 피한다.
 */

import { ZERO, add, compare, dec, divide, multiply, quantize, subtract, sum } from "./decimal.js";

const MONEY_SCALE = 0; // 금액은 원 단위로 반올림
const RATIO_SCALE = 2; // 비율은 소수점 둘째 자리까지 (%)

const HUNDRED = dec("100");

/** 목표가 1% 이하면 1주만 달라도 상대 비율로는 크게 벗어난다. 그래서 1%p 이상 벗어나야 경고나 주의로 본다. */
const SMALL_TARGET_PCT = dec("1");
const SMALL_TARGET_GAP = dec("1");

/** 목표에서 벗어날 수 있는 최대 비율(%). 아래로는 비중이 0% 가 되는 100% 가 끝이다. */
export const MAX_BELOW_PCT = "100";
export const MAX_ABOVE_PCT = "1000";

export function roundMoney(value) {
  return quantize(value, MONEY_SCALE);
}

export function roundRatio(value) {
  return quantize(value, RATIO_SCALE);
}

/**
 * 보유 자산 하나의 원화 평가액 = 수량 × 단가 × 환율.
 * rate 는 자산 통화 1단위당 원화이며, 원화 자산이면 1 이다.
 */
export function holdingValue(quantity, price, rate = 1) {
  return roundMoney(multiply(multiply(quantity, price), rate));
}

export function totalValue(positions) {
  return sum(positions.map((position) => position.currentValue));
}

/**
 * 각 자산군의 현재 비중과 목표까지 필요한 매수/매도 금액을 계산한다.
 *
 * @param {{name: string, targetRatio: unknown, currentValue: unknown}[]} positions
 *        targetRatio 는 퍼센트 (40 이면 40%), currentValue 는 현재 평가액.
 * @param {{warning: Range, caution: Range} | null} thresholds
 *        생략하면(null) 경고/주의 판정을 하지 않고 전부 "ok" 로 둔다.
 * @param {unknown} cash 아직 투자하지 않은 현금. 비중에는 넣지 않고, 목표 금액에는 나누어 더한다.
 * @returns 자산군별 계산 결과. difference 가 양수면 매수, 음수면 매도.
 */
export function buildRebalancePlan(positions, thresholds = null, cash = ZERO) {
  const total = totalValue(positions);
  const investable = add(total, cash);
  const hasValue = total.units > 0n;

  return positions.map((position) => {
    const currentValue = roundMoney(position.currentValue);
    const currentRatio = hasValue
      ? divide(multiply(position.currentValue, HUNDRED), total, RATIO_SCALE)
      : quantize(ZERO, RATIO_SCALE);
    const targetRatio = roundRatio(position.targetRatio);
    const targetValue = divide(multiply(investable, position.targetRatio), HUNDRED, MONEY_SCALE);
    const difference = subtract(targetValue, currentValue);

    return {
      name: position.name,
      targetRatio,
      currentRatio,
      currentValue,
      targetValue,
      difference,
      action: actionFor(difference),
      alertLevel:
        hasValue && thresholds
          ? alertLevelFor(currentRatio, targetRatio, thresholds)
          : "ok",
    };
  });
}

function actionFor(difference) {
  if (difference.units > 0n) return "buy";
  return difference.units < 0n ? "sell" : "hold";
}

/**
 * 목표 비중에서 얼마나 벗어났는지로 경고/주의 단계를 매긴다.
 * 임계치는 목표 비중에 대한 상대 비율(%)이고, 아래로 벗어날 때와 위로 벗어날 때를 따로 정한다.
 * 예: 목표 50%, 경고 임계치가 아래로 10%, 위로 30% 면 실제 비중이 45% 이하이거나 65% 이상일 때 경고다.
 * 목표가 SMALL_TARGET_PCT 이하인 자산군은 SMALL_TARGET_GAP 이상 벗어났을 때만 본다.
 *
 * @typedef {{below: unknown, above: unknown}} Range
 * @param {{warning: Range, caution: Range}} thresholds
 */
export function alertLevelFor(currentRatio, targetRatio, { warning, caution }) {
  const difference = subtract(currentRatio, targetRatio);
  const direction = compare(difference, ZERO);
  if (direction === 0) return "ok";

  const side = direction < 0 ? "below" : "above";
  const deviation = direction < 0 ? subtract(ZERO, difference) : difference;
  if (compare(targetRatio, SMALL_TARGET_PCT) <= 0 && compare(deviation, SMALL_TARGET_GAP) < 0) return "ok";
  const isBeyond = (range) => compare(deviation, divide(multiply(targetRatio, range[side]), HUNDRED, RATIO_SCALE)) >= 0;
  if (isBeyond(warning)) return "warning";
  return isBeyond(caution) ? "caution" : "ok";
}
