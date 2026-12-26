/**
 * 네이버 증권 응답 해석.
 *
 * 실제로 받아 본 응답을 줄여 담았다. 네이버가 모양을 바꾸면 여기가 먼저 깨진다.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  chartUrl,
  goldPageUrl,
  isDate,
  isDomesticFund,
  isUntaxed,
  parseChart,
  parseFundTax,
  parsePage,
  parseQuote,
  parseRate,
  parseSearch,
  quoteUrl,
  ratePageUrl,
  rateUrl,
  searchUrl,
} from "../supabase/functions/pia-quotes/naver.js";

test("국내 종목과 해외 종목은 서로 다른 주소로 간다", () => {
  // 국내 코드는 숫자로 시작하는 여섯 자리다. 해외 티커는 숫자로 시작하지 않는다.
  assert.match(quoteUrl("005930"), /m\.stock\.naver\.com\/api\/stock\/005930\/basic$/);
  assert.match(quoteUrl("0162Z0"), /m\.stock\.naver\.com\/api\/stock\/0162Z0\/basic$/);
  assert.match(quoteUrl("AAPL.O"), /api\.stock\.naver\.com\/stock\/AAPL\.O\/basic$/);
  assert.match(quoteUrl("VOO"), /api\.stock\.naver\.com\/stock\/VOO\/basic$/);
});

test("국내 종목의 세 자리 쉼표를 떼고 원화로 읽는다", () => {
  const quote = parseQuote("005930", {
    stockName: "삼성전자",
    closePrice: "257,000",
    localTradedAt: "2026-08-28T16:10:19+09:00",
    stockExchangeType: { nameKor: "코스피", nationCode: "KOR" },
  });

  assert.deepEqual(quote, {
    symbol: "005930",
    name: "삼성전자",
    price: "257000",
    currency: "KRW",
    market: "코스피",
    traded_at: "2026-08-28T16:10:19+09:00",
  });
});

test("해외 종목은 응답에 적힌 통화를 그대로 쓴다", () => {
  const quote = parseQuote("AAPL.O", {
    stockName: "애플",
    closePrice: "319.70",
    currencyType: { code: "USD" },
    localTradedAt: "2026-08-28T16:00:00-04:00",
    stockExchangeType: { nameKor: "나스닥 증권거래소", nationCode: "USA" },
  });

  assert.equal(quote.price, "319.70");
  assert.equal(quote.currency, "USD");
});

test("시세를 읽을 수 없으면 오류를 낸다", () => {
  // 상장폐지·오타 등으로 네이버가 오류 모양을 돌려준 경우.
  assert.throws(() => parseQuote("ZZZZQ", { code: "StockConflict" }), /ZZZZQ/);
  assert.throws(() => parseQuote("005930", { closePrice: "-" }), /005930/);
});

test("엔화는 100엔당 고시라 단위를 함께 알려 준다", () => {
  // 여기서 나누지 않는 것은 부동소수점을 거치지 않기 위해서다. 나눗셈은 decimal.js 가 한다.
  const jpy = parseRate("JPY", {
    exchangeInfo: { calcPrice: "862.46", localTradedAt: "2026-08-29T06:34:09+09:00" },
  });
  assert.equal(jpy.price, "862.46");
  assert.equal(jpy.unit, "100");

  const usd = parseRate("USD", { exchangeInfo: { calcPrice: "1380.5" } });
  assert.equal(usd.price, "1380.5");
  assert.equal(usd.unit, "1");
  assert.equal(usd.quoted_at, null);
});

test("환율 주소는 통화 코드로 만든다", () => {
  assert.match(rateUrl("USD"), /marketindex\/exchange\/FX_USDKRW$/);
});

test("검색 결과에서 종목 코드와 시장을 뽑는다", () => {
  const items = parseSearch({
    items: [
      {
        code: "005930",
        name: "삼성전자",
        reutersCode: "005930",
        typeName: "코스피",
        nationName: "대한민국",
      },
      {
        code: "AAPL",
        name: "애플",
        reutersCode: "AAPL.O",
        typeName: "나스닥 증권거래소",
        nationName: "미국",
      },
      { name: "코드 없는 항목" },
    ],
  });

  assert.equal(items.length, 2);
  assert.deepEqual(items[1], {
    symbol: "AAPL.O",
    name: "애플",
    market: "나스닥 증권거래소",
    nation: "미국",
  });
});

test("검색어는 주소에 안전하게 실린다", () => {
  assert.ok(searchUrl("삼성 전자").includes(encodeURIComponent("삼성 전자").replace(/%20/g, "+")));
});

test("금현물은 원자재 주소로 가고 1g 가격을 원화로 읽는다", () => {
  assert.match(quoteUrl("M04020000"), /marketindex\/metals\/M04020000$/);

  const quote = parseQuote("M04020000", {
    name: "국내 금",
    closePrice: "157,540",
    localTradedAt: "2026-12-24T15:19:58+09:00",
    stockExchangeType: { nameKor: "한국거래소" },
  });
  assert.equal(quote.name, "국내 금");
  assert.equal(quote.price, "157540");
  assert.equal(quote.currency, "KRW");
});

test("지난 종가는 국내와 해외를 가려 기간으로 묻고 날짜를 앱의 형식으로 바꾼다", () => {
  assert.equal(
    chartUrl("360750", "2026-12-15", "2026-12-26"),
    "https://api.stock.naver.com/chart/domestic/item/360750/day?startDateTime=202612150000&endDateTime=202612262359",
  );
  assert.match(chartUrl("AAPL.O", "2026-12-15", "2026-12-26"), /\/chart\/foreign\/item\/AAPL\.O\/day/);
  const days = parseChart([{ localDate: "20261215", closePrice: 23460.0 }, { localDate: "20261216", closePrice: 327.68 }]);
  assert.deepEqual(days, [["2026-12-15", "23460"], ["2026-12-16", "327.68"]]);
  assert.throws(() => parseChart({ code: "StockConflict" }), /찾을 수 없습니다/);
});

test("금과 환율의 지난 값은 한 쪽씩 읽고, 숫자가 아니면 오류를 낸다", () => {
  assert.match(goldPageUrl("M04020000", 2), /metals\/M04020000\/prices\?page=2&pageSize=60$/);
  assert.match(ratePageUrl("USD", 1), /exchange\/FX_USDKRW\/prices\?page=1&pageSize=60$/);
  const rows = [
    { localTradedAt: "2026-12-24T00:00:00+09:00", closePrice: "157,540" },
    { localTradedAt: "2026-12-23", closePrice: "1,338.50" },
  ];
  assert.deepEqual(parsePage(rows), [["2026-12-24", "157540"], ["2026-12-23", "1338.50"]]);
  assert.throws(() => parsePage([{ localTradedAt: "2026-12-24", closePrice: "-" }]), /숫자가 아닌/);
  assert.ok(isDate("2026-12-26") && !isDate("20261226") && !isDate(null));
});

test("국내 ETF 만 과세 유형을 따로 묻고, 모르는 유형은 비워 둔다", () => {
  assert.deepEqual([isDomesticFund("360750", { stockEndType: "etf" }), isDomesticFund("VOO", { stockEndType: "etf" })], [true, false]);
  assert.deepEqual(["1", "2", "3", undefined].map((taxationTypeCode) => parseFundTax({ taxationTypeCode })), [false, true, null, null]);
  assert.equal(isUntaxed("005930", { stockEndType: "stock" }), true);
  assert.equal(isUntaxed("M04020000", {}), true);
  assert.equal(isUntaxed("580001", { stockEndType: "etn" }), false);
});
