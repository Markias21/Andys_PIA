/**
 * 시세·환율 조회.
 *
 * 브라우저는 네이버 증권을 직접 부를 수 없다(CORS 차단). Supabase Edge Function
 * `pia-quotes` 가 대신 불러 주며, 여기서는 그 응답을 앱이 쓰는 모양으로 다듬는다.
 * 응답 오류로 화면이 멈추지 않도록, 못 가져온 값은 조용히 빠진다.
 */

import { BASE_CURRENCY } from "./core/currency.js";
import { dec, divide } from "./core/decimal.js";
import { ApiError } from "./core/errors.js";
import { callFunction } from "./supabase.js";

const RATE_SCALE = 10; // 통화 1단위당 원화. 엔화처럼 100단위 고시를 나눠도 정밀도가 남는다.

/** 네이버 종목 검색에는 금현물이 나오지 않아 직접 더한다. 수량 1 은 1g 이다. */
const GOLD_ASSETS = [
  { symbol: "M04020000", name: "금 99.99 (1g)", market: "KRX 금시장", nation: "대한민국" },
];

const NOT_DEPLOYED =
  "시세 조회 서버에 닿지 못했습니다. 시세 기능(Edge Function)이 아직 배포되지 않았을 수 있습니다. " +
  "README 의 '시세 조회 켜기' 를 참고해 주세요.";

/**
 * Edge Function 을 부르되, 배포되지 않은 경우를 알아볼 수 있게 바꿔 준다.
 * 그러지 않으면 "왜 검색이 안 되지" 하고 헤매게 된다.
 *
 * 404 뿐 아니라 연결 실패(status 0)도 같이 잡는다. 브라우저는 Authorization 헤더 때문에
 * 본 요청 전에 사전 요청(preflight)을 보내는데, 함수가 없으면 그 사전 요청이 404 로 막혀
 * 본 요청을 아예 보내지 않는다. 그래서 화면에는 상태 코드 없이 연결 실패로만 도착한다.
 * (진짜 오프라인은 supabase.js 가 따로 알려주므로 여기서 건드리지 않는다.)
 */
async function callQuotes(query) {
  try {
    return await callFunction("pia-quotes", query);
  } catch (failure) {
    if (!(failure instanceof ApiError)) throw failure;
    if (failure.status === 404 || (failure.status === 0 && navigator.onLine)) {
      throw new ApiError(failure.status, NOT_DEPLOYED);
    }
    throw failure;
  }
}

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
    // 네이버는 엔화를 100엔당 원화로 고시한다. unit 으로 나눠 1단위당으로 맞춘다.
    rates.set(rate.currency, divide(rate.price, rate.unit, RATE_SCALE));
  }
  return rates;
}
