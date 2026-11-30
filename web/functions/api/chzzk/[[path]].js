// 치지직 API 중계 (Cloudflare Pages Functions)
//
// 치지직 API는 다른 사이트의 브라우저 요청을 CORS로 막는다. 웹앱은 같은 도메인의
// /api/chzzk/… 로 부르고, 여기서 치지직에 대신 요청한다.
//
// 범용 프록시로 악용되지 않게 웹앱이 쓰는 경로만 통과시키고, 쿼리도 정해진 것만 넘긴다.
// 응답은 엣지와 브라우저에 짧게 캐시해 치지직 호출을 줄인다.

const UPSTREAM = 'https://api.chzzk.naver.com/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const ID = '[0-9a-f]{32}';

const ROUTES = [
  { re: new RegExp(`^service/v1/channels/${ID}$`, 'i'), ttl: 600 }, // 채널 이름 · 프로필 · 마크
  { re: new RegExp(`^service/v2/channels/${ID}/live-detail$`, 'i'), ttl: 60 }, // 방송 중 여부
  { re: /^service\/v3\/videos\/\d{1,12}$/, ttl: 86400 }, // 다시보기 → 채널 · 방송 날짜
  {
    re: /^service\/v1\/search\/channels$/, // 채널 이름 검색
    ttl: 300,
    query: (q) => {
      const keyword = (q.get('keyword') || '').trim().slice(0, 50);
      if (!keyword) return null;
      const size = Math.min(Math.max(parseInt(q.get('size'), 10) || 6, 1), 20);
      const offset = Math.min(Math.max(parseInt(q.get('offset'), 10) || 0, 0), 100);
      return new URLSearchParams({ keyword, offset: String(offset), size: String(size), withFirstChannelContent: 'false' });
    },
  },
];

function json(status, body, ttl = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': ttl ? `public, max-age=${ttl}` : 'no-store',
    },
  });
}

export async function onRequest({ request, params, waitUntil }) {
  if (request.method !== 'GET') return json(405, { error: 'method not allowed' });

  const path = [].concat(params.path || []).join('/');
  const route = ROUTES.find((r) => r.re.test(path));
  if (!route) return json(404, { error: 'not found' });

  let qs = '';
  if (route.query) {
    const q = route.query(new URL(request.url).searchParams);
    if (!q) return json(400, { error: 'bad query' });
    qs = '?' + q.toString();
  }

  const target = UPSTREAM + path + qs;
  const cache = caches.default;
  const cacheKey = new Request(target);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  let upstream;
  try {
    upstream = await fetch(target, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  } catch {
    return json(502, { error: 'upstream unreachable' });
  }

  const ok = upstream.ok;
  const res = new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': ok ? `public, max-age=${route.ttl}` : 'no-store',
    },
  });
  if (ok) waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
