/**
 * 강한 자산에 더하기: 주식, 금, 국채 10년 중 최근에 가장 강한 자산의 목표 비중을 늘린다.
 *
 * 순위는 한 달에 한 번 월말 가격으로 정하고 다음 달 내내 쓴다. 전술 메뉴의 '강한 자산으로 옮김' 과 같은 규칙이지만,
 * 실제 주문으로 이어지므로 Dec 로 따로 계산한다. 두 결과가 같은지는 테스트가 확인한다.
 */

import { ZERO, add, compare, dec, divide, minimum, multiply, subtract, sum } from "./decimal.js";

/** 순위를 비교하는 자산. DB 의 check 제약(supabase/schema.sql)과 값을 맞춘다. */
export const RANK_ROLES = [
  { code: "stock", label: "주식" },
  { code: "gold", label: "금" },
  { code: "bond10", label: "국채 10년" },
];
export const DEFAULT_RANK_SHIFT_PCT = "25";
const LEAST_LAGGARD_PCT = dec("1"); // 꼴찌도 모두 팔지 않고 이만큼은 남긴다

export const isRankRole = (code) => RANK_ROLES.some((role) => role.code === code);
export const rankLabel = (code) => RANK_ROLES.find((role) => role.code === code).label;

const GUESSES = [
  [null, /단기|현금|예금|금리|금융|(^|\D)[1-5]년/],
  ["bond10", /채권|국채|국고채|10년/],
  ["gold", /금|골드|gold/i],
  ["stock", /주식|지수|S&P|나스닥|코스피|주$/i],
];

/** 자산군의 이름으로 순위에서 맡을 자산을 짐작한다. 모르면 null. */
export const guessRankRole = (name) => GUESSES.find(([, pattern]) => pattern.test(name))?.[0] ?? null;

/* ── 순위 ───────────────────────────────────────────────────── */

const HUNDRED = dec("100");
const ONE = dec("1");
const GROWTH_SCALE = 12;
const PERCENT_SCALE = 2;
const BUFFER_PCT = "5"; // 다른 자산이 지금 자산을 이만큼 앞서야 순위를 바꾼다

/** 보는 기간과 그 기간을 치는 정도. unit 은 12개월의 크기로 맞추는 값(12 ÷ 개월 수의 제곱근)이다. */
const PERIODS = [
  { months: 3, weight: "1", unit: "2" },
  { months: 6, weight: "1", unit: "1.414213562" },
  { months: 12, weight: "1.5", unit: "1" },
];
const LONGEST = Math.max(...PERIODS.map(({ months }) => months));
const TOTAL_WEIGHT = sum(PERIODS.map(({ weight }) => weight));

/**
 * 달마다의 순위. 처음 12개월은 수익률이 모자라 정하지 않는다.
 *
 * @param {string[]} months 빠진 달이 없는 순서
 * @param {Record<string, import("./decimal.js").Dec[]>} growths 자산별로 그달에 몇 배가 되었는지. months 와 같은 순서다
 * @returns {{month: string, leader: string, laggard: string, details: Record<string, {returns: Record<string, string>, score: string}>}[]}
 */
export function rankMonths(months, growths) {
  const codes = RANK_ROLES.map(({ code }) => code);
  const results = [];
  let [leader, laggard] = [null, null];
  for (let end = LONGEST; end <= months.length; end += 1) {
    const readings = new Map(codes.map((code) => [code, readingOf(growths[code].slice(0, end))]));
    const scoreOf = (code) => readings.get(code).score;
    const best = codes.reduce((top, code) => (compare(scoreOf(code), scoreOf(top)) > 0 ? code : top));
    const worst = codes.reduce((bottom, code) => (compare(scoreOf(code), scoreOf(bottom)) < 0 ? code : bottom));
    const isFarFrom = (a, b) => compare(subtract(scoreOf(a), scoreOf(b)), BUFFER_PCT) >= 0;
    if (leader === null || isFarFrom(best, leader)) leader = best;
    if (laggard === null || isFarFrom(laggard, worst)) laggard = worst;
    const details = Object.fromEntries(
      codes.map((code) => {
        const { returns, score } = readings.get(code);
        return [code, { returns, score: divide(score, ONE, PERCENT_SCALE).toString() }];
      }),
    );
    results.push({ month: months[end - 1], leader, laggard, details });
  }
  return results;
}

/** 기간별 수익률(%)과, 그것을 12개월의 크기로 맞추어 평균한 점수. */
function readingOf(growths) {
  const readings = PERIODS.map((period) => {
    const grown = growths.slice(-period.months).reduce((total, growth) => divide(multiply(total, growth), ONE, GROWTH_SCALE), ONE);
    return { ...period, percent: multiply(subtract(grown, ONE), HUNDRED) };
  });
  const total = sum(readings.map(({ percent, unit, weight }) => multiply(multiply(percent, unit), weight)));
  return {
    returns: Object.fromEntries(readings.map(({ months, percent }) => [months, divide(percent, ONE, PERCENT_SCALE).toString()])),
    score: divide(total, TOTAL_WEIGHT, GROWTH_SCALE),
  };
}

/* ── 목표 비중 ──────────────────────────────────────────────── */

/** 목표 비중의 합계가 적어도 얼마여야 하는지. 강한 자산에 더하는 폭만큼 비워 둘 수 있다. */
export const leastTargetTotal = (shiftPct) => (shiftPct === null ? HUNDRED : subtract(HUNDRED, shiftPct));

/**
 * 1위 자산의 목표를 shiftPct 만큼 늘린다. 채우지 않고 남긴 비중을 먼저 넣고, 모자란 만큼만 꼴찌에서 옮긴다.
 * 꼴찌는 LEAST_LAGGARD_PCT 만큼 남기므로, 1위가 늘어나는 폭은 shiftPct 보다 작을 수 있다.
 * @param {{targetRatio: import("./decimal.js").Dec, rankRole: string | null}[]} classes 세 자산이 모두 있어야 한다
 * @returns 같은 순서의 목표 비중
 */
export function tiltTargets(classes, shiftPct, { leader, laggard }) {
  const spare = subtract(HUNDRED, sum(classes.map(({ targetRatio }) => targetRatio)));
  const filled = minimum(shiftPct, spare);
  const movable = subtract(classes.find(({ rankRole }) => rankRole === laggard)?.targetRatio ?? ZERO, LEAST_LAGGARD_PCT);
  const moved = compare(movable, ZERO) > 0 ? minimum(subtract(shiftPct, filled), movable) : ZERO;
  return classes.map(({ targetRatio, rankRole }) => {
    if (rankRole === leader) return add(targetRatio, add(filled, moved));
    return rankRole === laggard ? subtract(targetRatio, moved) : targetRatio;
  });
}
