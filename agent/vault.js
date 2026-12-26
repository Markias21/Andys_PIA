/**
 * 비밀번호로 글을 잠그고 연다. 비밀번호가 다르거나 파일이 바뀌었으면 열리지 않는다.
 *
 * scrypt 로 비밀번호를 암호화 키로 바꾸고 AES-256-GCM 으로 암호화한다.
 */

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const CIPHER = "aes-256-gcm";
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
// 비밀번호를 하나 대입할 때마다 메모리 128MB 가 들게 한다. 값을 바꾸면 이미 잠근 파일을 열 수 없다.
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

export function lock(text, password) {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER, deriveKey(password, salt), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([salt, iv, cipher.getAuthTag(), data]).toString("base64");
}

export function unlock(locked, password) {
  const bytes = Buffer.from(locked, "base64");
  let offset = 0;
  const take = (length) => bytes.subarray(offset, (offset += length));
  const salt = take(SALT_BYTES);
  const iv = take(IV_BYTES);
  const tag = take(TAG_BYTES);
  const data = bytes.subarray(offset);
  try {
    const decipher = createDecipheriv(CIPHER, deriveKey(password, salt), iv, { authTagLength: TAG_BYTES });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("비밀번호가 다르거나 암호화된 파일이 손상되었습니다.");
  }
}

function deriveKey(password, salt) {
  // 같은 한글도 입력기에 따라 다르게 저장될 수 있어 한 가지 형태로 맞춘다.
  return scryptSync(password.normalize("NFC"), salt, KEY_BYTES, SCRYPT);
}
