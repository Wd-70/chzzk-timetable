// 실행 환경별 연결점 — 모바일 웹앱판. (확장판은 저장소 루트의 platform.js)
//
// 웹앱은 확장 팝업의 화면과 코드(popup.html · popup.js · popup-sheets.js …)를 그대로 쓰고,
// 환경마다 다른 부분만 여기서 정의한다.
//   - 치지직 API: 브라우저에서 직접 부르면 CORS로 막혀서, 같은 도메인의 중계 함수(/api/chzzk/…)로
//   - 저장소: localStorage (chrome.storage.local과 같은 모양으로 감쌈)
//   - 주소: /{채널ID} · /live/{채널ID} · /video/{번호} — 치지직 주소에서 도메인만 바꿔도 열린다
//   - 공유받기: /share (설치한 앱에 카페 · X에서 공유) · 선택 화면에 주소 붙여 넣기
//     → 글 주소면 /api/resolve로 이미지를 찾고, 고른 채널의 등록 칸에 넣어 준다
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
        patch = { status: 'failed', message: body.message || '글에서 이미지를 찾지 못했어요.' };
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
  setUploadOpen(true);
  input.value = pending.image;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('uploadSection')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const more = (pending.images?.length || 1) > 1 && resolved ? ` (글의 이미지 ${pending.images.length}장 중 첫 장)` : '';
  showToast(`이미지를 넣어 두었어요${more}. 주차를 확인하고 등록하세요.`, { duration: 4000 });
}

// /share로 들어왔으면 지금 한 번만 읽어 둔다 (주소는 곧 / 또는 /채널ID로 바뀐다)
const sharedOnLoad = location.pathname.replace(/\/+$/, '') === '/share' ? parseShare(new URLSearchParams(location.search)) : null;
if (sharedOnLoad && (sharedOnLoad.image || (sharedOnLoad.page && !sharedOnLoad.chzzk))) {
  ShareFlow.start(sharedOnLoad, { quiet: true });
}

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
      // 글에 치지직 채널 링크가 있으면 그 채널로 바로
      const channelId = pending.channels?.[0];
      if (channelId) {
        const go = el('button', 'btn btn-accent btn-sm web-banner-go', '글에 있는 채널에 등록');
        go.type = 'button';
        go.addEventListener('click', () => openChannel(channelId));
        text.appendChild(go);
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
      const open = el('a', 'web-banner-link', '글 열기');
      open.href = pending.page;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      text.appendChild(open);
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
