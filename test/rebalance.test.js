/** 리밸런싱 계산. 앱의 핵심 로직이다. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { dec, sum } from "../public/core/decimal.js";
import { alertLevelFor, buildRebalancePlan, holdingValue, totalValue } from "../public/core/rebalance.js";

function position(name, target, current) {
  return { name, targetRatio: target, currentValue: current };
}

test("평가액은 수량 × 단가를 원 단위로 반올림한다", () => {
  assert.equal(holdingValue("10.5", "71300").toString(), "748650");
  assert.equal(holdingValue("3", "0.5").toString(), "2");
});

test("총 평가액은 자산군 평가액의 합이다", () => {
  const positions = [position("주식", "60", "600000"), position("채권", "40", "150000")];
  assert.equal(totalValue(positions).toString(), "750000");
});

test("현재 비중과 필요한 거래 금액을 알려준다", () => {
  const [stocks, bonds] = buildRebalancePlan([
    position("주식", "60", "700000"),
    position("채권", "40", "300000"),
  ]);

  assert.equal(stocks.currentRatio.toString(), "70.00");
  assert.equal(stocks.targetValue.toString(), "600000");
  assert.equal(stocks.difference.toString(), "-100000");
  assert.equal(stocks.action, "sell");

  assert.equal(bonds.currentRatio.toString(), "30.00");
  assert.equal(bonds.difference.toString(), "100000");
  assert.equal(bonds.action, "buy");
});

test("이미 목표에 맞으면 유지로 표시한다", () => {
  for (const row of buildRebalancePlan([
    position("주식", "50", "500000"),
    position("현금", "50", "500000"),
  ])) {
    assert.equal(row.action, "hold");
    assert.equal(row.difference.toString(), "0");
  }
});

test("자산이 없으면 비중도 거래도 0이다", () => {
  for (const row of buildRebalancePlan([position("주식", "70", "0"), position("채권", "30", "0")])) {
    assert.equal(row.currentRatio.toString(), "0.00");
    assert.equal(row.targetValue.toString(), "0");
    assert.equal(row.action, "hold");
  }
});

test("매수와 매도 금액이 서로 상쇄되어 총액이 변하지 않는다", () => {
  const plan = buildRebalancePlan([
    position("주식", "33.34", "1000000"),
    position("채권", "33.33", "1"),
    position("금", "33.33", "2"),
  ]);

  assert.equal(sum(plan.map((row) => row.difference)).toString(), "0");
});

test("비중 계산이 부동소수점 오차를 타지 않는다", () => {
  // 0.1 + 0.2 를 부동소수점으로 더하면 0.30000000000000004 가 되어 비율이 어긋난다.
  const plan = buildRebalancePlan([position("A", "50", "0.1"), position("B", "50", "0.2")]);

  assert.equal(plan[0].currentRatio.toString(), "33.33");
  assert.equal(plan[1].currentRatio.toString(), "66.67");
});

const THRESHOLDS = { warning: { below: "20", above: "20" }, caution: { below: "10", above: "10" } };

test("경고·주의 임계치는 목표 비중에 대한 상대 비율이다", () => {
  // 목표 50%, 경고 20%(=10%p), 주의 10%(=5%p): 실제 55%는 주의, 60%는 경고.
  assert.equal(alertLevelFor("50", "50", THRESHOLDS), "ok");
  assert.equal(alertLevelFor("54", "50", THRESHOLDS), "ok");
  assert.equal(alertLevelFor("55", "50", THRESHOLDS), "caution");
  assert.equal(alertLevelFor("45", "50", THRESHOLDS), "caution");
  assert.equal(alertLevelFor("60", "50", THRESHOLDS), "warning");
  assert.equal(alertLevelFor("40", "50", THRESHOLDS), "warning");
});

test("아래로 벗어날 때와 위로 벗어날 때의 임계치를 따로 적용한다", () => {
  // 목표 50%: 경고는 45% 이하와 65% 이상, 주의는 47.5% 이하와 60% 이상.
  const thresholds = { warning: { below: "10", above: "30" }, caution: { below: "5", above: "20" } };
  const levels = (ratios) => ratios.map((ratio) => alertLevelFor(ratio, "50", thresholds));
  assert.deepEqual(levels(["45", "45.01", "47.5", "47.51"]), ["warning", "caution", "caution", "ok"]);
  assert.deepEqual(levels(["59.99", "60", "64.99", "65"]), ["ok", "caution", "caution", "warning"]);
});

test("목표 비중이 0%면 조금이라도 들고 있는 순간 경고다", () => {
  assert.equal(alertLevelFor("0", "0", THRESHOLDS), "ok");
  assert.equal(alertLevelFor("1", "0", THRESHOLDS), "warning");
});

test("buildRebalancePlan 은 임계치를 주지 않으면 항상 ok 다", () => {
  const [stocks] = buildRebalancePlan([position("주식", "50", "1000000")]);
  assert.equal(stocks.alertLevel, "ok");
});

test("buildRebalancePlan 은 임계치를 주면 자산군별로 경고 단계를 매긴다", () => {
  const [stocks, bonds] = buildRebalancePlan(
    [position("주식", "50", "600000"), position("채권", "50", "400000")],
    THRESHOLDS,
  );

  assert.equal(stocks.currentRatio.toString(), "60.00");
  assert.equal(stocks.alertLevel, "warning");
  assert.equal(bonds.currentRatio.toString(), "40.00");
  assert.equal(bonds.alertLevel, "warning");
});

test("자산이 없는 포트폴리오는 임계치를 줘도 경고하지 않는다", () => {
  for (const row of buildRebalancePlan(
    [position("주식", "70", "0"), position("채권", "30", "0")],
    THRESHOLDS,
  )) {
    assert.equal(row.alertLevel, "ok");
  }
});

test("목표가 1% 이하인 자산군은 1%p 이상 벗어났을 때만 경고한다", () => {
  const range = { warning: { below: "20", above: "20" }, caution: { below: "10", above: "10" } };
  const levels = (target, ratios) => ratios.map((ratio) => alertLevelFor(dec(ratio), dec(target), range));
  assert.deepEqual(levels("1", ["0", "0.01", "1.99", "2"]), ["warning", "ok", "ok", "warning"]);
  assert.deepEqual(levels("0", ["0.99", "1"]), ["ok", "warning"]);
  assert.deepEqual(levels("2", ["1.6", "2.1", "2.2", "2.4"]), ["warning", "ok", "caution", "warning"]);
});
