// 웹앱 공용 연결점 — 앱 화면(index.html)과 관리자 화면(admin.html)이 함께 쓴다.
//   - 치지직 API: 브라우저에서 직접 부르면 CORS로 막혀서, 같은 도메인의 중계 함수(/api/chzzk/…)로
//   - 저장소: localStorage (chrome.storage.local과 같은 모양으로 감쌈)
// 앱 화면 전용 동작(Platform · 하단 탭 · 공유받기 …)은 platform.js, 관리자 화면 전용은 admin-web.js.
// 공용 모듈(firebase-service.js · channel-search.js)보다 먼저 불러와야 한다.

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
