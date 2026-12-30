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
 *   GET ?closes=005930&from=2026-12-01&to=2026-12-26  → { closes: [{symbol, days: [[날짜, 종가]]}] }
 *   GET ?past_rates=USD&from=…&to=…                   → { rates: [{currency, unit, days: [[날짜, 환율]]}] }
 *   GET ?premiums=411060,471230  → { gold: {excess} | null, bonds: [{symbol, name, date, pct}] }
 */

import { fetchCloses, fetchPastRates, fetchPremiums, fetchQuotes, fetchRates, searchAssets } from "./market.js";
import { isCurrency, isDate, isSymbol } from "./naver.js";
import { signedInUser } from "./session.js";

// 브라우저는 앱이 올라간 오리진에서 오지만 그 주소는 배포처마다 다르다.
// 시세는 공개 정보이고 로그인 여부를 따로 확인하므로 오리진은 제한하지 않는다.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const MAX_ITEMS = 50; // 한 번에 조회할 종목·통화 수 상한

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "GET") return fail(405, "GET 만 지원합니다.");

  const params = new URL(request.url).searchParams;
  try {
    if ((await signedInUser(request.headers, Deno.env.get("SUPABASE_URL"))) === null) {
      return fail(401, "로그인이 필요합니다.");
    }

    const search = params.get("search");
    if (search !== null) return ok({ items: await searchAssets(search) });

    const symbols = list(params.get("symbols"), isSymbol);
    if (symbols.length > 0) return ok({ quotes: await fetchQuotes(symbols) });

    const currencies = list(params.get("rates"), isCurrency);
    if (currencies.length > 0) return ok({ rates: await fetchRates(currencies) });

    const premiumSymbols = list(params.get("premiums"), isSymbol);
    if (premiumSymbols.length > 0) return ok(await fetchPremiums(premiumSymbols));

    const [from, to] = [params.get("from"), params.get("to")];
    if (isDate(from) && isDate(to)) {
      const pastSymbols = list(params.get("closes"), isSymbol);
      if (pastSymbols.length > 0) return ok({ closes: await fetchCloses(pastSymbols, from, to) });

      const pastCurrencies = list(params.get("past_rates"), isCurrency);
      if (pastCurrencies.length > 0) return ok({ rates: await fetchPastRates(pastCurrencies, from, to) });
    }

    return fail(400, "search, symbols, rates, premiums 중 하나나, 기간과 함께 closes, past_rates 중 하나가 필요합니다.");
  } catch (failure) {
    return fail(502, failure instanceof Error ? failure.message : "시세를 가져오지 못했습니다.");
  }
});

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
