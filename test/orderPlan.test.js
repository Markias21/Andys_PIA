/** 계좌별 주문안. 실제 매매로 이어지는 계산이므로 경계 상황을 빠짐없이 고정한다. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { dec, multiply, sum } from "../public/core/decimal.js";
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
  const { symbol = "", currency = "KRW", rate = "1", isBuyTarget = true, averageCost = null, isGainTaxed = null } = options;
  return {
    id: ++nextId,
    accountId,
    name,
    symbol,
    currency,
    quantity: dec(quantity),
    price: dec(price),
    rate: dec(rate),
    value: holdingValue(quantity, price, rate),
    isBuyTarget,
    averageCost: averageCost && dec(averageCost),
    isGainTaxed,
  };
}

function cash(accountId, amount, options = {}) {
  return stock(accountId, "현금", amount, "1", options);
}

/** [이름, 목표 비중, 보유 종목] 목록과 현금으로 주문안을 만든다. */
function planOf(rows, cashHoldings = []) {
  const positions = rows.map(([name, targetRatio, holdings]) => ({
    name,
    targetRatio,
    holdings,
    currentValue: totalValue(holdings.map((item) => ({ currentValue: item.value }))),
  }));
  const rebalance = buildRebalancePlan(positions, null, sum(cashHoldings.map((item) => item.value)));
  return buildOrderPlan(
    positions.map((row, index) => ({ ...row, difference: rebalance[index].difference })),
    cashHoldings,
    KINDS,
    dec("0"),
  );
}

const brief = (plan) =>
  plan.orders.map((o) => `${o.accountId} ${o.action} ${o.name} ${o.quantity}`);

/** 어떤 계좌도 가진 현금과 매도 대금보다 많이 사지 않는지 확인한다. */
function assertNoOverspending(plan, cashHoldings) {
  const left = new Map();
  const change = (item, amount) => {
    const key = `${item.accountId}:${item.currency}`;
    left.set(key, (left.get(key) ?? 0) + Number(amount));
  };
  cashHoldings.forEach((item) => change(item, item.quantity));
  for (const order of plan.orders) {
    change(order, multiply(order.amount, order.action === "sell" ? 1 : -1));
  }
  for (const { fromAccountId, toAccountId, currency, amount } of plan.transfers) {
    change({ accountId: fromAccountId, currency }, multiply(amount, -1));
    change({ accountId: toAccountId, currency }, amount);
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
  assert.deepEqual(plan, { orders: [], exchanges: [], transfers: [], shortages: [], missingTargets: [], placement: "placed" });
});

test("다른 계좌에서 판 돈이 있어야 살 수 있으면 옮길 금액과 매수를 함께 알려준다", () => {
  const plan = planOf([
    ["주식", "50", [stock(GENERAL, "ETF", "70", "10000")]],
    ["금", "50", [stock(GOLD, "금", "3", "100000")]],
  ]);

  assert.deepEqual(brief(plan), ["1 sell ETF 20", "3 buy 금 2"]);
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
  assert.deepEqual(brief(plan), ["2 sell ETF 20"]);
  assert.equal(plan.shortages.length, 1);
  assert.equal(plan.shortages[0].name, "금");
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

test("현금은 남기지 않고 부족한 자산군부터 산다", () => {
  const plan = planOf(
    [
      ["주식", "50", [stock(GENERAL, "ETF", "60", "10000")]],
      ["채권", "50", [stock(GENERAL, "채권", "30", "10000")]],
    ],
    [cash(GENERAL, "500000")],
  );

  assert.deepEqual(brief(plan), ["1 buy 채권 40", "1 buy ETF 10"]);
});

test("현금으로 다 채울 수 없을 때만 초과한 종목을 판다", () => {
  const plan = planOf(
    [
      ["주식", "50", [stock(GENERAL, "ETF", "80", "10000")]],
      ["채권", "50", [stock(GENERAL, "채권", "10", "10000")]],
    ],
    [cash(GENERAL, "100000")],
  );

  assert.deepEqual(brief(plan), ["1 sell ETF 30", "1 buy 채권 40"]);
});

test("1주 단위로만 사고판다", () => {
  const holdings = [stock(GENERAL, "비싼 ETF", "7", "99000"), stock(GENERAL, "채권", "10", "30000")];
  const plan = planOf([
    ["주식", "50", [holdings[0]]],
    ["채권", "50", [holdings[1]]],
  ]);

  for (const order of plan.orders) assert.equal(order.quantity.scale, 0);
  assertNoOverspending(plan, []);
});

test("초과분을 팔 수 없으면 가진 현금만큼만 산다", () => {
  // 주식 초과분 100,000원은 1주(400,000원)보다 작아 팔 수 없다.
  const plan = planOf(
    [
      ["주식", "50", [stock(GENERAL, "비싼 ETF", "1", "400000")]],
      ["채권", "50", [stock(GENERAL, "채권", "1", "100000")]],
    ],
    [cash(GENERAL, "100000")],
  );

  assert.deepEqual(brief(plan), ["1 buy 채권 1"]);
  assert.deepEqual(plan.shortages, []);
});

const USD = { currency: "USD", rate: "1400" };
const moves = (items) => items.map((item) => Object.values(item).join(" "));

test("통화가 다르면 살 수 있는 수량만큼만 환전하고 산다", () => {
  const plan = planOf([["미국", "100", [stock(GENERAL, "VOO", "1", "500", USD)]]], [cash(GENERAL, "2500000")]);

  assert.deepEqual(brief(plan), ["1 buy VOO 3"]);
  assert.deepEqual(moves(plan.exchanges), ["1 KRW USD 2100000"]);
  assert.deepEqual(plan.shortages, []);
});

test("미국 자산을 판 달러를 환전해 같은 계좌의 국내 종목을 산다", () => {
  const plan = planOf([
    ["미국채", "50", [stock(GENERAL, "IEF", "14", "100", USD)]],
    ["국고채", "50", [stock(GENERAL, "국고채3년", "0", "60000")]],
  ]);

  // 달러 700 = 980,000원으로 6만 원짜리 16주를 산다.
  assert.deepEqual(brief(plan), ["1 sell IEF 7", "1 buy 국고채3년 16"]);
  assert.deepEqual(moves(plan.exchanges), ["1 USD KRW 685.71"]);
  assert.deepEqual(plan.transfers, []);
});

test("다른 계좌의 다른 통화는 외화를 살 수 있는 계좌에서 환전하고, 계좌 사이에는 원화로 옮긴다", () => {
  const toGold = planOf([
    ["미국", "50", [stock(GENERAL, "VOO", "10", "100", USD)]],
    ["금", "50", [stock(GOLD, "금", "0", "100000")]],
  ]);
  assert.deepEqual(brief(toGold), ["1 sell VOO 5", "3 buy 금 7"]);
  assert.deepEqual(moves(toGold.exchanges), ["1 USD KRW 500.00"]);
  assert.deepEqual(moves(toGold.transfers), ["1 3 KRW 700000"]);

  const fromGold = planOf([
    ["미국", "50", [stock(GENERAL, "VOO", "0", "100", USD)]],
    ["금", "50", [stock(GOLD, "금", "14", "100000")]],
  ]);
  assert.deepEqual(brief(fromGold), ["3 sell 금 7", "1 buy VOO 5"]);
  assert.deepEqual(moves(fromGold.exchanges), ["1 KRW USD 700000"]);
  assert.deepEqual(moves(fromGold.transfers), ["3 1 KRW 700000"]);
});

test("돈이 있는 계좌에 살 종목이 없으면 옮기지 않고 그 계좌에서 같은 종목을 새로 산다", () => {
  const plan = planOf([
    ["주식", "50", [stock(ISA, "ETF", "70", "10000", { symbol: "360750" })]],
    ["채권", "50", [stock(GENERAL, "국고채", "30", "10000", { symbol: "114260" })]],
  ]);

  assert.deepEqual(brief(plan), ["2 sell ETF 20", "2 buy 국고채 20"]);
  assert.equal(plan.orders[1].holdingId, null);
  assert.deepEqual([...plan.transfers, ...plan.shortages], []);
});

test("해외 종목은 ISA 에서, 금현물은 다른 계좌에서 새로 사라고 하지 않는다", () => {
  const plan = planOf([
    ["주식", "0", [stock(ISA, "ETF", "100", "10000", { symbol: "360750" })]],
    ["미국", "50", [stock(GENERAL, "VOO", "0", "100", { ...USD, symbol: "VOO" })]],
    ["금", "50", [stock(GOLD, "금", "0", "100000", { symbol: "M04020000" })]],
  ]);

  assert.deepEqual(brief(plan), ["2 sell ETF 100"]);
  assert.deepEqual(plan.shortages.map(({ name, currency }) => `${name} ${currency}`).sort(), ["VOO USD", "금 KRW"]);
});

test("매수 대상이 아닌 종목은 더 사지 않는다", () => {
  const holdings = [stock(GENERAL, "개별주", "10", "10000", { isBuyTarget: false }), stock(GENERAL, "ETF", "0", "10000")];
  const plan = planOf([["주식", "100", holdings]], [cash(GENERAL, "900000")]);

  assert.deepEqual(brief(plan), ["1 buy ETF 90"]);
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
  const plan = planOf(
    [
      ["주식", "60", [stock(ISA, "ISA ETF", "0", "10000"), stock(GENERAL, "일반 ETF", "0", "10000")]],
      ["채권", "40", [stock(ISA, "채권", "0", "10000")]],
    ],
    [cash(ISA, "500000"), cash(GENERAL, "500000")],
  );

  assert.deepEqual(brief(plan), ["2 buy 채권 40", "2 buy ISA ETF 10", "1 buy 일반 ETF 50"]);
});

test("소수점으로 보유한 종목은 정수 부분까지만 판다", () => {
  const plan = planOf([
    ["미국", "0", [stock(GENERAL, "VOO", "2.7", "100000")]],
    ["채권", "100", []],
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
    const some = () => {
      const accountId = place();
      const isForeign = accountId === GENERAL && random(3) === 0;
      const options = { symbol: random(2) === 0 ? "" : String(random(9)), ...(isForeign && { currency: "USD", rate: "1397.3" }) };
      return stock(accountId, "종목", String(random(50)), String((1000 + random(300000)) / (isForeign ? 1000 : 1)), options);
    };
    const rows = [
      ["주식", "50", [some(), some()]],
      ["채권", "30", [some()]],
      ["금", "20", [some()]],
    ];
    const cashHoldings = [1, 2, 3].map((id) => cash(id, String(random(3000000))));
    const holdings = rows.flatMap(([, , items]) => items);
    const plan = planOf(rows, cashHoldings);

    // 환전한 금액은 센트로 반올림해 알려주므로, 통화를 합친 원화 금액으로 확인한다.
    const spent = (action) => sum(plan.orders.filter((order) => order.action === action).map(({ value }) => value));
    const funds = Number(spent("sell")) + Number(sum(cashHoldings.map(({ value }) => value)));
    assert.ok(Number(spent("buy")) <= funds + plan.orders.length);
    if (plan.exchanges.length === 0) assertNoOverspending(plan, cashHoldings);
    for (const order of plan.orders.filter((item) => item.action === "sell")) {
      const held = holdings.find((item) => item.id === order.holdingId);
      assert.ok(Number(order.quantity) <= Number(held.quantity));
    }
    const both = plan.orders.map((order) => order.holdingId ?? `${order.accountId}:${order.symbol}`);
    assert.equal(new Set(both).size, both.length, "같은 종목을 동시에 사고팔면 안 됩니다.");
  }
});

/* ── 세금 ───────────────────────────────────────────────────── */

test("같은 계좌 안에서는 평가액이 작아도 세금이 적은 종목부터 팔고, 세금을 모르는 종목은 뒤로 미룬다", () => {
  const plan = planOf([
    [
      "주식",
      "50",
      [
        stock(GENERAL, "모름", "50", "10000"),
        stock(GENERAL, "이익", "40", "10000", { averageCost: "5000", isGainTaxed: true }),
        stock(GENERAL, "비과세", "10", "10000", { averageCost: "5000", isGainTaxed: false }),
      ],
    ],
    ["채권", "50", [stock(GENERAL, "채권", "50", "10000")]],
  ]);
  const sells = plan.orders.filter(({ action }) => action === "sell");
  assert.deepEqual(sells.map(({ name, quantity, tax }) => `${name} ${quantity} ${tax}`), ["비과세 10 0", "이익 15 11550"]);
});

test("살 종목이 없는 ISA 는 세금이 없어도 일반 계좌보다 나중에 판다", () => {
  const plan = planOf([
    [
      "주식",
      "50",
      [
        stock(ISA, "ISA 주식", "50", "10000"),
        stock(GENERAL, "일반 주식", "50", "10000", { averageCost: "5000", isGainTaxed: true }),
      ],
    ],
    ["금", "50", [stock(GOLD, "금", "50", "10000")]],
  ]);
  assert.equal(plan.orders[0].name, "일반 주식");
});

test("같은 자산군을 여러 계좌에서 살 수 있으면 ISA 에서 먼저 사고, 남은 금액은 일반 계좌에서 산다", () => {
  const cashHoldings = [cash(GENERAL, "300000"), cash(ISA, "200000")];
  const plan = planOf(
    [["주식", "100", [stock(GENERAL, "일반 ETF", "0", "10000"), stock(ISA, "ISA ETF", "0", "10000")]]],
    cashHoldings,
  );
  assert.deepEqual(brief(plan), ["2 buy ISA ETF 20", "1 buy 일반 ETF 30"]);
  assertNoOverspending(plan, cashHoldings);
});

test("목표가 0% 인 자산군은 1주도 남기지 않고 팔고, 수량이 0 인 종목으로 다시 살 수 있다", () => {
  const rowsOf = (goldTarget, gold) => [
    ["주식", String(90 - goldTarget), [stock(GENERAL, "주식", "400", "20000")]],
    ["금", String(goldTarget), gold],
    ["단기채", "10", [stock(GENERAL, "단기채", "100", "10000")]],
  ];
  for (let quantity = 1; quantity <= 40; quantity++) {
    const overseas = stock(GENERAL, "해외 금", String(quantity), "57.913", { currency: "USD", rate: "1391.37" });
    const listed = stock(GENERAL, "국내 금", String(quantity), "13245");
    const sells = brief(planOf(rowsOf(0, [overseas, listed]))).filter((line) => /sell .*금/.test(line));
    assert.deepEqual(sells.sort(), [`1 sell 국내 금 ${quantity}`, `1 sell 해외 금 ${quantity}`]);
  }

  const plan = planOf(rowsOf(40, [stock(GENERAL, "국내 금", "0", "10000")]));
  assert.ok(brief(plan).includes("1 buy 국내 금 360")); // 전체 900만 원의 40%
});
