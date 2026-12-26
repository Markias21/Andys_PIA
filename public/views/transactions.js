/** 계좌의 거래내역. 양이 많을 수 있어 자산 현황과 따로, 나누어 읽는다. */

import { kindOf } from "../core/transactions.js";
import { backLink, card, el, messageOf, moneyIn, pageHead, quantityIn } from "../ui.js";

const PAGE_SIZE = 50;
const KIND_LABELS = {
  buy: "매수",
  sell: "매도",
  deposit: "입금",
  withdrawal: "출금",
  income: "배당·이자",
  cost: "세금·수수료",
  other: "기타",
};

/** @param {{onLoad: (offset: number, limit: number) => Promise<object[]>}} actions */
export function transactionsView(account, { onLoad }) {
  const list = el("div", {});
  const status = el("p", { class: "hint", role: "status" });
  const more = el("button", { class: "btn btn--secondary btn--block", type: "button", text: "더 보기", onclick: load });
  let count = 0;

  async function load() {
    more.hidden = true;
    status.textContent = "불러오는 중입니다.";
    try {
      const rows = await onLoad(count, PAGE_SIZE);
      list.append(...rows.map((row) => transactionRow(row, account.kind)));
      count += rows.length;
      more.hidden = rows.length < PAGE_SIZE;
      status.textContent = count === 0 ? "거래내역이 없습니다." : "";
    } catch (failure) {
      more.hidden = false;
      status.textContent = messageOf(failure);
    }
  }

  load();
  return el(
    "div",
    {},
    backLink(`#/accounts/${account.id}`, account.name),
    pageHead("거래내역"),
    el("p", {
      class: "hint",
      text:
        account.transactionsThrough === null
          ? "PC 실행기가 아직 거래내역을 가져오지 않았습니다."
          : `${account.transactionsThrough}까지 가져왔습니다. 매매의 날짜는 결제일이고, 금액은 수수료와 세금을 반영한 정산금액입니다.`,
    }),
    card("최근 거래부터", list, status, more),
  );
}

function transactionRow(row, accountKind) {
  const kind = kindOf(row);
  const details = [row.date, row.quantity && quantityIn(row.quantity, accountKind), row.remark].filter(Boolean);
  return el(
    "div",
    { class: "row" },
    el(
      "span",
      { class: "row__name" },
      [KIND_LABELS[kind], row.name].filter(Boolean).join(" · "),
      el("span", { class: "row__meta", text: details.join(" · ") }),
    ),
    el("span", { class: "row__value", text: moneyIn(row.amount, row.currency) }),
  );
}
