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
      console.error("AdminRepository: 관리자 목록 조회 실패:", error);
      return [];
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

/**
 * 관리자 권한 확인 (단일 진입점)
 * @param {string} uid
 * @returns {Promise<boolean>}
 */
async function checkIsAdmin(uid) {
  try {
    const uids = await getAdminUids();
    return AdminPolicy.isAdmin(uid, uids);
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
