/** 금의 웃돈과 채권 ETF 의 괴리율이 평소와 다른지 가리기. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays } from "../public/core/dates.js";
import { dec } from "../public/core/decimal.js";
import { premiumState } from "../public/core/premium.js";
import { premiumNoticeFor } from "../supabase/functions/pia-notify/premiumNotice.js";
import { parseFundKind, parseNav } from "../supabase/functions/pia-quotes/naver.js";
import { bondExcess, deviationPct, goldExcess } from "../supabase/functions/pia-quotes/premium.js";

const FIRST = "2026-09-01";
const dayAt = (index) => addDays(FIRST, index);
const secondsAt = (date, koreanHour) => Date.parse(`${date}T${String(koreanHour).padStart(2, "0")}:00:00+09:00`) / 1000;
const chart = (bars) => ({ chart: { result: [{ timestamp: bars.map(([at]) => at), indicators: { quote: [{ close: bars.map(([, close]) => close) }] } }] } });

/** 날마다 [시각, 국내 금값] 을 주고, 국제 금값과 환율은 그대로 둔다. */
function goldCharts(days) {
  const domestic = days.flatMap((bars, index) => bars.map(([hour, price]) => [secondsAt(dayAt(index), hour), price]));
  const flat = (price) => chart(domestic.map(([at]) => [at, price]));
  return [chart(domestic), flat(4000), flat(1400)];
}
const rounded = (value) => Number(value.toNumber().toFixed(6)); // 나눗셈에서 반올림한 끝자리는 보지 않는다
const usual = Array.from({ length: 30 }, () => [[14, 20000]]);

test("금은 국제 금값과 견준 비율을 평균과 비교한다", () => {
  assert.equal(rounded(goldExcess(goldCharts([...usual, [[9, 20600]]]), dayAt(30))), 3);
  assert.equal(rounded(goldExcess(goldCharts([...usual, [[9, 20600], [14, 19000]]]), dayAt(30))), -5);
});

test("국내 금값과 국제 금값이 함께 오르면 웃돈은 그대로다", () => {
  const charts = goldCharts([...usual, [[9, 22000]]]);
  charts[1].chart.result[0].indicators.quote[0].close[30] = 4400;
  assert.equal(rounded(goldExcess(charts, dayAt(30))), 0);
});

test("국내 장이 먼저 끝나는 15시 봉과, 한쪽에만 있는 시각은 쓰지 않는다", () => {
  assert.equal(rounded(goldExcess(goldCharts([...usual, [[14, 20000], [15, 30000]]]), dayAt(30))), 0);
  const charts = goldCharts([...usual, [[9, 20600], [10, 30000]]]);
  charts[1].chart.result[0].indicators.quote[0].close[31] = null;
  assert.equal(rounded(goldExcess(charts, dayAt(30))), 3);
});

test("시세가 모자라거나 오래되었거나 읽을 수 없으면 추정하지 않고 멈춘다", () => {
  assert.throws(() => goldExcess(goldCharts(usual.slice(0, 20)), dayAt(20)), /만큼/);
  assert.throws(() => goldExcess(goldCharts(usual), dayAt(40)), /최근/);
  assert.throws(() => goldExcess([{}, {}, {}], dayAt(30)), /읽지/);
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

test("금은 10% 이상 비쌀 때 한 번 알리고, 평균에 닿으면 되돌리라고 알린다", () => {
  assert.deepEqual(premiumNoticeFor(gold("9.99"), null), { side: null, message: null });
  const first = premiumNoticeFor(gold("10"), null);
  assert.equal(first.side, "high");
  assert.match(first.message.title, /국내 금 가격이 평소보다 비쌉니다/);
  assert.match(first.message.body, /10\.0% 높습니다\.\n국내 금의 일부를 해외 금 ETF/);
  assert.deepEqual(premiumNoticeFor(gold("0.1"), "high"), { side: "high", message: null });
  const back = premiumNoticeFor(gold("-0.1"), "high");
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
  const states = { "2.9": [null, "ok"], 3: ["high", "caution"], 10: ["high", "warning"], "-3": ["low", "caution"] };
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
