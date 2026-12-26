/** 한국 시간 기준의 날짜. "2026-12-26" 형식이라 문자열로 앞뒤를 비교할 수 있다. */

const DAY_MS = 24 * 60 * 60 * 1000;

export function koreanDate(now) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(now);
}

export function addDays(date, days) {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}
