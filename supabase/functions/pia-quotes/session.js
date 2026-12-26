/**
 * 누가 보낸 요청인지 확인한다.
 *
 * Supabase 의 관문은 앱에 공개된 키만 있어도 요청을 통과시킨다. 그대로 두면 아무나 불러
 * PFmanager 와 함께 쓰는 무료 사용량을 쓸 수 있으므로, 토큰의 주인이 있는지 인증 서버에 묻는다.
 *
 * Edge Function(Deno)과 테스트(Node)가 함께 쓰므로 Deno API 를 여기에 두지 않는다.
 */

const TIMEOUT_MS = 5_000;

/** @returns {Promise<{id: string} | null>} 로그인하지 않았으면 null. 인증 서버에 문제가 있으면 던진다. 로그인이 풀린 것과 구분하기 위해서다. */
export async function signedInUser(headers, supabaseUrl, request = fetch) {
  const authorization = headers.get("Authorization");
  if (authorization === null) return null;

  const response = await request(`${supabaseUrl}/auth/v1/user`, {
    headers: { Authorization: authorization, apikey: headers.get("apikey") ?? "" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status >= 500) throw new Error("로그인 상태를 확인하지 못했습니다.");
  return response.ok ? response.json() : null;
}
