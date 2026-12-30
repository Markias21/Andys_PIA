/**
 * 시세·환율 조회.
 *
 * 브라우저는 네이버 증권을 직접 부를 수 없다(CORS 차단). Supabase Edge Function
 * `pia-quotes` 가 대신 불러 주며, 여기서는 그 응답을 앱이 쓰는 모양으로 다듬는다.
 * 응답 오류로 화면이 멈추지 않도록, 못 가져온 값은 조용히 빠진다.
 */

import { BASE_CURRENCY, ratePerUnit } from "./core/currency.js";
import { dec } from "./core/decimal.js";
import { GOLD_SYMBOL } from "./core/premium.js";
import { callFunction } from "./supabase.js";

/** 네이버 종목 검색에는 금현물이 나오지 않아 직접 더한다. 수량 1 은 1g 이다. */
const GOLD_ASSETS = [
  { symbol: GOLD_SYMBOL, name: "금 99.99 (1g)", market: "KRX 금시장", nation: "대한민국" },
];

const callQuotes = (query) => callFunction("pia-quotes", { query });

/**
 * 종목명·티커로 검색한다. 국내 주식·ETF 와 해외 주식·ETF 가 함께 나온다.
 * @returns {Promise<{symbol: string, name: string, market: string, nation: string}[]>}
 */
export async function searchAssets(query) {
  const gold = GOLD_ASSETS.filter((asset) => asset.name.includes(query.trim()));
  const payload = await callQuotes({ search: query });
  return [...gold, ...(payload?.items ?? [])];
}

/**
 * 종목 코드별 현재가.
 * @returns {Promise<Map<string, {symbol, name, price, currency, market, traded_at}>>}
 */
export async function fetchQuotes(symbols) {
  if (symbols.length === 0) return new Map();
  const payload = await callQuotes({ symbols: symbols.join(",") });
  return new Map((payload?.quotes ?? []).map((quote) => [quote.symbol, quote]));
}

/**
 * 통화 1단위당 원화 환율. 원화는 항상 1 이다.
 * 조회에 실패한 통화는 빠지므로, 쓰는 쪽에서 없을 때를 처리해야 한다.
 * @returns {Promise<Map<string, import("./core/decimal.js").Dec>>}
 */
export async function fetchRates(currencies) {
  const wanted = [...new Set(currencies)].filter((code) => code !== BASE_CURRENCY);
  const rates = new Map([[BASE_CURRENCY, dec("1")]]);
  if (wanted.length === 0) return rates;

  const payload = await callQuotes({ rates: wanted.join(",") });
  for (const rate of payload?.rates ?? []) {
    rates.set(rate.currency, ratePerUnit(rate));
  }
  return rates;
}

/**
 * 국내 금이 국제 금값보다 몇 % 비싼지와 국내 채권 ETF 의 지금 괴리율(%). 금을 확인하지 못했으면 pct 가 null 이다.
 * @returns {Promise<{gold: {pct: import("./core/decimal.js").Dec | null} | null, bonds: {symbol, name, pct}[]}>}
 */
export async function fetchPremiums(symbols) {
  const { gold, bonds } = await callQuotes({ premiums: symbols.join(",") });
  return {
    gold: gold && { pct: gold.pct === null ? null : dec(gold.pct) },
    bonds: bonds.map(({ symbol, name, pct }) => ({ symbol, name, pct: dec(pct) })),
  };
}

/**
 * 종목별 지난 종가. 날짜는 "2026-12-26" 형식이고 양 끝을 포함한다. 장이 열리지 않은 날은 없다.
 * @returns {Promise<Map<string, [string, import("./core/decimal.js").Dec][]>>} 종목 코드 → [날짜, 종가], 날짜순
 */
export async function fetchCloses(symbols, from, to) {
  if (symbols.length === 0) return new Map();
  const payload = await callQuotes({ closes: symbols.join(","), from, to });
  return new Map(
    (payload?.closes ?? []).map(({ symbol, days }) => [symbol, days.map(([date, price]) => [date, dec(price)])]),
  );
}

/**
 * 통화별 지난 환율. 통화 1단위당 원화다.
 * @returns {Promise<Map<string, [string, import("./core/decimal.js").Dec][]>>} 통화 → [날짜, 환율], 날짜순
 */
export async function fetchPastRates(currencies, from, to) {
  if (currencies.length === 0) return new Map();
  const payload = await callQuotes({ past_rates: currencies.join(","), from, to });
  return new Map(
    (payload?.rates ?? []).map(({ currency, unit, days }) => [
      currency,
      days.map(([date, price]) => [date, ratePerUnit({ price, unit })]),
    ]),
  );
}
