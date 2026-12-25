import assert from "node:assert/strict";
import { test } from "node:test";

import { isSignedIn } from "../supabase/functions/pia-quotes/session.js";

const URL_BASE = "https://example.test";
const signedHeaders = new Headers({ Authorization: "Bearer user-token", apikey: "public-key" });
const answer = (status) => async () => new Response("{}", { status });

test("토큰이 없으면 인증 서버에 묻지 않고 거절한다", async () => {
  const unexpected = () => assert.fail("인증 서버를 부르면 안 된다");
  assert.equal(await isSignedIn(new Headers({ apikey: "public-key" }), URL_BASE, unexpected), false);
});

test("인증 서버가 인정한 토큰만 통과한다", async () => {
  assert.equal(await isSignedIn(signedHeaders, URL_BASE, answer(200)), true);
  assert.equal(await isSignedIn(signedHeaders, URL_BASE, answer(401)), false);
  assert.equal(await isSignedIn(signedHeaders, URL_BASE, answer(403)), false);
});

test("받은 토큰과 키를 그대로 전달한다", async () => {
  await isSignedIn(signedHeaders, URL_BASE, async (url, { headers }) => {
    assert.equal(url, `${URL_BASE}/auth/v1/user`);
    assert.deepEqual(headers, { Authorization: "Bearer user-token", apikey: "public-key" });
    return new Response("{}");
  });
});

test("인증 서버 장애는 로그아웃으로 취급하지 않는다", async () => {
  await assert.rejects(isSignedIn(signedHeaders, URL_BASE, answer(503)), /확인하지 못했습니다/);
});
