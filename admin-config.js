// 관리자 권한 체크 모듈
// ============================================================
// DDD 계층 분리:
//  - Domain Policy : AdminPolicy.isAdmin(uid, uids) — 순수 함수
//  - Infrastructure: AdminRepository.fetchAdminUids() — Firestore 조회
//  - Application   : checkIsAdmin(uid) — 캐시 + 조합
//
// 관리자 목록은 Firestore 문서 /config/admins 의 uids 배열에서 관리한다.
// 관리자 변경 시 Firebase Console에서 해당 문서만 수정하면 된다.
// (확장 재배포 / admin-config.js 수정 불필요)
// ============================================================

// ------------------------------------------------------------
// Domain Policy (pure)
// ------------------------------------------------------------
const AdminPolicy = {
  /**
   * 주어진 UID가 관리자 목록에 속하는지 판정
   * @param {string|null|undefined} uid
   * @param {string[]} uids 관리자 UID 목록
   */
  isAdmin(uid, uids) {
    if (!uid || !Array.isArray(uids)) return false;
    return uids.includes(uid);
  },
};

// ------------------------------------------------------------
// Infrastructure (Repository)
// ------------------------------------------------------------
const AdminRepository = {
  /**
   * Firestore에서 관리자 UID 목록을 조회
   * @returns {Promise<string[]>}
   */
  async fetchAdminUids() {
    if (typeof db === "undefined" || !db) {
      console.warn("AdminRepository: Firestore(db)가 초기화되지 않음");
      return [];
    }
    try {
      const doc = await db.collection("config").doc("admins").get();
      if (!doc.exists) {
        console.warn("AdminRepository: /config/admins 문서가 존재하지 않음");
        return [];
      }
      const data = doc.data() || {};
      return Array.isArray(data.uids) ? data.uids : [];
    } catch (error) {
      // 빈 목록으로 돌려주면 '관리자 아님'으로 보관돼 버린다 → 실패는 실패로 알린다
      console.error("AdminRepository: 관리자 목록 조회 실패:", error);
      throw error;
    }
  },
};

// ------------------------------------------------------------
// Application
// ------------------------------------------------------------
// 세션 메모리 캐시 (페이지 열려있는 동안 1회만 조회)
let _adminUidsPromise = null;

/**
 * 관리자 목록을 가져온다 (세션 캐시 적용)
 * @returns {Promise<string[]>}
 */
function getAdminUids() {
  if (!_adminUidsPromise) {
    _adminUidsPromise = AdminRepository.fetchAdminUids().catch((err) => {
      _adminUidsPromise = null; // 실패시 재시도 가능
      throw err;
    });
  }
  return _adminUidsPromise;
}

// 확인 결과 보관 (AppStorage 'adminCheck' = { uid, admin, at })
// - 관리자 아님: 6시간 동안 다시 묻지 않는다 (팝업을 열 때마다 1건씩 읽던 것)
// - 관리자: 보관본을 믿지 않고 매번 확인한다 (권한이 빠지면 바로 반영)
// - 관리자 화면(admin.js)은 늘 새로 확인하고 결과를 보관한다 → 새로 추가된 관리자는 관리자 화면을 한 번 열면 바로 반영
// background.js도 이 값으로 관리자에게는 보관본을 짧게 쓴다.
const ADMIN_CHECK_KEY = "adminCheck";
const ADMIN_CHECK_NEGATIVE_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * 관리자 권한 확인 (단일 진입점)
 * @param {string} uid
 * @param {{fresh?: boolean}} [options] fresh: 보관본을 쓰지 않는다
 * @returns {Promise<boolean>}
 */
async function checkIsAdmin(uid, { fresh = false } = {}) {
  if (!uid) return false;
  const hasStore = typeof AppStorage !== "undefined";
  if (!fresh && hasStore) {
    try {
      const hit = (await AppStorage.get(ADMIN_CHECK_KEY))[ADMIN_CHECK_KEY];
      if (hit && hit.uid === uid && hit.admin === false && Date.now() - hit.at < ADMIN_CHECK_NEGATIVE_TTL_MS) {
        return false;
      }
    } catch {
      // 저장소를 못 쓰면 바로 확인
    }
  }
  try {
    const uids = await getAdminUids();
    const admin = AdminPolicy.isAdmin(uid, uids);
    if (hasStore) AppStorage.set({ [ADMIN_CHECK_KEY]: { uid, admin, at: Date.now() } }).catch(() => {});
    return admin;
  } catch (error) {
    console.error("checkIsAdmin 실패:", error);
    return false;
  }
}

// 하위 호환: 기존 `isAdmin(uid)` 호출부를 위해 동일 이름 async 함수 제공
// (기존 동기 호출부는 await로 전환되어야 함)
async function isAdmin(uid) {
  return checkIsAdmin(uid);
}

console.log("✅ Admin config loaded (server-managed)");
