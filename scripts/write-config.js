/**
 * public/config.js 를 만든다.
 *
 * Supabase 접속 정보를 소스에 적어두지 않기 위해, 환경변수(.env 또는 CI 시크릿)에서
 * 읽어 배포 직전에 파일로 떨군다. 값이 없으면 빈 문자열을 넣는데,
 * 그러면 앱이 "설정되지 않았습니다" 안내를 띄운다.
 *
 * 사용: node scripts/write-config.js
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { assertPublicKey } from "./supabase-key.js";
import { normalizeProjectUrl } from "./supabase-url.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = join(ROOT, "public", "config.js");

const env = { ...readDotEnv(join(ROOT, ".env")), ...process.env };
const { url, warning } = normalizeProjectUrl(env.SUPABASE_URL);
if (warning) console.warn(`경고: SUPABASE_URL — ${warning}`);
const anonKey = (env.SUPABASE_ANON_KEY ?? "").trim();
assertPublicKey(anonKey);

writeFileSync(
  OUTPUT,
  `/** scripts/write-config.js 가 만든 파일. 직접 고치지 말고 .env 를 고친다. */

export const SUPABASE_URL = ${JSON.stringify(url)};
export const SUPABASE_ANON_KEY = ${JSON.stringify(anonKey)};
`,
  "utf8",
);

console.log(url ? `config.js 작성 완료: ${url}` : "config.js 작성 완료 (접속 정보 없음)");

/** KEY=value 형식만 읽는 최소 파서. 파일이 없으면 빈 객체. */
function readDotEnv(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return {};
  }
  const values = {};
  for (const line of text.split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match) values[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return values;
}
