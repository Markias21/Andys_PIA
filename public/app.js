/** 앱 진입점: 세션 확인, 해시 라우팅, 화면과 데이터 연결. */

import { api } from "./api.js";
import { ApiError } from "./core/errors.js";
import { staleSymbols, symbolsOf } from "./core/snapshot.js";
import { notificationState, turnOffNotifications, turnOnNotifications } from "./notifications.js";
import { registerServiceWorker } from "./pwa.js";
import * as tactics from "./tactics.js";
import { el, emptyState, messageOf, toast } from "./ui.js";
import { accountDetailView, accountFormView, accountListView } from "./views/accounts.js";
import { authView } from "./views/auth.js";
import { holdingFormView } from "./views/holdingForm.js";
import { homeView } from "./views/home.js";
import { investmentFormView } from "./views/investmentForm.js";
import { investmentDetailView, investmentItemsView, investmentListView } from "./views/investments.js";
import { notificationCard } from "./views/notifications.js";
import { tacticsView } from "./views/tactics/index.js";
import { taxView } from "./views/tax.js";
import { transactionsView } from "./views/transactions.js";

const AUTO_REFRESH_INTERVAL_MS = 10 * 60 * 1000;
const UNAUTHORIZED = 401;

const viewRoot = document.getElementById("view");
const chrome = [document.getElementById("topbar"), document.getElementById("tabbar")];

let isSignedIn = false;
let snapshot = null;
let lastAutoRefresh = 0;
let isOutdated = false; // 새 버전이 배포되어 이 화면의 코드가 예전 것이 되었는지

/* ── 경로 ───────────────────────────────────────────────────── */

const accountOf = (id) => find(snapshot.accounts, id);
const investmentOf = (id) => find(snapshot.investments, id);

/** 주소의 모양 → 화면. 괄호로 잡은 숫자가 순서대로 넘어간다. isForm 은 사용하는 중에 다시 그리지 않을 화면이다. */
const ROUTES = [
  { path: /^$/, view: () => homeView(snapshot) },
  { path: /^accounts$/, view: () => accountListView(snapshot) },
  { path: /^accounts\/new$/, view: () => accountForm(null), isForm: true },
  { path: /^accounts\/(\d+)$/, view: (id) => accountDetailView(accountOf(id), { onRefreshPrices: refreshPrices }) },
  { path: /^accounts\/(\d+)\/transactions$/, view: (id) => transactions(accountOf(id)), isForm: true },
  { path: /^accounts\/(\d+)\/edit$/, view: (id) => accountForm(accountOf(id)), isForm: true },
  { path: /^accounts\/(\d+)\/holdings\/new$/, view: (id) => holdingForm(accountOf(id), null), isForm: true },
  {
    path: /^accounts\/(\d+)\/holdings\/(\d+)$/,
    view: (id, holdingId) => holdingForm(accountOf(id), find(accountOf(id).holdings, holdingId)),
    isForm: true,
  },
  { path: /^investments$/, view: () => investmentListView(snapshot, notifications()) },
  { path: /^investments\/new$/, view: () => investmentForm(null), isForm: true },
  { path: /^investments\/(\d+)$/, view: (id) => investmentDetailView(investmentOf(id), api.loadPremiums) },
  { path: /^investments\/(\d+)\/edit$/, view: (id) => investmentForm(investmentOf(id)), isForm: true },
  {
    path: /^investments\/(\d+)\/items$/,
    view: (id) => investmentItemsView(investmentOf(id), { onAssign: assignHolding }),
    isForm: true,
  },
  { path: /^tax$/, view: () => taxView(snapshot, { onPlan: planRebuys, onCancel: cancelRebuys }) },
  { path: /^tactics(?:\/(?:calc|charts|search|rules))?$/, view: () => tacticsView(currentPath(), tactics), isForm: true },
];

function find(items, id) {
  const item = items.find((candidate) => candidate.id === Number(id));
  if (!item) throw new ApiError(404, "이미 삭제되었거나 찾을 수 없는 항목입니다.");
  return item;
}

function currentPath() {
  return window.location.hash.replace(/^#\/?/, "");
}

function currentRoute() {
  return ROUTES.find((route) => route.path.test(currentPath()));
}

function navigate(path) {
  if (currentPath() === path) render();
  else window.location.hash = `#/${path}`;
}

/* ── 그리기 ─────────────────────────────────────────────────── */

function show(node) {
  viewRoot.replaceChildren(node);
}

function render() {
  for (const node of chrome) node.hidden = !isSignedIn;
  if (!isSignedIn) return show(authView({ onSignIn: signIn }));
  if (snapshot === null) return load();

  const route = currentRoute();
  if (!route) return navigate("");
  const section = currentPath().split("/")[0];
  for (const tab of document.querySelectorAll("[data-tab]")) {
    if (tab.dataset.tab === section) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  try {
    show(route.view(...route.path.exec(currentPath()).slice(1)));
  } catch (failure) {
    if (!(failure instanceof ApiError)) throw failure;
    show(emptyState("찾을 수 없습니다", failure.message));
  }
}

/** 자산 현황을 새로 읽는다. 실패하면 이전 현황을 남겨 두고 오류를 던진다. */
async function reload() {
  try {
    snapshot = await api.loadSnapshot();
  } catch (failure) {
    if (failure instanceof ApiError && failure.status === UNAUTHORIZED) endSession();
    throw failure;
  }
}

async function load() {
  show(el("p", { class: "hint", text: "불러오는 중입니다." }));
  try {
    await reload();
  } catch (failure) {
    if (isSignedIn) showFailure(failure, load);
    return;
  }
  render();
  autoRefreshPrices();
}

function showFailure(failure, onRetry) {
  show(
    emptyState(
      "불러오지 못했습니다",
      messageOf(failure),
      el("button", { class: "btn", type: "button", text: "다시 시도", onclick: onRetry }),
    ),
  );
}

/* ── 세션 ───────────────────────────────────────────────────── */

async function signIn(email, password) {
  await api.signIn(email, password);
  isSignedIn = true;
  navigate("");
}

function endSession() {
  isSignedIn = false;
  snapshot = null;
  lastAutoRefresh = 0;
  render();
}

async function start() {
  try {
    isSignedIn = (await api.currentUser()) !== null;
    render();
  } catch (failure) {
    showFailure(failure, start);
  }
}

/* ── 시세 ───────────────────────────────────────────────────── */

async function refreshPrices() {
  try {
    const symbols = symbolsOf(snapshot);
    const updated = await api.refreshPrices(symbols);
    await reload();
    render();
    const failed = symbols.length - updated;
    toast(failed === 0 ? "시세를 갱신했습니다." : `${failed}개 종목의 시세를 가져오지 못했습니다.`);
  } catch (failure) {
    toast(messageOf(failure));
  }
}

/** 화면을 먼저 보여준 뒤 오래된 시세를 조용히 갱신한다. 실패하면 저장된 가격과 시각이 그대로 보인다. */
async function autoRefreshPrices() {
  const symbols = staleSymbols(snapshot);
  if (symbols.length === 0 || Date.now() - lastAutoRefresh < AUTO_REFRESH_INTERVAL_MS) return;
  lastAutoRefresh = Date.now();
  try {
    if ((await api.refreshPrices(symbols)) === 0) return;
    await reload();
    if (!currentRoute()?.isForm) render();
  } catch {
    // 자동 갱신은 거들 뿐이다. 사용자가 시세 갱신을 누르면 이유를 알려준다.
  }
}

/* ── 저장 ───────────────────────────────────────────────────── */

/** 저장한 뒤 새 현황으로 다음 화면을 연다. 저장은 됐는데 다시 읽기만 실패하면 다음 화면에서 다시 읽는다. */
async function finish(message, path) {
  try {
    await reload();
  } catch {
    snapshot = null;
  }
  toast(message);
  if (isSignedIn) navigate(path);
}

async function removeAfterConfirm(question, action, message, path) {
  if (!window.confirm(question)) return;
  try {
    await action();
    await finish(message, path);
  } catch (failure) {
    toast(messageOf(failure));
  }
}

function accountForm(account) {
  return accountFormView(account, {
    onSubmit: async (input) => {
      const id = await api.saveAccount(account?.id ?? null, input);
      await finish("계좌를 저장했습니다.", `accounts/${id}`);
    },
    onDelete: () =>
      removeAfterConfirm(
        `'${account.name}' 계좌와 보유 자산 ${account.holdings.length}개의 기록을 삭제할까요?`,
        () => api.deleteAccount(account.id),
        "계좌를 삭제했습니다.",
        "accounts",
      ),
  });
}

function transactions(account) {
  return transactionsView(account, {
    onLoad: (offset, limit) => api.loadTransactions(account.id, offset, limit),
  });
}

function holdingForm(account, holding) {
  const path = `accounts/${account.id}`;
  return holdingFormView(account, holding, {
    onSearch: api.searchAssets,
    onQuote: api.getQuote,
    onSubmit: async (input, pricedAt) => {
      if (holding) await api.updateHolding(holding.id, input, pricedAt);
      else await api.addHolding(account.id, input, pricedAt);
      await finish("자산을 저장했습니다.", path);
    },
    onDelete: () =>
      removeAfterConfirm(
        `'${holding.name}'의 기록을 삭제할까요?`,
        () => api.deleteHolding(holding.id),
        "자산을 삭제했습니다.",
        path,
      ),
  });
}

function investmentForm(investment) {
  return investmentFormView(investment, snapshot.accounts, {
    onSubmit: async (input) => {
      const id = await api.saveInvestment(investment?.id ?? null, input);
      const isNewPassive = investment === null && input.kind === "passive";
      await finish("투자를 저장했습니다.", isNewPassive ? `investments/${id}/items` : `investments/${id}`);
    },
    onDelete: () =>
      removeAfterConfirm(
        `'${investment.name}' 투자를 삭제할까요? 계좌와 보유 자산은 그대로 남습니다.`,
        () => api.deleteInvestment(investment.id),
        "투자를 삭제했습니다.",
        "investments",
      ),
  });
}

function notifications() {
  return notificationCard({
    loadState: notificationState,
    onTurnOn: turnOnNotifications,
    onTurnOff: turnOffNotifications,
  });
}

async function planRebuys(sales) {
  try {
    await api.planRebuys(sales);
    await finish("다시 살 날짜와 수량을 알려 드리겠습니다.", "tax");
  } catch (failure) {
    toast(messageOf(failure));
  }
}

function cancelRebuys() {
  return removeAfterConfirm("다시 살 종목의 안내를 그만둘까요? 보유 자산의 기록은 바뀌지 않습니다.", () => api.cancelRebuys(), "안내를 그만두었습니다.", "tax");
}

/** @returns {Promise<boolean>} 저장했는지. 실패하면 화면이 이전 선택으로 되돌린다. */
async function assignHolding(id, assignment) {
  try {
    await api.assignHolding(id, assignment);
  } catch (failure) {
    toast(messageOf(failure));
    return false;
  }
  // 고르는 화면은 그대로 두고, 다음 화면이 새 현황을 읽게 한다.
  snapshot = null;
  return true;
}

document.getElementById("logout-button").addEventListener("click", async () => {
  await api.signOut();
  endSession();
});
window.addEventListener("hashchange", () => {
  if (isOutdated) return window.location.reload();
  window.scrollTo(0, 0);
  render();
});

registerServiceWorker({
  onOpen({ path }) {
    // 알림을 보낸 뒤에 바뀌었을 수 있으므로 현황을 새로 읽는다.
    snapshot = null;
    navigate(path);
  },
  onUpdate() {
    // 예전 코드는 바뀐 데이터베이스와 맞지 않을 수 있다. 입력하던 내용을 잃지 않게 입력 화면에서는 나갈 때 바꾼다.
    if (isSignedIn && !currentRoute()?.isForm) window.location.reload();
    else isOutdated = true;
  },
});
start();
