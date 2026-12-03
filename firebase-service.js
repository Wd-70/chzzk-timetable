// Firebase 서비스 레이어
// Firestore와의 모든 통신을 담당

// 캐시로만 쓰는 저장소(AppStorage — 확장에서는 chrome.storage.local) 키 접두어.
// 저장소에는 설정/사용자 데이터(channelDirectory, externalUpload*, API 키 등)도
// 함께 들어 있으므로 clear()로 전체를 비우면 안 된다.
const CACHE_KEY_PREFIXES = ['timetables_', 'user_votes_'];

// ============================================================
// 읽기 횟수 줄이기 — Firestore 무료 한도는 하루 읽기 5만 건이라, 자주 바뀌지 않는 것은 기기에 보관해 둔다.
// 언제 다시 읽을지는 '이번 주 현황'(timetable-status.js, 문서 1건)으로 안다 → 새 정보는 바로, 그대로면 보관본.
//   - 그룹 목록: 현황의 그룹 변경 시각(g)이 같으면 하루까지 그대로 (현황을 못 읽으면 6시간)
//   - 채널 · 주차별 시간표: 현황의 개수가 보관본과 같으면 그대로 (좋아요 수 때문에 있으면 1시간까지)
//     현황이 모르는 주차는 예전처럼: 있으면 1시간, 없으면 지난 주차 6시간 · 이번 주 이후 10분
//   - 라이브 화면 버튼(background.js): 채널별 이번 주 대표 시간표
// 관리자는 늘 최신을 봐야 하므로 보관본을 쓰지 않는다 — popup.js가 관리자 확인 뒤 setPreferFreshData(true)
// ============================================================
let preferFreshData = false;

function setPreferFreshData(on) {
  preferFreshData = !!on;
}

const GROUPS_CACHE_KEY = 'streamerGroupsCache';
const GROUPS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const GROUPS_CACHE_MAX_MS = 24 * 60 * 60 * 1000; // 현황으로 확인될 때의 상한
const TIMETABLES_TTL_MS = 60 * 60 * 1000;
const TIMETABLES_EMPTY_PAST_TTL_MS = 6 * 60 * 60 * 1000;
const TIMETABLES_EMPTY_TTL_MS = 10 * 60 * 1000;
// background.js의 라이브 화면 버튼 보관본 — 시간표를 올리거나 지우면 그 채널 것을 지운다
const TOP_TIMETABLE_CACHE_KEY = 'topTimetableCache';

async function forgetTopTimetable(channelId) {
  const map = (await AppStorage.get(TOP_TIMETABLE_CACHE_KEY))[TOP_TIMETABLE_CACHE_KEY];
  if (!map) return;
  if (channelId) delete map[channelId];
  await (channelId ? AppStorage.set({ [TOP_TIMETABLE_CACHE_KEY]: map }) : AppStorage.remove(TOP_TIMETABLE_CACHE_KEY));
}

/**
 * 시간표/투표 캐시만 선택적으로 무효화한다.
 * (과거 chrome.storage.local.clear()를 쓰다가 외부 업로드 설정과 채널 목록이
 *  함께 삭제되는 문제가 있었다 — 접두어로 한정한다.)
 */
async function clearTimetableCaches() {
  const all = await AppStorage.get(null);
  const keys = Object.keys(all).filter((k) =>
    CACHE_KEY_PREFIXES.some((prefix) => k.startsWith(prefix))
  );
  if (keys.length > 0) {
    await AppStorage.remove(keys);
  }
}

/**
 * 익명 로그인 (자동으로 UID 유지)
 * @returns {Promise<firebase.User>}
 */
async function ensureAuthenticated() {
  return new Promise((resolve, reject) => {
    const unsubscribe = auth.onAuthStateChanged(
      (user) => {
        unsubscribe();
        if (user) {
          console.log('✅ 기존 사용자 로그인:', user.uid);
          resolve(user);
        } else {
          console.log('🔄 새 사용자 익명 로그인 중...');
          auth.signInAnonymously()
            .then((result) => {
              console.log('✅ 익명 로그인 성공:', result.user.uid);
              resolve(result.user);
            })
            .catch(reject);
        }
      },
      reject
    );
  });
}

/**
 * 특정 채널의 특정 주차 시간표 조회
 * @param {string} channelId
 * @param {string} weekStartCompact "20250113"
 * @returns {Promise<Array>}
 */
async function getTimetables(channelId, weekStartCompact) {
  // 보관본: 있으면 1시간. 없으면 지난 주차는 6시간, 이번 주 이후는 다른 사람이 곧 올릴 수 있어 10분만 (관리자는 늘 새로)
  const cacheKey = `timetables_${channelId}_${weekStartCompact}`;
  const status = await TimetableStatus.get();
  const known = TimetableStatus.countOf(status, channelId, weekStartCompact); // null: 현황이 모르는 주차
  if (!preferFreshData) {
    const hit = (await AppStorage.get(cacheKey))[cacheKey];
    if (hit && Array.isArray(hit.data)) {
      const age = Date.now() - hit.timestamp;
      let fresh;
      if (known !== null) {
        // 현황과 개수가 같으면 새로 올라오거나 내려간 것이 없다
        fresh = hit.data.length === Math.min(known, 20) && age < (hit.data.length > 0 ? TIMETABLES_TTL_MS : GROUPS_CACHE_MAX_MS);
      } else {
        const isPast = weekStartCompact < getCurrentWeek().startCompact;
        fresh = age < (hit.data.length > 0 ? TIMETABLES_TTL_MS : isPast ? TIMETABLES_EMPTY_PAST_TTL_MS : TIMETABLES_EMPTY_TTL_MS);
      }
      if (fresh) {
        console.log('📦 캐시에서 시간표 로드:', hit.data.length, '개');
        return hit.data;
      }
    }
  }

  console.log('🔍 Firestore에서 시간표 조회...');

  const q = firebase.firestore().collection('timetables')
    .where('ch', '==', channelId)
    .where('ws', '==', weekStartCompact)
    .where('h', '==', false)
    .where('r', '==', false)
    .orderBy('l', 'desc')
    .limit(20);

  const snapshot = await q.get();

  const currentUserId = auth.currentUser?.uid;
  const timetables = [];
  snapshot.forEach(doc => {
    const tt = expandTimetable(doc);
    // 본인 업로드 여부 확인
    tt.isOwner = tt.uploadedBy === currentUserId;
    // uploadedBy는 공개 정보로 유지 (복원 불가능하므로 노출되어도 안전)
    timetables.push(tt);
  });

  console.log('✅ 시간표 조회 완료:', timetables.length, '개');

  // 자가 보정: 현황 숫자가 실제와 다르면 바로잡는다 (예전 버전 확장이 올린 것 등)
  if (known !== null && known !== timetables.length && !(timetables.length >= 20 && known >= 20)) {
    TimetableStatus.setCount(channelId, weekStartCompact, timetables.length);
  }

  // 캐시 저장
  await setCache(cacheKey, timetables);

  return timetables;
}

/**
 * 시간표 등록
 * @param {string} channelId
 * @param {string} imageUrl
 * @param {string} weekStartCompact (선택사항) 주차 시작일, 없으면 현재 주
 * @param {string} weekEndCompact (선택사항) 주차 종료일, 없으면 현재 주
 * @returns {Promise<string>} 생성된 문서 ID
 */
async function createTimetable(channelId, imageUrl, weekStartCompact, weekEndCompact) {
  await ensureAuthenticated();

  // 주차 정보가 제공되지 않으면 현재 주 사용
  let ws, we;
  if (weekStartCompact && weekEndCompact) {
    ws = weekStartCompact;
    we = weekEndCompact;
  } else {
    const week = getCurrentWeek();
    ws = week.startCompact;
    we = week.endCompact;
  }

  const data = {
    ch: channelId,
    img: imageUrl,
    ws: ws,
    we: we,
    uid: auth.currentUser.uid,
    at: Date.now(),
    l: 0,
    d: 0,
    h: false,
    r: false
  };

  console.log('📝 시간표 등록 중...', data);

  const docRef = await db.collection('timetables').add(data);

  console.log('✅ 시간표 등록 완료:', docRef.id);

  // 캐시 무효화
  const cacheKey = `timetables_${channelId}_${ws}`;
  await AppStorage.remove(cacheKey);
  await forgetTopTimetable(channelId);
  await TimetableStatus.bump(channelId, ws, +1);

  return docRef.id;
}

/**
 * 사용자의 모든 투표 기록 조회 (앱 시작 시 1회만)
 * @returns {Promise<Object>} {timetableId: voteType}
 */
async function getUserVotes() {
  await ensureAuthenticated();

  const userId = auth.currentUser.uid;

  // 캐시 확인
  const cacheKey = `user_votes_${userId}`;
  const cached = await getCache(cacheKey, 24 * 60 * 60 * 1000); // 24시간 캐시

  if (cached) {
    console.log('📦 캐시에서 투표 기록 로드');
    return cached;
  }

  console.log('🔍 Firestore에서 투표 기록 조회...');

  const votesSnapshot = await db.collection('votes')
    .where(firebase.firestore.FieldPath.documentId(), '>=', `${userId}_`)
    .where(firebase.firestore.FieldPath.documentId(), '<=', `${userId}_\uf8ff`)
    .get();

  const votes = {};
  votesSnapshot.forEach(doc => {
    const timetableId = doc.id.split('_')[1];
    votes[timetableId] = doc.data().v;
  });

  console.log('✅ 투표 기록 조회 완료:', Object.keys(votes).length, '개');

  // 캐시 저장
  await setCache(cacheKey, votes);

  return votes;
}

/**
 * 투표하기 (좋아요/싫어요)
 * @param {string} timetableId
 * @param {string} voteType 'l' (like) or 'd' (dislike)
 * @returns {Promise<void>}
 */
async function vote(timetableId, voteType) {
  await ensureAuthenticated();

  const userId = auth.currentUser.uid;
  const voteId = `${userId}_${timetableId}`;

  console.log('👍 투표 중...', voteType, timetableId);

  // 투표로 자동 숨김이 켜지거나 꺼지면 이번 주 현황의 개수도 바뀐다
  const hideChange = await db.runTransaction(async (transaction) => {
    const voteRef = db.collection('votes').doc(voteId);
    const timetableRef = db.collection('timetables').doc(timetableId);

    const voteDoc = await transaction.get(voteRef);
    const timetableDoc = await transaction.get(timetableRef);

    if (!timetableDoc.exists) {
      throw new Error('시간표를 찾을 수 없습니다.');
    }

    const timetableData = timetableDoc.data();
    let likes = timetableData.l || 0;
    let dislikes = timetableData.d || 0;

    // 기존 투표 취소
    if (voteDoc.exists) {
      const oldVote = voteDoc.data().v;
      if (oldVote === 'l') likes--;
      if (oldVote === 'd') dislikes--;

      // 같은 투표면 취소
      if (oldVote === voteType) {
        transaction.delete(voteRef);
        transaction.update(timetableRef, { l: likes, d: dislikes });
        console.log('✅ 투표 취소:', voteType);
        return null;
      }
    }

    // 새 투표 적용
    if (voteType === 'l') likes++;
    if (voteType === 'd') dislikes++;

    // 자동 숨김 체크
    const shouldHide = dislikes > likes + 5;

    transaction.set(voteRef, { v: voteType, t: Date.now() });
    transaction.update(timetableRef, {
      l: likes,
      d: dislikes,
      h: shouldHide
    });

    console.log('✅ 투표 완료:', voteType, `좋아요:${likes} 싫어요:${dislikes}`);
    const wasHidden = !!timetableData.h;
    if (timetableData.r || wasHidden === shouldHide) return null;
    return { ch: timetableData.ch, ws: timetableData.ws, delta: shouldHide ? -1 : +1 };
  });

  if (hideChange) await TimetableStatus.bump(hideChange.ch, hideChange.ws, hideChange.delta);

  // 캐시 무효화 (투표 기록 + 시간표 데이터)
  await clearTimetableCaches();
}

/**
 * 시간표 삭제 (자신이 등록한 것만)
 * @param {string} timetableId
 * @returns {Promise<void>}
 */
async function deleteTimetable(timetableId) {
  await ensureAuthenticated();

  const userId = auth.currentUser.uid;

  console.log('🗑️ 시간표 삭제 중...', timetableId);

  const removed = await db.runTransaction(async (transaction) => {
    const timetableRef = db.collection('timetables').doc(timetableId);
    const timetableDoc = await transaction.get(timetableRef);

    if (!timetableDoc.exists) {
      throw new Error('시간표를 찾을 수 없습니다.');
    }

    const timetableData = timetableDoc.data();

    // 자신이 등록한 것인지 확인
    if (timetableData.uid !== userId) {
      throw new Error('자신이 등록한 시간표만 삭제할 수 있습니다.');
    }

    // DB에서 완전히 제거하지 않고 r 플래그만 true로 설정
    transaction.update(timetableRef, { r: true });

    console.log('✅ 시간표 삭제 완료 (r=true)');
    // 보이던 시간표였으면 이번 주 현황에서 하나 뺀다
    return !timetableData.h && !timetableData.r ? { ch: timetableData.ch, ws: timetableData.ws } : null;
  });

  if (removed) await TimetableStatus.bump(removed.ch, removed.ws, -1);

  // 캐시 무효화
  await clearTimetableCaches();
  await forgetTopTimetable(null);
}

/**
 * 신고하기
 * @param {string} timetableId
 * @param {string} reason
 * @returns {Promise<string>} 신고 ID
 */
async function reportTimetable(timetableId, reason) {
  await ensureAuthenticated();

  const data = {
    tid: timetableId,
    uid: auth.currentUser.uid,
    rsn: reason,
    at: Date.now(),
    st: 'p' // pending
  };

  console.log('🚨 신고 접수 중...', data);

  const docRef = await db.collection('reports').add(data);

  console.log('✅ 신고 접수 완료:', docRef.id);

  return docRef.id;
}

// ==================== 그룹 제보 ====================

const GROUP_REPORT_TYPE_SET = new Set(['new', 'add', 'remove', 'rename', 'gone', 'other']);

/**
 * 그룹 제보 접수
 * 압축 키: t(유형) gid(그룹 ID) gnm(제보 시점 그룹 이름) ch(채널 목록) nm(새 이름)
 *          note(메모) uid at st('p' 대기 / 'a' 반영 / 'r' 거절)
 *
 * 유형별 의미:
 *  - new    : ch = 새 그룹 멤버 (2명 이상), nm = 그룹 이름(선택)
 *  - add    : ch = 추가할 멤버
 *  - remove : ch = 빠져야 할 멤버
 *  - rename : nm = 바른 그룹 이름
 *  - gone   : 해체/활동 종료된 그룹 (ch 없음)
 *
 * @returns {Promise<string>} 제보 ID
 */
async function submitGroupReport({ type, groupId = null, groupName = '', channelIds = [], name = '', note = '' }) {
  await ensureAuthenticated();
  const uid = auth.currentUser.uid;

  if (!GROUP_REPORT_TYPE_SET.has(type)) throw new Error('알 수 없는 제보 유형: ' + type);
  // 새 그룹과 기타는 대상 그룹 없이도 받는다
  if (type !== 'new' && type !== 'other' && !groupId) throw new Error('대상 그룹이 없습니다.');
  if (type === 'other' && (note || '').trim().length < 5) throw new Error('상황 설명이 너무 짧습니다.');

  const ch = Array.from(new Set(channelIds)).sort();

  // 같은 내용으로 대기 중인 내 제보가 있으면 중복 접수하지 않는다
  const mine = await db.collection('groupReports')
    .where('uid', '==', uid)
    .where('st', '==', 'p')
    .get();
  const sameKey = (d) =>
    d.t === type &&
    (d.gid || null) === (groupId || null) &&
    (type === 'new' ? (d.ch || []).join(',') === ch.join(',') : true) &&
    // 기타는 같은 설명일 때만 중복으로 본다 (같은 그룹에 다른 상황을 여러 번 알릴 수 있게)
    (type === 'other' ? (d.note || '') === (note || '').slice(0, 300) : true);
  if (mine.docs.some((doc) => sameKey(doc.data()))) {
    const error = new Error('duplicate-group-report');
    error.userMessage = '같은 내용의 제보가 이미 접수돼 있어요. 확인될 때까지 기다려 주세요.';
    throw error;
  }

  const data = {
    t: type,
    gid: groupId || null,
    gnm: groupName || '',
    ch,
    nm: (name || '').slice(0, 40),
    note: (note || '').slice(0, 300),
    uid,
    at: Date.now(),
    st: 'p'
  };

  const docRef = await db.collection('groupReports').add(data);
  console.log('👥 그룹 제보 접수:', docRef.id, data);
  return docRef.id;
}

/**
 * 현재 로그인된 사용자 UID 가져오기
 * @returns {string|null}
 */
function getCurrentUserId() {
  return auth.currentUser?.uid || null;
}

/**
 * 시간표 조회수 증가
 * @param {string} timetableId
 * @returns {Promise<void>}
 */
async function incrementViewCount(timetableId) {
  // 로컬 스토리지에서 마지막 조회 시간 확인
  const viewKey = `view_${timetableId}`;
  const lastView = localStorage.getItem(viewKey);
  const now = Date.now();

  // 10분(600,000ms) 이내에 조회한 적이 있으면 조회수 증가 안 함
  if (lastView && (now - parseInt(lastView)) < 600000) {
    console.log('⏱️ 10분 이내 중복 조회 - 조회수 증가 안 함');
    return;
  }

  try {
    // Firestore에서 조회수 증가
    await db.collection('timetables').doc(timetableId).update({
      vc: firebase.firestore.FieldValue.increment(1)
    });

    // 로컬 스토리지에 조회 시간 저장
    localStorage.setItem(viewKey, now.toString());

    console.log('👁️ 조회수 증가:', timetableId);
  } catch (error) {
    console.error('❌ 조회수 증가 실패:', error);
  }
}

// ============================================================
// 스트리머 그룹 관리
// ============================================================

/**
 * 모든 스트리머 그룹 가져오기
 * @returns {Promise<Array>} 그룹 목록
 */
async function getStreamerGroups() {
  // 보관본 6시간 (팝업을 열 때마다 그룹 수만큼 읽던 것) — 관리자는 늘 새로
  let stored = null;
  try {
    stored = (await AppStorage.get(GROUPS_CACHE_KEY))[GROUPS_CACHE_KEY] || null;
  } catch {
    // 저장소를 못 쓰면 바로 조회
  }
  const status = preferFreshData ? null : await TimetableStatus.get();
  if (!preferFreshData && stored && Array.isArray(stored.groups)) {
    const age = Date.now() - stored.at;
    // 현황을 읽었으면: 그룹 변경 시각이 같을 때만 (새로 고친 것은 바로 반영). 못 읽었으면 6시간
    const fresh = status ? stored.g === status.g && age < GROUPS_CACHE_MAX_MS : age < GROUPS_CACHE_TTL_MS;
    if (fresh) return stored.groups;
  }
  try {
    const snapshot = await db.collection('streamerGroups').get();
    // 화면에 쓰는 것만 보관한다 (createdAt 같은 Timestamp는 저장소에 그대로 못 넣는다)
    const groups = snapshot.docs.map((doc) => {
      const d = doc.data();
      return { id: doc.id, name: d.name || '', channelIds: Array.isArray(d.channelIds) ? d.channelIds : [] };
    });
    const g = (status || (await TimetableStatus.get()))?.g;
    AppStorage.set({ [GROUPS_CACHE_KEY]: { at: Date.now(), g, groups } }).catch(() => {});
    return groups;
  } catch (error) {
    console.error('❌ 그룹 목록 가져오기 실패:', error);
    return stored?.groups || []; // 오래됐어도 없는 것보다 낫다
  }
}

/** 관리자가 그룹을 고치면 그 기기의 그룹 보관본을 지운다 (admin-service.js) */
async function clearStreamerGroupsCache() {
  await AppStorage.remove(GROUPS_CACHE_KEY);
}

// ============================================================
// 그룹별 시간표 유무 (팝업 채널 선택 화면 정렬용)
// ============================================================

/**
 * 주어진 채널 중 하나라도 보이는 시간표가 있는가.
 * weekStart를 주면 그 주차만 본다.
 * 'in'은 한 번에 10개까지라 나눠서 조회하고, 하나라도 찾으면 바로 멈춘다.
 * 보안 규칙(비관리자는 h==false && r==false)을 만족하도록 필터를 명시한다.
 * 등식 필터만 쓰므로 복합 인덱스가 필요 없다.
 * @param {string[]} channelIds
 * @param {string} [weekStart] "20261130"
 */
async function hasAnyVisibleTimetable(channelIds, weekStart = null) {
  await ensureAuthenticated();
  for (let i = 0; i < channelIds.length; i += 10) {
    let query = db.collection('timetables')
      .where('ch', 'in', channelIds.slice(i, i + 10))
      .where('h', '==', false)
      .where('r', '==', false);
    if (weekStart) query = query.where('ws', '==', weekStart);
    const snapshot = await query.limit(1).get();
    if (!snapshot.empty) return true;
  }
  return false;
}


/**
 * 주어진 채널 중 해당 주차에 보이는 시간표가 있는 채널 집합 (검색 결과 표시용)
 * 등식 필터만 써서 복합 인덱스가 필요 없다.
 * @param {string[]} channelIds
 * @param {string} weekStart "20261130"
 * @returns {Promise<Set<string>>}
 */
async function channelsWithVisibleTimetable(channelIds, weekStart) {
  await ensureAuthenticated();
  const found = new Set();
  const ids = [...new Set(channelIds)];
  for (let i = 0; i < ids.length; i += 10) {
    const snapshot = await db.collection('timetables')
      .where('ch', 'in', ids.slice(i, i + 10))
      .where('ws', '==', weekStart)
      .where('h', '==', false)
      .where('r', '==', false)
      .get();
    snapshot.forEach((doc) => found.add(doc.data().ch));
  }
  return found;
}

console.log('✅ Firebase Service loaded');
