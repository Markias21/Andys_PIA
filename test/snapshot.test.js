/** 자산 현황 조립과 입력 검증. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { dec } from "../public/core/decimal.js";
import { buildSnapshot, mergeHoldings, staleSymbols, totalHistory } from "../public/core/snapshot.js";
import { normalizeHolding, normalizeInvestment } from "../public/core/validate.js";

const RATES = new Map([["KRW", dec("1")]]);

function holding(id, accountId, assetClassId, quantity, price, extra = {}) {
  return {
    id,
    account_id: accountId,
    asset_class_id: assetClassId,
    is_buy_target: true,
    kind: "security",
    name: `종목 ${id}`,
    symbol: "",
    currency: "KRW",
    quantity,
    price,
    price_updated_at: null,
    ...extra,
  };
}

function rows(holdings) {
  return {
    accounts: [
      { id: 1, name: "종합", broker: "kiwoom", kind: "general" },
      { id: 2, name: "ISA", broker: "kiwoom", kind: "isa" },
    ],
    investments: [{ id: 1, name: "장기", warning_pct: "20", caution_pct: "10" }],
    classes: [
      { id: 10, investment_id: 1, name: "주식", target_ratio: "50" },
      { id: 11, investment_id: 1, name: "채권", target_ratio: "50" },
    ],
    holdings,
    history: [],
    cashFlows: [],
  };
}

test("투자에 담지 않은 자산은 총자산에만 들어가고 비중에는 들어가지 않는다", () => {
  const snapshot = buildSnapshot(
    rows([
      holding(1, 1, 10, "10", "10000"),
      holding(2, 2, 11, "10", "10000"),
      holding(3, 1, null, "10", "50000"),
    ]),
    RATES,
  );

  assert.equal(snapshot.total.toString(), "700000");
  assert.equal(snapshot.accounts[0].total.toString(), "600000");
  const [investment] = snapshot.investments;
  assert.equal(investment.total.toString(), "200000");
  assert.equal(investment.level, "ok");
  assert.equal(investment.classes[0].currentRatio.toString(), "50.00");
});

test("가장 심한 자산군의 단계가 투자의 단계가 된다", () => {
  const levelOf = (stock, bond) =>
    buildSnapshot(rows([holding(1, 1, 10, stock, "10000"), holding(2, 1, 11, bond, "10000")]), RATES)
      .investments[0].level;

  assert.equal(levelOf("54", "46"), "ok");
  assert.equal(levelOf("55", "45"), "caution");
  assert.equal(levelOf("60", "40"), "warning");
});

test("환율을 모르면 0 으로 치지 않고 합계와 주문안을 비운다", () => {
  const snapshot = buildSnapshot(
    rows([
      holding(1, 1, 10, "10", "100", { currency: "USD" }),
      holding(2, 2, 11, "10", "10000"),
    ]),
    RATES,
  );

  assert.equal(snapshot.total, null);
  assert.equal(snapshot.accounts[0].total, null);
  assert.equal(snapshot.accounts[1].total.toString(), "100000");
  assert.equal(snapshot.investments[0].level, "unknown");
  assert.equal(snapshot.investments[0].plan, null);
  assert.deepEqual(snapshot.missingCurrencies, ["USD"]);
});

test("자산이 없는 투자는 경고하지 않는다", () => {
  const [investment] = buildSnapshot(rows([]), RATES).investments;
  assert.equal(investment.level, "ok");
  assert.equal(investment.plan, null);
});

test("오래된 시세만 다시 받고, 코드가 없는 종목은 건드리지 않는다", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  const snapshot = buildSnapshot(
    rows([
      holding(1, 1, 10, "1", "1", { symbol: "005930", price_updated_at: "2026-12-25T11:55:00Z" }),
      holding(2, 1, 10, "1", "1", { symbol: "360750", price_updated_at: "2026-12-25T11:00:00Z" }),
      holding(3, 2, 10, "1", "1", { symbol: "360750", price_updated_at: "2026-12-25T11:00:00Z" }),
      holding(4, 1, 10, "1", "1"),
    ]),
    RATES,
  );
  assert.deepEqual(staleSymbols(snapshot, now), ["360750"]);
});

test("목표 비중의 합이 100%가 아니면 저장하지 않는다", () => {
  const input = (...ratios) => ({
    name: "장기",
    warningPct: "20",
    cautionPct: "10",
    classes: ratios.map((targetRatio, index) => ({ name: `자산 ${index}`, targetRatio })),
  });

  assert.equal(normalizeInvestment(input("33.33", "33.33", "33.34")).classes.length, 3);
  assert.throws(() => normalizeInvestment(input("60", "30")), /100%/);
  assert.throws(() => normalizeInvestment({ ...input("100"), cautionPct: "30" }), /주의 기준/);
});

test("현금은 단가가 1 이고, 종목은 현재가를 반드시 넣어야 한다", () => {
  const cash = normalizeHolding({ kind: "cash", currency: "KRW", quantity: "1000" });
  assert.equal(cash.price.toString(), "1");
  assert.equal(cash.symbol, "");

  const stock = { kind: "security", name: "ETF", currency: "KRW", quantity: "0", price: "100" };
  assert.equal(normalizeHolding(stock).quantity.toString(), "0");
  assert.throws(() => normalizeHolding({ ...stock, price: "0" }), /현재가/);
  assert.throws(() => normalizeHolding({ ...stock, quantity: "-1" }), /수량/);
});

test("추이는 기록이 빠진 날을 그 계좌의 마지막 값으로 채우고, 기록하기 전의 계좌는 더하지 않는다", () => {
  const { accounts } = buildSnapshot(
    {
      ...rows([]),
      history: [
        ["2026-12-26", 1, "100"],
        ["2026-12-27", 1, "110"],
        ["2026-12-27", 2, "50"],
        ["2026-12-28", 2, "60"],
      ],
    },
    RATES,
  );
  assert.deepEqual(
    totalHistory(accounts).map(({ date, value }) => [date, value.toString()]),
    [["2026-12-26", "100"], ["2026-12-27", "160"], ["2026-12-28", "170"]],
  );
});

test("여러 계좌에 나뉜 같은 종목을 합치고, 다 판 종목은 뺀다", () => {
  const etf = { symbol: "360750", name: "ETF" };
  const { accounts } = buildSnapshot(
    rows([
      holding(1, 1, null, "1", "100", etf),
      holding(2, 2, null, "2", "100", etf),
      holding(3, 1, null, "5", "100", { symbol: "005930" }),
      holding(4, 2, null, "0", "100", { symbol: "000660" }),
    ]),
    RATES,
  );
  assert.deepEqual(
    mergeHoldings(accounts).map(({ name, value, accountNames }) => [name, value.toString(), accountNames]),
    [["종목 3", "500", ["종합"]], ["ETF", "300", ["종합", "ISA"]]],
  );
});

test("이름이 달라도 같은 통화의 현금은 하나로 합친다", () => {
  const cash = (name) => ({ kind: "cash", symbol: "", name });
  const { accounts } = buildSnapshot(
    rows([holding(1, 1, null, "100", "1", cash("원화")), holding(2, 2, null, "50", "1", cash("예수금"))]),
    RATES,
  );
  assert.deepEqual(mergeHoldings(accounts).map(({ value }) => value.toString()), ["150"]);
});

test("연동하고 한 번도 읽지 못한 계좌는 0원이 아니라 모르는 값이다", () => {
  const input = rows([]);
  input.accounts[0].account_tail = "1234";
  const [first, second] = buildSnapshot(input, RATES).accounts;
  assert.equal(first.total, null);
  assert.equal(second.total.toString(), "0");
});
