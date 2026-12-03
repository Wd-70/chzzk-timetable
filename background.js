// 백그라운드 서비스 워커
// 단일화된 시간표 열기 흐름의 게이트웨이 (Application + Infrastructure)
//
// 책임:
// - Firebase 익명 인증 + Firestore 호출
// - 조회수 증가 정책(10분 throttle) 적용
// - 라이브 화면 인젝션 버튼용 top 시간표 조회
//
// 메시지 API:
// - { action: 'incrementViewCount', timetableId } → { counted: bool }
// - { action: 'getTopTimetable', channelId, weekStart, weekEnd } → { timetable | null }
// - { action: 'uploadExternal', channelId, imageUrl, weekStart, weekEnd } → { success: bool, id?, error? }
// - { action: 'refreshUploadedChannels' } → { channelIds: string[] }
// - { action: 'getWeekTimetableChannels', channelIds, weekStart } → { channels: string[] }
// - { action: 'registerExternalUpload' } → { ok: bool, error? }
// - { action: 'unregisterExternalUpload' } → { ok: bool, error? }
// - { action: 'fetchImageDataUrl', url } → { dataUrl | null, error? }
// - { action: 'fetchChannelBasic', channelId } → { id, name, imageUrl | null }
// - { action: 'warmup' } → { ok } (등록 창을 열 것 같을 때 미리 깨워 인증까지 준비)
// - { action: 'searchChannels', keyword, size } → { channels: SearchedChannel[] }

importScripts(
  "firebase-sdk/firebase-app-compat.js",
  "firebase-sdk/firebase-auth-compat.js",
  "firebase-sdk/firebase-firestore-compat.js",
  // 외부 사이트 등록 창의 채널 이름 검색을 중계한다 (페이지에서는 치지직 API가 CORS로 막힘)
  "platform.js",
  "channel-search.js",
  // 이번 주 현황 (meta/status) — 라이브 화면 버튼 · 등록 창 표시를 문서 한 건으로
  "timetable-status.js"
);

// Firebase 초기화 (service worker 전용 — enablePersistence 사용 안 함)
const firebaseConfig = {
  apiKey: "AIzaSyAZrgXVUDvZghVkKfycA0PDAte8Eb99hos",
  authDomain: "chzzk-timetable.firebaseapp.com",
  projectId: "chzzk-timetable",
  storageBucket: "chzzk-timetable.firebasestorage.app",
  messagingSenderId: "32263037548",
  appId: "1:32263037548:web:b979a7d793433297e1ae49",
  measurementId: "G-2PK28C55KD",
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

// 익명 인증 (한 번만, 결과 캐시)
let authPromise = null;
function ensureAuth() {
  if (!authPromise) {
    authPromise = (async () => {
      if (auth.currentUser) return auth.currentUser;
      const cred = await auth.signInAnonymously();
      return cred.user;
    })().catch((err) => {
      authPromise = null; // 실패시 재시도 가능
      throw err;
    });
  }
  return authPromise;
}

// ============================================================
// 도메인 정책 (순수 함수 — Firebase에 의존하지 않음)
// ============================================================

const VIEW_COUNT_THROTTLE_MS = 10 * 60 * 1000;

/**
 * 조회수 카운트 가능 여부 정책
 * @param {number|null} lastViewedAt
 * @param {number} now
 */
function canCountView(lastViewedAt, now = Date.now()) {
  return !lastViewedAt || now - lastViewedAt >= VIEW_COUNT_THROTTLE_MS;
}

/**
 * 이번 주 월요일~일요일 compact 형식 반환
 */
function getCurrentWeekCompact(now = new Date()) {
  const day = now.getDay(); // 0=일,1=월...
  const diffToMon = day === 0 ? -6 : 1 - day;
  const monday = new Date(now);
  monday.setDate(now.getDate() + diffToMon);
  monday.setHours(0, 0, 0, 0);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const fmt = (d) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
      d.getDate()
    ).padStart(2, "0")}`;
  return { weekStart: fmt(monday), weekEnd: fmt(sunday) };
}

/**
 * 시간표가 사용자에게 보여져야 하는가?
 * - 삭제(r) / 자동숨김(h) 아님
 * - 자동 숨김 규칙: dislikes > likes + 5
 */
function isTimetableVisible(t) {
  if (t.r) return false;
  if (t.h) return false;
  const likes = t.l || 0;
  const dislikes = t.d || 0;
  if (dislikes > likes + 5) return false;
  return true;
}

// ============================================================
// Repository (Firestore 호출 응집)
// ============================================================

const TimetableRepo = {
  async incrementViewCount(timetableId) {
    await ensureAuth();
    await db
      .collection("timetables")
      .doc(timetableId)
      .update({
        vc: firebase.firestore.FieldValue.increment(1),
      });
  },

  async getTopVisibleByChannelAndWeek(channelId, weekStart, weekEnd) {
    await ensureAuth();
    // Firestore 보안 규칙이 h==false && r==false를 요구하므로
    // 쿼리에 명시적으로 포함해야 한다 (규칙 기반 쿼리 검증)
    const snapshot = await db
      .collection("timetables")
      .where("ch", "==", channelId)
      .where("ws", "==", weekStart)
      .where("we", "==", weekEnd)
      .where("h", "==", false)
      .where("r", "==", false)
      .get();

    const candidates = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter(isTimetableVisible)
      .sort((a, b) => (b.l || 0) - (a.l || 0));

    return candidates[0] || null;
  },

  // 주어진 채널들 중, 해당 주차에 visible 시간표가 1건 이상 있는 채널 목록.
  // Firestore 'in'은 한 번에 최대 10개라 청크로 나눠 조회.
  async getChannelsWithTimetableForWeek(channelIds, weekStart) {
    await ensureAuth();
    const found = new Set();
    // 'in'은 10개까지라 나눠 묻되, 차례로 기다리지 않고 한꺼번에 보낸다
    const chunks = [];
    for (let i = 0; i < channelIds.length; i += 10) chunks.push(channelIds.slice(i, i + 10));
    const snapshots = await Promise.all(
      chunks.map((chunk) =>
        db
          .collection("timetables")
          .where("ch", "in", chunk)
          .where("ws", "==", weekStart)
          .where("h", "==", false)
          .where("r", "==", false)
          .get()
      )
    );
    for (const snapshot of snapshots) {
      snapshot.forEach((doc) => {
        const t = { id: doc.id, ...doc.data() };
        if (t.ch && isTimetableVisible(t)) found.add(t.ch);
      });
    }
    return Array.from(found);
  },
};

// ============================================================
// UseCases
// ============================================================

/**
 * 조회수 증가 UseCase
 * - 10분 throttle 정책 적용
 * - throttle 상태는 chrome.storage.local에서 관리 (단일 진실 출처)
 */
async function incrementViewCountUseCase(timetableId) {
  if (!timetableId) return { counted: false, reason: "no-id" };

  const key = `view_${timetableId}`;
  const stored = await chrome.storage.local.get(key);
  const lastViewedAt = stored[key] || null;
  const now = Date.now();

  if (!canCountView(lastViewedAt, now)) {
    console.log("⏱️ 10분 이내 중복 조회 - 카운트 안 함");
    return { counted: false, reason: "throttled" };
  }

  try {
    await TimetableRepo.incrementViewCount(timetableId);
    await chrome.storage.local.set({ [key]: now });
    console.log("👁️ 조회수 증가:", timetableId);
    return { counted: true };
  } catch (error) {
    console.error("❌ 조회수 증가 실패:", error);
    return { counted: false, reason: "error", error: error.message };
  }
}

/**
 * 외부 사이트(Alt+Click)에서 시간표 업로드
 * - 이미지 URL의 query/fragment 제거 (popup의 업로드 정책과 동일)
 * - Firestore 보안 규칙은 인증만 요구
 */
function normalizeImageUrl(url) {
  return String(url).split("?")[0].split("#")[0];
}

async function uploadExternalTimetableUseCase({
  channelId,
  imageUrl,
  weekStart,
  weekEnd,
}) {
  if (!channelId || !imageUrl || !weekStart || !weekEnd) {
    return { success: false, error: "missing-params" };
  }
  // firestore.rules의 isValidImageUrl과 같은 조건 — 서버 거부(권한 오류) 전에 알아듣기 쉽게 안내
  const img = normalizeImageUrl(imageUrl);
  if (!/^https:\/\/[^ "<>]+$/.test(img) || img.length > 2048) {
    return { success: false, error: "https 주소의 이미지만 등록할 수 있어요" };
  }
  try {
    const user = await ensureAuth();
    const docRef = await db.collection("timetables").add({
      ch: channelId,
      img: normalizeImageUrl(imageUrl),
      ws: weekStart,
      we: weekEnd,
      uid: user.uid,
      at: Date.now(),
      l: 0,
      d: 0,
      h: false,
      r: false,
      vc: 0,
    });
    // 본인 디바이스의 빈 캐시(있다면)를 비워 popup이 즉시 새로 조회하도록
    await chrome.storage.local
      .remove(`timetables_${channelId}_${weekStart}`)
      .catch(() => {});
    // 이번 주 현황 +1 (다른 기기들이 문서 한 건으로 새 시간표를 안다) · 라이브 버튼 보관본 지우기
    await TimetableStatus.bump(channelId, weekStart, +1);
    const top = (await chrome.storage.local.get(TOP_CACHE_KEY))[TOP_CACHE_KEY];
    if (top?.[channelId]) {
      delete top[channelId];
      await chrome.storage.local.set({ [TOP_CACHE_KEY]: top }).catch(() => {});
    }
    console.log("📤 외부 사이트 업로드 성공:", docRef.id);
    return { success: true, id: docRef.id };
  } catch (error) {
    console.error("❌ 외부 사이트 업로드 실패:", error);
    return { success: false, error: error.message };
  }
}

/**
 * 선택된 주차에 시간표가 등록된 채널 목록 (외부 업로드 모달 배지 표시용)
 */
async function getWeekTimetableChannelsUseCase(channelIds, weekStart) {
  if (!Array.isArray(channelIds) || channelIds.length === 0 || !weekStart) {
    return { channels: [] };
  }
  try {
    // 중복 등록을 막는 표시라 현황을 거의 새로(10초) 읽는다 — 문서 한 건으로 끝난다. 현황이 모르는 주차만 직접 조회
    const status = isStatusTrackedWeek(weekStart) ? await TimetableStatus.get({ maxAge: 10 * 1000 }) : null;
    if (status) {
      return { channels: channelIds.filter((id) => TimetableStatus.countOf(status, id, weekStart) > 0) };
    }
    const channels = await TimetableRepo.getChannelsWithTimetableForWeek(
      channelIds,
      weekStart
    );
    return { channels };
  } catch (error) {
    console.error("❌ 주차별 채널 시간표 조회 실패:", error);
    return { channels: [], error: error.message };
  }
}

/**
 * 내가 업로드한 채널 ID 목록을 Firestore에서 가져와 storage에 캐싱
 */
async function refreshUploadedChannelsUseCase() {
  try {
    const user = await ensureAuth();
    // 보안 규칙(allow read)이 비관리자에게 h==false && r==false를 요구하므로
    // 쿼리에 명시해야 list가 거부되지 않는다.
    const snapshot = await db
      .collection("timetables")
      .where("uid", "==", user.uid)
      .where("h", "==", false)
      .where("r", "==", false)
      .get();
    // 채널별 마지막 등록 시각 → 최근에 등록한 채널이 앞으로 (등록 창의 채널 순서)
    const latest = new Map();
    snapshot.forEach((doc) => {
      const { ch, at } = doc.data();
      if (ch) latest.set(ch, Math.max(latest.get(ch) || 0, at || 0));
    });
    const channelIds = [...latest.keys()].sort((a, b) => latest.get(b) - latest.get(a));

    // channel-directory의 auto 필드 갱신
    const stored = await chrome.storage.local.get("channelDirectory");
    const dir = stored.channelDirectory || {
      auto: [],
      manual: [],
      lastFetchedAt: 0,
    };
    dir.auto = channelIds;
    dir.lastFetchedAt = Date.now();
    await chrome.storage.local.set({ channelDirectory: dir });

    return { channelIds };
  } catch (error) {
    console.error("❌ 업로드 채널 새로고침 실패:", error);
    return { channelIds: [], error: error.message };
  }
}

const AUTO_CHANNELS_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * auto 채널 목록을 필요할 때만 갱신한다.
 * - lastFetchedAt이 0이면(최초 또는 storage 유실) 즉시 갱신
 * - 그 외에는 TTL 경과 시에만 갱신
 * 설정 화면의 "새로고침" 버튼에만 의존하면 목록이 빈 상태로 방치된다.
 */
async function ensureUploadedChannelsFresh() {
  try {
    const stored = await chrome.storage.local.get("channelDirectory");
    const lastFetchedAt = stored.channelDirectory?.lastFetchedAt || 0;
    if (lastFetchedAt && Date.now() - lastFetchedAt < AUTO_CHANNELS_TTL_MS) {
      return;
    }
    await refreshUploadedChannelsUseCase();
  } catch (error) {
    console.warn("업로드 채널 자동 갱신 실패:", error);
  }
}

/**
 * 외부 사이트의 CSP connect-src를 우회하기 위해 채널 정보 API도 background에서 fetch
 */
const channelBasicCache = new Map();
const CHANNEL_BASIC_TTL_MS = 3 * 24 * 60 * 60 * 1000;

async function fetchChannelBasicUseCase(channelId) {
  if (!channelId) return { id: "", name: "", imageUrl: null };
  if (channelBasicCache.has(channelId)) {
    return channelBasicCache.get(channelId);
  }
  // 서비스 워커는 30초쯤 쉬면 잠들어 메모리 캐시가 사라진다 → storage에 채널마다 한 키로 남긴다
  const storeKey = "cb:" + channelId;
  try {
    const hit = (await chrome.storage.local.get(storeKey))[storeKey];
    if (hit && Date.now() - hit.at < CHANNEL_BASIC_TTL_MS) {
      const info = { id: channelId, name: hit.name, imageUrl: hit.imageUrl, found: true };
      channelBasicCache.set(channelId, info);
      return info;
    }
  } catch (error) {
    // 무시 — 새로 받는다
  }
  try {
    const resp = await fetch(
      `https://api.chzzk.naver.com/service/v1/channels/${channelId}`
    );
    if (!resp.ok) throw new Error("not ok: " + resp.status);
    const data = await resp.json();
    const content = data.content || {};
    // 잘못된 채널은 channelId가 null로 오고 channelName이 "(알 수 없음)"으로 채워진다.
    // 따라서 존재 여부는 channelId 유무로 판정해야 한다.
    const resolvedId = content.channelId || content.channel?.channelId || null;
    const realName = content.channelName || content.channel?.channelName || null;
    const imageUrl =
      content.channelImageUrl || content.channel?.channelImageUrl || null;
    const found = !!resolvedId;
    const info = {
      id: channelId,
      name: found ? realName || channelId : channelId,
      imageUrl,
      found,
    };
    if (found) {
      channelBasicCache.set(channelId, info);
      chrome.storage.local.set({ [storeKey]: { name: info.name, imageUrl, at: Date.now() } }).catch(() => {});
    }
    return info;
  } catch (error) {
    console.warn("채널 기본 정보 조회 실패:", channelId, error);
    return { id: channelId, name: channelId, imageUrl: null, found: false };
  }
}

/**
 * 외부 사이트 CSP를 우회하기 위해 background에서 이미지를 fetch해 data URL로 반환.
 * - 메모리 캐시 (서비스 워커가 살아있는 동안만)
 */
const imageDataUrlCache = new Map();

async function fetchImageAsDataUrlUseCase(url) {
  if (!url) return { dataUrl: null, error: "no-url" };
  if (imageDataUrlCache.has(url)) {
    return { dataUrl: imageDataUrlCache.get(url) };
  }
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error("fetch failed: " + response.status);
    const blob = await response.blob();
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    const base64 = btoa(binary);
    const mime = blob.type || "image/jpeg";
    const dataUrl = `data:${mime};base64,${base64}`;
    imageDataUrlCache.set(url, dataUrl);
    return { dataUrl };
  } catch (error) {
    console.warn("이미지 fetch 실패:", url, error);
    return { dataUrl: null, error: error.message };
  }
}

// ============================================================
// 우클릭 컨텍스트 메뉴 (외부 업로드 토글과 동기화)
// ============================================================

const CONTEXT_MENU_ID = "chzzk-tt-upload-image";

function createUploadContextMenu() {
  // 이미 있으면 무시 (중복 생성 오류 방지)
  chrome.contextMenus.create(
    {
      id: CONTEXT_MENU_ID,
      title: "치지직 시간표로 등록",
      contexts: ["image"],
      documentUrlPatterns: ["<all_urls>"],
    },
    () => {
      // lastError가 있어도 무시 (이미 등록되어 있을 때 발생)
      void chrome.runtime.lastError;
    }
  );
}

function removeUploadContextMenu() {
  chrome.contextMenus.remove(CONTEXT_MENU_ID, () => {
    void chrome.runtime.lastError;
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID) return;
  if (!info.srcUrl || !tab?.id) return;
  chrome.tabs
    .sendMessage(
      tab.id,
      { action: "showUploadModal", imageUrl: info.srcUrl },
      { frameId: 0 }
    )
    .catch(() => {});
});

/**
 * 메인 토글 + 컨텍스트 메뉴 토글 둘 다 ON일 때만 메뉴 생성
 */
async function syncContextMenu() {
  const stored = await chrome.storage.local.get([
    "externalUploadEnabled",
    "externalUploadContextMenuEnabled",
  ]);
  const enabled = !!stored.externalUploadEnabled;
  const ctxEnabled = stored.externalUploadContextMenuEnabled !== false;
  if (enabled && ctxEnabled) {
    createUploadContextMenu();
  } else {
    removeUploadContextMenu();
  }
}

// settings에서 토글 변경 시 즉시 반영
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (
    changes.externalUploadEnabled ||
    changes.externalUploadContextMenuEnabled
  ) {
    syncContextMenu();
  }
});

// ============================================================
// 외부 사이트 content script 동적 등록
// ============================================================

const EXTERNAL_SCRIPT_ID = "external-upload";

async function registerExternalUploadScript() {
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({
      ids: [EXTERNAL_SCRIPT_ID],
    });
    if (existing.length > 0) {
      await chrome.scripting.unregisterContentScripts({
        ids: [EXTERNAL_SCRIPT_ID],
      });
    }
    await chrome.scripting.registerContentScripts([
      {
        id: EXTERNAL_SCRIPT_ID,
        matches: ["<all_urls>"],
        excludeMatches: ["https://chzzk.naver.com/*"],
        js: ["platform.js", "channel-directory.js", "channel-search.js", "external-upload.js"],
        css: ["external-upload.css"],
        runAt: "document_idle",
        allFrames: true,
      },
    ]);
    syncContextMenu();
    console.log("✅ external-upload 스크립트 등록");
    return { ok: true };
  } catch (error) {
    console.error("❌ external-upload 등록 실패:", error);
    return { ok: false, error: error.message };
  }
}

async function unregisterExternalUploadScript() {
  try {
    await chrome.scripting.unregisterContentScripts({
      ids: [EXTERNAL_SCRIPT_ID],
    });
  } catch (e) {
    // 미등록 상태 등 — 무시
  }
  removeUploadContextMenu();
  return { ok: true };
}

// 시작 시 권한 보유 + 토글 ON이면 등록 보장 (브라우저 재시작 등 복구)
//
// 단일 진실 출처는 optional_host_permissions 권한이다.
// 토글 ON이면 permissions.request, OFF면 permissions.remove를 하므로
// "권한 보유 == 기능 ON"이 성립한다.
// storage의 externalUploadEnabled 플래그만 유실되는 경우(캐시 정리 등)에도
// 권한을 보고 플래그를 되살려, 우클릭 메뉴가 조용히 사라지지 않게 한다.
async function syncExternalUploadRegistration() {
  try {
    const hasPermission = await chrome.permissions.contains({
      origins: ["https://*/*", "http://*/*"],
    });
    const { externalUploadEnabled } = await chrome.storage.local.get(
      "externalUploadEnabled"
    );

    if (!hasPermission) {
      // 브라우저 UI에서 권한을 직접 회수한 경우 — 플래그도 정리
      if (externalUploadEnabled) {
        await chrome.storage.local.set({ externalUploadEnabled: false });
      }
      await syncContextMenu();
      return;
    }

    if (externalUploadEnabled !== true) {
      await chrome.storage.local.set({ externalUploadEnabled: true });
    }
    await registerExternalUploadScript();
    ensureUploadedChannelsFresh();
  } catch (e) {
    console.warn("외부 업로드 등록 동기화 실패:", e);
  }
}

chrome.runtime.onStartup.addListener(syncExternalUploadRegistration);

// 라이브 화면 버튼 보관본 (firebase-service.js의 TOP_TIMETABLE_CACHE_KEY와 같은 키)
// 치지직에서 채널을 옮겨 다닐 때마다 묻던 것을 줄인다.
// - '이번 주 현황'(timetable-status.js)으로: 0개면 묻지 않고 없음, 개수가 보관본과 같으면 1시간까지 그대로
// - 현황을 못 읽으면 예전처럼 있으면 1시간, 없으면 15분
// 관리자(설정 'adminCheck')는 1분 — 숨김 · 삭제가 바로 보이게. 이 기기에서 올리거나 지우면 그 채널 것을 지운다.
const TOP_CACHE_KEY = "topTimetableCache";
const TOP_TTL_HAS_MS = 60 * 60 * 1000;
const TOP_TTL_NONE_MS = 15 * 60 * 1000;
const TOP_TTL_ADMIN_MS = 60 * 1000;

/**
 * 라이브 화면 인젝션 버튼용: 채널의 이번주 top 시간표
 */
async function getTopTimetableUseCase(channelId, weekStart, weekEnd) {
  if (!channelId) return { timetable: null };
  if (!weekStart || !weekEnd) {
    const w = getCurrentWeekCompact();
    weekStart = w.weekStart;
    weekEnd = w.weekEnd;
  }
  let map = {};
  let known = null; // 현황의 공개 시간표 수 (모르면 null)
  try {
    const stored = await chrome.storage.local.get([TOP_CACHE_KEY, "adminCheck"]);
    map = stored[TOP_CACHE_KEY] || {};
    const hit = map[channelId];
    if (stored.adminCheck?.admin) {
      if (hit && hit.ws === weekStart && Date.now() - hit.at < TOP_TTL_ADMIN_MS) return { timetable: hit.t };
    } else {
      known = TimetableStatus.countOf(await TimetableStatus.get(), channelId, weekStart);
      if (known === 0) return { timetable: null };
      const fresh =
        hit && hit.ws === weekStart &&
        (known !== null
          ? hit.n === known && Date.now() - hit.at < TOP_TTL_HAS_MS
          : Date.now() - hit.at < (hit.t ? TOP_TTL_HAS_MS : TOP_TTL_NONE_MS));
      if (fresh) return { timetable: hit.t };
    }
  } catch {
    // 보관본 없이 조회
  }
  try {
    const top = await TimetableRepo.getTopVisibleByChannelAndWeek(
      channelId,
      weekStart,
      weekEnd
    );
    // 도메인 객체로 정규화 (UI가 알아야 할 필드만)
    const timetable = top
      ? { id: top.id, imageUrl: top.img, likes: top.l || 0, dislikes: top.d || 0 }
      : null;
    const now = Date.now();
    map[channelId] = { ws: weekStart, at: now, t: timetable, n: known };
    for (const [id, v] of Object.entries(map)) if (now - v.at > 24 * 60 * 60 * 1000) delete map[id];
    chrome.storage.local.set({ [TOP_CACHE_KEY]: map }).catch(() => {});
    return { timetable };
  } catch (error) {
    console.error("❌ top 시간표 조회 실패:", error);
    return { timetable: null, error: error.message };
  }
}

// ============================================================
// 메시지 라우터
// ============================================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.action) return false;

  if (message.action === "incrementViewCount") {
    incrementViewCountUseCase(message.timetableId).then(sendResponse);
    return true; // async
  }

  if (message.action === "getTopTimetable") {
    getTopTimetableUseCase(
      message.channelId,
      message.weekStart,
      message.weekEnd
    ).then(sendResponse);
    return true; // async
  }

  if (message.action === "uploadExternal") {
    uploadExternalTimetableUseCase(message).then(sendResponse);
    return true;
  }

  // iframe에서 Alt+Click이 감지되면 top frame으로 라우팅 (iframe 안에 모달을 띄우면 잘리므로)
  if (message.action === "openExternalUploadModal") {
    const tabId = sender.tab?.id;
    if (tabId != null) {
      chrome.tabs.sendMessage(
        tabId,
        { action: "showUploadModal", imageUrl: message.imageUrl },
        { frameId: 0 }
      ).catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.action === "refreshUploadedChannels") {
    refreshUploadedChannelsUseCase().then(sendResponse);
    return true;
  }

  if (message.action === "getWeekTimetableChannels") {
    getWeekTimetableChannelsUseCase(
      message.channelIds,
      message.weekStart
    ).then(sendResponse);
    return true;
  }

  if (message.action === "registerExternalUpload") {
    registerExternalUploadScript().then(sendResponse);
    return true;
  }

  if (message.action === "unregisterExternalUpload") {
    unregisterExternalUploadScript().then(sendResponse);
    return true;
  }

  if (message.action === "fetchImageDataUrl") {
    fetchImageAsDataUrlUseCase(message.url).then(sendResponse);
    return true;
  }

  if (message.action === "searchChannels") {
    searchChzzkChannels(message.keyword, { size: message.size || 6 })
      .then((channels) => sendResponse({ channels }))
      .catch((error) => sendResponse({ channels: [], error: error.message }));
    return true;
  }

  if (message.action === "fetchChannelBasic") {
    fetchChannelBasicUseCase(message.channelId).then(sendResponse);
    return true;
  }

  // 등록 창을 열 것 같을 때 미리 깨워 Firebase 인증까지 준비해 둔다
  if (message.action === "warmup") {
    ensureAuth()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});

// 확장 프로그램 설치 시 초기화
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    // 인젝션 버튼은 키 부재 시 기본 ON으로 동작하므로 별도 시드 불필요
    console.log("치지직 시간표 확장 프로그램 설치 완료");
  }
  // 업데이트/재설치 후에도 토글이 켜져 있고 권한이 있으면 스크립트 등록 복구
  syncExternalUploadRegistration();
});

// service worker 평가 시 외부 업로드 등록을 새 매개변수(allFrames 등)로 갱신
syncExternalUploadRegistration();

console.log("✅ 치지직 시간표 background 로드됨");
