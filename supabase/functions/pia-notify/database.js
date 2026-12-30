/**
 * 알림 함수의 저장소 창구. 서버 전용 키를 써서 RLS 를 거치지 않으므로, 이 폴더 밖에서는 쓰지 않는다.
 * 키는 Supabase 가 함수에 넣어 주며, 저장소나 시크릿에 따로 적지 않는다.
 */

import { ApiError } from "../../../public/core/errors.js";
import { retryEarlyToken } from "../../../public/core/tokenRetry.js";

const TIMEOUT_MS = 10_000;

export const select = (table, query) => request("GET", table, query);
export const insert = (table, rows) => request("POST", table, {}, rows);
/** 기본 키가 같은 행이 있으면 새 값으로 바꾼다. */
export const upsert = (table, rows) => request("POST", table, {}, rows, "resolution=merge-duplicates,return=minimal");
export const update = (table, query, patch) => request("PATCH", table, query, patch);
export const remove = (table, query) => request("DELETE", table, query);
export const rpc = (name, args) => request("POST", `rpc/${name}`, {}, args);

function request(method, table, query, body, prefer = "return=minimal") {
  const url = `${Deno.env.get("SUPABASE_URL")}/rest/v1/${table}?${new URLSearchParams(query)}`;
  const headers = { ...credentials(), "Content-Type": "application/json", Prefer: prefer };
  return retryEarlyToken(async () => {
    const response = await fetch(url, {
      method,
      headers,
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const { message } = await response.json().catch(() => ({}));
      throw new ApiError(response.status, message ?? `${table} 요청이 실패했습니다. (${response.status})`);
    }
    return method === "GET" ? response.json() : null;
  });
}

/** 새 방식의 키(sb_secret_)는 apikey 에만 싣고, 예전 방식의 키는 토큰이기도 해서 두 곳에 싣는다. */
function credentials() {
  const key = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
  if (key) return { apikey: key };
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return { apikey: legacy, Authorization: `Bearer ${legacy}` };
}
