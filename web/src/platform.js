// 실행 환경별 연결점 — 모바일 웹앱판. (확장판은 저장소 루트의 platform.js)
//
// 웹앱은 확장 팝업의 화면과 코드(popup.html · popup.js · popup-sheets.js …)를 그대로 쓰고,
// 환경마다 다른 부분만 여기서 정의한다.
//   - 치지직 API: 브라우저에서 직접 부르면 CORS로 막혀서, 같은 도메인의 중계 함수(/api/chzzk/…)로
//   - 저장소: localStorage (chrome.storage.local과 같은 모양으로 감쌈)
//   - 주소: /{채널ID} · /live/{채널ID} · /video/{번호} — 치지직 주소에서 도메인만 바꿔도 열린다
//
// 공용 모듈보다 먼저 불러와야 한다. (뷰어 등 화면 코드는 함수 안에서만 DOM을 만진다)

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

const Platform = {
  kind: 'web',
  _routed: false, // 첫 화면은 주소를 바꾸지 않고 정리만(replace)
  _restoring: false, // 뒤로 가기로 화면을 되돌리는 중에는 기록을 쌓지 않는다

  /** 페이지 주소를 치지직 주소 모양으로 (popup.js가 채널 · 다시보기를 판별) */
  async currentPageUrl() {
    const path = location.pathname;
    if (CHANNEL_PATH.test(path) || VIDEO_PATH.test(path)) return CHZZK_ORIGIN + path;
    // 공유하기로 들어온 치지직 링크 (/?url=…)
    const shared = new URLSearchParams(location.search).get('url') || '';
    if (shared.includes('chzzk.naver.com')) return shared;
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

// 웹에서만 보이는 안내
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.web-only').forEach((el) => (el.hidden = false));
});
