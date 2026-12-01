// 실행 환경별 연결점 — 모바일 웹앱판. (확장판은 저장소 루트의 platform.js)
//
// 웹앱은 확장 팝업의 화면과 코드(popup.html · popup.js · popup-sheets.js …)를 그대로 쓰고,
// 환경마다 다른 부분만 여기서 정의한다.
//   - 치지직 API: 브라우저에서 직접 부르면 CORS로 막혀서, 같은 도메인의 중계 함수(/api/chzzk/…)로
//   - 저장소: localStorage (chrome.storage.local과 같은 모양으로 감쌈)
//   - 주소: /{채널ID} · /live/{채널ID} · /video/{번호} — 치지직 주소에서 도메인만 바꿔도 열린다
//   - 공유받기: /share (설치한 앱에 카페 · X에서 공유) · 선택 화면에 주소 붙여 넣기
//     → 글 주소면 /api/resolve로 이미지를 찾고, 고른 채널의 등록 칸에 넣어 준다
//   - 북마클릿: 휴대폰 브라우저에서 보던 글의 이미지를 모아 /#bm=… 으로 넘긴다 (멤버 공개 카페 글도 된다)
//   - 설치: 홈 화면에 추가 안내, 서비스 워커
//
// 공용 모듈보다 먼저 불러와야 한다. (화면 코드는 함수 안에서만 DOM을 만진다)

function chzzkApiUrl(path) {
  return '/api/chzzk/' + String(path).replace(/^\/+/, '');
}

const STORE_PREFIX = 'ctt:';

function storeRead(key) {
  try {
    const raw = localStorage.getItem(STORE_PREFIX + key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch {
    return undefined; // 사생활 보호 모드 등으로 막혔거나 깨진 값
  }
}

/** chrome.storage.local과 같은 모양: get(키 | 키 배열 | null) → { 키: 값 } */
const AppStorage = {
  async get(keys) {
    let list;
    if (keys == null) {
      list = [];
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(STORE_PREFIX)) list.push(k.slice(STORE_PREFIX.length));
        }
      } catch {
        // 저장소를 못 쓰는 환경
      }
    } else {
      list = [].concat(keys);
    }
    const out = {};
    for (const k of list) {
      const v = storeRead(k);
      if (v !== undefined) out[k] = v;
    }
    return out;
  },
  async set(items) {
    for (const [k, v] of Object.entries(items)) {
      try {
        localStorage.setItem(STORE_PREFIX + k, JSON.stringify(v));
      } catch {
        // 용량 초과 등 — 캐시라 잃어도 된다
      }
    }
  },
  async remove(keys) {
    for (const k of [].concat(keys)) {
      try {
        localStorage.removeItem(STORE_PREFIX + k);
      } catch {
        // 무시
      }
    }
  },
};

const CHZZK_ORIGIN = 'https://chzzk.naver.com';
const CHANNEL_PATH = /^\/(?:live\/)?([0-9a-f]{32})\/?$/i;
const VIDEO_PATH = /^\/video\/(\d+)\/?$/;

// ============================================================
// 공유받기 (/share?title=&text=&url=) · 선택 화면에 주소 붙여 넣기
// - 이미지 주소: 그대로 쓴다
// - 치지직 주소: 그 채널을 연다
// - 카페 · X 글 주소: /api/resolve가 글을 읽어 이미지를 찾아 준다 (카페 멤버 공개 글은 안 된다)
// 채널을 고르면 그 채널의 등록 칸에 이미지 주소를 넣어 둔다.
// ============================================================

const SHARE_KEY = 'ctt:pendingShare';

function isLikelyImageUrl(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:') return false;
    if (/\.(png|jpe?g|gif|webp|avif)$/i.test(x.pathname)) return true;
    if (x.hostname === 'pbs.twimg.com' && x.pathname.startsWith('/media/')) return true; // X 이미지
    if (/phinf\.pstatic\.net$/.test(x.hostname)) return true; // 네이버 카페 · 블로그 이미지
    return false;
  } catch {
    return false;
  }
}

/** 글을 읽어 이미지를 찾을 수 있는 주소인가 (/api/resolve가 아는 곳: X 글 · 네이버 카페 글 · naver.me) */
function isResolvablePost(u) {
  try {
    const x = new URL(u);
    const host = x.hostname.toLowerCase();
    if (/^(?:www\.|mobile\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com$/.test(host)) {
      return /\/status(?:es)?\/\d+/.test(x.pathname);
    }
    return /^(?:m\.)?cafe\.naver\.com$/.test(host) || host === 'naver.me';
  } catch {
    return false;
  }
}

/** 공유 · 붙여 넣기로 받은 글자들에서 치지직 주소 · 이미지 주소 · 글 주소를 골라낸다 */
function parseShare(params) {
  const blob = ['url', 'text', 'title'].map((k) => params.get(k) || '').join(' ');
  const urls = [...new Set(blob.match(/https?:\/\/[^\s<>"']+/g) || [])];
  const chzzk = urls.find((u) => /^https:\/\/chzzk\.naver\.com\//.test(u)) || null;
  const image = urls.find(isLikelyImageUrl) || null;
  const page = urls.find((u) => u !== chzzk && u !== image && isResolvablePost(u)) || urls.find((u) => u !== chzzk && u !== image) || null;
  return { chzzk, image, page };
}

/**
 * 받은 공유 (탭을 닫으면 사라진다)
 * { page, status: 'resolving' | 'done' | 'failed', image, images, title, channels, message }
 */
const PendingShare = {
  get() {
    try {
      return JSON.parse(sessionStorage.getItem(SHARE_KEY) || 'null');
    } catch {
      return null;
    }
  },
  set(v) {
    try {
      sessionStorage.setItem(SHARE_KEY, JSON.stringify(v));
    } catch {
      // 무시
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(SHARE_KEY);
    } catch {
      // 무시
    }
  },
};

const isPickerShown = () => document.getElementById('pickerView')?.hidden === false;
const isChannelShown = () => document.getElementById('channelView')?.hidden === false;

const ShareFlow = {
  _seq: 0,

  /**
   * 공유 · 붙여 넣기로 받은 값으로 시작한다. 맡을 게 없으면 false
   * quiet: 페이지를 불러오는 중 — 화면은 popup.js가 그린 뒤 afterPicker · afterChannelOpen이 맡는다
   */
  start(parsed, { quiet = false } = {}) {
    this._seq++;
    if (typeof ClipBar !== 'undefined') ClipBar.hide();
    if (parsed.image) {
      PendingShare.set({ page: parsed.page, status: 'done', image: parsed.image, images: [parsed.image], channels: [] });
    } else if (parsed.page) {
      const resolvable = isResolvablePost(parsed.page);
      PendingShare.set({ page: parsed.page, status: resolvable ? 'resolving' : 'failed' });
      if (resolvable) this._resolve(parsed.page, this._seq);
    } else {
      return false;
    }
    if (!quiet) this.refresh();
    return true;
  },

  /** 이미 찾은 이미지로 시작 (북마클릿) */
  startFound(found, { quiet = false } = {}) {
    this._seq++;
    if (typeof ClipBar !== 'undefined') ClipBar.hide();
    PendingShare.set({ page: found.page, status: 'done', images: found.images, image: found.images[0], title: found.title, channels: found.channels });
    if (!quiet) this.refresh({ resolved: true });
  },

  async _resolve(page, seq) {
    let patch;
    try {
      const res = await fetch('/api/resolve?url=' + encodeURIComponent(page));
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.images?.length) {
        const images = body.images.slice(0, 12);
        patch = { status: 'done', images, image: images[0], title: body.title || '', channels: body.channels || [] };
      } else if (res.ok) {
        patch = { status: 'failed', message: '글에서 시간표로 쓸 이미지를 찾지 못했어요.' };
      } else {
        patch = { status: 'failed', code: body.error || '', message: body.message || '글에서 이미지를 찾지 못했어요.' };
      }
    } catch {
      patch = { status: 'failed', message: '인터넷 연결을 확인하고 다시 공유해 주세요.' };
    }
    const cur = PendingShare.get();
    if (seq !== this._seq || !cur || cur.page !== page) return; // 그사이 취소했거나 다른 걸 받음
    PendingShare.set({ ...cur, ...patch });
    this.refresh({ resolved: true });
  },

  /** 지금 화면에 맞춰 반영: 선택 화면이면 안내 띠, 채널 화면이면 등록 칸 */
  refresh({ resolved = false } = {}) {
    if (isChannelShown()) fillUploadFromShare({ resolved });
    else ShareBanner.render(PendingShare.get());
  },

  pick(url) {
    const cur = PendingShare.get();
    if (!cur) return;
    PendingShare.set({ ...cur, image: url });
    ShareBanner.render(PendingShare.get());
  },

  cancel() {
    this._seq++;
    PendingShare.clear();
    ShareBanner.remove();
  },
};

/** 붙여 넣은 글자가 이미지 · 카페 · X 주소면 공유받은 것처럼 처리한다 (치지직 주소는 popup.js가 연다) */
function takePastedLink(text) {
  const parsed = parseShare(new URLSearchParams({ text: String(text || '') }));
  if (parsed.chzzk) return false;
  if (!parsed.image && !(parsed.page && isResolvablePost(parsed.page))) return false;
  ShareFlow.start(parsed);
  document.getElementById('webShareBanner')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  return true;
}

/** 채널 화면: 공유받은 이미지를 등록 칸에 넣는다 */
function fillUploadFromShare({ resolved = false } = {}) {
  const pending = PendingShare.get();
  ShareBanner.remove();
  if (!pending) return;
  if (pending.status === 'resolving') {
    showToast('공유한 글에서 이미지를 찾는 중이에요…');
    return; // 다 찾으면 refresh가 다시 부른다
  }
  PendingShare.clear();
  if (!pending.image) {
    // 선택 화면에서 이미 실패 안내를 봤으면 조용히 넘어간다
    if (resolved) showToast(pending.message || '공유한 글에서 이미지를 찾지 못했어요.', { error: true, duration: 4000 });
    return;
  }
  const input = document.getElementById('imageUrlInput');
  if (!input) return;
  SourceChannels.markFilled(pending.page, pending.image);
  setUploadOpen(true);
  input.value = pending.image;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('uploadSection')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const more = (pending.images?.length || 1) > 1 && resolved ? ` (글의 이미지 ${pending.images.length}장 중 첫 장)` : '';
  showToast(`이미지를 넣어 두었어요${more}. 주차를 확인하고 등록하세요.`, { duration: 4000 });
}

// /share로 들어왔으면 지금 한 번만 읽어 둔다 (주소는 곧 / 또는 /채널ID로 바뀐다)
const sharedOnLoad = location.pathname.replace(/\/+$/, '') === '/share' ? parseShare(new URLSearchParams(location.search)) : null;

// ============================================================
// 북마클릿 — 카페 앱 · 네이버 앱에는 이미지 공유가 없고, 멤버 공개 글은 서버가 읽을 수 없다.
// 휴대폰 브라우저(크롬 · 사파리)에서 보던 글 위에서 실행돼, 로그인한 화면 그대로 이미지 주소를 모아
// /#bm={v,u,t,i,c} 로 넘긴다. 주소의 # 뒤라 서버에는 가지 않는다.
// ============================================================

/**
 * 북마클릿 본문 — 다른 사이트 위에서 혼자 돌아야 하므로 바깥 변수를 쓰지 않는다.
 * 북마크 주소로 들어가니: 문장 끝 세미콜론 필수(줄을 이어 붙인다), 한 줄 주석만, % 문자 금지.
 */
function bookmarkletMain(ORIGIN) {
  var docs = [document];
  document.querySelectorAll('iframe').forEach(function (f) {
    try {
      if (f.contentDocument && f.contentDocument.body) docs.push(f.contentDocument);
    } catch (e) {}
  });
  // 글 본문 영역 (네이버 카페 · 블로그 스마트에디터, X 글). 못 찾으면 페이지 전체
  var SEL = '.se-main-container,.article_viewer,.ArticleContentBox,#postContent,.post_cont,#tbody,article';
  var roots = [];
  docs.forEach(function (d) {
    d.querySelectorAll(SEL).forEach(function (r) {
      if (!roots.some(function (x) { return x.contains(r); })) roots.push(r);
    });
  });
  if (!roots.length) docs.forEach(function (d) { roots.push(d.body); });

  var seen = {};
  var imgs = [];
  roots.forEach(function (r) {
    r.querySelectorAll('img').forEach(function (im) {
      var s = im.getAttribute('data-src') || im.getAttribute('data-lazy-src') || im.currentSrc || im.src || '';
      var u;
      try {
        u = new URL(s, im.baseURI);
      } catch (e) {
        return;
      }
      if (u.protocol !== 'https:') return;
      var h = u.hostname;
      var w = Math.max(im.naturalWidth || 0, im.width || 0);
      var ht = Math.max(im.naturalHeight || 0, im.height || 0);
      var known = /phinf\.pstatic\.net$/.test(h) || h === 'pbs.twimg.com';
      // 스티커 · 링크 미리보기 · 프로필 사진 · 아이콘은 뺀다
      if (/^(storep|dthumb|profile|blogpfthumb)-phinf\./.test(h) || /profile_images|emoji/.test(u.pathname)) return;
      if (h === 'pbs.twimg.com') {
        if (u.pathname.indexOf('/media/') !== 0) return;
        var fm = u.searchParams.get('format');
        u = new URL('https://pbs.twimg.com' + u.pathname + (fm && u.pathname.indexOf('.') < 0 ? '.' + fm : ''));
      }
      if (w && ht && w < 200 && ht < 200) return;
      if (!known && w < 300 && ht < 300) return;
      var key = u.origin + u.pathname;
      if (seen[key]) return;
      seen[key] = 1;
      imgs.push(u.toString());
    });
  });

  var ch = [];
  roots.forEach(function (r) {
    var txt = (r.innerText || '') + ' ' + [].map.call(r.querySelectorAll('a[href]'), function (a) { return a.href; }).join(' ');
    (txt.match(/chzzk\.naver\.com\/(?:live\/)?[0-9a-f]{32}/gi) || []).forEach(function (m) {
      var id = m.slice(-32).toLowerCase();
      if (ch.indexOf(id) < 0) ch.push(id);
    });
  });

  if (!imgs.length) {
    alert('[치지직 시간표] 이 페이지에서 시간표 이미지를 찾지 못했어요. 글이 다 열린 뒤 다시 눌러 주세요.');
    return;
  }
  // 제목: 본문이 있는 문서의 제목 (카페는 '글 제목 : 네이버 카페')
  var t = ((roots[0] && roots[0].ownerDocument.title) || document.title || '').replace(/\s*[:|]\s*네이버\s*카페\s*$/, '').trim().slice(0, 80);
  var data = { v: 1, u: location.href, t: t, i: imgs.slice(0, 20), c: ch.slice(0, 3) };
  location.href = ORIGIN + '/#bm=' + encodeURIComponent(JSON.stringify(data));
}

/** 북마크 주소에 넣을 코드 (지금 열린 웹앱 주소로 돌아오게 만든다) */
function bookmarkletCode() {
  const body = bookmarkletMain
    .toString()
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('//'))
    .join(' ');
  // 주소로 저장되므로 # · 공백 · 한글 등은 %로 바꿔 둔다 (실행할 때 브라우저가 되돌린다)
  return 'javascript:' + encodeURI(`(${body})(${JSON.stringify(location.origin)});void 0`).replace(/#/g, '%23');
}

/** /#bm=… 으로 들어왔으면 읽고 주소에서 지운다 */
function readBookmarkletHash() {
  const m = location.hash.match(/^#bm=(.+)$/);
  if (!m) return null;
  history.replaceState(history.state, '', location.pathname + location.search);
  try {
    const d = JSON.parse(decodeURIComponent(m[1]));
    const https = (s) => typeof s === 'string' && s.length < 2048 && /^https:\/\//.test(s);
    const images = (Array.isArray(d.i) ? d.i : []).filter(https).slice(0, 20);
    if (!images.length) return null;
    return {
      page: https(d.u) ? d.u : null,
      title: String(d.t || '').slice(0, 80),
      images,
      channels: (Array.isArray(d.c) ? d.c : []).filter((c) => /^[0-9a-f]{32}$/.test(c)).slice(0, 3),
    };
  } catch {
    return null;
  }
}

const bookmarkletOnLoad = readBookmarkletHash();

// ============================================================
// 카페 · 계정별로 지난번에 등록한 채널 기억 (이 기기에만)
// 공유 · 북마클릿으로 받은 이미지를 등록하면 그 글의 카페(또는 X 계정)와 채널을 짝지어 두고,
// 다음에 같은 카페 글을 받으면 그 채널을 먼저 제안한다.
// ============================================================

const SOURCE_CHANNELS_KEY = 'sourceChannels';
const LAST_FILLED_KEY = 'ctt:lastFilled';

/** 글 주소 → 'cafe:{카페}' | 'x:{계정}' | null */
function sourceKey(page) {
  try {
    const u = new URL(page);
    const host = u.hostname.toLowerCase();
    if (/^(?:m\.)?cafe\.naver\.com$/.test(host)) {
      let m = u.pathname.match(/\/cafes\/([\w-]+)\/articles\//);
      if (m) return 'cafe:' + m[1].toLowerCase();
      const club = u.searchParams.get('clubid');
      if (club) return 'cafe:' + club;
      const inner = u.searchParams.get('iframe_url_utf8') || u.searchParams.get('iframe_url');
      m = inner && decodeURIComponent(inner).match(/clubid=(\d+)/i);
      if (m) return 'cafe:' + m[1];
      m = u.pathname.match(/^\/([\w-]+)/);
      if (m && !/^(?:ca-fe|f-e|articleread|cafes)$/i.test(m[1].replace(/\.nhn$/i, ''))) return 'cafe:' + m[1].toLowerCase();
      return null;
    }
    if (/^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(host)) {
      const m = u.pathname.match(/^\/(\w{1,15})\/status\//);
      if (m) return 'x:' + m[1].toLowerCase();
    }
  } catch {
    // 무시
  }
  return null;
}

const SourceChannels = {
  get(page) {
    const key = sourceKey(page);
    return key ? storeRead(SOURCE_CHANNELS_KEY)?.[key]?.id || null : null;
  },

  /** 등록 칸에 넣은 이미지가 어느 글에서 왔는지 (등록하면 afterUpload가 확인) */
  markFilled(page, image) {
    const key = sourceKey(page);
    try {
      if (key) sessionStorage.setItem(LAST_FILLED_KEY, JSON.stringify({ key, image: normalizeImageUrl(image) }));
      else sessionStorage.removeItem(LAST_FILLED_KEY);
    } catch {
      // 무시
    }
  },

  remember(channelId, imageUrl) {
    let last = null;
    try {
      last = JSON.parse(sessionStorage.getItem(LAST_FILLED_KEY) || 'null');
      sessionStorage.removeItem(LAST_FILLED_KEY);
    } catch {
      // 무시
    }
    if (!last?.key || last.image !== imageUrl) return; // 공유받은 이미지를 그대로 등록했을 때만
    const map = storeRead(SOURCE_CHANNELS_KEY) || {};
    map[last.key] = { id: channelId, at: Date.now() };
    const keep = Object.entries(map)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, 100);
    AppStorage.set({ [SOURCE_CHANNELS_KEY]: Object.fromEntries(keep) });
  },
};

const Platform = {
  kind: 'web',
  _routed: false, // 첫 화면은 주소를 바꾸지 않고 정리만(replace)
  _restoring: false, // 뒤로 가기로 화면을 되돌리는 중에는 기록을 쌓지 않는다

  /** 페이지 주소를 치지직 주소 모양으로 (popup.js가 채널 · 다시보기를 판별) */
  async currentPageUrl() {
    const path = location.pathname;
    if (CHANNEL_PATH.test(path) || VIDEO_PATH.test(path)) return CHZZK_ORIGIN + path;
    // 치지직 채널 · 방송 · 다시보기를 공유받았으면 그 채널로
    if (sharedOnLoad?.chzzk) return sharedOnLoad.chzzk;
    const asked = new URLSearchParams(location.search).get('url') || '';
    if (asked.startsWith(CHZZK_ORIGIN + '/')) return asked;
    return null;
  },

  openSettings() {},
  openAdmin() {},

  openTimetable(imageUrl, timetableId = null) {
    WebViewer.open(imageUrl, timetableId);
  },

  onRoute(route) {
    if (this._restoring) return;
    const path = route.view === 'channel' ? '/' + route.channelId : '/';
    if (!this._routed) {
      this._routed = true;
      history.replaceState({ path }, '', path);
    } else if (location.pathname !== path) {
      history.pushState({ path }, '', path);
    }
  },

  setTitle(name) {
    document.title = name ? `${name} 시간표 · 치지직 시간표` : '치지직 시간표';
  },

  /** 공유받은 이미지가 있으면 채널 화면의 등록 칸에 넣어 둔다 */
  afterChannelOpen() {
    fillUploadFromShare();
    Clip.autoCheck();
  },

  /** 선택 화면 검색창에서 Enter: 이미지 · 카페 · X 주소면 공유받기로 넘긴다 */
  handlePickerInput(value) {
    return takePastedLink(value);
  },

  /** 등록 칸에 카페 · X 글 주소를 넣었으면: 글에서 이미지를 찾아 그 칸을 채운다 */
  postLinkAction(raw) {
    const parsed = parseShare(new URLSearchParams({ text: String(raw || '') }));
    if (parsed.image || parsed.chzzk || !parsed.page || !isResolvablePost(parsed.page)) return null;
    return {
      label: '이 글에서 이미지 찾기',
      run: () => {
        const input = document.getElementById('imageUrlInput');
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        ShareFlow.start(parsed);
      },
    };
  },

  afterUpload({ channelId, imageUrl }) {
    SourceChannels.remember(channelId, imageUrl);
  },

  afterPicker() {
    ShareBanner.render(PendingShare.get());
    InstallCard.render();
    ClipButton.render();
    Clip.autoCheck();
  },
};

// 뒤로/앞으로 가기: 뷰어가 열려 있으면 닫기만, 아니면 주소에 맞는 화면으로
window.addEventListener('popstate', () => {
  if (WebViewer.isOpen()) {
    WebViewer.hide();
    return;
  }
  const m = location.pathname.match(CHANNEL_PATH);
  Platform._restoring = true;
  try {
    if (m) openChannel(m[1], { keepWeek: true });
    else showPicker();
  } finally {
    Platform._restoring = false;
  }
});

// ============================================================
// 화면 조각 (선택 화면 위쪽에 끼워 넣는다)
// ============================================================

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function iconEl(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ic');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#' + name);
  svg.appendChild(use);
  return svg;
}

/** 공유받은 내용 안내: 이미지를 확인하고 어느 채널에 등록할지 고르게 한다 */
const ShareBanner = {
  remove() {
    document.getElementById('webShareBanner')?.remove();
  },
  render(pending) {
    this.remove();
    if (!pending || (!pending.image && !pending.page)) return;
    const hero = document.querySelector('#pickerView .picker-hero');
    if (!hero) return;

    const box = el('div', 'web-banner');
    box.id = 'webShareBanner';
    const close = el('button', 'icon-btn icon-btn-sm web-banner-close');
    close.type = 'button';
    close.title = '공유 취소';
    close.appendChild(iconEl('i-x'));
    close.addEventListener('click', () => ShareFlow.cancel());
    const text = el('div', 'web-banner-text');

    if (pending.status === 'resolving') {
      const spin = el('div', 'web-banner-thumb web-banner-spin');
      spin.appendChild(el('span', 'spinner'));
      text.append(el('strong', '', '공유한 글에서 시간표 이미지를 찾는 중…'), el('span', '', '잠시만 기다려 주세요.'));
      box.append(spin, text, close);
    } else if (pending.image) {
      const images = pending.images?.length ? pending.images : [pending.image];
      const thumb = el('button', 'web-banner-thumb web-banner-zoom');
      thumb.type = 'button';
      thumb.title = '크게 보기';
      const img = el('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.src = pending.image;
      thumb.appendChild(img);
      thumb.addEventListener('click', () => WebViewer.open(pending.image));

      const many = images.length > 1;
      text.append(
        el('strong', '', many ? `글에서 이미지 ${images.length}장을 찾았어요` : '이 이미지를 시간표로 등록할게요'),
        el('span', '', many ? '시간표 이미지를 고르고, 아래에서 채널을 골라 주세요.' : '어느 채널의 시간표인가요? 아래에서 골라 주세요.')
      );
      if (many) {
        const strip = el('div', 'web-banner-pick');
        for (const url of images) {
          const b = el('button', 'web-banner-pick-item' + (url === pending.image ? ' is-on' : ''));
          b.type = 'button';
          const im = el('img');
          im.alt = '';
          im.loading = 'lazy';
          im.referrerPolicy = 'no-referrer';
          im.src = url;
          b.appendChild(im);
          b.addEventListener('click', () => ShareFlow.pick(url));
          strip.appendChild(b);
        }
        text.appendChild(strip);
      }
      // 글에 치지직 채널 링크가 있으면 그 채널, 없으면 같은 카페 · 계정 글을 지난번에 등록한 채널
      const linked = pending.channels?.[0] || null;
      const channelId = linked || SourceChannels.get(pending.page);
      if (channelId) {
        const go = el('button', 'btn btn-accent btn-sm web-banner-go', linked ? '글에 있는 채널에 등록' : '지난번 채널에 등록');
        go.type = 'button';
        go.addEventListener('click', () => openChannel(channelId));
        text.appendChild(go);
        if (!linked) {
          const from = sourceKey(pending.page)?.startsWith('x:') ? '이 계정' : '이 카페';
          text.appendChild(el('span', 'web-banner-memo', `${from} 글을 지난번에 등록한 채널이에요.`));
        }
        resolveChannel(channelId).then((c) => {
          if (c?.name && go.isConnected) go.textContent = `${c.name} 채널에 등록`;
        });
      }
      box.append(thumb, text, close);
    } else {
      text.append(
        el('strong', '', pending.message || '공유한 글에서 이미지를 바로 찾지 못했어요'),
        el('span', '', "글에서 시간표 이미지를 길게 눌러 '이미지 주소 복사' → 아래 검색창에 붙여 넣어 주세요.")
      );
      const links = el('div', 'web-banner-links');
      const open = el('a', 'web-banner-link', '글 열기');
      open.href = pending.page;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      links.appendChild(open);
      if (/cafe\.naver\.com|naver\.me/.test(pending.page || '')) {
        const bm = el('button', 'web-banner-link', pending.code === 'members_only' ? '멤버 공개 글 등록하는 법' : '카페 글 바로 등록하는 법');
        bm.type = 'button';
        bm.addEventListener('click', () => openBookmarkletSheet());
        links.appendChild(bm);
      }
      text.appendChild(links);
      box.append(text, close);
    }
    hero.after(box);
  },
};

// ============================================================
// 홈 화면에 추가 (설치)
// - 안드로이드 크롬: 설치 창을 띄운다 (beforeinstallprompt)
// - iOS Safari: 공유 → 홈 화면에 추가 안내
// - 이미 앱으로 열었거나, 닫기를 눌렀으면 보이지 않는다
// ============================================================

const INSTALL_DISMISS_KEY = 'installCardDismissed';
let deferredInstall = null;

const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  InstallCard.render();
});
window.addEventListener('appinstalled', () => {
  deferredInstall = null;
  InstallCard.remove();
});

const InstallCard = {
  remove() {
    document.getElementById('webInstallCard')?.remove();
  },
  _seq: 0,
  async render() {
    // 선택 화면을 그릴 때와 설치 이벤트가 올 때 겹쳐 불려도 카드는 하나만
    const seq = ++this._seq;
    this.remove();
    if (isStandalone() || document.getElementById('pickerView')?.hidden) return;
    if (!deferredInstall && !isIOS()) return;
    if ((await AppStorage.get(INSTALL_DISMISS_KEY))[INSTALL_DISMISS_KEY]) return;
    if (seq !== this._seq) return;
    this.remove();

    const card = el('div', 'web-install');
    card.id = 'webInstallCard';
    const mark = el('span', 'web-install-mark');
    mark.appendChild(iconEl('i-cal'));
    const text = el('div', 'web-install-text');
    text.append(
      el('strong', '', '홈 화면에 추가'),
      el('span', '', isIOS() ? '앱처럼 바로 열 수 있어요.' : '앱처럼 바로 열고, 카페 · X에서 공유로 시간표를 등록할 수 있어요.')
    );
    const go = el('button', 'btn btn-accent btn-sm', isIOS() ? '방법 보기' : '추가');
    go.type = 'button';
    go.addEventListener('click', async () => {
      if (deferredInstall && !isIOS()) {
        deferredInstall.prompt();
        const { outcome } = await deferredInstall.userChoice;
        deferredInstall = null;
        if (outcome === 'accepted') this.remove();
      } else {
        openIOSInstallSheet();
      }
    });
    const close = el('button', 'icon-btn icon-btn-sm');
    close.type = 'button';
    close.title = '닫기';
    close.appendChild(iconEl('i-x'));
    close.addEventListener('click', () => {
      AppStorage.set({ [INSTALL_DISMISS_KEY]: true });
      this.remove();
    });
    card.append(mark, text, go, close);
    document.getElementById('pickerView')?.appendChild(card);
  },
};

function openIOSInstallSheet() {
  const body = el('div', 'web-steps');
  const steps = [
    ['Safari 아래쪽(또는 위쪽)의 ', '공유', ' 버튼을 눌러요.'],
    ['목록을 내려 ', '홈 화면에 추가', '를 눌러요.'],
    ['오른쪽 위 ', '추가', '를 누르면 끝이에요.'],
  ];
  steps.forEach(([a, b, c], i) => {
    const row = el('div', 'web-step');
    const num = el('span', 'web-step-num', String(i + 1));
    const p = el('p');
    p.append(a, el('strong', '', b), c);
    row.append(num, p);
    body.appendChild(row);
  });
  body.appendChild(el('p', 'web-steps-note', 'iPhone에서는 다른 앱의 공유 목록에 이 앱이 나타나지 않아요. 이미지 주소를 복사해 붙여 넣어 주세요.'));
  Sheet.open('홈 화면에 추가', body);
}

/** 단계 목록: [[앞, 강조, 뒤], …] */
function stepList(steps) {
  const box = el('div', 'web-steps');
  steps.forEach(([a, b, c], i) => {
    const row = el('div', 'web-step');
    const p = el('p');
    p.append(a, el('strong', '', b), c);
    row.append(el('span', 'web-step-num', String(i + 1)), p);
    box.appendChild(row);
  });
  return box;
}

/** 북마클릿 만들기 · 쓰는 법 */
function openBookmarkletSheet() {
  const code = bookmarkletCode();
  const ios = isIOS();
  const body = el('div', 'web-bm');
  body.appendChild(
    el('p', 'web-bm-lead', `카페 글을 ${ios ? '사파리' : '크롬'}에서 보다가 북마크 하나만 누르면, 그 글의 이미지를 가지고 여기로 와요. 로그인한 화면을 그대로 읽어서 멤버 공개 글도 돼요.`)
  );

  body.appendChild(el('h3', 'web-bm-h', '1. 코드 복사'));
  const box = el('div', 'web-bm-code', code);
  const copy = el('button', 'btn btn-accent btn-sm', '코드 복사');
  copy.type = 'button';
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      showToast('복사했어요. 북마크 주소 칸에 붙여 넣어 주세요.', { duration: 3500 });
    } catch {
      const range = document.createRange();
      range.selectNodeContents(box);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      showToast('코드를 선택해 두었어요. 길게 눌러 복사해 주세요.', { duration: 3500 });
    }
  });
  body.append(box, copy);

  const android = {
    make: [
      ['이 페이지에서 ', '⋮ 메뉴 → ☆', '를 눌러 북마크해요.'],
      ['아래에 잠깐 뜨는 ', '수정', '을 눌러요. (놓쳤으면 ⋮ → 북마크에서 방금 만든 것을 길게 눌러 수정)'],
      ['이름은 ', '시간표등록', ', URL 칸은 모두 지우고 복사한 코드를 붙여 넣어요.'],
    ],
    use: [
      ['크롬에서 카페 글을 열어요. 카페 앱이면 ', '⋮ → 다른 브라우저로 열기', '.'],
      ['주소창을 누르고 ', '시간표등록', '을 쳐요.'],
      ['★ 표시가 붙은 ', '북마크 줄', '을 눌러요. 엔터를 치면 검색이 되니 꼭 목록에서 눌러 주세요.'],
    ],
  };
  const iphone = {
    make: [
      ['이 페이지에서 ', '공유 → 책갈피 추가', '로 저장해요.'],
      ['책갈피 목록(📖)에서 ', '편집', '을 누르고 방금 만든 책갈피를 열어요.'],
      ['이름은 ', '시간표등록', ', 주소는 모두 지우고 복사한 코드를 붙여 넣어요.'],
    ],
    use: [
      ['사파리에서 카페 글을 열어요. 카페 앱이면 ', '공유 → Safari로 열기', '.'],
      ['책갈피 목록(📖)에서 ', '시간표등록', '을 눌러요.'],
    ],
  };
  const mine = ios ? iphone : android;
  body.append(el('h3', 'web-bm-h', '2. 북마크 만들기 (한 번만)'), stepList(mine.make));
  body.append(el('h3', 'web-bm-h', '3. 등록할 때'), stepList(mine.use));
  body.appendChild(el('p', 'web-steps-note', '글의 이미지를 골라 놓은 채로 이 화면이 열려요. 채널을 고르고 주차를 확인해 등록하면 끝이에요. 네이버 로그인 정보는 어디로도 보내지 않아요.'));

  const other = document.createElement('details');
  other.className = 'web-bm-other';
  other.appendChild(el('summary', '', ios ? '안드로이드 크롬이면' : '아이폰 사파리면'));
  const o = ios ? android : iphone;
  other.append(el('h3', 'web-bm-h', '북마크 만들기'), stepList(o.make), el('h3', 'web-bm-h', '등록할 때'), stepList(o.use));
  body.appendChild(other);

  Sheet.open('카페 글 바로 등록', body);
}

// ============================================================
// 시간표 전체화면 뷰어
// - 화면에 맞춰 보여 주고, 두 번 탭하면 세로를 꽉 채워 좌우로 넘겨 본다 (가로 시간표용)
// - 핀치 줌은 브라우저 기본 동작
// - 뒤로 가기로 닫힌다
// ============================================================

const WebViewer = (() => {
  let root = null;
  let img = null;
  let open = false;

  function build() {
    root = document.createElement('div');
    root.className = 'web-viewer';
    root.hidden = true;
    root.innerHTML = `
      <div class="wv-stage"><img class="wv-img" alt="시간표" referrerpolicy="no-referrer" /></div>
      <div class="wv-bar">
        <span class="wv-hint">두 번 탭해서 확대</span>
        <a class="wv-btn wv-orig" target="_blank" rel="noopener noreferrer">원본</a>
        <button class="wv-btn wv-close" type="button" aria-label="닫기"><svg class="ic"><use href="#i-x" /></svg></button>
      </div>`;
    document.body.appendChild(root);
    img = root.querySelector('.wv-img');
    root.querySelector('.wv-close').addEventListener('click', close);
    root.querySelector('.wv-stage').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) close(); // 이미지 바깥 탭
    });
    img.addEventListener('dblclick', () => root.classList.toggle('is-zoomed'));
    if (typeof guardTimetableImage === 'function') {
      guardTimetableImage(img, { mode: 'block', detail: () => '원본이 지워졌거나 주소가 바뀌었을 수 있어요.' });
    }
  }

  function show(imageUrl) {
    if (!root) build();
    root.classList.remove('is-zoomed');
    img.src = imageUrl;
    root.querySelector('.wv-orig').href = imageUrl;
    root.hidden = false;
    document.documentElement.classList.add('wv-lock');
    open = true;
  }

  function hide() {
    if (!root) return;
    root.hidden = true;
    document.documentElement.classList.remove('wv-lock');
    open = false;
  }

  function close() {
    // 열 때 쌓은 기록을 되돌린다 → popstate에서 hide
    if (history.state && history.state.viewer) history.back();
    else hide();
  }

  return {
    open(imageUrl, timetableId) {
      show(imageUrl);
      history.pushState({ ...(history.state || {}), viewer: true }, '');
      // 조회수 (기기당 10분에 한 번 — firebase-service.js)
      if (timetableId && typeof incrementViewCount === 'function') incrementViewCount(timetableId);
    },
    hide,
    isOpen: () => open,
  };
})();

// 웹에서만 보이는 안내 + 서비스 워커 (설치 · 오프라인 실행)
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.web-only').forEach((node) => (node.hidden = false));
  document.getElementById('webClipBtn')?.addEventListener('click', () => Clip.manualCheck());
  document.getElementById('bookmarkletLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    openBookmarkletSheet();
  });
  // 선택 화면 검색창에 이미지 · 카페 · X 주소를 붙여 넣으면 바로 공유받기로
  document.getElementById('pickerInput')?.addEventListener('paste', (e) => {
    if (takePastedLink(e.clipboardData?.getData('text') || '')) e.preventDefault();
  });
});
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('서비스 워커 등록 실패:', e));
  });
}

// ============================================================
// 복사해 둔 주소 알아채기 (클립보드)
// 네이버 앱처럼 '공유'가 없는 곳에서 이미지 주소를 복사하고 앱을 열면 등록을 제안한다.
// - 브라우저가 처음 한 번 허용을 묻는다: 선택 화면의 '복사한 주소로 등록' 버튼으로 시작
// - 허용한 뒤에는 앱을 열거나 돌아올 때마다 조용히 확인한다 (안드로이드는 이때 '붙여넣음' 알림이 뜰 수 있다)
// - 같은 주소는 한 번만 제안한다. 복사한 내용은 기기 밖으로 보내지 않는다
//   (카페 · X 글은 '찾기'를 눌렀을 때만 /api/resolve로 보낸다)
// ============================================================

const CLIP_SEEN_KEY = 'ctt:clipSeen';
const CLIP_OFF_KEY = 'ctt:clipAutoOff';

const Clip = {
  supported: !!navigator.clipboard?.readText,
  _checking: false,
  _last: 0,

  get autoOff() {
    try {
      return localStorage.getItem(CLIP_OFF_KEY) === '1';
    } catch {
      return false;
    }
  },
  setAutoOff(off) {
    try {
      if (off) localStorage.setItem(CLIP_OFF_KEY, '1');
      else localStorage.removeItem(CLIP_OFF_KEY);
    } catch {
      // 무시
    }
  },

  async permission() {
    try {
      return (await navigator.permissions.query({ name: 'clipboard-read' })).state;
    } catch {
      return 'unknown'; // iOS Safari 등: 읽을 때마다 '붙여넣기' 말풍선
    }
  },

  async read() {
    try {
      return (await navigator.clipboard.readText()) || '';
    } catch {
      return null;
    }
  },

  /** 복사한 글자 → 제안할 대상 (이미지 주소 또는 카페 · X 글 주소) */
  target(text) {
    const parsed = parseShare(new URLSearchParams({ text: String(text || '').slice(0, 4000) }));
    if (parsed.image) return { parsed, url: parsed.image, kind: 'image' };
    if (parsed.page && isResolvablePost(parsed.page)) return { parsed: { ...parsed, image: null }, url: parsed.page, kind: 'post' };
    return null;
  },

  seen(url) {
    try {
      return localStorage.getItem(CLIP_SEEN_KEY) === url;
    } catch {
      return false;
    }
  },
  markSeen(url) {
    try {
      localStorage.setItem(CLIP_SEEN_KEY, url);
    } catch {
      // 무시
    }
  },

  /** 앱을 열었거나 돌아왔을 때: 허용돼 있으면 조용히 확인 */
  async autoCheck() {
    if (!this.supported || this.autoOff || this._checking) return;
    if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
    if (Date.now() - this._last < 1500) return; // focus · visibilitychange가 겹쳐 온다
    if (PendingShare.get()) return; // 공유받은 걸 처리하는 중
    this._checking = true;
    this._last = Date.now();
    try {
      if ((await this.permission()) !== 'granted') return;
      const t = this.target(await this.read());
      if (!t || this.seen(t.url)) return;
      this.markSeen(t.url);
      ClipBar.show(t);
    } finally {
      this._checking = false;
    }
  },

  /** 버튼으로 확인: 처음엔 허용을 묻고, iOS는 '붙여넣기' 말풍선이 뜬다 */
  async manualCheck() {
    const text = await this.read();
    ClipButton.render();
    if (text === null) {
      showToast('클립보드를 읽지 못했어요. 검색창에 직접 붙여 넣어 주세요.', { error: true, duration: 3500 });
      return;
    }
    const t = this.target(text);
    if (!t) {
      showToast('복사한 내용에 이미지 · 카페 · X 주소가 없어요.', { duration: 3000 });
      return;
    }
    this.markSeen(t.url);
    ClipBar.hide();
    ShareFlow.start(t.parsed); // 직접 누른 거라 바로 진행
    document.getElementById('webShareBanner')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },
};

/** 아래쪽 제안 띠 — 선택 화면 · 채널 화면 어디서든 */
const ClipBar = {
  _el: null,
  hide() {
    this._el?.remove();
    this._el = null;
  },
  show(t) {
    this.hide();
    const bar = el('div', 'web-clipbar');
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-label', '복사한 주소로 등록');

    if (t.kind === 'image') {
      const img = el('img', 'web-clipbar-thumb');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.src = t.url;
      img.addEventListener('error', () => this.hide(), { once: true }); // 이미지가 아니었다
      bar.appendChild(img);
    } else {
      const mark = el('div', 'web-clipbar-thumb web-clipbar-mark');
      mark.appendChild(iconEl('i-clip'));
      bar.appendChild(mark);
    }

    const inChannel = isChannelShown();
    const host = t.kind === 'post' ? (/cafe\.naver|naver\.me/.test(t.url) ? '카페 글' : 'X 글') : '';
    const text = el('div', 'web-clipbar-text');
    text.append(
      el('strong', '', t.kind === 'image' ? '복사해 둔 이미지를 시간표로 등록할까요?' : `복사해 둔 ${host}에서 시간표를 찾을까요?`),
      el('span', '', inChannel ? '이 채널의 등록 칸에 넣어 드려요.' : '등록할 채널은 다음에 골라요.')
    );
    const off = el('button', 'web-clipbar-off', '자동 확인 끄기');
    off.type = 'button';
    off.addEventListener('click', () => {
      Clip.setAutoOff(true);
      this.hide();
      ClipButton.render();
      showToast('자동 확인을 껐어요. 선택 화면의 버튼으로 언제든 확인할 수 있어요.', { duration: 3500 });
    });
    text.appendChild(off);

    const go = el('button', 'btn btn-accent btn-sm web-clipbar-go', t.kind === 'image' ? '등록' : '찾기');
    go.type = 'button';
    go.addEventListener('click', () => {
      this.hide();
      ShareFlow.start(t.parsed);
      if (!isChannelShown()) window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    const close = el('button', 'icon-btn icon-btn-sm web-clipbar-close');
    close.type = 'button';
    close.title = '닫기';
    close.appendChild(iconEl('i-x'));
    close.addEventListener('click', () => this.hide());

    bar.append(text, go, close);
    document.body.appendChild(bar);
    this._el = bar;
  },
};

/** 선택 화면의 '복사한 주소로 등록' 버튼 — 자동 확인이 켜져 있고 허용됐으면 숨긴다 */
const ClipButton = {
  async render() {
    const btn = document.getElementById('webClipBtn');
    if (!btn) return;
    if (!Clip.supported) {
      btn.hidden = true;
      return;
    }
    btn.hidden = !Clip.autoOff && (await Clip.permission()) === 'granted';
  },
};

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') setTimeout(() => Clip.autoCheck(), 300);
});
window.addEventListener('focus', () => setTimeout(() => Clip.autoCheck(), 300));

// ============================================================
// 공유 · 북마클릿으로 들어왔으면 시작 — 반드시 파일 맨 끝에서
// (위의 const들(ClipBar · ShareBanner …)이 다 만들어진 뒤라야 한다. 먼저 부르면 TDZ 오류로 앱 전체가 멈춘다)
// ============================================================

if (bookmarkletOnLoad) {
  ShareFlow.startFound(bookmarkletOnLoad, { quiet: true });
} else if (sharedOnLoad && (sharedOnLoad.image || (sharedOnLoad.page && !sharedOnLoad.chzzk))) {
  ShareFlow.start(sharedOnLoad, { quiet: true });
}
