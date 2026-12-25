/**
 * 대시보드에서 어느 화면의 주소를 복사해도 동작해야 한다.
 * 여기가 틀리면 로그인 요청이 엉뚱한 경로로 가서 "Invalid path specified in request URL" 이 뜬다.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizeProjectUrl } from "../scripts/supabase-url.js";

const PROJECT = "https://abcdefghijklmnopqrst.supabase.co";

test("Data API 화면의 주소에서 /rest/v1 을 떼어낸다", () => {
  assert.equal(normalizeProjectUrl(`${PROJECT}/rest/v1`).url, PROJECT);
  assert.equal(normalizeProjectUrl(`${PROJECT}/rest/v1/`).url, PROJECT);
});

test("다른 API 경로가 붙어 있어도 떼어낸다", () => {
  for (const path of ["/auth/v1", "/storage/v1", "/graphql/v1", "/functions/v1"]) {
    assert.equal(normalizeProjectUrl(`${PROJECT}${path}`).url, PROJECT, path);
  }
});

test("이미 올바른 주소는 그대로 둔다", () => {
  assert.equal(normalizeProjectUrl(PROJECT).url, PROJECT);
  assert.equal(normalizeProjectUrl(`${PROJECT}/`).url, PROJECT);
  assert.equal(normalizeProjectUrl(`  ${PROJECT}  `).url, PROJECT);
});

test("프로젝트 이름에 rest 가 들어가도 잘라내지 않는다", () => {
  const tricky = "https://restaurant.supabase.co";
  assert.equal(normalizeProjectUrl(tricky).url, tricky);
});

test("값이 없으면 빈 문자열이고 경고하지 않는다", () => {
  assert.deepEqual(normalizeProjectUrl(undefined), { url: "", warning: null });
  assert.deepEqual(normalizeProjectUrl("   "), { url: "", warning: null });
});

test("확실히 틀린 주소는 경고한다", () => {
  assert.match(
    normalizeProjectUrl("https://supabase.com/dashboard/project/abcdefgh").warning,
    /Data API/,
  );
  assert.match(normalizeProjectUrl("abcdefghijklmnopqrst.supabase.co").warning, /https/);
});

test("올바른 주소에는 경고하지 않는다", () => {
  assert.equal(normalizeProjectUrl(PROJECT).warning, null);
  // 커스텀 도메인도 막지 않는다.
  assert.equal(normalizeProjectUrl("https://db.example.com").warning, null);
});
