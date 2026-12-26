import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { connect } from "../agent/brokers/kiwoom.js";
import { loadKeys } from "../agent/keys.js";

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

  await assert.rejects(account.getStocks(), /잔고 목록/);
  await assert.rejects(account.getDeposit(), /숫자가 아닌/);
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
  });
  const account = await connect(KEYS, options);
  for (const run of Object.values(account)) await run();

  assert.deepEqual(
    calls.map((call) => call.id).sort(),
    ["au10001", "au10002", "ka00001", "kt00001", "kt00018", "kt50020"],
  );
  assert.ok(calls.every((call) => call.url.startsWith("https://api.kiwoom.com/")));
});

test("키 파일을 계좌별로 짝지어 읽고, 빠진 파일은 끝 네 자리로 알린다", () => {
  const folder = mkdtempSync(join(tmpdir(), "pia-keys-"));
  try {
    writeFileSync(join(folder, "1234567890_appkey.txt"), "\uFEFFfake-app-key-0123456789\r\n");
    assert.throws(() => loadKeys(folder), (error) => /\*\*\*\*7890/.test(error.message) && !/123456/.test(error.message));

    // 키움이 실제로 주는 이름과 안내문에 나오는 이름을 모두 받는다.
    for (const kind of ["secretkey", "appsecret"]) {
      const path = join(folder, `1234567890_${kind}.txt`);
      writeFileSync(path, "fake-secret-key-0123456789");
      assert.deepEqual(loadKeys(folder), [
        { appKey: "fake-app-key-0123456789", secretKey: "fake-secret-key-0123456789", label: "****7890" },
      ]);
      rmSync(path);
    }
  } finally {
    rmSync(folder, { recursive: true });
  }
});
