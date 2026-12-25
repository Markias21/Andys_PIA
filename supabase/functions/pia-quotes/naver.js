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
    unit: QUOTE_UNITS.get(currency) ?? "1",
    quoted_at: payload.exchangeInfo.localTradedAt ?? null,
  };
}

/* ── 공통 ───────────────────────────────────────────────────── */

/** "257,000" → "257000". 십진수로 읽을 수 없으면 null. */
function decimalText(value) {
  if (typeof value !== "string") return null;
  const stripped = value.replaceAll(",", "").trim();
  return /^-?\d+(\.\d+)?$/.test(stripped) ? stripped : null;
}
