/**
 * 네이버 증권에서 시세와 환율을 받아 온다. 시세 함수(pia-quotes)와 알림 함수(pia-notify)가 함께 쓴다.
 */

import { parseQuote, parseRate, parseSearch, quoteUrl, rateUrl, searchUrl } from "./naver.js";

// 네이버는 사람이 쓰는 브라우저를 기대한다. 기본 UA 로는 403 이 온다.
const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "application/json",
};

const CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 500;
const UPSTREAM_TIMEOUT_MS = 8_000;

/** 같은 종목을 여러 화면이 잇달아 물어도 제공처를 한 번만 부르게 한다. 주소 → {at, value} */
const cache = new Map();

export async function searchAssets(query) {
  const trimmed = query.trim();
  if (trimmed === "") return [];
  return parseSearch(await load(searchUrl(trimmed)));
}

/** 가져오지 못한 종목은 빠진다. */
export function fetchQuotes(symbols) {
  return settleAll(symbols, async (symbol) => parseQuote(symbol, await load(quoteUrl(symbol))));
}

/** 가져오지 못한 통화는 빠진다. */
export function fetchRates(currencies) {
  return settleAll(currencies, async (currency) =>
    currency === "KRW"
      ? { currency, price: "1", unit: "1", quoted_at: null }
      : parseRate(currency, await load(rateUrl(currency))),
  );
}

/**
 * 하나가 실패해도 나머지는 돌려준다.
 * 상장폐지된 종목 하나 때문에 포트폴리오 전체 갱신이 막히면 안 되기 때문이다.
 */
async function settleAll(keys, loadOne) {
  const settled = await Promise.allSettled(keys.map(loadOne));
  return settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
}

async function load(url) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return JSON.parse(hit.value);

  const response = await fetch(url, {
    headers: BROWSER_HEADERS,
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`시세 제공처가 응답하지 않았습니다. (${response.status})`);

  const value = await response.text();
  cache.set(url, { at: Date.now(), value });
  // 오래된 항목을 남겨 두면 인스턴스가 살아 있는 동안 계속 늘어난다.
  if (cache.size > MAX_CACHE_ENTRIES) {
    for (const [key, entry] of cache) {
      if (Date.now() - entry.at >= CACHE_TTL_MS) cache.delete(key);
    }
  }
  return JSON.parse(value);
}
