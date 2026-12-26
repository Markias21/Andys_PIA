/**
 * 증권사 키를 읽는다.
 *
 * 키는 저장소가 아니라 Windows 사용자 폴더 아래에 둔다. 저장소 밖이라 커밋될 수 없고,
 * 사용자 폴더는 이 PC 의 다른 일반 계정이 열 수 없다.
 * 키움에서 내려받은 파일(계좌번호_appkey.txt, 계좌번호_secretkey.txt)을 그대로 옮겨 두면 된다.
 */

import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const KEY_FOLDER = join(homedir(), ".andys-pia", "keys");

// 키움 안내문에는 appsecret 이라고 나오지만 실제 파일 이름은 secretkey 다 (2026-12-26 확인).
const KEY_FILE = /^(.+)_(?:(appkey)|secretkey|appsecret)\.txt$/i;
const KEY_TEXT = /^[\x21-\x7e]{20,}$/; // 공백 없는 한 덩어리

/**
 * 폴더가 없으면 만든다. 오류 문구에 키 값이나 계좌번호 전체를 넣지 않는다.
 * @returns {{appKey: string, secretKey: string, label: string}[]} 계좌마다 하나
 */
export function loadKeys(folder = KEY_FOLDER) {
  mkdirSync(folder, { recursive: true });

  const pairs = new Map();
  for (const file of readdirSync(folder)) {
    const match = KEY_FILE.exec(file);
    if (match === null) continue;
    const [, account, isAppKey] = match;
    const field = isAppKey ? "appKey" : "secretKey";
    pairs.set(account, { ...pairs.get(account), [field]: readKey(join(folder, file), account) });
  }

  return [...pairs].map(([account, { appKey, secretKey }]) => {
    if (!appKey || !secretKey) {
      throw new Error(`${maskAccount(account)} 계좌의 appkey 와 secretkey 파일이 모두 있어야 합니다.`);
    }
    return { appKey, secretKey, label: maskAccount(account) };
  });
}

/** 화면과 로그에는 끝 네 자리만 남긴다. */
export function maskAccount(account) {
  return `****${account.slice(-4)}`;
}

function readKey(path, account) {
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "").trim();
  if (!KEY_TEXT.test(text)) {
    throw new Error(`${maskAccount(account)} 계좌의 키 파일 내용이 올바르지 않습니다. 내려받은 파일을 그대로 넣어 주세요.`);
  }
  return text;
}
