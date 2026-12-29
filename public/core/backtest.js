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
const CASH = ASSETS.indexOf("cash");

const DOLLAR_SERIES = { gold: "gold", bond10: "ust10", bond2: "ust2", cash: "cash" };
const WON_SERIES = { bond10: "ktb10", bond2: "ktb2", cash: "krf" };
/** 금이 크게 오른 두 시기. '금 불리한 가정'에서는 이때의 금 수익률을 현금 수익률로 바꾼다. */
const GOLD_BULL_MARKETS = [
  ["1971-08", "1980-01"],
  ["2001-04", "2011-08"],
];

const MONTHS_PER_YEAR = 12;
const DECEMBER = "12";
const BAND_TOLERANCE = 1e-12; // 정확히 기준만큼 벗어난 것을 계산 오차로 놓치지 않는다
const WEIGHT_TOLERANCE = 1e-12; // 목표 비중의 차이가 이보다 작으면 같은 것으로 본다
const MIN_DEVIATION = 1e-9; // 표준편차가 이보다 작으면 변하지 않는 자산으로 본다

/* ── 수익률 ─────────────────────────────────────────────────── */

/**
 * 한 기준의 월별 수익률.
 * @param {object} data public/data/tactics.json
 * @param {{scenario: "usd" | "goldStress" | "krw", stock: "sp" | "nqtr" | "ndx",
 *          exposure: Record<string, Partial<Record<"usd" | "hedged" | "krw", number>>>}} options
 *        exposure 는 자산군별 환 노출의 비율(합계 1). 원화 기준에서만 쓴다.
 * @returns {{returns: number[][], riskFree: number[], months: string[]}} returns 의 안쪽 배열은 ASSETS 순서다
 */
export function returnPanel(data, { scenario, stock, exposure }) {
  const { usd, krw, krwStart, months } = data;
  const dollar = (asset, t) => usd[asset === "stock" ? stock : DOLLAR_SERIES[asset]][t];

  if (scenario !== "krw") {
    const isReplaced = (asset, month) =>
      scenario === "goldStress" && asset === "gold" && GOLD_BULL_MARKETS.some(([from, to]) => month >= from && month <= to);
    return {
      returns: months.map((month, t) => ASSETS.map((asset) => (isReplaced(asset, month) ? usd.cash[t] : dollar(asset, t)))),
      riskFree: usd.cash,
      months,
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
  return { returns: wonMonths.map((_, i) => ASSETS.map((asset) => mixed(asset, i))), riskFree: krw.krf, months: wonMonths };
}

/* ── 추세 전략 ──────────────────────────────────────────────── */

/**
 * @typedef {{lookback: number, every: number, basis: "cash" | "custom", high: number, low: number,
 *            move: "fixed" | "proportional", up: number, down: number, slope: number, buffer: number, step: number}} Momentum
 *          lookback 개월의 주식 수익률을 every 개월마다 확인한다. high 와 low 는 basis 가 custom 일 때의 기준이다.
 *          up 과 down 은 비중을 늘리고 줄이는 (최대) 폭이고, slope 는 기준을 1%p 넘을 때마다 옮기는 폭(%p)이다.
 *          거래를 줄이는 값이 둘 있다. buffer(fixed)는 기준을 이만큼 더 넘어야 추세가 바뀐 것으로 보고,
 *          step(proportional)은 비중을 이만큼 이상 옮길 때만 목표를 바꾼다.
 */

/** 달마다 그달 말까지 lookback 개월 동안의 주식과 현금 수익률. 기간이 모자라면 NaN 이다. */
export function trailingReturns({ returns, riskFree }, lookback) {
  const trailing = (valueAt) =>
    Float64Array.from(returns, (_, end) => {
      if (end + 1 < lookback) return NaN;
      let value = 1;
      for (let t = end - lookback + 1; t <= end; t++) value *= 1 + valueAt(t);
      return value - 1;
    });
  return { stock: trailing((t) => returns[t][STOCK]), cash: trailing((t) => riskFree[t]) };
}

/**
 * 달마다 주식의 목표 비중을 얼마나 옮길지 정한다. 그달 말까지의 수익률만 쓰므로 다음 달의 수익률부터 영향을 준다.
 * 과거 수익률이 모자라는 처음 몇 달은 옮기지 않고, 확인하지 않는 달은 앞의 값을 유지한다.
 * @param {{returns: number[][], riskFree: number[], months: string[]}} panel
 * @param {Momentum} momentum
 * @param {{stock: Float64Array, cash: Float64Array}} [trailing] 여러 설정을 계산할 때 되풀이하지 않도록 미리 구한 값
 * @returns {Float64Array} 0.2 면 20%p 늘린다
 */
export function momentumShifts(panel, momentum, trailing = trailingReturns(panel, momentum.lookback)) {
  const { every, basis, high, low, move, up, down, slope, buffer, step } = momentum;
  const { months } = panel;
  const shifts = new Float64Array(months.length);
  let trend = 0; // 1 이면 오르는 중, -1 이면 내리는 중
  let shift = 0;
  for (let t = 0; t < months.length; t++) {
    const recent = trailing.stock[t];
    if (!Number.isNaN(recent) && Number(months[t].slice(-2)) % every === 0) {
      const upper = basis === "cash" ? trailing.cash[t] : high;
      const lower = basis === "cash" ? trailing.cash[t] : low;
      if (move === "fixed") {
        trend = nextTrend(trend, recent, upper, lower, buffer);
        shift = trend > 0 ? up : trend < 0 ? -down : 0;
      } else {
        const excess = Math.max(recent - upper, 0) + Math.min(recent - lower, 0);
        const next = Math.min(Math.max(excess * slope, -down), up);
        if (Math.abs(next - shift) >= step - WEIGHT_TOLERANCE) shift = next;
      }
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

/** 주식의 목표 비중. 처음부터 주식이 없는 조합은 옮기지 않는다. */
const shiftedStock = (weights, shift) => (weights[STOCK] > 0 ? Math.min(Math.max(weights[STOCK] + shift, 0), 1) : 0);

/** 주식을 뺀 나머지는 원래 비중에 비례해 나눈다. 나머지가 없는 조합은 현금으로 채운다. */
function setTargets(targets, weights, stock) {
  const rest = 1 - weights[STOCK];
  const hasRest = rest > WEIGHT_TOLERANCE;
  for (let j = 0; j < weights.length; j++) targets[j] = hasRest ? (weights[j] / rest) * (1 - stock) : 0;
  if (!hasRest) targets[CASH] = 1 - stock;
  targets[STOCK] = stock;
}

/* ── 리밸런싱 ───────────────────────────────────────────────── */

/**
 * @typedef {{kind: "band", below: number, above: number, check: "monthly" | "december"} | {kind: "december"} | {kind: "none"}} Rule
 *          below 와 above 는 목표에 대한 상대 범위다. 0.1 과 0.3 이고 목표가 60% 면 54% 이하이거나 78% 이상일 때 되돌린다.
 */

/**
 * 한 조합을 처음부터 끝까지 굴린다.
 * @param {{returns: number[][], months: string[]}} panel
 * @param {number[]} weights 합계 1
 * @param {{rule: Rule, cost: number, shifts?: Float64Array | null}} options cost 는 매매한 비중(판 것과 산 것의 합)에 곱하는 비용.
 *        shifts 는 momentumShifts 의 결과다. 있으면 목표 비중이 달라진 달에도 되돌리고, 범위는 그때의 목표로 판정한다.
 * @param {(t: number, weights: Float64Array, isRebalanced: boolean) => void} [onMonth] 되돌리기 전의 월말 비중을 받는다
 * @returns {{values: Float64Array, rebalances: number}} values[0] 은 시작값 1 이고 values[t + 1] 이 months[t] 의 월말 값이다
 */
export function simulate({ returns, months }, weights, { rule, cost, shifts = null }, onMonth) {
  const current = Float64Array.from(weights);
  const targets = Float64Array.from(weights);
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

    const stock = shifts ? shiftedStock(weights, shifts[t]) : targets[STOCK];
    const isMoved = Math.abs(stock - targets[STOCK]) > WEIGHT_TOLERANCE;
    if (isMoved) setTargets(targets, weights, stock);

    const isRebalanced = isMoved || needsRebalance(current, targets, rule, months[t]);
    onMonth?.(t, current, isRebalanced);
    if (isRebalanced) {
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
    if (weights[j] === 0) continue;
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

/* ── 지표 ───────────────────────────────────────────────────── */

/** 표와 순위에 쓰는 핵심 지표. 계산할 수 없는 값은 NaN 이다. */
function coreMetrics(values, riskFree) {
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

/** 추세 전략의 설정에서 비교하는 지표. trades 는 한 해의 거래 횟수이고, 나머지 둘은 기간을 반으로 나눈 샤프지수다. */
export const MOMENTUM_METRICS = [...SCAN_METRICS, "trades", "firstSharpe", "secondSharpe"];

/** 한 비중에 여러 추세 설정을 적용한다. 쓰는 법은 scanMixes 와 같다. settings 의 null 은 추세 전략을 쓰지 않는 것이다. */
export function scanMomentums(panel, weights, settings, options, results, from, to) {
  const { riskFree, months } = panel;
  const half = Math.floor(months.length / 2);
  const trailings = new Map();
  const trailingOf = (lookback) => {
    if (!trailings.has(lookback)) trailings.set(lookback, trailingReturns(panel, lookback));
    return trailings.get(lookback);
  };
  for (let index = from; index < to; index++) {
    const momentum = settings[index];
    const shifts = momentum && momentumShifts(panel, momentum, trailingOf(momentum.lookback));
    const { values, rebalances } = simulate(panel, weights, { ...options, shifts });
    const metrics = coreMetrics(values, riskFree);
    for (const key of SCAN_METRICS) results[key][index] = metrics[key];
    results.trades[index] = rebalances / (months.length / MONTHS_PER_YEAR);
    results.firstSharpe[index] = coreMetrics(values.subarray(0, half + 1), riskFree).sharpe;
    results.secondSharpe[index] = coreMetrics(values.subarray(half), riskFree.slice(half)).sharpe;
  }
}
