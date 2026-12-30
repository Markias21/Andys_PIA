/** 야후 파이낸스의 주소와 헤더. 네이버에 없는 분배금, 국제 금값, 시간별 시세를 받을 때 쓴다. */

export const YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart";

// 야후는 브라우저의 긴 User-Agent 를 흉내 내면 429 로 거부하고, 이 값은 받아 준다.
export const YAHOO_HEADERS = { "User-Agent": "Mozilla/5.0" };
