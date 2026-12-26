/**
 * 방금 받은 로그인 토큰을 데이터 API 가 "미래에 발급되었다" 며 거부할 때 잠시 뒤 다시 보낸다.
 *
 * Supabase 서버 쪽의 알려진 결함이다 (PGRST303). 토큰 검사에서 거부된 요청은 실행되지 않았으므로
 * 저장 요청을 다시 보내도 두 번 저장되지 않는다.
 * https://supabase.com/kb/troubleshooting/postgrest-error-pgrst303-jwt-issued-at-future-dc3630
 */

import { ApiError } from "./errors.js";

const REJECTION = "jwt issued at future";
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000];

/** @param {() => Promise<any>} request 실패하면 ApiError 를 던지는 요청 */
export async function retryEarlyToken(request, wait = sleep) {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await request();
    } catch (failure) {
      if (!isEarlyToken(failure)) throw failure;
      await wait(delay);
    }
  }
  try {
    return await request();
  } catch (failure) {
    if (!isEarlyToken(failure)) throw failure;
    throw new ApiError(failure.status, "Supabase 가 방금 한 로그인을 아직 받아들이지 않습니다. 잠시 뒤 다시 시도해 주세요.");
  }
}

function isEarlyToken(failure) {
  return failure instanceof ApiError && failure.status === 401 && failure.message.toLowerCase() === REJECTION;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
