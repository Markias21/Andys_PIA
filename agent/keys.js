/**
 * 증권사 키를 읽는다.
 *
 * 키는 저장소가 아니라 Windows 사용자 폴더 아래에 비밀번호로 암호화해 둔다. 저장소 밖이라
 * 커밋될 수 없고, 사용자 폴더는 이 PC 의 다른 일반 계정이 열 수 없다.
 * 키움에서 내려받은 파일(계좌번호_appkey.txt, 계좌번호_secretkey.txt)을 이 폴더로 옮기면,
 * 다음에 키를 열 때 암호화한 파일에 합치고 원래 파일은 지운다.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { lock, unlock } from "./vault.js";

export const KEY_FOLDER = join(homedir(), ".andys-pia", "keys");

const VAULT_FILE = "keys.enc";
const MIN_PASSWORD_LENGTH = 12;
// 키움 안내문에는 appsecret 이라고 나오지만 실제 파일 이름은 secretkey 다 (2026-12-26 확인).
const KEY_FILE = /^(.+)_(?:(appkey)|secretkey|appsecret)\.txt$/i;
const KEY_TEXT = /^[\x21-\x7e]{20,}$/; // 공백 없는 한 덩어리

/**
 * 폴더가 없으면 만든다. 오류 문구에 키 값이나 계좌번호 전체를 넣지 않는다.
 * @param {(question: string) => Promise<string>} ask 비밀번호를 묻는 함수
 * @returns {Promise<{accounts: {appKey: string, secretKey: string, tail: string}[], added: number,
 *   login: {email: string, password: string} | null, saveLogin?: (login: object) => void}>}
 *   added 는 이번에 새로 암호화한 계좌 수, login 은 함께 보관하는 PIA 로그인 정보
 */
export async function openKeys(ask, folder = KEY_FOLDER) {
  mkdirSync(folder, { recursive: true });
  const vault = join(folder, VAULT_FILE);
  const files = readdirSync(folder).filter((file) => KEY_FILE.test(file));
  const added = readKeyFiles(folder, files);

  const isFirst = !existsSync(vault);
  if (isFirst && added.size === 0) return { accounts: [], added: 0, login: null };

  const password = isFirst ? await askNewPassword(ask) : await ask("비밀번호: ");
  const saved = isFirst ? { accounts: [], login: null } : readVault(vault, password);
  const accounts = new Map([...saved.accounts, ...added]);
  const save = (login) => writeVault(vault, { accounts: [...accounts], login }, password);
  if (added.size > 0) {
    save(saved.login);
    removeKeyFiles(folder, files);
  }

  return {
    accounts: [...accounts].map(([account, keys]) => ({ ...keys, tail: tailOf(account) })),
    added: added.size,
    login: saved.login,
    saveLogin: save,
  };
}

/** 화면과 로그, Supabase 에는 계좌번호의 끝 네 자리만 남긴다. */
export function tailOf(account) {
  return account.slice(-4);
}

export function maskAccount(account) {
  return `****${tailOf(account)}`;
}

async function askNewPassword(ask) {
  const password = await ask(
    `키 파일을 암호화하고 원래 파일은 지웁니다. 비밀번호를 잊으면 키를 다시 발급받아야 합니다.\n새 비밀번호 (${MIN_PASSWORD_LENGTH}자 이상): `,
  );
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다. 키 파일은 그대로 두었습니다.`);
  }
  if ((await ask("한 번 더 입력: ")) !== password) {
    throw new Error("두 비밀번호가 다릅니다. 키 파일은 그대로 두었습니다.");
  }
  return password;
}

/** @returns {{accounts: [string, object][], login: {email: string, password: string} | null}} */
function readVault(path, password) {
  const content = JSON.parse(unlock(readFileSync(path, "utf8"), password));
  // 2026-12-26 에 처음 만든 파일에는 계좌 목록만 들어 있다.
  return Array.isArray(content) ? { accounts: content, login: null } : content;
}

/** 비밀 키는 다시 내려받을 수 없으므로, 새 파일이 열리는지 확인한 뒤에 기존 파일을 바꾼다. */
function writeVault(path, content, password) {
  const draft = `${path}.new`;
  writeFileSync(draft, lock(JSON.stringify(content), password));
  readVault(draft, password);
  renameSync(draft, path);
}

function removeKeyFiles(folder, files) {
  try {
    for (const file of files) unlinkSync(join(folder, file));
  } catch {
    // 원래 오류 문구에는 계좌번호가 든 파일 이름이 있어 그대로 보여주지 않는다.
    throw new Error("암호화했지만 원래 키 파일을 지우지 못했습니다. 파일을 연 프로그램을 닫고 다시 실행해 주세요.");
  }
}

/** @returns {Map<string, {appKey: string, secretKey: string}>} 계좌번호별 키 */
function readKeyFiles(folder, files) {
  const accounts = new Map();
  for (const file of files) {
    const [, account, isAppKey] = KEY_FILE.exec(file);
    const field = isAppKey ? "appKey" : "secretKey";
    accounts.set(account, { ...accounts.get(account), [field]: readKey(join(folder, file), account) });
  }
  for (const [account, { appKey, secretKey }] of accounts) {
    if (!appKey || !secretKey) {
      throw new Error(`${maskAccount(account)} 계좌의 appkey 와 secretkey 파일이 모두 있어야 합니다.`);
    }
  }
  return accounts;
}

function readKey(path, account) {
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "").trim();
  if (!KEY_TEXT.test(text)) {
    throw new Error(`${maskAccount(account)} 계좌의 키 파일 내용이 올바르지 않습니다. 내려받은 파일을 그대로 넣어 주세요.`);
  }
  return text;
}
