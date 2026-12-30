/** 절세를 위해 팔았다가 다시 사는 종목의 진행 상태. 날짜는 미국 동부 기준이다. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { newYorkDate, nextWeekday } from "../public/core/dates.js";
import { dec } from "../public/core/decimal.js";
import { buildSnapshot } from "../public/core/snapshot.js";

const RATES = new Map([["KRW", dec("1")], ["USD", dec("1000")]]);
const PLANNED = { holding_id: 1, held_quantity: "10", sell_quantity: "4", planned_on: "2026-12-24", sold_on: null, bought_on: null, is_notified: false };

/** VOO 만 가진 패시브 투자. quantity 는 지금의 보유 수량이다. */
function snapshotOf(rebuy, quantity, usToday = "2026-12-24") {
  const holding = {
    id: 1, account_id: 1, asset_class_id: 10, is_buy_target: true, is_excluded: false, kind: "security", name: "VOO",
    symbol: "VOO", currency: "USD", quantity, price: "600", price_updated_at: null, average_cost: "500000",
  };
  return buildSnapshot(
    {
      accounts: [
        {
          id: 1, name: "종합", broker: "kiwoom", kind: "general", investment_id: 7, account_tail: "1111",
          synced_at: "2026-12-24T00:00:00Z", overseas_gain: 0, overseas_gain_year: 2026,
        },
      ],
      investments: [{ id: 7, name: "장기", kind: "passive", warning_pct: "20", warning_above_pct: "20", caution_pct: "10", caution_above_pct: "10", cash_limit_pct: "5" }],
      classes: [{ id: 10, investment_id: 7, name: "주식", target_ratio: "100" }],
      holdings: [holding, { ...holding, id: 2, asset_class_id: null, kind: "cash", name: "달러", symbol: "", quantity: "2400", price: "1" }],
      history: [],
      cashFlows: null,
      rebuys: rebuy ? [rebuy] : [],
      rankings: [],
    },
    RATES,
    "2026-12-26",
    usToday,
  );
}
const stateOf = (...args) => snapshotOf(...args).tax.rebuys.map(({ state, quantity, rebuyFrom }) => [state, String(quantity), rebuyFrom]);

test("판 날에는 사지 말라고 하고, 다음 거래일부터 판 만큼 다시 사라고 한다", () => {
  const sold = { ...PLANNED, sold_on: "2026-12-24" }; // 목요일
  assert.deepEqual(stateOf(PLANNED, "10"), [["planned", "4", null]]);
  assert.deepEqual(stateOf(sold, "6"), [["waiting", "4", "2026-12-25"]]);
  assert.deepEqual(stateOf(sold, "6", "2026-12-25"), [["ready", "4", "2026-12-25"]]);
  assert.deepEqual(stateOf(sold, "8", "2026-12-25"), [["ready", "2", "2026-12-25"]]); // 일부만 다시 샀다
});

test("다시 산 뒤에는 판 결과가 손익에 들어올 때까지만 보여준다", () => {
  const bought = { ...PLANNED, sold_on: "2026-12-24", bought_on: "2026-12-28" };
  assert.deepEqual(stateOf(bought, "10", "2026-12-29"), [["done", "4", null]]);
  assert.deepEqual(stateOf(bought, "10", "2027-01-05"), []);
});

test("팔지 않은 채 해를 넘긴 계획은 버린다", () => {
  assert.deepEqual(stateOf(PLANNED, "10", "2027-01-02"), []);
});

test("진행하는 동안에는 새로 추천하지 않고, 다시 사기 전에는 그 돈으로 다른 종목을 사라고 하지 않는다", () => {
  assert.equal(snapshotOf(null, "10").tax.overseas.proposal.kind, "gain");
  assert.equal(snapshotOf(PLANNED, "10").tax.overseas.proposal, null);
  assert.notEqual(snapshotOf(PLANNED, "10").investments[0].plan, null);

  const [investment] = snapshotOf({ ...PLANNED, sold_on: "2026-12-24" }, "6").investments;
  assert.deepEqual([investment.level, investment.unknownReason, investment.plan], ["unknown", "rebuy", null]);
});

test("주말을 건너뛰고, 한국 시간으로 자정을 넘겨도 미국의 거래일로 센다", () => {
  assert.equal(nextWeekday("2026-12-25"), "2026-12-28");
  assert.equal(newYorkDate(new Date("2026-12-29T20:00:00Z")), "2026-12-29"); // 한국은 30일 새벽 5시
});
