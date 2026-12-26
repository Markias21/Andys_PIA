/**
 * 절세를 위해 팔았다가 다시 사는 종목의 진행 상태.
 *
 * 같은 날 다시 사면 증권사에 따라 손익이 다르게 계산될 수 있으므로, 판 다음 거래일부터 사라고 알린다.
 * 팔고 다시 산 것은 DB 가 보유 수량의 변화로 알아낸다(schema.sql 의 pia_track_rebuy). 날짜는 모두 미국 동부 기준이다.
 */

import { addDays, nextWeekday } from "./dates.js";
import { ZERO, compare, dec, subtract, wholeQuotient } from "./decimal.js";

const GAIN_UPDATE_DAYS = 5; // 판 결과가 결제되어 올해 손익에 들어올 때까지. 그 전에는 새로 추천하지 않는다

/**
 * @param {object[]} rows DB 의 pia_rebuys 행
 * @param {object[]} accounts 자산 현황(snapshot)의 계좌
 * @param {{isClosed: boolean, usToday: string}} context isClosed 는 올해 손익에 넣을 매도가 마감되었는지
 * @returns {{holdingId: number, accountId: number, accountName: string, investmentId: number | null, name: string,
 *            currency: string, price: object, quantity: object, isNotified: boolean,
 *            state: "planned" | "waiting" | "ready" | "done", rebuyFrom: string | null}[]}
 *          planned 는 아직 팔지 않음, waiting 은 팔았지만 아직 사면 안 됨, ready 는 살 수 있음, done 은 다시 삼
 */
export function rebuyItems(rows, accounts, { isClosed, usToday }) {
  const places = new Map(accounts.flatMap((account) => account.holdings.map((holding) => [holding.id, { account, holding }])));
  return rows.flatMap((row) => {
    const { account, holding } = places.get(row.holding_id);
    const item = {
      holdingId: holding.id,
      accountId: account.id,
      accountName: account.name,
      investmentId: account.investmentId,
      name: holding.name,
      currency: holding.currency,
      price: holding.price,
      isNotified: row.is_notified,
      rebuyFrom: null,
    };
    if (row.bought_on !== null) {
      const isRecent = usToday <= addDays(row.bought_on, GAIN_UPDATE_DAYS);
      return isRecent ? [{ ...item, state: "done", quantity: dec(row.sell_quantity) }] : [];
    }
    if (row.sold_on === null) {
      const isStale = isClosed || row.planned_on.slice(0, 4) !== usToday.slice(0, 4);
      return isStale ? [] : [{ ...item, state: "planned", quantity: dec(row.sell_quantity) }];
    }
    const missing = subtract(row.held_quantity, holding.quantity);
    if (compare(missing, ZERO) <= 0) return [];
    const rebuyFrom = nextWeekday(row.sold_on);
    const state = usToday >= rebuyFrom ? "ready" : "waiting";
    return [{ ...item, state, quantity: wholeQuotient(missing, 1), rebuyFrom }];
  });
}

/** 팔고 아직 다시 사지 않은 종목인지. 이때의 비중은 잠시 어긋난 것이다. */
export function isAwaitingRebuy({ state }) {
  return state === "waiting" || state === "ready";
}
