/**
 * 증권사 잔고와 거래내역을 앱의 계좌에 반영한다.
 *
 * 증권사와 저장소를 직접 부르지 않고 넘겨받은 함수만 쓴다. 어느 증권사인지는 몰라도 된다.
 */

import { BASE_CURRENCY, labelOf } from "../public/core/currency.js";
import { ZERO, compare, dec, isZero } from "../public/core/decimal.js";
import { staleSymbols } from "../public/core/snapshot.js";

const NAME_LENGTH = 40; // DB 의 종목 이름 길이 제한
const EXCHANGE_SUFFIX = /\.[A-Z]$/; // 시세 함수는 나스닥 종목에 거래소 표시를 붙인다 (AAPL.O)

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_HISTORY_DAYS = 365; // 처음 연결했을 때 받을 거래내역
const OVERLAP_DAYS = 7; // 결제되면서 바뀔 수 있는 최근 거래는 다시 받는다.
const REQUEST_DAYS = 90; // 한 번에 묻는 기간

/**
 * 계좌를 차례로 동기화하고 오늘의 평가액을 남긴다. 한 계좌가 실패해도 나머지는 계속한다.
 * @param {{appKey: string, secretKey: string, tail: string}[]} keys 계좌마다 하나
 * @returns {Promise<{results: {name: string, error: string | null}[], isRecorded: boolean}>}
 */
export async function syncAll(keys, { broker, connect, store, now = new Date() }) {
  const { accounts } = await store.loadSnapshot();
  const results = [];
  for (const key of keys) {
    const account = accounts.find((item) => item.broker === broker && item.tail === key.tail);
    if (!account) {
      results.push({ name: `****${key.tail}`, error: "연결된 계좌가 앱에 없습니다. 실행기를 다시 켜 주세요." });
      continue;
    }
    try {
      await syncAccount(key, account, { connect, store, today: koreanDate(now) });
      results.push({ name: account.name, error: null });
    } catch (failure) {
      await store.reportSyncError(account.id, failure.message);
      results.push({ name: account.name, error: failure.message });
    }
  }
  return { results, isRecorded: await recordToday(store, now) };
}

async function syncAccount({ tail, ...keys }, account, { connect, store, today }) {
  const session = await connect(keys);
  try {
    // 키 파일의 이름이 바뀌어 있으면 다른 계좌의 잔고로 덮어쓰게 된다.
    if (!(await session.getAccountNumber()).endsWith(tail)) {
      throw new Error("키 파일 이름의 계좌번호와 실제 계좌가 다릅니다.");
    }
    const balance = await session.getBalance(account.kind);
    await store.applySync(account.id, await withQuoteSymbols(planSync(account.holdings, balance), store));
    await syncTransactions(session, account, store, today);
  } finally {
    // 폐기하지 못한 토큰은 하루 안에 만료된다.
    await session.close().catch(() => {});
  }
}

/** 기간을 나누어 받는 대로 저장한다. 중간에 실패하면 다음에는 저장한 곳부터 이어서 받는다. */
async function syncTransactions(session, account, store, today) {
  let from =
    account.transactionsThrough === null
      ? addDays(today, -FIRST_HISTORY_DAYS)
      : addDays(account.transactionsThrough, -OVERLAP_DAYS);
  try {
    while (from <= today) {
      const end = addDays(from, REQUEST_DAYS - 1);
      const to = end < today ? end : today;
      await store.applyTransactions(account.id, from, to, await session.getTransactions(account.kind, from, to));
      from = addDays(to, 1);
    }
  } catch (failure) {
    throw new Error(`잔고는 반영했지만 거래내역을 가져오지 못했습니다. ${failure.message}`);
  }
}

/** @param {string} date "2026-12-26" */
function addDays(date, days) {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * 지금 저장된 자산을 증권사 잔고와 같게 만드는 변경 목록.
 *
 * - 사용자가 정한 이름과 분류는 바꾸지 않는다.
 * - 증권사에 없는 종목은 지우지 않고 수량을 0 으로 둔다. 분류가 남아야 다시 살 수 있다.
 * - 종목 코드 없이 직접 입력한 자산은 이름이 같을 때만 증권사의 종목으로 본다. 나머지는 그대로 둔다.
 *
 * @param {object[]} holdings 자산 현황(snapshot)의 보유 자산
 * @param {{currency: string, securities: object[], cash: import("../public/core/decimal.js").Dec}[]} balance
 */
export function planSync(holdings, balance) {
  const updates = [];
  const inserts = [];
  for (const { currency, securities, cash } of balance) {
    const items = securities.filter((item) => !isZero(item.quantity));
    assertUsable(items, cash, currency);

    const own = holdings.filter((holding) => holding.currency === currency);
    const owned = own.filter((holding) => holding.kind === "security");
    const held = owned.filter((holding) => holding.symbol !== "" && !isZero(holding.quantity));
    if (items.length === 0 && held.length > 0) {
      throw new Error(
        `증권사가 ${currency} 종목이 하나도 없다고 답해 반영하지 않았습니다. 모두 판 것이 맞으면 앱에서 수량을 0으로 바꿔 주세요.`,
      );
    }

    const matched = new Set();
    for (const item of items) {
      const holding =
        owned.find(({ symbol }) => isSameSymbol(symbol, item.symbol)) ??
        owned.find(({ symbol, name }) => symbol === "" && name === item.name);
      const { quantity, price } = item;
      if (holding) {
        matched.add(holding.id);
        updates.push({ id: holding.id, symbol: holding.symbol || item.symbol, quantity, price });
      } else {
        const name = item.name.slice(0, NAME_LENGTH);
        inserts.push({ kind: "security", name, symbol: item.symbol, currency, quantity, price });
      }
    }
    for (const { id, symbol } of held.filter((holding) => !matched.has(holding.id))) {
      updates.push({ id, symbol, quantity: ZERO, price: null });
    }

    const money = own.find((holding) => holding.kind === "cash");
    if (money) updates.push({ id: money.id, symbol: "", quantity: cash, price: null });
    else if (!isZero(cash)) {
      inserts.push({ kind: "cash", name: labelOf(currency), symbol: "", currency, quantity: cash, price: dec("1") });
    }
  }
  return { updates, inserts };
}

function isSameSymbol(saved, symbol) {
  return saved === symbol || saved.replace(EXCHANGE_SUFFIX, "") === symbol;
}

function assertUsable(items, cash, currency) {
  if (compare(cash, ZERO) < 0) {
    throw new Error(`${currency} 예수금이 마이너스라 반영하지 않았습니다. 미수나 환전 대기를 확인해 주세요.`);
  }
  const broken = items.find(({ quantity, price }) => compare(quantity, ZERO) < 0 || compare(price, ZERO) <= 0);
  if (broken) throw new Error(`${broken.name}의 수량이나 현재가가 올바르지 않아 반영하지 않았습니다.`);
}

/** 새로 생긴 해외 종목은 앱의 시세 갱신이 알아보는 코드로 바꾼다. 찾지 못하면 증권사의 코드를 그대로 쓴다. */
async function withQuoteSymbols({ updates, inserts }, store) {
  const resolved = [];
  for (const row of inserts) {
    if (row.kind !== "security" || row.currency === BASE_CURRENCY) {
      resolved.push(row);
      continue;
    }
    const found = await store.searchAssets(row.symbol).catch(() => []);
    const match = found.find(({ symbol }) => isSameSymbol(symbol, row.symbol));
    resolved.push({ ...row, symbol: match?.symbol ?? row.symbol });
  }
  return { updates, inserts: resolved };
}

/**
 * 직접 입력한 계좌까지 포함해 오늘의 평가액을 남긴다. 환율을 모르는 자산이 있으면 그날의 합계가 틀리므로
 * 남기지 않는다. 아직 한 번도 읽지 못한 계좌만 빼고 남기며, 추이는 처음 읽은 날부터 그 계좌를 더한다.
 */
async function recordToday(store, now) {
  const { accounts, missingCurrencies } = await refreshed(store);
  if (missingCurrencies.length > 0) return false;
  const known = accounts.filter(({ total }) => total !== null);
  if (known.length > 0) await store.recordDaily(koreanDate(now), known);
  return true;
}

/** 시세를 갱신하지 못해도 저장된 가격으로 계산한다. 앱의 화면도 같은 값을 보여준다. */
async function refreshed(store) {
  const snapshot = await store.loadSnapshot();
  const symbols = staleSymbols(snapshot);
  if (symbols.length === 0) return snapshot;
  await store.refreshPrices(symbols).catch(() => {});
  return store.loadSnapshot();
}

/** "2026-12-26" */
function koreanDate(now) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(now);
}
