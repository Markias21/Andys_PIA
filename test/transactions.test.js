/** 거래내역의 분류와 수익 계산. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { dec } from "../public/core/decimal.js";
import { kindOf, profitSince } from "../public/core/transactions.js";

test("입금 중에서 배당, 이자, 환전을 내가 넣은 돈과 구분한다", () => {
  const kinds = [
    ["in", "이체입금", "deposit"],
    ["in", "배당금입금", "income"],
    ["in", "ETF분배금입금", "income"],
    ["in", "예탁금이용료입금", "income"],
    ["in", "환전정산입금", "other"],
    ["out", "이체출금", "withdrawal"],
    ["out", "배당소득세출금", "cost"],
    ["other", "이체입금", "other"],
    ["buy", "장내매수", "buy"],
  ];
  for (const [flow, remark, kind] of kinds) assert.equal(kindOf({ flow, remark }), kind, remark);
});

const points = (...pairs) => pairs.map(([date, value]) => ({ date, value: dec(value) }));
const flow = (date, type, amount, remark = "이체", currency = "KRW") => ({ date, flow: type, remark, currency, amount: dec(amount) });
const account = (history, cashFlows, extra = {}) => ({
  tail: "1111",
  history,
  cashFlows,
  transactionsThrough: "2026-12-31",
  ...extra,
});
const plain = (result) => result && Object.fromEntries(Object.entries(result).map(([name, value]) => [name, String(value)]));

test("수익은 평가액의 변화에서 넣고 뺀 돈을 뺀 것이고, 배당은 수익이다", () => {
  const own = account(points(["2026-12-01", "1000"], ["2026-12-20", "1600"]), [
    flow("2026-12-01", "in", "999"), // 첫 기록에 이미 들어 있다
    flow("2026-12-05", "in", "700"),
    flow("2026-12-06", "out", "200"),
    flow("2026-12-07", "in", "30", "배당금입금"),
    flow("2026-12-21", "in", "999"), // 마지막 기록보다 뒤다
  ]);
  assert.deepEqual(plain(profitSince([own], "2026-12-01")), { netDeposit: "500", profit: "100" });
});

test("기간 중에 추가한 계좌의 원래 자산은 수익이 아니고, 직접 입력한 계좌는 뺀다", () => {
  const old = account(points(["2026-12-01", "1000"], ["2026-12-20", "1100"]), []);
  const added = account(points(["2026-12-10", "5000"], ["2026-12-20", "5050"]), []);
  const manual = account(points(["2026-12-01", "1"], ["2026-12-20", "9999"]), [], { tail: null });
  assert.deepEqual(plain(profitSince([old, added, manual], "2026-12-01")), { netDeposit: "0", profit: "150" });
  assert.equal(profitSince([manual], "2026-12-01"), null);
});

test("추정값은 마지막으로 읽은 잔고의 값이므로, 그 뒤의 거래내역이 없어도 수익을 계산한다", () => {
  const estimate = (date, value) => ({ date, value: dec(value), isEstimate: true });
  const history = [estimate("2026-12-01", "900"), ...points(["2026-12-05", "1000"]), estimate("2026-12-20", "1100")];
  const flows = [flow("2026-12-03", "in", "300"), flow("2026-12-05", "in", "5")];
  const own = account(history, flows, { transactionsThrough: "2026-12-05" });
  assert.deepEqual(plain(profitSince([own], "2026-12-01")), { netDeposit: "0", profit: "100" });
  assert.equal(profitSince([{ ...own, transactionsThrough: "2026-12-04" }], "2026-12-01").unknownReason, "pending");
});

test("거래내역이 모자라거나 외화로 넣은 돈이 있으면 수익을 지어내지 않는다", () => {
  const history = points(["2026-12-01", "1000"], ["2026-12-20", "1100"]);
  const reason = (item) => profitSince([item], "2026-12-01").unknownReason;
  assert.equal(reason(account(history, [], { transactionsThrough: "2026-12-19" })), "pending");
  assert.equal(reason(account(history, [], { transactionsThrough: null })), "pending");
  assert.equal(reason(account(history, null)), "pending");
  assert.equal(reason(account(history, [flow("2026-12-05", "in", "10", "외화입금", "USD")])), "foreign");
});
