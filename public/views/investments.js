/** 투자: 목록과 상세. 패시브는 비중과 계좌별 주문안을, 액티브는 추이와 보유 종목을 보여준다. */

import { donut, gapBar, legend } from "../chart.js";
import { labelOf } from "../core/currency.js";
import { ZERO, abs, compare, isZero, subtract } from "../core/decimal.js";
import { INVESTMENT_KINDS } from "../core/investments.js";
import { GOLD_SYMBOL, premiumState } from "../core/premium.js";
import { RANK_ROLES, guessRankRole, rankLabel } from "../core/ranking.js";
import { OVERSEAS } from "../core/taxRules.js";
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
  monthDay,
  pageHead,
  percent,
  plainNumber,
  quantityIn,
  selectInput,
} from "../ui.js";
import { mergedHoldingsCard } from "./mergedHoldings.js";
import { dataTable } from "./tactics/shared.js";
import { trendCard } from "./trend.js";

/** 액티브 투자에는 비중의 상태가 없으므로 종류를 보여준다. */
export function investmentBadge({ kind, level }) {
  if (kind === "passive") return levelBadge(level);
  return el("span", { class: "badge", text: INVESTMENT_KINDS.find((item) => item.code === kind).label });
}

/** @param {Node} notifications 알림을 켜고 끄는 카드 */
export function investmentListView({ investments }, notifications) {
  return el(
    "div",
    {},
    pageHead("투자", help("투자"), linkButton("#/investments/new", "+ 투자 만들기", "btn--sm")),
    investments.length === 0
      ? emptyState("아직 투자가 없습니다", "투자에 사용하는 계좌를 등록해 보세요.")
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
                el("span", { class: "row__meta", text: describe(investment) }),
              ),
              el(
                "span",
                { class: "row__value" },
                money(investment.total),
                el("span", { class: "row__badge" }, investmentBadge(investment)),
              ),
            ),
          ),
        ),
    notifications,
  );
}

function describe({ kind, classes, accounts }) {
  if (kind === "active") return accounts.map((account) => account.name).join(", ");
  return classes.map((item) => `${item.name} ${Number(item.targetRatio)}%`).join(" · ");
}

/** @param {(symbols: string[]) => Promise<object>} loadPremiums 금과 채권의 지금 가격이 제값보다 비싼지 받아 온다 */
export function investmentDetailView(investment, loadPremiums) {
  const base = `#/investments/${investment.id}`;
  return el(
    "div",
    {},
    backLink("#/investments", "투자"),
    pageHead(investment.name, linkButton(`${base}/edit`, "수정", "btn--ghost btn--sm")),
    el("p", { class: "total", text: money(investment.total) }),
    el(
      "div",
      { class: "stack" },
      details(investment, base, loadPremiums),
    ),
  );
}

function details(investment, base, loadPremiums) {
  if (investment.accounts.length === 0) {
    return emptyState(
      "등록한 계좌가 없습니다",
      "이 투자에 사용하는 계좌를 등록해 주세요.",
      linkButton(`${base}/edit`, "계좌 등록"),
    );
  }
  if (investment.kind === "active") {
    return [
      trendCard(investment.accounts) ??
        el("p", { class: "hint", text: "자산 추이는 PC 실행기가 평가액을 기록한 날부터 보입니다." }),
      mergedHoldingsCard(investment),
    ];
  }
  const accounts = new Map(investment.accounts.map((account) => [account.id, account]));
  if (investment.unknownReason === "rate") return banner(investment, base);
  return [
    banner(investment, base),
    investment.rank?.ranking && rankCard(investment),
    ratioCard(investment),
    cashCard(investment, accounts),
    itemsCard(investment, accounts, base),
    premiumCard(investment, loadPremiums),
    planCard(investment, accounts, base),
  ];
}

const UNKNOWN_TEXT = {
  rate: "환율을 가져오지 못한 자산이 있어 비중을 계산하지 않았습니다. 잠시 뒤 다시 열어 주세요.",
  ranking: "지난달 말의 강한 자산을 아직 확인하지 못해 주문안을 만들지 않았습니다. 순위는 매일 오전 10시와 오후 10시에 확인합니다.",
  account: "아직 잔고를 읽지 못한 계좌가 있어 주문안을 만들지 않았습니다. PC 실행기를 확인해 주세요.",
};

function banner({ level, unknownReason, undecided, classes }, base) {
  if (level === "ok") return null;
  if (unknownReason === "undecided") {
    return el("a", {
      class: "banner banner--caution",
      href: `${base}/items`,
      text: `자산군을 정하지 않은 자산이 ${undecided.length}개 있습니다. 정하면 비중에 넣고 주문안을 만듭니다.`,
    });
  }
  if (unknownReason === "targets") {
    return el("a", {
      class: "banner banner--caution",
      href: `${base}/edit`,
      text: "목표 비중의 합이 100%가 아닙니다. 현금을 뺀 자산군의 합이 100%가 되도록 수정해 주세요.",
    });
  }
  if (unknownReason === "rebuy") {
    return el("a", {
      class: "banner banner--caution",
      href: "#/tax",
      text: "절세를 위해 판 종목을 아직 다시 사지 않았습니다. 다시 산 뒤에 비중을 확인하고 주문안을 만듭니다.",
    });
  }
  if (level === "unknown") return el("p", { class: "banner banner--caution", text: UNKNOWN_TEXT[unknownReason] });
  return el("p", { class: `banner banner--${level}`, text: levelText(level, classes) });
}

function levelText(level, classes) {
  if (level === "caution") return "비중이 목표에서 조금 벗어났습니다. 아직 거래할 필요는 없습니다.";
  return classes.some((item) => item.alertLevel === "warning")
    ? "비중이 목표에서 크게 벗어났습니다. 아래 주문안대로 리밸런싱해 주세요."
    : "투자하지 않은 현금이 많습니다. 아래 주문안대로 매수해 주세요.";
}

/** 이번 달의 순위와, 그에 따라 달라진 목표 비중 */
function rankCard({ rank: { ranking }, classes }) {
  const periods = ["3", "6", "12"];
  const placeOf = (code) => (code === ranking.leader ? " (1위)" : code === ranking.laggard ? " (꼴찌)" : "");
  const changed = classes.filter((item) => compare(item.baseRatio, item.targetRatio) !== 0);
  const leader = classes.find(({ rankRole }) => rankRole === ranking.leader);
  return card(
    titleWithHelp("이번 달의 강한 자산", "강한 자산에 더하기"),
    el("p", { text: `1위인 ${rankLabel(ranking.leader)}의 목표에 ${plainNumber(subtract(leader.targetRatio, leader.baseRatio))}%p를 더했습니다.` }),
    el("p", {
      class: "hint",
      text: changed.map((item) => `${item.name} ${plainNumber(item.baseRatio)}% → ${plainNumber(item.targetRatio)}%`).join(" · "),
    }),
    dataTable(
      [`${Number(ranking.month.slice(5))}월 말 기준`, ...periods.map((months) => `${months}개월`), "점수"],
      RANK_ROLES.map(({ code, label }) => ({
        isCurrent: code === ranking.leader,
        cells: [`${label}${placeOf(code)}`, ...periods.map((months) => `${Number(ranking.details[code].returns[months]).toFixed(1)}%`), Number(ranking.details[code].score).toFixed(1)],
      })),
      "자산별 최근 수익률과 점수",
    ),
  );
}

/** 시세를 받는 동안 다른 카드는 먼저 보이게 한다. 금이나 국내 채권 ETF 가 없으면 카드를 없앤다. */
function premiumCard({ classes }, loadPremiums) {
  const symbols = new Set(classes.flatMap(({ holdings }) => holdings.map(({ symbol }) => symbol)).filter((symbol) => symbol !== ""));
  // 금을 아직 사지 않았거나 해외 금으로 바꿔 두었을 때도 국내 금값을 볼 수 있어야 한다.
  if (classes.some(({ name, rankRole }) => (rankRole ?? guessRankRole(name)) === "gold")) symbols.add(GOLD_SYMBOL);
  if (symbols.size === 0) return null;

  const body = el("div", {}, el("p", { class: "hint", text: "시세를 확인하고 있습니다." }));
  const section = card(titleWithHelp("금과 채권의 가격", "금과 채권의 가격"), body);
  loadPremiums([...symbols]).then(
    ({ gold, bonds }) => {
      const rows = [gold && premiumRow("국내 금", "gold", gold.pct), ...bonds.map(({ name, pct }) => premiumRow(name, "bond", pct))].filter(Boolean);
      if (rows.length === 0) section.remove();
      else body.replaceChildren(...rows);
    },
    () => body.replaceChildren(el("p", { class: "hint", text: "지금 가격을 확인하지 못했습니다. 잠시 뒤 다시 열어 주세요." })),
  );
  return section;
}

const PREMIUM_BASIS = { gold: "국제 금값 대비 웃돈", bond: "괴리율" };
const SIDE_TEXT = { high: "비쌈", low: "쌈" };

function premiumRow(name, kind, pct) {
  const { side, level } = pct === null ? { side: null, level: "unknown" } : premiumState(kind, pct);
  const value = pct === null ? "확인하지 못함" : `${Number(pct) > 0 ? "+" : ""}${Number(pct).toFixed(kind === "gold" ? 1 : 2)}%`;
  return el(
    "div",
    { class: "row" },
    el("span", { class: "row__name" }, name, el("span", { class: "row__meta", text: PREMIUM_BASIS[kind] })),
    el(
      "span",
      { class: "row__value" },
      value,
      level !== "unknown" && el("span", { class: "row__badge" }, el("span", { class: `badge badge--${level}`, text: side === null ? "제값" : SIDE_TEXT[side] })),
    ),
  );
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

/** 현금은 목표 비중이 없으므로 자산군과 따로 보여준다. */
function cashCard({ cash }, accounts) {
  return card(
    titleWithHelp("현금", "현금"),
    el(
      "div",
      { class: "row" },
      el(
        "span",
        { class: "row__name" },
        `전체의 ${percent(cash.ratio)}`,
        cash.alertLevel === "warning" && levelBadge(cash.alertLevel),
        el("span", { class: "row__meta", text: `${plainNumber(cash.limitPct)}% 이상이면 알립니다` }),
      ),
      el("span", { class: "row__value", text: money(cash.value) }),
    ),
    cash.holdings.filter((holding) => !isZero(holding.quantity)).map((holding) => holdingRow(holding, accounts)),
  );
}

function holdingRow(holding, accounts) {
  return el(
    "div",
    { class: "row" },
    el(
      "span",
      { class: "row__name" },
      holding.name,
      el("span", { class: "row__meta", text: accounts.get(holding.accountId).name }),
    ),
    el("span", { class: "row__value", text: money(holding.value) }),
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
      el("h2", { class: "card__title", text: "자산군별 자산" }),
      linkButton(`${base}/items`, "자산군 정하기", "btn--ghost btn--sm"),
    ),
    classes.map((assetClass) =>
      el(
        "div",
        { class: "group" },
        el("h3", { text: `${assetClass.name} · ${percent(assetClass.currentRatio)}` }),
        assetClass.holdings.length === 0 && el("p", { class: "hint", text: "이 자산군에 넣은 자산이 없습니다." }),
        assetClass.holdings.map((holding) => holdingRow(holding, accounts)),
      ),
    ),
  );
}

/* ── 주문안 ─────────────────────────────────────────────────── */

function planCard({ level, plan, nextYearSale }, accounts, base) {
  if (plan === null) return null;
  const steps = planSteps(plan, accounts, base);
  if (steps.length === 0) return null;

  const note = el("p", {
    class: "hint",
    text: "1주(금은 1g) 단위로 계산하며, 수수료와 세금은 금액에서 빼지 않았습니다. 실제 체결 가격에 따라 달라질 수 있습니다.",
  });
  const deferral =
    nextYearSale &&
    el("p", {
      class: "notice",
      text:
        `해외주식을 올해 팔면 세금이 약 ${money(nextYearSale.tax)} 생깁니다. 급하지 않으면 미국 현지 ` +
        `${monthDay(nextYearSale.lastSale.date)}이 지난 뒤에 파세요. 내년 손익이 되어 공제 ${money(OVERSEAS.deduction)}을 새로 쓸 수 있습니다.`,
    });
  const placement = PLACEMENT_TEXT[plan.placement] && el("p", { class: "hint", text: PLACEMENT_TEXT[plan.placement] });
  if (level === "warning") return card(titleWithHelp("리밸런싱 주문안", "리밸런싱"), steps, deferral, placement, note);
  // 아직 거래할 때가 아니면 접어 둔다.
  return el(
    "details",
    { class: "card" },
    el("summary", { text: "지금 목표 비중에 맞춘다면" }),
    steps,
    deferral,
    placement,
    note,
  );
}

const PLACEMENT_TEXT = {
  placed: "ISA와 연금 계좌에는 세금을 많이 아끼는 자산부터 담도록 나누었습니다. 순서는 절세 메뉴에서 볼 수 있습니다.",
  costly: "ISA에 더 유리한 자산이 일반 계좌에 있지만, 옮기려고 팔면 지금 낼 세금이 많이 늘어 그대로 두었습니다.",
  unknown: "팔 때의 세금을 모르는 종목이 있어, ISA에 더 유리한 자산으로 바꾸는 매매는 넣지 않았습니다.",
};

function planSteps(plan, accounts, base) {
  const nameOf = (id) => accounts.get(id).name;
  const ordersOf = (id, action) =>
    plan.orders
      .filter((order) => order.accountId === id && order.action === action)
      .map((order) => orderRow(order, accounts.get(id)));
  const notices = [
    ...plan.shortages.map(
      (item) =>
        `'${nameOf(item.accountId)}' 계좌에 ${moneyIn(item.amount, item.currency)}을 더 넣어야 ` +
        `${item.name}을(를) 사서 ${item.className}의 목표 비중을 채울 수 있습니다.`,
    ),
    plan.exchanges.length + plan.transfers.length > 0 &&
      "위에서부터 차례로 진행해 주세요. 환전과 이체는 판 돈이 입금된 뒤(보통 2영업일)에 할 수 있습니다.",
  ];

  return [
    ...accountsInOrder(plan).map((id) =>
      el(
        "div",
        { class: "group" },
        el("h3", { text: nameOf(id) }),
        ordersOf(id, "sell"),
        plan.transfers.filter((item) => item.toAccountId === id).map((item) => moveRow("입금", `'${nameOf(item.fromAccountId)}' 계좌에서`, item)),
        plan.exchanges.filter((item) => item.accountId === id).map((item) => moveRow("환전", `${labelOf(item.currency)} → ${labelOf(item.toCurrency)}`, item)),
        plan.transfers.filter((item) => item.fromAccountId === id).map((item) => moveRow("이체", `'${nameOf(item.toAccountId)}' 계좌로`, item)),
        ordersOf(id, "buy"),
      ),
    ),
    ...notices.filter(Boolean).map((text) => el("p", { class: "notice", text })),
    ...plan.missingTargets.map((name) =>
      el("a", {
        class: "notice",
        href: `${base}/items`,
        text: `${name}에 추가로 살 종목이 없습니다. 계좌에 종목을 추가하고 자산군을 정해 주세요.`,
      }),
    ),
  ];
}

/** 돈을 보내는 계좌를 받는 계좌보다 먼저 보여준다. 그래야 위에서부터 차례로 할 수 있다. */
function accountsInOrder({ orders, transfers }) {
  const ids = [...new Set([...transfers.map((item) => item.fromAccountId), ...orders.map((order) => order.accountId)])];
  const isReceiver = (id) => Number(transfers.some((item) => item.toAccountId === id));
  return ids.sort((a, b) => isReceiver(a) - isReceiver(b));
}

function moveRow(label, text, { amount, currency }) {
  return el(
    "div",
    { class: "row" },
    el("span", { class: "row__name" }, el("span", { class: "action", text: label }), ` ${text}`),
    el("span", { class: "row__value", text: `약 ${moneyIn(amount, currency)}` }),
  );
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
      el("span", {
        class: "row__meta",
        text: `현재가 ${moneyIn(order.price, order.currency)}${order.holdingId === null ? " · 이 계좌에서 처음 사는 종목" : ""}`,
      }),
    ),
    el(
      "span",
      { class: "row__value" },
      quantityIn(order.quantity, account.kind),
      el("span", { class: "row__meta", text: `약 ${moneyIn(order.amount, order.currency)}` }),
      !isBuy && el("span", { class: "row__meta", text: saleTaxText(order.tax) }),
    ),
  );
}

function saleTaxText(tax) {
  if (tax === null) return "세금 계산 불가 (매입가 등을 모름)";
  if (isZero(tax)) return "지금 내는 세금 없음";
  return compare(tax, ZERO) > 0 ? `예상 세금 최대 ${money(tax)}` : `올해 세금 ${money(abs(tax))} 감소`;
}

/* ── 자산군 정하기 ──────────────────────────────────────────── */

const UNDECIDED = "";
const EXCLUDED = "excluded";

export function investmentItemsView(investment, { onAssign }) {
  const base = `#/investments/${investment.id}`;
  return el(
    "div",
    {},
    backLink(base, investment.name),
    pageHead("자산군 정하기", help("추가 매수")),
    el("p", {
      class: "subtitle",
      text: "등록한 계좌의 종목을 어느 자산군에 넣을지 골라 주세요. 고르면 바로 저장됩니다. 현금은 자동으로 들어갑니다.",
    }),
    el(
      "div",
      { class: "stack" },
      investment.accounts.map((account) => {
        const securities = account.holdings.filter((holding) => holding.kind === "security");
        return card(
          account.name,
          securities.length === 0 && el("p", { class: "hint", text: "보유한 종목이 없습니다." }),
          securities.map((holding) => assignRow(holding, investment.classes, onAssign)),
        );
      }),
    ),
    el("div", { class: "btn-row" }, linkButton(base, "완료")),
  );
}

function assignRow(holding, classes, onAssign) {
  const row = el("div", { class: "assign" });
  let state = {
    assetClassId: classes.some((item) => item.id === holding.assetClassId) ? holding.assetClassId : null,
    isBuyTarget: holding.isBuyTarget,
    isExcluded: holding.isExcluded,
  };

  async function change(patch) {
    const before = state;
    state = { ...state, ...patch };
    render(true);
    if (!(await onAssign(holding.id, state))) state = before;
    render(false);
  }

  function render(isSaving) {
    const { assetClassId, isBuyTarget, isExcluded } = state;
    const isUndecided = assetClassId === null && !isExcluded;
    const options = [
      ...(isUndecided ? [{ code: UNDECIDED, label: "골라 주세요", disabled: true }] : []),
      ...classes.map((item) => ({ code: String(item.id), label: item.name })),
      { code: EXCLUDED, label: "제외" },
    ];

    row.replaceChildren(
      el(
        "span",
        { class: "row__name" },
        holding.name,
        el("span", { class: "row__meta", text: money(holding.value) }),
      ),
      selectInput(options, isUndecided ? UNDECIDED : isExcluded ? EXCLUDED : String(assetClassId), {
        disabled: isSaving,
        "aria-label": `${holding.name}의 자산군`,
        onchange: ({ target }) =>
          change({
            assetClassId: target.value === EXCLUDED ? null : Number(target.value),
            isExcluded: target.value === EXCLUDED,
          }),
      }),
      ...(holding.kind === "security" && assetClassId !== null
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
