import assert from "node:assert/strict";
import { test } from "node:test";

import { ApiError } from "../public/core/errors.js";
import { retryEarlyToken } from "../public/core/tokenRetry.js";

const early = () => new ApiError(401, "JWT issued at future");

/** 정해진 결과를 차례로 내는 요청. 마지막 결과를 되풀이한다. */
function requestOf(...results) {
  const request = async () => {
    const result = results[Math.min(request.count, results.length - 1)];
    request.count += 1;
    if (result instanceof Error) throw result;
    return result;
  };
  request.count = 0;
  return request;
}

const noWait = async () => {};

test("갓 발급된 토큰이 거부되면 받아들여질 때까지 다시 보낸다", async () => {
  const request = requestOf(early(), early(), "성공");
  assert.equal(await retryEarlyToken(request, noWait), "성공");
  assert.equal(request.count, 3);
});

test("다른 오류는 다시 보내지 않는다", async () => {
  for (const failure of [new ApiError(401, "JWT expired"), new ApiError(0, "서버에 연결하지 못했습니다.")]) {
    const request = requestOf(failure);
    await assert.rejects(retryEarlyToken(request, noWait), failure);
    assert.equal(request.count, 1);
  }
});

test("계속 거부되면 한없이 되풀이하지 않고 알린다", async () => {
  const request = requestOf(early());
  await assert.rejects(retryEarlyToken(request, noWait), /잠시 뒤 다시/);
  assert.equal(request.count, 5);
});
