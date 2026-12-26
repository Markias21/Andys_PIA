/** 계좌를 가리지 않고 같은 종목을 합친 목록. 홈과 액티브 투자에서 쓴다. */

import { ZERO, compare } from "../core/decimal.js";
import { mergeHoldings } from "../core/snapshot.js";
import { card, el, money, percent } from "../ui.js";

/** @param {{accounts: object[], total: object | null}} scope 보여줄 계좌와 그 합계. 보유 종목이 없으면 null 을 준다. */
export function mergedHoldingsCard({ accounts, total }) {
  const holdings = mergeHoldings(accounts);
  if (holdings.length === 0) return null;
  const share = (value) =>
    total === null || compare(total, ZERO) === 0 ? null : percent((Number(value) / Number(total)) * 100);
  return card(
    "종목별 자산",
    holdings.map(({ name, value, accountNames }) =>
      el(
        "div",
        { class: "row" },
        el("span", { class: "row__name" }, name, el("span", { class: "row__meta", text: accountNames.join(", ") })),
        el("span", { class: "row__value" }, money(value), el("span", { class: "row__meta", text: share(value) })),
      ),
    ),
  );
}
