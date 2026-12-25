/**
 * 시세 조회 프록시 (Supabase Edge Function).
 *
 * 네이버 증권은 브라우저에서 직접 부를 수 없다 — 다른 오리진에서 오면
 * "Invalid CORS request" 로 막는다. 정적 PWA 인 이 앱이 시세를 얻으려면
 * 중간에서 대신 불러 주는 곳이 하나 필요하고, 그게 여기다.
 *
 * 로그인한 사용자만 쓸 수 있다 (session.js 참고).
 * 시세는 공개 정보라 사용자별 권한 검사는 하지 않는다.
 *
 * 배포: supabase functions deploy pia-quotes  (README 참고)
 *
 *   GET ?search=삼성전자        → { items: [{symbol, name, market, nation}] }
 *   GET ?symbols=005930,AAPL.O  → { quotes: [{symbol, name, price, currency, ...}] }
 *   GET ?rates=USD,JPY          → { rates: [{currency, price, unit, quoted_at}] }
 */

import {
  isCurrency,
  isSymbol,
  parseQuote,
  parseRate,
  parseSearch,
  quoteUrl,
  rateUrl,
  searchUrl,
} from "./naver.js";
import { isSignedIn } from "./session.js";

// 브라우저는 앱이 올라간 오리진에서 오지만 그 주소는 배포처마다 다르다.
// 시세는 공개 정보이고 로그인 여부를 따로 확인하므로 오리진은 제한하지 않는다.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

// 네이버는 사람이 쓰는 브라우저를 기대한다. 기본 UA 로는 403 이 온다.
const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "application/json",
};

const MAX_ITEMS = 50; // 한 번에 조회할 종목·통화 수 상한
const CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 500;
const UPSTREAM_TIMEOUT_MS = 8_000;

/** 같은 종목을 여러 화면이 잇달아 물어도 제공처를 한 번만 부르게 한다. */
const cache = new Map<string, { at: number; value: string }>();

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "GET") return fail(405, "GET 만 지원합니다.");

  const params = new URL(request.url).searchParams;
  try {
    if (!(await isSignedIn(request.headers, Deno.env.get("SUPABASE_URL")))) {
      return fail(401, "로그인이 필요합니다.");
    }

    const search = params.get("search");
    if (search !== null) return ok({ items: await searchAssets(search) });

    const symbols = list(params.get("symbols"), isSymbol);
    if (symbols.length > 0) return ok({ quotes: await settleAll(symbols, fetchQuote) });

    const currencies = list(params.get("rates"), isCurrency);
    if (currencies.length > 0) return ok({ rates: await settleAll(currencies, fetchRate) });

    return fail(400, "search, symbols, rates 중 하나가 필요합니다.");
  } catch (failure) {
    return fail(502, failure instanceof Error ? failure.message : "시세를 가져오지 못했습니다.");
  }
});

/* ── 조회 ───────────────────────────────────────────────────── */

async function searchAssets(query: string) {
  const trimmed = query.trim();
  if (trimmed === "") return [];
  return parseSearch(await load(searchUrl(trimmed)));
}

async function fetchQuote(symbol: string) {
  return parseQuote(symbol, await load(quoteUrl(symbol)));
}

async function fetchRate(currency: string) {
  if (currency === "KRW") return { currency, price: "1", unit: "1", quoted_at: null };
  return parseRate(currency, await load(rateUrl(currency)));
}

/**
 * 하나가 실패해도 나머지는 돌려준다.
 * 상장폐지된 종목 하나 때문에 포트폴리오 전체 갱신이 막히면 안 되기 때문이다.
 */
async function settleAll<T>(keys: string[], loadOne: (key: string) => Promise<T>) {
  const settled = await Promise.allSettled(keys.map(loadOne));
  return settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
}

/* ── 네이버 호출 ────────────────────────────────────────────── */

async function load(url: string): Promise<Record<string, unknown>> {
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

/* ── 공통 ───────────────────────────────────────────────────── */

function list(raw: string | null, isValid: (value: string) => boolean) {
  if (raw === null) return [];
  return [...new Set(raw.split(",").map((item) => item.trim().toUpperCase()))]
    .filter(isValid)
    .slice(0, MAX_ITEMS);
}

function ok(body: unknown) {
  return json(200, body);
}

function fail(status: number, message: string) {
  return json(status, { message });
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}
