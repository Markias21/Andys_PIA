/** 백테스트 엔진. 기대값은 참고 구현(Python 과 engine.js)으로 계산해 둔 것이다. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  MOMENTUM_METRICS,
  SCAN_METRICS,
  correlations,
  drawdowns,
  measure,
  momentumTilt,
  returnPanel,
  rollingReturns,
  scanMixes,
  scanMomentums,
  simulate,
  weightGrid,
} from "../public/core/backtest.js";
import { DEFAULT_COMBO, PRESETS, SCENARIOS, engineInput, engineMomentum, evaluate, evaluateRecent, momentumGrid, strategyDots, weightsText } from "../public/core/tactics.js";

const DATA = JSON.parse(readFileSync(new URL("../public/data/tactics.json", import.meta.url), "utf8"));
const RETURN_TOLERANCE = 0.0005; // 0.05%p
const RATIO_TOLERANCE = 0.01;
const BAND = { kind: "band", below: 0.2, above: 0.2, check: "monthly" };

function assertNear(actual, expected, tolerance, name) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${name}: ${actual} 은 ${expected} 이어야 한다`);
}
/** 참고 구현의 기대값은 매매 비용과 한 해 거래 한도가 없을 때의 결과다. */
const measured = (combo, scenario) => evaluate(DATA, { ...DEFAULT_COMBO, ...combo, cost: 0, maxTrades: 12 }, scenario).metrics;

/** 월별 수익률을 직접 적은 작은 기간. */
function tiny(returns, firstMonth = 1) {
  const months = returns.map((_, index) => `2020-${String(firstMonth + index).padStart(2, "0")}`);
  return { returns, months, riskFree: returns.map(() => 0) };
}

test("데이터의 열은 모두 달의 수와 길이가 같고 빈 값이 없다", () => {
  for (const values of Object.values(DATA.usd)) assert.equal(values.length, DATA.months.length);
  for (const values of Object.values(DATA.krw)) assert.equal(values.length, DATA.months.length - DATA.krwStart);
  assert.ok([DATA.usd, DATA.krw].flatMap(Object.values).flat().every(Number.isFinite));
  assert.equal(DATA.months[DATA.krwStart], "2000-11");
});

test("프리셋의 연수익률, 샤프지수, MDD 가 검증한 값과 같다", () => {
  const expected = {
    "60/10/20/10/0": { usd: [9.52, 0.58, -29.1], goldStress: [8.86, 0.51, -30.2], krw: [8.83, 0.71, -18.1] },
    "60/10/15/15/0": { usd: [9.46, 0.57, -29.3], goldStress: [8.85, 0.52, -30.5], krw: [8.75, 0.7, -18.3] },
    "60/15/15/10/0": { usd: [9.57, 0.58, -28.9], goldStress: [8.64, 0.49, -30.8], krw: [9.26, 0.75, -17.9] },
    "60/15/10/15/0": { usd: [9.6, 0.58, -29.2], goldStress: [8.63, 0.49, -30.9], krw: [9.12, 0.73, -18.1] },
    "50/15/15/15/5": { usd: [8.99, 0.59, -22.8], goldStress: [8.01, 0.48, -25.3], krw: [8.56, 0.77, -13.2] },
  };
  assert.deepEqual(PRESETS.map(({ weights }) => weightsText(weights)), Object.keys(expected));
  for (const preset of PRESETS) {
    for (const { code } of SCENARIOS) {
      const name = `${weightsText(preset.weights)} ${code}`;
      const [cagr, sharpe, mdd] = expected[weightsText(preset.weights)][code];
      const metrics = measured(preset, code);
      assertNear(metrics.cagr, cagr / 100, RETURN_TOLERANCE, `${name} 연수익률`);
      assertNear(metrics.sharpe, sharpe, RATIO_TOLERANCE, `${name} 샤프지수`);
      assertNear(metrics.mdd, mdd / 100, RETURN_TOLERANCE, `${name} MDD`);
    }
  }
});

test("원화 기준의 리밸런싱 횟수와 최악의 해가 검증한 값과 같다", () => {
  const monthly = measured({}, "krw");
  assert.equal(monthly.rebalances, 21);
  assert.equal(monthly.worstYear.year, "2022");
  assertNear(monthly.worstYear.value, -0.107, RETURN_TOLERANCE, "최악의 해");

  const december = measured({ rule: { kind: "band", below: 20, above: 20, check: "december" } }, "krw");
  assert.equal(december.rebalances, 10);
  assertNear(december.cagr, 0.0892, RETURN_TOLERANCE, "연수익률");
  assertNear(december.sharpe, 0.717, RATIO_TOLERANCE, "샤프지수");
  assertNear(december.mdd, -0.18, RETURN_TOLERANCE, "MDD");
});

test("주식 지수를 바꾼 결과가 참고 구현의 시험과 같다", () => {
  const weights = [50, 15, 15, 20, 0];
  const cases = [
    ["usd", "sp", 0.09, 0.59, -0.225],
    ["usd", "nqtr", 0.0957, 0.54, -0.399],
    ["krw", "sp", 0.0874, 0.8, -0.132],
    ["krw", "ndx", 0.0955, 0.63, -0.359],
    ["goldStress", "sp", 0.0805, 0.49, -0.25],
  ];
  for (const [scenario, stock, cagr, sharpe, mdd] of cases) {
    const metrics = measured({ weights, stock }, scenario);
    assertNear(metrics.cagr, cagr, 0.0006, `${scenario} ${stock} 연수익률`);
    assertNear(metrics.sharpe, sharpe, 0.006, `${scenario} ${stock} 샤프지수`);
    assertNear(metrics.mdd, mdd, 0.0006, `${scenario} ${stock} MDD`);
  }
});

test("원화 기준은 환 노출의 비율대로 수익률을 섞는다", () => {
  const data = {
    months: ["2020-01", "2020-02"],
    krwStart: 1,
    usd: { sp: [0, 0.1], gold: [0, 0], ust10: [0, 0], ust2: [0, 0], cash: [0, 0.001] },
    krw: { fx: [0.05], krf: [0.003], ktb10: [0.02], ktb2: [0.01] },
  };
  const only = { gold: { usd: 1 }, bond10: { krw: 1 }, bond2: { hedged: 1 }, cash: { krw: 1 } };
  const { returns, months } = returnPanel(data, { scenario: "krw", stock: "sp", exposure: { stock: { usd: 0.5, hedged: 0.5 }, ...only } });
  assert.deepEqual(months, ["2020-02"]);
  const expected = [(1.1 * 1.05 - 1 + 0.102) / 2, 0.05, 0.02, 0.002, 0.003];
  returns[0].forEach((value, index) => assertNear(value, expected[index], 1e-12, `${index}번째 자산군`));
});

test("코스피는 배당을 더하고, 달러 기준에서는 환율로 바꾸며, 반반이면 S&P 500 과 섞는다", () => {
  const data = {
    months: ["2020-01", "2020-02"],
    krwStart: 1,
    usd: { sp: [0, 0.1], gold: [0, 0], ust10: [0, 0], ust2: [0, 0], cash: [0, 0.001] },
    krw: { fx: [0.05], krf: [0.003], ktb10: [0.02], ktb2: [0.01], kospi: [0.04] },
  };
  const exposure = { stock: { usd: 1 }, gold: { usd: 1 }, bond10: { krw: 1 }, bond2: { krw: 1 }, cash: { krw: 1 } };
  const stockIn = (scenario, stock) => {
    const { returns, months, riskFree } = returnPanel(data, { scenario, stock, exposure });
    assert.deepEqual([months, returns.length, riskFree.length], [["2020-02"], 1, 1]);
    return returns[0][0];
  };
  const won = 0.04 + 0.017 / 12;
  const dollar = (1 + won) / 1.05 - 1;
  assertNear(stockIn("krw", "kospi"), won, 1e-12, "원화 코스피");
  assertNear(stockIn("krw", "half"), (won + 1.1 * 1.05 - 1) / 2, 1e-12, "원화 반반");
  assertNear(stockIn("usd", "kospi"), dollar, 1e-12, "달러 코스피");
  assertNear(stockIn("goldStress", "half"), (dollar + 0.1) / 2, 1e-12, "달러 반반");
});

test("코스피와 강한 자산 전략의 결과가 따로 계산한 값과 같다", () => {
  const expected = [
    ["kospi", "off", 0.102, 0.53, -0.261],
    ["kospi", "stock", 0.099, 0.47, -0.322],
    ["half", "off", 0.097, 0.66, -0.186],
    ["half", "rank", 0.107, 0.71, -0.191],
    ["sp", "rank", 0.103, 0.82, -0.135],
  ];
  for (const [stock, kind, cagr, sharpe, mdd] of expected) {
    const { metrics } = evaluate(DATA, { ...DEFAULT_COMBO, stock, momentum: { ...DEFAULT_COMBO.momentum, kind } }, "krw");
    assertNear(metrics.cagr, cagr, 0.0006, `${stock} ${kind} 연수익률`);
    assertNear(metrics.sharpe, sharpe, 0.006, `${stock} ${kind} 샤프지수`);
    assertNear(metrics.mdd, mdd, 0.0006, `${stock} ${kind} MDD`);
  }
});

test("범위를 정확히 벗어난 달에 되돌리고, 규칙에 따라 12월에만 하거나 하지 않는다", () => {
  // 50:50 에서 첫 자산이 50% 오르면 60:40 이 되어 목표의 ±20% 에 닿는다.
  const panel = tiny([[0.5, 0], [0, 0]], 11);
  const count = (rule) => simulate(panel, [0.5, 0.5], { rule, cost: 0 }).rebalances;
  assert.equal(count(BAND), 1);
  assert.equal(count({ ...BAND, below: 0.21, above: 0.21 }), 0);
  assert.equal(count({ ...BAND, check: "december" }), 1);
  assert.equal(count({ kind: "december" }), 1);
  assert.equal(count({ kind: "none" }), 0);
  assert.equal(simulate(tiny([[0.5, 0]]), [1, 0], { rule: BAND, cost: 0 }).rebalances, 0); // 목표가 0 인 자산은 보지 않는다
});

test("아래로 벗어난 범위와 위로 벗어난 범위를 따로 본다", () => {
  const count = (weights, first, rule) => simulate(tiny([[first, 0]]), weights, { rule: { ...BAND, ...rule }, cost: 0 }).rebalances;
  // 20:80 에서 첫 자산이 50% 오르면 27.3:72.7 이 되어 위로 36.4%, 아래로 9.1% 벗어난다.
  assert.equal(count([0.2, 0.8], 0.5, { below: 0.1, above: 0.4 }), 0);
  assert.equal(count([0.2, 0.8], 0.5, { below: 0.1, above: 0.3 }), 1);
  assert.equal(count([0.2, 0.8], 0.5, { below: 0.09, above: 0.4 }), 1);
  // 첫 자산이 50% 내리면 11.1:88.9 가 되어 아래로 44.4%, 위로 11.1% 벗어난다.
  assert.equal(count([0.2, 0.8], -0.5, { below: 0.45, above: 0.12 }), 0);
  assert.equal(count([0.2, 0.8], -0.5, { below: 0.44, above: 0.12 }), 1);
});

const MOMENTUM = { kind: "stock", signal: "return", lookback: 2, every: 1, basis: "custom", high: 0.1, low: 0, move: "fixed", up: 0.2, down: 0.3, slope: 1, buffer: 0, step: 0, withGold: false };
const shiftsOf = (panel, momentum) => momentumTilt(panel, momentum).stock;
const rounded = (values) => Array.from(values, (value) => Number(value.toFixed(6)));

test("추세 전략은 그달까지의 수익률로 비중을 옮기고, 기간이 모자라면 옮기지 않는다", () => {
  const stock = [0.5, 0.1, -0.05, 0, -0.1]; // 두 달 수익률: 없음, 65%, 4.5%, -5%, -10%
  const panel = tiny(stock.map((value) => [value, 0]));
  const shifts = (changes) => rounded(shiftsOf(panel, { ...MOMENTUM, ...changes }));
  assert.deepEqual(shifts({}), [0, 0.2, 0, -0.3, -0.3]);
  assert.deepEqual(shifts({ move: "proportional" }), [0, 0.2, 0, -0.05, -0.1]); // 늘리는 폭은 최대에서 멈춘다
  assert.deepEqual(shifts({ move: "proportional", slope: 5 }), [0, 0.2, 0, -0.25, -0.3]);
  assert.deepEqual(shifts({ every: 3 }), [0, 0, 0, 0, 0]); // 3월에 확인한 4.5% 를 5월까지 쓴다
  panel.riskFree = [0, 0, 0.05, 0.05, 0];
  assert.deepEqual(shifts({ basis: "cash" }), [0, 0.2, -0.3, -0.3, -0.3]); // 3월은 4.5% < 5%
});

test("기준과 정확히 같은 수익률은 두 기준이 다를 때만 그쪽으로 본다", () => {
  const shift = (value, changes) => shiftsOf(tiny([[value, 0]]), { ...MOMENTUM, lookback: 1, ...changes })[0];
  assert.deepEqual([shift(0, {}), shift(0, { high: 0 }), shift(0.01, { high: 0 })], [-0.3, 0, 0.2]);
});

test("추세가 바뀌었다고 볼 차이를 두면 기준 근처에서 사고팔기를 되풀이하지 않는다", () => {
  const panel = tiny([0.03, -0.01, 0.06, -0.04, -0.05, 0.04, 0.05].map((value) => [value, 0]));
  const shifts = (changes) => rounded(shiftsOf(panel, { ...MOMENTUM, lookback: 1, high: 0, ...changes }));
  assert.deepEqual(shifts({}), [0.2, -0.3, 0.2, -0.3, -0.3, 0.2, 0.2]);
  assert.deepEqual(shifts({ buffer: 0.05 }), [0, 0, 0.2, 0.2, -0.3, -0.3, 0.2]); // 5%p 를 넘을 때까지 앞의 추세를 유지한다
  // 두 기준이 다르면 오르던 추세가 끝났을 때 원래 비중으로 돌아간다.
  assert.deepEqual(rounded(shiftsOf(tiny([[0.2, 0], [0.06, 0], [0.04, 0], [-0.06, 0]]), { ...MOMENTUM, lookback: 1, buffer: 0.05 })), [0.2, 0.2, 0, -0.3]);
});

test("비례 방식은 최소 폭 이상 달라질 때만 목표를 바꾼다", () => {
  const panel = tiny([0.04, 0.06, 0.1, 0.12, 0, 0.3].map((value) => [value, 0]));
  const momentum = { ...MOMENTUM, lookback: 1, high: 0, move: "proportional", step: 0.05 };
  assert.deepEqual(rounded(shiftsOf(panel, momentum)), [0, 0.06, 0.06, 0.12, 0, 0.2]);
});

test("추세 설정을 한꺼번에 계산해도 하나씩 계산한 값과 같고, 앞뒤 절반과 최근 10년의 샤프지수를 구한다", () => {
  const { panel, options } = engineInput(DATA, DEFAULT_COMBO, "krw");
  const grid = momentumGrid(60);
  const chosen = [0, 1, 20000, 45000, 47500, 56400, grid.length - 1].map((index) => grid[index]);
  const results = Object.fromEntries(MOMENTUM_METRICS.map((key) => [key, new Float64Array(chosen.length)]));
  const settings = chosen.map((momentum) => (momentum.kind === "off" ? null : engineMomentum(momentum)));
  scanMomentums(panel, [0.6, 0.1, 0.2, 0.1, 0], settings, options, results, 0, chosen.length);
  chosen.forEach((momentum, index) => {
    const { metrics, values } = evaluate(DATA, { ...DEFAULT_COMBO, momentum }, "krw");
    for (const key of SCAN_METRICS) assert.equal(results[key][index], metrics[key]);
    assertNear(results.trades[index] * metrics.yearsPerRebalance, 1, 1e-9, "한 해 거래");
    const half = Math.floor(panel.months.length / 2);
    const later = measure({ values: values.slice(half), rebalances: 0 }, { riskFree: panel.riskFree.slice(half), months: panel.months.slice(half) });
    assert.equal(results.secondSharpe[index], later.sharpe);
    assert.equal(results.recentSharpe[index], evaluateRecent(DATA, { ...DEFAULT_COMBO, momentum }, "krw", 10).sharpe);
  });
});

test("다수결은 여러 기간의 추세가 기울 때, 일치는 두 기간이 같을 때만 비중을 옮긴다", () => {
  // 12개월 동안 오른 뒤 크게 내리면 짧은 기간부터 내리는 추세로 바뀐다.
  const returns = [...Array(12).fill(0.02), -0.1, -0.05, -0.05, -0.05];
  const panel = { returns: returns.map((value) => [value, 0]), riskFree: returns.map(() => 0), months: returns.map((_, t) => `${2020 + Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`) };
  const shifts = (signal, lookback) => rounded(shiftsOf(panel, { ...MOMENTUM, basis: "cash", signal, lookback }));
  // 3, 6, 9, 12개월의 부호가 13번째 달에는 -, -, +, + 이고 14번째 달에는 -, -, -, + 다.
  assert.deepEqual(shifts("vote").slice(4, 7), [0, 0.2, 0.2]); // 처음에는 3개월과 6개월이 모두 있어야 움직인다
  assert.deepEqual(shifts("vote").slice(11), [0.2, 0, -0.3, -0.3, -0.3]);
  assert.deepEqual(shifts("confirm", 3).slice(10), [0, 0.2, 0, 0, -0.3, -0.3]);
});

test("평균 가격과 비교하면 지금 가격이 월말 평균보다 높은지로 추세를 정한다", () => {
  const panel = tiny([[0, 0], [0.1, 0], [-0.05, 0], [-0.05, 0]]); // 가격: 1, 1.1, 1.045, 0.99275
  assert.deepEqual(rounded(shiftsOf(panel, { ...MOMENTUM, signal: "average", lookback: 3 })), [0, 0, -0.3, -0.3]);
  assert.deepEqual(rounded(shiftsOf(panel, { ...MOMENTUM, signal: "average", lookback: 2 })), [0, 0.2, -0.3, -0.3]);
});

test("금도 추세를 따르면 내리는 동안 금을 팔아 두 채권에 비례해 옮긴다", () => {
  const panel = tiny([[0.01, -0.01, 0, 0, 0], [0, 0, 0, 0, 0]]);
  const tilt = momentumTilt(panel, { ...MOMENTUM, basis: "cash", lookback: 1, up: 0, withGold: true });
  assert.deepEqual(Array.from(tilt.isGoldOut), [1, 0]);
  const targets = (weights) => {
    let seen = null;
    const held = { stock: [0, 0], isGoldOut: [1, 1] };
    simulate(tiny([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]), weights, { rule: { kind: "none" }, cost: 0, tilt: held }, (_, current) => (seen = rounded(current)));
    return seen;
  };
  assert.deepEqual(targets([0.6, 0.1, 0.2, 0.1, 0]), [0.6, 0, 0.266667, 0.133333, 0]);
  assert.deepEqual(targets([0.6, 0.4, 0, 0, 0]), [0.6, 0, 0, 0, 0.4]);
});

test("순위 점수는 3, 6, 12개월의 수익률을 12개월의 크기로 맞추고 12개월을 1.5배로 친다", () => {
  // 주식은 마지막 달에만, 금은 첫 달에만 오른다. 금이 주식의 (2 + √2 + 1.5) / 1.5 = 3.28배보다 많이 올라야 1위다.
  const strongest = (gold) => {
    const months = Array.from({ length: 12 }, (_, t) => [t === 11 ? 0.01 : 0, t === 0 ? gold : 0, 0, 0, 0]);
    return momentumTilt(tiny(months), { ...MOMENTUM, kind: "rank", signal: "vote", up: 0.2 }).strong.at(-1);
  };
  assert.deepEqual([strongest(0.032), strongest(0.034)], [0, 1]); // 0 주식, 1 금
});

test("채우지 않은 비중을 1위에 먼저 넣고, 모자란 만큼만 꼴찌에서 옮긴다", () => {
  const heldAt = (weights, strong, weak) => {
    const tilt = { strong: [strong, strong], weak: [weak, weak], amount: 0.2 };
    let seen = null;
    simulate(tiny([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]), weights, { rule: BAND, cost: 0, tilt }, (_, current) => {
      seen = rounded(current);
    });
    return seen;
  };
  assert.deepEqual(heldAt([0.5, 0.15, 0.15, 0.1, 0], 0, 1), [0.7, 0.05, 0.15, 0.1, 0]);
  assert.deepEqual(heldAt([0.4, 0.15, 0.15, 0.1, 0], 1, 0), [0.4, 0.35, 0.15, 0.1, 0]); // 20%를 비우면 꼴찌를 줄이지 않는다
  assert.deepEqual(heldAt([0.5, 0.05, 0.15, 0.2, 0], 0, 1), [0.65, 0, 0.15, 0.2, 0]); // 꼴찌는 가진 만큼만 판다
  assert.deepEqual(heldAt([0.5, 0.15, 0.15, 0.05, 0.05], 0, 1), [0.7, 0.05, 0.15, 0.05, 0.05]); // 직접 넣은 현금은 건드리지 않는다
  assert.deepEqual(heldAt([0.6, 0, 0.2, 0.1, 0], 1, 0), [0.6, 0, 0.2, 0.1, 0.1]); // 조합에 없는 자산은 사지 않는다
  assert.deepEqual(heldAt([0.5, 0.15, 0.15, 0.1, 0], -1, -1), [0.5, 0.15, 0.15, 0.1, 0.1]);
});

test("남은 비중을 1위에 넣는 조합의 결과가 따로 계산한 값과 같다", () => {
  const combo = { ...DEFAULT_COMBO, weights: [50, 15, 15, 10, 0], momentum: { ...DEFAULT_COMBO.momentum, kind: "rank" } };
  for (const [scenario, cagr, sharpe, mdd] of [["krw", 0.103, 0.84, -0.112], ["usd", 0.109, 0.69, -0.192]]) {
    const { metrics } = evaluate(DATA, combo, scenario);
    assertNear(metrics.cagr, cagr, 0.0006, `${scenario} 연수익률`);
    assertNear(metrics.sharpe, sharpe, 0.006, `${scenario} 샤프지수`);
    assertNear(metrics.mdd, mdd, 0.0006, `${scenario} MDD`);
  }
});

test("순위 방식은 가장 약한 자산에서 가장 강한 자산으로 옮기고, 정한 차이만큼 앞설 때만 순위를 바꾼다", () => {
  const months = [[0.05, 0, 0.02], [0.03, 0.04, 0], [0, 0.1, 0.06]];
  const panel = tiny(months.map(([stock, gold, bond]) => [stock, gold, bond, 0, 0]));
  const ranks = (changes) => {
    const { strong, weak } = momentumTilt(panel, { ...MOMENTUM, kind: "rank", lookback: 1, up: 0.2, ...changes });
    return [Array.from(strong), Array.from(weak)];
  };
  assert.deepEqual(ranks({}), [[0, 1, 1], [1, 2, 0]]); // 0 주식, 1 금, 2 국채 10년
  assert.deepEqual(ranks({ buffer: 0.02 }), [[0, 0, 1], [1, 2, 0]]); // 둘째 달에 금은 주식을 1%p 만 앞섰다
  assert.deepEqual(ranks({ lookback: 2 })[0], [-1, 0, 1]);

  const last = (weights, strong, weak) => {
    let seen = null;
    const tilt = { strong: [strong, strong], weak: [weak, weak], amount: 0.2 };
    simulate(tiny([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]), weights, { rule: { kind: "none" }, cost: 0, tilt }, (_, current) => (seen = rounded(current)));
    return seen;
  };
  const weights = [0.6, 0.1, 0.2, 0.1, 0];
  assert.deepEqual(last(weights, 1, 0), [0.4, 0.3, 0.2, 0.1, 0]);
  assert.deepEqual(last(weights, 0, 1), [0.7, 0, 0.2, 0.1, 0]); // 가진 10% 만 판다
  assert.deepEqual(last(weights, -1, -1), weights);
  assert.deepEqual(last([0.6, 0, 0.4, 0, 0], 1, 0), [0.6, 0, 0.4, 0, 0]); // 조합에 없는 금은 사지 않는다
});

test("최근 몇 년의 성과는 그때 원래 비중으로 시작한 것으로 계산한다", () => {
  const never = { ...DEFAULT_COMBO, rule: { ...DEFAULT_COMBO.rule, kind: "none" } };
  const { panel } = engineInput(DATA, never, "krw");
  const grown = [0.6, 0.1, 0.2, 0.1, 0].map((weight, asset) => panel.returns.slice(-120).reduce((value, row) => value * (1 + row[asset]), weight));
  const recent = evaluateRecent(DATA, never, "krw", 10);
  assertNear(recent.growth, grown.reduce((total, value) => total + value, 0), 1e-9, "리밸런싱하지 않은 자산의 배수");
  assertNear((1 + recent.cagr) ** 10, recent.growth, 1e-9, "연수익률");
  assert.equal(recent.from, panel.months.at(-120));

  const combo = { ...DEFAULT_COMBO, momentum: { ...DEFAULT_COMBO.momentum, kind: "stock" } };
  const { metrics } = evaluate(DATA, combo, "krw");
  const whole = evaluateRecent(DATA, combo, "krw", null);
  assert.deepEqual([whole.cagr, whole.mdd, whole.rebalances], [metrics.cagr, metrics.mdd, metrics.rebalances]);
});

test("약한 자산부터 줄이면 주식을 늘리는 달에만 수익률이 낮은 자산부터 줄인다", () => {
  const row = [0.02, 0.01, -0.01, 0.001, 0];
  const rising = Array.from({ length: 14 }, () => row);
  const goldFalls = Array.from({ length: 12 }, () => [0.02, -0.05, 0.02, 0.001, 0]);
  const falling = Array.from({ length: 14 }, () => [-0.05, 0, 0.01, 0.001, 0]);
  const panel = tiny([...rising, ...goldFalls, ...falling]);
  const momentum = { ...MOMENTUM, signal: "vote", basis: "cash", up: 0.25, down: 0.2, source: "weak" };
  const tilt = momentumTilt(panel, momentum);
  assert.equal(tilt.sources[9], null); // 12개월 수익률을 알기 전에는 비례해서 줄인다
  assert.deepEqual(tilt.sources[12], [2, 3, 1]); // 1 금, 2 국채 10년, 3 단기채
  assert.equal(tilt.sources[25][0], 1);
  assert.equal(tilt.sources.at(-1), null);

  const last = (weights, stock, sources) => {
    let seen = null;
    const flat = tiny([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]);
    simulate(flat, weights, { rule: { kind: "none" }, cost: 0, tilt: { stock: [stock, stock], sources: [sources, sources] } }, (_, current) => (seen = rounded(current)));
    return seen;
  };
  assert.deepEqual(last([0.6, 0.1, 0.2, 0.1, 0], 0.25, [2, 3, 1]), [0.85, 0.1, 0, 0.05, 0]);
  assert.deepEqual(last([0.6, 0.1, 0.1, 0.1, 0.1], 0.5, [1, 2, 3]), [1, 0, 0, 0, 0]); // 현금은 마지막에 줄인다
  assert.deepEqual(last([0.6, 0.1, 0.2, 0.1, 0], -0.2, null), [0.4, 0.15, 0.3, 0.15, 0]);
});

test("전부 줄인 자산에 소수점 오차가 남아도 리밸런싱하지 않는다", () => {
  const months = Array.from({ length: 4 }, () => [0, 0.5, 0, 0, 0]); // 다 판 금만 크게 오른다
  const tilt = { stock: months.map(() => 0.1), sources: months.map(() => [1, 2, 3]) };
  assert.ok(0.6 + 0.1 - 0.6 !== 0.1); // 오차가 남는 폭
  const { rebalances } = simulate(tiny(months), [0.6, 0.1, 0.2, 0.1, 0], { rule: { kind: "band", below: 0.2, above: 0.2, check: "monthly" }, cost: 0, tilt });
  assert.equal(rebalances, 1);
});

test("점도표의 값은 설정마다 따로 계산한 성과와 같다", () => {
  for (const years of [null, 10]) {
    const { base, groups } = strategyDots(DATA, DEFAULT_COMBO, "krw", years);
    const resultOf = (momentum) => evaluateRecent(DATA, { ...DEFAULT_COMBO, momentum }, "krw", years);
    const isSame = (metrics, momentum) => {
      const { cagr, mdd, sharpe } = resultOf(momentum);
      assert.deepEqual([metrics.cagr, metrics.mdd, metrics.sharpe], [cagr, mdd, sharpe]);
    };
    isSame(base, DEFAULT_COMBO.momentum);
    assert.deepEqual(groups.map(({ name, dots }) => [name, dots.length]), [["다수결", 207], ["강한 자산으로", 45]]);
    groups.forEach(({ main, dots }, index) => {
      isSame(main, { ...DEFAULT_COMBO.momentum, kind: ["stock", "rank"][index] });
      for (const { momentum, metrics } of [dots[0], dots.at(-1)]) isSame(metrics, momentum);
    });
  }
  assert.deepEqual(strategyDots(DATA, { ...DEFAULT_COMBO, weights: [0, 50, 50, 0, 0] }, "krw", 10).groups, []);
});

test("한 해의 거래 한도를 다 쓰면 다음 해에 그때의 목표로 맞춘다", () => {
  const months = ["2020-10", "2020-11", "2020-12", "2021-01", "2021-02"];
  const panel = { months, returns: months.map(() => [0, 0]), riskFree: months.map(() => 0) };
  const traded = (maxTrades, stock) => {
    const at = [];
    simulate(panel, [0.5, 0.5], { rule: { kind: "none" }, cost: 0, maxTrades, tilt: { stock } }, (t, _, isRebalanced) => isRebalanced && at.push(months[t]));
    return at;
  };
  assert.deepEqual(traded(12, [0.1, 0, 0.2, 0.2, 0]), ["2020-10", "2020-11", "2020-12", "2021-02"]);
  assert.deepEqual(traded(1, [0.1, 0, 0.2, 0.2, 0]), ["2020-10", "2021-01"]);
  assert.deepEqual(traded(1, [0.1, 0, 0.1, 0.1, 0.1]), ["2020-10"]); // 기다리는 동안 원래 목표로 돌아오면 거래하지 않는다
});

test("기본 한도에서는 어떤 규칙과 추세 전략도 한 해에 네 번 이상 거래하지 않는다", () => {
  for (const every of [1, 3]) {
    const momentum = { ...DEFAULT_COMBO.momentum, kind: "stock", signal: "return", lookback: 1, buffer: 0, every, withGold: true };
    const perYear = new Map();
    const { panel } = engineInput(DATA, DEFAULT_COMBO, "usd");
    const count = (t, _, isRebalanced) => {
      const year = panel.months[t].slice(0, 4);
      perYear.set(year, (perYear.get(year) ?? 0) + (isRebalanced ? 1 : 0));
    };
    evaluate(DATA, { ...DEFAULT_COMBO, rule: { ...DEFAULT_COMBO.rule, below: 5, above: 5 }, momentum }, "usd", count);
    assert.equal(Math.max(...perYear.values()), 3);
  }
});

test("추세로 목표가 바뀐 달에 새 목표로 맞추고, 나머지 자산은 원래 비중대로 나눈다", () => {
  const panel = tiny([[0, 0, 0], [0, 0, 0], [0.1, 0, 0]]);
  const seen = [];
  const run = (weights, shifts, cost = 0) =>
    simulate(panel, weights, { rule: { kind: "none" }, cost, tilt: { stock: shifts } }, (_, current, isRebalanced) => seen.push([rounded(current), isRebalanced]));
  const { values, rebalances } = run([0.6, 0.3, 0.1], [0.2, 0.2, 0.2], 0.01);
  assert.equal(rebalances, 1); // 같은 목표를 유지하는 달에는 거래하지 않는다
  assert.deepEqual(seen[1], [[0.8, 0.15, 0.05], false]);
  assertNear(values[1], 1 - 0.01 * 0.4, 1e-12, "옮긴 비중만큼의 비용");
  assertNear(values[3], values[1] * 1.08, 1e-12, "바뀐 비중의 수익률은 다음 달부터");

  seen.length = 0;
  run([0.9, 0.1, 0], [0.2, -1, 0]);
  assert.deepEqual(seen.map(([weights]) => weights), [[0.9, 0.1, 0], [1, 0, 0], [0, 1, 0]]); // 0% 와 100% 를 넘지 않는다
  assert.equal(run([0, 1, 0], [0.2, -1, 0]).rebalances, 0); // 주식이 없는 조합은 그대로 둔다
});

test("주식뿐인 조합은 줄인 비중을 현금으로 채운다", () => {
  let last = null;
  const panel = tiny([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]);
  simulate(panel, [1, 0, 0, 0, 0], { rule: { kind: "none" }, cost: 0, tilt: { stock: [-0.2, -0.2] } }, (_, current) => (last = rounded(current)));
  assert.deepEqual(last, [0.8, 0, 0, 0, 0.2]);
});

test("범위는 추세로 옮긴 목표에서 얼마나 벗어났는지로 판정한다", () => {
  const panel = tiny([[0, 0], [0.1, 0]]); // 40:60 이 42.3:57.7 이 되어 원래 목표 60% 에서는 멀지만 새 목표와는 가깝다
  assert.equal(simulate(panel, [0.6, 0.4], { rule: BAND, cost: 0, tilt: { stock: [-0.2, -0.2] } }).rebalances, 1);
});

test("매매 비용은 판 비중과 산 비중을 더해 곱한다", () => {
  const { values } = simulate(tiny([[0.5, 0]]), [0.5, 0.5], { rule: BAND, cost: 0.01 });
  assertNear(values[1], 1.25 * (1 - 0.01 * 0.2), 1e-12, "비용을 뺀 값");
});

test("MDD 의 고점, 저점, 회복한 달과 추가 지표를 구한다", () => {
  const panel = tiny([[0.1], [-0.5], [0.2], [1]]);
  const run = { values: Float64Array.from([1, 1.1, 0.55, 0.66, 1.32]), rebalances: 2 };
  const metrics = measure(run, panel);
  assertNear(metrics.mdd, -0.5, 1e-12, "MDD");
  assert.deepEqual([metrics.mddPeak, metrics.mddTrough, metrics.mddRecovery], ["2020-01", "2020-02", "2020-04"]);
  assertNear(metrics.calmar, metrics.cagr / 0.5, 1e-12, "칼마 지수");
  assertNear(metrics.sortino, (0.8 / 4 / Math.sqrt(0.25 / 4)) * Math.sqrt(12), 1e-12, "소르티노 지수");
  assert.deepEqual([metrics.positiveYears, metrics.rolling3, metrics.yearsPerRebalance], [1, null, 4 / 12 / 2]);
  assert.equal(measure({ values: run.values.slice(0, 4), rebalances: 0 }, tiny([[0.1], [-0.5], [0.2]])).mddRecovery, null);
});

test("이동 구간과 하락률을 구한다", () => {
  const values = Float64Array.from({ length: 38 }, (_, index) => 1.01 ** index);
  const rolling = rollingReturns(values, 3);
  assert.equal(rolling.length, 2);
  assertNear(rolling[0], 1.01 ** 12 - 1, 1e-12, "3년 연수익률");
  assert.deepEqual(rollingReturns(values, 5), []);
  assert.deepEqual(drawdowns([1, 2, 1, 4]), [0, 0, -0.5, 0]);
});

test("상관계수는 자기 자신과 1 이고, 변하지 않는 자산은 계산하지 않는다", () => {
  const matrix = correlations({ returns: [[0.1, -0.1, 0.1, 0, 0], [0.2, -0.2, 0, 0, 0], [0, 0, 0.2, 0, 0]] });
  assertNear(matrix[0][0], 1, 1e-12, "자기 자신");
  assertNear(matrix[0][1], -1, 1e-12, "반대로 움직이는 자산");
  assert.ok(Number.isNaN(matrix[0][3]));
});

test("전체 조합은 10,626개이고, 나누어 계산해도 한 조합씩 계산한 값과 같다", () => {
  const mixes = weightGrid();
  assert.equal(mixes.length, 10626);
  assert.ok(mixes.every((mix) => Math.abs(mix.reduce((total, weight) => total + weight, 0) - 1) < 1e-9));

  const chosen = [[0.6, 0.1, 0.2, 0.1, 0], [0, 0, 0, 0, 1], [0.5, 0.15, 0.15, 0.15, 0.05]];
  const panel = returnPanel(DATA, { scenario: "usd", stock: "sp" });
  const results = Object.fromEntries(SCAN_METRICS.map((key) => [key, new Float64Array(chosen.length)]));
  for (let index = 0; index < chosen.length; index++) scanMixes(panel, chosen, { rule: BAND, cost: 0 }, results, index, index + 1);
  const metrics = measured({}, "usd");
  for (const key of SCAN_METRICS) assert.equal(results[key][0], metrics[key]);
  assert.ok(Number.isNaN(results.sharpe[1])); // 무위험 자산뿐이면 초과수익이 없다
});
