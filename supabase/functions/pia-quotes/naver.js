/**
 * 네이버 증권 주소를 만들고 응답을 앱이 쓰는 모양으로 바꾸는 순수 함수들.
 *
 * Edge Function(Deno)과 테스트(Node)가 함께 쓰므로 fetch·Deno 같은
 * 런타임 API 를 여기에 두지 않는다. 네이버 응답 모양을 아는 곳은 여기뿐이다.
 */

// 국내 종목 코드는 숫자로 시작하는 여섯 자리다 (005930, 0162Z0).
// 해외 티커는 숫자로 시작하지 않으므로 이 규칙만으로 갈린다 (VOO, AAPL.O).
const DOMESTIC_CODE = /^\d[0-9A-Z]{5}$/;

// KRX 금현물 코드 (M04020000 = 금 99.99_1kg). 가격은 1g 단위로 고시된다.
const GOLD_CODE = /^M\d{8}$/;

const SYMBOL = /^[0-9A-Z][0-9A-Z.]{0,19}$/;
const CURRENCY = /^[A-Z]{3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const PAGE_SIZE = 60; // 네이버가 한 번에 주는 가장 많은 날수

// 네이버 고시 환율은 통화마다 단위가 다르다. 엔화만 100엔당 원화로 나온다.
const QUOTE_UNITS = new Map([["JPY", "100"]]);

export function isSymbol(value) {
  return typeof value === "string" && SYMBOL.test(value);
}

export function isCurrency(value) {
  return typeof value === "string" && CURRENCY.test(value);
}

/* ── 종목 검색 ──────────────────────────────────────────────── */

export function searchUrl(query) {
  // target=stock 하나로 국내 주식·ETF 와 해외 주식·ETF 가 함께 나온다.
  return `https://ac.stock.naver.com/ac?${new URLSearchParams({ q: query, target: "stock" })}`;
}

export function parseSearch(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  return items
    .filter((item) => isSymbol(item?.reutersCode))
    .map((item) => ({
      symbol: item.reutersCode,
      name: String(item.name ?? ""),
      market: String(item.typeName ?? ""),
      nation: String(item.nationName ?? ""),
    }));
}

/* ── 시세 ───────────────────────────────────────────────────── */

export function quoteUrl(symbol) {
  if (GOLD_CODE.test(symbol)) return `https://api.stock.naver.com/marketindex/metals/${symbol}`;
  return DOMESTIC_CODE.test(symbol)
    ? `https://m.stock.naver.com/api/stock/${symbol}/basic`
    : `https://api.stock.naver.com/stock/${symbol}/basic`;
}

/**
 * @returns {{symbol: string, name: string, price: string, currency: string, market: string,
 *            traded_at: string | null}}
 */
export function parseQuote(symbol, payload) {
  const price = decimalText(payload?.closePrice);
  if (price === null) throw new Error(`시세를 찾을 수 없습니다: ${symbol}`);

  return {
    symbol,
    name: String(payload.stockName ?? payload.name ?? symbol),
    price,
    // 국내 종목과 금현물 응답에는 currencyType 이 없다. 원화로 본다.
    currency: payload.currencyType?.code ?? "KRW",
    market: String(payload.stockExchangeType?.nameKor ?? ""),
    traded_at: payload.localTradedAt ?? null,
  };
}

/* ── 과세 유형 ──────────────────────────────────────────────── */

// 네이버 ETF 응답의 taxationTypeCode. 키움 명세(ka40004)의 과세유형과 같은 순서이고,
// 1(KODEX 200)과 2(TIGER 미국S&P500, KODEX 국고채3년)는 실제 응답으로 확인했다.
const IS_GAIN_TAXED = new Map([["1", false], ["2", true], ["5", true]]);

/** 과세 여부를 따로 물어야 하는 국내 상장 ETF 인지. */
export function isDomesticFund(symbol, payload) {
  return DOMESTIC_CODE.test(symbol) && payload?.stockEndType === "etf";
}

export function fundUrl(symbol) {
  return `https://m.stock.naver.com/api/stock/${symbol}/etfAnalysis`;
}

/** 매매차익에 배당소득세가 붙는지. 모르는 유형이면 null. */
export function parseFundTax(payload) {
  return IS_GAIN_TAXED.get(payload?.taxationTypeCode) ?? null;
}

const HALF = 50;

/**
 * 웃돈이나 괴리율을 지켜볼 ETF 인지. 지켜볼 까닭이 없으면 null.
 * 해외 채권은 한국 장중에 NAV 가 실제 가격을 따라가지 못해, 괴리율만으로는 비싼지 알 수 없으므로 뺀다.
 * @returns {"gold" | "bond" | null}
 */
export function parseFundKind(payload) {
  if (String(payload?.etfBaseIndex ?? "").includes("KRX 금현물")) return "gold";
  const isBond = payload?.themeReturns?.themeLargeCodeDesc === "채권";
  const korea = payload?.countryPortfolioList?.find(({ detailTypeCode }) => detailTypeCode === "KR");
  return isBond && korea?.weight > HALF ? "bond" : null;
}

export function navUrl(symbol) {
  return `https://m.stock.naver.com/api/stock/${symbol}/integration`;
}

/** 지금의 NAV. etfKeyIndicator 의 nav 는 전날 값이라 쓰지 않는다. */
export function parseNav(payload) {
  const nav = decimalText(payload?.totalInfos?.find(({ code }) => code === "nav")?.value);
  if (nav === null) throw new Error("NAV 를 찾을 수 없습니다.");
  return nav;
}

/** ETF 가 아닌 국내 종목. 상장주식과 금현물은 소액 투자자의 매매차익에 세금이 없다. 해외 종목은 통화로 가린다. */
export function isUntaxed(symbol, payload) {
  return GOLD_CODE.test(symbol) || (DOMESTIC_CODE.test(symbol) && payload?.stockEndType === "stock");
}

/* ── 지난 종가와 환율 ───────────────────────────────────────── */

export function isGold(symbol) {
  return GOLD_CODE.test(symbol);
}

export function isDate(value) {
  return typeof value === "string" && DATE.test(value);
}

/** 국내와 해외 종목의 일봉. 날짜는 "2026-12-26" 형식이며 양 끝을 포함한다. */
export function chartUrl(symbol, from, to) {
  const place = DOMESTIC_CODE.test(symbol) ? "domestic" : "foreign";
  const period = { startDateTime: `${compact(from)}0000`, endDateTime: `${compact(to)}2359` };
  return `https://api.stock.naver.com/chart/${place}/item/${symbol}/day?${new URLSearchParams(period)}`;
}

/** @returns {[date: string, close: string][]} 날짜순 */
export function parseChart(payload) {
  if (!Array.isArray(payload)) throw new Error("지난 시세를 찾을 수 없습니다.");
  return payload.map(({ localDate, closePrice }) => [
    String(localDate).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3"),
    String(closePrice),
  ]);
}

/** 금현물과 환율은 기간으로 물을 수 없고, 최근 날짜부터 한 쪽씩 준다. */
export function goldPageUrl(symbol, page) {
  return `https://api.stock.naver.com/marketindex/metals/${symbol}/prices?page=${page}&pageSize=${PAGE_SIZE}`;
}

export function ratePageUrl(currency, page) {
  return `https://api.stock.naver.com/marketindex/exchange/FX_${currency}KRW/prices?page=${page}&pageSize=${PAGE_SIZE}`;
}

/** @returns {[date: string, close: string][]} 최근 날짜부터 */
export function parsePage(payload) {
  if (!Array.isArray(payload)) throw new Error("지난 시세를 찾을 수 없습니다.");
  return payload.map(({ localTradedAt, closePrice }) => {
    const price = decimalText(closePrice);
    if (price === null) throw new Error("지난 시세에 숫자가 아닌 값이 있습니다.");
    return [String(localTradedAt).slice(0, 10), price];
  });
}

export function quoteUnit(currency) {
  return QUOTE_UNITS.get(currency) ?? "1";
}

/* ── 환율 ───────────────────────────────────────────────────── */

export function rateUrl(currency) {
  return `https://api.stock.naver.com/marketindex/exchange/FX_${currency}KRW`;
}

/**
 * 원화 환산에 쓸 고시 환율. price / unit 이 통화 1단위당 원화다.
 * 나눗셈을 여기서 하지 않는 것은 부동소수점을 거치지 않기 위해서다
 * (호출하는 쪽이 decimal.js 로 나눈다).
 *
 * @returns {{currency: string, price: string, unit: string, quoted_at: string | null}}
 */
export function parseRate(currency, payload) {
  const price = decimalText(payload?.exchangeInfo?.calcPrice);
  if (price === null) throw new Error(`환율을 찾을 수 없습니다: ${currency}`);

  return {
    currency,
    price,
    unit: quoteUnit(currency),
    quoted_at: payload.exchangeInfo.localTradedAt ?? null,
  };
}

/* ── 공통 ───────────────────────────────────────────────────── */

function compact(date) {
  return date.replaceAll("-", "");
}

/** "257,000" → "257000". 십진수로 읽을 수 없으면 null. */
function decimalText(value) {
  if (typeof value !== "string") return null;
  const stripped = value.replaceAll(",", "").trim();
  return /^-?\d+(\.\d+)?$/.test(stripped) ? stripped : null;
}
