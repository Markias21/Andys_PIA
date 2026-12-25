/** 투자: 목록과 상세. 상세에는 비중과 계좌별 주문안이 나온다. */

import { donut, gapBar, legend } from "../chart.js";
import {
  backLink,
  card,
  el,
  emptyState,
  help,
  levelBadge,
  linkButton,
  money,
  moneyIn,
  pageHead,
  percent,
  quantityIn,
  selectInput,
} from "../ui.js";

export function investmentListView({ investments }) {
  return el(
    "div",
    {},
    pageHead("투자", help("투자"), linkButton("#/investments/new", "+ 투자 만들기", "btn--sm")),
    investments.length === 0
      ? emptyState("아직 투자가 없습니다", "목표 비중을 정하고 여러 계좌의 자산을 담아 보세요.")
      : el(
          "div",
          { class: "stack" },
          investments.map((investment) =>
            el(
              "a",
              { class: "card row", href: `#/investments/${investment.id}` },
              el(
                "span",
                { class: "row__name" },
                investment.name,
                el("span", { class: "row__meta", text: describeTargets(investment) }),
              ),
              el(
                "span",
                { class: "row__value" },
                money(investment.total),
                el("span", { class: "row__badge" }, levelBadge(investment.level)),
              ),
            ),
          ),
        ),
  );
}

function describeTargets({ classes }) {
  return classes.map((item) => `${item.name} ${Number(item.targetRatio)}%`).join(" · ");
}

export function investmentDetailView(investment, accounts) {
  const base = `#/investments/${investment.id}`;
  const isEmpty = investment.classes.every((item) => item.holdings.length === 0);
  return el(
    "div",
    {},
    backLink("#/investments", "투자"),
    pageHead(investment.name, linkButton(`${base}/edit`, "수정", "btn--ghost btn--sm")),
    el("p", { class: "total", text: money(investment.total) }),
    el(
      "div",
      { class: "stack" },
      isEmpty
        ? emptyState(
            "담은 자산이 없습니다",
            "계좌에 있는 종목과 현금을 자산군에 담으면 비중을 볼 수 있습니다.",
            linkButton(`${base}/items`, "담을 자산 고르기"),
          )
        : details(investment, new Map(accounts.map((account) => [account.id, account])), base),
    ),
  );
}

function details(investment, accounts, base) {
  if (investment.level === "unknown") {
    return el("p", {
      class: "banner banner--caution",
      text: "환율을 가져오지 못한 자산이 있어 비중을 계산하지 않았습니다. 잠시 뒤 다시 열어 주세요.",
    });
  }
  return [
    banner(investment),
    ratioCard(investment),
    itemsCard(investment, accounts, base),
    planCard(investment, accounts, base),
  ];
}

function banner({ level }) {
  if (level === "ok") return null;
  const text =
    level === "warning"
      ? "비중이 목표에서 크게 벗어났습니다. 아래 주문안대로 리밸런싱해 주세요."
      : "비중이 목표에서 조금 벗어났습니다. 아직 거래할 필요는 없습니다.";
  return el("p", { class: `banner banner--${level}`, text });
}

function ratioCard({ classes }) {
  const segments = classes.map((item, index) => ({
    label: item.name,
    value: Number(item.currentValue),
    ratio: Number(item.currentRatio),
    colorIndex: index,
    text: money(item.currentValue),
  }));
  return card(
    titleWithHelp("목표 비중과 현재 비중", "이탈 기준"),
    el(
      "div",
      { class: "donut-block" },
      donut(segments, { interactive: true }),
      legend(segments, (segment) => segment.text),
    ),
    el(
      "div",
      { class: "gap-list" },
      classes.map((item, index) =>
        gapBar({
          name: item.name,
          colorIndex: index,
          currentRatio: Number(item.currentRatio),
          targetRatio: Number(item.targetRatio),
          alertLevel: item.alertLevel,
        }),
      ),
    ),
  );
}

function titleWithHelp(text, term) {
  return el("div", { class: "card__title" }, el("h2", { text }), help(term));
}

function itemsCard({ classes }, accounts, base) {
  return card(
    el(
      "div",
      { class: "card__head" },
      el("h2", { class: "card__title", text: "담은 자산" }),
      linkButton(`${base}/items`, "담을 자산 고르기", "btn--ghost btn--sm"),
    ),
    classes.map((assetClass) =>
      el(
        "div",
        { class: "group" },
        el("h3", { text: `${assetClass.name} · ${percent(assetClass.currentRatio)}` }),
        assetClass.holdings.length === 0 && el("p", { class: "hint", text: "담은 자산이 없습니다." }),
        assetClass.holdings.map((holding) =>
          el(
            "div",
            { class: "row" },
            el(
              "span",
              { class: "row__name" },
              holding.name,
              el("span", { class: "row__meta", text: accounts.get(holding.accountId).name }),
            ),
            el("span", { class: "row__value", text: money(holding.value) }),
          ),
        ),
      ),
    ),
  );
}

/* ── 주문안 ─────────────────────────────────────────────────── */

function planCard({ level, plan }, accounts, base) {
  if (plan === null) return null;
  const steps = planSteps(plan, accounts, base);
  if (steps.length === 0) return null;

  const note = el("p", {
    class: "hint",
    text: "1주(금은 1g) 단위로 계산하며 수수료와 세금은 포함하지 않았습니다. 실제 체결 가격에 따라 달라질 수 있습니다.",
  });
  if (level === "warning") return card(titleWithHelp("리밸런싱 주문안", "리밸런싱"), steps, note);
  // 아직 거래할 때가 아니면 접어 둔다.
  return el(
    "details",
    { class: "card" },
    el("summary", { text: "지금 목표 비중에 맞춘다면" }),
    steps,
    note,
  );
}

function planSteps(plan, accounts, base) {
  const nameOf = (id) => accounts.get(id).name;
  const accountIds = [...new Set(plan.orders.map((order) => order.accountId))];
  const notices = [
    ...plan.transfers.map(
      (item) =>
        `'${nameOf(item.fromAccountId)}' 계좌에서 '${nameOf(item.toAccountId)}' 계좌로 ` +
        `옮길 금액: ${moneyIn(item.amount, item.currency)} (${item.className} 매수용). ` +
        "옮긴 뒤 두 계좌의 현금을 고치고 이 투자에 담으면 매수할 수량이 나옵니다.",
    ),
    ...plan.shortages.map(
      (item) =>
        `'${nameOf(item.accountId)}' 계좌에 부족한 금액: ${moneyIn(item.amount, item.currency)} ` +
        `(${item.className} 매수용). 이 금액이 있어야 목표 비중을 채울 수 있습니다.`,
    ),
  ];

  return [
    ...accountIds.map((id) =>
      el(
        "div",
        { class: "group" },
        el("h3", { text: nameOf(id) }),
        plan.orders
          .filter((order) => order.accountId === id)
          .map((order) => orderRow(order, accounts.get(id))),
      ),
    ),
    ...notices.map((text) => el("p", { class: "notice", text })),
    ...plan.missingTargets.map((name) =>
      el("a", {
        class: "notice",
        href: `${base}/items`,
        text: `${name}에 추가로 살 종목이 없습니다. 담을 자산에서 종목을 정해 주세요.`,
      }),
    ),
  ];
}

function orderRow(order, account) {
  const isBuy = order.action === "buy";
  return el(
    "div",
    { class: "row" },
    el(
      "span",
      { class: "row__name" },
      el("span", { class: `action action--${order.action}`, text: isBuy ? "매수" : "매도" }),
      ` ${order.name}`,
      el("span", { class: "row__meta", text: `현재가 ${moneyIn(order.price, order.currency)}` }),
    ),
    el(
      "span",
      { class: "row__value" },
      quantityIn(order.quantity, account.kind),
      el("span", { class: "row__meta", text: `약 ${moneyIn(order.amount, order.currency)}` }),
    ),
  );
}

/* ── 담을 자산 고르기 ───────────────────────────────────────── */

const NOT_INCLUDED = "";
const ELSEWHERE = "elsewhere";

export function investmentItemsView(investment, accounts, { onAssign }) {
  const base = `#/investments/${investment.id}`;
  return el(
    "div",
    {},
    backLink(base, investment.name),
    pageHead("담을 자산 고르기", help("추가 매수")),
    el("p", { class: "subtitle", text: "자산마다 어느 자산군에 넣을지 골라 주세요. 고르면 바로 저장됩니다." }),
    accounts.length === 0
      ? emptyState("계좌가 없습니다", "먼저 계좌와 보유 자산을 추가해 주세요.", linkButton("#/accounts/new", "계좌 추가"))
      : el(
          "div",
          { class: "stack" },
          accounts.map((account) =>
            card(
              account.name,
              account.holdings.length === 0 && el("p", { class: "hint", text: "보유 자산이 없습니다." }),
              account.holdings.map((holding) => assignRow(holding, investment.classes, onAssign)),
            ),
          ),
        ),
    el("div", { class: "btn-row" }, linkButton(base, "완료")),
  );
}

function assignRow(holding, classes, onAssign) {
  const row = el("div", { class: "assign" });
  const isHere = (id) => classes.some((item) => item.id === id);
  let state = { assetClassId: holding.assetClassId, isBuyTarget: holding.isBuyTarget };

  async function change(patch) {
    const before = state;
    state = { ...state, ...patch };
    render(true);
    if (!(await onAssign(holding.id, state))) state = before;
    render(false);
  }

  function render(isSaving) {
    const { assetClassId, isBuyTarget } = state;
    const inOther = assetClassId !== null && !isHere(assetClassId);
    const options = [
      { code: NOT_INCLUDED, label: "담지 않음" },
      ...(inOther ? [{ code: ELSEWHERE, label: "다른 투자에 담김", disabled: true }] : []),
      ...classes.map((item) => ({ code: String(item.id), label: item.name })),
    ];
    const selected = inOther ? ELSEWHERE : String(assetClassId ?? NOT_INCLUDED);

    row.replaceChildren(
      el(
        "span",
        { class: "row__name" },
        holding.name,
        el("span", { class: "row__meta", text: money(holding.value) }),
      ),
      selectInput(options, selected, {
        disabled: isSaving,
        "aria-label": `${holding.name}의 자산군`,
        onchange: (event) => change({ assetClassId: Number(event.target.value) || null }),
      }),
      ...(holding.kind === "security" && isHere(assetClassId)
        ? [
            el(
              "label",
              { class: "check" },
              el("input", {
                type: "checkbox",
                checked: isBuyTarget,
                disabled: isSaving,
                onchange: (event) => change({ isBuyTarget: event.target.checked }),
              }),
              "부족할 때 이 종목을 추가 매수",
            ),
          ]
        : []),
    );
  }

  render(false);
  return row;
}
