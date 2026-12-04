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
//   - 뒤로 가기: 앱처럼 — 창(시트 · 전체화면 뷰어)은 뒤로 가기로 닫히고, 채널끼리 옮겨 다닌 건 쌓이지 않으며,
//     목록으로 돌아오면 스크롤 · 펼친 그룹이 그대로 (아래 '화면 기록' 참고)
//   - 하단 탭: 홈(/) · 그룹(/groups) · 더보기(/more) — 선택 화면을 셋으로 나눠 보여 준다 (아래 '하단 탭')
//     관리자면 '관리' 탭이 하나 더 생기고, 누르면 관리자 화면(/admin — admin-web.js)으로 간다
//   - 확장 안내: 웹으로만 알게 된 사람에게 PC 확장을 알린다 (더보기 줄 · PC 크롬 계열이면 홈 카드, 아래 '확장 프로그램 안내')
//
// 공용 모듈보다 먼저 불러와야 한다. (화면 코드는 함수 안에서만 DOM을 만진다)
// chzzkApiUrl · AppStorage는 관리자 화면(/admin)도 쓰므로 platform-core.js에 있다 (이 파일보다 먼저 불러온다).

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
    else {
      if (isPickerShown() && Tabs.current !== 'home') Tabs.select('home'); // 안내 띠는 홈 탭에 있다
      ShareBanner.render(PendingShare.get());
    }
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
 * 북마크 주소에 넣을 코드 — 휴대폰 크롬 북마크 주소는 2048자까지라, 본문(/bm.js)을 불러오기만 한다.
 * 본문을 못 불러오는 사이트(X처럼 스크립트를 막는 곳)면 글 주소를 /share로 넘겨 서버가 읽게 한다.
 *   - 주소 지정부터 막히면(Trusted Types) catch, 불러오기가 막히면 onerror,
 *     소리 없이 막히면 8초 뒤에도 본문이 시작 표시(__cttBm)를 남기지 않았을 때
 * 주소로 저장되므로 공백 · # · % · 한글을 쓰지 않는다.
 */
function bookmarkletCode() {
  const o = location.origin;
  return (
    `javascript:(function(o,d,f,s){f=function(){if(d++)return;location.href=o+'/share?url='+encodeURIComponent(location.href)};` +
    `try{s=document.createElement('script');s.onerror=f;s.src=o+'/bm.js?t='+Date.now();document.body.appendChild(s)}catch(e){f()}` +
    `setTimeout(function(){if(!window.__cttBm)f()},8000)})('${o}',0);void(0)`
  );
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

  /** 관리자 화면(/admin)은 따로 된 페이지 — '← 앱'이 뒤로 가기로 돌아오도록 앱에서 왔다고 적어 둔다 */
  openAdmin() {
    try {
      sessionStorage.setItem(ADMIN_FROM_APP_KEY, '1');
    } catch {
      // 못 적으면 '← 앱'이 첫 화면으로 새로 연다
    }
    location.href = '/admin';
  },

  /** popup.js가 관리자 권한을 확인한 뒤 부른다 */
  onAdminChecked(isAdmin) {
    AdminTab.show(isAdmin);
  },

  openTimetable(imageUrl, timetableId = null) {
    WebViewer.open(imageUrl, timetableId);
  },

  onRoute(route) {
    if (this._restoring) return;
    const path = route.view === 'channel' ? '/' + route.channelId : TAB_PATHS[Tabs.current];
    if (!this._routed) {
      this._routed = true;
      history.replaceState({ path, depth: 0 }, '', path);
      return;
    }
    const cur = history.state || {};
    if (cur.path === path && !cur.overlay) return;
    const depth = cur.depth || 0;
    // 창이 열린 채 화면을 옮기면 창 기록 자리를 새 화면이 쓴다 (안 그러면 뒤로 가기가 한 번 헛돈다)
    // 채널 → 채널(그룹 멤버 옮겨 다니기)은 쌓지 않는다 → 뒤로 가기 한 번에 목록으로
    // 목록은 맨 아래(depth 0)라 쌓지 않는다
    const lateral = route.view === 'channel' && CHANNEL_PATH.test(cur.path || '');
    if (cur.overlay || lateral || (route.view === 'picker' && depth === 0)) {
      history.replaceState({ path, depth }, '', path);
    } else {
      PageHistory.saveScroll();
      history.pushState({ path, depth: depth + 1 }, '', path);
    }
  },

  /** 채널 화면 왼쪽 위 버튼: 목록에서 들어왔으면 뒤로 가기로 돌아간다 (새 기록을 쌓지 않는다) */
  navigateUp() {
    const st = history.state || {};
    if ((st.depth || 0) > 0 && !st.overlay) {
      history.back();
      return true;
    }
    return false; // 채널 주소로 바로 들어왔다 → showPicker가 그 자리를 목록으로 바꾼다
  },

  overlayOpened(kind) {
    PageHistory.openOverlay(kind);
  },
  overlayClosed(kind) {
    PageHistory.closeOverlay(kind);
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
    Tabs.apply();
    ShareBanner.render(PendingShare.get());
    InstallCard.render().then(() => ExtensionCard.render()); // 설치 카드를 정한 뒤에
    ClipButton.render();
    Clip.autoCheck();
  },
};

// ============================================================
// 화면 기록 (뒤로 가기)
// history.state = { path, depth, overlay?, scroll?, openGroups? }
//   depth: 목록(0)에서 몇 번 들어왔나 — 0이면 그 아래는 앱 밖
//   overlay: 'sheet' | 'viewer' — 창을 열 때 기록을 하나 쌓고, 뒤로 가기는 창만 닫는다
// ============================================================

history.scrollRestoration = 'manual';

const isSheetOpen = () => document.getElementById('sheet')?.hidden === false;

const PageHistory = {
  /** 목록을 떠나기 전 스크롤 · 펼친 그룹을 지금 기록에 적어 둔다 */
  saveScroll() {
    if (!isPickerShown()) return;
    const openGroups = [...document.querySelectorAll('#pickerView .group-card.open')].map((c) => c.dataset.groupId);
    history.replaceState({ ...(history.state || {}), scroll: window.scrollY, openGroups }, '');
  },

  openOverlay(kind) {
    const st = history.state || {};
    if (st.overlay === kind) return; // 창 안에서 다른 창으로 바뀌었다
    history.pushState({ path: st.path || location.pathname, depth: st.depth || 0, overlay: kind }, '');
  },

  /** 버튼 · 바깥 누르기로 닫았으면 창 기록을 되돌린다 */
  closeOverlay(kind) {
    if (history.state?.overlay === kind) history.back();
  },

  async restorePicker(st) {
    Tabs.current = tabFromPath(location.pathname);
    await showPicker();
    for (const id of st.openGroups || []) {
      document.querySelector(`#pickerView .group-card[data-group-id="${CSS.escape(id)}"]:not(.open) .group-card-head`)?.click();
    }
    requestAnimationFrame(() => window.scrollTo(0, st.scroll || 0));
    Tabs.runPending();
  },
};

// ============================================================
// 하단 탭 — 홈(검색 · 최근 본 채널) · 그룹 · 더보기(내 계정 · 카페 글 바로 등록 · 설치 · 개인정보 · 후원)
// 선택 화면 하나를 body[data-tab]에 따라 나눠 보여 준다 (web.css). 채널 화면에서도 탭은 보인다.
// 기록: 홈 = 맨 아래(depth 0). 홈 → 다른 탭은 하나 쌓고, 다른 탭끼리는 바꿔 쓴다
//       → 홈이 아닌 탭에서 뒤로 가기 = 홈, 홈에서 뒤로 가기 = 앱 밖
// ============================================================

const TAB_PATHS = { home: '/', groups: '/groups', more: '/more' };

function tabFromPath(path) {
  const p = String(path || '').replace(/\/+$/, '');
  return p === '/groups' ? 'groups' : p === '/more' ? 'more' : 'home';
}

const Tabs = {
  current: tabFromPath(location.pathname),
  _pending: null,

  apply() {
    document.body.dataset.tab = this.current;
    document.querySelectorAll('#webTabbar [data-tab]').forEach((b) => {
      if (b.dataset.tab === this.current) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    // 그룹 탭에서는 그룹을 다 보여 준다
    if (this.current === 'groups' && !groupsExpanded) {
      groupsExpanded = true;
      if (isPickerShown()) applyPickerFilter();
    }
  },

  select(tab) {
    const st = history.state || {};
    const depth = st.depth || 0;

    // 채널 화면에서: 들어온 탭이면 뒤로 가기, 다른 탭이면 맨 아래까지 돌아간 뒤 그 탭으로
    if (isChannelShown()) {
      if (tab === this.current && depth > 0) {
        history.back();
      } else if (depth > 0) {
        this._pending = tab;
        history.go(-depth);
      } else {
        this.current = tab; // 채널 주소로 바로 들어왔다 → 그 자리를 탭 화면으로
        showPicker();
      }
      return;
    }
    if (!isPickerShown()) return;

    if (tab === this.current) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (tab === 'home') {
      if (depth > 0) {
        history.back(); // popstate가 홈을 되살린다 (스크롤까지)
        return;
      }
      history.replaceState({ path: '/', depth: 0 }, '', '/');
    } else if (this.current === 'home') {
      PageHistory.saveScroll();
      history.pushState({ path: TAB_PATHS[tab], depth: depth + 1 }, '', TAB_PATHS[tab]);
    } else {
      history.replaceState({ path: TAB_PATHS[tab], depth }, '', TAB_PATHS[tab]);
    }
    this.current = tab;
    this.apply();
    window.scrollTo(0, 0);
  },

  /** history.go(-n)으로 돌아온 뒤 가려던 탭 */
  runPending() {
    const tab = this._pending;
    this._pending = null;
    if (tab && tab !== this.current) this.select(tab);
  },

  build() {
    const bar = el('nav', 'web-tabbar');
    bar.id = 'webTabbar';
    bar.setAttribute('aria-label', '메뉴');
    const homeIcon = () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'ic');
      svg.setAttribute('viewBox', '0 0 24 24');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z');
      svg.appendChild(path);
      return svg;
    };
    for (const [tab, label, icon] of [
      ['home', '홈', homeIcon()],
      ['groups', '그룹', iconEl('i-users')],
      ['more', '더보기', iconEl('i-more')],
    ]) {
      const b = el('button', 'web-tab');
      b.type = 'button';
      b.dataset.tab = tab;
      b.append(icon, el('span', '', label));
      b.addEventListener('click', () => this.select(tab));
      bar.appendChild(b);
    }
    bar.appendChild(AdminTab.build());
    document.body.appendChild(bar);
  },
};

// ============================================================
// 관리 탭 — 관리자 권한이 확인되면 보인다. 누르면 관리자 화면(/admin)으로 넘어간다.
// 배지: 검토함에서 기다리는 일 수 (신고 · 그룹 제보 · 확인 안 한 숨김 — admin-service.js counts와 같은 기준)
// ============================================================

const ADMIN_FROM_APP_KEY = 'ctt:adminFromApp';

const AdminTab = {
  _btn: null,
  _badge: null,
  _counted: 0,

  build() {
    const b = el('button', 'web-tab web-tab-admin');
    b.type = 'button';
    b.dataset.tab = 'admin';
    b.hidden = true;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ic');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z');
    svg.appendChild(path);
    const icon = el('span', 'web-tab-icon');
    this._badge = el('span', 'web-tab-badge');
    this._badge.hidden = true;
    icon.append(svg, this._badge);
    b.append(icon, el('span', '', '관리'));
    b.addEventListener('click', () => Platform.openAdmin());
    this._btn = b;
    return b;
  },

  show(isAdmin) {
    if (!this._btn) return;
    this._btn.hidden = !isAdmin;
    document.body.classList.toggle('is-admin', !!isAdmin);
    if (isAdmin) this.refresh();
  },

  /** 검토함 배지 — 1분에 한 번까지 센다 */
  async refresh() {
    if (this._btn?.hidden || Date.now() - this._counted < 60e3) return;
    this._counted = Date.now();
    try {
      const n = await countAdminInbox();
      this._badge.textContent = n > 99 ? '99+' : String(n);
      this._badge.hidden = n === 0;
    } catch (error) {
      console.warn('관리 배지 개수 조회 실패:', error);
      this._counted = 0;
    }
  },
};

async function countAdminInbox() {
  const count = async (q) => {
    try {
      return (await q.count().get()).data().count;
    } catch {
      return (await q.get()).size;
    }
  };
  const tt = db.collection('timetables');
  const [reports, groupReports, hidden] = await Promise.all([
    count(db.collection('reports').where('st', '==', 'p')),
    count(db.collection('groupReports').where('st', '==', 'p')),
    tt.where('h', '==', true).where('r', '==', false).get(),
  ]);
  let review = 0;
  hidden.forEach((doc) => {
    if (!doc.data().hr) review++;
  });
  return reports + groupReports + review;
}

window.addEventListener('pageshow', (e) => {
  // 관리자 화면에서 처리하고 돌아왔다 → 바로 다시 센다
  if (!e.persisted) return;
  AdminTab._counted = 0;
  AdminTab.refresh();
});

function arrowBackIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M19 12H5M12 19l-7-7 7-7');
  svg.appendChild(path);
  return svg;
}

/** 더보기 탭 내용 (선택 화면 안에 둔다) */
function buildMoreSection() {
  const sec = el('div', 'web-more');
  sec.id = 'webMoreSection';

  const row = (title, desc, onClick, { href } = {}) => {
    const r = el(href ? 'a' : 'button', 'web-more-row');
    if (href) {
      r.href = href;
      r.target = '_blank';
      r.rel = 'noopener';
    } else {
      r.type = 'button';
      r.addEventListener('click', onClick);
    }
    const text = el('span', 'web-more-text');
    text.append(el('strong', '', title));
    if (desc) text.append(el('span', '', desc));
    r.append(text, iconEl('i-next'));
    r.lastChild.classList.add('chev');
    return r;
  };

  const main = el('div', 'web-more-group');
  main.append(
    row('내 계정', '이 기기의 계정 ID · 새 계정 만들기', () => document.getElementById('backupCodeLink')?.click()),
    row('카페 글 바로 등록', '크롬에서 보던 카페 글의 시간표를 북마크 하나로 등록', () => openBookmarkletSheet()),
    row('PC 확장 프로그램', '치지직 방송 화면의 시간표 버튼 · 보던 사이트에서 바로 등록', () => openExtensionSheet())
  );
  if (!isStandalone()) {
    main.append(
      row('홈 화면에 추가', '앱처럼 바로 열기', async () => {
        if (deferredInstall && !isIOS()) {
          deferredInstall.prompt();
          await deferredInstall.userChoice;
          deferredInstall = null;
        } else if (isIOS()) {
          openIOSInstallSheet();
        } else {
          showToast("브라우저 메뉴(⋮)에서 '홈 화면에 추가'를 눌러 주세요.", { duration: 3500 });
        }
      })
    );
  }
  const etc = el('div', 'web-more-group');
  etc.append(row('개인정보처리방침', '', null, { href: '/privacy.html' }), row('☕ 후원하기', '', null, { href: 'https://buymeacoffee.com/wd70' }));

  sec.append(main, etc, el('p', 'made-by', 'Made by Wd-70'));
  document.getElementById('pickerView')?.appendChild(sec);
}

// 뒤로/앞으로 가기
window.addEventListener('popstate', () => {
  const st = history.state || {};
  // 1) 열린 창이 있으면 그 창만 닫는다
  if (WebViewer.isOpen() && st.overlay !== 'viewer') {
    WebViewer.hide();
    return;
  }
  if (isSheetOpen() && st.overlay !== 'sheet') {
    Sheet.close({ fromHistory: true });
    return;
  }
  // 2) 앞으로 가기로 이미 닫힌 창의 기록에 왔다 → 창 표시를 지우고 그 화면으로 본다
  if (st.overlay) history.replaceState({ ...st, overlay: undefined }, '');

  // 3) 주소에 맞는 화면 — 이미 그 화면이면 다시 그리지 않는다
  const m = location.pathname.match(CHANNEL_PATH);
  if (m && isChannelShown() && currentChannelId === m[1].toLowerCase()) return;
  if (!m && isPickerShown()) {
    // 선택 화면 안에서 탭만 바뀌었다
    const tab = tabFromPath(location.pathname);
    if (tab !== Tabs.current) {
      Tabs.current = tab;
      Tabs.apply();
      requestAnimationFrame(() => window.scrollTo(0, st.scroll || 0));
    }
    Tabs.runPending();
    return;
  }
  Platform._restoring = true;
  try {
    if (m) openChannel(m[1].toLowerCase(), { keepWeek: true });
    else PageHistory.restorePicker(st);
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
    if (canInstallExtension()) return; // PC 크롬 계열: 확장 안내 카드가 대신 나온다
    if (!deferredInstall && !isIOS()) return;
    if ((await AppStorage.get(INSTALL_DISMISS_KEY))[INSTALL_DISMISS_KEY]) return;
    if (seq !== this._seq) return;
    this.remove();
    ExtensionCard.remove(); // 휴대폰: 설치 카드가 먼저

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
    close.addEventListener('click', async () => {
      await AppStorage.set({ [INSTALL_DISMISS_KEY]: true });
      this.remove();
      ExtensionCard.render(); // 휴대폰: 설치 카드를 닫으면 그 자리에 확장 안내
    });
    card.append(mark, text, go, close);
    document.getElementById('pickerView')?.appendChild(card);
  },
};

// ============================================================
// 확장 프로그램 안내 — 웹으로만 알게 된 사람에게 PC 확장을 알린다
// - 더보기 'PC 확장 프로그램' → 안내 시트 (PC: 스토어에서 설치 / 휴대폰: 링크를 PC로 보내기)
// - 홈 카드 (닫으면 다시 안 나온다). 확장이 이미 깔려 있는지는 웹에서 알 수 없어 닫기로 정한다
//   - PC 크롬 · 엣지 · 웨일 등: '홈 화면에 추가' 카드 대신 이 카드
//   - 휴대폰: PC용이 있다는 것만 알린다. '홈 화면에 추가' 카드가 먼저 — 그 카드가 없을 때만(설치했거나 닫았을 때) 나온다
// ============================================================

const EXTENSION_STORE_URL = 'https://chromewebstore.google.com/detail/fdgbmhjmbnkjglcmadmplknciafcakah';
const EXT_CARD_DISMISS_KEY = 'extensionCardDismissed';

const isMobileDevice = () => isIOS() || /android|mobile/i.test(navigator.userAgent);
/** 크롬 웹 스토어 확장을 설치할 수 있는 브라우저 (크롬 · 엣지 · 웨일 · 오페라 등 PC) */
const canInstallExtension = () => !isMobileDevice() && /Chrome\//.test(navigator.userAgent);

function puzzleIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute(
    'd',
    'M19.44 7.85c-.05.32.06.65.29.88l1.57 1.57a2.4 2.4 0 0 1 0 3.4l-1.61 1.62a.98.98 0 0 1-.84.27c-.47-.07-.8-.48-.97-.92a2.5 2.5 0 1 0-3.21 3.21c.45.17.85.5.92.97a.98.98 0 0 1-.27.84l-1.61 1.61a2.4 2.4 0 0 1-3.41 0l-1.57-1.57a1.03 1.03 0 0 0-.87-.29c-.5.07-.84.5-1.02.97a2.5 2.5 0 1 1-3.24-3.24c.47-.18.9-.53.97-1.02a1.03 1.03 0 0 0-.29-.87L2.7 13.7a2.4 2.4 0 0 1 0-3.4l1.53-1.53c.24-.24.58-.35.91-.3.52.08.88.53 1.08 1.01a2.5 2.5 0 1 0 3.26-3.26c-.48-.2-.93-.56-1.01-1.07-.05-.34.06-.68.3-.92l1.53-1.53a2.4 2.4 0 0 1 3.4 0l1.57 1.57c.23.23.56.34.88.29.49-.07.84-.5 1.02-.97a2.5 2.5 0 1 1 3.24 3.24c-.47.18-.9.53-.97 1.02Z'
  );
  svg.appendChild(path);
  return svg;
}

function openExtensionSheet() {
  const pc = canInstallExtension();
  const body = el('div', 'web-ext');
  body.appendChild(
    el('p', 'web-ext-lead', 'PC 크롬 · 엣지 · 웨일에 설치하는 확장 프로그램이에요. 이 웹과 같은 시간표를 쓰고, PC에서 더 편한 기능이 있어요.')
  );
  const list = el('ul', 'web-ext-list');
  for (const [title, desc] of [
    ['방송 화면에 시간표 버튼', '치지직 라이브 화면에 생기는 버튼으로 이번 주 시간표를 바로 크게'],
    ['지금 보는 채널을 알아서', '채널 · 라이브 · 다시보기 화면에서 확장 아이콘을 누르면 그 채널 시간표가 바로 열려요. 다시보기는 방송한 주로'],
    ['보던 사이트에서 바로 등록', '카페 · X · 블로그의 시간표 이미지를 Alt+클릭이나 우클릭으로'],
  ]) {
    const li = el('li');
    li.append(el('strong', '', title), el('span', '', desc));
    list.appendChild(li);
  }
  body.appendChild(list);

  const actions = el('div', 'web-ext-actions');
  const store = el('a', pc ? 'btn btn-accent' : 'btn btn-ghost', pc ? 'Chrome 웹 스토어에서 설치' : '스토어 페이지 보기');
  store.href = EXTENSION_STORE_URL;
  store.target = '_blank';
  store.rel = 'noopener';
  if (pc) {
    actions.appendChild(store);
  } else {
    // 휴대폰 브라우저에는 확장을 설치할 수 없다 → PC로 링크 보내기
    const send = el('button', 'btn btn-accent', navigator.share ? 'PC로 링크 보내기' : '링크 복사');
    send.type = 'button';
    send.addEventListener('click', async () => {
      if (navigator.share) {
        try {
          await navigator.share({ title: '치지직 시간표 확장 프로그램', url: EXTENSION_STORE_URL });
          return;
        } catch (error) {
          if (error?.name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard.writeText(EXTENSION_STORE_URL);
        showToast('링크를 복사했어요. PC에서 열어 주세요.');
      } catch {
        showToast(EXTENSION_STORE_URL, { duration: 6000 });
      }
    });
    actions.append(send, store);
    body.appendChild(el('p', 'web-ext-note', '휴대폰 브라우저에는 설치할 수 없어요. 링크를 PC로 보내 열어 주세요.'));
  }
  body.appendChild(actions);
  body.appendChild(el('p', 'web-ext-note', '확장과 이 웹은 기기마다 계정이 따로라, 최근 본 채널은 옮겨지지 않아요.'));
  Sheet.open('PC 확장 프로그램', body);
}

const ExtensionCard = {
  remove() {
    document.getElementById('webExtCard')?.remove();
  },
  async render() {
    this.remove();
    if (document.getElementById('pickerView')?.hidden) return;
    const pc = canInstallExtension();
    if (!pc && (isMobileDevice() ? document.getElementById('webInstallCard') : true)) return; // 휴대폰은 설치 카드가 먼저, PC 사파리 등은 안 띄움
    if ((await AppStorage.get(EXT_CARD_DISMISS_KEY))[EXT_CARD_DISMISS_KEY]) return;
    this.remove();
    if (!pc && document.getElementById('webInstallCard')) return;

    const card = el('div', 'web-install web-ext-card');
    card.id = 'webExtCard';
    const mark = el('span', 'web-install-mark');
    mark.appendChild(puzzleIcon());
    const text = el('div', 'web-install-text');
    text.append(
      el('strong', '', pc ? 'PC에서는 확장 프로그램으로 더 편하게' : 'PC에서 쓰는 확장 프로그램도 있어요'),
      el('span', '', '치지직 방송 화면의 시간표 버튼 · 보던 사이트에서 바로 등록')
    );
    const go = el('button', 'btn btn-accent btn-sm', '알아보기');
    go.type = 'button';
    go.addEventListener('click', () => openExtensionSheet());
    const close = el('button', 'icon-btn icon-btn-sm');
    close.type = 'button';
    close.title = '닫기';
    close.appendChild(iconEl('i-x'));
    close.addEventListener('click', () => {
      AppStorage.set({ [EXT_CARD_DISMISS_KEY]: true });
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
  const app = isStandalone(); // 홈 화면에 설치한 앱 안: 브라우저 메뉴 · 북마크가 없다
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
      app
        ? ['크롬 앱을 따로 열고 아무 페이지(예: naver.com)에서 ', '⋮ 메뉴 → ☆', '를 눌러 북마크해요. 이 앱 안에서는 북마크를 만들 수 없어요.']
        : ['이 페이지에서 ', '⋮ 메뉴 → ☆', '를 눌러 북마크해요.'],
      ['아래에 잠깐 뜨는 ', '수정', '을 눌러요. (놓쳤으면 ⋮ → 북마크에서 방금 만든 것을 길게 눌러 수정)'],
      ['이름은 ', '시간표등록', ', URL 칸은 모두 지우고 복사한 코드를 붙여 넣어요.'],
    ],
    use: [
      ['크롬에서 카페 글을 열어요. 카페 앱이면 ', '⋮ → 다른 브라우저로 열기', '.'],
      ['주소창을 누르고 ', '시간표등록', '을 쳐요.'],
      ['★ 표시가 붙은 ', '북마크 줄', '을 눌러요. 엔터를 치면 검색이 되니 꼭 목록에서 눌러 주세요.'],
    ],
    makeNote: '코드는 꼭 북마크의 URL 칸에 넣어 주세요. 주소창에 바로 붙여 넣으면 크롬이 검색어로 바꿔 버려요.',
    useNote: '북마크 목록(⋮ → 북마크)에서 누르면 실행되지 않아요. 꼭 주소창에서 이름을 쳐서 눌러 주세요.',
  };
  const iphone = {
    make: [
      app
        ? ['사파리를 따로 열고 아무 페이지에서 ', '공유 → 책갈피 추가', '로 저장해요. 이 앱 안에서는 책갈피를 만들 수 없어요.']
        : ['이 페이지에서 ', '공유 → 책갈피 추가', '로 저장해요.'],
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
  if (mine.makeNote) body.appendChild(el('p', 'web-steps-note', mine.makeNote));
  body.append(el('h3', 'web-bm-h', '3. 등록할 때'), stepList(mine.use));
  if (mine.useNote) body.appendChild(el('p', 'web-steps-note', mine.useNote));
  if (!ios) {
    body.appendChild(
      el('p', 'web-steps-note', "삼성 인터넷에서는 북마클릿이 실행되지 않아요. 크롬으로 열거나, 시간표 이미지를 길게 눌러 '이미지 주소 복사'한 뒤 이 앱을 열어 주세요. 멤버 공개 글도 돼요.")
    );
  }
  const done = app
    ? ios
      ? '사파리 탭에 치지직 시간표가 열리고 글의 이미지가 골라져 있어요. 사파리와 홈 화면 앱은 계정 · 최근 본 채널이 따로예요.'
      : '설치한 앱이 아니라 크롬 탭에 치지직 시간표가 열리고, 글의 이미지가 골라져 있어요. 계정 · 최근 본 채널은 앱과 같아요.'
    : '글의 이미지를 골라 놓은 채로 이 화면이 열려요.';
  body.appendChild(el('p', 'web-steps-note', done + ' 채널을 고르고 주차를 확인해 등록하면 끝이에요. 네이버 로그인 정보는 어디로도 보내지 않아요.'));

  const other = document.createElement('details');
  other.className = 'web-bm-other';
  other.appendChild(el('summary', '', ios ? '안드로이드 크롬이면' : '아이폰 사파리면'));
  const o = ios ? android : iphone;
  other.append(el('h3', 'web-bm-h', '북마크 만들기'), stepList(o.make), el('h3', 'web-bm-h', '등록할 때'), stepList(o.use));
  body.appendChild(other);

  Sheet.open('카페 글 바로 등록', body);
}

// ============================================================
// 시간표 전체화면 뷰어 (사진 앱처럼)
// - 처음엔 화면 안에 다 보이게. 두 번 탭하면 화면을 남김없이 채우는 크기로 (탭한 곳 중심)
//   가로로 긴 이미지는 높이에, 세로로 긴 이미지는 너비에 맞는다. 다시 두 번 탭하면 전체 보기
// - 한 손가락으로 끌어서 옮기기(놓으면 관성), 두 손가락으로 벌려 더 크게 · 오므려 작게 (채우는 크기의 4배까지)
// - 확대 · 이동은 뷰어가 직접 한다 (touch-action: none). 브라우저 확대는 고정된 화면 위에서
//   닿지 않는 곳이 생기고 스크롤과 엉킨다
// - PC: 마우스로 끌기, 휠로 확대 · 축소, 더블클릭
// - 뒤로 가기로 닫힌다
// ============================================================

const WebViewer = (() => {
  const MAX_ZOOM = 4; // 화면을 채우는 크기의 몇 배까지
  const SIDE = 8; // 전체 보기일 때 좌우 여백
  let root = null;
  let stage = null;
  let img = null;
  let hint = null;
  let open = false;

  // 지금 배율과 위치 (이미지 왼쪽 위가 화면의 tx, ty)
  let s = 1;
  let tx = 0;
  let ty = 0;
  let W = 0;
  let H = 0;
  let NW = 0;
  let NH = 0;

  const pointers = new Map(); // pointerId → { x, y }
  let gesture = null;
  let lastTap = null;
  let tapTimer = 0;
  let flingRaf = 0;

  const ready = () => NW > 0 && W > 0;
  const fitScale = () => Math.min((W - SIDE * 2) / NW, H / NH);
  const fillScale = () => Math.max(W / NW, H / NH);
  const maxScale = () => Math.max(fillScale() * MAX_ZOOM, fitScale() * 2);
  const isZoomed = () => ready() && s > fitScale() * 1.02;

  function build() {
    root = document.createElement('div');
    root.className = 'web-viewer';
    root.hidden = true;
    root.innerHTML = `
      <div class="wv-stage"><img class="wv-img" alt="시간표" referrerpolicy="no-referrer" draggable="false" /></div>
      <div class="wv-bar">
        <span class="wv-hint"></span>
        <a class="wv-btn wv-orig" target="_blank" rel="noopener noreferrer">원본</a>
        <button class="wv-btn wv-close" type="button" aria-label="닫기"><svg class="ic"><use href="#i-x" /></svg></button>
      </div>`;
    document.body.appendChild(root);
    stage = root.querySelector('.wv-stage');
    img = root.querySelector('.wv-img');
    hint = root.querySelector('.wv-hint');
    root.querySelector('.wv-close').addEventListener('click', close);

    img.addEventListener('load', onLoad);
    stage.addEventListener('pointerdown', onDown);
    stage.addEventListener('pointermove', onMove);
    stage.addEventListener('pointerup', onUp);
    stage.addEventListener('pointercancel', onUp);
    stage.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', () => {
      if (!open || !ready()) return;
      const zoomed = isZoomed();
      measure();
      if (!zoomed) s = fitScale();
      clamp();
      render(false);
    });
    if (typeof guardTimetableImage === 'function') {
      guardTimetableImage(img, { mode: 'block', detail: () => '원본이 지워졌거나 주소가 바뀌었을 수 있어요.' });
    }
  }

  function measure() {
    W = stage.clientWidth;
    H = stage.clientHeight;
    NW = img.naturalWidth;
    NH = img.naturalHeight;
  }

  /** 화면보다 작은 쪽은 가운데, 큰 쪽은 가장자리에 빈틈이 생기지 않게 */
  function clampAxis(t, len, view) {
    if (len <= view) return (view - len) / 2;
    return Math.min(0, Math.max(view - len, t));
  }

  function clamp() {
    s = Math.min(maxScale(), Math.max(fitScale(), s));
    tx = clampAxis(tx, NW * s, W);
    ty = clampAxis(ty, NH * s, H);
  }

  let layoutS = 0; // width/height에 반영해 둔 배율
  let settleTimer = 0;

  /**
   * 멈춰 있을 때 크기는 width/height로 (transform scale로 키우면 흐려질 수 있다), 위치는 translate로.
   * 애니메이션(두 번 탭 · 놓았을 때 되돌아가기)은 크기를 그대로 둔 채 transform 하나로만 움직이고
   * 끝나면 실제 크기로 바꾼다 — width/height까지 함께 움직이면 크기와 위치가 따로 그려져 잔상이 남는다.
   */
  function render(animate) {
    clearTimeout(settleTimer);
    if (animate && layoutS > 0) {
      img.classList.add('is-animating');
      img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${s / layoutS})`;
      settleTimer = setTimeout(settle, 250);
    } else {
      settle();
    }
    const zoomed = isZoomed();
    root.classList.toggle('is-zoomed', zoomed);
    hint.textContent = zoomed ? '끌어서 옮겨 보기 · 두 번 탭하면 전체' : '두 번 탭하거나 벌려서 크게';
  }

  function settle() {
    clearTimeout(settleTimer);
    img.classList.remove('is-animating');
    layoutS = s;
    img.style.width = `${NW * s}px`;
    img.style.height = `${NH * s}px`;
    img.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
  }

  /** (cx, cy) 화면 자리에 있는 이미지 지점을 그 자리에 둔 채 배율을 바꾼다 */
  function zoomAt(next, cx, cy, animate) {
    const px = (cx - tx) / s;
    const py = (cy - ty) / s;
    s = Math.min(maxScale(), Math.max(fitScale(), next));
    tx = cx - px * s;
    ty = cy - py * s;
    clamp();
    render(animate);
  }

  function toFit(animate) {
    s = fitScale();
    clamp();
    render(animate);
  }

  function onLoad() {
    if (!open) return;
    measure();
    toFit(false);
    img.classList.add('is-ready');
  }

  const local = (e) => {
    const r = stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function stopFling() {
    cancelAnimationFrame(flingRaf);
    flingRaf = 0;
  }

  function startPinch() {
    const [a, b] = [...pointers.values()];
    gesture = {
      kind: 'pinch',
      d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      mx: (a.x + b.x) / 2,
      my: (a.y + b.y) / 2,
      s0: s,
      tx0: tx,
      ty0: ty,
    };
  }

  function startPan(p, time) {
    gesture = { kind: 'pan', x: p.x, y: p.y, tx0: tx, ty0: ty, t0: time, moved: 0, samples: [{ x: p.x, y: p.y, t: time }] };
  }

  function onDown(e) {
    if (!ready() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    stopFling();
    if (img.classList.contains('is-animating')) settle(); // 움직이는 중에 잡으면 끝 모습에서 이어서
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      // 이미 끝난 포인터
    }
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 1) startPan(local(e), e.timeStamp);
    else if (pointers.size === 2) startPinch();
  }

  function onMove(e) {
    if (!pointers.has(e.pointerId) || !gesture) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (gesture.kind === 'pinch' && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const g = gesture;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      // 손가락 사이 지점이 이미지의 같은 곳을 잡고 따라오게 (조금은 전체 크기보다 작게 오므려진다 → 놓으면 돌아간다)
      const px = (g.mx - g.tx0) / g.s0;
      const py = (g.my - g.ty0) / g.s0;
      s = Math.min(maxScale() * 1.15, Math.max(fitScale() * 0.75, (g.s0 * d) / g.d0));
      tx = mx - px * s;
      ty = my - py * s;
      render(false);
    } else if (gesture.kind === 'pan') {
      const g = gesture;
      g.moved = Math.max(g.moved, Math.hypot(p.x - g.x, p.y - g.y));
      tx = g.tx0 + (p.x - g.x);
      ty = g.ty0 + (p.y - g.y);
      tx = clampAxis(tx, NW * s, W);
      ty = clampAxis(ty, NH * s, H);
      g.samples.push({ x: p.x, y: p.y, t: e.timeStamp });
      if (g.samples.length > 5) g.samples.shift();
      render(false);
    }
  }

  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    const p = local(e);
    pointers.delete(e.pointerId);
    const g = gesture;
    if (!g) return;
    if (g.kind === 'pinch') {
      if (pointers.size === 1) {
        // 한 손가락만 남았다 → 그 손가락으로 이어서 옮기기 (탭으로 치지 않는다)
        startPan([...pointers.values()][0], e.timeStamp);
        gesture.moved = Infinity;
      } else if (pointers.size === 0) {
        gesture = null;
        clamp();
        render(true);
      }
      return;
    }
    if (pointers.size > 0) return;
    gesture = null;
    // 오므려서 전체 크기보다 작아졌으면(또는 너무 커졌으면) 손을 떼는 대로 돌아간다
    if (s < fitScale() || s > maxScale()) {
      clamp();
      render(true);
      return;
    }
    if (e.type === 'pointercancel') return;
    if (g.moved < 10 && e.timeStamp - g.t0 < 350) onTap(p, e.timeStamp);
    else fling(g.samples, e.timeStamp);
  }

  function onTap(p, time) {
    if (lastTap && time - lastTap.t < 320 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 40) {
      clearTimeout(tapTimer);
      lastTap = null;
      if (isZoomed()) toFit(true);
      else {
        // 화면과 비율이 거의 같은 이미지는 채워도 그대로라 두 배로
        const target = fillScale() > fitScale() * 1.15 ? fillScale() : fitScale() * 2;
        zoomAt(target, p.x, p.y, true);
      }
      return;
    }
    lastTap = { x: p.x, y: p.y, t: time };
    // 전체 보기에서 이미지 바깥을 한 번 탭하면 닫는다 (두 번 탭일 수 있어 잠깐 기다린다)
    const outside = p.x < tx || p.x > tx + NW * s || p.y < ty || p.y > ty + NH * s;
    if (outside && !isZoomed()) {
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => {
        if (lastTap && lastTap.t === time) close();
      }, 330);
    }
  }

  /** 놓을 때 속도로 조금 더 미끄러진다 */
  function fling(samples, time) {
    const first = samples.find((q) => time - q.t < 100) || samples[0];
    const last = samples[samples.length - 1];
    const dt = Math.max(16, last.t - first.t);
    let vx = (last.x - first.x) / dt;
    let vy = (last.y - first.y) / dt;
    if (Math.hypot(vx, vy) < 0.15 || time - last.t > 80) return;
    let prev = performance.now();
    const step = (now) => {
      const d = Math.min(48, now - prev);
      prev = now;
      const ox = tx;
      const oy = ty;
      tx = clampAxis(tx + vx * d, NW * s, W);
      ty = clampAxis(ty + vy * d, NH * s, H);
      if (tx === ox) vx = 0;
      if (ty === oy) vy = 0;
      render(false);
      const k = Math.pow(0.94, d / 16);
      vx *= k;
      vy *= k;
      flingRaf = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    flingRaf = requestAnimationFrame(step);
  }

  function onWheel(e) {
    if (!ready()) return;
    e.preventDefault();
    stopFling();
    const p = local(e);
    zoomAt(s * Math.exp(-e.deltaY * 0.0015), p.x, p.y, false);
  }

  function show(imageUrl) {
    if (!root) build();
    stopFling();
    pointers.clear();
    gesture = null;
    lastTap = null;
    NW = 0;
    layoutS = 0;
    clearTimeout(settleTimer);
    img.classList.remove('is-ready', 'is-animating');
    img.removeAttribute('style');
    root.classList.remove('is-zoomed');
    hint.textContent = '';
    root.querySelector('.wv-orig').href = imageUrl;
    root.hidden = false;
    document.documentElement.classList.add('wv-lock');
    open = true;
    if (img.getAttribute('src') === imageUrl && img.complete && img.naturalWidth) onLoad(); // 같은 이미지를 다시 열었다 (load가 다시 오지 않는다)
    else img.src = imageUrl;
  }

  function hide() {
    if (!root) return;
    stopFling();
    clearTimeout(tapTimer);
    pointers.clear();
    gesture = null;
    root.hidden = true;
    document.documentElement.classList.remove('wv-lock');
    open = false;
  }

  function close() {
    // 열 때 쌓은 기록을 되돌린다 → popstate에서 hide
    if (history.state?.overlay === 'viewer') history.back();
    else hide();
  }

  return {
    open(imageUrl, timetableId) {
      show(imageUrl);
      PageHistory.openOverlay('viewer');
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
  Tabs.build();
  buildMoreSection();
  Tabs.apply();
  // 채널 화면 왼쪽 위: 하단 탭이 있는 웹에서는 '목록 보기'(네모 4개)보다 '뒤로'(←)가 맞다 (확장은 그대로)
  const up = document.getElementById('backToPickerBtn');
  if (up) {
    up.title = '뒤로';
    up.setAttribute('aria-label', '뒤로');
    up.querySelector('svg')?.replaceWith(arrowBackIcon());
  }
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
