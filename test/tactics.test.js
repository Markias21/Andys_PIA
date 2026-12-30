/** 전술 메뉴의 입력 검증, 이름, 조합 탐색. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_COMBO, bandGrid, comboName, exposureName, findMixes, findMomentums, isSameCombo, methodsToCompare, mixesToCompare, momentumGrid, momentumName, momentumsToCompare, parseCombo, summarizeMomentums, rulesToCompare, settleSpare, spareOf, strategyToCompare } from "../public/core/tactics.js";
import { logTicks, niceTicks } from "../public/plots.js";

const withChanges = (changes) => parseCombo({ ...DEFAULT_COMBO, ...changes });

test("입력칸의 문자열과 저장한 숫자를 모두 읽는다", () => {
  assert.ok(isSameCombo(parseCombo(DEFAULT_COMBO).combo, DEFAULT_COMBO));
  const { combo } = withChanges({ weights: ["33.3", " 33.3", "33.4", "0", "0"], cost: "0.1" });
  assert.deepEqual([combo.weights, combo.cost], [[33.3, 33.3, 33.4, 0, 0], 0.1]); // 소수를 더해도 정확히 100 이다
});

test("잘못된 조합은 이유를 알려준다", () => {
  assert.match(withChanges({ weights: ["60", "10", "20", "5", "0"] }).problem, /95%/);
  assert.match(withChanges({ weights: ["110", "-10", "0", "0", "0"] }).problem, /0에서 100/);
  assert.match(withChanges({ weights: ["", "10", "20", "10", "0"] }).problem, /0에서 100/);
  assert.match(withChanges({ stock: "dow" }).problem, /지수/);
  assert.match(withChanges({ exposure: { ...DEFAULT_COMBO.exposure, stock: { usd: "50", hedged: "40" } } }).problem, /^주식의 환 노출/);
  assert.match(withChanges({ exposure: { ...DEFAULT_COMBO.exposure, gold: { krw: 100 } } }).problem, /금/); // 고를 수 없는 방식
  assert.match(withChanges({ rule: { ...DEFAULT_COMBO.rule, below: "0" } }).problem, /아래로/);
  assert.match(withChanges({ rule: { ...DEFAULT_COMBO.rule, below: "101" } }).problem, /아래로/);
  assert.match(withChanges({ rule: { ...DEFAULT_COMBO.rule, above: "" } }).problem, /위로/);
  assert.match(withChanges({ cost: "x" }).problem, /비용/);
  for (const broken of [null, {}, { weights: "60" }, 3]) assert.ok(parseCombo(broken).problem);
});

test("조합의 이름에는 기본값과 다른 설정만 붙는다", () => {
  assert.equal(comboName(DEFAULT_COMBO), "60/10/20/10/0");
  const changed = { ...DEFAULT_COMBO, stock: "ndx", rule: { kind: "band", below: 15, above: 15, check: "december" }, cost: 0 };
  assert.equal(comboName(changed), "60/10/20/10/0 · 나스닥100 · ±15% 12월 확인 · 비용 0%");
  assert.equal(comboName({ ...DEFAULT_COMBO, rule: { ...DEFAULT_COMBO.rule, below: 10, above: 30 } }), "60/10/20/10/0 · -10%/+30% 매월 확인");
  assert.equal(exposureName({ hedged: 50, usd: 50 }), "환노출 50% + 환헤지 50%");
});

test("쓰이지 않는 범위가 달라도 같은 규칙이면 같은 조합이다", () => {
  const never = (below) => ({ ...DEFAULT_COMBO, rule: { kind: "none", below, above: 20, check: "monthly" } });
  assert.ok(isSameCombo(never(10), never(20)));
  assert.ok(!isSameCombo(never(10), DEFAULT_COMBO));
});

test("규칙 비교에는 직접 정한 범위도 순서에 맞게 들어간다", () => {
  const ranges = (rule) => rulesToCompare(rule).slice(0, 3).map(({ below, above }) => [below, above]);
  assert.equal(rulesToCompare({ below: 20, above: 20 }).length, 12);
  assert.deepEqual(ranges({ below: 12, above: 12 }), [[10, 10], [12, 12], [15, 15]]);
  assert.deepEqual(ranges({ below: 10, above: 30 }), [[10, 10], [10, 30], [15, 15]]);
  assert.deepEqual(bandGrid({ below: 12, above: 30 }), { belows: [10, 12, 15, 20, 25, 30], aboves: [10, 15, 20, 25, 30] });
});

test("아래와 위를 나누기 전에 저장한 조합은 양쪽에 같은 범위를 쓴다", () => {
  const { combo } = withChanges({ rule: { kind: "band", band: 15, check: "monthly" } });
  assert.deepEqual(combo.rule, { kind: "band", below: 15, above: 15, check: "monthly" });
});

const FOLLOWING = { ...DEFAULT_COMBO.momentum, kind: "stock", signal: "return" };
const withMomentum = (changes) => withChanges({ momentum: { ...FOLLOWING, ...changes } });

test("추세 전략은 쓰는 값만 확인하고, 예전에 저장한 조합에서는 쓰지 않는다", () => {
  const { momentum: _, maxTrades: __, ...old } = DEFAULT_COMBO;
  assert.ok(isSameCombo(parseCombo(old).combo, DEFAULT_COMBO));
  assert.ok(isSameCombo(withMomentum({ kind: "off", up: "x" }).combo, DEFAULT_COMBO));
  assert.ok(isSameCombo(withMomentum({ high: "x", slope: "" }).combo, withMomentum({}).combo)); // 현금 기준과 정한 폭에서는 쓰지 않는 값이다
  const { combo } = withMomentum({ lookback: "12", every: "3", basis: "custom", high: "5", low: "-5", up: "0" });
  assert.deepEqual([combo.momentum.lookback, combo.momentum.every, combo.momentum.low, combo.momentum.up], [12, 3, -5, 0]);

  assert.ok(isSameCombo(withMomentum({ signal: "vote", lookback: "3", basis: "custom", move: "proportional", high: "x" }).combo, withMomentum({ signal: "vote" }).combo));
  assert.match(withMomentum({ signal: "average", lookback: "1" }).problem, /2개월/);
  assert.match(withChanges({ maxTrades: "5" }).problem, /횟수/);
  assert.match(withMomentum({ lookback: "13" }).problem, /골라/);
  assert.match(withMomentum({ basis: "custom", high: "0", low: "5" }).problem, /클 수 없습니다/);
  assert.match(withMomentum({ basis: "custom", high: "" }).problem, /기준 수익률/);
  assert.match(withMomentum({ down: "101" }).problem, /폭/);
  assert.match(withMomentum({ move: "proportional", slope: "0" }).problem, /1%p/);
  assert.match(withMomentum({ buffer: "x" }).problem, /바뀌었다고/);
  assert.match(withMomentum({ move: "proportional", step: "-1" }).problem, /최소 폭/);
  assert.equal(withMomentum({ move: "proportional", buffer: "x" }).problem, null);
});

test("추세 전략의 이름은 결과를 바꾸는 설정을 모두 구분한다", () => {
  assert.equal(comboName(withMomentum({}).combo), "60/10/20/10/0 · 추세 6개월");
  const changes = { every: "3", basis: "custom", move: "proportional", slope: "0.5", up: "30" };
  assert.equal(comboName(withMomentum(changes).combo), "60/10/20/10/0 · 추세 6개월 3개월마다 기준 10%/0% 비례 0.5배 +30/-20%p");
  assert.equal(comboName(withMomentum({ signal: "vote", withGold: true }).combo), "60/10/20/10/0 · 추세 다수결 금 포함");
  assert.equal(comboName(withChanges({ maxTrades: "12" }).combo), "60/10/20/10/0 · 한 해 거래 제한 없음");
  assert.ok(!isSameCombo(withMomentum({}).combo, DEFAULT_COMBO));
  assert.deepEqual(momentumsToCompare(FOLLOWING).map(({ kind, signal, lookback }) => [kind, signal, lookback]).slice(0, 3), [["off", "vote", 6], ["stock", "vote", 6], ["stock", "return", 1]]);
  assert.equal(momentumsToCompare({ ...FOLLOWING, signal: "average" }).length, 13); // 1개월 평균은 뜻이 없다
});

test("추세 전략의 모든 설정은 입력 검증을 통과하고 이름이 서로 다르다", () => {
  const grid = momentumGrid(60);
  assert.equal(grid.length, 1 + 12 * 3 * 9 * (15 * 7 + 8 * 4) + (12 + 2 * 23) * 3 * 3 * 23 + 13 * 3 * 3 * 5 + 3 * 3 * 18); // 기간, 주기, 방식, 폭과 기준. 뒤는 금과 다른 방법, 순위 방식, 약한 자산부터 줄이기다
  assert.equal(new Set(grid.map(momentumName)).size, grid.length);
  for (const momentum of grid) assert.deepEqual(withChanges({ momentum }).combo?.momentum, momentum);
  assert.equal(momentumGrid(0).length, 1);
  const high = momentumGrid(85).slice(1).filter(({ kind }) => kind === "stock"); // 100% 까지 15%p 만 늘릴 수 있다
  assert.deepEqual([...new Set(high.map(({ up }) => up))].sort((a, b) => a - b), [0, 10, 15]);
});

test("추세 전략은 거래 횟수와 앞뒤 기간의 조건으로 거르고, 쓰지 않는 것은 순위에 넣지 않는다", () => {
  const settings = [6, 1, 6, 12, 6].map((lookback) => ({ signal: "return", lookback }));
  const result = {
    sharpe: [0.7, 0.9, 0.8, 0.75, 0.95],
    mdd: [-0.2, -0.2, -0.25, -0.1, -0.2],
    trades: [1, 3, 2, 1.5, 1],
    firstSharpe: [0.5, 0.6, 0.6, 0.6, 1.2],
    secondSharpe: [0.8, 0.9, 0.9, 0.9, 0.7],
    recentSharpe: [1, 0.9, 1.1, 1, 1.2],
  };
  const conditions = { signal: "any", lookbacks: [1, 12], maxLoss: 25, maxTrades: 3, isSteady: false, isRecent: false, sort: "sharpe" };
  const found = (changes, results = [result]) => findMomentums(settings, { ...conditions, ...changes }, result, results);
  assert.deepEqual(found({}), [4, 1, 2, 3]);
  assert.deepEqual(found({ isSteady: true }), [1, 2, 3]); // 4 번은 앞 절반에서만 좋았다
  assert.deepEqual(found({ isRecent: true }), [4, 2]);
  assert.deepEqual(found({ maxTrades: 2, sort: "trades" }), [4, 3, 2]);
  assert.deepEqual(found({ lookbacks: [6, 6], maxLoss: 20 }), [4]);
  settings[3].signal = "vote"; // 다수결은 기간으로 거르지 않는다
  assert.deepEqual([found({ lookbacks: [1, 1] }), found({ signal: "vote" })], [[1, 3], [3]]);
  settings[4].kind = "rank";
  assert.deepEqual([found({ signal: "return" }), found({ signal: "rank" })], [[1, 2], [4]]);
  delete settings[4].kind;
  assert.deepEqual(found({}, [result, { ...result, trades: [1, 9, 2, 1.5, 9] }]), [2, 3]);
});

test("조건에 맞는 조합을 좋은 순서로 찾고, 여러 기준을 모두 만족하는 것만 남길 수 있다", () => {
  const mixes = [[0.55, 0.15, 0.3, 0, 0], [0.6, 0.1, 0.3, 0, 0], [0.7, 0.1, 0.2, 0, 0], [0.9, 0.1, 0, 0, 0]];
  const won = { sharpe: [0.7, 0.8, NaN, 0.9], cagr: [0.08, 0.07, 0.09, 0.1], mdd: [-0.2, -0.25, -0.1, -0.2] };
  const dollar = { ...won, mdd: [-0.2, -0.3, -0.2, -0.2] };
  const all = [0, 100];
  const conditions = { ranges: [[55, 70], all, all, all, all], maxLoss: 25, sort: "sharpe" };
  assert.deepEqual(findMixes(mixes, conditions, won, [won]), [1, 0, 2]); // 55% 와 -25% 는 경계여도 들어가고, 계산할 수 없는 값은 마지막이다
  assert.deepEqual(findMixes(mixes, { ...conditions, sort: "mdd" }, won, [won, dollar]), [2, 0]);
});

test("축의 눈금은 값을 모두 감싸고 읽기 쉬운 단위로 떨어진다", () => {
  const ticks = niceTicks(-0.291, 0);
  assert.deepEqual(ticks.map((tick) => tick.toFixed(1)), ["-0.3", "-0.2", "-0.1", "0.0"]);
  assert.deepEqual(logTicks(0.9, 9), [1, 2, 5]);
  assert.deepEqual(logTicks(0.9, 800), [1, 10, 100]);
  assert.ok(niceTicks(0.05, 0.05).length >= 2);
});

test("설정을 묶어 중앙값과 쓰지 않을 때보다 나은 비율을 구한다", () => {
  const settings = ["off", "a", "a", "a", "b", null].map((name) => ({ name }));
  const same = [0, 3, 1, 2, 5, 9];
  const result = { cagr: same, mdd: same, trades: same, sharpe: [0.5, 0.6, 0.4, 0.7, 0.5, 9], firstSharpe: [0.5, 0.6, 0.6, 0.6, 0.6, 9], secondSharpe: [0.5, 0.4, 0.6, 0.6, 0.6, 9], recentSharpe: [0.5, 0.4, 0.4, 0.6, 0.6, 9] };
  const summary = summarizeMomentums(settings, result, { nameOf: ({ name }) => name });
  assert.deepEqual(summary, [
    { name: "a", count: 3, cagr: 2, sharpe: 0.6, mdd: 2, trades: 2, better: 2 / 3, steady: 2 / 3, recent: 1 / 3 },
    { name: "b", count: 1, cagr: 5, sharpe: 0.5, mdd: 5, trades: 5, better: 0, steady: 1, recent: 1 },
  ]);
});

test("강한 자산으로 옮기는 전략은 쓰는 값만 확인한다", () => {
  const rank = (changes) => withMomentum({ kind: "rank", signal: "vote", ...changes });
  assert.equal(comboName(rank({}).combo), "60/10/20/10/0 · 강한 자산 여러 기간");
  assert.equal(comboName(rank({ signal: "return", lookback: "9", every: "3", up: "10", buffer: "2" }).combo), "60/10/20/10/0 · 강한 자산 9개월 3개월마다 완충 2%p 10%p");
  assert.ok(isSameCombo(rank({ down: "x", step: "x", withGold: true, lookback: "3" }).combo, rank({}).combo));
  assert.match(rank({ signal: "average" }).problem, /순위/);
  assert.match(rank({ up: "x" }).problem, /강한 자산/);
});

test("방법별 비교에는 지금 조합이 한 번만 들어간다", () => {
  assert.equal(methodsToCompare(DEFAULT_COMBO).length, 9);
  const methods = methodsToCompare(withMomentum({ lookback: "7" }).combo);
  assert.deepEqual([methods.length, methods[0].name], [10, "지금 조합"]);
  for (const { combo } of methods) assert.equal(parseCombo(combo).problem, null);
});

test("약한 자산부터 줄이기는 다수결로 주식을 늘릴 때만 남는다", () => {
  const weak = (changes) => withMomentum({ kind: "stock", signal: "vote", source: "weak", ...changes }).combo;
  assert.equal(comboName(weak({})), "60/10/20/10/0 · 추세 다수결 약한 자산부터");
  for (const changes of [{ up: "0" }, { signal: "return" }, { source: "x" }, { source: undefined }]) {
    assert.equal(weak(changes).momentum.source, "even");
  }
  const compared = momentumsToCompare(weak({}).momentum);
  assert.deepEqual([compared[1].source, compared[2].source], ["weak", "even"]);
});

test("비중별 비교의 비중은 모두 올바르고, 지금 비중과 지금 전략을 따른다", () => {
  const mixes = mixesToCompare(DEFAULT_COMBO);
  for (const weights of mixes) assert.equal(withChanges({ weights }).problem, null);
  assert.equal(new Set(mixes.map(String)).size, mixes.length);
  const own = withChanges({ weights: [55, 15, 15, 15, 0] }).combo;
  assert.deepEqual(mixesToCompare(own), [own.weights, ...mixes]);

  assert.equal(momentumName(strategyToCompare(DEFAULT_COMBO)), "강한 자산 여러 기간");
  const { momentum } = withMomentum({ up: "0", down: "30" }).combo;
  assert.equal(strategyToCompare({ momentum }), momentum);
});

test("강한 자산으로 옮길 때만 비중을 옮기는 폭만큼 덜 채울 수 있다", () => {
  const parse = (weights, momentum) => withChanges({ weights, momentum: { ...DEFAULT_COMBO.momentum, ...momentum } });
  const rank = { kind: "rank", up: "20" };
  const { combo } = parse(["50", "15", "15", "10", "0"], rank);
  assert.equal(spareOf(combo), "10");
  assert.equal(comboName(combo), "50/15/15/10/0 · 남은 10%는 1위에 · 강한 자산 여러 기간");
  assert.equal(parse(["40", "15", "15", "10", "0"], rank).problem, null);
  assert.match(parse(["39.9", "15", "15", "10", "0"], rank).problem, /79.9%.*80%에서 100%/);
  assert.match(parse(["60", "15", "15", "10", "1"], rank).problem, /101%/);
  assert.match(parse(["50", "15", "15", "10", "0"], { ...rank, up: "5" }).problem, /95%에서/);
  assert.match(parse(["50", "15", "15", "10", "0"], { kind: "stock" }).problem, /100%가 되어야/);

  assert.equal(settleSpare(combo), combo);
  assert.deepEqual(settleSpare({ ...combo, momentum: DEFAULT_COMBO.momentum }).weights, [50, 15, 15, 10, 10]);
});
