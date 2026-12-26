/** 올해 확정한 해외주식 손익. 세금은 판 날이 아니라 결제된 날의 해에 매긴다. */

import { addDays } from "../public/core/dates.js";
import { ZERO, add } from "../public/core/decimal.js";
import { isSameSymbol } from "./symbols.js";

const SETTLEMENT_DAYS = 2; // 실제 거래내역에서 미국 주식은 체결일 이틀 뒤부터 결제된다
const BOUNDARY_DAYS = 14; // 연말에 팔아 해를 넘겨 결제되는 거래까지 읽는다

/**
 * @param {{getOverseasGains: Function}} session 증권사 연결
 * @param {(since: string) => Promise<object[]>} loadLedger 저장한 거래내역을 읽는 함수
 * @param {string} today "2026-12-26"
 * @returns {Promise<{year: number, amount: import("../public/core/decimal.js").Dec}>}
 */
export async function overseasGainOf(session, loadLedger, today) {
  const year = today.slice(0, 4);
  const since = addDays(`${year}-01-01`, -BOUNDARY_DAYS);
  const gains = await session.getOverseasGains(since, today);
  const sells = gains.length === 0 ? [] : (await loadLedger(since)).filter(({ flow }) => flow === "sell");
  return {
    year: Number(year),
    amount: gains
      .filter((gain) => settledOn(gain, sells).startsWith(year))
      .reduce((total, { amount }) => add(total, amount), ZERO),
  };
}

/** 증권사가 준 매도일이 체결일인지 결제일인지는 거래내역에서 찾아 가린다. 아직 결제 전이면 체결일로 셈한다. */
function settledOn({ date, symbol }, sells) {
  const own = sells.filter((sell) => isSameSymbol(sell.symbol, symbol));
  const match = own.find(({ tradedOn }) => tradedOn === date) ?? own.find((sell) => sell.date === date);
  return match?.date ?? addDays(date, SETTLEMENT_DAYS);
}
