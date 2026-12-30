/**
 * 네이버 증권에서 시세와 환율을 받아 온다. 시세 함수(pia-quotes)와 알림 함수(pia-notify)가 함께 쓴다.
 */

import { GOLD_SYMBOL } from "../../../public/core/premium.js";
import {
  chartUrl,
  fundUrl,
  goldPageUrl,
  isDomesticFund,
  isGold,
  isUntaxed,
  navUrl,
  parseChart,
  parseFundKind,
  parseFundTax,
  parseNav,
  parsePage,
  parseQuote,
  parseRate,
  parseSearch,
  quoteUnit,
  quoteUrl,
  ratePageUrl,
  rateUrl,
  searchUrl,
} from "./naver.js";
import { WORLD_GOLD_URLS, deviationPct, goldPremiumPct } from "./premium.js";
import { YAHOO_HEADERS } from "./yahoo.js";

// 네이버는 사람이 쓰는 브라우저를 기대한다. 기본 UA 로는 403 이 온다.
const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "application/json",
};

const CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 500;
const UPSTREAM_TIMEOUT_MS = 8_000;
const MAX_PAGES = 8; // 지난 시세를 거슬러 올라갈 한도. 한 쪽이 60일이라 1년 반이 넘는다.

/** 같은 종목을 여러 화면이 잇달아 물어도 제공처를 한 번만 부르게 한다. 주소 → {at, value} */
const cache = new Map();

export async function searchAssets(query) {
  const trimmed = query.trim();
  if (trimmed === "") return [];
  return parseSearch(await load(searchUrl(trimmed)));
}

/** 가져오지 못한 종목은 빠진다. is_gain_taxed 는 국내 종목의 매매차익에 세금이 붙는지이고, 모르면 null 이다. */
export function fetchQuotes(symbols) {
  return settleAll(symbols, async (symbol) => {
    const payload = await load(quoteUrl(symbol));
    return { ...parseQuote(symbol, payload), is_gain_taxed: await loadTaxedness(symbol, payload) };
  });
}

async function loadTaxedness(symbol, payload) {
  if (isUntaxed(symbol, payload)) return false;
  if (!isDomesticFund(symbol, payload)) return null;
  // 과세 여부를 받지 못해도 시세는 돌려준다.
  return load(fundUrl(symbol)).then(parseFundTax, () => null);
}

/**
 * 국내 금이 국제 금값보다 몇 % 비싼지와, 국내 채권 ETF 의 지금 괴리율. 다른 종목과 가져오지 못한 채권은 빠진다.
 * 국내 금은 종목이 여럿이어도 하나이고, 확인하지 못했으면 pct 가 null 이다.
 * @returns {Promise<{gold: {pct: import("../../../public/core/decimal.js").Dec | null} | null,
 *                    bonds: {symbol: string, name: string, date: string, pct: import("../../../public/core/decimal.js").Dec}[]}>}
 */
export async function fetchPremiums(symbols) {
  const funds = await settleAll(symbols.filter((symbol) => !isGold(symbol)), async (symbol) => {
    const basic = await load(quoteUrl(symbol));
    const kind = isDomesticFund(symbol, basic) ? parseFundKind(await load(fundUrl(symbol))) : null;
    if (kind !== "bond") return { kind };
    const { name, price, traded_at } = parseQuote(symbol, basic);
    if (traded_at === null) throw new Error(`거래 시각이 없습니다: ${symbol}`);
    const pct = deviationPct({ price, nav: parseNav(await load(navUrl(symbol))) });
    return { kind, symbol, name, date: traded_at.slice(0, 10), pct };
  });
  const hasGold = symbols.some(isGold) || funds.some(({ kind }) => kind === "gold");
  return {
    gold: hasGold ? { pct: await loadGoldPremium() } : null,
    bonds: funds.filter(({ kind }) => kind === "bond").map(({ symbol, name, date, pct }) => ({ symbol, name, date, pct })),
  };
}

/** 금을 확인하지 못해도 채권은 돌려준다. */
async function loadGoldPremium() {
  try {
    const [quote, ...world] = await Promise.all([load(quoteUrl(GOLD_SYMBOL)), ...WORLD_GOLD_URLS.map(loadYahoo)]);
    return goldPremiumPct(parseQuote(GOLD_SYMBOL, quote), world);
  } catch (failure) {
    console.error(failure);
    return null;
  }
}

export const loadYahoo = (url) => load(url, YAHOO_HEADERS);

/** 가져오지 못한 통화는 빠진다. */
export function fetchRates(currencies) {
  return settleAll(currencies, async (currency) =>
    currency === "KRW"
      ? { currency, price: "1", unit: "1", quoted_at: null }
      : parseRate(currency, await load(rateUrl(currency))),
  );
}

/** 날짜별 종가 [날짜, 종가] 를 날짜순으로 준다. 가져오지 못한 종목은 빠진다. */
export function fetchCloses(symbols, from, to) {
  return settleAll(symbols, async (symbol) => ({
    symbol,
    days: isGold(symbol)
      ? await loadPages((page) => goldPageUrl(symbol, page), from, to)
      : parseChart(await load(chartUrl(symbol, from, to))),
  }));
}

/** 날짜별 고시 환율. 가져오지 못한 통화는 빠진다. */
export function fetchPastRates(currencies, from, to) {
  return settleAll(currencies, async (currency) => ({
    currency,
    unit: quoteUnit(currency),
    days: await loadPages((page) => ratePageUrl(currency, page), from, to),
  }));
}

async function loadPages(urlOf, from, to) {
  const days = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const rows = parsePage(await load(urlOf(page)));
    days.push(...rows);
    if (rows.length === 0 || rows.at(-1)[0] <= from) break;
  }
  return days.filter(([date]) => date >= from && date <= to).reverse();
}

/**
 * 하나가 실패해도 나머지는 돌려준다.
 * 상장폐지된 종목 하나 때문에 포트폴리오 전체 갱신이 막히면 안 되기 때문이다.
 */
async function settleAll(keys, loadOne) {
  const settled = await Promise.allSettled(keys.map(loadOne));
  return settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
}

async function load(url, headers = BROWSER_HEADERS) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return JSON.parse(hit.value);

  const response = await fetch(url, {
    headers,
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
