/**
 * 붙여넣은 Supabase 주소를 프로젝트 기본 주소로 정리한다.
 *
 * 대시보드는 화면마다 다른 주소를 보여준다. Integrations > Data API 는
 * `.../rest/v1` 까지 붙은 주소를 보여주는데, 그대로 쓰면 로그인 요청이
 * `.../rest/v1/auth/v1/signup` 으로 가서 "Invalid path specified in request URL" 이 뜬다.
 * 어느 화면에서 복사해도 동작하도록 뒤에 붙은 API 경로를 떼어낸다.
 */

const API_PATHS = ["/rest/v1", "/auth/v1", "/storage/v1", "/realtime/v1", "/functions/v1", "/graphql/v1"];

/** @returns {{url: string, warning: string | null}} */
export function normalizeProjectUrl(raw) {
  let url = (raw ?? "").trim().replace(/\/+$/, "");
  if (url === "") return { url: "", warning: null };

  for (const path of API_PATHS) {
    if (url.toLowerCase().endsWith(path)) {
      url = url.slice(0, -path.length).replace(/\/+$/, "");
      break;
    }
  }

  return { url, warning: looksWrong(url) };
}

/** 확실히 틀린 경우에만 알린다. 커스텀 도메인이나 셀프호스팅도 있으므로 막지는 않는다. */
function looksWrong(url) {
  if (!/^https?:\/\//.test(url)) {
    return "주소가 https:// 로 시작하지 않습니다.";
  }
  if (url.includes("supabase.com/dashboard")) {
    return "대시보드 주소입니다. Integrations > Data API 의 Project URL 을 넣어 주세요.";
  }
  return null;
}
