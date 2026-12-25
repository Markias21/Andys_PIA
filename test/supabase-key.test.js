import assert from "node:assert/strict";
import { test } from "node:test";

import { assertPublicKey } from "../scripts/supabase-key.js";

const jwt = (payload) =>
  ["header", Buffer.from(JSON.stringify(payload)).toString("base64url"), "signature"].join(".");

test("공개용 키와 빈 값은 통과한다", () => {
  for (const key of ["", "sb_publishable_test", jwt({ role: "anon" })]) {
    assert.doesNotThrow(() => assertPublicKey(key));
  }
});

test("관리자용 키와 알 수 없는 값은 막고, 오류 문구에 값을 드러내지 않는다", () => {
  for (const key of ["sb_secret_test", "sbp_test", jwt({ role: "service_role" }), jwt({}), "a.b.c", "plain-text"]) {
    assert.throws(
      () => assertPublicKey(key),
      (error) => error.message.includes("공개용 키가 아닙니다") && !error.message.includes(key),
    );
  }
});
