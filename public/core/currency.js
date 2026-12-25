/**
 * 앱이 다루는 통화.
 *
 * 모든 평가액은 원화로 환산해 비교한다. 여기 있는 통화만 환율을 조회할 수 있으므로
 * 목록에 없는 통화는 입력 단계에서 막는다.
 */

export const BASE_CURRENCY = "KRW";

/** 화면의 통화 선택 목록. 첫 번째가 기본값이다. */
export const CURRENCIES = [
  { code: "KRW", label: "원화 KRW", symbol: "₩" },
  { code: "USD", label: "미국 달러 USD", symbol: "$" },
  { code: "JPY", label: "일본 엔 JPY", symbol: "¥" },
  { code: "EUR", label: "유로 EUR", symbol: "€" },
  { code: "CNY", label: "중국 위안 CNY", symbol: "¥" },
  { code: "GBP", label: "영국 파운드 GBP", symbol: "£" },
  { code: "HKD", label: "홍콩 달러 HKD", symbol: "HK$" },
];

const BY_CODE = new Map(CURRENCIES.map((currency) => [currency.code, currency]));

export function isSupportedCurrency(code) {
  return BY_CODE.has(code);
}

/**
 * 통화 코드에 붙일 이름. 목록에 없는 코드는 코드 그대로 적는다.
 */
export function labelOf(code) {
  return BY_CODE.get(code)?.label ?? code;
}

/** 원화가 아닌 금액을 그 통화 기호로 적는다. 예: USD 319.7 → "$319.7" */
export function inCurrency(amount, code) {
  return `${BY_CODE.get(code)?.symbol ?? `${code} `}${amount}`;
}
