/** 전술 메뉴의 입력 검증, 이름, 조합 탐색. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_COMBO, bandGrid, comboName, exposureName, findMixes, isSameCombo, momentumsToCompare, parseCombo, rulesToCompare } from "../public/core/tactics.js";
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
  assert.match(withChanges({ exposure: { ...DEFAULT_COMBO.exposure, stock: { usd: "50", hedged: "40" } } }).problem, /미국 주식/);
  assert.match(withChanges({ exposure: { ...DEFAULT_COMBO.exposure, gold: { krw: 100 } } }).problem, /금/); // 고를 수 없는 방식
  assert.match(withChanges({ rule: { ...DEFAULT_COMBO.rule, below: "0" } }).problem, /아래로/);
  assert.match(withChanges({ rule: { ...DEFAULT_COMBO.rule, below: "101" } }).problem, /아래로/);
  assert.match(withChanges({ rule: { ...DEFAULT_COMBO.rule, above: "" } }).problem, /위로/);
  assert.match(withChanges({ cost: "x" }).problem, /비용/);
  for (const broken of [null, {}, { weights: "60" }, 3]) assert.ok(parseCombo(broken).problem);
});

test("조합의 이름에는 기본값과 다른 설정만 붙는다", () => {
  assert.equal(comboName(DEFAULT_COMBO), "60/10/20/10/0");
  const changed = { ...DEFAULT_COMBO, stock: "ndx", rule: { kind: "band", below: 15, above: 15, check: "december" }, cost: 0.1 };
  assert.equal(comboName(changed), "60/10/20/10/0 · 나스닥100 · ±15% 12월 확인 · 비용 0.1%");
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

const FOLLOWING = { ...DEFAULT_COMBO.momentum, kind: "stock" };
const withMomentum = (changes) => withChanges({ momentum: { ...FOLLOWING, ...changes } });

test("추세 전략은 쓰는 값만 확인하고, 예전에 저장한 조합에서는 쓰지 않는다", () => {
  const { momentum: _, ...old } = DEFAULT_COMBO;
  assert.ok(isSameCombo(parseCombo(old).combo, DEFAULT_COMBO));
  assert.ok(isSameCombo(withMomentum({ kind: "off", up: "x" }).combo, DEFAULT_COMBO));
  assert.ok(isSameCombo(withMomentum({ high: "x", slope: "" }).combo, withMomentum({}).combo)); // 현금 기준과 정한 폭에서는 쓰지 않는 값이다
  const { combo } = withMomentum({ lookback: "12", every: "3", basis: "custom", high: "5", low: "-5", up: "0" });
  assert.deepEqual([combo.momentum.lookback, combo.momentum.every, combo.momentum.low, combo.momentum.up], [12, 3, -5, 0]);

  assert.match(withMomentum({ lookback: "7" }).problem, /골라/);
  assert.match(withMomentum({ basis: "custom", high: "0", low: "5" }).problem, /클 수 없습니다/);
  assert.match(withMomentum({ basis: "custom", high: "" }).problem, /기준 수익률/);
  assert.match(withMomentum({ down: "101" }).problem, /폭/);
  assert.match(withMomentum({ move: "proportional", slope: "0" }).problem, /1%p/);
});

test("추세 전략의 이름은 결과를 바꾸는 설정을 모두 구분한다", () => {
  assert.equal(comboName(withMomentum({}).combo), "60/10/20/10/0 · 추세 6개월");
  const changes = { every: "3", basis: "custom", move: "proportional", slope: "0.5", up: "30" };
  assert.equal(comboName(withMomentum(changes).combo), "60/10/20/10/0 · 추세 6개월 3개월마다 기준 10%/0% 비례 0.5배 +30/-20%p");
  assert.ok(!isSameCombo(withMomentum({}).combo, DEFAULT_COMBO));
  assert.deepEqual(momentumsToCompare(FOLLOWING).map(({ kind, lookback }) => [kind, lookback]).slice(0, 3), [["off", 6], ["stock", 1], ["stock", 3]]);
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
