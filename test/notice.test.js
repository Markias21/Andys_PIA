/** 언제 무엇을 알릴지. 실제 자산 현황으로 확인한다. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { dec } from "../public/core/decimal.js";
import { buildSnapshot } from "../public/core/snapshot.js";
import { noticeFor, rebuyNoticeFor } from "../supabase/functions/pia-notify/notice.js";

const NOW = Date.parse("2026-12-26T01:00:00Z");
const RECENT = "2026-12-26T00:00:00Z";
const OLD = "2026-12-20T00:00:00Z";
const RATES = new Map([["KRW", dec("1")]]);
const NOTHING = { reason: null, rank: null };
const WARNED = { reason: "warning", rank: null };

function holding(id, accountId, assetClassId, quantity, extra = {}) {
  return {
    id,
    account_id: accountId,
    asset_class_id: assetClassId,
    is_buy_target: true,
    is_excluded: false,
    kind: "security",
    name: `종목 ${id}`,
    symbol: `00000${id}`,
    currency: "KRW",
    quantity,
    price: "10000",
    price_updated_at: RECENT,
    ...extra,
  };
}

/** 주식 60%, 금 40% 가 목표인 투자. 계좌는 위탁종합(1)과 금현물(2). */
function investmentWith(holdings, { syncedAt = RECENT, rates = RATES } = {}) {
  const account = (id, name, kind) => ({
    id, name, kind, broker: "kiwoom", investment_id: 7, account_tail: `000${id}`, synced_at: syncedAt,
  });
  const rows = {
    accounts: [account(1, "종합", "general"), account(2, "금현물", "gold")],
    investments: [{ id: 7, name: "장기", kind: "passive", warning_pct: "20", warning_above_pct: "20", caution_pct: "10", caution_above_pct: "10", cash_limit_pct: "5" }],
    classes: [
      { id: 10, investment_id: 7, name: "주식", target_ratio: "60" },
      { id: 11, investment_id: 7, name: "금", target_ratio: "40" },
    ],
    holdings,
    history: [],
    cashFlows: null,
    rebuys: [],
    rankings: [],
  };
  return buildSnapshot(rows, rates).investments[0];
}

const split = (stock, gold, extra) => investmentWith([holding(1, 1, 10, stock), holding(2, 2, 11, gold)], extra);

test("경고가 되면 벗어난 자산군과 계좌별 주문을 한 번만 알린다", () => {
  const { reason, message } = noticeFor(split("80", "20"), NOTHING, NOW);

  assert.equal(reason, "warning");
  assert.equal(message.title, "'장기' 리밸런싱이 필요합니다");
  assert.equal(
    message.body,
    "주식 80% (목표 60%), 금 20% (목표 40%)\n종합: 종목 1 20주 매도\n금현물: 종목 2 20g 매수\n" +
      "환전하거나 계좌로 옮길 돈이 있습니다. 앱에서 순서를 확인해 주세요.",
  );
  assert.equal(message.path, "investments/7");
  assert.deepEqual(noticeFor(split("80", "20"), WARNED, NOW), { reason: "warning", rank: null, message: null });
});

test("절세를 위해 판 종목은 다시 살 수 있는 날에 한 번만 알린다", () => {
  const item = { holdingId: 5, accountName: "종합", name: "VOO", quantity: dec("3"), state: "ready", isNotified: false };
  const { holdingIds, message } = rebuyNoticeFor([item, { ...item, holdingId: 6, state: "waiting" }]);
  assert.deepEqual(holdingIds, [5]);
  assert.equal(message.body, "종합: VOO 3주 매수");
  assert.equal(message.path, "tax");
  assert.equal(rebuyNoticeFor([{ ...item, isNotified: true }]), null);
});

test("현금은 기준 이상일 때만 알리고, 기준보다 적으면 목표가 0% 여도 알리지 않는다", () => {
  const withCash = (amount) =>
    investmentWith([
      holding(1, 1, 10, "60"),
      holding(2, 2, 11, "40"),
      holding(3, 1, null, amount, { kind: "cash", name: "원화 KRW", symbol: "", price: "1" }),
    ]);

  assert.deepEqual(noticeFor(withCash("50000"), NOTHING, NOW), { reason: null, rank: null, message: null });
  const { reason, message } = noticeFor(withCash("60000"), NOTHING, NOW);
  assert.equal(reason, "warning");
  assert.match(message.body, /^현금 5\.66% \(기준 5%\)\n종합: 종목 1 \d주 매수/);
});

test("주의로 내려간 것만으로는 다시 알릴 준비를 하지 않고, 정상으로 돌아오면 다시 알린다", () => {
  assert.deepEqual(noticeFor(split("67", "33"), WARNED, NOW), { reason: "warning", rank: null, message: null });
  assert.deepEqual(noticeFor(split("67", "33"), NOTHING, NOW), { reason: null, rank: null, message: null });
  assert.deepEqual(noticeFor(split("60", "40"), WARNED, NOW), { reason: null, rank: null, message: null });
});

test("PC 실행기가 하루 넘게 꺼져 있었으면 어느 날의 잔고인지 적는다", () => {
  const body = (syncedAt) => noticeFor(split("80", "20", { syncedAt }), NOTHING, NOW).message.body;

  assert.match(body(OLD), /12월 20일의 잔고로 계산했습니다/);
  assert.doesNotMatch(body(RECENT), /잔고로 계산/);
});

test("새 종목의 자산군이 정해지지 않았으면 그 사실을 알린다", () => {
  const investment = investmentWith([holding(1, 1, 10, "80"), holding(2, 2, 11, "20"), holding(3, 1, null, "5")]);
  const { reason, message } = noticeFor(investment, WARNED, NOW);

  assert.equal(reason, "undecided");
  assert.match(message.body, /^종목 3\n/);
  assert.equal(message.path, "investments/7/items");
});

test("하루 넘게 확인하지 못한 시세로는 비중을 판단하지 않는다", () => {
  const investment = (extra) => investmentWith([holding(1, 1, 10, "80", extra), holding(2, 2, 11, "20")]);

  assert.equal(noticeFor(investment({ price_updated_at: OLD }), NOTHING, NOW).reason, "unpriced");
  // 직접 입력한 가격은 시각이 없다. 사용자가 정한 값이므로 그대로 쓴다.
  assert.equal(noticeFor(investment({ price_updated_at: null }), NOTHING, NOW).reason, "warning");
});

test("환율을 모르면 알리지 않고 다음 확인 때 다시 판단한다", () => {
  const investment = investmentWith([holding(1, 1, 10, "80", { currency: "USD" }), holding(2, 2, 11, "20")]);

  assert.deepEqual(noticeFor(investment, WARNED, NOW), { reason: "warning", rank: null, message: null });
  assert.deepEqual(noticeFor(investment, NOTHING, NOW), { reason: null, rank: null, message: null });
});

test("알릴 내용이 많으면 줄인다", () => {
  const holdings = Array.from({ length: 7 }, (_, index) => holding(index + 1, 1, null, "1"));
  const { message } = noticeFor(investmentWith(holdings), NOTHING, NOW);

  assert.match(message.body, /^종목 1, 종목 2, 종목 3, 종목 4 외 3개\n/);
});

/** 주식 50, 금 15, 국채 15, 단기채 10 에 강한 자산 20%p 를 더하는 투자. */
function rankedInvestment(quantities, ranking) {
  const roles = ["stock", "gold", "bond10", null];
  const rows = {
    accounts: [{ id: 1, name: "종합", kind: "general", broker: "kiwoom", investment_id: 7, account_tail: null, synced_at: null }],
    investments: [{ id: 7, name: "장기", kind: "passive", warning_pct: "20", warning_above_pct: "20", caution_pct: "10", caution_above_pct: "10", cash_limit_pct: "5", rank_shift_pct: "20" }],
    classes: ["50", "15", "15", "10"].map((ratio, index) => ({
      id: 10 + index, investment_id: 7, name: ["주식", "금", "국채 10년", "단기채"][index], target_ratio: ratio, rank_role: roles[index],
    })),
    holdings: quantities.map((quantity, index) => holding(index + 1, 1, 10 + index, quantity)),
    history: [],
    cashFlows: null,
    rebuys: [],
    rankings: ranking ? [{ month: "2026-11", details: {}, ...ranking }] : [],
  };
  return buildSnapshot(rows, RATES, "2026-12-26").investments[0];
}

test("강한 자산이 바뀌면 이미 알린 경고가 있어도 새 목표와 함께 다시 알린다", () => {
  const stockFirst = ["70", "5", "15", "10"];
  const before = rankedInvestment(stockFirst, { leader: "stock", laggard: "gold" });
  // 처음 확인한 순위는 적기만 한다.
  assert.deepEqual(noticeFor(before, NOTHING, NOW), { reason: null, rank: "stock>gold", message: null });

  const after = rankedInvestment(stockFirst, { leader: "bond10", laggard: "gold" });
  for (const reason of [null, "warning"]) {
    const notice = noticeFor(after, { reason, rank: "stock>gold" }, NOW);
    assert.deepEqual([notice.reason, notice.rank], ["warning", "bond10>gold"]);
    assert.match(notice.message.title, /강한 자산이 바뀌었습니다/);
    assert.match(notice.message.body, /1위 국채 10년, 꼴찌 금\n새 목표: 주식 50%, 금 5%, 국채 10년 35%, 단기채 10%\n종합: .*매도.*매수/);
  }
  assert.equal(noticeFor(after, { reason: "warning", rank: "bond10>gold" }, NOW).message, null);

  const aligned = noticeFor(rankedInvestment(["50", "5", "35", "10"], { leader: "bond10", laggard: "gold" }), { reason: null, rank: "stock>gold" }, NOW);
  assert.equal(aligned.reason, null);
  assert.match(aligned.message.body, /아직 거래하지 않아도/);
});

test("순위를 모르면 한 번만 알리고, 마지막으로 알린 순위는 지우지 않는다", () => {
  const investment = rankedInvestment(["70", "5", "15", "10"], null);
  const { reason, rank, message } = noticeFor(investment, { reason: null, rank: "stock>gold" }, NOW);
  assert.deepEqual([reason, rank], ["ranking", "stock>gold"]);
  assert.match(message.title, /확인하지 못했습니다/);
  assert.equal(noticeFor(investment, { reason, rank }, NOW).message, null);
});
