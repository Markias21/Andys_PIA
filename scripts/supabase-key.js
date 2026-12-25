/**
 * 웹앱에 넣어도 되는 Supabase 키인지 확인한다.
 *
 * config.js 는 누구나 볼 수 있는 주소에 배포된다. secret·service_role 키는 RLS 를
 * 무시하므로, 잘못 넣으면 모든 데이터가 공개된다. 공개용으로 확인된 키만 통과시킨다.
 */

const PUBLISHABLE_PREFIX = "sb_publishable_";

/** 공개용 키가 아니면 던진다. 오류 문구에 키 값을 넣지 않는다. 빈 값은 '미설정'이므로 통과한다. */
export function assertPublicKey(key) {
  if (key === "" || key.startsWith(PUBLISHABLE_PREFIX) || jwtRole(key) === "anon") return;
  throw new Error(
    "SUPABASE_ANON_KEY 가 공개용 키가 아닙니다. Publishable key(sb_publishable_…)를 넣어 주세요. " +
      "secret·service_role 키를 넣었다면 지금 바꿔 주세요.",
  );
}

/** 예전 형식의 키(JWT)에 적힌 권한. 읽을 수 없으면 null. */
function jwtRole(key) {
  try {
    return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")).role ?? null;
  } catch {
    return null;
  }
}
