/** 홈: 총자산, 할 일, 투자와 계좌 요약. */

import { donut, legend } from "../chart.js";
import { ZERO, compare, sum } from "../core/decimal.js";
import { card, el, emptyState, linkButton, money } from "../ui.js";
import { investmentBadge } from "./investments.js";
import { mergedHoldingsCard } from "./mergedHoldings.js";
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
    mergedHoldingsCard(snapshot),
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
        text: `'${account.name}' 계좌를 동기화하지 못했습니다. 눌러서 이유를 확인해 주세요.`,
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
        text: `'${investment.name}'의 비중이나 현금이 기준을 벗어났습니다. 리밸런싱이 필요합니다.`,
        href: `#/investments/${investment.id}`,
      })),
    ...taxTodos(snapshot.tax),
    ...snapshot.investments
      .filter((investment) => investment.undecided.length > 0)
      .map((investment) => ({
        text: `'${investment.name}'에 자산군을 정하지 않은 자산이 ${investment.undecided.length}개 있습니다.`,
        href: `#/investments/${investment.id}/items`,
      })),
    ...snapshot.investments
      .filter((investment) => investment.unknownReason === "targets")
      .map((investment) => ({
        text: `'${investment.name}'의 목표 비중을 합이 100%가 되도록 수정해 주세요.`,
        href: `#/investments/${investment.id}/edit`,
      })),
    ...snapshot.investments
      .filter((investment) => investment.accounts.length === 0)
      .map((investment) => ({
        text: `'${investment.name}'에 사용하는 계좌를 등록해 주세요.`,
        href: `#/investments/${investment.id}/edit`,
      })),
  ];
  if (todos.length === 0) return null;
  return card(
    "할 일",
    todos.map(({ text, href }) => el(href ? "a" : "p", { class: "todo", href, text })),
  );
}

/** 해외주식의 절세 매매는 그해 안에만 할 수 있으므로 마감이 가까운 12월에만 알린다. */
function taxTodos({ overseas: { proposal, isUrgent, lastSale }, rebuys }) {
  const namesOf = (state) => rebuys.filter((item) => item.state === state).map((item) => item.name).join(", ");
  const steps = [
    ["planned", "절세를 위해 팔기로 한 종목이 남아 있습니다"],
    ["waiting", "절세를 위해 판 종목을 아직 다시 사지 마세요"],
    ["ready", "절세를 위해 판 종목을 다시 살 때입니다"],
  ].filter(([state]) => namesOf(state) !== "");
  if (steps.length > 0) return steps.map(([state, text]) => ({ text: `${text}: ${namesOf(state)}`, href: "#/tax" }));
  if (proposal === null || !isUrgent) return [];
  const [, month, day] = lastSale.date.split("-").map(Number);
  return [
    { text: `${month}월 ${day}일까지 해외주식을 팔면 세금을 약 ${money(proposal.saving)} 줄일 수 있습니다.`, href: "#/tax" },
  ];
}

function investmentsCard(investments) {
  if (investments.length === 0) {
    return emptyState(
      "투자를 만들어 보세요",
      "계좌를 등록하고 목표 비중으로 관리하거나, 추이만 볼 수 있습니다.",
      linkButton("#/investments/new", "투자 만들기"),
    );
  }
  return card(
    "투자",
    investments.map((investment) =>
      el(
        "a",
        { class: "row", href: `#/investments/${investment.id}` },
        el("span", { class: "row__name" }, investment.name, investmentBadge(investment)),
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
      .filter((account) => account.investmentId === null)
      .flatMap((account) => account.holdings)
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
      el("p", { class: "hint", text: `이 중 ${money(outside)}은 투자에 등록하지 않은 계좌의 자산입니다.` }),
  );
}
