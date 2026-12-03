// 이번 주 현황 (Firestore meta/status) — 기기마다 여러 조회를 하는 대신 이 문서 하나만 읽고 새 정보를 안다.
//
//   meta/status = {
//     g: 그룹이 마지막으로 바뀐 시각 (관리자만 고친다)
//     w: { "20261130": { 채널ID: 공개 시간표 수, ... }, ... }   ← 지난 주 ~ 다다음 주 (TRACKED_WEEK_OFFSETS)
//   }
//
// - 읽기: 1분에 한 번까지 (기기 저장소 'statusCache'에 보관 — 확장은 팝업과 서비스 워커가 함께 쓴다)
// - 쓰기: 서버 함수가 없는 무료 요금제라, 시간표를 올리고 지우고 숨기는 쪽이 개수를 ±1 한다 (실패해도 본 작업은 그대로)
// - 자가 보정: 채널을 열어 실제로 조회한 개수가 현황과 다르면 그 기기가 바로잡는다 (예전 버전이 올린 것 · 어긋난 숫자)
// - 지켜보는 주차 밖(더 지난 주차 등)은 현황이 모른다 → 부르는 쪽이 예전 방식(직접 조회)으로 간다 (countOf가 null)
// - 보안 규칙: 일반 사용자는 w만, 관리자는 g도 고칠 수 있다 (firestore.rules)
//
// 의존: firebase(compat) · db · AppStorage(platform.js). 팝업 · 웹 · 관리자 화면 · 확장 서비스 워커가 함께 쓴다.

const STATUS_CACHE_KEY = 'statusCache';
const STATUS_MAX_AGE_MS = 60 * 1000;
const TRACKED_WEEK_OFFSETS = [-1, 0, 1, 2];

/** 이번 주 월요일 "YYYYMMDD" (기기 시간대 기준 — utils.js getCurrentWeek와 같은 규칙) */
function statusCurrentWeekStart(now = new Date()) {
  const d = new Date(now);
  const day = d.getDay();
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  return statusFormatDate(d);
}

function statusFormatDate(d) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function statusShiftWeek(ws, weeks) {
  const d = new Date(Number(ws.slice(0, 4)), Number(ws.slice(4, 6)) - 1, Number(ws.slice(6, 8)));
  d.setDate(d.getDate() + weeks * 7);
  return statusFormatDate(d);
}

function statusTrackedWeeks() {
  const cur = statusCurrentWeekStart();
  return TRACKED_WEEK_OFFSETS.map((n) => statusShiftWeek(cur, n));
}

function isStatusTrackedWeek(ws) {
  return typeof ws === 'string' && statusTrackedWeeks().includes(ws);
}

const TimetableStatus = {
  _mem: null, // { at, data }
  _pending: null,

  _doc() {
    return db.collection('meta').doc('status');
  },

  async _auth() {
    if (typeof ensureAuthenticated === 'function') return ensureAuthenticated();
    if (typeof ensureAuth === 'function') return ensureAuth(); // 확장 서비스 워커
  },

  /**
   * 현황 (1분 안에 읽은 게 있으면 그것) — 못 읽으면 null (부르는 쪽은 예전 방식으로)
   * @returns {Promise<{g: number, w: Object<string, Object<string, number>>}|null>}
   */
  async get({ maxAge = STATUS_MAX_AGE_MS } = {}) {
    const now = Date.now();
    if (this._mem && now - this._mem.at < maxAge) return this._mem.data;
    if (!this._mem) {
      try {
        const stored = (await AppStorage.get(STATUS_CACHE_KEY))[STATUS_CACHE_KEY];
        if (stored?.data) this._mem = stored;
      } catch {
        // 저장소를 못 쓰면 바로 읽는다
      }
      if (this._mem && now - this._mem.at < maxAge) return this._mem.data;
    }
    if (!this._pending) {
      this._pending = (async () => {
        try {
          await this._auth();
          const snap = await this._doc().get();
          const raw = snap.exists ? snap.data() : {};
          const data = { g: Number(raw.g) || 0, w: raw.w && typeof raw.w === 'object' ? raw.w : {} };
          this._mem = { at: Date.now(), data };
          AppStorage.set({ [STATUS_CACHE_KEY]: this._mem }).catch(() => {});
          return data;
        } catch (error) {
          console.warn('이번 주 현황을 읽지 못함 — 예전 방식으로:', error?.message || error);
          return null;
        } finally {
          this._pending = null;
        }
      })();
    }
    return this._pending;
  },

  /** 그 채널 · 주차의 공개 시간표 수. 현황이 없거나 지켜보는 주차 밖이면 null */
  countOf(status, channelId, ws) {
    if (!status || !isStatusTrackedWeek(ws)) return null;
    const n = Number(status.w?.[ws]?.[channelId]) || 0;
    return n > 0 ? n : 0;
  },

  /** 이 기기에 보관한 현황도 같이 고친다 (방금 한 일이 바로 보이게) */
  _applyLocal(fn) {
    if (!this._mem?.data) return;
    fn(this._mem.data);
    AppStorage.set({ [STATUS_CACHE_KEY]: this._mem }).catch(() => {});
  },

  /** 지켜보는 주차 밖의 칸은 쓸 때 지운다 (문서가 커지지 않게) */
  _pruneInto(w) {
    const tracked = statusTrackedWeeks();
    for (const k of Object.keys(this._mem?.data?.w || {})) {
      if (!tracked.includes(k)) w[k] = firebase.firestore.FieldValue.delete();
    }
  },

  /** 공개 시간표가 늘거나 줄었다 (+1 등록 · 숨김 해제, -1 삭제 · 숨김) */
  async bump(channelId, ws, delta) {
    if (!channelId || !delta || !isStatusTrackedWeek(ws)) return;
    try {
      await this._auth();
      const w = { [ws]: { [channelId]: firebase.firestore.FieldValue.increment(delta) } };
      this._pruneInto(w);
      await this._doc().set({ w }, { merge: true });
      this._applyLocal((d) => {
        d.w[ws] = d.w[ws] || {};
        d.w[ws][channelId] = Math.max(0, (Number(d.w[ws][channelId]) || 0) + delta);
      });
    } catch (error) {
      console.warn('이번 주 현황 갱신 실패 (다음 조회 때 바로잡힘):', error?.message || error);
    }
  },

  /** 실제로 센 개수로 바로잡는다 (자가 보정 · 관리자 작업 뒤) */
  async setCount(channelId, ws, n) {
    if (!channelId || !isStatusTrackedWeek(ws)) return;
    try {
      await this._auth();
      const w = { [ws]: { [channelId]: n > 0 ? n : firebase.firestore.FieldValue.delete() } };
      this._pruneInto(w);
      await this._doc().set({ w }, { merge: true });
      this._applyLocal((d) => {
        d.w[ws] = d.w[ws] || {};
        if (n > 0) d.w[ws][channelId] = n;
        else delete d.w[ws][channelId];
      });
      console.log('🩹 이번 주 현황 보정:', channelId, ws, n);
    } catch (error) {
      console.warn('이번 주 현황 보정 실패:', error?.message || error);
    }
  },

  /** 관리자가 그룹을 고쳤다 → 기기들이 그룹 목록을 다시 읽는다 */
  async markGroupsChanged() {
    const g = Date.now();
    try {
      await this._auth();
      await this._doc().set({ g }, { merge: true });
      this._applyLocal((d) => {
        d.g = g;
      });
    } catch (error) {
      console.warn('그룹 변경 표시 실패:', error?.message || error);
    }
  },
};
