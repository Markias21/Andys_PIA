/** 전술 메뉴에서 고를 수 있는 것과 입력 검증. 계산은 backtest.js 가 한다. 화면의 비중과 비율은 % 단위다. */

import { ASSETS, coreMetrics, laterPanel, laterTilt, measure, momentumTilt, returnPanel, simulate, trendReader } from "./backtest.js";
import { add, compare, isDecimal, subtract, sum } from "./decimal.js";
import { MAX_ABOVE_PCT, MAX_BELOW_PCT } from "./rebalance.js";

export const ASSET_LABELS = { stock: "주식", gold: "금", bond10: "국채 10년", bond2: "단기채", cash: "현금" };

export const SCENARIOS = [
  { code: "usd", label: "달러 기준" },
  { code: "goldStress", label: "금 불리한 가정" },
  { code: "krw", label: "원화 기준" },
];

export const STOCK_INDEXES = [
  { code: "sp", label: "S&P 500" },
  { code: "nqtr", label: "나스닥 종합" },
  { code: "ndx", label: "나스닥100" },
  { code: "kospi", label: "코스피" },
  { code: "half", label: "코스피와 S&P 500 반반" },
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

/** 추세 전략: 주식의 추세에 따라 주식의 비중을 조절하거나, 자산끼리 비교해 약한 자산에서 강한 자산으로 옮긴다. */
export const MOMENTUM_KINDS = [
  { code: "off", label: "쓰지 않음" },
  { code: "stock", label: "주식의 추세를 따름" },
  { code: "rank", label: "강한 자산으로 옮김" },
];
/** 추세를 보는 방법. vote 는 기간을 고르지 않는다. name 은 표에 쓰는 짧은 말이다. */
export const MOMENTUM_SIGNALS = [
  { code: "vote", label: "여러 기간의 다수결", name: "다수결" },
  { code: "return", label: "한 기간의 수익률", name: "한 기간" },
  { code: "confirm", label: "한 기간과 12개월이 일치", name: "12개월 일치" },
  { code: "average", label: "평균 가격과 비교", name: "평균 비교" },
];
/** 다수결로 주식을 늘릴 때 줄이는 자산. */
export const MOMENTUM_SOURCES = [
  { code: "even", label: "나머지를 비례해서" },
  { code: "weak", label: "약한 자산부터" },
];
/** 강한 자산으로 옮길 때 순위를 정하는 방법. */
export const RANK_SIGNALS = [
  { code: "vote", label: "3·6·12개월의 평균" },
  { code: "return", label: "한 기간의 수익률" },
];
/** 탐색에서 거르는 방법. 순위 방식은 기간을 보는 방법과 상관없이 하나로 묶는다. */
export const MOMENTUM_METHODS = [...MOMENTUM_SIGNALS, { code: "rank", label: "강한 자산으로 옮김", name: "강한 자산" }];
const methodOf = ({ kind, signal }) => (kind === "rank" ? kind : signal);
/** 한 해에 거래할 수 있는 횟수. 매월 확인하므로 12회면 제한이 없는 것과 같다. */
export const TRADE_LIMITS = [
  ...[1, 2, 3, 4, 6].map((count) => ({ code: String(count), label: `${count}회` })),
  { code: "12", label: "제한 없음" },
];
export const LOOKBACKS = Array.from({ length: 12 }, (_, index) => ({ code: String(index + 1), label: `최근 ${index + 1}개월` }));
export const MOMENTUM_CHECKS = [
  { code: "1", label: "매월" },
  { code: "3", label: "3개월마다" },
  { code: "6", label: "6개월마다" },
];
export const MOMENTUM_BASES = [
  { code: "cash", label: "현금 수익률" },
  { code: "custom", label: "직접 입력" },
];
export const MOMENTUM_MOVES = [
  { code: "fixed", label: "정한 폭만큼" },
  { code: "proportional", label: "수익률에 비례" },
];

/**
 * @typedef {{weights: number[], stock: string, exposure: Record<string, Record<string, number>>,
 *            rule: {kind: string, below: number, above: number, check: string}, cost: number, maxTrades: number,
 *            momentum: {kind: string, signal: string, lookback: number, every: number, basis: string, high: number, low: number,
 *                       move: string, up: number, down: number, slope: number, buffer: number, step: number, withGold: boolean}}} Combo
 *          모두 % 단위이고, weights 는 ASSETS 순서다. 강한 자산으로 옮길 때만 합계가 100 보다 작을 수 있다(spareOf). rule 의 below, above, check 는 kind 가 band 일 때만 쓴다.
 *          momentum 의 뜻은 backtest.js 의 Momentum 과 같다. kind 가 off 면 나머지는 쓰지 않는다.
 */

const DEFAULTS = {
  stock: "sp",
  exposure: { stock: { usd: 50, hedged: 50 }, gold: { usd: 100 }, bond10: { krw: 100 }, bond2: { krw: 100 }, cash: { krw: 100 } },
  rule: { kind: "band", below: 20, above: 20, check: "monthly" },
  cost: 0.1,
  maxTrades: 3,
  momentum: {
    kind: "off",
    signal: "vote",
    lookback: 6,
    every: 1,
    basis: "cash",
    high: 10,
    low: 0,
    move: "fixed",
    up: 20,
    down: 20,
    slope: 1,
    buffer: 5,
    step: 10,
    withGold: false, source: "even",
  },
};

export const WITHOUT_MOMENTUM = DEFAULTS.momentum;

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

/** 비중을 채우지 않고 남긴 몫(%). 강한 자산으로 옮기는 전략이 1위 자산에 넣고, 1위가 정해지기 전에는 현금으로 둔다. */
export const spareOf = ({ weights }) => subtract(FULL, sum(weights.map(String))).toString();

/** 남은 몫을 쓰지 못하는 전략이면 그 몫을 현금 비중으로 적는다. 계산 결과는 같다. */
export function settleSpare(combo) {
  const { weights, momentum } = combo;
  const spare = spareOf(combo);
  if (Number(spare) === 0 || (momentum.kind === "rank" && compare(spare, String(momentum.up)) <= 0)) return combo;
  return { ...combo, weights: weights.map((weight, index) => (ASSETS[index] === "cash" ? Number(add(String(weight), spare)) : weight)) };
}

/** 조합의 이름. 기본값과 다른 설정만 덧붙인다. */
export function comboName({ weights, stock, exposure, rule, cost, maxTrades, momentum }) {
  const parts = [weightsText(weights)];
  const spare = spareOf({ weights });
  if (Number(spare) > 0) parts.push(`남은 ${spare}%는 1위에`);
  if (stock !== DEFAULTS.stock) parts.push(STOCK_INDEXES.find(({ code }) => code === stock).label);
  if (ruleName(rule) !== ruleName(DEFAULTS.rule)) parts.push(ruleName(rule));
  if (ASSETS.some((asset) => exposureName(exposure[asset]) !== exposureName(DEFAULTS.exposure[asset]))) parts.push("환 노출 변경");
  if (momentum.kind !== "off") parts.push(momentumName(momentum));
  if (maxTrades !== DEFAULTS.maxTrades) parts.push(`한 해 거래 ${TRADE_LIMITS.find(({ code }) => code === String(maxTrades)).label}`);
  if (cost !== DEFAULTS.cost) parts.push(`비용 ${cost}%`);
  return parts.join(" · ");
}

export const ruleName = (rule) => ruleParts(rule).join(" ");

/** 규칙의 이름을 두 줄로 나눌 수 있게 돌려준다. 예: ["±20%", "매월 확인"], ["-10%/+30%", "매월 확인"] */
export function ruleParts({ kind, below, above, check }) {
  if (kind !== "band") return [RULE_KINDS.find(({ code }) => code === kind).name];
  return [below === above ? `±${below}%` : `-${below}%/+${above}%`, CHECKS.find(({ code }) => code === check).name];
}

/** 추세를 보는 방법과 기간. 예: "6개월", "6·12개월 일치" */
function signalName(signal, lookback) {
  if (signal === "vote") return "다수결";
  if (signal === "confirm") return `${lookback}·12개월 일치`;
  return signal === "average" ? `${lookback}개월 평균` : `${lookback}개월`;
}

/** 추세 전략의 이름. 결과를 바꾸는 설정 중에서 기본값과 다른 것만 덧붙인다. 예: "추세 6개월 +30/-10%p" */
export function momentumName(momentum) {
  return momentum.kind === "rank" ? rankName(momentum) : trendName(momentum);
}

function rankName({ signal, lookback, every, buffer, up }) {
  const base = DEFAULTS.momentum;
  const parts = [`강한 자산 ${rankPeriod(signal, lookback)}`];
  if (every !== base.every) parts.push(`${every}개월마다`);
  if (buffer !== base.buffer) parts.push(`완충 ${buffer}%p`);
  if (up !== base.up) parts.push(`${up}%p`);
  return parts.join(" ");
}

const rankPeriod = (signal, lookback) => (signal === "vote" ? "여러 기간" : `${lookback}개월`);

function trendName({ kind, signal, lookback, every, basis, high, low, move, up, down, slope, buffer, step, withGold, source }) {
  if (kind === "off") return "추세 전략 안 씀";
  const base = DEFAULTS.momentum;
  const parts = [`추세 ${signalName(signal, lookback)}`];
  if (every !== base.every) parts.push(`${every}개월마다`);
  if (basis === "custom") parts.push(`기준 ${high}%/${low}%`);
  if (move === "fixed" && buffer !== base.buffer) parts.push(`완충 ${buffer}%p`);
  if (move === "proportional") parts.push(`비례 ${slope}배`);
  if (move === "proportional" && step !== base.step) parts.push(`최소 ${step}%p`);
  if (up !== base.up || down !== base.down) parts.push(`+${up}/-${down}%p`);
  if (source === "weak") parts.push("약한 자산부터");
  if (withGold) parts.push("금 포함");
  return parts.join(" ");
}

/** 설정을 빠짐없이 적은 이름. 탐색 결과를 두 줄로 보여줄 때 쓴다. */
export function momentumParts({ kind, signal, lookback, every, basis, high, low, move, up, down, slope, buffer, step, withGold, source }) {
  const check = MOMENTUM_CHECKS.find(({ code }) => code === String(every)).label;
  if (kind === "rank") return [`강한 자산 ${rankPeriod(signal, lookback)}, ${check}`, `완충 ${buffer}%p · ${up}%p 옮김`];
  const target = signal === "average" ? "평균 대비" : basis === "cash" ? "현금 대비" : `${high}% 이상, ${low}% 이하`;
  const way = move === "fixed" ? `완충 ${buffer}%p` : `비례 ${slope}배, 최소 ${step}%p`;
  return [`${signalName(signal, lookback)}, ${check}`, `${target} · ${way} · +${up}/-${down}%p${source === "weak" ? " · 약한 자산부터" : ""}${withGold ? " · 금 포함" : ""}`];
}

/** 예: "환노출 50% + 환헤지 50%" */
export function exposureName(shares) {
  const used = Object.keys(EXPOSURE_LABELS).filter((kind) => shares[kind] > 0);
  return used.map((kind) => (used.length > 1 ? `${EXPOSURE_LABELS[kind]} ${shares[kind]}%` : EXPOSURE_LABELS[kind])).join(" + ");
}

export const isSameCombo = (a, b) => comboKey(a) === comboKey(b);

/** 결과가 같아지는 설정이면 같은 문자열이 된다. */
export function comboKey({ weights, stock, exposure, rule, cost, maxTrades, momentum }) {
  return JSON.stringify([weights, stock, ASSETS.map((asset) => exposureName(exposure[asset])), ruleName(rule), cost, maxTrades, momentumName(momentum)]);
}

/* ── 입력 검증 ──────────────────────────────────────────────── */

const FULL = "100";
const isUpTo = (text, max) => isDecimal(text) && compare(text, "0") >= 0 && compare(text, max) <= 0;
const isPercent = (text) => isUpTo(text, FULL);
const isBand = (text, max) => isUpTo(text, max) && Number(text) > 0;
const isFull = (texts) => compare(sum(texts), FULL) === 0;
const isChoice = (items, code) => items.some((item) => item.code === code);

/** 비중의 합계가 지켜야 할 범위를 알리는 말. */
export function totalRule(momentum) {
  const least = leastTotal(momentum);
  return least === FULL ? "100%가 되어야 합니다" : `${least}%에서 100% 사이여야 합니다`;
}

/** 비중의 합계가 적어도 얼마여야 하는지. 강한 자산으로 옮기면 옮기는 폭만큼 비워 둘 수 있다. */
export const leastTotal = ({ kind, up }) => (kind === "rank" && isPercent(String(up)) ? subtract(FULL, String(up)).toString() : FULL);

/**
 * 입력칸의 값(문자열)이나 기기에 저장한 값을 확인한다.
 * @returns {{combo: Combo, problem: null} | {combo: null, problem: string}}
 */
export function parseCombo(input) {
  const fail = (problem) => ({ combo: null, problem });
  const weights = ASSETS.map((_, index) => String(input?.weights?.[index] ?? "").trim());
  if (!weights.every(isPercent)) return fail("비중은 0에서 100 사이의 숫자로 넣어 주세요.");
  const { momentum, problem } = parseMomentum(input.momentum);
  if (problem) return fail(problem);
  if (compare(sum(weights), FULL) > 0 || compare(sum(weights), leastTotal(momentum)) < 0) {
    return fail(`비중의 합계가 ${Number(sum(weights))}%입니다. ${totalRule(momentum)}.`);
  }
  if (!isChoice(STOCK_INDEXES, input.stock)) return fail("주식 지수를 골라 주세요.");

  const exposure = {};
  for (const asset of ASSETS) {
    const shares = EXPOSURES[asset].map((kind) => [kind, String(input.exposure?.[asset]?.[kind] ?? 0).trim()]);
    if (!shares.every(([, share]) => isPercent(share)) || !isFull(shares.map(([, share]) => share))) {
      return fail(`${ASSET_LABELS[asset]}의 환 노출 비율은 합계가 100%가 되어야 합니다.`);
    }
    exposure[asset] = Object.fromEntries(shares.map(([kind, share]) => [kind, Number(share)]).filter(([, share]) => share > 0));
  }

  if (input.stock === "kospi") exposure.stock = DEFAULTS.exposure.stock; // 해외 주식이 없으면 결과가 같다

  const { kind, check, band } = input.rule ?? {}; // band 는 아래와 위를 나누기 전에 저장한 조합에만 있다
  if (!isChoice(RULE_KINDS, kind) || !isChoice(CHECKS, check)) return fail("리밸런싱 규칙을 골라 주세요.");
  const below = String(input.rule.below ?? band ?? "").trim();
  const above = String(input.rule.above ?? band ?? "").trim();
  if (!isBand(below, MAX_BELOW_PCT)) return fail(`아래로 벗어나는 범위는 0보다 크고 ${MAX_BELOW_PCT} 이하인 숫자로 넣어 주세요.`);
  if (!isBand(above, MAX_ABOVE_PCT)) return fail(`위로 벗어나는 범위는 0보다 크고 ${MAX_ABOVE_PCT} 이하인 숫자로 넣어 주세요.`);
  const cost = String(input.cost ?? "").trim();
  if (!isPercent(cost)) return fail("매매 비용은 0에서 100 사이의 숫자로 넣어 주세요.");

  const maxTrades = String(input.maxTrades ?? DEFAULTS.maxTrades); // 한도가 생기기 전에 저장한 조합에는 없다
  if (!isChoice(TRADE_LIMITS, maxTrades)) return fail("한 해에 거래할 횟수를 골라 주세요.");

  return {
    combo: {
      weights: weights.map(Number),
      stock: input.stock,
      exposure,
      rule: { kind, below: Number(below), above: Number(above), check },
      cost: Number(cost),
      maxTrades: Number(maxTrades),
      momentum,
    },
    problem: null,
  };
}

const MAX_RETURN = "1000";
const MAX_SLOPE = "100";
const isReturn = (text) => isDecimal(text) && compare(text, `-${FULL}`) >= 0 && compare(text, MAX_RETURN) <= 0;

/** 쓰지 않는 값은 확인하지 않고 기본값으로 둔다. 추세 전략이 생기기 전에 저장한 조합에는 이 값이 없다. */
function parseMomentum(input) {
  const base = DEFAULTS.momentum;
  const fail = (problem) => ({ momentum: null, problem });
  if (!isChoice(MOMENTUM_KINDS, input?.kind) || input.kind === "off") return { momentum: base, problem: null };
  const [lookback, every] = [String(input.lookback), String(input.every)];
  if (
    !isChoice(MOMENTUM_SIGNALS, input.signal) ||
    !isChoice(LOOKBACKS, lookback) ||
    !isChoice(MOMENTUM_CHECKS, every) ||
    !isChoice(MOMENTUM_BASES, input.basis) ||
    !isChoice(MOMENTUM_MOVES, input.move)
  ) {
    return fail("추세 전략의 설정을 골라 주세요.");
  }

  const textOf = (key) => String(input[key] ?? "").trim();
  const [high, low, up, down, slope, buffer, step] = ["high", "low", "up", "down", "slope", "buffer", "step"].map(textOf);
  const { kind, signal } = input;
  if (kind === "rank") {
    if (!isChoice(RANK_SIGNALS, signal)) return fail("순위를 정하는 방법을 골라 주세요.");
    if (!isPercent(up)) return fail("강한 자산으로 옮기는 폭은 0에서 100 사이의 숫자로 넣어 주세요.");
    if (!isPercent(buffer)) return fail("순위가 바뀌었다고 보는 차이는 0에서 100 사이의 숫자로 넣어 주세요.");
    const period = signal === "vote" ? base.lookback : Number(lookback);
    return { momentum: { ...base, kind, signal, lookback: period, every: Number(every), up: Number(up), buffer: Number(buffer) }, problem: null };
  }
  if (signal === "average" && lookback === "1") return fail("평균 가격과 비교하려면 기간을 2개월 이상으로 골라 주세요.");
  const isCustom = signal === "return" && input.basis === "custom";
  const isProportional = signal === "return" && input.move === "proportional";
  if (isCustom && (!isReturn(high) || !isReturn(low))) return fail(`추세의 기준 수익률은 -${FULL}에서 ${MAX_RETURN} 사이의 숫자로 넣어 주세요.`);
  if (isCustom && compare(low, high) > 0) return fail("비중을 줄이는 기준은 늘리는 기준보다 클 수 없습니다.");
  if (!isPercent(up) || !isPercent(down)) return fail("추세에 따라 옮기는 폭은 0에서 100 사이의 숫자로 넣어 주세요.");
  if (isProportional && !isBand(slope, MAX_SLOPE)) return fail(`수익률 1%p마다 옮기는 폭은 0보다 크고 ${MAX_SLOPE} 이하인 숫자로 넣어 주세요.`);
  if (!isProportional && !isPercent(buffer)) return fail("추세가 바뀌었다고 보는 차이는 0에서 100 사이의 숫자로 넣어 주세요.");
  if (isProportional && !isPercent(step)) return fail("한 번에 옮기는 최소 폭은 0에서 100 사이의 숫자로 넣어 주세요.");
  return {
    momentum: {
      kind,
      signal,
      lookback: signal === "vote" ? base.lookback : Number(lookback),
      every: Number(every),
      basis: isCustom ? "custom" : "cash",
      high: isCustom ? Number(high) : base.high,
      low: isCustom ? Number(low) : base.low,
      move: isProportional ? "proportional" : "fixed",
      up: Number(up),
      down: Number(down),
      slope: isProportional ? Number(slope) : base.slope,
      buffer: isProportional ? base.buffer : Number(buffer),
      step: isProportional ? Number(step) : base.step,
      withGold: input.withGold === true,
      // 주식을 늘리지 않으면 무엇을 줄일지 정할 일이 없다.
      source: signal === "vote" && Number(up) > 0 && input.source === "weak" ? "weak" : base.source,
    },
    problem: null,
  };
}

/* ── 계산 연결 ──────────────────────────────────────────────── */

const PERCENT = 100;
const MONTHS_PER_YEAR = 12;

/** 계산 엔진에 넘길 수익률과 규칙. 엔진은 소수를 쓴다. */
export function engineInput(data, { stock, exposure, rule, cost, maxTrades, momentum }, scenario) {
  const shares = (asset) => Object.fromEntries(Object.entries(exposure[asset]).map(([kind, share]) => [kind, share / PERCENT]));
  const panel = returnPanel(data, { scenario, stock, exposure: Object.fromEntries(ASSETS.map((asset) => [asset, shares(asset)])) });
  return {
    panel,
    options: {
      rule: { ...rule, below: rule.below / PERCENT, above: rule.above / PERCENT },
      cost: cost / PERCENT,
      maxTrades,
      tilt: momentum.kind === "off" ? null : momentumTilt(panel, engineMomentum(momentum)),
    },
  };
}

const MOMENTUM_PERCENTS = ["high", "low", "up", "down", "buffer", "step"];

/** 추세 전략의 % 단위 값을 엔진이 쓰는 소수로 바꾼다. slope 는 비율이라 그대로 둔다. */
export const engineMomentum = (momentum) => ({
  ...momentum,
  ...Object.fromEntries(MOMENTUM_PERCENTS.map((key) => [key, momentum[key] / PERCENT])),
});

const sharesOf = ({ weights }) => weights.map((weight) => weight / PERCENT);

/** 한 조합을 한 기준으로 계산한다. onMonth 는 simulate 와 같다. */
export function evaluate(data, combo, scenario, onMonth) {
  const { panel, options } = engineInput(data, combo, scenario);
  const run = simulate(panel, sharesOf(combo), options, onMonth);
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

/** 추세 전략을 쓰지 않을 때, 여러 기간으로 볼 때, 기간별로 볼 때. 나머지 설정은 지금 조합을 따른다. */
export function momentumsToCompare(momentum) {
  const kind = momentum.kind === "off" ? "stock" : momentum.kind;
  const signal = momentum.signal === "vote" ? "return" : momentum.signal;
  return [
    WITHOUT_MOMENTUM,
    { ...momentum, kind, signal: "vote", lookback: WITHOUT_MOMENTUM.lookback, basis: "cash", move: "fixed" },
    ...LOOKBACKS.filter(({ code }) => signal !== "average" || code !== "1").map(({ code }) => ({ ...momentum, kind, signal, lookback: Number(code), source: WITHOUT_MOMENTUM.source })),
  ];
}

/** 성과를 견주어 볼 기간. years 가 null 이면 전체다. */
export const PERIODS = [
  { code: "all", label: "전체", years: null },
  { code: "20", label: "20년", years: 20 },
  { code: "10", label: "10년", years: 10 },
  { code: "5", label: "5년", years: 5 },
];

const startOf = ({ months }, years) => (years === null ? 0 : Math.max(months.length - years * MONTHS_PER_YEAR, 0));

/**
 * 몇 년 전에 원래 비중으로 시작했을 때의 지표. 추세는 그 전의 수익률까지 보고 정한다.
 * @param {number | null} years null 이면 전체 기간
 */
export function evaluateRecent(data, combo, scenario, years) {
  const { panel, options } = engineInput(data, combo, scenario);
  const from = startOf(panel, years);
  const later = laterPanel(panel, from);
  const run = simulate(later, sharesOf(combo), { ...options, tilt: options.tilt && laterTilt(options.tilt, from) });
  return {
    ...measure(run, later),
    growth: run.values.at(-1),
    values: run.values,
    months: later.months,
    from: later.months[0],
    tradesPerYear: run.rebalances / (later.months.length / MONTHS_PER_YEAR),
  };
}

const isPlainVote = ({ signal, withGold, source }) => signal === "vote" && !withGold && source === "even";

/**
 * 두 추세 전략의 설정을 바꿔 가며 계산한 성과. 두 전략 모두 여러 기간을 보는 설정만 쓴다.
 * 주식이 없으면 비교할 설정이 없으므로 groups 가 비어 있다.
 * @param {number | null} years evaluateRecent 와 같다
 * @returns {{base: object, groups: {name: string, main: object, dots: {momentum: object, metrics: object}[]}[]}}
 *          base 는 추세 전략 없이, main 은 기본 설정으로 계산한 지표
 */
export function strategyDots(data, combo, scenario, years) {
  const { panel, options } = engineInput(data, { ...combo, momentum: WITHOUT_MOMENTUM }, scenario);
  const from = startOf(panel, years);
  const later = laterPanel(panel, from);
  const reader = trendReader(panel);
  const measureOf = (momentum) => {
    const tilt = momentum && laterTilt(momentumTilt(panel, engineMomentum(momentum), reader), from);
    return coreMetrics(simulate(later, sharesOf(combo), { ...options, tilt }).values, later.riskFree);
  };
  const settings = momentumGrid(combo.weights[ASSETS.indexOf("stock")]).filter(isPlainVote);
  const groups = [
    { kind: "stock", name: "다수결" },
    { kind: "rank", name: "강한 자산으로" },
  ].map(({ kind, name }) => ({
    name,
    main: measureOf({ ...WITHOUT_MOMENTUM, kind }),
    dots: settings.filter((momentum) => momentum.kind === kind).map((momentum) => ({ momentum, metrics: measureOf(momentum) })),
  }));
  return { base: measureOf(null), groups: groups.filter(({ dots }) => dots.length > 0) };
}

/** 비중별 비교에 쓰는 비중. 주식이 많은 것부터 적는다. */
const MIXES = [
  [80, 10, 10, 0, 0],
  [70, 10, 10, 10, 0],
  [60, 20, 20, 0, 0],
  [60, 10, 20, 10, 0],
  [60, 0, 40, 0, 0],
  [50, 20, 20, 10, 0],
  [50, 15, 15, 10, 10],
  [50, 10, 30, 10, 0],
  [40, 20, 20, 20, 0],
  [30, 20, 30, 20, 0],
  [25, 25, 25, 25, 0],
];

/** 지금 비중이 목록에 없으면 맨 앞에 넣는다. */
export function mixesToCompare({ weights }) {
  return MIXES.some((mix) => weightsText(mix) === weightsText(weights)) ? MIXES : [weights, ...MIXES];
}

/** 비중별 비교에서 더해 볼 추세 전략. 지금 조합이 쓰지 않으면 강한 자산으로 옮기는 전략의 기본 설정이다. */
export const strategyToCompare = ({ momentum }) => (momentum.kind === "off" ? { ...WITHOUT_MOMENTUM, kind: "rank" } : momentum);

const ALL_STOCK = [100, 0, 0, 0, 0];
const STOCK_AND_BOND = [60, 0, 40, 0, 0];

/** 지금 비중을 여러 방법으로 굴린 것과 널리 쓰이는 비중. 지수, 환 노출, 비용은 지금 조합을 따른다. */
export function methodsToCompare(combo) {
  const plain = { ...combo, rule: DEFAULTS.rule, momentum: WITHOUT_MOMENTUM };
  const trend = (changes) => ({ ...plain, momentum: { ...WITHOUT_MOMENTUM, kind: "stock", ...changes } });
  const methods = [
    { name: `리밸런싱 ${ruleParts(DEFAULTS.rule)[0]}`, combo: plain },
    { name: "매년 12월 리밸런싱", combo: { ...plain, rule: { ...DEFAULTS.rule, kind: "december" } } },
    { name: "리밸런싱 안 함", combo: { ...plain, rule: { ...DEFAULTS.rule, kind: "none" } } },
    { name: "추세 다수결 ±20%p", combo: trend({}) },
    { name: "추세 다수결 ±20%p 약한 자산부터", combo: trend({ source: "weak" }) },
    { name: "추세 다수결 줄이기만 30%p", combo: trend({ up: 0, down: 30 }) },
    { name: "강한 자산으로 20%p", combo: trend({ kind: "rank" }) },
    { name: "주식 60 국채 40", combo: { ...plain, weights: STOCK_AND_BOND } },
    { name: "주식 100", combo: { ...plain, weights: ALL_STOCK } },
  ];
  const isListed = methods.some((method) => isSameCombo(method.combo, combo));
  return isListed ? methods : [{ name: "지금 조합", combo }, ...methods];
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

/* ── 추세 전략 탐색 ─────────────────────────────────────────── */

const GRID = {
  bases: [
    { basis: "cash" },
    ...[[0, 0], [5, 0], [10, 0], [5, -5], [10, -10], [0, -10]].map(([high, low]) => ({ basis: "custom", high, low })),
  ],
  moves: [
    ...[0, 2, 5].map((buffer) => ({ move: "fixed", buffer })),
    ...[0.5, 1, 2].flatMap((slope) => [5, 10].map((step) => ({ move: "proportional", slope, step }))),
  ],
  ranks: [5, 10, 15, 20, 30],
  ups: [0, 10, 20, 30],
  downs: [0, 10, 20, 30, 40, 60],
};

/** 늘리는 폭이 0 이면 '이상' 기준이, 줄이는 폭이 0 이면 '이하' 기준이 결과를 바꾸지 않으므로 같은 결과가 되는 설정은 하나만 남긴다. */
function isDistinct(basis, { up, down }) {
  if (up === 0 && down === 0) return false;
  if (basis.basis === "cash" || (up > 0 && down > 0)) return true;
  const used = up > 0 ? "high" : "low";
  return GRID.bases.find((item) => item[used] === basis[used]) === basis;
}

/**
 * 한 비중에서 견주어 볼 추세 전략의 모든 설정. 첫 번째는 추세 전략을 쓰지 않는 것이고, 순서는 언제나 같다.
 * 비중은 0% 와 100% 를 넘을 수 없으므로 그보다 큰 폭은 닿을 수 있는 가장 큰 폭 하나로 합친다.
 * @param {number} stock 주식의 원래 비중(%). 0 이면 옮길 것이 없어 첫 번째만 돌려준다.
 */
export function momentumGrid(stock) {
  const upTo = (amounts, limit) => [...new Set(amounts.map((amount) => Math.min(amount, limit)))];
  const amounts = upTo(GRID.ups, PERCENT - stock).flatMap((up) => upTo(GRID.downs, stock).map((down) => ({ up, down })));
  const settings = [WITHOUT_MOMENTUM];
  if (stock === 0) return settings;
  const base = { ...WITHOUT_MOMENTUM, kind: "stock" };
  const add = (setting, bases, moves, golds) => {
    for (const { code: every } of MOMENTUM_CHECKS) {
      for (const basis of bases) {
        for (const move of moves) {
          for (const amount of amounts) {
            if (!isDistinct(basis, amount) || (setting.source === "weak" && amount.up === 0)) continue;
            // 최소 폭보다 적게 옮기도록 정하면 한 번도 움직이지 않는다.
            if (move.move === "proportional" && Math.max(amount.up, amount.down) < move.step) continue;
            for (const withGold of golds) settings.push({ ...base, ...setting, every: Number(every), ...basis, ...move, ...amount, withGold });
          }
        }
      }
    }
  };
  const [cash] = GRID.bases;
  const fixed = GRID.moves.filter(({ move }) => move === "fixed");
  const lookbacks = LOOKBACKS.map(({ code }) => Number(code));
  for (const lookback of lookbacks) add({ signal: "return", lookback }, GRID.bases, GRID.moves, [false]);
  // 다른 방법과 금은 수가 너무 많아지지 않도록 기준과 옮기는 방식을 하나로 둔다.
  for (const lookback of lookbacks) add({ signal: "return", lookback }, [cash], fixed, [true]);
  add({ signal: "vote" }, [cash], fixed, [false, true]);
  add({ signal: "vote", source: "weak" }, [cash], fixed, [false]);
  for (const lookback of lookbacks.slice(0, -1)) add({ signal: "confirm", lookback }, [cash], fixed, [false, true]); // 12개월은 return 과 같다
  for (const lookback of lookbacks.slice(1)) add({ signal: "average", lookback }, [cash], fixed, [false, true]);
  // 순위 방식은 옮기는 폭이 하나뿐이라 줄이는 폭을 쓰지 않는다.
  const ranks = GRID.ranks.map((up) => ({ up, down: base.down }));
  for (const signal of [{ signal: "vote" }, ...lookbacks.map((lookback) => ({ signal: "return", lookback }))]) {
    for (const { code: every } of MOMENTUM_CHECKS) {
      for (const { buffer } of fixed) {
        for (const amount of ranks) settings.push({ ...base, kind: "rank", ...signal, every: Number(every), buffer, ...amount });
      }
    }
  }
  return settings;
}

export const ANY_SIGNAL = "any";
export const MOMENTUM_SORTS = [...SORTS, { code: "trades", label: "거래가 적은 순" }];

/**
 * 조건에 맞는 추세 전략의 번호를 좋은 순서로 돌려준다. 0 번(쓰지 않음)은 비교 대상이므로 넣지 않는다.
 * @param {object[]} settings momentumGrid() 의 결과
 * @param {{signal: string, lookbacks: [number, number], maxLoss: number, maxTrades: number, isSteady: boolean, isRecent: boolean, sort: string}} conditions
 *        signal 은 MOMENTUM_METHODS 의 하나이고, ANY_SIGNAL 이면 모든 방법에서 찾는다. 여러 기간을 보는 설정은 기간을 고르지 않으므로 lookbacks 로 거르지 않는다.
 *        maxTrades 는 한 해의 평균 거래 횟수. isSteady 면 앞뒤 절반의 기간 모두에서, isRecent 면 최근 10년에도 0 번보다 샤프지수가 높아야 한다.
 * @param {object} ranking 순위를 매길 기준의 계산 결과
 * @param {object[]} results 조건을 만족해야 하는 기준들의 계산 결과
 */
export function findMomentums(settings, { signal, lookbacks: [from, to], maxLoss, maxTrades, isSteady, isRecent, sort }, ranking, results) {
  const isMatch = ({ mdd, trades, firstSharpe, secondSharpe, recentSharpe }, index) =>
    mdd[index] * PERCENT >= -maxLoss &&
    trades[index] <= maxTrades &&
    (!isSteady || (firstSharpe[index] > firstSharpe[0] && secondSharpe[index] > secondSharpe[0])) &&
    (!isRecent || recentSharpe[index] > recentSharpe[0]);
  const score = (index) => (sort === "trades" ? -ranking.trades[index] : ranking[sort][index]);
  return settings
    .map((_, index) => index)
    .filter((index) => {
      const setting = settings[index];
      const isListed = signal === ANY_SIGNAL || methodOf(setting) === signal;
      const isInRange = setting.signal === "vote" || (setting.lookback >= from && setting.lookback <= to);
      return index > 0 && isListed && isInRange && results.every((result) => isMatch(result, index));
    })
    .sort((a, b) => score(b) - score(a) || ranking.sharpe[b] - ranking.sharpe[a] || a - b);
}

/** 추세 전략의 설정을 묶어 보는 방법. nameOf 가 null 이면 그 묶음에 넣지 않는다. */
export const MOMENTUM_GROUPS = [
  {
    code: "signal",
    label: "방법",
    nameOf: (setting) => `${MOMENTUM_METHODS.find(({ code }) => code === methodOf(setting)).name}${setting.source === "weak" ? " + 약한 자산부터" : ""}${setting.withGold ? " + 금" : ""}`,
  },
  { code: "lookback", label: "기간", nameOf: ({ signal, lookback }) => (signal === "vote" ? null : `${lookback}개월`) },
  { code: "amount", label: "옮기는 폭", nameOf: ({ kind, up, down }) => (kind === "rank" ? `강한 자산으로 ${up}%p` : `+${up}/-${down}%p`) },
  { code: "every", label: "확인 주기", nameOf: ({ every }) => MOMENTUM_CHECKS.find(({ code }) => code === String(every)).label },
];

const SUMMARY_METRICS = ["cagr", "sharpe", "mdd", "trades"];

/**
 * 설정을 묶어 중앙값과, 추세 전략을 쓰지 않을 때(0 번)보다 나은 설정의 비율을 구한다.
 * 가장 좋은 하나가 아니라 묶음 전체를 보므로 우연히 잘 맞은 설정에 덜 흔들린다.
 * @returns {{name: string, count: number, cagr: number, sharpe: number, mdd: number, trades: number, better: number, steady: number, recent: number}[]}
 *          better 는 샤프지수가 더 높은 비율, steady 는 앞뒤 절반의 기간 모두에서 더 높은 비율,
 *          recent 는 최근 10년에 더 높은 비율
 */
export function summarizeMomentums(settings, result, { nameOf }) {
  const groups = new Map();
  settings.forEach((setting, index) => {
    const name = index === 0 ? null : nameOf(setting);
    if (name === null) return;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(index);
  });
  const { sharpe, firstSharpe, secondSharpe, recentSharpe } = result;
  const isBetter = (index) => sharpe[index] > sharpe[0];
  const isSteady = (index) => firstSharpe[index] > firstSharpe[0] && secondSharpe[index] > secondSharpe[0];
  const isRecent = (index) => recentSharpe[index] > recentSharpe[0];
  return [...groups].map(([name, indexes]) => {
    const shareOf = (test) => indexes.filter(test).length / indexes.length;
    const medianOf = (key) => Float64Array.from(indexes, (index) => result[key][index]).sort()[Math.floor(indexes.length / 2)];
    return {
      name,
      count: indexes.length,
      ...Object.fromEntries(SUMMARY_METRICS.map((key) => [key, medianOf(key)])),
      better: shareOf(isBetter),
      steady: shareOf(isSteady),
      recent: shareOf(isRecent),
    };
  });
}
