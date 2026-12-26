import assert from "node:assert/strict";
import { test } from "node:test";

import { connect } from "../agent/brokers/kiwoom.js";

const KEYS = { appKey: "test-app-key", secretKey: "test-secret-key" };
const OK = { return_code: 0, return_msg: "정상" };
const TOKEN = { ...OK, token: "test-token" };

/** api-id 별로 정해 둔 응답을 차례로 돌려주는 가짜 키움 서버. */
function fakeKiwoom(answers) {
  const calls = [];
  const queues = new Map(Object.entries({ au10001: [TOKEN], au10002: [OK], ...answers }));
  const request = async (url, { headers, body }) => {
    calls.push({ url, id: headers["api-id"], headers, body: JSON.parse(body) });
    const { status = 200, next, ...payload } = queues.get(headers["api-id"]).shift();
    return new Response(JSON.stringify(payload), {
      status,
      headers: next ? { "cont-yn": "Y", "next-key": next } : {},
    });
  };
  return { calls, options: { request, wait: async () => {} } };
}

const stock = (code, quantity, price) => ({ stk_cd: code, stk_nm: "종목", rmnd_qty: quantity, cur_prc: price });

test("0 으로 채운 수량과 부호가 붙은 현재가를 읽는다", async () => {
  const { options } = fakeKiwoom({
    kt00018: [{ ...OK, acnt_evlt_remn_indv_tot: [stock("A360750", "000000000000003", "-00000024500")] }],
  });
  const [holding] = await (await connect(KEYS, options)).getStocks();

  assert.equal(holding.symbol, "360750");
  assert.equal(holding.quantity.toString(), "3");
  assert.equal(holding.price.toString(), "24500");
});

test("잔고가 여러 페이지면 끝까지 읽는다", async () => {
  const { calls, options } = fakeKiwoom({
    kt00018: [
      { ...OK, next: "page-2", acnt_evlt_remn_indv_tot: [stock("A005930", "1", "100")] },
      { ...OK, acnt_evlt_remn_indv_tot: [stock("A000660", "2", "200")] },
    ],
  });
  const stocks = await (await connect(KEYS, options)).getStocks();

  assert.deepEqual(stocks.map((row) => row.symbol), ["005930", "000660"]);
  assert.equal(calls.at(-1).headers["next-key"], "page-2");
});

test("금현물은 g 단위 수량과 예수금을 읽는다", async () => {
  const { options } = fakeKiwoom({
    kt50020: [
      {
        ...OK,
        tot_entr: "000000500000",
        net_entr: "000000400000",
        gold_acnt_evlt_prst: [
          { stk_cd: "M04020000", stk_nm: "금 99.99_1Kg", real_qty: "000000000002", cur_prc: "000000151780" },
        ],
      },
    ],
  });
  const gold = await (await connect(KEYS, options)).getGold();

  assert.equal(gold.holdings[0].quantity.toString(), "2");
  assert.equal(gold.deposit.settled.toString(), "400000");
});

test("목록이나 숫자가 빠진 응답을 0 으로 여기지 않는다", async () => {
  const { options } = fakeKiwoom({ kt00018: [OK], kt00001: [{ ...OK, entr: "", d2_entra: "0" }] });
  const account = await connect(KEYS, options);

  await assert.rejects(account.getStocks(), /목록/);
  await assert.rejects(account.getDeposit(), /숫자가 아닌/);
});

test("원화 예수금은 추정조회로 묻고, 결제할 매매로 설명되지 않는 0 은 믿지 않는다", async () => {
  const deposit = (entr, d2, d1Trade = "", d2Trade = "") => ({
    ...OK, entr, d2_entra: d2, d1_slby_exct_amt: d1Trade, d2_slby_exct_amt: d2Trade,
  });
  const { calls, options } = fakeKiwoom({
    kt00001: [
      deposit("000000000017534", "000000000012550", "-00000000000084", "-00000000004900"), // 명세의 예시
      deposit("000000000000500", "000000000000000", "-00000000000500"),
      deposit("000000000000500", "000000000000000"),
    ],
  });
  const account = await connect(KEYS, options);

  assert.equal((await account.getDeposit()).settled.toString(), "12550");
  assert.deepEqual(calls.at(-1).body, { qry_tp: "3" });
  assert.equal((await account.getDeposit()).settled.toString(), "0"); // 가진 돈을 모두 매수에 썼다
  await assert.rejects(account.getDeposit(), /서로 맞지 않아/);
});

test("오류 문구에 키와 토큰이 드러나지 않는다", async () => {
  const { options } = fakeKiwoom({ kt00018: [{ status: 500, return_code: 1, return_msg: "점검 중" }] });
  const account = await connect(KEYS, options);

  await assert.rejects(account.getStocks(), (error) => {
    assert.match(error.message, /점검 중/);
    assert.doesNotMatch(error.message, /test-/);
    return true;
  });
});

test("계좌번호 뒤의 분류용 두 자리를 뗀다", async () => {
  const { options } = fakeKiwoom({ ka00001: [{ ...OK, acctNo: "1234567811" }] });
  assert.equal(await (await connect(KEYS, options)).getAccountNumber(), "12345678");
});

test("조회 API 만 부르고, 키는 키움 주소로만 보낸다", async () => {
  const { calls, options } = fakeKiwoom({
    ka00001: [{ ...OK, acctNo: "1234567811" }],
    kt00001: [{ ...OK, entr: "1", d2_entra: "1" }],
    kt00018: [{ ...OK, acnt_evlt_remn_indv_tot: [] }],
    kt50020: [{ ...OK, tot_entr: "0", net_entr: "0", gold_acnt_evlt_prst: [] }],
    ust21070: [{ ...OK, result_list: [] }],
    ust21160: [{ ...OK, d0_usd_fx_entr: "0.000", d4_usd_fx_entr: "0.000" }],
    kt00015: [{ ...OK, trst_ovrl_trde_prps_array: [] }],
    kt50032: [{ ...OK, gold_trde_hist: [] }],
    ust21530: [{ ...OK, result_list: [] }],
  });
  const { getBalance, getTransactions, getOverseasGains, ...account } = await connect(KEYS, options); // getBalance 는 나머지를 묶어 부를 뿐이다.
  for (const kind of ["general", "gold"]) await getTransactions(kind, "2026-12-01", "2026-12-26");
  await getOverseasGains("2026-12-01", "2026-12-26");
  for (const run of Object.values(account)) await run();

  assert.deepEqual(
    calls.map((call) => call.id).sort(),
    ["au10001", "au10002", "ka00001", "kt00001", "kt00015", "kt00018", "kt50020", "kt50032", "ust21070", "ust21160", "ust21530"],
  );
  assert.ok(calls.every((call) => call.url.startsWith("https://api.kiwoom.com/")));
});

test("위탁종합은 원화와 달러 잔고를, ISA 는 원화 잔고만 읽는다", async () => {
  const { options } = fakeKiwoom({
    kt00018: [{ ...OK, acnt_evlt_remn_indv_tot: [stock("A360750", "3", "24500")] }],
    kt00001: [{ ...OK, entr: "1000", d2_entra: "900" }],
    ust21070: [
      {
        ...OK,
        result_list: [
          { crnc_code: "USD", stk_cd: "AAPL", frgn_stk_nm: "애플", qty: "000000000003", poss_qty: "000000000005", now_pric: "275.2400" },
        ],
      },
    ],
    ust21160: [{ ...OK, d0_usd_fx_entr: "100.000", d4_usd_fx_entr: "80.500" }],
  });
  const [won, dollar] = await (await connect(KEYS, options)).getBalance("general");

  assert.deepEqual([won.currency, won.securities[0].symbol, String(won.cash)], ["KRW", "360750", "900"]);
  // 결제 전 매매까지 반영한 수량과 예수금을 쓴다.
  assert.deepEqual(
    [dollar.currency, dollar.securities[0].symbol, String(dollar.securities[0].quantity), String(dollar.cash)],
    ["USD", "AAPL", "5", "80.500"],
  );

  const isa = await connect(KEYS, fakeKiwoom({ kt00018: [{ ...OK, acnt_evlt_remn_indv_tot: [] }], kt00001: [{ ...OK, entr: "1", d2_entra: "1" }] }).options);
  assert.deepEqual((await isa.getBalance("isa")).map(({ currency }) => currency), ["KRW"]);
});

test("거래내역에 조회 구분으로 입출금과 매매를 표시하고, 통화에 맞는 금액을 쓰며, 매매에만 체결일을 적는다", async () => {
  const buy = { trde_dt: "20261201", trde_no: "000000001", cntr_dt: "20261129", rmrk_nm: "장내매수", exct_amt: "000000000100015", trde_amt: "000000000100000", fc_exct_amt: "0.00", fc_trde_amt: "0.00", crnc_cd: "KRW", stk_cd: "A360750", stk_nm: "ETF", trde_qty_jwa_cnt: "4" };
  const deposit = { ...buy, trde_no: "000000002", rmrk_nm: "이체입금", exct_amt: "000000000500000", stk_cd: "", stk_nm: "", trde_qty_jwa_cnt: "0" };
  const dollar = { ...buy, trde_no: "000000003", rmrk_nm: "매도", exct_amt: "000000000000000", trde_amt: "000000000000000", fc_exct_amt: "1,085.30", crnc_cd: "USD", stk_cd: "BAC", stk_nm: "뱅크오브아메리카", trde_qty_jwa_cnt: "20" };
  const exchange = { ...deposit, trde_no: "000000004", rmrk_nm: "환전" };
  const page = (...rows) => ({ ...OK, trst_ovrl_trde_prps_array: rows });
  // 전체, 매수, 매도, 입금, 출금 순서로 묻는다.
  const { options } = fakeKiwoom({
    kt00015: [page(buy, deposit, dollar, exchange), page(buy), page(dollar), page(deposit), page()],
  });
  const rows = await (await connect(KEYS, options)).getTransactions("general", "2026-12-01", "2026-12-26");

  assert.deepEqual(
    rows.map((row) => [row.date, row.tradedOn, row.flow, row.symbol, row.currency, row.quantity && String(row.quantity), String(row.amount)]),
    [
      ["2026-12-01", "2026-11-29", "buy", "360750", "KRW", "4", "100015"],
      ["2026-12-01", null, "in", "", "KRW", null, "500000"],
      ["2026-12-01", "2026-11-29", "sell", "BAC", "USD", "20", "1085.30"],
      ["2026-12-01", null, "other", "", "KRW", null, "500000"],
    ],
  );
});

test("거래가 없는 기간이라는 오류는 빈 목록으로 보고, 다른 오류와 잔고의 오류는 그대로 알린다", async () => {
  const empty = { return_code: 20, return_msg: "[2000](501724:관련자료가없습니다)" };
  const { options } = fakeKiwoom({
    kt50032: [empty, { return_code: 3, return_msg: "조회 제한" }],
    ust21530: [empty, { return_code: 20, return_msg: "[2000](571758:조회내역이 없습니다.)" }],
    kt00018: [empty],
  });
  const account = await connect(KEYS, options);
  assert.deepEqual(await account.getTransactions("gold", "2026-12-01", "2026-12-26"), []);
  assert.deepEqual(await account.getOverseasGains("2026-12-01", "2026-12-26"), []);
  assert.deepEqual(await account.getOverseasGains("2026-12-01", "2026-12-26"), []);
  await assert.rejects(account.getTransactions("gold", "2026-12-01", "2026-12-26"), /조회 제한/);
  await assert.rejects(account.getStocks(), /관련자료/);
});

test("미국 주식의 손익은 원화로 묻고, 매입단가는 없으면 모르는 값으로 둔다", async () => {
  const { calls, options } = fakeKiwoom({
    ust21530: [
      { ...OK, result_list: [] },
      { ...OK, result_list: [{ sell_dt: "20260611", stk_cd: "TSLA", pl_amt: "-85008.00" }] },
      { ...OK, result_list: [] },
    ],
    kt00018: [
      {
        ...OK,
        acnt_evlt_remn_indv_tot: [
          { ...stock("A360750", "3", "24500"), pur_pric: "000000000020000" },
          { ...stock("A005930", "1", "100"), pur_pric: "000000000000000" },
          stock("A000660", "1", "100"),
        ],
      },
    ],
  });
  const account = await connect(KEYS, options);
  const [gain] = await account.getOverseasGains("2026-01-01", "2026-12-26");
  assert.deepEqual([gain.date, gain.symbol, String(gain.amount)], ["2026-06-11", "TSLA", "-85008.00"]);
  // 한 번에 6개월까지만 조회할 수 있어 나누어 묻는다.
  assert.deepEqual(
    calls.filter(({ id }) => id === "ust21530").map(({ body }) => `${body.fc_krw_tp} ${body.strt_dt}~${body.end_dt}`),
    ["1 20260101~20260530", "1 20260531~20261027", "1 20261028~20261226"],
  );
  assert.deepEqual((await account.getStocks()).map(({ averageCost }) => averageCost && String(averageCost)), ["20000", null, null]);
});
