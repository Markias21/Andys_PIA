/** 세금이 가장 적은 계좌에 자산군을 나누어 담는 규칙. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { dec, sum } from "../public/core/decimal.js";
import { buildOrderPlan } from "../public/core/orderPlan.js";
import { guessExpectedReturn, shelterOrder } from "../public/core/placement.js";

const GENERAL = 1;
const ISA = 2;
const GOLD = 3;
const KINDS = new Map([[GENERAL, "general"], [ISA, "isa"], [GOLD, "gold"]]);
let nextId = 0;

/** 1주가 1만 원인 국내 상장 ETF. cost 는 매입단가다. */
const etf = (accountId, symbol, quantity, { cost = "10000", isGainTaxed = true } = {}) => ({
  id: ++nextId,
  accountId,
  name: symbol,
  symbol,
  currency: "KRW",
  quantity: dec(quantity),
  price: dec("10000"),
  rate: dec("1"),
  value: dec(String(Number(quantity) * 10000)),
  isBuyTarget: true,
  averageCost: cost && dec(cost),
  isGainTaxed,
});

/** [이름, 기대 수익, 목표 수량, 보유 종목] 으로 주문안을 만든다. */
function planOf(rows, kinds = KINDS) {
  const classes = rows.map(([name, expectedReturn, target, holdings]) => {
    const held = sum(holdings.map(({ quantity }) => quantity));
    return { name, expectedReturn, holdings, difference: dec(String((target - Number(held)) * 10000)) };
  });
  return buildOrderPlan(classes, [], kinds, dec("0"));
}
const brief = (plan) => plan.orders.map((o) => `${o.accountId} ${o.action} ${o.name} ${o.quantity}`);

test("기대 수익을 정하지 않으면 자산군의 이름으로 짐작한다", () => {
  const guesses = { 주식: "high", "S&P500": "high", 배당주: "high", 장기채: "normal", "10년물": "normal", 금: "normal", 단기채: "low", "2년물": "low", 국고채3년: "low", 채권: "low" };
  for (const [name, expected] of Object.entries(guesses)) assert.equal(guessExpectedReturn(name), expected, name);
});

test("기대 수익이 높고 세금이 붙는 자산군이 먼저고, 원래 세금이 없는 금현물과 국내 주식형은 뒤로 간다", () => {
  const classes = [
    { name: "금", expectedReturn: "high", holdings: [etf(GOLD, "금", "1")] },
    { name: "국내", expectedReturn: "high", holdings: [etf(GENERAL, "코스피", "1", { isGainTaxed: false })] },
    { name: "단기채", expectedReturn: "low", holdings: [etf(GENERAL, "단기채", "1")] },
    { name: "해외", expectedReturn: "high", holdings: [etf(GENERAL, "S&P", "1")] },
  ];
  assert.deepEqual(shelterOrder(classes, KINDS).map(({ assetClass }) => assetClass.name), ["해외", "단기채", "금", "국내"]);
});

test("ISA 에는 기대 수익이 높은 자산을 남기고, 낮은 자산은 일반 계좌에서 산다", () => {
  // 주식 60, 장기채 20, 단기채 20 이 목표다. 계좌를 가리지 않으면 ISA 의 장기채를 팔아 단기채를 산다.
  const plan = planOf([
    ["주식", "high", 60, [etf(ISA, "주식", "60")]],
    ["장기채", "normal", 20, [etf(ISA, "장기채", "5"), etf(GENERAL, "장기채", "25")]],
    ["단기채", "low", 20, [etf(GENERAL, "단기채", "10")]],
  ]);
  assert.equal(plan.placement, "placed");
  assert.deepEqual(brief(plan), ["1 sell 장기채 10", "1 buy 단기채 10"]);
});

test("비중이 맞아도 일반 계좌의 주식과 ISA 의 채권을 서로 바꾼다", () => {
  const plan = planOf([
    ["주식", "high", 50, [etf(GENERAL, "주식", "50")]],
    ["채권", "low", 50, [etf(ISA, "채권", "30"), etf(GENERAL, "채권", "20")]],
  ]);
  assert.deepEqual(brief(plan), ["2 sell 채권 30", "1 sell 주식 30", "2 buy 주식 30", "1 buy 채권 30"]);
  assert.deepEqual([...plan.transfers, ...plan.shortages], []);
});

test("기대 수익이 같으면 바꾸지 않는다", () => {
  const plan = planOf([
    ["미국", "high", 50, [etf(GENERAL, "미국", "50")]],
    ["유럽", "high", 50, [etf(ISA, "유럽", "50")]],
  ]);
  assert.deepEqual(brief(plan), []);
});

test("옮기느라 세금이 많이 늘거나 세금을 모르면 옮기지 않는다", () => {
  const rows = (cost) => [
    ["주식", "high", 50, [etf(GENERAL, "주식", "50", { cost })]],
    ["채권", "low", 50, [etf(ISA, "채권", "30"), etf(GENERAL, "채권", "20")]],
  ];
  const outcome = (cost) => { const plan = planOf(rows(cost)); return [plan.placement, plan.orders.length]; };
  assert.deepEqual(outcome("5000"), ["costly", 0]); // 판 금액의 7.7%
  assert.deepEqual(outcome("9700"), ["placed", 4]); // 0.46%
  assert.deepEqual(outcome("9600"), ["costly", 0]); // 0.62%
  assert.deepEqual(outcome(null), ["unknown", 0]);
});

test("금은 금현물 계좌에서 사고, 일반 계좌의 금 ETF 를 더 사지 않는다", () => {
  const plan = planOf([
    ["주식", "high", 50, [etf(GENERAL, "주식", "80")]],
    ["금", "normal", 50, [etf(GENERAL, "금 ETF", "10"), etf(GOLD, "금", "10")]],
  ], new Map([[GENERAL, "general"], [GOLD, "gold"]]));
  assert.deepEqual(brief(plan), ["1 sell 주식 30", "3 buy 금 30"]);
  assert.equal(plan.transfers[0].amount.toString(), "300000");
  assert.equal(plan.placement, null);
});

test("ISA 의 돈을 모두 담을 만큼 살 수 있는 자산이 없으면 계좌를 가리지 않는 주문안을 쓴다", () => {
  const plan = planOf([
    ["주식", "high", 20, [etf(ISA, "주식", "60")]],
    ["금", "normal", 80, [etf(GOLD, "금", "40")]],
  ]);
  assert.equal(plan.placement, null);
  assert.equal(plan.shortages.length, 1);
});
