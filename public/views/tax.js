/** 절세: 해외주식 공제, ISA 한도, 계좌 배치를 확인하고 세금을 줄이는 매매를 제안한다. */

import { isZero } from "../core/decimal.js";
import { EXPECTED_RETURNS } from "../core/placement.js";
import { CHECKED_ON, TAX_SOURCES } from "../core/taxRules.js";
import { card, el, emptyState, help, linkButton, money, moneyIn, monthDay, pageHead, quantityIn } from "../ui.js";

/** @param {{onPlan: (sales: object[]) => void, onCancel: () => void}} handlers 추천대로 팔고 다시 살 종목의 안내를 시작하고 그만둔다. */
export function taxView({ accounts, investments, tax }, handlers) {
  if (accounts.length === 0) {
    return emptyState("먼저 계좌를 추가해 주세요", "계좌를 추가하면 세금을 줄이는 방법을 알려 드립니다.", linkButton("#/accounts/new", "계좌 추가"));
  }
  return el(
    "div",
    {},
    pageHead("절세"),
    el("p", { class: "subtitle", text: "예상 금액이며 실제 세금과 다를 수 있습니다. 매매는 직접 결정해 주세요." }),
    el(
      "div",
      { class: "stack" },
      tax.rebuys.length > 0 && rebuyCard(tax, handlers),
      tax.overseas.isRelevant && overseasCard(tax, handlers),
      investments.filter(({ taxOrder }) => taxOrder).map(placementCard),
      tax.isas.map(isaCard),
      tax.isas.length === 0 && noIsaCard(),
      tax.funds.length > 0 && fundsCard(tax),
      planCard(),
      sourcesCard(),
    ),
  );
}

function row(name, value, meta) {
  return el(
    "div",
    { class: "row" },
    el("span", { class: "row__name" }, name, meta && el("span", { class: "row__meta", text: meta })),
    el("span", { class: "row__value", text: value }),
  );
}

const hint = (text) => el("p", { class: "hint", text });
const notice = (text) => el("p", { class: "notice", text });

function titleWithHelp(text, term) {
  return el("div", { class: "card__title" }, el("h2", { text }), help(term));
}

function fullDate(date) {
  return `${date.slice(0, 4)}년 ${monthDay(date)}`;
}

/* ── 해외주식 ───────────────────────────────────────────────── */

function overseasCard({ overseas: status, rebuys }, { onPlan }) {
  const { year, gain, tax, deductionLeft, unknownAccountNames, unknownCostNames, proposal } = status;
  const title = titleWithHelp(`${year}년 해외주식`, "해외주식 양도소득세");
  if (gain === null) {
    const names = unknownAccountNames.map((name) => `'${name}'`).join(", ");
    return card(
      title,
      hint(`${names} 계좌에서 올해 판 해외주식의 손익을 아직 가져오지 못했습니다. PC 실행기를 최신 버전으로 다시 켜면 계산합니다.`),
    );
  }
  return card(
    title,
    row("올해 확정한 손익", money(gain), "올해 결제된 매도의 이익과 손실"),
    row("남은 공제", money(deductionLeft), "한 해 250만 원"),
    row("지금까지의 예상 세금", money(tax), `${year + 1}년 5월에 신고`),
    proposal && proposalOf(status, onPlan),
    proposal === null && rebuys.length === 0 && hint(noProposalText(status)),
    unknownCostNames.length > 0 && hint(`매입가를 몰라 계산에 넣지 못한 종목: ${unknownCostNames.join(", ")}`),
    hint("PIA에 연결하지 않은 증권사에서 판 해외주식이 있으면 그 손익도 합쳐야 합니다."),
  );
}

function noProposalText({ year, isClosed, tax }) {
  if (isClosed) return `${year}년 손익에 들어가는 매매는 마감되었습니다. 지금 파는 해외주식은 ${year + 1}년 손익이 됩니다.`;
  return isZero(tax)
    ? "지금 팔아서 세금을 아낄 만한 종목은 없습니다. 이익이 쌓이면 여기에서 알려 드립니다."
    : "팔아서 세금을 줄일 수 있는 손실 종목은 없습니다.";
}

const PROPOSAL_TEXT = {
  loss: "이익이 공제를 넘었습니다. 손실 중인 종목을 팔면 이익에서 빠져 세금이 줄어듭니다.",
  gain: "남은 공제만큼 이익을 확정하면 세금 없이 매입가를 높일 수 있습니다. 나중에 팔 때 낼 세금이 줄어듭니다.",
};

function proposalOf({ lastSale, proposal }, onPlan) {
  return el(
    "div",
    { class: "group" },
    el("h3", { text: `추천 · 약 ${money(proposal.saving)} 절약` }),
    el("p", { text: PROPOSAL_TEXT[proposal.kind] }),
    proposal.sales.map((sale) => tradeRow("sell", sale, `현재가 ${moneyIn(sale.price, sale.currency)}`, `손익 ${money(sale.gain)}`)),
    proposal.sales.map((sale) => tradeRow("buy", sale, "판 다음 거래일에 다시 매수")),
    notice(deadlineText(lastSale)),
    el(
      "div",
      { class: "btn-row" },
      el("button", { class: "btn", type: "button", text: "이대로 진행하기", onclick: () => onPlan(proposal.sales) }),
    ),
    hint("주문은 증권사 앱에서 직접 합니다. 진행하기를 누르면 판 것을 확인해서, 다시 사도 되는 날과 수량을 알려 드립니다. 그사이 가격이 바뀔 수 있습니다."),
    hint("손익은 평균 매입가로 계산했습니다. 키움증권처럼 먼저 산 주식부터 판 것으로 계산하는 증권사에서는, 여러 번 나누어 산 종목의 실제 손익이 다를 수 있습니다."),
    hint("가족의 연말정산에 부양가족으로 올라 있다면 주의하세요. 공제 전 이익이 한 해 100만 원을 넘으면 부양가족에서 빠질 수 있습니다."),
  );
}

function tradeRow(action, { accountName, name, quantity }, meta, valueMeta) {
  return el(
    "div",
    { class: "row" },
    el(
      "span",
      { class: "row__name" },
      el("span", { class: `action action--${action}`, text: action === "buy" ? "매수" : "매도" }),
      ` ${name}`,
      el("span", { class: "row__meta", text: `${accountName} · ${meta}` }),
    ),
    el("span", { class: "row__value" }, quantityIn(quantity), valueMeta && el("span", { class: "row__meta", text: valueMeta })),
  );
}

/* ── 팔고 다시 사기 ─────────────────────────────────────────── */

const REBUY_ROW = {
  planned: () => ["sell", "아직 팔지 않음"],
  waiting: ({ rebuyFrom }) => ["buy", `${monthDay(rebuyFrom)} 밤부터 매수. 그 전에는 사지 마세요`],
  ready: () => ["buy", "이제 다시 사도 됩니다"],
  done: () => ["buy", "다시 샀습니다"],
};

function rebuyCard({ overseas, rebuys }, { onCancel }) {
  const has = (state) => rebuys.some((item) => item.state === state);
  const isDone = rebuys.every(({ state }) => state === "done");
  return card(
    "팔고 다시 사기",
    rebuys.map((item) => tradeRow(...REBUY_ROW[item.state](item).toSpliced(1, 0, item))),
    has("planned") && notice(deadlineText(overseas.lastSale)),
    has("planned") && hint("판 것은 잔고로 확인합니다. PC 실행기를 켜 두거나, 직접 입력한 계좌라면 수량을 고쳐 주세요."),
    has("waiting") && hint("밤은 미국 장이 열리는 시간입니다. 미국이 휴장하면 그다음 날에 사세요."),
    isDone
      ? hint("모두 마쳤습니다. 판 결과가 올해 손익에 들어오면 며칠 뒤에 다시 계산합니다.")
      : el(
          "div",
          { class: "btn-row" },
          el("button", { class: "btn btn--ghost btn--sm", type: "button", text: "안내 그만두기", onclick: onCancel }),
        ),
  );
}

function deadlineText({ date, isConfirmed }) {
  return isConfirmed
    ? `미국 현지 ${monthDay(date)} 장까지 팔아야 올해 손익에 들어갑니다. 한국 시간으로 몇 시까지인지는 증권사 공지를 확인해 주세요.`
    : `올해 손익에 넣으려면 ${monthDay(date)}까지 파는 것이 안전합니다. 정확한 마감일은 12월에 증권사 공지를 확인해 주세요.`;
}

/* ── ISA 와 계좌 배치 ───────────────────────────────────────── */

function isaCard(isa) {
  const title = titleWithHelp(isa.name, "ISA");
  const edit = `#/accounts/${isa.accountId}/edit`;
  if (isa.openedOn === null) {
    return card(
      title,
      row("비과세 한도", money(isa.taxFree)),
      hint("가입일을 입력하면 남은 납입 한도와 지금까지의 이익을 계산합니다. 가입일은 증권사 앱의 계좌 정보에 있습니다."),
      el("div", { class: "btn-row" }, linkButton(edit, "가입일 입력", "btn--secondary")),
    );
  }
  return card(
    title,
    isa.deposited === null
      ? hint("가입한 뒤의 거래내역을 모두 가지고 있지 않아 납입 한도와 이익을 계산하지 못했습니다. 증권사 앱에서 확인해 주세요.")
      : [
          row("더 넣을 수 있는 금액", money(isa.depositLeft), `지금까지 ${money(isa.deposited)} 납입`),
          row("지금까지의 이익", money(isa.profit), `${money(isa.taxFree)}까지 비과세`),
          row("지금 해지한다면 예상 세금", money(isa.tax), "3년을 채웠을 때의 기준"),
        ],
    row("세금 혜택을 받는 날", fullDate(isa.maturesOn), "이날 이후에 해지해야 합니다"),
  );
}

function noIsaCard() {
  return card(
    titleWithHelp("ISA", "ISA"),
    hint("ISA 계좌가 없습니다. 해외지수나 채권 ETF를 ISA에서 사면 이익 200만 원까지 세금이 없습니다."),
  );
}

/** 패시브 투자 하나의 자산군을 세금이 가장 적은 계좌에 나누어 담는 순서. */
function placementCard({ id, name, plan, taxOrder: { shelter, gold } }) {
  const labelOf = (code) => EXPECTED_RETURNS.find((item) => item.code === code).label;
  return card(
    titleWithHelp(`${name} · 계좌별로 담을 자산`, "계좌별로 담을 자산"),
    shelter.length > 0 && [
      el("h3", { text: "ISA와 연금 계좌에 먼저 담을 순서" }),
      el(
        "ol",
        { class: "plain-list" },
        shelter.map((item) =>
          el("li", { text: `${item.name} (기대 수익 ${labelOf(item.expectedReturn)}${item.isTaxed ? "" : ", 일반 계좌에서도 세금이 거의 없음"})` }),
        ),
      ),
    ],
    gold.length > 0 && [
      el("h3", { text: "금현물 계좌에 담을 자산" }),
      el("p", { text: `${gold.join(", ")}: 팔아서 얻은 이익에 세금이 없고 종합소득에도 더하지 않습니다. 한도가 있는 ISA를 쓸 필요가 없습니다.` }),
    ],
    plan?.placement === "costly" && notice("더 유리하게 옮기려면 일반 계좌에서 팔아야 하는데, 지금 낼 세금이 많이 늘어 주문안에 넣지 않았습니다."),
    plan?.placement === "unknown" && notice("팔 때의 세금을 모르는 종목이 있어 옮기는 매매를 주문안에 넣지 않았습니다. PC 실행기를 최신 버전으로 켜 두면 확인합니다."),
    el(
      "div",
      { class: "btn-row" },
      linkButton(`#/investments/${id}`, "주문안 보기", "btn--secondary btn--sm"),
      shelter.length > 0 && linkButton(`#/investments/${id}/edit`, "기대 수익 바꾸기", "btn--ghost btn--sm"),
    ),
  );
}

function fundsCard({ funds, isas }) {
  return card(
    titleWithHelp("일반 계좌의 과세되는 ETF", "과세되는 ETF"),
    hint("이익과 분배금에 15.4%의 세금이 붙습니다. 이자와 배당을 더해 한 해 2,000만 원을 넘으면 종합소득으로 다시 계산합니다."),
    funds.map((fund) =>
      row(fund.name, money(fund.value), `${fund.accountName} · ${fund.tax === null ? "매입가를 몰라 세금을 계산할 수 없음" : `지금 모두 팔면 세금 최대 ${money(fund.tax)}`}`),
    ),
    isas.length > 0 &&
      notice("기대 수익이 높은 것부터 ISA에 담는 것이 유리합니다. 종목을 그대로 옮길 수는 없으므로, 지금 있는 것을 옮기려면 팔아서 ISA에 입금한 뒤 다시 사야 합니다."),
  );
}

/* ── 안내 ───────────────────────────────────────────────────── */

function planCard() {
  return card(
    "주문안에 반영한 절세 방법",
    el(
      "ul",
      { class: "plain-list" },
      el("li", { text: "담을 곳: 기대 수익이 높고 세금이 붙는 자산은 ISA와 연금 계좌에, 금은 금현물 계좌에 담습니다. 옮기느라 지금 낼 세금이 많이 늘면 옮기지 않습니다." }),
      el("li", { text: "팔 때: 팔 돈이 필요한 계좌 안에서 세금이 적은 종목부터 팝니다. 매도마다 예상 세금을 표시합니다." }),
    ),
  );
}

function sourcesCard() {
  return el(
    "details",
    { class: "card" },
    el("summary", { text: `계산 기준과 출처 (${CHECKED_ON} 확인)` }),
    TAX_SOURCES.map(({ text, title, url }) =>
      el("p", { class: "source" }, text, " ", el("a", { href: url, target: "_blank", rel: "noopener", text: title })),
    ),
  );
}
