/** 홈: 총자산, 할 일, 투자와 계좌 요약. */

import { donut, legend } from "../chart.js";
import { ZERO, compare, sum } from "../core/decimal.js";
import { mergeHoldings } from "../core/snapshot.js";
import { card, el, emptyState, levelBadge, linkButton, money, percent } from "../ui.js";
import { trendCard } from "./trend.js";

export function homeView(snapshot) {
  if (snapshot.accounts.length === 0) {
    return emptyState(
      "먼저 계좌를 추가해 주세요",
      "계좌에 보유한 종목과 현금을 넣으면 총자산을 볼 수 있습니다.",
      linkButton("#/accounts/new", "계좌 추가"),
    );
  }
  return el(
    "div",
    { class: "stack" },
    el(
      "section",
      { class: "hero" },
      el("p", { text: "총자산" }),
      el("p", { class: "hero__total", text: money(snapshot.total) }),
    ),
    todoCard(snapshot),
    trendCard(snapshot.accounts),
    investmentsCard(snapshot.investments),
    accountsCard(snapshot),
    holdingsCard(snapshot),
  );
}

function todoCard(snapshot) {
  const todos = [
    ...snapshot.missingCurrencies.map((currency) => ({
      text: `${currency} 환율을 가져오지 못해 일부 금액을 계산할 수 없습니다.`,
    })),
    ...snapshot.accounts
      .filter((account) => account.syncError !== null)
      .map((account) => ({
        text: `'${account.name}' 계좌의 잔고를 가져오지 못했습니다. 총자산이 실제와 다를 수 있습니다.`,
        href: `#/accounts/${account.id}`,
      })),
    ...snapshot.accounts
      .filter((account) => account.holdings.length === 0 && account.tail === null)
      .map((account) => ({
        text: `'${account.name}' 계좌에 보유 자산을 넣어 주세요.`,
        href: `#/accounts/${account.id}`,
      })),
    ...snapshot.investments
      .filter((investment) => investment.level === "warning")
      .map((investment) => ({
        text: `'${investment.name}'의 비중이 목표에서 벗어났습니다. 리밸런싱이 필요합니다.`,
        href: `#/investments/${investment.id}`,
      })),
    ...snapshot.investments
      .filter((investment) => investment.classes.every((item) => item.holdings.length === 0))
      .map((investment) => ({
        text: `'${investment.name}'에 담을 자산을 골라 주세요.`,
        href: `#/investments/${investment.id}/items`,
      })),
  ];
  if (todos.length === 0) return null;
  return card(
    "할 일",
    todos.map(({ text, href }) => el(href ? "a" : "p", { class: "todo", href, text })),
  );
}

function investmentsCard(investments) {
  if (investments.length === 0) {
    return emptyState(
      "투자를 만들어 보세요",
      "목표 비중을 정하고 여러 계좌의 자산을 한데 묶어 관리합니다.",
      linkButton("#/investments/new", "투자 만들기"),
    );
  }
  return card(
    "투자",
    investments.map((investment) =>
      el(
        "a",
        { class: "row", href: `#/investments/${investment.id}` },
        el("span", { class: "row__name" }, investment.name, levelBadge(investment.level)),
        el("span", { class: "row__value", text: money(investment.total) }),
      ),
    ),
  );
}

function accountsCard({ accounts, total }) {
  if (total === null || compare(total, ZERO) === 0) return null;
  const segments = accounts.map((account, index) => ({
    label: account.name,
    value: Number(account.total),
    ratio: (Number(account.total) / Number(total)) * 100,
    colorIndex: index,
    total: account.total,
  }));
  const outside = sum(
    accounts
      .flatMap((account) => account.holdings)
      .filter((holding) => holding.assetClassId === null)
      .map((holding) => holding.value),
  );
  return card(
    "계좌별 자산",
    el(
      "div",
      { class: "donut-block" },
      donut(segments, { interactive: true }),
      legend(segments, (segment) => money(segment.total)),
    ),
    compare(outside, ZERO) > 0 &&
      el("p", { class: "hint", text: `이 중 ${money(outside)}은 투자에 담지 않은 자산입니다.` }),
  );
}

/** 계좌를 가리지 않고 같은 종목을 합쳐 보여준다. */
function holdingsCard({ accounts, total }) {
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
