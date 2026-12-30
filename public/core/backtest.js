/**
 * 자산배분 백테스트. 월별 수익률로 과거의 성과를 계산한다.
 *
 * 통계 계산이고 참고 구현의 결과와 맞추어야 하므로 여기서만 부동소수점을 쓴다.
 * 실제 금액, 수량, 주문을 계산하는 데 쓰지 않는다.
 *
 * 저장소나 네트워크에 의존하지 않는 순수 계산 모듈이다. 모든 값은 월말 기준이고, 비중과 수익률은 소수다(5% = 0.05).
 */

/** 비중 배열의 순서. 데이터와 저장한 조합이 모두 이 순서를 따른다. */
export const ASSETS = ["stock", "gold", "bond10", "bond2", "cash"];
const STOCK = ASSETS.indexOf("stock");
const GOLD = ASSETS.indexOf("gold");
const BONDS = [ASSETS.indexOf("bond10"), ASSETS.indexOf("bond2")];
const CASH = ASSETS.indexOf("cash");

const DOLLAR_SERIES = { gold: "gold", bond10: "ust10", bond2: "ust2", cash: "cash" };
/** 주식 지수 중 코스피가 들어간 것의 코스피 비율. 나머지는 S&P 500 이며 매달 이 비율로 맞춘다고 본다. */
const KOSPI_SHARES = { kospi: 1, half: 0.5 };
/** 코스피 지수에는 배당이 없어 더하는 연간 배당수익률의 가정. */
const KOSPI_DIVIDEND = 0.017;
const WON_SERIES = { bond10: "ktb10", bond2: "ktb2", cash: "krf" };
/** 금이 크게 오른 두 시기. '금 불리한 가정'에서는 이때의 금 수익률을 현금 수익률로 바꾼다. */
const GOLD_BULL_MARKETS = [
  ["1971-08", "1980-01"],
  ["2001-04", "2011-08"],
];

const MONTHS_PER_YEAR = 12;
const JANUARY = "01";
const DECEMBER = "12";
const BAND_TOLERANCE = 1e-12; // 정확히 기준만큼 벗어난 것을 계산 오차로 놓치지 않는다
const WEIGHT_TOLERANCE = 1e-12; // 목표 비중의 차이가 이보다 작으면 같은 것으로 본다
const MIN_DEVIATION = 1e-9; // 표준편차가 이보다 작으면 변하지 않는 자산으로 본다

/* ── 수익률 ─────────────────────────────────────────────────── */

/**
 * 한 기준의 월별 수익률.
 * @param {object} data public/data/tactics.json
 * @param {{scenario: "usd" | "goldStress" | "krw", stock: "sp" | "nqtr" | "ndx" | "kospi" | "half",
 *          exposure: Record<string, Partial<Record<"usd" | "hedged" | "krw", number>>>}} options
 *        exposure 는 자산군별 환 노출의 비율(합계 1). 원화 기준에서만 쓴다.
 *        코스피의 자료는 krwStart 부터 있으므로 코스피가 들어가면 달러 기준도 그때부터다.
 * @returns {{returns: number[][], riskFree: number[], months: string[]}} returns 의 안쪽 배열은 ASSETS 순서다
 */
export function returnPanel(data, { scenario, stock, exposure }) {
  const { usd, krw, krwStart, months } = data;
  const kospiShare = KOSPI_SHARES[stock] ?? 0;
  const dollar = (asset, t) => usd[asset === "stock" ? (kospiShare > 0 ? "sp" : stock) : DOLLAR_SERIES[asset]][t];
  const kospi = (i) => krw.kospi[i] + KOSPI_DIVIDEND / MONTHS_PER_YEAR;
  const withKospi = (foreign, domestic) => kospiShare * domestic + (1 - kospiShare) * foreign;

  if (scenario !== "krw") {
    const isReplaced = (asset, month) =>
      scenario === "goldStress" && asset === "gold" && GOLD_BULL_MARKETS.some(([from, to]) => month >= from && month <= to);
    const returnOf = (asset, month, t) => {
      if (isReplaced(asset, month)) return usd.cash[t];
      if (asset !== "stock" || kospiShare === 0) return dollar(asset, t);
      const i = t - krwStart;
      return withKospi(dollar(asset, t), (1 + kospi(i)) / (1 + krw.fx[i]) - 1);
    };
    const from = kospiShare > 0 ? krwStart : 0;
    return {
      returns: months.slice(from).map((month, i) => ASSETS.map((asset) => returnOf(asset, month, from + i))),
      riskFree: usd.cash.slice(from),
      months: months.slice(from),
    };
  }

  const wonMonths = months.slice(krwStart);
  const returnIn = {
    usd: (asset, i) => (1 + dollar(asset, krwStart + i)) * (1 + krw.fx[i]) - 1,
    hedged: (asset, i) => dollar(asset, krwStart + i) + krw.krf[i] - usd.cash[krwStart + i],
    krw: (asset, i) => krw[WON_SERIES[asset]][i],
  };
  const mixed = (asset, i) =>
    Object.entries(exposure[asset]).reduce((total, [kind, share]) => (share > 0 ? total + share * returnIn[kind](asset, i) : total), 0);
  const returnOf = (asset, i) => (asset === "stock" && kospiShare > 0 ? withKospi(mixed(asset, i), kospi(i)) : mixed(asset, i));
  return { returns: wonMonths.map((_, i) => ASSETS.map((asset) => returnOf(asset, i))), riskFree: krw.krf, months: wonMonths };
}

/* ── 추세 전략 ──────────────────────────────────────────────── */

/**
 * @typedef {{kind: "stock" | "rank", signal: "return" | "vote" | "confirm" | "average", lookback: number, every: number,
 *            basis: "cash" | "custom", high: number, low: number, move: "fixed" | "proportional",
 *            up: number, down: number, slope: number, buffer: number, step: number, withGold: boolean, source: "even" | "weak"}} Momentum
 *          signal 은 추세를 보는 방법이다. return 은 lookback 개월의 수익률, vote 는 여러 기간의 다수결,
 *          confirm 은 lookback 개월과 긴 기간이 일치하는지, average 는 lookback 개월의 평균 가격과 비교한다.
 *          every 개월마다 확인한다. basis 와 high, low, 그리고 move 의 proportional 은 return 에만 쓴다.
 *          up 과 down 은 비중을 늘리고 줄이는 (최대) 폭이고, slope 는 기준을 1%p 넘을 때마다 옮기는 폭(%p)이다.
 *          거래를 줄이는 값이 둘 있다. buffer(fixed)는 기준을 이만큼 더 넘어야 추세가 바뀐 것으로 보고,
 *          step(proportional)은 비중을 이만큼 이상 옮길 때만 목표를 바꾼다.
 *          withGold 면 금이 내리는 추세일 때 금을 모두 판다.
 *          source 는 주식을 늘릴 때 줄이는 자산이다. even 은 나머지 전부를 비례해서, weak 는 최근 수익률이 낮은 자산부터 줄인다.
 *          kind 가 rank 면 RANKED 의 자산끼리 수익률을 비교해 가장 약한 자산에서 가장 강한 자산으로 up 만큼 옮긴다.
 *          이때 signal 은 return(한 기간) 이거나 vote(RANK_PERIODS 의 평균) 이고, buffer 만큼 앞서야 순위를 바꾼다.
 * @typedef {{stock: ArrayLike<number>, isGoldOut?: ArrayLike<number> | null, sources?: (number[] | null)[] | null}
 *           | {strong: ArrayLike<number>, weak: ArrayLike<number>, amount: number}} Tilt
 *          달마다 주식의 목표 비중을 옮길 폭과 금을 팔지, 또는 가장 강한 자산과 약한 자산의 번호(아직 모르면 NO_ASSET)와 옮길 폭.
 *          sources 는 주식을 늘리는 달에 먼저 줄일 자산의 순서이고, null 이면 비례해서 줄인다.
 */

const VOTE_LOOKBACKS = [3, 6, 9, 12];
const VOTE_MARGIN = 2; // 넷 중 셋이 같은 쪽이거나, 둘이 같은 쪽이고 나머지가 어느 쪽도 아닐 때
const CONFIRM_LOOKBACK = 12;
/** 순위를 비교하는 자산. 단기채와 현금은 거의 움직이지 않아 넣지 않는다. */
const RANKED = [STOCK, GOLD, ASSETS.indexOf("bond10")];
/** 순위를 정할 때 보는 기간과 그 기간을 치는 정도. */
const RANK_PERIODS = [
  { months: 3, weight: 1 },
  { months: 6, weight: 1 },
  { months: 12, weight: 1.5 },
];
const NO_ASSET = -1;
/** 주식을 늘릴 때 약한 순서로 줄이는 자산. 조합에 현금이 있으면 마지막에 줄인다. */
const SOURCES = [GOLD, ...BONDS];
const SOURCE_PERIODS = VOTE_LOOKBACKS.map((months) => ({ months, weight: 1 }));

/** 달마다 그달 말까지 lookback 개월의 수익률과 현금 수익률. 기간이 모자라면 NaN 이다. */
function trailingReturns({ returns, riskFree }, asset, lookback) {
  const trailing = (valueAt) =>
    Float64Array.from(returns, (_, end) => {
      if (end + 1 < lookback) return NaN;
      let value = 1;
      for (let t = end - lookback + 1; t <= end; t++) value *= 1 + valueAt(t);
      return value - 1;
    });
  const cash = trailing((t) => riskFree[t]);
  return { recent: trailing((t) => returns[t][asset]), upper: cash, lower: cash };
}

/** 달마다 그달 말의 가격이 최근 lookback 개월 말의 평균보다 얼마나 높은지. */
function averageGaps({ returns }, asset, lookback) {
  const prices = new Float64Array(returns.length + 1);
  prices[0] = 1;
  returns.forEach((row, t) => {
    prices[t + 1] = prices[t] * (1 + row[asset]);
  });
  const recent = Float64Array.from(returns, (_, t) => {
    if (t + 1 < lookback) return NaN;
    let total = 0;
    for (let index = t + 2 - lookback; index <= t + 1; index++) total += prices[index];
    return prices[t + 1] / (total / lookback) - 1;
  });
  const zeros = new Float64Array(returns.length);
  return { recent, upper: zeros, lower: zeros };
}

/** 같은 계산을 되풀이하지 않도록 수익률과 추세를 기억해 둔다. 여러 설정을 계산할 때 하나를 함께 쓴다. */
export function trendReader(panel) {
  const memo = new Map();
  const once = (key, compute) => {
    if (!memo.has(key)) memo.set(key, compute());
    return memo.get(key);
  };
  /** 달마다 추세를 확인하는 달이면 1. */
  const checksOf = (every) => once(`checks ${every}`, () => Uint8Array.from(panel.months, (month) => (Number(month.slice(-2)) % every === 0 ? 1 : 0)));
  const readingsOf = (asset, isAverage, lookback) =>
    once(`readings ${asset} ${isAverage} ${lookback}`, () => (isAverage ? averageGaps : trailingReturns)(panel, asset, lookback));

  /** 달마다 오르는 중이면 1, 내리는 중이면 -1, 둘 다 아니면 0. */
  const trendsBy = (asset, isAverage, lookback, { every, buffer }, custom = null) =>
    once(`trends ${asset} ${isAverage} ${lookback} ${every} ${buffer} ${custom?.high} ${custom?.low}`, () => {
      const { recent, upper, lower } = readingsOf(asset, isAverage, lookback);
      const checks = checksOf(every);
      let trend = 0;
      return Int8Array.from(recent, (value, t) => {
        if (!Number.isNaN(value) && checks[t]) trend = nextTrend(trend, value, custom?.high ?? upper[t], custom?.low ?? lower[t], buffer);
        return trend;
      });
    });

  const combined = (asset, name, momentum, lookbacks, margin) =>
    once(`${name} ${asset} ${lookbacks} ${momentum.every} ${momentum.buffer}`, () => {
      const all = lookbacks.map((lookback) => trendsBy(asset, false, lookback, momentum));
      return all[0].map((_, t) => {
        const total = all.reduce((sum, trends) => sum + trends[t], 0);
        return total >= margin ? 1 : total <= -margin ? -1 : 0;
      });
    });

  const trendsOf = (asset, momentum) => {
    const { signal, lookback, basis, high, low } = momentum;
    if (signal === "vote") return combined(asset, signal, momentum, VOTE_LOOKBACKS, VOTE_MARGIN);
    if (signal === "confirm") return combined(asset, signal, momentum, [lookback, CONFIRM_LOOKBACK], 2);
    // 직접 정한 기준은 주식의 수익률을 두고 정한 값이므로 금에는 쓰지 않는다.
    const isCustom = signal === "return" && basis === "custom" && asset === STOCK;
    return trendsBy(asset, signal === "average", lookback, momentum, isCustom ? { high, low } : null);
  };

  /** 달마다 자산의 강한 정도. 길이가 다른 수익률을 12개월의 크기로 맞춰 가중평균한다. */
  const scoresOf = (asset, periods) =>
    once(`scores ${asset} ${periods.map(({ months, weight }) => `${months}x${weight}`)}`, () => {
      const total = periods.reduce((sum, { weight }) => sum + weight, 0);
      const all = periods.map(({ months, weight }) => ({
        recent: readingsOf(asset, false, months).recent,
        share: (weight / total) * Math.sqrt(MONTHS_PER_YEAR / months),
      }));
      return all[0].recent.map((_, t) => all.reduce((sum, { recent, share }) => sum + recent[t] * share, 0));
    });

  /** 달마다 가장 강한 자산과 가장 약한 자산. 지금 자산을 buffer 이상 앞설 때만 바꾼다. */
  const ranksOf = (momentum) => {
    const { signal, lookback, every, buffer } = momentum;
    return once(`ranks ${signal === "return" ? lookback : signal} ${every} ${buffer}`, () => {
      const scores = RANKED.map((asset) => (signal === "return" ? readingsOf(asset, false, lookback).recent : scoresOf(asset, RANK_PERIODS)));
      const checks = checksOf(every);
      const strong = new Int8Array(checks.length).fill(NO_ASSET);
      const weak = new Int8Array(checks.length).fill(NO_ASSET);
      let [top, bottom] = [NO_ASSET, NO_ASSET]; // RANKED 안의 자리
      for (let t = 0; t < checks.length; t++) {
        const now = scores.map((values) => values[t]);
        if (checks[t] && !now.some(Number.isNaN)) {
          const [best, worst] = [now.indexOf(Math.max(...now)), now.indexOf(Math.min(...now))];
          if (top === NO_ASSET || now[best] >= now[top] + buffer) top = best;
          if (bottom === NO_ASSET || now[worst] <= now[bottom] - buffer) bottom = worst;
        }
        if (top !== NO_ASSET) [strong[t], weak[t]] = [RANKED[top], RANKED[bottom]];
      }
      return { strong, weak };
    });
  };

  /** 주식이 오르는 동안 달마다 약한 자산부터 늘어놓은 순서. 다른 자산이 지금 첫째보다 buffer 이상 약할 때만 바꾼다. */
  const sourcesOf = (momentum) =>
    once(`sources ${momentum.signal} ${momentum.lookback} ${momentum.every} ${momentum.buffer}`, () => {
      const scores = new Map(SOURCES.map((asset) => [asset, scoresOf(asset, SOURCE_PERIODS)]));
      const checks = checksOf(momentum.every);
      let order = null;
      return Array.from(trendsOf(STOCK, momentum), (trend, t) => {
        const scoreOf = (asset) => scores.get(asset)[t];
        if (trend <= 0) order = null;
        else if (checks[t] && !SOURCES.some((asset) => Number.isNaN(scoreOf(asset)))) {
          const now = [...SOURCES].sort((a, b) => scoreOf(a) - scoreOf(b));
          if (order === null || scoreOf(now[0]) <= scoreOf(order[0]) - momentum.buffer) order = now;
        }
        return order;
      });
    });
  return { trendsOf, ranksOf, sourcesOf, readingsOf, checksOf };
}

/**
 * 달마다 목표 비중을 어떻게 옮길지 정한다. 그달 말까지의 값만 쓰므로 다음 달의 수익률부터 영향을 준다.
 * 과거 수익률이 모자라는 처음 몇 달은 옮기지 않고, 확인하지 않는 달은 앞의 값을 유지한다.
 * @param {{returns: number[][], riskFree: number[], months: string[]}} panel
 * @param {Momentum} momentum
 * @returns {Tilt}
 */
export function momentumTilt(panel, momentum, reader = trendReader(panel)) {
  const { kind, move, up, down, withGold, source } = momentum;
  if (kind === "rank") return { ...reader.ranksOf(momentum), amount: up };
  const stock = move === "proportional" ? proportionalShifts(momentum, reader) : fixedShifts(reader.trendsOf(STOCK, momentum), up, down);
  return {
    stock,
    isGoldOut: withGold ? reader.trendsOf(GOLD, momentum).map((trend) => (trend < 0 ? 1 : 0)) : null,
    sources: source === "weak" ? reader.sourcesOf(momentum) : null,
  };
}

// 수만 번 부르므로 아래 둘은 배열을 만드는 함수 대신 반복문을 쓴다.

function fixedShifts(trends, up, down) {
  const shifts = new Float64Array(trends.length);
  for (let t = 0; t < trends.length; t++) shifts[t] = trends[t] > 0 ? up : trends[t] < 0 ? -down : 0;
  return shifts;
}

function proportionalShifts({ lookback, every, basis, high, low, up, down, slope, step }, { readingsOf, checksOf }) {
  const { recent, upper, lower } = readingsOf(STOCK, false, lookback);
  const isCustom = basis === "custom";
  const checks = checksOf(every);
  const shifts = new Float64Array(recent.length);
  let shift = 0;
  for (let t = 0; t < recent.length; t++) {
    const value = recent[t];
    if (!Number.isNaN(value) && checks[t]) {
      const excess = Math.max(value - (isCustom ? high : upper[t]), 0) + Math.min(value - (isCustom ? low : lower[t]), 0);
      const next = Math.min(Math.max(excess * slope, -down), up);
      if (Math.abs(next - shift) >= step - WEIGHT_TOLERANCE) shift = next;
    }
    shifts[t] = shift;
  }
  return shifts;
}

/** 지금 추세에서 벗어나려면 기준을 buffer 만큼 더 넘어야 한다. 기준 근처에서 사고파는 일을 되풀이하지 않게 한다. */
function nextTrend(trend, recent, upper, lower, buffer) {
  const isHigh = recent >= (trend > 0 ? upper - buffer : upper + buffer);
  const isLow = recent <= (trend < 0 ? lower + buffer : lower - buffer);
  if (isHigh === isLow) return 0; // 두 기준의 사이이거나, 같은 두 기준과 정확히 같다
  return isHigh ? 1 : -1;
}

/** 두 달의 목표를 정하는 값이 같은지. 같으면 목표를 다시 계산하지 않는다. */
function isSameTilt({ stock, isGoldOut, sources, strong, weak }, a, b) {
  if (strong) return strong[a] === strong[b] && weak[a] === weak[b];
  return stock[a] === stock[b] && isGoldOut?.[a] === isGoldOut?.[b] && sources?.[a] === sources?.[b];
}

const tiltedTargets = (weights, spare, tilt, t) =>
  tilt.strong ? rankedTargets(weights, spare, tilt.strong[t], tilt.weak[t], tilt.amount) : trendTargets(weights, tilt.stock[t], tilt.isGoldOut?.[t], tilt.sources?.[t]);

/**
 * 가장 강한 자산을 amount 만큼 늘린다. 채우지 않고 남긴 비중(spare, 현금으로 들고 있다)을 먼저 쓰고, 모자란 만큼 가장 약한 자산에서 옮긴다.
 * 조합에 없는 자산은 사지 않고, 약한 자산은 가진 만큼만 판다.
 */
function rankedTargets(weights, spare, strong, weak, amount) {
  const targets = Float64Array.from(weights);
  if (!(weights[strong] > 0)) return targets;
  const filled = Math.min(amount, spare);
  const moved = strong === weak ? 0 : Math.min(amount - filled, weights[weak]);
  targets[CASH] -= filled;
  targets[weak] -= moved;
  targets[strong] += filled + moved;
  return targets;
}

/**
 * 추세에 따라 옮긴 목표 비중. 처음부터 주식이 없는 조합은 주식을 옮기지 않는다.
 * 주식을 뺀 나머지는 원래 비중에 비례해 나누고(sources 가 있으면 그 순서대로 줄이고), 나머지가 없으면 현금으로 채운다. 판 금은 두 채권에 비례해 나누고, 채권이 없으면 현금으로 둔다.
 */
function trendTargets(weights, shift, isGoldOut, sources) {
  const targets = Float64Array.from(weights);
  if (weights[STOCK] > 0) {
    const stock = Math.min(Math.max(weights[STOCK] + shift, 0), 1);
    const rest = 1 - weights[STOCK];
    const hasRest = rest > WEIGHT_TOLERANCE;
    if (sources) {
      let needed = stock - weights[STOCK];
      for (const j of [...sources, CASH]) {
        const moved = Math.min(needed, weights[j]);
        targets[j] -= moved;
        needed -= moved;
      }
    } else {
      for (let j = 0; j < weights.length; j++) targets[j] = hasRest ? (weights[j] / rest) * (1 - stock) : 0;
      if (!hasRest) targets[CASH] = 1 - stock;
    }
    targets[STOCK] = stock;
  }
  if (isGoldOut) {
    const gold = targets[GOLD];
    const bonds = BONDS.reduce((total, j) => total + targets[j], 0);
    targets[GOLD] = 0;
    if (bonds > WEIGHT_TOLERANCE) for (const j of BONDS) targets[j] *= 1 + gold / bonds;
    else targets[CASH] += gold;
  }
  return targets;
}

/* ── 리밸런싱 ───────────────────────────────────────────────── */

/**
 * @typedef {{kind: "band", below: number, above: number, check: "monthly" | "december"} | {kind: "december"} | {kind: "none"}} Rule
 *          below 와 above 는 목표에 대한 상대 범위다. 0.1 과 0.3 이고 목표가 60% 면 54% 이하이거나 78% 이상일 때 되돌린다.
 */

/** 합계가 1 보다 작은 비중에서 채우지 않은 몫. 소수점 오차는 0 으로 본다. */
function spareShare(shares) {
  let spare = 1;
  for (let j = 0; j < shares.length; j++) spare -= shares[j];
  return spare > WEIGHT_TOLERANCE ? spare : 0;
}

/**
 * 한 조합을 처음부터 끝까지 굴린다.
 * @param {{returns: number[][], months: string[]}} panel
 * @param {number[]} shares 비중. 합계가 1 보다 작으면 남은 몫을 현금으로 두었다가 강한 자산으로 옮길 때 먼저 쓴다
 * @param {{rule: Rule, cost: number, maxTrades?: number, tilt?: Tilt | null}} options cost 는 매매한 비중(판 것과 산 것의 합)에 곱하는 비용.
 *        maxTrades 는 달력으로 한 해에 거래할 수 있는 횟수다. 다 쓰면 다음 해까지 기다렸다가 그때의 목표와 비중으로 다시 판정한다.
 *        tilt 는 momentumTilt 의 결과다. 있으면 목표 비중이 달라진 달에도 되돌리고, 범위는 그때의 목표로 판정한다.
 * @param {(t: number, weights: Float64Array, isRebalanced: boolean) => void} [onMonth] 되돌리기 전의 월말 비중을 받는다
 * @returns {{values: Float64Array, rebalances: number}} values[0] 은 시작값 1 이고 values[t + 1] 이 months[t] 의 월말 값이다
 */
export function simulate({ returns, months }, shares, { rule, cost, maxTrades = Infinity, tilt = null }, onMonth) {
  const spare = spareShare(shares);
  const weights = Float64Array.from(shares);
  if (spare > 0) weights[CASH] += spare;
  const current = Float64Array.from(weights);
  let targets = Float64Array.from(weights);
  let appliedAt = null; // 지금 목표를 정한 달
  let tradesThisYear = 0;
  const values = new Float64Array(returns.length + 1);
  values[0] = 1;
  let value = 1;
  let rebalances = 0;

  for (let t = 0; t < returns.length; t++) {
    let total = 0;
    for (let j = 0; j < current.length; j++) {
      current[j] *= 1 + returns[t][j];
      total += current[j];
    }
    value *= total;
    for (let j = 0; j < current.length; j++) current[j] /= total;

    if (tradesThisYear > 0 && months[t].endsWith(JANUARY)) tradesThisYear = 0;
    let isRebalanced = false;
    if (tradesThisYear < maxTrades) {
      let isMoved = false;
      if (tilt && (appliedAt === null || !isSameTilt(tilt, appliedAt, t))) {
        const next = tiltedTargets(weights, spare, tilt, t);
        isMoved = next.some((target, j) => Math.abs(target - targets[j]) > WEIGHT_TOLERANCE);
        appliedAt = t;
        if (isMoved) targets = next;
      }
      isRebalanced = isMoved || needsRebalance(current, targets, rule, months[t]);
    }
    onMonth?.(t, current, isRebalanced);
    if (isRebalanced) {
      tradesThisYear++;
      rebalances++;
      if (cost > 0) value *= 1 - cost * tradedShare(current, targets);
      current.set(targets);
    }
    values[t + 1] = value;
  }
  return { values, rebalances };
}

function needsRebalance(current, weights, rule, month) {
  if (rule.kind === "none") return false;
  const isDecember = month.endsWith(DECEMBER);
  if (rule.kind === "december") return isDecember;
  if (rule.check === "december" && !isDecember) return false;
  for (let j = 0; j < weights.length; j++) {
    if (weights[j] < WEIGHT_TOLERANCE) continue; // 전부 판 자산에 소수점 오차가 남아도 0 으로 본다
    const drift = current[j] / weights[j] - 1;
    if (drift <= BAND_TOLERANCE - rule.below || drift >= rule.above - BAND_TOLERANCE) return true;
  }
  return false;
}

function tradedShare(current, weights) {
  let traded = 0;
  for (let j = 0; j < weights.length; j++) traded += Math.abs(current[j] - weights[j]);
  return traded;
}

/** from 번째 달부터의 수익률. */
export const laterPanel = ({ returns, riskFree, months }, from) => ({
  returns: returns.slice(from),
  riskFree: riskFree.slice(from),
  months: months.slice(from),
});

/** from 번째 달부터의 Tilt. 그 전의 수익률까지 보고 정한 추세를 그대로 쓴다. */
export const laterTilt = ({ stock, isGoldOut, sources, strong, weak, amount }, from) =>
  strong
    ? { strong: strong.slice(from), weak: weak.slice(from), amount }
    : { stock: stock.slice(from), isGoldOut: isGoldOut?.slice(from), sources: sources?.slice(from) };

/* ── 지표 ───────────────────────────────────────────────────── */

/** 표와 순위에 쓰는 핵심 지표. 계산할 수 없는 값은 NaN 이다. */
export function coreMetrics(values, riskFree) {
  const count = values.length - 1;
  let [excessSum, excessSquares, sum, squares, lossSquares] = [0, 0, 0, 0, 0];
  let [peak, peakAt, mdd, mddPeak, mddTrough] = [values[0], 0, 0, 0, 0];
  for (let t = 1; t <= count; t++) {
    const monthly = values[t] / values[t - 1] - 1;
    const excess = monthly - riskFree[t - 1];
    sum += monthly;
    squares += monthly * monthly;
    excessSum += excess;
    excessSquares += excess * excess;
    if (excess < 0) lossSquares += excess * excess;
    if (values[t] > peak) [peak, peakAt] = [values[t], t];
    const drawdown = values[t] / peak - 1;
    if (drawdown < mdd) [mdd, mddPeak, mddTrough] = [drawdown, peakAt, t];
  }
  const deviation = (total, totalSquares) => Math.sqrt(Math.max(totalSquares - (total * total) / count, 0) / (count - 1));
  const perYear = Math.sqrt(MONTHS_PER_YEAR);
  const ratio = (risk) => (risk > MIN_DEVIATION ? (excessSum / count / risk) * perYear : NaN);
  return {
    cagr: (values[count] / values[0]) ** (MONTHS_PER_YEAR / count) - 1,
    volatility: deviation(sum, squares) * perYear,
    sharpe: ratio(deviation(excessSum, excessSquares)),
    sortino: ratio(Math.sqrt(lossSquares / count)),
    mdd,
    mddPeak,
    mddTrough,
  };
}

/**
 * 한 조합의 모든 지표.
 * @returns {object} 달은 "2026-11" 형식이다. 아직 회복하지 못했으면 mddRecovery 가 null, 기간이 모자라면 이동 구간이 null 이다.
 */
export function measure({ values, rebalances }, { riskFree, months }) {
  const core = coreMetrics(values, riskFree);
  const monthAt = (index) => (index === 0 ? previousMonth(months[0]) : months[index - 1]);
  const recovery = values.findIndex((value, index) => index >= core.mddTrough && value >= values[core.mddPeak]);
  const years = calendarYears(values, months);
  const byReturn = [...years].sort((a, b) => a.value - b.value);
  const yearCount = months.length / MONTHS_PER_YEAR;
  return {
    ...core,
    calmar: core.mdd < 0 ? core.cagr / -core.mdd : NaN,
    mddPeak: monthAt(core.mddPeak),
    mddTrough: monthAt(core.mddTrough),
    mddRecovery: recovery === -1 ? null : monthAt(recovery),
    worstYear: byReturn[0],
    bestYear: byReturn.at(-1),
    positiveYears: years.filter(({ value }) => value > 0).length / years.length,
    rolling3: rangeOf(rollingReturns(values, 3)),
    rolling5: rangeOf(rollingReturns(values, 5)),
    rolling10: rangeOf(rollingReturns(values, 10)),
    rebalances,
    yearsPerRebalance: rebalances > 0 ? yearCount / rebalances : null,
  };
}

export function previousMonth(month) {
  const [year, number] = month.split("-").map(Number);
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, "0")}`;
}

/** 달력 연도별 수익률. 첫해와 마지막 해는 일부 기간일 수 있다. */
export function calendarYears(values, months) {
  const years = [];
  let start = values[0];
  months.forEach((month, t) => {
    const year = month.slice(0, 4);
    if (months[t + 1]?.startsWith(year)) return;
    years.push({ year, value: values[t + 1] / start - 1 });
    start = values[t + 1];
  });
  return years;
}

/** 이동 구간의 연수익률. n 번째 값은 시작한 뒤 (years × 12 + n) 개월째에 끝나는 구간이다. */
export function rollingReturns(values, years) {
  const span = years * MONTHS_PER_YEAR;
  return Array.from({ length: Math.max(values.length - span, 0) }, (_, n) => (values[n + span] / values[n]) ** (1 / years) - 1);
}

function rangeOf(returns) {
  if (returns.length === 0) return null;
  const sorted = [...returns].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  const median = Number.isInteger(middle) ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[Math.floor(middle)];
  return { min: sorted[0], median, max: sorted.at(-1) };
}

/** 고점 대비 하락률. */
export function drawdowns(values) {
  let peak = values[0];
  return Array.from(values, (value) => {
    peak = Math.max(peak, value);
    return value / peak - 1;
  });
}

/** 자산군끼리의 월수익률 상관계수. 값이 변하지 않는 자산은 NaN 이다. */
export function correlations({ returns }) {
  const centered = ASSETS.map((_, j) => {
    const mean = returns.reduce((total, row) => total + row[j], 0) / returns.length;
    return returns.map((row) => row[j] - mean);
  });
  const product = (a, b) => a.reduce((total, value, t) => total + value * b[t], 0);
  return centered.map((a) =>
    centered.map((b) => {
      const scale = Math.sqrt(product(a, a) * product(b, b));
      return scale > MIN_DEVIATION ** 2 ? product(a, b) / scale : NaN;
    }),
  );
}

/* ── 전체 조합 ──────────────────────────────────────────────── */

const GRID_UNITS = 20; // 5% 단위

/** 5% 단위로 만들 수 있는 모든 비중. 순서는 언제나 같다. */
export function weightGrid() {
  const mixes = [];
  const fill = (chosen, left) => {
    if (chosen.length === ASSETS.length - 1) {
      mixes.push([...chosen, left].map((units) => units / GRID_UNITS));
      return;
    }
    for (let units = 0; units <= left; units++) fill([...chosen, units], left - units);
  };
  fill([], GRID_UNITS);
  return mixes;
}

/** 전체 조합에서 비교하는 지표. */
export const SCAN_METRICS = ["cagr", "volatility", "sharpe", "mdd"];

/** mixes[from] 부터 mixes[to - 1] 까지 계산해 results 의 같은 자리에 적는다. 나누어 부르면 진행률을 알 수 있다. */
export function scanMixes(panel, mixes, options, results, from, to) {
  for (let index = from; index < to; index++) {
    const metrics = coreMetrics(simulate(panel, mixes[index], options).values, panel.riskFree);
    for (const key of SCAN_METRICS) results[key][index] = metrics[key];
  }
}

const RECENT_MONTHS = 10 * MONTHS_PER_YEAR;

/** 추세 전략의 설정에서 비교하는 지표. trades 는 한 해의 거래 횟수이고, 나머지는 앞뒤 절반과, 10년 전에 새로 시작했을 때의 샤프지수다. */
export const MOMENTUM_METRICS = [...SCAN_METRICS, "trades", "firstSharpe", "secondSharpe", "recentSharpe"];

/** 한 비중에 여러 추세 설정을 적용한다. 쓰는 법은 scanMixes 와 같다. settings 의 null 은 추세 전략을 쓰지 않는 것이다. */
export function scanMomentums(panel, weights, settings, options, results, from, to) {
  const { riskFree, months } = panel;
  const half = Math.floor(months.length / 2);
  const laterRiskFree = riskFree.slice(half);
  const recentFrom = Math.max(months.length - RECENT_MONTHS, 0);
  const recentPanel = laterPanel(panel, recentFrom);
  const reader = trendReader(panel);
  for (let index = from; index < to; index++) {
    const momentum = settings[index];
    const tilt = momentum && momentumTilt(panel, momentum, reader);
    const { values, rebalances } = simulate(panel, weights, { ...options, tilt });
    const metrics = coreMetrics(values, riskFree);
    for (const key of SCAN_METRICS) results[key][index] = metrics[key];
    results.trades[index] = rebalances / (months.length / MONTHS_PER_YEAR);
    results.firstSharpe[index] = coreMetrics(values.subarray(0, half + 1), riskFree).sharpe;
    results.secondSharpe[index] = coreMetrics(values.subarray(half), laterRiskFree).sharpe;
    const recent = simulate(recentPanel, weights, { ...options, tilt: tilt && laterTilt(tilt, recentFrom) });
    results.recentSharpe[index] = coreMetrics(recent.values, recentPanel.riskFree).sharpe;
  }
}
