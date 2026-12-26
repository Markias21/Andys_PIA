import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";

import { openKeys } from "../agent/keys.js";
import { askHidden } from "../agent/prompt.js";
import { lock, unlock } from "../agent/vault.js";

const PASSWORD = "가짜 비밀번호 1234";
const APP_KEY = "fake-app-key-0123456789";
const SECRET_KEY = "fake-secret-key-0123456789";

/** 임시 키 폴더에서 실행하고 지운다. 실제 키 폴더는 건드리지 않는다. */
function withFolder(run) {
  return async () => {
    const folder = mkdtempSync(join(tmpdir(), "pia-keys-"));
    try {
      await run(folder);
    } finally {
      rmSync(folder, { recursive: true });
    }
  };
}

function putKeyFiles(folder, account, { appKey = APP_KEY, kind = "secretkey" } = {}) {
  writeFileSync(join(folder, `${account}_appkey.txt`), `\uFEFF${appKey}\r\n`);
  writeFileSync(join(folder, `${account}_${kind}.txt`), SECRET_KEY);
}

/** 정해 둔 답을 차례로 돌려준다. 답이 모자라면 비밀번호를 더 물었다는 뜻이다. */
function answers(...list) {
  return async () => {
    assert.ok(list.length > 0, "예상보다 많이 물었다");
    return list.shift();
  };
}

test("처음에는 비밀번호를 두 번 물어 암호화하고 원래 파일을 지운다", withFolder(async (folder) => {
  putKeyFiles(folder, "1234567890");
  const first = await openKeys(answers(PASSWORD, PASSWORD), folder);

  assert.equal(first.added, 1);
  assert.deepEqual(readdirSync(folder), ["keys.enc"]);
  const stored = Buffer.from(readFileSync(join(folder, "keys.enc"), "utf8"), "base64").toString("latin1");
  for (const secret of [APP_KEY, SECRET_KEY, "1234567890"]) assert.ok(!stored.includes(secret));

  const again = await openKeys(answers(PASSWORD), folder);
  assert.deepEqual(again.accounts, [{ appKey: APP_KEY, secretKey: SECRET_KEY, tail: "7890" }]);
  assert.equal(again.added, 0);
}));

test("로그인 정보를 키와 함께 암호화하고, 계좌를 추가해도 남긴다", withFolder(async (folder) => {
  const login = { email: "someone@example.com", password: "fake-login" };
  putKeyFiles(folder, "1234567890");
  const vault = await openKeys(answers(PASSWORD, PASSWORD), folder);
  assert.equal(vault.login, null);
  vault.saveLogin(login);

  putKeyFiles(folder, "9876543210");
  await openKeys(answers(PASSWORD), folder);
  const reopened = await openKeys(answers(PASSWORD), folder);
  assert.deepEqual(reopened.login, login);
  assert.equal(reopened.accounts.length, 2);
}));

test("계좌 목록만 들어 있던 처음 형식의 파일도 연다", withFolder(async (folder) => {
  const accounts = [["1234567890", { appKey: APP_KEY, secretKey: SECRET_KEY }]];
  writeFileSync(join(folder, "keys.enc"), lock(JSON.stringify(accounts), PASSWORD));

  const vault = await openKeys(answers(PASSWORD), folder);
  assert.equal(vault.accounts[0].tail, "7890");
  assert.equal(vault.login, null);
}));

test("나중에 넣은 계좌를 합치고, 다시 발급받은 키로 바꾼다", withFolder(async (folder) => {
  putKeyFiles(folder, "1234567890");
  await openKeys(answers(PASSWORD, PASSWORD), folder);

  putKeyFiles(folder, "1234567890", { appKey: "reissued-app-key-0123456789" });
  putKeyFiles(folder, "9876543210", { kind: "appsecret" }); // 키움 안내문에 나오는 이름
  const { accounts, added } = await openKeys(answers(PASSWORD), folder);

  assert.equal(added, 2);
  assert.deepEqual(accounts.map(({ tail, appKey }) => [tail, appKey]), [
    ["7890", "reissued-app-key-0123456789"],
    ["3210", APP_KEY],
  ]);
  assert.deepEqual(readdirSync(folder), ["keys.enc"]);
}));

test("비밀번호가 틀리면 열지 않고 파일도 바꾸지 않는다", withFolder(async (folder) => {
  putKeyFiles(folder, "1234567890");
  await openKeys(answers(PASSWORD, PASSWORD), folder);
  const before = readFileSync(join(folder, "keys.enc"), "utf8");
  putKeyFiles(folder, "9876543210");

  await assert.rejects(openKeys(answers("다른 비밀번호 1234"), folder), /비밀번호가 다르거나/);
  assert.equal(readFileSync(join(folder, "keys.enc"), "utf8"), before);
  assert.equal(readdirSync(folder).length, 3);
}));

test("짧거나 서로 다른 새 비밀번호는 받지 않고 키 파일을 남긴다", withFolder(async (folder) => {
  putKeyFiles(folder, "1234567890");

  await assert.rejects(openKeys(answers("짧은 암호"), folder), /12자 이상/);
  await assert.rejects(openKeys(answers(PASSWORD, `${PASSWORD}!`), folder), /두 비밀번호가 다릅니다/);
  assert.equal(readdirSync(folder).length, 2);
}));

test("짝이 없거나 잘못된 키 파일은 비밀번호를 묻기 전에 끝 네 자리로 알린다", withFolder(async (folder) => {
  const isMasked = (error) => /\*\*\*\*7890/.test(error.message) && !/123456/.test(error.message);
  const appKeyFile = join(folder, "1234567890_appkey.txt");

  writeFileSync(appKeyFile, APP_KEY);
  await assert.rejects(openKeys(answers(), folder), isMasked);
  writeFileSync(appKeyFile, "앱키가 아닌 글");
  await assert.rejects(openKeys(answers(), folder), isMasked);
}));

test("키가 하나도 없으면 비밀번호를 묻지 않는다", withFolder(async (folder) => {
  assert.deepEqual(await openKeys(answers(), folder), { accounts: [], added: 0, login: null });
}));

test("한 글자라도 바뀐 암호문은 열리지 않는다", () => {
  const bytes = Buffer.from(lock("내용", PASSWORD), "base64");
  assert.equal(unlock(bytes.toString("base64"), PASSWORD), "내용");
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() => unlock(bytes.toString("base64"), PASSWORD), /손상/);
});

function fakeTerminal() {
  const input = Object.assign(new PassThrough(), { isTTY: true });
  const screen = [];
  return { input, output: { write: (text) => screen.push(text) }, screen };
}

test("비밀번호를 화면에 보여주지 않고, 지운 글자는 뺀다", async () => {
  const { input, output, screen } = fakeTerminal();
  const asked = askHidden("비밀번호: ", { input, output });
  input.write("abcx\x7fdef\r");

  assert.equal(await asked, "abcdef");
  assert.equal(screen.join(""), "비밀번호: \n");
});

test("Ctrl+C 는 취소하고, 터미널이 아니면 묻지 않는다", async () => {
  const { input, output } = fakeTerminal();
  const asked = askHidden("비밀번호: ", { input, output });
  input.write("abc\x03");

  await assert.rejects(asked, /취소/);
  await assert.rejects(askHidden("비밀번호: ", { input: new PassThrough(), output }), /터미널/);
});
