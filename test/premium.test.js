/** 금의 웃돈과 채권 ETF 의 괴리율을 계산하고, 알릴 때인지 가리기. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays } from "../public/core/dates.js";
import { dec } from "../public/core/decimal.js";
import { premiumState } from "../public/core/premium.js";
import { premiumNoticeFor } from "../supabase/functions/pia-notify/premiumNotice.js";
import { parseFundKind, parseNav } from "../supabase/functions/pia-quotes/naver.js";
import { bondExcess, deviationPct, goldPremiumPct } from "../supabase/functions/pia-quotes/premium.js";

const dayAt = (index) => addDays("2026-09-01", index);
const chart = (bars) => ({
  chart: { result: [{ timestamp: bars.map(([at]) => Date.parse(at) / 1000), indicators: { quote: [{ close: bars.map(([, close]) => close) }] } }] },
});
const rounded = (value) => Number(value.toNumber().toFixed(6)); // 나눗셈에서 반올림한 끝자리는 보지 않는다

const TRADED_AT = "2026-12-30T15:19:58+09:00";
const DOLLAR = chart([["2026-12-30T15:15:00+09:00", 1400]]);
const premiumOf = (price, gold, dollar = DOLLAR, traded_at = TRADED_AT) => rounded(goldPremiumPct({ price, traded_at }, [chart(gold), dollar]));

test("금은 온스당 달러인 국제 금값을 1g 당 원화로 바꾸어 비교한다", () => {
  const gold = [["2026-12-30T15:15:00+09:00", 3110.34768]]; // 1g 에 100달러, 14만 원
  assert.equal(premiumOf("140000", gold), 0);
  assert.equal(premiumOf("147000", gold), 5);
  assert.equal(premiumOf("133000", gold), -5);
});

test("국내 장이 끝난 뒤의 국제 금값은 쓰지 않고, 빈 봉은 건너뛴다", () => {
  const gold = [["2026-12-30T15:00:00+09:00", 3110.34768], ["2026-12-30T15:15:00+09:00", null], ["2026-12-30T21:45:00+09:00", 9000]];
  assert.equal(premiumOf("140000", gold), 0);
});

test("거래 시각이나 그때의 국제 시세를 모르면 추정하지 않고 멈춘다", () => {
  const gold = [["2026-12-29T15:00:00+09:00", 3110]];
  assert.throws(() => premiumOf("140000", gold), /거래된 시각/); // 하루 넘게 비어 있다
  assert.throws(() => premiumOf("140000", [["2026-12-30T16:00:00+09:00", 3110]]), /거래된 시각/);
  assert.throws(() => premiumOf("140000", gold, DOLLAR, null), /거래 시각이/);
  assert.throws(() => goldPremiumPct({ price: "140000", traded_at: TRADED_AT }, [{}, {}]), /읽지/);
});

test("채권은 괴리율을 지난 평균과 비교하고, 오늘의 기록은 평균에서 뺀다", () => {
  const pct = deviationPct({ price: "10150", nav: "10000" });
  assert.equal(Number(pct), 1.5);
  const fund = { date: dayAt(30), pct };
  const history = Array.from({ length: 31 }, (_, index) => ({ date: dayAt(30 - index), pct: index === 0 ? "1.5" : "0.2" }));
  assert.equal(Number(bondExcess(fund, history)), 1.3);
  assert.equal(bondExcess(fund, history.slice(0, 20)), null); // 오늘을 빼면 19일뿐이다
});

const gold = (excess) => ({ kind: "gold", name: "국내 금", excess: dec(excess) });
const bond = (excess) => ({ kind: "bond", name: "KODEX 국고채10년액티브", excess: dec(excess) });

test("금은 웃돈이 5% 이상일 때 한 번 알리고, 0.5% 이하로 내려오면 되돌리라고 알린다", () => {
  assert.deepEqual(premiumNoticeFor(gold("4.99"), null), { side: null, message: null });
  const first = premiumNoticeFor(gold("5"), null);
  assert.equal(first.side, "high");
  assert.match(first.message.title, /국내 금 가격이 비쌉니다/);
  assert.match(first.message.body, /국제 금값보다 5\.0% 높습니다\.\n국내 금의 일부를 해외 금 ETF/);
  assert.deepEqual(premiumNoticeFor(gold("0.51"), "high"), { side: "high", message: null });
  const back = premiumNoticeFor(gold("0.5"), "high");
  assert.equal(back.side, null);
  assert.match(back.message.body, /국내 금으로 되돌릴 때/);
});

test("채권은 1%p 벗어나면 알리고, 쌌다가 돌아온 것은 알리지 않는다", () => {
  assert.equal(premiumNoticeFor(bond("1"), null).side, "high");
  const low = premiumNoticeFor(bond("-1.25"), null);
  assert.equal(low.side, "low");
  assert.match(low.message.body, /1\.3%p 낮습니다/);
  assert.deepEqual(premiumNoticeFor(bond("-0.2"), "low"), { side: "low", message: null });
  assert.deepEqual(premiumNoticeFor(bond("0"), "low"), { side: null, message: null });
  assert.equal(premiumNoticeFor(bond("-2"), "high").side, "low");
});

test("화면에는 금이 3% 이상 비싸면 주의로 보여준다", () => {
  const states = { "2.9": [null, "ok"], 3: ["high", "caution"], 5: ["high", "warning"], "-3": ["low", "caution"] };
  for (const [excess, [side, level]] of Object.entries(states)) assert.deepEqual(premiumState("gold", dec(excess)), { side, level }, excess);
  assert.deepEqual(premiumState("bond", dec("-0.05")), { side: null, level: "ok" });
});

test("네이버 응답으로 국내 금과 국내 채권 ETF 만 고른다", () => {
  const fund = (etfBaseIndex, theme, country) => ({
    etfBaseIndex,
    themeReturns: { themeLargeCodeDesc: theme },
    countryPortfolioList: [{ detailTypeCode: country, weight: 97.9 }],
  });
  assert.equal(parseFundKind(fund("KRX 금현물지수", "배율", "KR")), "gold");
  assert.equal(parseFundKind(fund("KAP 국고채 10년 지수(TR)", "채권", "KR")), "bond");
  assert.equal(parseFundKind(fund("S&P 10-Year U.S. Treasury Note Futures(ER)", "채권", "US")), null);
  assert.equal(parseFundKind(fund("S&P 500 Total Return Index", "주식", "US")), null);
  assert.equal(parseFundKind({}), null);
});

test("전날의 NAV 가 아니라 지금의 NAV 를 읽는다", () => {
  const payload = { totalInfos: [{ code: "nav", value: "21,428.06" }], etfKeyIndicator: { nav: "21,662.25" } };
  assert.equal(parseNav(payload), "21428.06");
  assert.throws(() => parseNav({ totalInfos: [{ code: "nav", value: "N/A" }] }), /NAV/);
});
