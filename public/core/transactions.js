/** 거래내역의 분류와, 그것으로 계산하는 순입금과 수익. */

import { BASE_CURRENCY } from "./currency.js";
import { ZERO, add, subtract, sum } from "./decimal.js";

const EXCHANGE = /환전/;
const INCOME = /배당|분배|이용료|이자/;
const COST = /세금|소득세|주민세|수수료|이자/;

/**
 * 증권사는 배당과 이자도 '입금' 으로 준다. 내가 넣은 돈과 구분해야 수익을 알 수 있어 적요로 가린다.
 * @param {{flow: "buy" | "sell" | "in" | "out" | "other", remark: string}} transaction
 * @returns {"buy" | "sell" | "deposit" | "withdrawal" | "income" | "cost" | "other"}
 */
export function kindOf({ flow, remark }) {
  if (flow === "buy" || flow === "sell") return flow;
  if (flow === "other" || EXCHANGE.test(remark)) return "other";
  if (flow === "in") return INCOME.test(remark) ? "income" : "deposit";
  return COST.test(remark) ? "cost" : "withdrawal";
}

/**
 * since 이후 계좌에 넣은 돈을 뺀 실제 수익. 계좌마다 기간 안의 첫 기록을 기준으로 삼으므로,
 * 중간에 추가한 계좌의 원래 자산은 수익으로 세지 않는다. 배당과 이자는 수익에, 세금과 수수료는 손실에 들어간다.
 *
 * 추정값은 마지막으로 읽은 잔고로 계산한 것이라 그 뒤의 입출금이 들어 있지 않다. 그래서 시작은 확정값을 쓰고,
 * 거래내역은 마지막 확정값까지만 있으면 된다.
 *
 * 거래내역이 없는 직접 입력 계좌는 뺀다. 계산할 계좌가 없으면 null.
 * @param {object[]} accounts 자산 현황(snapshot)의 계좌
 * @param {string} since "2026-12-26"
 * @returns {{netDeposit: import("./decimal.js").Dec, profit: import("./decimal.js").Dec}
 *   | {unknownReason: "pending" | "foreign"} | null}
 */
export function profitSince(accounts, since) {
  const parts = accounts
    .filter((account) => account.tail !== null)
    .map((account) => ({ ...account, points: account.history.filter(({ date }) => date >= since) }))
    .filter(({ points }) => points.length > 0);
  if (parts.length === 0) return null;

  let [netDeposit, profit] = [ZERO, ZERO];
  for (const { points, cashFlows, transactionsThrough } of parts) {
    const confirmed = points.filter(({ isEstimate }) => !isEstimate);
    const [first, last] = [confirmed[0] ?? points[0], points.at(-1)];
    const isPending = confirmed.length > 0 && transactionsThrough < confirmed.at(-1).date;
    if (cashFlows === null || transactionsThrough === null || isPending) {
      return { unknownReason: "pending" };
    }
    const own = cashFlows
      .filter(({ date }) => date > first.date && date <= last.date)
      .map((flow) => ({ ...flow, kind: kindOf(flow) }))
      .filter(({ kind }) => kind === "deposit" || kind === "withdrawal");
    // 입금한 날의 환율을 모르므로 외화로 넣거나 뺀 돈은 원화로 바꿀 수 없다.
    if (own.some(({ currency }) => currency !== BASE_CURRENCY)) return { unknownReason: "foreign" };
    const amountOf = (kind) => sum(own.filter((flow) => flow.kind === kind).map(({ amount }) => amount));
    const deposited = subtract(amountOf("deposit"), amountOf("withdrawal"));
    netDeposit = add(netDeposit, deposited);
    profit = add(profit, subtract(subtract(last.value, first.value), deposited));
  }
  return { netDeposit, profit };
}
