/** 실행기가 꺼져 있던 날의 추정값을 거래내역과 그날의 종가로 계산한 값으로 바꾼다. */

import { BASE_CURRENCY } from "../public/core/currency.js";
import { addDays } from "../public/core/dates.js";
import { PRICE_LOOKBACK_DAYS, balancesBetween, gapsOf, valueOn } from "./reconstruct.js";

/** @returns {Promise<number>} 확정한 날의 수. 계좌마다 따로 센다. */
export async function confirmPast(accounts, { store, today }) {
  let count = 0;
  for (const account of accounts) {
    for (const gap of gapsOf(account.history, today)) count += await confirmGap(account, gap, store);
  }
  return count;
}

async function confirmGap({ id, transactionsThrough }, { before, after }, store) {
  if (transactionsThrough === null || transactionsThrough < after) return 0;
  const balances = await store.loadBalances(id, [before, after]);
  const [first, last] = [before, after].map((date) => ({ date, balance: balances.get(date) ?? null }));
  if (first.balance === null || last.balance === null) return 0;

  const days = balancesBetween(first, last, await store.loadLedger(id, before));
  if (days === null) return 0;

  const { closes, rates } = await loadPrices(days, store);
  const rows = days
    .map(({ date, balance }) => ({ accountId: id, date, balance, value: valueOn(date, balance, closes, rates) }))
    .filter(({ value }) => value !== null)
    .map((row) => ({ ...row, isEstimate: false }));
  if (rows.length > 0) await store.recordDaily(rows);
  return rows.length;
}

async function loadPrices(days, store) {
  const items = days.flatMap(({ balance }) => balance);
  const symbols = [...new Set(items.map(([, symbol]) => symbol).filter((symbol) => symbol !== ""))];
  const currencies = [...new Set(items.map(([currency]) => currency).filter((code) => code !== BASE_CURRENCY))];
  const from = addDays(days[0].date, -PRICE_LOOKBACK_DAYS);
  const to = days.at(-1).date;
  const [closes, rates] = await Promise.all([
    store.loadCloses(symbols, from, to),
    store.loadPastRates(currencies, from, to),
  ]);
  return { closes, rates };
}
