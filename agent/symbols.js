const EXCHANGE_SUFFIX = /\.[A-Z]$/; // 시세 함수는 나스닥 종목에 거래소 표시를 붙인다 (AAPL.O)

/** 앱에 저장한 코드와 증권사의 코드가 같은 종목인지. 증권사는 거래소 표시를 붙이지 않는다. */
export function isSameSymbol(saved, symbol) {
  return saved === symbol || saved.replace(EXCHANGE_SUFFIX, "") === symbol;
}
