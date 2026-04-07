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

importScripts(
  "firebase-sdk/firebase-app-compat.js",
  "firebase-sdk/firebase-auth-compat.js",
  "firebase-sdk/firebase-firestore-compat.js"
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
 * 라이브 화면 인젝션 버튼용: 채널의 이번주 top 시간표
 */
async function getTopTimetableUseCase(channelId, weekStart, weekEnd) {
  if (!channelId) return { timetable: null };
  if (!weekStart || !weekEnd) {
    const w = getCurrentWeekCompact();
    weekStart = w.weekStart;
    weekEnd = w.weekEnd;
  }
  try {
    const top = await TimetableRepo.getTopVisibleByChannelAndWeek(
      channelId,
      weekStart,
      weekEnd
    );
    if (!top) return { timetable: null };
    // 도메인 객체로 정규화 (UI가 알아야 할 필드만)
    return {
      timetable: {
        id: top.id,
        imageUrl: top.img,
        likes: top.l || 0,
        dislikes: top.d || 0,
      },
    };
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

  return false;
});

// 확장 프로그램 설치 시 기본 설정 초기화
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install") {
    await chrome.storage.sync.set({
      showButtonOnPage: true,
    });
    console.log("치지직 시간표 확장 프로그램 설치 완료");
  }
});

console.log("✅ 치지직 시간표 background 로드됨");
