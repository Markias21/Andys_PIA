/**
 * 네이버 증권 응답 해석.
 *
 * 실제로 받아 본 응답을 줄여 담았다. 네이버가 모양을 바꾸면 여기가 먼저 깨진다.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  parseQuote,
  parseRate,
  parseSearch,
  quoteUrl,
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
