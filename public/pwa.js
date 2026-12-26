/** 서비스 워커 등록. 실패해도 앱 동작에는 영향이 없어야 한다. */

/**
 * @param {{onOpen: (message: {path: string}) => void, onUpdate: () => void}} handlers
 *        onOpen 은 이미 열린 앱에서 알림을 눌렀을 때, onUpdate 는 새 버전을 받았을 때 부른다.
 */
export function registerServiceWorker({ onOpen, onUpdate }) {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", ({ data }) => onOpen(data));
  // 처음 설치할 때도 같은 이벤트가 오지만, 그때의 화면은 이미 최신이다.
  if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener("controllerchange", onUpdate, { once: true });
  // 휴대폰은 앱을 닫지 않고 며칠씩 켜 두므로, 다시 볼 때마다 새 버전이 있는지 확인한다.
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible") return;
    const registration = await navigator.serviceWorker.getRegistration();
    registration?.update().catch(() => {}); // 오프라인이면 다음에 확인한다.
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // http 로 열었거나 브라우저가 막은 경우. 오프라인 지원과 알림만 빠지고 나머지는 그대로 동작한다.
    });
  });
}
