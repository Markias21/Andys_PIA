/** 실행기가 꺼져 있던 날의 평가액을 거래내역으로 되살리는 규칙. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { confirmPast } from "../agent/confirm.js";
import { balanceOf, balancesBetween, gapsOf, valueOn } from "../agent/reconstruct.js";
import { dec } from "../public/core/decimal.js";

const at = (date, ...balance) => ({ date, balance });
const won = (amount) => ["KRW", "", amount];
const etf = (quantity) => ["KRW", "360750", quantity];

let nextNumber = 1;
const row = (flow, date, amount, extra = {}) => ({
  date,
  tradedOn: null,
  number: String(nextNumber++).padStart(9, "0"),
  flow,
  symbol: "",
  currency: "KRW",
  quantity: null,
  amount: dec(amount),
  ...extra,
});
/** tradedOn 에 체결되고 date 에 결제된 매매. */
const trade = (flow, tradedOn, date, quantity, amount, extra = {}) =>
  row(flow, date, amount, { tradedOn, symbol: "360750", quantity: dec(quantity), ...extra });
const byDate = (days) => days && Object.fromEntries(days.map(({ date, balance }) => [date.slice(-2), balance]));

test("거래가 없었으면 그 사이의 잔고는 그대로다", () => {
  const days = balancesBetween(at("2026-12-01", etf("3"), won("100")), at("2026-12-04", won("100.0"), etf("3")), []);
  assert.deepEqual(byDate(days), { "02": [etf("3"), won("100")], "03": [etf("3"), won("100")] });
});

test("매매는 결제일이 아니라 체결일에, 입금은 들어온 날에 반영한다", () => {
  const days = balancesBetween(at("2026-12-01", etf("3"), won("1000")), at("2026-12-06", etf("1"), won("1250")), [
    trade("sell", "2026-12-03", "2026-12-05", "2", "200"),
    row("in", "2026-12-04", "50"),
  ]);
  assert.deepEqual(byDate(days), {
    "02": [etf("3"), won("1000")],
    "03": [etf("1"), won("1200")],
    "04": [etf("1"), won("1250")],
    "05": [etf("1"), won("1250")],
  });
});

test("미국 종목은 거래소 표시가 달라도 같은 종목으로 본다", () => {
  const apple = (quantity) => ["USD", "AAPL.O", quantity];
  const bought = trade("buy", "2026-12-02", "2026-12-04", "1", "300.25", { symbol: "AAPL", currency: "USD" });
  const days = balancesBetween(at("2026-12-01", ["USD", "", "500"]), at("2026-12-03", apple("1"), ["USD", "", "199.750"]), [bought]);
  assert.deepEqual(byDate(days), { "02": [["USD", "", "199.75"], apple("1")] });
});

test("앞뒤 기록을 남긴 날의 거래는 기록 전후로 나누어 맞춘다", () => {
  // 첫날 두 번 사고 그 사이에 기록했다. 마지막 날에도 기록한 뒤에 한 번 더 샀다.
  const buys = [
    trade("buy", "2026-12-01", "2026-12-03", "1", "100"),
    trade("buy", "2026-12-01", "2026-12-03", "2", "210"),
    trade("buy", "2026-12-04", "2026-12-08", "4", "440"),
    trade("buy", "2026-12-04", "2026-12-08", "8", "900"),
  ];
  const days = balancesBetween(at("2026-12-01", etf("1"), won("5000")), at("2026-12-04", etf("7"), won("4350")), buys);
  assert.deepEqual(byDate(days), { "02": [etf("3"), won("4790")], "03": [etf("3"), won("4790")] });
});

test("잔고와 1원이라도 다르거나, 읽을 수 없는 거래가 있으면 답하지 않는다", () => {
  const before = at("2026-12-01", etf("3"), won("1000"));
  const after = at("2026-12-04", etf("4"), won("900"));
  const bought = trade("buy", "2026-12-02", "2026-12-04", "1", "100");
  assert.notEqual(balancesBetween(before, after, [bought]), null);

  assert.equal(balancesBetween(before, after, []), null, "아직 결제되지 않아 거래내역에 없다");
  assert.equal(balancesBetween(before, after, [{ ...bought, amount: dec("99") }]), null);
  assert.equal(balancesBetween(before, after, [{ ...bought, tradedOn: null }]), null);
  assert.equal(balancesBetween(before, after, [bought, row("other", "2026-12-02", "500")]), null, "환전");
  assert.equal(balancesBetween(before, after, [bought, row("other", "2026-12-02", "0", { quantity: dec("1") })]), null, "입고");
  assert.notEqual(balancesBetween(before, after, [bought, row("other", "2026-12-09", "500")]), null, "기간 밖");
});

test("갖고 있지 않은 것을 먼저 판 순서가 되면 답하지 않는다", () => {
  const same = [etf("1"), won("1000")];
  const trades = [
    trade("sell", "2026-12-02", "2026-12-04", "2", "100"),
    trade("buy", "2026-12-03", "2026-12-05", "2", "100"),
  ];
  assert.equal(balancesBetween(at("2026-12-01", ...same), at("2026-12-04", ...same), trades), null);
});

test("비었거나 추정뿐인 기간만 찾고, 오래된 것은 더 시도하지 않는다", () => {
  const points = (...items) => items.map(([date, isEstimate = false]) => ({ date, isEstimate }));
  const history = points(["2026-10-01"], ["2026-10-05"], ["2026-12-01"], ["2026-12-02"], ["2026-12-03", true], ["2026-12-04"], ["2026-12-07"], ["2026-12-08", true]);
  assert.deepEqual(gapsOf(history, "2026-12-09"), [
    { before: "2026-10-05", after: "2026-12-01" },
    { before: "2026-12-02", after: "2026-12-04" },
    { before: "2026-12-04", after: "2026-12-07" },
  ]);
});

test("평가액은 그날의 종가와 환율로 계산하고, 쉬는 날은 직전 종가를 쓴다", () => {
  const closes = new Map([
    ["360750", [["2026-12-03", dec("100")], ["2026-12-04", dec("110")]]],
    ["AAPL.O", [["2026-12-03", dec("300")], ["2026-12-04", dec("310")]]],
  ]);
  const rates = new Map([["USD", [["2026-12-04", dec("1400")]]]]);
  const value = (date, ...balance) => String(valueOn(date, balance, closes, rates));
  assert.equal(value("2026-12-06", etf("2"), won("5")), "225");
  // 한국의 4일이 끝날 때 미국의 4일 장은 끝나지 않았다.
  assert.equal(value("2026-12-04", ["USD", "AAPL.O", "1"], ["USD", "", "10"]), "434000");
  assert.equal(value("2026-12-02", etf("2")), "null", "종가가 없다");
  assert.equal(value("2026-12-03", ["USD", "", "10"]), "null", "환율이 없다");
  assert.equal(value("2026-12-30", etf("2")), "null", "너무 오래된 종가다");
});

test("코드 없이 직접 입력한 종목이 있으면 잔고를 대조의 기준으로 쓰지 않는다", () => {
  const holding = (kind, symbol, quantity) => ({ kind, symbol, currency: "KRW", quantity: dec(quantity) });
  assert.deepEqual(balanceOf([holding("security", "360750", "2.50"), holding("security", "005930", "0"), holding("cash", "", "9")]), [etf("2.5"), won("9")]);
  assert.equal(balanceOf([holding("security", "", "1")]), null);
});

test("맞는 계좌의 날만 확정해 저장하고, 종가를 모르는 날은 추정으로 둔다", async () => {
  const saved = [];
  const store = {
    loadBalances: async (id, dates) => new Map(dates.map((date) => [date, id === 3 ? null : [etf("2"), won(id === 2 && date === "2026-12-05" ? "1" : "5")]])),
    loadLedger: async () => [],
    loadCloses: async (symbols, from, to) => {
      assert.deepEqual([symbols, from, to], [["360750"], "2026-11-18", "2026-12-04"]);
      return new Map([["360750", [["2026-12-03", dec("100")]]]]);
    },
    loadPastRates: async (currencies) => {
      assert.deepEqual(currencies, []);
      return new Map();
    },
    recordDaily: async (rows) => saved.push(...rows),
  };
  const history = [{ date: "2026-12-01", isEstimate: false }, { date: "2026-12-03", isEstimate: true }, { date: "2026-12-05", isEstimate: false }];
  const account = (id, transactionsThrough = "2026-12-05") => ({ id, transactionsThrough, history });
  const count = await confirmPast([account(1), account(2), account(3), account(4, "2026-12-04"), account(5, null)], { store, today: "2026-12-05" });

  assert.equal(count, 2);
  assert.deepEqual(
    saved.map(({ accountId, date, value, isEstimate, balance }) => [accountId, date, String(value), isEstimate, balance.length]),
    [[1, "2026-12-03", "205", false, 2], [1, "2026-12-04", "205", false, 2]],
  );
});
