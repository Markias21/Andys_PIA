/** 금의 웃돈과 채권 ETF 의 괴리율이 평소와 다른지 가리기. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays } from "../public/core/dates.js";
import { dec } from "../public/core/decimal.js";
import { bondExcess, deviationPct, goldExcess, premiumNoticeFor } from "../supabase/functions/pia-notify/premium.js";
import { parseFundKind, parseNav } from "../supabase/functions/pia-quotes/naver.js";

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
  const fund = { date: dayAt(30), price: "10150", nav: "10000" };
  assert.equal(Number(deviationPct(fund)), 1.5);
  const history = Array.from({ length: 31 }, (_, index) => ({ date: dayAt(30 - index), pct: index === 0 ? "1.5" : "0.2" }));
  assert.equal(Number(bondExcess(fund, history)), 1.3);
  assert.equal(bondExcess(fund, history.slice(0, 20)), null); // 오늘을 빼면 19일뿐이다
});

const gold = (excess) => ({ key: "gold", name: "국내 금", excess: dec(excess) });

test("1% 이상 벗어나면 한 번 알리고, 평균에 닿을 때까지 되풀이하지 않는다", () => {
  assert.deepEqual(premiumNoticeFor(gold("0.99"), null), { side: null, message: null });
  const first = premiumNoticeFor(gold("1"), null);
  assert.equal(first.side, "high");
  assert.match(first.message.title, /국내 금 가격이 평소보다 비쌉니다/);
  assert.match(first.message.body, /1\.0% 높습니다/);
  assert.deepEqual(premiumNoticeFor(gold("0.1"), "high"), { side: "high", message: null });
  const back = premiumNoticeFor(gold("-0.1"), "high");
  assert.equal(back.side, null);
  assert.match(back.message.body, /다시 살 때/);
});

test("싸졌을 때도 알리고, 싼 값에서 돌아온 것은 알리지 않는다", () => {
  const bond = { key: "471230", name: "KODEX 국고채10년액티브", excess: dec("-1.25") };
  const low = premiumNoticeFor(bond, null);
  assert.equal(low.side, "low");
  assert.match(low.message.body, /1\.3%p 낮습니다/);
  assert.deepEqual(premiumNoticeFor(gold("0"), "low"), { side: null, message: null });
  assert.equal(premiumNoticeFor(gold("-2"), "high").side, "low");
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
