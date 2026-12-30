/** 자산 현황 조립과 입력 검증. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { dec } from "../public/core/decimal.js";
import { buildSnapshot, mergeHoldings, staleSymbols, totalHistory } from "../public/core/snapshot.js";
import { normalizeAccount, normalizeHolding, normalizeInvestment } from "../public/core/validate.js";

const RATES = new Map([["KRW", dec("1")]]);

function holding(id, accountId, assetClassId, quantity, price, extra = {}) {
  return {
    id,
    account_id: accountId,
    asset_class_id: assetClassId,
    is_buy_target: true,
    is_excluded: false,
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
      { id: 1, name: "종합", broker: "kiwoom", kind: "general", investment_id: 1 },
      { id: 2, name: "ISA", broker: "kiwoom", kind: "isa", investment_id: 1 },
    ],
    investments: [{ id: 1, name: "장기", kind: "passive", warning_pct: "20", warning_above_pct: "20", caution_pct: "10", caution_above_pct: "10", cash_limit_pct: "5" }],
    classes: [
      { id: 10, investment_id: 1, name: "주식", target_ratio: "50" },
      { id: 11, investment_id: 1, name: "채권", target_ratio: "50" },
    ],
    holdings,
    history: [],
    cashFlows: [],
    rebuys: [],
    rankings: [],
  };
}

test("투자에서 제외한 자산은 총자산에만 들어가고 비중에는 들어가지 않는다", () => {
  const snapshot = buildSnapshot(
    rows([
      holding(1, 1, 10, "10", "10000"),
      holding(2, 2, 11, "10", "10000"),
      holding(3, 1, null, "10", "50000", { is_excluded: true }),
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

test("계좌의 현금은 통화가 달라도 원화로 합하고, 환율을 모르면 비운다", () => {
  const cash = (id, currency, amount) => holding(id, 1, null, amount, "1", { kind: "cash", currency });
  const input = rows([holding(1, 1, 10, "10", "10000"), cash(2, "KRW", "30000"), cash(3, "USD", "10")]);

  const [general, isa] = buildSnapshot(input, new Map([...RATES, ["USD", dec("1400")]])).accounts;
  assert.equal(general.cash.toString(), "44000");
  assert.equal(general.total.toString(), "144000");
  assert.equal(isa.cash.toString(), "0");
  assert.equal(buildSnapshot(input, RATES).accounts[0].cash, null);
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
  const known = { price_updated_at: "2026-12-25T11:55:00Z", is_gain_taxed: false };
  const snapshot = buildSnapshot(
    rows([
      holding(1, 1, 10, "1", "1", { symbol: "005930", ...known }),
      holding(5, 1, 10, "1", "1", { symbol: "069500", ...known, is_gain_taxed: null }),
      holding(2, 1, 10, "1", "1", { symbol: "360750", price_updated_at: "2026-12-25T11:00:00Z" }),
      holding(3, 2, 10, "1", "1", { symbol: "360750", price_updated_at: "2026-12-25T11:00:00Z" }),
      holding(4, 1, 10, "1", "1"),
    ]),
    RATES,
  );
  assert.deepEqual(staleSymbols(snapshot, now), ["069500", "360750"], "과세 여부를 모르는 종목도 다시 받는다");
});

test("목표 비중의 합이 100%가 아니면 저장하지 않는다", () => {
  const input = (...ratios) => ({
    name: "장기",
    kind: "passive",
    accountIds: [1],
    warningPct: { below: "20", above: "30" },
    cautionPct: { below: "10", above: "15" },
    cashLimitPct: "5",
    classes: ratios.map((targetRatio, index) => ({ name: `자산 ${index}`, targetRatio })),
  });

  assert.equal(normalizeInvestment(input("33.33", "33.33", "33.34")).classes.length, 3);
  const returnOf = (expectedReturn) =>
    normalizeInvestment({ ...input("100"), classes: [{ name: "주식", targetRatio: "100", expectedReturn }] }).classes[0].expectedReturn;
  assert.deepEqual([returnOf("low"), returnOf(null), returnOf("x")], ["low", null, null]);
  assert.throws(() => normalizeInvestment(input("60", "30")), /100%/);
  const { warningPct, cautionPct } = normalizeInvestment(input("100"));
  assert.deepEqual([warningPct.below, warningPct.above, cautionPct.below, cautionPct.above].map(String), ["20.00", "30.00", "10.00", "15.00"]);
  const withRange = (changes) => () => normalizeInvestment({ ...input("100"), ...changes });
  assert.throws(withRange({ cautionPct: { below: "25", above: "15" } }), /주의 기준은 경고 기준/); // 위쪽 경고보다 작아도 아래쪽끼리 비교한다
  assert.throws(withRange({ cautionPct: { below: "10", above: "31" } }), /주의 기준은 경고 기준/);
  assert.throws(withRange({ warningPct: { below: "101", above: "30" } }), /경고 기준\(아래로\)/);
  assert.throws(withRange({ warningPct: { below: "20", above: "" } }), /경고 기준\(위로\)/);
  assert.throws(() => normalizeInvestment({ ...input("100"), accountIds: [] }), /계좌를 하나 이상/);
  assert.throws(() => normalizeInvestment({ ...input("100"), cashLimitPct: "0" }), /현금 알림 기준/);
  assert.throws(() => normalizeInvestment({ ...input("100"), classes: [{ name: "현금", targetRatio: "100" }] }), /자동으로/);
});

test("액티브 투자는 이름과 계좌만 있으면 되고 자산군을 저장하지 않는다", () => {
  const saved = normalizeInvestment({
    name: "단타",
    kind: "active",
    accountIds: [2],
    classes: [{ name: "", targetRatio: "" }],
  });
  assert.deepEqual([saved.classes, saved.accountIds], [[], [2]]);
  assert.throws(() => normalizeInvestment({ name: "단타", kind: "x", accountIds: [2] }), /종류/);
});

test("자산군을 정하지 않은 자산이 있으면 비중은 보여주되 주문안을 만들지 않는다", () => {
  const items = [holding(1, 1, 10, "90", "100"), holding(2, 2, 11, "10", "100")];
  assert.ok(buildSnapshot(rows(items), RATES).investments[0].plan.orders.length > 0);

  // 손으로 산 새 종목, 앞으로 살 종목(수량 0), 다른 투자의 자산군이 남아 있는 종목
  const [investment] = buildSnapshot(
    rows([...items, holding(3, 1, null, "1", "100"), holding(4, 1, null, "0", "100"), holding(5, 2, 99, "1", "100")]),
    RATES,
  ).investments;
  assert.deepEqual(investment.undecided.map(({ id }) => id), [3, 5]);
  assert.deepEqual([investment.level, investment.unknownReason, investment.plan], ["unknown", "undecided", null]);
  assert.equal(investment.classes[0].currentRatio.toString(), "90.00");
});

const krw = (id, accountId, amount) => holding(id, accountId, null, amount, "1", { kind: "cash" });

test("현금은 자산군을 정하지 않아도 들어가고, 자산군 비중에는 섞이지 않는다", () => {
  const [investment] = buildSnapshot(
    rows([holding(1, 1, 10, "50", "100"), holding(2, 2, 11, "50", "100"), krw(3, 1, "300"), krw(4, 2, "100")]),
    RATES,
  ).investments;

  assert.deepEqual(investment.undecided, []);
  assert.equal(investment.total.toString(), "10400");
  assert.deepEqual([investment.cash.value.toString(), investment.cash.ratio.toString()], ["400", "3.85"]);
  assert.deepEqual(investment.classes.map((item) => item.currentRatio.toString()), ["50.00", "50.00"]);
  assert.equal(investment.level, "ok");
  // 기준보다 적어도 지금 맞춘다면 현금을 모두 쓴다.
  assert.deepEqual(investment.plan.orders.map(({ action, quantity }) => `${action} ${quantity}`), ["buy 2", "buy 2"]);
  assert.deepEqual(investment.plan.transfers.map(({ amount }) => amount.toString()), ["100"]);
});

test("현금이 기준 이상이면 자산군이 목표와 같아도 경고이고, 기준은 바꿀 수 있다", () => {
  const input = rows([holding(1, 1, 10, "95", "50"), holding(2, 2, 11, "95", "50"), krw(3, 1, "500")]);

  const [investment] = buildSnapshot(input, RATES).investments;
  assert.equal(investment.cash.ratio.toString(), "5.00");
  assert.deepEqual([investment.level, investment.cash.alertLevel], ["warning", "warning"]);
  input.investments[0].cash_limit_pct = "6";
  assert.equal(buildSnapshot(input, RATES).investments[0].level, "ok");
});

test("현금만 있어도 살 종목이 정해져 있으면 주문안을 만든다", () => {
  const [investment] = buildSnapshot(
    rows([holding(1, 1, 10, "0", "100"), holding(2, 1, 11, "0", "100"), krw(3, 1, "1000")]),
    RATES,
  ).investments;
  assert.equal(investment.level, "warning");
  assert.deepEqual(investment.plan.orders.map(({ quantity }) => quantity.toString()), ["5", "5"]);
});

test("목표 비중의 합이 100%가 아니면 주문안을 만들지 않는다", () => {
  const input = rows([holding(1, 1, 10, "1", "100"), holding(2, 1, 11, "9", "100")]);
  input.classes[1].target_ratio = "40";
  const [investment] = buildSnapshot(input, RATES).investments;
  assert.deepEqual([investment.level, investment.unknownReason, investment.plan], ["unknown", "targets", null]);
});

test("한 번도 읽지 못한 계좌가 있으면 주문안을 만들지 않는다", () => {
  const input = rows([holding(1, 1, 10, "90", "100"), holding(2, 1, 11, "10", "100")]);
  input.accounts[1].account_tail = "2222";
  const [investment] = buildSnapshot(input, RATES).investments;
  assert.deepEqual([investment.unknownReason, investment.plan], ["account", null]);
});

test("등록하지 않은 계좌의 자산은 투자에 들어가지 않는다", () => {
  const input = rows([holding(1, 1, 10, "1", "100"), holding(2, 2, 10, "1", "100"), holding(3, 2, null, "1", "100")]);
  input.accounts[1].investment_id = null;
  const [investment] = buildSnapshot(input, RATES).investments;
  assert.equal(investment.total.toString(), "100");
  assert.deepEqual(investment.undecided, []);
});

test("액티브 투자는 등록한 계좌의 합계만 보고 비중을 판정하지 않는다", () => {
  const input = rows([holding(1, 1, null, "3", "100"), holding(2, 2, null, "1", "100")]);
  input.investments = [{ id: 1, name: "단타", kind: "active", warning_pct: "20", warning_above_pct: "20", caution_pct: "10", caution_above_pct: "10", cash_limit_pct: "5" }];
  input.classes = [];
  const [investment] = buildSnapshot(input, RATES).investments;
  assert.equal(investment.total.toString(), "400");
  assert.deepEqual([investment.level, investment.plan, investment.undecided], ["ok", null, []]);
});

test("ISA 만 가입일과 유형을 받고, 앞으로의 날짜는 거부한다", () => {
  const input = { name: "ISA", broker: "kiwoom", kind: "isa", openedOn: "2026-12-01", isaType: "low_income" };
  assert.deepEqual(normalizeAccount(input), input);
  assert.equal(normalizeAccount({ ...input, openedOn: "" }).openedOn, null);
  assert.deepEqual(normalizeAccount({ ...input, kind: "gold" }), { ...input, kind: "gold", openedOn: null, isaType: "general" });
  assert.throws(() => normalizeAccount({ ...input, openedOn: "2999-01-01" }), /오늘보다/);
  assert.throws(() => normalizeAccount({ ...input, isaType: "x" }), /ISA 유형/);
});

test("주문안의 세금은 모든 계좌에서 올해 확정한 해외주식 손익을 이어서 계산하고, 마감 뒤에는 새로 센다", () => {
  const data = rows([
    holding(1, 1, 10, "10", "600", { currency: "USD", symbol: "VOO", average_cost: "500000" }),
    holding(2, 1, 11, "1", "1000000"),
  ]);
  Object.assign(data.accounts[0], { account_tail: "1111", synced_at: "2026-12-26T00:00:00Z", overseas_gain: 2500000, overseas_gain_year: 2026 });
  const taxOn = (today) => {
    const { investments } = buildSnapshot(data, new Map([...RATES, ["USD", dec("1000")]]), today);
    return investments[0].plan.orders.filter(({ action }) => action === "sell").map(({ quantity, tax }) => [String(quantity), String(tax)]);
  };
  assert.deepEqual(taxOn("2026-12-26"), [["4", "88000"]]); // 40만 원의 22%
  assert.deepEqual(taxOn("2026-12-30"), [["4", "0"]]);
});

test("12월에 해외주식을 팔아 세금이 생기면 내년에 파는 방법을 알리고, 마감이 지나면 알리지 않는다", () => {
  const data = rows([
    holding(1, 1, 10, "10", "600", { currency: "USD", symbol: "VOO", average_cost: "500000" }),
    holding(2, 1, 11, "1", "1000000"),
  ]);
  Object.assign(data.accounts[0], { account_tail: "1111", synced_at: "2026-12-26T00:00:00Z", overseas_gain: 2500000, overseas_gain_year: 2026 });
  const saleOn = (today) => buildSnapshot(data, new Map([...RATES, ["USD", dec("1000")]]), today).investments[0].nextYearSale;
  const sale = saleOn("2026-12-26");
  assert.deepEqual([sale.lastSale.date, sale.tax.toString()], ["2026-12-29", "88000"]);
  assert.deepEqual([saleOn("2026-11-26"), saleOn("2026-12-30")], [null, null]);
  data.accounts[0].overseas_gain = 0;
  assert.equal(saleOn("2026-12-26"), null); // 공제 안이라 세금이 없다
});

test("세금을 아끼는 계좌에 담을 순서는 사용자가 정한 기대 수익을 먼저 쓰고, 금현물 계좌의 금은 따로 둔다", () => {
  const data = rows([holding(1, 1, 10, "1", "10000"), holding(2, 1, 11, "1", "10000"), holding(3, 3, 12, "1", "10000")]);
  data.accounts.push({ id: 3, name: "금현물", broker: "kiwoom", kind: "gold", investment_id: 1 });
  data.classes.push({ id: 12, investment_id: 1, name: "금", target_ratio: "0" });
  const order = () => {
    const { shelter, gold } = buildSnapshot(data, RATES).investments[0].taxOrder;
    return [shelter.map(({ name }) => name), gold];
  };
  assert.deepEqual(order(), [["주식", "채권"], ["금"]]);
  data.classes[0].expected_return = "low";
  data.classes[1].expected_return = "high";
  assert.deepEqual(order(), [["채권", "주식"], ["금"]]);
  data.accounts = data.accounts.filter(({ kind }) => kind === "general");
  assert.equal(buildSnapshot(data, RATES).investments[0].taxOrder, null);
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

test("추이는 기록이 빠진 날을 그 계좌의 마지막 값으로 채우고, 기록하기 전의 계좌는 더하지 않으며, 추정값이 든 합계를 구분한다", () => {
  const { accounts } = buildSnapshot(
    {
      ...rows([]),
      history: [
        ["2026-12-26", 1, "100", false],
        ["2026-12-27", 1, "110", false],
        ["2026-12-27", 2, "50", true],
        ["2026-12-28", 2, "60", false],
      ],
    },
    RATES,
  );
  assert.deepEqual(
    totalHistory(accounts).map(({ date, value, isEstimate }) => [date, value.toString(), isEstimate]),
    [["2026-12-26", "100", false], ["2026-12-27", "160", true], ["2026-12-28", "170", false]],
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

test("투자의 이탈 기준은 아래쪽과 위쪽을 따로 읽어 판정한다", () => {
  // 목표는 50:50 이고 58:42 이므로 주식은 위로 16%, 채권은 아래로 16% 벗어났다.
  const input = rows([holding(1, 1, 10, "58", "1"), holding(2, 1, 11, "42", "1")]);
  const levels = (thresholds) => {
    Object.assign(input.investments[0], thresholds);
    return buildSnapshot(input, RATES).investments[0].classes.map(({ alertLevel }) => alertLevel);
  };
  assert.deepEqual(levels({}), ["caution", "caution"]);
  assert.deepEqual(levels({ warning_pct: "15", warning_above_pct: "30", caution_above_pct: "20" }), ["ok", "warning"]);
  assert.deepEqual(levels({ warning_pct: "30", caution_pct: "20", warning_above_pct: "15", caution_above_pct: "10" }), ["warning", "ok"]);
});

test("강한 자산에 더하는 투자는 지난달의 순위로 목표를 옮기고, 순위를 모르면 주문안을 만들지 않는다", () => {
  const data = rows([holding(1, 1, 10, "60", "10000"), holding(2, 1, 11, "20", "10000"), holding(3, 1, 12, "20", "10000")]);
  data.investments[0].rank_shift_pct = "20";
  data.classes = [["주식", "60", "stock"], ["금", "15", "gold"], ["국채 10년", "15", "bond10"]].map(([name, ratio, role], index) => ({
    id: 10 + index, investment_id: 1, name, target_ratio: ratio, rank_role: role,
  }));
  const investmentOn = (today) => buildSnapshot(data, RATES, today).investments[0];
  data.rankings = [{ month: "2026-12", leader: "bond10", laggard: "gold", details: {} }];

  const investment = investmentOn("2027-01-02");
  assert.deepEqual(investment.classes.map((item) => Number(item.targetRatio)), [60, 5, 35]);
  assert.deepEqual(investment.classes.map((item) => Number(item.baseRatio)), [60, 15, 15]);
  assert.deepEqual([investment.level, investment.unknownReason], ["warning", null]);
  assert.ok(investment.plan.orders.length > 0);

  const later = investmentOn("2027-02-01"); // 1월 말의 순위가 아직 없다
  assert.deepEqual([later.level, later.unknownReason, later.plan], ["unknown", "ranking", null]);
});

test("강한 자산에 더하는 투자는 비중을 덜 채울 수 있고, 비교할 세 자산이 하나씩 있어야 한다", () => {
  const input = (ratios, extra = {}, roles = ["stock", "gold", "bond10", "none"]) => ({
    name: "장기", kind: "passive", accountIds: [1], rankShiftPct: "20", cashLimitPct: "5",
    warningPct: { below: "20", above: "20" }, cautionPct: { below: "10", above: "10" },
    classes: ratios.map((targetRatio, index) => ({ name: `자산 ${index}`, targetRatio, rankRole: roles[index] })),
    ...extra,
  });
  const saved = normalizeInvestment(input(["50", "15", "15", "10"]));
  assert.equal(saved.rankShiftPct.toString(), "20.00");
  assert.deepEqual(saved.classes.map(({ rankRole }) => rankRole), ["stock", "gold", "bond10", null]);
  normalizeInvestment(input(["40", "15", "15", "10"]));

  assert.throws(() => normalizeInvestment(input(["39", "15", "15", "10"])), /80%에서 100%/);
  assert.throws(() => normalizeInvestment(input(["61", "15", "15", "10"])), /80%에서 100%/);
  assert.throws(() => normalizeInvestment(input(["50", "15", "15", "10"], { rankShiftPct: null })), /100%여야/);
  assert.throws(() => normalizeInvestment(input(["50", "15", "15", "10"], {}, ["stock", "gold", "gold", "none"])), /'금'.*2개/);
  assert.throws(() => normalizeInvestment(input(["75", "0", "15", "10"])), /0%보다/);
  assert.equal(normalizeInvestment(input(["60", "15", "15", "10"], { rankShiftPct: null })).classes[0].rankRole, null);
});
