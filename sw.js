/* C15 라벨 프린터 서비스 워커
 * 전략: 항상 네트워크 우선 + 캐시 폴백
 *  - index.html · protocol.js · labels.json 은 `cache: "no-store"` 로 받아
 *    브라우저 HTTP 캐시(GitHub Pages 의 max-age)에 낡은 사본이 남아도 새 파일을 쓴다.
 *    (설치된 PWA가 예전 protocol.js 를 계속 물어 인쇄 방향 수정이 안 먹던 문제)
 *  - 오프라인·약전파일 때만 캐시에 있는 마지막 버전을 보여 준다.
 */
const CACHE = "c15-printer-v25";

// 버전이 바뀔 때 함께 바뀌는 주소(캐시 무효화용). index.html 의 <script> 태그와 맞춘다.
const CODE_VERSION = "1.2.4";

const PRECACHE = [
  "./",
  "./index.html",
  "./protocol.js?v=" + CODE_VERSION,
  "./qr.js?v=" + CODE_VERSION,
  "./scan.js?v=" + CODE_VERSION,
  "./erase.js?v=" + CODE_VERSION,
  "./crop.js?v=" + CODE_VERSION,
  "./restore.js?v=" + CODE_VERSION,
  "./gemini.js?v=" + CODE_VERSION,
  "./jsqr.js?v=" + CODE_VERSION,
  "./qscan.js?v=" + CODE_VERSION,
  "./history.js?v=" + CODE_VERSION,
  "./math.js?v=" + CODE_VERSION,
  "./graph.js?v=" + CODE_VERSION,
  "./keys.js?v=" + CODE_VERSION,
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  // keys.enc.json 은 일부러 프리캐시하지 않는다(위 fetch 에서 항상 네트워크).
];

// 항상 최신을 받아야 하는 문서·코드·데이터
function isFreshOnly(url) {
  const p = url.pathname;
  return p.endsWith("/") || p.endsWith(".html") || p.endsWith(".json") ||
    p.endsWith(".js") || p.endsWith("/sw.js");
}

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

  // keys.enc.json 은 사용자가 저장소에서 언제든 바꾸는 암호문이라 캐시에 남기지 않는다.
  // (항상 네트워크. 없으면 404 를 그대로 돌려주고 앱이 "등록된 백업 파일 없음"으로 처리)
  if (url.pathname.endsWith("/keys.enc.json")) {
    event.respondWith(fetch(req, { cache: "no-store" }));
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const fresh = isFreshOnly(url);

      try {
        // never: 브라우저 HTTP 캐시도 건너뛰고 서버 응답을 그대로 쓴다.
        // no-cache: 조건부 요청(ETag)로 최신 여부만 확인.
        const res = await fetch(req, fresh ? { cache: "no-store" } : { cache: "no-cache" });
        if (res && res.ok) {
          cache.put(req, res.clone()).catch(() => {});
          return res;
        }
        const hit = await cache.match(req, { ignoreSearch: true });
        if (hit) return hit;
        return res;
      } catch (err) {
        const hit = await cache.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === "navigate") {
          const shell = (await cache.match("./index.html")) || (await cache.match("./"));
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
