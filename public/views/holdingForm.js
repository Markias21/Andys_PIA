/** 보유 자산 입력. 종목은 검색해서 채우거나 직접 적을 수 있다. */

import { BASE_CURRENCY, CURRENCIES } from "../core/currency.js";
import { el, field, form, messageOf, numberInput, pageHead, plainNumber, selectInput } from "../ui.js";

/** @param {object | null} holding 없으면 새 자산 */
export function holdingFormView(account, holding, actions) {
  const body = el("div", {});
  let kind = holding?.kind ?? "security";

  function render() {
    const fields = kind === "cash" ? cashFields(holding) : securityFields(account, holding, actions);
    body.replaceChildren(
      form(
        {
          submitText: "저장",
          cancelHref: `#/accounts/${account.id}`,
          onSubmit: () => {
            const { pricedAt, ...input } = fields.read();
            return actions.onSubmit({ ...input, kind }, pricedAt);
          },
        },
        fields.nodes,
      ),
    );
  }

  const kindSwitch = el("div", { class: "segmented" });
  function renderSwitch() {
    kindSwitch.replaceChildren(
      ...[
        ["security", "종목"],
        ["cash", "현금"],
      ].map(([value, text]) =>
        el("button", {
          class: `segmented__item${value === kind ? " segmented__item--on" : ""}`,
          type: "button",
          text,
          "aria-pressed": String(value === kind),
          onclick: () => {
            kind = value;
            renderSwitch();
            render();
          },
        }),
      ),
    );
  }

  renderSwitch();
  render();
  return el(
    "div",
    {},
    pageHead(holding ? "자산 수정" : "자산 추가"),
    el("p", { class: "subtitle", text: account.name }),
    el("div", { class: "card" }, holding === null && kindSwitch, body),
    holding &&
      el("button", {
        class: "btn btn--danger btn--block",
        type: "button",
        text: "자산 삭제",
        onclick: actions.onDelete,
      }),
  );
}

function cashFields(holding) {
  const currency = selectInput(CURRENCIES, holding?.currency ?? BASE_CURRENCY);
  const amount = numberInput({ value: holding ? plainNumber(holding.quantity) : "" });
  return {
    nodes: [field("통화", currency), field("금액", amount)],
    read: () => ({ currency: currency.value, quantity: withoutCommas(amount), pricedAt: null }),
  };
}

function securityFields(account, holding, { onSearch, onQuote }) {
  // 단가를 시세에서 가져온 시각. 코드나 단가를 직접 고치면 시세가 아니므로 비운다.
  let pricedAt = holding?.priceUpdatedAt ?? null;
  const clearPricedAt = () => {
    pricedAt = null;
  };

  const name = el("input", { type: "text", value: holding?.name ?? "", maxLength: 40, required: true });
  const symbol = el("input", {
    type: "text",
    value: holding?.symbol ?? "",
    maxLength: 20,
    autocomplete: "off",
    oninput: clearPricedAt,
  });
  const currency = selectInput(CURRENCIES, holding?.currency ?? BASE_CURRENCY);
  const price = numberInput({ value: holding ? plainNumber(holding.price) : "", oninput: clearPricedAt });
  const quantity = numberInput({ value: holding ? plainNumber(holding.quantity) : "" });

  const pick = async (item) => {
    name.value = item.name;
    symbol.value = item.symbol;
    price.value = "";
    clearPricedAt();
    const quote = await onQuote(item.symbol);
    // 답을 기다리는 동안 다른 종목을 골랐으면 버린다.
    if (quote === null || symbol.value !== item.symbol) return;
    currency.value = quote.currency;
    price.value = quote.price;
    pricedAt = new Date().toISOString();
  };

  return {
    nodes: [
      searchBox({ onSearch, onPick: pick }),
      field("종목 이름", name),
      field("종목 코드", symbol, { hint: "코드가 있으면 현재가를 자동으로 갱신합니다. 없으면 비워 두세요." }),
      field(account.kind === "gold" ? "보유량 (g)" : "보유 수량", quantity, {
        hint: "아직 없지만 앞으로 살 종목이면 0을 넣어 주세요.",
      }),
      el("div", { class: "field-pair" }, field("현재가", price), field("통화", currency)),
    ],
    read: () => ({
      name: name.value,
      symbol: symbol.value,
      currency: currency.value,
      quantity: withoutCommas(quantity),
      price: withoutCommas(price),
      pricedAt,
    }),
  };
}

function withoutCommas(input) {
  return input.value.replaceAll(",", "").trim();
}

function searchBox({ onSearch, onPick }) {
  const results = el("div", { class: "search-results", hidden: true });
  const query = el("input", {
    type: "search",
    placeholder: "예: TIGER 미국S&P500, 금",
    onkeydown: (event) => {
      // 검색칸의 Enter 가 폼을 저장하지 않게 한다. 한글 조합 중의 Enter 는 무시한다.
      if (event.key !== "Enter") return;
      event.preventDefault();
      if (!event.isComposing) search();
    },
  });
  const show = (...nodes) => {
    results.replaceChildren(...nodes);
    results.hidden = nodes.length === 0;
  };
  const hint = (text) => el("p", { class: "hint", text });

  async function search() {
    const text = query.value.trim();
    if (text === "") return;
    show(hint("검색하는 중입니다."));
    try {
      const items = await onSearch(text);
      if (query.value.trim() !== text) return;
      show(...(items.length === 0 ? [hint("검색 결과가 없습니다. 아래에 직접 입력해 주세요.")] : items.map(resultRow)));
    } catch (failure) {
      show(hint(messageOf(failure)));
    }
  }

  function resultRow(item) {
    return el(
      "button",
      {
        class: "search-result",
        type: "button",
        onclick: async () => {
          show();
          try {
            await onPick(item);
          } catch (failure) {
            show(hint(`현재가를 가져오지 못했습니다. 직접 입력해 주세요. (${messageOf(failure)})`));
          }
        },
      },
      el("span", { text: item.name }),
      el("span", { class: "row__meta", text: `${item.symbol} · ${item.market}` }),
    );
  }

  return el(
    "div",
    {},
    field("종목 검색", query),
    el("button", { class: "btn btn--secondary btn--block", type: "button", text: "검색", onclick: search }),
    results,
  );
}
