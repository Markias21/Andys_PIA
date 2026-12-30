/** 날짜 계산. "2026-12-26" 형식이라 문자열로 앞뒤를 비교할 수 있다. */

const DAY_MS = 24 * 60 * 60 * 1000;

const SATURDAY = 6;

/** 미국 장의 날짜. 한국 시간으로 자정을 넘겨도 한 거래일이다. */
export function newYorkDate(now) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
}

/** 그다음 평일. 휴장일은 알지 못한다. */
export function nextWeekday(date) {
  const next = addDays(date, 1);
  const day = new Date(next).getUTCDay();
  return day === 0 || day === SATURDAY ? nextWeekday(next) : next;
}

export function koreanDate(now) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(now);
}

/** 지난달. 예: "2027-01-01" → "2026-12" */
export function lastMonth(date) {
  return addDays(`${date.slice(0, 7)}-01`, -1).slice(0, 7);
}

export function addDays(date, days) {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}
