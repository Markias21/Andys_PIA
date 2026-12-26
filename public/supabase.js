/**
 * Supabase 를 브라우저에서 직접 부르는 얇은 계층.
 *
 * 공식 supabase-js 대신 fetch 로 REST(PostgREST)와 Auth(GoTrue)를 그대로 부른다.
 * 빌드 도구 없이 쓰려면 라이브러리 번들을 저장소에 넣어두어야 하는데,
 * 이 앱이 쓰는 기능이 로그인과 CRUD 뿐이라 직접 부르는 편이 짧고 읽기 쉽다.
 *
 * 데이터 접근 권한은 전적으로 DB 의 RLS 정책이 지킨다 (supabase/schema.sql 참고).
 * 여기 담긴 anon key 는 공개되어도 되는 값이며, 다른 사람의 데이터를 읽을 수 없다.
 */

import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./config.js";
import { ApiError } from "./core/errors.js";
import { retryEarlyToken } from "./core/tokenRetry.js";

const SESSION_KEY = "pia.session";
const REFRESH_MARGIN_SECONDS = 60; // 만료 직전이면 미리 갱신한다.

/** 원문 오류 메시지를 사용자에게 보여줄 한국어로 바꾼다. */
const MESSAGES = new Map([
  ["invalid login credentials", "이메일 또는 비밀번호가 올바르지 않습니다."],
]);

const UNIQUE_VIOLATION = "23505"; // Postgres 오류 코드
// 없는 테이블, 열, 함수를 불렀다. 앱은 새 버전인데 schema.sql 을 다시 실행하지 않은 경우다.
const OUTDATED_SCHEMA = new Set(["42P01", "42703", "42883", "PGRST202", "PGRST204", "PGRST205"]);

export function isConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

/* ── 세션 보관 ───────────────────────────────────────────────── */

// 브라우저 저장소를 쓸 수 없을 때(시크릿 모드, PC 실행기)의 세션. 실행 중에만 유지된다.
let memorySession = null;

function readSession() {
  try {
    return JSON.parse(window.localStorage.getItem(SESSION_KEY) ?? "null");
  } catch {
    return memorySession;
  }
}

function writeSession(session) {
  try {
    if (session === null) window.localStorage.removeItem(SESSION_KEY);
    else window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    memorySession = session;
  }
}

/** GoTrue 응답을 저장 가능한 형태로 줄인다. */
function toSession(payload) {
  return {
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
    expires_at: payload.expires_at ?? Math.floor(Date.now() / 1000) + (payload.expires_in ?? 3600),
    user: { id: payload.user.id, email: payload.user.email },
  };
}

/* ── 인증 ───────────────────────────────────────────────────── */

export async function signIn(email, password) {
  const payload = await authRequest("/auth/v1/token?grant_type=password", { email, password });
  const session = toSession(payload);
  writeSession(session);
  return session.user;
}

export async function signOut() {
  const session = readSession();
  writeSession(null);
  if (session === null) return;
  // 서버 쪽 토큰 폐기는 실패해도 로컬 로그아웃은 이미 끝났다.
  // 계정을 PFmanager 와 함께 쓰므로 이 로그인만 끝낸다. scope 를 빼면 모든 기기와 앱에서 로그아웃된다.
  await authRequest("/auth/v1/logout?scope=local", {}, session.access_token).catch(() => undefined);
}

/** 저장된 세션의 사용자. 로그인한 적이 없거나 세션이 거부되면 null. */
export async function currentUser() {
  const session = await freshSession();
  return session?.user ?? null;
}

let refreshing = null;

/** 만료가 임박했으면 갱신한 세션을 돌려준다. */
async function freshSession() {
  const session = readSession();
  if (session === null) return null;
  if (session.expires_at - REFRESH_MARGIN_SECONDS > Date.now() / 1000) return session;

  // 여러 요청이 동시에 나가도 갱신은 한 번만 한다. refresh token 은 한 번 쓰면 바뀌기 때문이다.
  refreshing ??= refresh(session).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function refresh(session) {
  try {
    const payload = await authRequest("/auth/v1/token?grant_type=refresh_token", {
      refresh_token: session.refresh_token,
    });
    const refreshed = toSession(payload);
    writeSession(refreshed);
    return refreshed;
  } catch (failure) {
    // 연결 문제라면 세션을 버리지 않고 그대로 알린다. 거부당한 경우에만 로그아웃한다.
    if (!(failure instanceof ApiError) || failure.status === 0) throw failure;
    writeSession(null);
    return null;
  }
}

async function authRequest(path, body, token) {
  return send(path, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

/* ── 데이터 (PostgREST) ──────────────────────────────────────── */

/**
 * @param {string} table 테이블 이름
 * @param {Record<string, string>} query PostgREST 질의 (예: {select: "id,name", order: "id"})
 */
export function select(table, query) {
  return rest("GET", table, query);
}

/** 넣은 행을 그대로 돌려받는다. */
export function insert(table, rows) {
  return rest("POST", table, {}, rows, "return=representation");
}

/** 같은 열쇠의 행이 있으면 덮어쓴다. @param {string} key 겹침을 판단할 열 이름들 (예: "account_id,date") */
export function upsert(table, key, rows) {
  return rest("POST", table, { on_conflict: key }, rows, "resolution=merge-duplicates,return=minimal");
}

export function update(table, query, patch) {
  return rest("PATCH", table, query, patch, "return=representation");
}

/** 지운 행을 돌려받는다. 비어 있으면 없거나 내 것이 아니라는 뜻이다. */
export function remove(table, query) {
  return rest("DELETE", table, query, undefined, "return=representation");
}

/** Postgres 함수를 부른다. 반환값은 PostgREST 가 그 함수의 결과 그대로 준다. */
export function rpc(name, args = {}) {
  return rest("POST", `rpc/${name}`, {}, args);
}

/**
 * Edge Function 을 부른다 (시세, 알림). PostgREST 와 달리 테이블이 아니라
 * 함수 이름으로 부르지만, 로그인 토큰을 싣는 방식은 같다.
 *
 * 함수가 배포되지 않았으면 그 사실을 알려 준다. 404 뿐 아니라 연결 실패(status 0)도 같이 본다.
 * 브라우저는 본 요청 전에 사전 요청(preflight)을 보내는데, 함수가 없으면 그것이 404 로 막혀
 * 화면에는 연결 실패로만 도착하기 때문이다.
 */
export async function callFunction(name, { method = "GET", query = {} } = {}) {
  const session = await freshSession();
  if (session === null) throw new ApiError(401, "로그인이 필요합니다.");

  const search = new URLSearchParams(query).toString();
  try {
    return await send(`/functions/v1/${name}${search ? `?${search}` : ""}`, {
      method,
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` },
    });
  } catch (failure) {
    if (failure.status !== 404 && !(failure.status === 0 && navigator.onLine)) throw failure;
    throw new ApiError(
      failure.status,
      `서버 기능(${name})에 닿지 못했습니다. 아직 배포되지 않았을 수 있습니다. README 의 '시세와 알림 함수 배포하기' 를 참고해 주세요.`,
    );
  }
}

async function rest(method, table, query, body, prefer) {
  const session = await freshSession();
  if (session === null) throw new ApiError(401, "로그인이 필요합니다.");

  const search = new URLSearchParams(query).toString();
  const options = {
    method,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${session.access_token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  return retryEarlyToken(() => send(`/rest/v1/${table}${search ? `?${search}` : ""}`, options));
}

/* ── 공통 요청 처리 ─────────────────────────────────────────── */

async function send(path, options) {
  if (!isConfigured()) {
    throw new ApiError(0, "Supabase 접속 정보가 설정되지 않았습니다. README 를 참고해 주세요.");
  }

  let response;
  try {
    response = await fetch(`${SUPABASE_URL}${path}`, options);
  } catch {
    throw new ApiError(0, offlineMessage());
  }

  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, describe(payload, response.status));
  return payload;
}

function offlineMessage() {
  return navigator.onLine === false
    ? "오프라인 상태입니다. 연결을 확인해 주세요."
    : "서버에 연결하지 못했습니다.";
}

/** GoTrue 와 PostgREST 는 오류 모양이 서로 다르다. 한곳에서 흡수한다. */
function describe(payload, status) {
  if (payload?.code === UNIQUE_VIOLATION) {
    return "이 계좌에 같은 종목이나 같은 통화의 현금이 이미 있습니다. 기존 항목을 수정해 주세요.";
  }
  if (OUTDATED_SCHEMA.has(payload?.code)) {
    return "앱과 데이터베이스의 버전이 다릅니다. 앱을 완전히 닫았다가 다시 열어 주세요. 계속되면 supabase/schema.sql 을 실행해야 합니다.";
  }
  const raw =
    payload?.error_description ?? payload?.msg ?? payload?.message ?? payload?.error ?? null;
  if (typeof raw === "string" && raw !== "") {
    return MESSAGES.get(raw.toLowerCase()) ?? raw;
  }
  if (status === 401) return "로그인이 필요합니다.";
  return `요청을 처리하지 못했습니다. (${status})`;
}
