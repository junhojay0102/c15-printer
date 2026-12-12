/* C15 라벨 프린터 서비스 워커
 * 전략: 네트워크 우선 + 캐시 폴백
 *  - 온라인일 때는 항상 서버에서 새 파일을 받아오므로 labels.json / assets 를 새로
 *    푸시하면 앱을 다시 열기만 해도 바로 반영된다.
 *  - 오프라인·약전파일 때만 캐시에 있는 마지막 버전을 보여 준다.
 */
const CACHE = "c15-printer-v4";

const PRECACHE = [
  "./",
  "./index.html",
  "./protocol.js",
  "./manifest.json",
  "./labels.json",
  "./icon-192.png",
  "./icon-512.png",
  "./assets/label_1.png",
  "./assets/label_2.png",
  "./assets/label_3.png",
  "./assets/label_4.png",
  "./assets/label_5.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // 한 파일이 없어도 설치가 통째로 실패하지 않도록 개별 처리
      await Promise.all(
        PRECACHE.map((url) =>
          cache.add(new Request(url, { cache: "reload" })).catch(() => {})
        )
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);

      // HTML/JSON 은 최신본 우선(조건부 요청)이라 라벨 목록 갱신이 바로 보인다.
      const isData = url.pathname.endsWith("/") ||
        url.pathname.endsWith(".html") ||
        url.pathname.endsWith(".json");

      try {
        const res = await fetch(req, isData ? { cache: "no-cache" } : undefined);
        if (res && res.ok) {
          cache.put(req, res.clone()).catch(() => {});
          return res;
        }
        // 404/500 등은 캐시본이 있으면 캐시로 (예: 오프라인 중 새 라벨 파일 누락)
        const hit = await cache.match(req, { ignoreSearch: false });
        if (hit) return hit;
        return res;
      } catch (err) {
        const hit = await cache.match(req, { ignoreSearch: false });
        if (hit) return hit;
        // 내비게이션 요청이면 앱 셸이라도 보여 준다
        if (req.mode === "navigate") {
          const shell = await cache.match("./index.html") || await cache.match("./");
          if (shell) return shell;
        }
        return new Response("오프라인 상태이고 저장된 사본이 없어.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
    })()
  );
});

// 새 버전이 준비되면 대기 중인 탭에 알려 준다(앱은 즉시 활성화를 요청한다).
self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
});
