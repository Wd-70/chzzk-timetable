// 서비스 워커 — 앱 껍데기만 캐시해 설치 · 오프라인 실행이 되게 한다.
// 항상 네트워크를 먼저 쓰고(배포하면 바로 새 버전), 안 될 때만 캐시로 연다.
// 치지직 중계(/api/)와 다른 도메인(Firestore, 이미지)은 건드리지 않는다.
const CACHE = 'ctt-__BUILD__';
const APP_PATH = /^\/(?:share\/?|groups\/?|more\/?|(?:live\/)?[0-9a-f]{32}\/?|video\/\d+\/?)?$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.add('/')).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ctt-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // 앱 화면 주소(/, /share, /채널ID, /live/…, /video/…)는 모두 같은 index.html → '/' 하나로 캐시
  // (/privacy 같은 다른 페이지는 제 주소로)
  const isAppPage = req.mode === 'navigate' && APP_PATH.test(url.pathname);
  const key = isAppPage ? '/' : req;

  event.respondWith(
    (async () => {
      try {
        const res = await fetch(req);
        if (res.ok && res.type === 'basic') {
          const cache = await caches.open(CACHE);
          cache.put(key, res.clone());
        }
        return res;
      } catch {
        const hit = await caches.match(key);
        return hit || Response.error();
      }
    })()
  );
});
