/**
 * 투자 하나에 대해 지금 알릴 것이 있는지, 무엇이라고 알릴지 정한다. 저장소나 네트워크에 의존하지 않는다.
 *
 * 같은 상태는 한 번만 알린다. 마지막으로 알린 이유와 순위(notified)를 투자에 적어 두고 비교한다.
 */

import { isZero } from "../../../public/core/decimal.js";
import { rankLabel } from "../../../public/core/ranking.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ITEMS = 4; // 알림에 적는 자산군과 종목 수. 나머지는 앱에서 본다
const MAX_ORDERS = 6;

/** @typedef {"warning" | "undecided" | "unpriced" | "ranking"} Reason */

/**
 * @param {object} investment buildSnapshot 이 만든 패시브 투자
 * @param {{reason: Reason | null, rank: string | null}} notified 마지막으로 알린 이유와 순위
 * @returns {{reason: Reason | null, rank: string | null, message: {title: string, body: string, path: string} | null}}
 *          reason 과 rank 는 투자에 새로 적을 값이다. message 가 있으면 보낸 뒤에 적는다.
 */
export function noticeFor(investment, notified, now = Date.now()) {
  const unpriced = unpricedHoldings(investment, now);
  const reason = reasonFor(investment, unpriced);
  // 주문안을 만들 수 없으면 순위가 바뀐 것은 나중에 알린다.
  const rank = investment.level === "unknown" ? notified.rank : rankKey(investment);
  const isSwitched = rank !== null && notified.rank !== null && rank !== notified.rank;

  if (reason === null) {
    // 환율처럼 잠시 모르는 값 때문이면 판단을 미룬다. '주의' 는 경고의 경계를 오가며 되풀이해 알리지 않도록 그대로 둔다.
    const isUnclear = investment.level === "unknown" || (notified.reason === "warning" && investment.level === "caution");
    return { reason: isUnclear ? notified.reason : null, rank, message: isSwitched ? switchedMessage(investment, { now }) : null };
  }
  if (reason === notified.reason && !isSwitched) return { reason, rank, message: null };

  const describe = { warning: isSwitched ? switchedMessage : warningMessage, undecided: undecidedMessage, unpriced: unpricedMessage, ranking: rankingMessage }[reason];
  return { reason, rank, message: describe(investment, { unpriced, now }) };
}

/** 1위와 꼴찌 중 하나만 바뀌어도 목표 비중이 달라진다. */
const rankKey = ({ rank }) => (rank?.ranking ? `${rank.ranking.leader}>${rank.ranking.laggard}` : null);

function reasonFor({ level, unknownReason }, unpriced) {
  if (unknownReason === "undecided" || unknownReason === "ranking") return unknownReason;
  if (unpriced.length > 0) return "unpriced";
  return level === "warning" ? "warning" : null;
}

/** 하루 넘게 시세를 확인하지 못한 종목. 직접 입력한 가격은 시각이 없으며, 그 값을 그대로 믿는다. */
function unpricedHoldings({ classes }, now) {
  return classes
    .flatMap((assetClass) => assetClass.holdings)
    .filter(
      ({ kind, quantity, symbol, priceUpdatedAt }) =>
        kind === "security" &&
        symbol !== "" &&
        !isZero(quantity) &&
        priceUpdatedAt !== null &&
        now - Date.parse(priceUpdatedAt) > DAY_MS,
    );
}

/** 절세를 위해 판 종목을 다시 사도 되는 날이 되었을 때의 알림. 이미 알린 종목은 뺀다. */
export function rebuyNoticeFor(rebuys) {
  const items = rebuys.filter(({ state, isNotified }) => state === "ready" && !isNotified);
  if (items.length === 0) return null;
  return {
    holdingIds: items.map(({ holdingId }) => holdingId),
    message: {
      title: "절세를 위해 판 종목을 다시 살 때입니다",
      body: summarize(items.map((item) => `${item.accountName}: ${item.name} ${Number(item.quantity)}주 매수`)),
      path: "tax",
    },
  };
}

/* ── 문구 ───────────────────────────────────────────────────── */

function warningMessage(investment, { now }) {
  const deviated = investment.classes
    .filter((item) => item.alertLevel === "warning")
    .map((item) => `${item.name} ${Number(item.currentRatio)}% (목표 ${Number(item.targetRatio)}%)`);
  const { cash } = investment;
  const tooMuchCash = cash.alertLevel === "warning" && `현금 ${Number(cash.ratio)}% (기준 ${Number(cash.limitPct)}%)`;
  return {
    title: `'${investment.name}' 리밸런싱이 필요합니다`,
    body: [
      tooMuchCash,
      summarize(deviated),
      ...orderLines(investment),
      needsMoney(investment.plan) && "환전하거나 계좌로 옮길 돈이 있습니다. 앱에서 순서를 확인해 주세요.",
      oldBalance(investment.accounts, now),
    ]
      .filter(Boolean)
      .join("\n"),
    path: `investments/${investment.id}`,
  };
}

/** 순위가 바뀌면 목표 비중도 바뀐다. 비중이 이미 가까우면 거래하지 않아도 된다. */
function switchedMessage(investment, { now }) {
  const { leader, laggard } = investment.rank.ranking;
  return {
    title: `'${investment.name}'의 강한 자산이 바뀌었습니다`,
    body: [
      `1위 ${rankLabel(leader)}, 꼴찌 ${rankLabel(laggard)}`,
      `새 목표: ${summarize(investment.classes.map((item) => `${item.name} ${Number(item.targetRatio)}%`))}`,
      ...(investment.level === "warning" ? orderLines(investment) : ["비중이 경고 기준 안이라 아직 거래하지 않아도 됩니다."]),
      investment.level === "warning" && needsMoney(investment.plan) && "환전하거나 계좌로 옮길 돈이 있습니다. 앱에서 순서를 확인해 주세요.",
      oldBalance(investment.accounts, now),
    ]
      .filter(Boolean)
      .join("\n"),
    path: `investments/${investment.id}`,
  };
}

function rankingMessage({ id, name }) {
  return {
    title: `'${name}'의 강한 자산을 확인하지 못했습니다`,
    body: "지난달 말의 시세를 받지 못해 목표 비중을 정하지 못했습니다. 다음 확인 때 다시 시도하며, 그때까지 거래하지 마세요.",
    path: `investments/${id}`,
  };
}

function undecidedMessage({ id, name, undecided }) {
  return {
    title: `'${name}'에 자산군을 정할 자산이 있습니다`,
    body: `${summarize(undecided.map((item) => item.name))}\n정할 때까지 비중을 확인하지 못합니다.`,
    path: `investments/${id}/items`,
  };
}

function unpricedMessage({ id, name }, { unpriced }) {
  return {
    title: `'${name}'의 시세를 확인하지 못했습니다`,
    body: `${summarize(unpriced.map((item) => item.name))}\n하루 넘게 시세를 받지 못해 비중을 확인하지 못합니다.`,
    path: `investments/${id}`,
  };
}

/** 계좌마다 한 줄. 예: "키움 ISA: 채권 ETF 3주 매도, 금 2g 매수" */
function orderLines({ plan, accounts }) {
  const shown = plan.orders.slice(0, MAX_ORDERS);
  const lines = accounts.flatMap(({ id, name, kind }) => {
    const own = shown.filter((order) => order.accountId === id);
    if (own.length === 0) return [];
    const unit = kind === "gold" ? "g" : "주";
    const texts = own.map(
      (order) => `${order.name} ${Number(order.quantity)}${unit} ${order.action === "sell" ? "매도" : "매수"}`,
    );
    return [`${name}: ${texts.join(", ")}`];
  });
  const rest = plan.orders.length - shown.length;
  return rest > 0 ? [...lines, `외 주문 ${rest}건`] : lines;
}

function needsMoney({ exchanges, transfers, shortages }) {
  return exchanges.length + transfers.length + shortages.length > 0;
}

/** PC 실행기가 하루 넘게 꺼져 있었다면 그 사이의 거래가 빠졌을 수 있다. */
function oldBalance(accounts, now) {
  const synced = accounts.filter((account) => account.syncedAt !== null).map((account) => Date.parse(account.syncedAt));
  const oldest = Math.min(...synced);
  if (synced.length === 0 || now - oldest <= DAY_MS) return null;
  const date = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" }).format(oldest);
  return `${date}의 잔고로 계산했습니다. PC 실행기를 켜서 최신 잔고를 확인한 뒤 거래해 주세요.`;
}

function summarize(items) {
  const shown = items.slice(0, MAX_ITEMS).join(", ");
  return items.length > MAX_ITEMS ? `${shown} 외 ${items.length - MAX_ITEMS}개` : shown;
}
