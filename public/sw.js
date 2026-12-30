/**
 * 서비스 워커: 앱 껍데기를 캐시해 오프라인에서도 화면이 뜨게 한다.
 *
 * 경로는 전부 상대 경로다. GitHub Pages 프로젝트 페이지는 앱이
 * 도메인 루트가 아니라 /저장소이름/ 아래에 놓이기 때문이다.
 *
 * 자산 데이터는 캐시하지 않는다. Supabase 는 다른 오리진이라 아래 fetch 처리에서
 * 그대로 통과하며, 로그인한 사용자의 자산이 기기 캐시에 남지 않는다.
 *
 * VERSION 은 배포 때 GitHub Actions 가 커밋 SHA 로 바꿔 넣는다
 * (scripts/stamp-sw-version.js). 그래야 새로 배포한 정적 파일을 받아온다.
 */

const VERSION = "dev";
const CACHE_PREFIX = "pia-";
const CACHE = `${CACHE_PREFIX}${VERSION}`;

// 첫 방문 직후 오프라인이 되어도 화면이 뜨도록 앱 껍데기를 통째로 미리 받아둔다.
// 서비스 워커는 첫 로드가 끝난 뒤에야 페이지를 제어하므로, 여기에 없는 파일은
// 두 번째 방문 전까지 캐시에 담기지 않는다.
// 정적 파일을 추가하면 이 목록에도 넣는다 (test/precache.test.js 가 확인한다).
const PRECACHE = [
  "./",
  "./styles.css",
  "./manifest.webmanifest",
  "./api.js",
  "./app.js",
  "./chart.js",
  "./config.js",
  "./core/accounts.js",
  "./core/backtest.js",
  "./core/currency.js",
  "./core/dates.js",
  "./core/decimal.js",
  "./core/errors.js",
  "./core/investments.js",
  "./core/orderPlan.js",
  "./core/placement.js",
  "./core/premium.js",
  "./core/ranking.js",
  "./core/rebalance.js",
  "./core/rebuys.js",
  "./core/snapshot.js",
  "./core/tactics.js",
  "./core/tax.js",
  "./core/taxRules.js",
  "./core/tokenRetry.js",
  "./core/transactions.js",
  "./core/validate.js",
  "./data/tactics.json",
  "./glossary.js",
  "./notifications.js",
  "./plots.js",
  "./pwa.js",
  "./quotes.js",
  "./supabase.js",
  "./tactics.js",
  "./tacticsWorker.js",
  "./ui.js",
  "./views/accounts.js",
  "./views/auth.js",
  "./views/holdingForm.js",
  "./views/home.js",
  "./views/investmentForm.js",
  "./views/investments.js",
  "./views/mergedHoldings.js",
  "./views/notifications.js",
  "./views/tactics/calculator.js",
  "./views/tactics/charts.js",
  "./views/tactics/index.js",
  "./views/tactics/mixes.js",
  "./views/tactics/momentum.js",
  "./views/tactics/momentumSearch.js",
  "./views/tactics/notes.js",
  "./views/tactics/rules.js",
  "./views/tactics/search.js",
  "./views/tactics/shared.js",
  "./views/tactics/spare.js",
  "./views/tactics/summary.js",
  "./views/tax.js",
  "./views/transactions.js",
  "./views/trend.js",
  "./icons/icon-192.png",
];

const OFFLINE_MESSAGE = "오프라인 상태입니다. 연결을 확인해 주세요.";

/** 같은 주소(github.io) 아래의 다른 앱이 만든 캐시는 건드리지 않는다. */
function isOldCache(key) {
  return key.startsWith(CACHE_PREFIX) && key !== CACHE;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // 브라우저가 잠시 보관한 예전 파일이 새 버전에 섞이지 않게 서버에서 받는다.
      .then((cache) => cache.addAll(PRECACHE.map((path) => new Request(path, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter(isOldCache).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  // 다른 오리진(Supabase API, 폰트 등)은 손대지 않는다.
  if (new URL(request.url).origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(pageWithOfflineFallback(request, event));
    return;
  }
  event.respondWith(cachedFirst(request, event));
});

/** 화면은 항상 최신을 먼저 받아보고, 실패하면 캐시해 둔 껍데기를 보여준다. */
async function pageWithOfflineFallback(request, event) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put("./", copy)));
    }
    return response;
  } catch {
    const cached = await caches.match("./");
    return cached ?? offlineResponse();
  }
}

/** 정적 파일은 캐시를 먼저 쓰고, 뒤에서 조용히 새 버전을 받아 둔다. */
async function cachedFirst(request, event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);

  const update = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => undefined);

  if (cached) {
    event.waitUntil(update);
    return cached;
  }
  return (await update) ?? offlineResponse();
}

function offlineResponse() {
  return new Response(OFFLINE_MESSAGE, {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

/* ── 알림 ───────────────────────────────────────────────────── */

self.addEventListener("push", (event) => {
  const { title, body, path } = event.data.json();
  event.waitUntil(
    self.registration.showNotification(title, { body, icon: "./icons/icon-192.png", data: { path } }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openApp(event.notification.data.path));
});

/** 이미 열린 앱이 있으면 그 창에서 최신 현황으로 연다. 같은 주소의 다른 앱은 건드리지 않는다. */
async function openApp(path) {
  const { scope } = self.registration;
  const windows = await self.clients.matchAll({ type: "window" });
  const opened = windows.find((client) => client.url.startsWith(scope));
  if (!opened) return self.clients.openWindow(`${scope}#/${path}`);
  opened.postMessage({ path });
  return opened.focus();
}
