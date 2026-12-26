/** 세금 계산과 절세 제안. 숫자는 세법(taxRules.js 의 출처)으로 손으로 계산한 값이다. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { dec } from "../public/core/decimal.js";
import { SaleTaxes, fundsOutsideShelter, isaStatus, lastSaleOf, overseasStatus, saleTaxKind } from "../public/core/tax.js";

const TODAY = "2026-12-26";
const YEAR = 2026;
let nextId = 0;

const stock = (name, quantity, price, averageCost, extra = {}) => ({
  id: ++nextId,
  accountId: 1,
  kind: "security",
  name,
  currency: "KRW",
  quantity: dec(quantity),
  price: dec(price),
  rate: dec(extra.rate ?? "1"),
  value: dec(String(Number(quantity) * Number(price) * Number(extra.rate ?? 1))),
  averageCost: averageCost === null ? null : dec(averageCost),
  isGainTaxed: null,
  ...extra,
  ...(extra.rate && { rate: dec(extra.rate) }),
});
const overseas = (name, quantity, price, averageCost) => stock(name, quantity, price, averageCost, { currency: "USD", rate: "1000" });

const account = (extra = {}) => ({
  id: 1,
  name: "종합",
  kind: "general",
  tail: "1111",
  overseasGain: { year: YEAR, amount: dec("0") },
  holdings: [],
  ...extra,
});
const gained = (amount, holdings = []) => account({ overseasGain: { year: YEAR, amount: dec(amount) }, holdings });
const brief = ({ proposal }) =>
  proposal && [proposal.kind, proposal.sales.map((sale) => `${sale.name} ${sale.quantity} ${sale.gain}`), String(proposal.saving)];

/* ── 세금의 종류 ────────────────────────────────────────────── */

test("팔 때의 세금은 계좌와 종목에 따라 다르고, 모르면 없다고 하지 않는다", () => {
  const fund = stock("S&P500", "1", "1", "1", { isGainTaxed: true });
  assert.equal(saleTaxKind(fund, "general"), "fund");
  assert.equal(saleTaxKind(fund, "isa"), "none");
  assert.equal(saleTaxKind(stock("코스피", "1", "1", "1", { isGainTaxed: false }), "general"), "none");
  assert.equal(saleTaxKind(stock("모름", "1", "1", "1"), "general"), null);
  assert.equal(saleTaxKind(stock("금", "1", "1", "1"), "gold"), "none");
  assert.equal(saleTaxKind(overseas("IEF", "1", "1", "1"), "general"), "overseas");
});

test("과세되는 ETF 는 이익의 15.4%이고, 손실이면 세금이 없다", () => {
  const taxes = new SaleTaxes(new Map([[1, "general"]]), dec("0"));
  assert.equal(String(taxes.estimate(stock("채권", "10", "11000", "10000", { isGainTaxed: true }), dec("10"))), "1540");
  assert.equal(String(taxes.estimate(stock("채권", "10", "9000", "10000", { isGainTaxed: true }), dec("10"))), "0");
  assert.equal(taxes.estimate(stock("채권", "10", "9000", null, { isGainTaxed: true }), dec("10")), null);
});

test("해외주식은 250만 원까지 세금이 없고, 여러 번 팔면 이익이 쌓인다", () => {
  const taxes = new SaleTaxes(new Map([[1, "general"]]), dec("1000000"));
  const holding = overseas("VOO", "20", "600", "500000"); // 1주에 10만 원 이익
  assert.equal(String(taxes.sell(holding, dec("10"))), "0"); // 100만 + 100만
  assert.equal(String(taxes.sell(holding, dec("10"))), "110000"); // 300만 원 중 50만 원의 22%
  const loss = overseas("TLT", "10", "50", "100000"); // 1주에 5만 원 손실
  assert.equal(String(taxes.sell(loss, dec("4"))), "-44000"); // 20만 원이 줄어든다
});

test("올해 손익이나 매입가를 모르면 해외주식의 세금도 모른다", () => {
  const kinds = new Map([[1, "general"]]);
  assert.equal(new SaleTaxes(kinds, null).estimate(overseas("VOO", "1", "600", "500000"), dec("1")), null);
  const taxes = new SaleTaxes(kinds, dec("0"));
  assert.equal(taxes.sell(overseas("모름", "1", "600", null), dec("1")), null);
  assert.equal(taxes.sell(overseas("VOO", "1", "600", "500000"), dec("1")), null, "앞서 판 이익을 몰라 뒤의 세금도 모른다");
});

/* ── 해외주식 제안 ──────────────────────────────────────────── */

test("공제가 남으면 이익률이 높은 종목부터 공제를 넘지 않게 팔라고 한다", () => {
  const status = overseasStatus(
    [gained("500000", [overseas("A", "100", "110", "100000"), overseas("B", "10", "300", "150000")])],
    TODAY,
  );
  assert.equal(String(status.deductionLeft), "2000000");
  // B 는 1주에 15만 원 이익이라 10주에 150만 원, 남은 50만 원은 A 50주
  assert.deepEqual(brief(status), ["gain", ["B 10 1500000", "A 50 500000"], "440000"]);
});

test("이익이 공제를 넘으면 넘은 만큼만 손실 종목을 팔라고 한다", () => {
  const status = overseasStatus(
    [gained("3000000", [overseas("손실", "100", "80", "100000"), overseas("이익", "10", "300", "150000")])],
    TODAY,
  );
  assert.equal(String(status.tax), "110000");
  assert.deepEqual(brief(status), ["loss", ["손실 25 -500000"], "110000"]);
});

test("손실 종목이 1주로 나누어떨어지지 않으면 한 주를 더 팔고, 절약액은 낼 세금을 넘지 않는다", () => {
  const status = overseasStatus([gained("2510000", [overseas("손실", "100", "80", "87000")])], TODAY);
  assert.deepEqual(brief(status), ["loss", ["손실 2 -14000"], "2200"]);
});

test("아끼는 세금이 거래 비용보다 적은 종목은 권하지 않는다", () => {
  // 이익 2% 의 22% 는 0.44% 로, 팔고 다시 사는 비용 0.5% 보다 적다.
  assert.equal(overseasStatus([gained("0", [overseas("A", "10", "102", "100000")])], TODAY).proposal, null);
});

test("손실을 확정했으면 그만큼 더 이익을 확정할 수 있다", () => {
  const status = overseasStatus([gained("-1000000", [overseas("A", "100", "200", "100000")])], TODAY);
  assert.equal(String(status.deductionLeft), "2500000");
  assert.deepEqual(brief(status), ["gain", ["A 35 3500000"], "770000"]);
});

test("한 계좌라도 올해 손익을 모르면 제안하지 않고, 지난해의 값은 쓰지 않는다", () => {
  const holdings = [overseas("A", "100", "200", "100000")];
  const stale = account({ name: "둘째", overseasGain: { year: YEAR - 1, amount: dec("100") } });
  const status = overseasStatus([gained("0", holdings), stale], TODAY);
  assert.deepEqual([status.gain, status.tax, status.deductionLeft, status.proposal], [null, null, null, null]);
  assert.deepEqual(status.unknownAccountNames, ["둘째"]);
});

test("올해분이 마감되면 제안하지 않고, 마감일이 확인되지 않은 해는 여유를 두고 안내한다", () => {
  const accounts = [gained("0", [overseas("A", "100", "200", "100000")])];
  assert.notEqual(overseasStatus(accounts, "2026-12-29").proposal, null);
  const closed = overseasStatus(accounts, "2026-12-30");
  assert.deepEqual([closed.isClosed, closed.proposal], [true, null]);
  assert.deepEqual(lastSaleOf(2099), { date: "2099-12-26", isConfirmed: false });
});

test("매입가를 모르는 종목은 제안에서 빼고 이름을 알린다. 해외주식이 없으면 보여줄 것이 없다", () => {
  const status = overseasStatus([gained("0", [overseas("모름", "100", "200", null)])], TODAY);
  assert.deepEqual([status.proposal, status.unknownCostNames], [null, ["모름"]]);
  assert.equal(overseasStatus([gained("0")], TODAY).isRelevant, false);
});

/* ── ISA 와 계좌 배치 ───────────────────────────────────────── */

const flow = (flowKind, amount, remark = "이체") => ({ date: "2026-03-02", flow: flowKind, remark, currency: "KRW", amount: dec(amount) });
const isa = (extra = {}) => ({
  id: 2,
  name: "ISA",
  kind: "isa",
  openedOn: "2025-03-02",
  isaType: "general",
  transactionsFrom: "2025-01-01",
  cashFlows: [flow("in", "15000000"), flow("in", "100000", "배당금입금"), flow("out", "1000000")],
  total: dec("17000000"),
  holdings: [],
  ...extra,
});

test("ISA 의 납입 한도는 해마다 늘고, 배당은 납입으로 세지 않으며, 뺀 돈만큼 되살아나지 않는다", () => {
  const status = isaStatus(isa(), TODAY);
  assert.equal(String(status.depositLeft), "25000000"); // 2년치 4,000만 - 1,500만
  assert.equal(String(status.profit), "3000000"); // 1,700만 - (1,500만 - 100만)
  assert.equal(String(status.tax), "99000"); // 비과세 200만 원을 넘은 100만 원의 9.9%
  assert.equal(status.maturesOn, "2028-03-02");
  assert.equal(String(isaStatus(isa({ isaType: "low_income" }), TODAY).tax), "0");
});

test("ISA 의 총 납입 한도는 1억 원이다", () => {
  const status = isaStatus(isa({ openedOn: "2016-03-14", transactionsFrom: "2016-01-01" }), TODAY);
  assert.equal(String(status.depositLeft), "85000000");
});

test("가입일이나 가입한 뒤의 거래내역이 없으면 ISA 의 한도와 이익을 계산하지 않는다", () => {
  for (const extra of [{ openedOn: null }, { transactionsFrom: "2025-12-27" }, { transactionsFrom: null }, { cashFlows: null }]) {
    const { deposited, depositLeft, profit, tax } = isaStatus(isa(extra), TODAY);
    assert.deepEqual([deposited, depositLeft, profit, tax], [null, null, null, null]);
  }
});

test("절세 계좌 밖에 있는 과세 ETF 만 고른다", () => {
  const fund = (extra) => stock("채권 ETF", "10", "11000", "10000", { isGainTaxed: true, ...extra });
  const found = fundsOutsideShelter([account({ holdings: [fund(), fund({ quantity: dec("0") })] }), isa({ holdings: [fund()] })]);
  assert.deepEqual(found.map(({ accountName, tax }) => [accountName, String(tax)]), [["종합", "1540"]]);
});
