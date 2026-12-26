/** 서비스 워커 등록. 실패해도 앱 동작에는 영향이 없어야 한다. */

/** @param {(message: {path: string}) => void} onOpen 이미 열린 앱에서 알림을 눌렀을 때 부른다. */
export function registerServiceWorker(onOpen) {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", ({ data }) => onOpen(data));
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // http 로 열었거나 브라우저가 막은 경우. 오프라인 지원과 알림만 빠지고 나머지는 그대로 동작한다.
    });
  });
}
