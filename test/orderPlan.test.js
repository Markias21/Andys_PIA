/** 계좌별 주문안. 실제 매매로 이어지는 계산이므로 경계 상황을 빠짐없이 고정한다. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { dec, multiply } from "../public/core/decimal.js";
import { buildOrderPlan } from "../public/core/orderPlan.js";
import { buildRebalancePlan, holdingValue, totalValue } from "../public/core/rebalance.js";

const GENERAL = 1;
const ISA = 2;
const GOLD = 3;
const KINDS = new Map([
  [GENERAL, "general"],
  [ISA, "isa"],
  [GOLD, "gold"],
]);

let nextId = 0;

function stock(accountId, name, quantity, price, options = {}) {
  const { currency = "KRW", rate = "1", isBuyTarget = true } = options;
  return {
    id: ++nextId,
    accountId,
    name,
    kind: "security",
    currency,
    quantity: dec(quantity),
    price: dec(price),
    rate: dec(rate),
    value: holdingValue(quantity, price, rate),
    isBuyTarget,
  };
}

function cash(accountId, amount, options = {}) {
  return { ...stock(accountId, "현금", amount, "1", options), kind: "cash" };
}

/** [이름, 목표 비중, 보유 자산] 목록으로 주문안을 만든다. */
function planOf(rows) {
  const positions = rows.map(([name, targetRatio, holdings]) => ({
    name,
    targetRatio,
    holdings,
    currentValue: totalValue(holdings.map((item) => ({ currentValue: item.value }))),
  }));
  const rebalance = buildRebalancePlan(positions);
  return buildOrderPlan(
    positions.map((row, index) => ({ ...row, difference: rebalance[index].difference })),
    KINDS,
  );
}

const brief = (plan) =>
  plan.orders.map((o) => `${o.accountId} ${o.action} ${o.name} ${o.quantity}`);

/** 어떤 계좌도 가진 현금과 매도 대금보다 많이 사지 않는지 확인한다. */
function assertNoOverspending(plan, holdings) {
  const left = new Map();
  const change = (item, amount) => {
    const key = `${item.accountId}:${item.currency}`;
    left.set(key, (left.get(key) ?? 0) + Number(amount));
  };
  holdings.filter((item) => item.kind === "cash").forEach((item) => change(item, item.quantity));
  for (const order of plan.orders) {
    change(order, multiply(order.amount, order.action === "sell" ? 1 : -1));
  }
  for (const [key, amount] of left) assert.ok(amount >= 0, `${key} 계좌의 현금이 모자랍니다: ${amount}`);
}

test("한 계좌 안에서 초과한 자산을 팔아 부족한 자산을 산다", () => {
  const plan = planOf([
    ["주식", "50", [stock(GENERAL, "ETF", "70", "10000")]],
    ["채권", "50", [stock(GENERAL, "채권", "30", "10000")]],
  ]);

  assert.deepEqual(brief(plan), ["1 sell ETF 20", "1 buy 채권 20"]);
  assert.deepEqual(plan.transfers, []);
  assert.deepEqual(plan.shortages, []);
});

test("목표에 맞으면 주문이 없다", () => {
  const plan = planOf([
    ["주식", "50", [stock(GENERAL, "ETF", "50", "10000")]],
    ["채권", "50", [stock(GENERAL, "채권", "50", "10000")]],
  ]);
  assert.deepEqual(plan, { orders: [], transfers: [], shortages: [], missingTargets: [] });
});

test("다른 계좌에서 판 돈으로는 사지 않고 옮길 금액을 알려준다", () => {
  const plan = planOf([
    ["주식", "50", [stock(GENERAL, "ETF", "70", "10000")]],
    ["금", "50", [stock(GOLD, "금", "3", "100000")]],
  ]);

  assert.deepEqual(brief(plan), ["1 sell ETF 20"]);
  assert.equal(plan.transfers.length, 1);
  assert.equal(plan.transfers[0].fromAccountId, GENERAL);
  assert.equal(plan.transfers[0].toAccountId, GOLD);
  assert.equal(plan.transfers[0].amount.toString(), "200000");
  assert.deepEqual(plan.shortages, []);
});

test("ISA 에서 돈을 빼라고 하지 않고 부족한 금액만 알려준다", () => {
  const plan = planOf([
    ["주식", "50", [stock(ISA, "ETF", "70", "10000")]],
    ["금", "50", [stock(GOLD, "금", "3", "100000")]],
  ]);

  assert.deepEqual(plan.transfers, []);
  assert.equal(plan.shortages.length, 1);
  assert.equal(plan.shortages[0].accountId, GOLD);
  assert.equal(plan.shortages[0].amount.toString(), "200000");
});

test("옮긴 뒤 남는 부족액이 1주 가격보다 작으면 알리지 않는다", () => {
  const plan = planOf([
    ["주식", "50", [stock(GENERAL, "ETF", "13", "100000")]],
    ["금", "50", [stock(GOLD, "금", "0", "150000")]],
  ]);

  // 부족액 650,000원 중 600,000원을 옮길 수 있고, 남은 50,000원으로는 금 1g 을 못 산다.
  assert.equal(plan.transfers[0].amount.toString(), "600000");
  assert.deepEqual(plan.shortages, []);
});

test("매도 대금을 바로 쓸 수 있는 계좌의 종목부터 판다", () => {
  const plan = planOf([
    ["주식", "50", [stock(GENERAL, "일반 ETF", "50", "10000"), stock(ISA, "ISA ETF", "20", "10000")]],
    ["채권", "50", [stock(ISA, "채권", "30", "10000")]],
  ]);

  assert.deepEqual(brief(plan), ["2 sell ISA ETF 20", "2 buy 채권 20"]);
});

test("현금 비중이 목표보다 크면 종목을 팔지 않고 현금으로 산다", () => {
  const plan = planOf([
    ["주식", "90", [stock(GENERAL, "ETF", "70", "10000")]],
    ["현금", "10", [cash(GENERAL, "300000")]],
  ]);

  assert.deepEqual(brief(plan), ["1 buy ETF 20"]);
});

test("현금 비중이 목표보다 작으면 팔기만 하고 대금을 현금으로 남긴다", () => {
  const plan = planOf([
    ["주식", "80", [stock(GENERAL, "ETF", "90", "10000")]],
    ["현금", "20", [cash(GENERAL, "100000")]],
  ]);

  assert.deepEqual(brief(plan), ["1 sell ETF 10"]);
  assert.deepEqual(plan.shortages, []);
});

test("1주 단위로만 사고판다", () => {
  const holdings = [stock(GENERAL, "비싼 ETF", "7", "99000"), stock(GENERAL, "채권", "10", "30000")];
  const plan = planOf([
    ["주식", "50", [holdings[0]]],
    ["채권", "50", [holdings[1]]],
  ]);

  for (const order of plan.orders) assert.equal(order.quantity.scale, 0);
  assertNoOverspending(plan, holdings);
});

test("초과분을 팔 수 없으면 현금 목표를 깨면서까지 사지 않는다", () => {
  // 주식 초과분 100,000원은 1주(400,000원)보다 작아 팔 수 없다.
  const plan = planOf([
    ["주식", "35", [stock(GENERAL, "비싼 ETF", "1", "400000")]],
    ["채권", "35", [stock(GENERAL, "채권", "3", "100000")]],
    ["현금", "30", [cash(GENERAL, "300000")]],
  ]);

  assert.deepEqual(plan.orders, []);
});

test("외화 자산은 그 통화의 현금으로만 산다", () => {
  const usd = { currency: "USD", rate: "1400" };
  const plan = planOf([
    ["미국", "50", [stock(GENERAL, "VOO", "1", "500", usd)]],
    ["현금", "50", [cash(GENERAL, "2100000")]],
  ]);

  // 원화는 충분하지만 달러가 없다. 자동 환전은 하지 않는다.
  assert.deepEqual(plan.orders, []);
  assert.equal(plan.shortages[0].currency, "USD");
  assert.equal(plan.shortages[0].amount.toString(), "500.00");
});

test("매수 대상이 아닌 종목은 더 사지 않는다", () => {
  const plan = planOf([
    ["주식", "80", [stock(GENERAL, "개별주", "10", "10000", { isBuyTarget: false }), stock(GENERAL, "ETF", "0", "10000")]],
    ["현금", "20", [cash(GENERAL, "900000")]],
  ]);

  assert.deepEqual(brief(plan), ["1 buy ETF 70"]);
});

test("살 종목을 정하지 않은 자산군을 알려준다", () => {
  const plan = planOf([
    ["주식", "50", [stock(GENERAL, "ETF", "100", "10000")]],
    ["금", "50", []],
  ]);

  assert.deepEqual(plan.missingTargets, ["금"]);
  assert.deepEqual(brief(plan), ["1 sell ETF 50"]);
});

test("살 수 있는 계좌가 하나뿐인 자산군이 현금을 먼저 쓴다", () => {
  const plan = planOf([
    ["주식", "40", [stock(ISA, "ISA ETF", "0", "10000"), stock(GENERAL, "일반 ETF", "0", "10000")]],
    ["채권", "40", [stock(ISA, "채권", "0", "10000")]],
    ["현금", "20", [cash(ISA, "500000"), cash(GENERAL, "500000")]],
  ]);

  assert.deepEqual(brief(plan), ["2 buy 채권 40", "2 buy ISA ETF 10", "1 buy 일반 ETF 30"]);
});

test("소수점으로 보유한 종목은 정수 부분까지만 판다", () => {
  const plan = planOf([
    ["미국", "0", [stock(GENERAL, "VOO", "2.7", "100000")]],
    ["현금", "100", [cash(GENERAL, "0")]],
  ]);
  assert.deepEqual(brief(plan), ["1 sell VOO 2"]);
});

test("무작위 상황에서도 계좌의 현금보다 많이 사거나 보유량보다 많이 팔지 않는다", () => {
  // 실패를 재현할 수 있도록 고정된 난수열을 쓴다.
  let seed = 20261225;
  const random = (limit) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % limit;
  };

  for (let round = 0; round < 500; round += 1) {
    const place = () => 1 + random(3);
    const some = () => stock(place(), "종목", String(random(50)), String(1000 + random(300000)));
    const rows = [
      ["주식", "50", [some(), some()]],
      ["채권", "30", [some()]],
      ["금", "10", [some()]],
      ["현금", "10", [1, 2, 3].map((id) => cash(id, String(random(3000000))))],
    ];
    const holdings = rows.flatMap(([, , items]) => items);
    const plan = planOf(rows);

    assertNoOverspending(plan, holdings);
    for (const order of plan.orders.filter((item) => item.action === "sell")) {
      const held = holdings.find((item) => item.id === order.holdingId);
      assert.ok(Number(order.quantity) <= Number(held.quantity));
    }
    const both = plan.orders.map((order) => order.holdingId);
    assert.equal(new Set(both).size, both.length, "같은 종목을 동시에 사고팔면 안 됩니다.");
  }
});
