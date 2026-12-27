/** 전술 메뉴에서 고를 수 있는 것과 입력 검증. 계산은 backtest.js 가 한다. 화면의 비중과 비율은 % 단위다. */

import { ASSETS, measure, returnPanel, simulate } from "./backtest.js";
import { compare, isDecimal, sum } from "./decimal.js";
import { MAX_ABOVE_PCT, MAX_BELOW_PCT } from "./rebalance.js";

export const ASSET_LABELS = { stock: "미국 주식", gold: "금", bond10: "국채 10년", bond2: "단기채", cash: "현금" };

export const SCENARIOS = [
  { code: "usd", label: "달러 기준" },
  { code: "goldStress", label: "금 불리한 가정" },
  { code: "krw", label: "원화 기준" },
];

export const STOCK_INDEXES = [
  { code: "sp", label: "S&P 500" },
  { code: "nqtr", label: "나스닥 종합" },
  { code: "ndx", label: "나스닥100" },
];

export const EXPOSURE_LABELS = { usd: "환노출", hedged: "환헤지", krw: "원화" };
/** 자산군마다 고를 수 있는 환 노출 방식. */
export const EXPOSURES = {
  stock: ["usd", "hedged"],
  gold: ["usd", "hedged"],
  bond10: ["usd", "hedged", "krw"],
  bond2: ["usd", "hedged", "krw"],
  cash: ["usd", "krw"],
};

/** name 은 표와 조합의 이름에 쓰는 짧은 말이다. */
export const RULE_KINDS = [
  { code: "band", label: "범위를 벗어나면" },
  { code: "december", label: "매년 12월에 무조건", name: "12월 무조건" },
  { code: "none", label: "리밸런싱 안 함", name: "리밸런싱 안 함" },
];
export const CHECKS = [
  { code: "monthly", label: "매월", name: "매월 확인" },
  { code: "december", label: "매년 12월에만", name: "12월 확인" },
];
/** 범위로 고를 수 있는 값. 아래와 위에서 따로 고른다. */
export const BANDS = [10, 15, 20, 25, 30];

/**
 * @typedef {{weights: number[], stock: string, exposure: Record<string, Record<string, number>>,
 *            rule: {kind: string, below: number, above: number, check: string}, cost: number}} Combo
 *          모두 % 단위이고, weights 는 ASSETS 순서다. rule 의 below, above, check 는 kind 가 band 일 때만 쓴다.
 */

const DEFAULTS = {
  stock: "sp",
  exposure: { stock: { usd: 50, hedged: 50 }, gold: { usd: 100 }, bond10: { krw: 100 }, bond2: { krw: 100 }, cash: { krw: 100 } },
  rule: { kind: "band", below: 20, above: 20, check: "monthly" },
  cost: 0,
};

/** 첫 번째가 기본 포트폴리오다. */
export const PRESETS = [
  [60, 10, 20, 10, 0],
  [60, 10, 15, 15, 0],
  [60, 15, 15, 10, 0],
  [60, 15, 10, 15, 0],
  [50, 15, 15, 15, 5],
].map((weights) => ({ ...DEFAULTS, weights }));

export const DEFAULT_COMBO = PRESETS[0];

export const weightsText = (weights) => weights.join("/");

/** 조합의 이름. 기본값과 다른 설정만 덧붙인다. */
export function comboName({ weights, stock, exposure, rule, cost }) {
  const parts = [weightsText(weights)];
  if (stock !== DEFAULTS.stock) parts.push(STOCK_INDEXES.find(({ code }) => code === stock).label);
  if (ruleName(rule) !== ruleName(DEFAULTS.rule)) parts.push(ruleName(rule));
  if (ASSETS.some((asset) => exposureName(exposure[asset]) !== exposureName(DEFAULTS.exposure[asset]))) parts.push("환 노출 변경");
  if (cost > 0) parts.push(`비용 ${cost}%`);
  return parts.join(" · ");
}

export const ruleName = (rule) => ruleParts(rule).join(" ");

/** 규칙의 이름을 두 줄로 나눌 수 있게 돌려준다. 예: ["±20%", "매월 확인"], ["-10%/+30%", "매월 확인"] */
export function ruleParts({ kind, below, above, check }) {
  if (kind !== "band") return [RULE_KINDS.find(({ code }) => code === kind).name];
  return [below === above ? `±${below}%` : `-${below}%/+${above}%`, CHECKS.find(({ code }) => code === check).name];
}

/** 예: "환노출 50% + 환헤지 50%" */
export function exposureName(shares) {
  const used = Object.keys(EXPOSURE_LABELS).filter((kind) => shares[kind] > 0);
  return used.map((kind) => (used.length > 1 ? `${EXPOSURE_LABELS[kind]} ${shares[kind]}%` : EXPOSURE_LABELS[kind])).join(" + ");
}

export const isSameCombo = (a, b) => comboKey(a) === comboKey(b);

/** 결과가 같아지는 설정이면 같은 문자열이 된다. */
export function comboKey({ weights, stock, exposure, rule, cost }) {
  return JSON.stringify([weights, stock, ASSETS.map((asset) => exposureName(exposure[asset])), ruleName(rule), cost]);
}

/* ── 입력 검증 ──────────────────────────────────────────────── */

const FULL = "100";
const isUpTo = (text, max) => isDecimal(text) && compare(text, "0") >= 0 && compare(text, max) <= 0;
const isPercent = (text) => isUpTo(text, FULL);
const isBand = (text, max) => isUpTo(text, max) && Number(text) > 0;
const isFull = (texts) => compare(sum(texts), FULL) === 0;
const isChoice = (items, code) => items.some((item) => item.code === code);

/**
 * 입력칸의 값(문자열)이나 기기에 저장한 값을 확인한다.
 * @returns {{combo: Combo, problem: null} | {combo: null, problem: string}}
 */
export function parseCombo(input) {
  const fail = (problem) => ({ combo: null, problem });
  const weights = ASSETS.map((_, index) => String(input?.weights?.[index] ?? "").trim());
  if (!weights.every(isPercent)) return fail("비중은 0에서 100 사이의 숫자로 넣어 주세요.");
  if (!isFull(weights)) return fail(`비중의 합계가 ${Number(sum(weights))}%입니다. 100%가 되어야 합니다.`);
  if (!isChoice(STOCK_INDEXES, input.stock)) return fail("주식 지수를 골라 주세요.");

  const exposure = {};
  for (const asset of ASSETS) {
    const shares = EXPOSURES[asset].map((kind) => [kind, String(input.exposure?.[asset]?.[kind] ?? 0).trim()]);
    if (!shares.every(([, share]) => isPercent(share)) || !isFull(shares.map(([, share]) => share))) {
      return fail(`${ASSET_LABELS[asset]}의 환 노출 비율은 합계가 100%가 되어야 합니다.`);
    }
    exposure[asset] = Object.fromEntries(shares.map(([kind, share]) => [kind, Number(share)]).filter(([, share]) => share > 0));
  }

  const { kind, check, band } = input.rule ?? {}; // band 는 아래와 위를 나누기 전에 저장한 조합에만 있다
  if (!isChoice(RULE_KINDS, kind) || !isChoice(CHECKS, check)) return fail("리밸런싱 규칙을 골라 주세요.");
  const below = String(input.rule.below ?? band ?? "").trim();
  const above = String(input.rule.above ?? band ?? "").trim();
  if (!isBand(below, MAX_BELOW_PCT)) return fail(`아래로 벗어나는 범위는 0보다 크고 ${MAX_BELOW_PCT} 이하인 숫자로 넣어 주세요.`);
  if (!isBand(above, MAX_ABOVE_PCT)) return fail(`위로 벗어나는 범위는 0보다 크고 ${MAX_ABOVE_PCT} 이하인 숫자로 넣어 주세요.`);
  const cost = String(input.cost ?? "").trim();
  if (!isPercent(cost)) return fail("매매 비용은 0에서 100 사이의 숫자로 넣어 주세요.");

  return {
    combo: {
      weights: weights.map(Number),
      stock: input.stock,
      exposure,
      rule: { kind, below: Number(below), above: Number(above), check },
      cost: Number(cost),
    },
    problem: null,
  };
}

/* ── 계산 연결 ──────────────────────────────────────────────── */

const PERCENT = 100;

/** 계산 엔진에 넘길 수익률과 규칙. 엔진은 소수를 쓴다. */
export function engineInput(data, { stock, exposure, rule, cost }, scenario) {
  const shares = (asset) => Object.fromEntries(Object.entries(exposure[asset]).map(([kind, share]) => [kind, share / PERCENT]));
  return {
    panel: returnPanel(data, { scenario, stock, exposure: Object.fromEntries(ASSETS.map((asset) => [asset, shares(asset)])) }),
    options: { rule: { ...rule, below: rule.below / PERCENT, above: rule.above / PERCENT }, cost: cost / PERCENT },
  };
}

/** 한 조합을 한 기준으로 계산한다. onMonth 는 simulate 와 같다. */
export function evaluate(data, combo, scenario, onMonth) {
  const { panel, options } = engineInput(data, combo, scenario);
  const run = simulate(panel, combo.weights.map((weight) => weight / PERCENT), options, onMonth);
  return { panel, values: run.values, metrics: measure(run, panel) };
}

/** 같은 비중에 적용해 볼 규칙. 아래와 위가 같은 범위들이며, 지금 쓰는 범위가 목록에 없으면 넣는다. */
export function rulesToCompare({ below, above }) {
  const ranges = BANDS.map((band) => ({ below: band, above: band }));
  if (below !== above || !BANDS.includes(below)) ranges.push({ below, above });
  ranges.sort((a, b) => a.below - b.below || a.above - b.above);
  return [
    ...CHECKS.flatMap(({ code }) => ranges.map((range) => ({ kind: "band", ...range, check: code }))),
    ...RULE_KINDS.filter(({ code }) => code !== "band").map(({ code }) => ({ ...DEFAULTS.rule, kind: code })),
  ];
}

/** 아래와 위의 범위를 따로 바꾼 표의 줄(아래)과 칸(위). 지금 쓰는 범위가 목록에 없으면 넣는다. */
export function bandGrid({ below, above }) {
  const withCurrent = (current) => [...new Set([...BANDS, current])].sort((a, b) => a - b);
  return { belows: withCurrent(below), aboves: withCurrent(above) };
}

/* ── 조합 탐색 ──────────────────────────────────────────────── */

export const SORTS = [
  { code: "sharpe", label: "샤프지수" },
  { code: "cagr", label: "연수익률" },
  { code: "mdd", label: "MDD" },
];

/**
 * 조건에 맞는 조합의 번호를 좋은 순서로 돌려준다.
 * @param {number[][]} mixes weightGrid() 의 결과
 * @param {{ranges: [number, number][], maxLoss: number, sort: string}} conditions % 단위. ranges 는 ASSETS 순서의 최소와 최대,
 *        maxLoss 는 허용하는 최대 하락률(25 면 MDD 가 -25% 이상)
 * @param {object} ranking 순위를 매길 기준의 계산 결과
 * @param {object[]} results MDD 조건을 만족해야 하는 기준들의 계산 결과
 */
export function findMixes(mixes, { ranges, maxLoss, sort }, ranking, results) {
  const isWithin = (weight, [low, high]) => {
    const percent = Math.round(weight * PERCENT);
    return percent >= low && percent <= high;
  };
  const score = (index) => (Number.isNaN(ranking[sort][index]) ? -Infinity : ranking[sort][index]);
  return mixes
    .map((_, index) => index)
    .filter(
      (index) =>
        mixes[index].every((weight, asset) => isWithin(weight, ranges[asset])) &&
        results.every(({ mdd }) => mdd[index] * PERCENT >= -maxLoss),
    )
    .sort((a, b) => score(b) - score(a) || a - b);
}
