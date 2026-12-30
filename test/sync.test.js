/** 증권사 잔고를 앱의 계좌에 반영하는 규칙. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { linkAccounts } from "../agent/link.js";
import { overseasGainOf } from "../agent/gains.js";
import { planSync, syncAll } from "../agent/sync.js";
import { dec } from "../public/core/decimal.js";
import { buildSnapshot } from "../public/core/snapshot.js";

const item = (symbol, quantity, price, name = `종목 ${symbol}`) => ({
  name,
  symbol,
  quantity: dec(quantity),
  price: dec(price),
});
const won = (securities, cash = "0") => ({ currency: "KRW", securities, cash: dec(cash) });
const dollar = (securities, cash = "0") => ({ currency: "USD", securities, cash: dec(cash) });

let nextId = 1;
const saved = (symbol, quantity, extra = {}) => ({
  id: nextId++,
  kind: "security",
  name: `종목 ${symbol}`,
  symbol,
  currency: "KRW",
  quantity: dec(quantity),
  ...extra,
});
const cashOf = (quantity, currency = "KRW") => saved("", quantity, { kind: "cash", name: "현금", currency });
const plain = (value) => JSON.parse(JSON.stringify(value));

test("있던 종목은 수량과 가격을, 현금은 금액을 바꾸고, 새 종목은 추가한다", () => {
  const etf = saved("360750", "1");
  const cash = cashOf("5");
  const plan = planSync([etf, cash], [won([item("360750", "3", "24500"), item("005930", "2", "70000")], "900")]);

  assert.deepEqual(plain(plan.updates), [
    { id: etf.id, symbol: "360750", quantity: "3", price: "24500" },
    { id: cash.id, symbol: "", quantity: "900", price: null },
  ]);
  assert.deepEqual(plain(plan.inserts), [
    { kind: "security", name: "종목 005930", symbol: "005930", currency: "KRW", quantity: "2", price: "70000" },
  ]);
});

test("증권사의 매입단가를 함께 반영한다", () => {
  const etf = saved("360750", "1");
  const costly = (symbol) => ({ ...item(symbol, "1", "100"), averageCost: dec("90") });
  const { updates, inserts } = planSync([etf], [won([costly("360750"), costly("005930")])]);
  assert.deepEqual([...updates, ...inserts].map((row) => String(row.average_cost)), ["90", "90"]);
});

test("일부를 다 팔았으면 지우지 않고 수량만 0 으로 둔다", () => {
  const sold = saved("005930", "2");
  const { updates } = planSync([saved("360750", "1"), sold], [won([item("360750", "1", "100")])]);
  assert.deepEqual(plain(updates.at(-1)), { id: sold.id, symbol: "005930", quantity: "0", price: null });
});

test("갖고 있던 종목이 통째로 사라진 응답은 통화별로 거부한다", () => {
  assert.throws(() => planSync([saved("360750", "1")], [won([], "900")]), /하나도 없다고/);
  const holdings = [saved("360750", "1"), saved("AAPL.O", "1", { currency: "USD" })];
  assert.throws(() => planSync(holdings, [won([item("360750", "1", "1")]), dollar([])]), /USD 종목이 하나도/);
  // 앱에서 수량을 0 으로 바꾸면 받아들인다.
  assert.deepEqual(planSync([saved("360750", "0")], [won([])]).inserts, []);
});

test("코드 없이 직접 입력한 자산은 이름이 같을 때만 증권사 종목으로 보고, 나머지는 건드리지 않는다", () => {
  const named = saved("", "1", { name: "TIGER ETF" });
  const fund = saved("", "7", { name: "다른 곳의 펀드" });
  const { updates, inserts } = planSync([named, fund], [won([item("360750", "3", "100", "TIGER ETF")])]);
  assert.deepEqual(plain(updates), [{ id: named.id, symbol: "360750", quantity: "3", price: "100" }]);
  assert.deepEqual(inserts, []);
});

test("미국 종목은 거래소 표시가 붙은 코드와도 맞춰 보고, 저장된 코드를 지킨다", () => {
  const apple = saved("AAPL.O", "1", { currency: "USD" });
  const { updates, inserts } = planSync([apple], [dollar([item("AAPL", "5", "275.24")], "80.5")]);
  assert.deepEqual(plain(updates), [{ id: apple.id, symbol: "AAPL.O", quantity: "5", price: "275.24" }]);
  assert.deepEqual(plain(inserts.map(({ name, quantity }) => [name, quantity])), [["미국 달러 USD", "80.5"]]);
});

test("증권사가 다루지 않는 통화의 자산은 그대로 둔다", () => {
  const yen = saved("7203", "1", { currency: "JPY" });
  assert.deepEqual(planSync([yen, cashOf("5", "JPY")], [won([])]), { updates: [], inserts: [] });
});

test("마이너스 예수금이나 0원인 현재가는 반영하지 않는다", () => {
  assert.throws(() => planSync([], [won([], "-1")]), /마이너스/);
  assert.throws(() => planSync([], [won([item("360750", "1", "0")])]), /올바르지 않아/);
});

/* ── 여러 계좌 ──────────────────────────────────────────────── */

const ACCOUNTS = [
  { id: 1, name: "종합 1", broker: "kiwoom", kind: "general", account_tail: "1111" },
  { id: 2, name: "종합 2", broker: "kiwoom", kind: "general", account_tail: "2222" },
  { id: 3, name: "금", broker: "kiwoom", kind: "gold", account_tail: "3333" },
  { id: 4, name: "직접 입력", broker: "other", kind: "general" },
];

/** 받은 요청을 기록하는 가짜 저장소. */
function fakeStore({ accounts = ACCOUNTS, holdings = [], rates = [["KRW", dec("1")], ["USD", dec("1400")]] } = {}) {
  const log = { gains: [], transactions: [], applied: [], errors: [], daily: [], linked: [], created: [] };
  const rows = { accounts, holdings, investments: [], classes: [], history: [], cashFlows: [], rebuys: [], rankings: [] };
  return {
    log,
    loadSnapshot: async () => buildSnapshot(rows, new Map(rates)),
    refreshPrices: async () => 0,
    searchAssets: async () => [{ symbol: "AAPL.O", name: "애플" }],
    loadLedger: async () => [],
    saveOverseasGain: async (id, { year, amount }) => log.gains.push([id, year, String(amount)]),
    applySync: async (id, plan) => log.applied.push([id, plain(plan)]),
    applyTransactions: async (id, from, to, list) => log.transactions.push([id, from, to, list.length]),
    reportSyncError: async (id, message) => log.errors.push([id, message]),
    recordDaily: async (list) => log.daily.push(...list.map((row) => ({ ...row, value: String(row.value) }))),
    linkAccount: async (id, tail) => log.linked.push([id, tail]),
    createAccount: async (account) => log.created.push(account),
  };
}

const key = (tail) => ({ appKey: `app-${tail}`, secretKey: "s", tail });

/** 앱키마다 다른 계좌로 이어지는 가짜 증권사. */
function fakeBroker(balances) {
  const asked = [];
  let open = 0;
  const connect = async ({ appKey }) => {
    open += 1;
    const tail = appKey.slice(-4);
    return {
      getAccountNumber: async () => balances[tail].number ?? `5555${tail}`,
      getBalance: async (kind) => {
        asked.push([tail, kind]);
        if (balances[tail].error) throw new Error(balances[tail].error);
        return balances[tail].balance;
      },
      getTransactions: async (kind, from, to) => {
        if (balances[tail].ledgerError === from) throw new Error("조회 제한");
        return [{ date: to }];
      },
      getOverseasGains: async () => {
        if (balances[tail].gainError) throw new Error(balances[tail].gainError);
        return [{ date: "2026-12-10", symbol: "AAPL", amount: dec("1500") }];
      },
      close: async () => {
        open -= 1;
      },
    };
  };
  return { asked, connect, openCount: () => open };
}

const NOW = new Date("2026-12-26T16:00:00Z"); // 한국 시간으로는 27일

test("계좌마다 종류에 맞게 읽고, 한 계좌가 실패해도 나머지는 반영한다", async () => {
  const store = fakeStore({
    holdings: [
      { id: 9, account_id: 4, asset_class_id: null, is_buy_target: true, kind: "cash", name: "원화", symbol: "", currency: "KRW", quantity: "500", price: "1", price_updated_at: null },
    ],
  });
  const broker = fakeBroker({
    1111: { balance: [won([item("360750", "1", "100")]), dollar([item("AAPL", "1", "275")])] },
    2222: { error: "점검 중" },
    3333: { balance: [won([item("M04020000", "5", "150000")])] },
  });
  const { results, isRecorded } = await syncAll(["1111", "2222", "3333"].map(key), {
    broker: "kiwoom",
    connect: broker.connect,
    store,
    now: NOW,
  });

  assert.deepEqual(broker.asked, [["1111", "general"], ["2222", "general"], ["3333", "gold"]]);
  assert.deepEqual(results.map(({ error }) => error), [null, "점검 중", null]);
  assert.deepEqual(store.log.applied.map(([id]) => id), [1, 3]);
  // 앱의 시세 갱신이 알아보는 코드로 저장한다.
  assert.deepEqual(store.log.applied[0][1].inserts.map(({ symbol }) => symbol), ["360750", "AAPL.O"]);
  assert.deepEqual(store.log.errors, [[2, "점검 중"]]);
  assert.equal(broker.openCount(), 0, "실패해도 토큰을 폐기해야 한다");
  assert.equal(isRecorded, true);
  assert.deepEqual(
    store.log.daily,
    [{ accountId: 4, date: "2026-12-27", value: "500", isEstimate: false, balance: null }],
    "한 번도 읽지 못한 계좌를 0원으로 남기지 않는다",
  );
});

test("키가 다른 계좌의 것이면 아무것도 덮어쓰지 않는다", async () => {
  const store = fakeStore();
  const broker = fakeBroker({ 1111: { number: "55559999", balance: [won([])] } });
  const { results } = await syncAll([key("1111")], { broker: "kiwoom", connect: broker.connect, store, now: NOW });
  assert.match(results[0].error, /실제 계좌가 다릅니다/);
  assert.deepEqual(store.log.applied, []);
});

test("오늘 잔고를 읽은 계좌는 대조할 잔고와 함께 확정값으로, 읽지 못한 계좌는 추정값으로 남긴다", async () => {
  const holding = (id, account_id) => ({
    id, account_id, asset_class_id: null, is_buy_target: true, kind: "security", name: "ETF", symbol: "360750",
    currency: "KRW", quantity: "2.0", price: "100", price_updated_at: NOW.toISOString(),
  });
  const store = fakeStore({
    accounts: [
      { ...ACCOUNTS[0], synced_at: "2026-12-26T15:30:00Z" }, // 한국 시간으로 27일
      { ...ACCOUNTS[1], synced_at: "2026-12-26T14:30:00Z" }, // 한국 시간으로 26일
    ],
    holdings: [holding(1, 1), holding(2, 2)],
  });
  const { confirmedDays } = await syncAll([], { broker: "kiwoom", connect: null, store, now: NOW });
  assert.deepEqual(store.log.daily.map(({ accountId, isEstimate, balance }) => [accountId, isEstimate, balance]), [
    [1, false, [["KRW", "360750", "2"]]],
    [2, true, null],
  ]);
  assert.equal(confirmedDays, 0);
});

test("환율을 모르면 그날의 추이를 남기지 않는다", async () => {
  const store = fakeStore({
    rates: [["KRW", dec("1")]],
    holdings: [
      { id: 9, account_id: 4, asset_class_id: null, is_buy_target: true, kind: "cash", name: "달러", symbol: "", currency: "USD", quantity: "5", price: "1", price_updated_at: null },
    ],
  });
  const { isRecorded } = await syncAll([], { broker: "kiwoom", connect: null, store, now: NOW });
  assert.equal(isRecorded, false);
  assert.deepEqual(store.log.daily, []);
});

test("연결되지 않은 계좌만 묻고, 앱의 계좌에 잇거나 새로 만든다", async () => {
  const accounts = [ACCOUNTS[0], { id: 5, name: "내 ISA", broker: "kiwoom", kind: "isa" }, ACCOUNTS[3]];
  const store = fakeStore({ accounts });
  const answers = ["0", "가", "1", "4"]; // 잘못된 번호는 다시 묻는다
  const shown = [];
  await linkAccounts([key("1111"), key("7777"), key("8888")], {
    broker: "kiwoom",
    store,
    ask: async () => answers.shift(),
    say: (text) => shown.push(text),
  });

  assert.deepEqual(store.log.linked, [[5, "7777"]]);
  assert.deepEqual(store.log.created, [{ name: "금현물 8888", broker: "kiwoom", kind: "gold", tail: "8888" }]);
  assert.ok(!shown.join().includes("1111") && !shown.join().includes("직접 입력"));
});

test("끝 네 자리가 같은 계좌가 둘이면 섞이지 않도록 멈춘다", async () => {
  const store = fakeStore();
  await assert.rejects(linkAccounts([key("1111"), key("1111")], { broker: "kiwoom", store }), /구분할 수 없습니다/);
});

test("거래내역은 처음에 1년을 나누어 받고, 다음부터는 최근 며칠만 겹쳐 받는다", async () => {
  const accounts = [ACCOUNTS[0], { ...ACCOUNTS[2], transactions_from: "2025-12-26", transactions_through: "2026-12-26" }];
  const store = fakeStore({ accounts });
  const broker = fakeBroker({ 1111: { balance: [won([])] }, 3333: { balance: [won([])] } });
  await syncAll([key("1111"), key("3333")], { broker: "kiwoom", connect: broker.connect, store, now: NOW });

  const ranges = store.log.transactions.map(([id, from, to]) => [id, from, to]);
  assert.deepEqual(ranges[0], [1, "2025-12-27", "2026-03-26"]);
  assert.deepEqual(ranges[1].slice(1, 2), ["2026-03-27"], "하루도 빠지거나 겹치지 않아야 한다");
  assert.deepEqual(ranges.filter(([id]) => id === 1).at(-1)[2], "2026-12-27");
  assert.deepEqual(ranges.filter(([id]) => id === 3), [[3, "2026-12-19", "2026-12-27"]]);
});

test("언제부터 받았는지 모르거나 1년이 안 되면 처음부터 다시 받는다", async () => {
  for (const transactions_from of [null, "2026-12-19"]) {
    const store = fakeStore({ accounts: [{ ...ACCOUNTS[2], transactions_from, transactions_through: "2026-12-26" }] });
    const broker = fakeBroker({ 3333: { balance: [won([])] } });
    await syncAll([key("3333")], { broker: "kiwoom", connect: broker.connect, store, now: NOW });
    assert.equal(store.log.transactions[0][1], "2025-12-27");
  }
});

test("해외주식 손익은 위탁종합에서만 받고, 실패하면 저장하지 않고 이유를 알린다", async () => {
  const store = fakeStore();
  const balance = [won([])];
  const broker = fakeBroker({ 1111: { balance }, 2222: { balance, gainError: "점검 중" }, 3333: { balance } });
  const { results } = await syncAll(["1111", "2222", "3333"].map(key), { broker: "kiwoom", connect: broker.connect, store, now: NOW });
  assert.deepEqual(store.log.gains, [[1, 2026, "1500"]]);
  assert.match(results[1].error, /손익을 가져오지 못했습니다\. 점검 중/);
});

test("해외주식 손익은 판 날이 아니라 결제된 날의 해에 넣는다", async () => {
  const gain = (date, symbol, amount) => ({ date, symbol, amount: dec(amount) });
  const session = {
    getOverseasGains: async (since, today) => {
      assert.deepEqual([since, today], ["2025-12-18", "2026-12-31"]);
      return [
        gain("2025-12-30", "A", "1"), // 거래내역의 체결일과 같다. 2026년에 결제됐다.
        gain("2025-12-31", "B", "10"), // 거래내역의 결제일과 같다. 지난해 것이다.
        gain("2026-06-01", "C", "100"),
        gain("2026-12-30", "D", "1000"), // 아직 결제 전이고 내년에 결제된다.
      ];
    },
  };
  const loadLedger = async () => [
    { flow: "sell", symbol: "A", tradedOn: "2025-12-30", date: "2026-01-02" },
    { flow: "sell", symbol: "B", tradedOn: "2025-12-29", date: "2025-12-31" },
  ];
  const { year, amount } = await overseasGainOf(session, loadLedger, "2026-12-31");
  assert.deepEqual([year, String(amount)], [2026, "101"]);
});

test("거래내역만 실패하면 잔고와 앞서 받은 기간은 남기고 이유를 알린다", async () => {
  const store = fakeStore({ accounts: [ACCOUNTS[0]] });
  const broker = fakeBroker({ 1111: { balance: [won([])], ledgerError: "2026-03-27" } });
  const { results } = await syncAll([key("1111")], { broker: "kiwoom", connect: broker.connect, store, now: NOW });
  assert.match(results[0].error, /잔고는 반영했지만.*조회 제한/);
  assert.equal(store.log.applied.length, 1);
  assert.equal(store.log.transactions.length, 1);
  assert.equal(broker.openCount(), 0);
});
