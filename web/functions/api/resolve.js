// 공유받은 글 주소 → 시간표 이미지 후보 (Cloudflare Pages Functions)
//
// 카페 · X 앱의 '공유'는 이미지가 아니라 글 주소를 넘긴다. 글을 대신 읽어 이미지 주소를 찾아 준다.
//   GET /api/resolve?url=<글 주소>
//   → { source: 'x' | 'cafe', title, images: [이미지 주소…], channels: [치지직 채널 ID…] }
//
// 범용 프록시가 되지 않도록 아래 두 곳만 읽는다 (사용자가 준 주소로 직접 요청하지 않는다).
//   - X: cdn.syndication.twimg.com (X 공식 임베드가 쓰는 공개 API)
//   - 네이버 카페: apis.naver.com/cafe-web (비로그인으로 읽을 수 있는 글만 — 멤버 공개 글은 안 된다)
// naver.me 단축 주소는 리디렉션 목적지만 읽어 위 두 곳으로 다시 해석한다.

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const TTL = 600;
const CHZZK_ID = /chzzk\.naver\.com\/(?:live\/)?([0-9a-f]{32})/gi;

function json(status, body, ttl = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': ttl ? `public, max-age=${ttl}` : 'no-store',
    },
  });
}

class ResolveError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const uniq = (arr) => [...new Set(arr)];
const chzzkIds = (text) => uniq([...String(text || '').matchAll(CHZZK_ID)].map((m) => m[1].toLowerCase()));

// ------------------------------------------------------------
// 주소 해석
// ------------------------------------------------------------

const X_HOSTS = /^(?:www\.|mobile\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com$/i;
const CAFE_HOSTS = /^(?:m\.)?cafe\.naver\.com$/i;

/** 글 주소 → { kind: 'x', id } | { kind: 'cafe', cafe, article, numeric } | { kind: 'short' } | null */
function classify(u) {
  const host = u.hostname.toLowerCase();
  const path = u.pathname;

  if (X_HOSTS.test(host)) {
    const m = path.match(/\/status(?:es)?\/(\d{5,25})/);
    return m ? { kind: 'x', id: m[1] } : null;
  }

  if (CAFE_HOSTS.test(host)) {
    const q = u.searchParams;
    // 새 주소: /ca-fe/web/cafes/{카페}/articles/{글}, /f-e/cafes/{카페}/articles/{글}
    let m = path.match(/\/cafes\/([\w-]+)\/articles\/(\d+)/);
    if (m) return { kind: 'cafe', cafe: m[1], article: m[2], numeric: /^\d+$/.test(m[1]) };
    // 예전 주소: /ArticleRead.nhn?clubid=…&articleid=…
    if (q.get('clubid') && q.get('articleid')) {
      return { kind: 'cafe', cafe: q.get('clubid'), article: q.get('articleid'), numeric: true };
    }
    // iframe 주소: /{카페}?iframe_url=/ArticleRead.nhn%3Fclubid=…%26articleid=…
    const inner = q.get('iframe_url_utf8') || q.get('iframe_url');
    if (inner) {
      const iq = new URLSearchParams(decodeURIComponent(inner).split('?')[1] || '');
      if (iq.get('clubid') && iq.get('articleid')) {
        return { kind: 'cafe', cafe: iq.get('clubid'), article: iq.get('articleid'), numeric: true };
      }
    }
    // 일반 주소: /{카페}/{글}
    m = path.match(/^\/([\w-]+)\/(\d+)\/?$/);
    if (m) return { kind: 'cafe', cafe: m[1], article: m[2], numeric: false };
    return null;
  }

  if (host === 'naver.me') return { kind: 'short' };
  return null;
}

/** naver.me 단축 주소 → 실제 주소 (리디렉션 목적지만 읽는다) */
async function expandShort(u) {
  let current = u;
  for (let hop = 0; hop < 3; hop++) {
    const res = await fetch(current.toString(), { redirect: 'manual', headers: { 'User-Agent': UA } });
    const loc = res.headers.get('Location');
    if (!loc) break;
    current = new URL(loc, current);
    if (classify(current)?.kind !== 'short') return current;
  }
  throw new ResolveError(422, 'unsupported', '단축 주소를 풀지 못했어요.');
}

// ------------------------------------------------------------
// X
// ------------------------------------------------------------

/** react-tweet과 같은 방식의 토큰 (syndication API가 요구) */
function syndicationToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
}

async function resolveX(id) {
  const api = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=ko&token=${syndicationToken(id)}`;
  const res = await fetch(api, { headers: { 'User-Agent': UA } });
  if (res.status === 404) throw new ResolveError(404, 'not_found', '글을 찾을 수 없어요. 지워졌거나 비공개일 수 있어요.');
  if (!res.ok) throw new ResolveError(502, 'upstream', 'X에서 글을 읽지 못했어요.');
  let t;
  try {
    t = await res.json();
  } catch {
    throw new ResolveError(502, 'upstream', 'X에서 글을 읽지 못했어요.');
  }
  if (t.__typename === 'TweetTombstone') throw new ResolveError(404, 'not_found', '볼 수 없는 글이에요.');

  const photos = (t.photos || []).map((p) => p.url);
  const media = (t.mediaDetails || []).filter((m) => m.type === 'photo').map((m) => m.media_url_https);
  const images = uniq([...photos, ...media]).filter((x) => /^https:\/\/pbs\.twimg\.com\/media\//.test(x));

  const links = (t.entities?.urls || []).map((x) => x.expanded_url).join(' ');
  return {
    source: 'x',
    title: (t.user?.name ? `${t.user.name}: ` : '') + String(t.text || '').replace(/https:\/\/t\.co\/\w+/g, '').trim().slice(0, 80),
    images,
    channels: chzzkIds(links + ' ' + (t.text || '')),
  };
}

// ------------------------------------------------------------
// 네이버 카페
// ------------------------------------------------------------

const CAFE_IMAGE_HOSTS = /^(?:cafeptthumb-phinf|cafeskthumb-phinf|cafefiles|cafeptthumb\d*-phinf)\.pstatic\.net$/i;

const decodeEntities = (s) =>
  s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).replace(/&amp;/g, '&');

function cafeImages(html) {
  const out = [];
  for (const m of html.matchAll(/<img\b[^>]*?\ssrc="([^"]+)"/gi)) {
    try {
      const x = new URL(decodeEntities(m[1]));
      if (x.protocol === 'https:' && CAFE_IMAGE_HOSTS.test(x.hostname)) out.push(x.toString());
    } catch {
      // 무시
    }
  }
  return uniq(out);
}

async function resolveCafe({ cafe, article, numeric }) {
  const api = `https://apis.naver.com/cafe-web/cafe-articleapi/v2.1/cafes/${encodeURIComponent(cafe)}/articles/${article}?useCafeId=${numeric}&requestFrom=A`;
  const res = await fetch(api, { headers: { 'User-Agent': UA, Referer: 'https://cafe.naver.com/' } });
  let body = null;
  try {
    body = await res.json();
  } catch {
    // 아래에서 처리
  }
  const a = body?.result?.article;
  if (!res.ok || !a) {
    const reason = body?.result?.reason;
    // 멤버 공개 · 등급 제한 글은 로그인 없이 읽을 수 없다
    if (res.status === 401 || res.status === 403 || /권한|멤버|로그인/.test(reason || '')) {
      throw new ResolveError(403, 'members_only', '카페 멤버만 볼 수 있는 글이라 이미지를 가져올 수 없어요.');
    }
    if (res.status === 404) throw new ResolveError(404, 'not_found', reason || '글을 찾을 수 없어요.');
    throw new ResolveError(502, 'upstream', reason || '카페 글을 읽지 못했어요.');
  }
  const html = String(a.contentHtml || '');
  return {
    source: 'cafe',
    title: String(a.subject || '').slice(0, 80),
    images: cafeImages(html),
    channels: chzzkIds(html),
  };
}

// ------------------------------------------------------------

export async function onRequest({ request, waitUntil }) {
  if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' });

  const raw = (new URL(request.url).searchParams.get('url') || '').trim();
  let target;
  try {
    target = new URL(raw);
    if (!/^https?:$/.test(target.protocol) || raw.length > 2048) throw new Error();
  } catch {
    return json(400, { error: 'bad_url', message: '주소가 올바르지 않아요.' });
  }

  try {
    let kind = classify(target);
    if (kind?.kind === 'short') {
      target = await expandShort(target);
      kind = classify(target);
    }
    if (!kind || kind.kind === 'short') {
      return json(422, { error: 'unsupported', message: '아직 카페 · X 글만 이미지를 찾을 수 있어요.' }, TTL);
    }

    // 같은 글은 잠깐 캐시 (주소 모양이 달라도 글이 같으면 같은 키)
    const cacheKey = new Request(`https://resolve.cache/${kind.kind}/${kind.cafe || ''}/${kind.article || kind.id}`);
    const hit = await caches.default.match(cacheKey);
    if (hit) return hit;

    const result = kind.kind === 'x' ? await resolveX(kind.id) : await resolveCafe(kind);
    const res = json(200, result, TTL);
    waitUntil(caches.default.put(cacheKey, res.clone()));
    return res;
  } catch (e) {
    if (e instanceof ResolveError) return json(e.status, { error: e.code, message: e.message });
    return json(502, { error: 'upstream', message: '글을 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.' });
  }
}
