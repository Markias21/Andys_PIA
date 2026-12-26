/** 계좌: 목록, 상세, 계좌 입력. */

import { ACCOUNT_KINDS, BROKERS, ISA_TYPES, describeAccount } from "../core/accounts.js";
import {
  backLink,
  card,
  dateTime,
  el,
  emptyState,
  field,
  form,
  linkButton,
  money,
  moneyIn,
  pageHead,
  quantityIn,
  selectInput,
} from "../ui.js";

export function accountListView({ accounts }) {
  return el(
    "div",
    {},
    pageHead("계좌", linkButton("#/accounts/new", "+ 계좌 추가", "btn--sm")),
    accounts.length === 0
      ? emptyState("아직 계좌가 없습니다", "위탁종합, ISA, 금현물 등 사용하는 계좌를 추가해 주세요.")
      : el(
          "div",
          { class: "stack" },
          accounts.map((account) =>
            el(
              "a",
              { class: "card row", href: `#/accounts/${account.id}` },
              el(
                "span",
                { class: "row__name" },
                account.name,
                el("span", { class: "row__meta", text: describeAccount(account) }),
              ),
              el(
                "span",
                { class: "row__value" },
                money(account.total),
                el("span", { class: "row__meta", text: `현금 ${money(account.cash)}` }),
              ),
            ),
          ),
        ),
  );
}

export function accountDetailView(account, { onRefreshPrices }) {
  const base = `#/accounts/${account.id}`;
  const hasSymbols = account.holdings.some((holding) => holding.symbol !== "");
  return el(
    "div",
    {},
    backLink("#/accounts", "계좌"),
    pageHead(account.name, linkButton(`${base}/edit`, "수정", "btn--ghost btn--sm")),
    el("p", { class: "subtitle", text: describeAccount(account) }),
    el("p", { class: "total", text: money(account.total) }),
    el("p", { class: "subtitle", text: `이 중 현금 ${money(account.cash)}` }),
    syncStatus(account),
    card(
      el(
        "div",
        { class: "card__head" },
        el("h2", { class: "card__title", text: "보유 자산" }),
        hasSymbols &&
          el("button", {
            class: "btn btn--ghost btn--sm",
            type: "button",
            text: "시세 갱신",
            onclick: onRefreshPrices,
          }),
      ),
      account.holdings.length === 0
        ? el("p", { class: "hint", text: "보유한 종목과 현금을 추가해 주세요." })
        : account.holdings.map((holding) => holdingRow(holding, account)),
      el("div", { class: "btn-row" }, linkButton(`${base}/holdings/new`, account.tail === null ? "+ 자산 추가" : "+ 앞으로 살 종목 추가", "btn--secondary")),
    ),
    account.tail !== null && linkButton(`${base}/transactions`, "거래내역 보기", "btn--secondary btn--block"),
  );
}

/** PC 실행기와 연동한 계좌에만 보인다. */
function syncStatus({ tail, syncedAt, syncError }) {
  if (tail === null) return null;
  const when = syncedAt === null ? "아직 가져온 적이 없습니다." : `마지막으로 가져온 시각은 ${dateTime(syncedAt)}입니다.`;
  return el(
    "div",
    {},
    syncError && el("p", { class: "banner banner--warning", role: "alert", text: `동기화하지 못했습니다. ${syncError}` }),
    el("p", { class: "hint", text: `수량, 현금, 거래내역은 PC 실행기가 증권사(끝자리 ${tail})에서 가져옵니다. ${when}` }),
  );
}

function holdingRow(holding, account) {
  const isCash = holding.kind === "cash";
  const details = isCash
    ? moneyIn(holding.quantity, holding.currency)
    : [
        quantityIn(holding.quantity, account.kind),
        moneyIn(holding.price, holding.currency),
        holding.priceUpdatedAt ? `${dateTime(holding.priceUpdatedAt)} 시세` : "직접 입력한 가격",
      ].join(" · ");
  return el(
    "a",
    { class: "row", href: `#/accounts/${account.id}/holdings/${holding.id}` },
    el("span", { class: "row__name" }, holding.name, el("span", { class: "row__meta", text: details })),
    el("span", { class: "row__value", text: money(holding.value) }),
  );
}

/** @param {object | null} account 없으면 새 계좌 */
export function accountFormView(account, { onSubmit, onDelete }) {
  const name = el("input", {
    type: "text",
    value: account?.name ?? "",
    placeholder: "예: 키움 ISA",
    maxLength: 40,
    required: true,
  });
  const broker = selectInput(BROKERS, account?.broker);
  const openedOn = el("input", { type: "date", value: account?.openedOn ?? "" });
  const isaType = selectInput(ISA_TYPES, account?.isaType);
  const isaFields = el(
    "div",
    {},
    field("가입일", openedOn, { hint: "비워 두어도 됩니다. 입력하면 절세 메뉴에서 남은 납입 한도를 계산합니다." }),
    field("ISA 유형", isaType, { term: "ISA", hint: "모르면 일반형으로 두세요. 증권사 앱의 계좌 정보에서 확인할 수 있습니다." }),
  );
  const showIsaFields = () => {
    isaFields.hidden = kind.value !== "isa";
  };
  const kind = selectInput(ACCOUNT_KINDS, account?.kind, { onchange: showIsaFields });
  showIsaFields();
  const cancelHref = account ? `#/accounts/${account.id}` : "#/accounts";

  return el(
    "div",
    {},
    pageHead(account ? "계좌 수정" : "계좌 추가"),
    el(
      "div",
      { class: "card" },
      form(
        {
          submitText: "저장",
          cancelHref,
          onSubmit: () =>
            onSubmit({
              name: name.value,
              broker: broker.value,
              kind: kind.value,
              openedOn: openedOn.value,
              isaType: isaType.value,
            }),
        },
        field("계좌 이름", name, { hint: "알아보기 쉬운 별칭을 적어 주세요. 계좌번호는 적지 않아도 됩니다." }),
        field("증권사", broker),
        field("계좌 종류", kind),
        isaFields,
      ),
    ),
    account &&
      el("button", {
        class: "btn btn--danger btn--block",
        type: "button",
        text: "계좌 삭제",
        onclick: onDelete,
      }),
  );
}
