// Firebase 서비스 레이어
// Firestore와의 모든 통신을 담당

// 캐시로만 쓰는 chrome.storage.local 키 접두어.
// storage.local에는 설정/사용자 데이터(channelDirectory, externalUpload*, API 키 등)도
// 함께 들어 있으므로 clear()로 전체를 비우면 안 된다.
const CACHE_KEY_PREFIXES = ['timetables_', 'user_votes_'];

/**
 * 시간표/투표 캐시만 선택적으로 무효화한다.
 * (과거 chrome.storage.local.clear()를 쓰다가 외부 업로드 설정과 채널 목록이
 *  함께 삭제되는 문제가 있었다 — 접두어로 한정한다.)
 */
async function clearTimetableCaches() {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) =>
    CACHE_KEY_PREFIXES.some((prefix) => k.startsWith(prefix))
  );
  if (keys.length > 0) {
    await chrome.storage.local.remove(keys);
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
  // 캐시 확인
  // 빈 결과는 캐시를 신뢰하지 않음 (다른 사용자가 등록했을 때 즉시 반영되게)
  const cacheKey = `timetables_${channelId}_${weekStartCompact}`;
  const cached = await getCache(cacheKey, 60 * 60 * 1000); // 1시간 캐시

  if (cached && cached.length > 0) {
    console.log('📦 캐시에서 시간표 로드:', cached.length, '개');
    return cached;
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
  await chrome.storage.local.remove(cacheKey);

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

  await db.runTransaction(async (transaction) => {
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
        return;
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
  });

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

  await db.runTransaction(async (transaction) => {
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
  });

  // 캐시 무효화
  await clearTimetableCaches();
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

const GROUP_REPORT_TYPE_SET = new Set(['new', 'add', 'remove', 'rename', 'gone']);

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
  if (type !== 'new' && !groupId) throw new Error('대상 그룹이 없습니다.');

  const ch = Array.from(new Set(channelIds)).sort();

  // 같은 내용으로 대기 중인 내 제보가 있으면 중복 접수하지 않는다
  const mine = await db.collection('groupReports')
    .where('uid', '==', uid)
    .where('st', '==', 'p')
    .get();
  const sameKey = (d) =>
    d.t === type &&
    (d.gid || null) === (groupId || null) &&
    (type === 'new' ? (d.ch || []).join(',') === ch.join(',') : true);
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

// ==================== 관리자 전용 함수 ====================

/**
 * 관리자 대시보드 통계 조회
 * @returns {Promise<Object>} 통계 데이터
 */
async function getAdminStats() {
  await ensureAuthenticated();

  console.log('📊 관리자 통계 조회 중...');

  const [total, removed, hidden, pendingReports] = await Promise.all([
    // 전체 시간표 (활성)
    db.collection('timetables')
      .where('r', '==', false)
      .where('h', '==', false)
      .get()
      .then(snap => snap.size),

    // 삭제된 시간표
    db.collection('timetables')
      .where('r', '==', true)
      .get()
      .then(snap => snap.size),

    // 숨겨진 시간표
    db.collection('timetables')
      .where('h', '==', true)
      .where('r', '==', false)
      .get()
      .then(snap => snap.size),

    // 대기 중 신고
    db.collection('reports')
      .where('st', '==', 'p')
      .get()
      .then(snap => snap.size)
  ]);

  return { total, removed, hidden, pendingReports };
}

/**
 * 신고 목록 조회
 * @param {string} status 'p' (pending), 'a' (approved), 'r' (rejected)
 * @returns {Promise<Array>}
 */
async function getReports(status) {
  await ensureAuthenticated();

  console.log('🚨 신고 조회:', status);

  const snapshot = await db.collection('reports')
    .where('st', '==', status)
    .orderBy('at', 'desc')
    .limit(50)
    .get();

  const reports = [];
  snapshot.forEach(doc => {
    const data = doc.data();
    reports.push({
      id: doc.id,
      timetableId: data.tid,
      reportedBy: data.uid,
      reason: data.rsn,
      reportedAt: new Date(data.at),
      status: data.st
    });
  });

  console.log('✅ 신고 조회 완료:', reports.length, '개');
  return reports;
}

/**
 * 신고 승인 (시간표 삭제)
 * @param {string} reportId
 * @param {string} timetableId
 */
async function approveReportAdmin(reportId, timetableId) {
  await ensureAuthenticated();

  console.log('✅ 신고 승인:', reportId, timetableId);

  await db.runTransaction(async (transaction) => {
    const reportRef = db.collection('reports').doc(reportId);
    const timetableRef = db.collection('timetables').doc(timetableId);

    // 신고 상태 업데이트
    transaction.update(reportRef, { st: 'a' });

    // 시간표 삭제 (r=true)
    transaction.update(timetableRef, { r: true });
  });

  console.log('✅ 신고 승인 완료');
}

/**
 * 신고 거부
 * @param {string} reportId
 */
async function rejectReportAdmin(reportId) {
  await ensureAuthenticated();

  console.log('❌ 신고 거부:', reportId);

  await db.collection('reports').doc(reportId).update({ st: 'r' });

  console.log('✅ 신고 거부 완료');
}

/**
 * 삭제된 시간표 목록 조회
 * @returns {Promise<Array>}
 */
async function getRemovedTimetables() {
  await ensureAuthenticated();

  console.log('🗑️ 삭제된 시간표 조회 중...');

  const snapshot = await db.collection('timetables')
    .where('r', '==', true)
    .orderBy('at', 'desc')
    .limit(50)
    .get();

  const timetables = [];
  snapshot.forEach(doc => {
    timetables.push(expandTimetable(doc));
  });

  console.log('✅ 삭제된 시간표 조회 완료:', timetables.length, '개');
  return timetables;
}

/**
 * 시간표 복구 (관리자 ID로 변경)
 * @param {string} timetableId
 */
async function restoreTimetableAdmin(timetableId) {
  await ensureAuthenticated();

  const adminUid = auth.currentUser.uid;

  console.log('♻️ 시간표 복구 (관리자 ID로):', timetableId);

  await db.collection('timetables').doc(timetableId).update({
    r: false,
    uid: adminUid // 관리자 ID로 변경
  });

  console.log('✅ 시간표 복구 완료');
}

/**
 * 시간표 영구 삭제
 * @param {string} timetableId
 */
async function permanentlyDeleteTimetableAdmin(timetableId) {
  await ensureAuthenticated();

  console.log('🗑️ 시간표 영구 삭제:', timetableId);

  await db.collection('timetables').doc(timetableId).delete();

  console.log('✅ 시간표 영구 삭제 완료');
}

/**
 * 숨겨진 시간표 목록 조회
 * @returns {Promise<Array>}
 */
async function getHiddenTimetables() {
  await ensureAuthenticated();

  console.log('👁️ 숨겨진 시간표 조회 중...');

  const snapshot = await db.collection('timetables')
    .where('h', '==', true)
    .where('r', '==', false)
    .orderBy('at', 'desc')
    .limit(50)
    .get();

  const timetables = [];
  snapshot.forEach(doc => {
    timetables.push(expandTimetable(doc));
  });

  console.log('✅ 숨겨진 시간표 조회 완료:', timetables.length, '개');
  return timetables;
}

/**
 * 시간표 숨김 해제
 * @param {string} timetableId
 */
async function unhideTimetableAdmin(timetableId) {
  await ensureAuthenticated();

  console.log('👁️ 시간표 숨김 해제:', timetableId);

  await db.collection('timetables').doc(timetableId).update({ h: false });

  console.log('✅ 시간표 숨김 해제 완료');
}

/**
 * 시간표 삭제 (관리자용)
 * @param {string} timetableId
 */
async function deleteTimetableAdmin(timetableId) {
  await ensureAuthenticated();

  console.log('🗑️ 시간표 삭제 (관리자):', timetableId);

  await db.collection('timetables').doc(timetableId).update({ r: true });

  console.log('✅ 시간표 삭제 완료');
}

/**
 * ID로 시간표 조회
 * @param {string} timetableId
 * @returns {Promise<Object|null>}
 */
async function getTimetableById(timetableId) {
  await ensureAuthenticated();

  console.log('🔍 시간표 조회:', timetableId);

  const doc = await db.collection('timetables').doc(timetableId).get();

  if (!doc.exists) {
    return null;
  }

  return expandTimetable(doc);
}

/**
 * 전체 시간표 조회 (관리자용)
 * @param {string} channelId 선택적 채널 ID 필터
 * @param {number} limit 조회할 최대 개수
 * @returns {Promise<Array>}
 */
async function getAllTimetables(channelId = null, limit = 100) {
  await ensureAuthenticated();

  console.log('📋 전체 시간표 조회:', channelId || '전체');

  let query = db.collection('timetables')
    .where('r', '==', false)
    .where('h', '==', false)
    .orderBy('at', 'desc')
    .limit(limit);

  // 채널 ID 필터
  if (channelId) {
    query = db.collection('timetables')
      .where('cid', '==', channelId)
      .where('r', '==', false)
      .where('h', '==', false)
      .orderBy('at', 'desc')
      .limit(limit);
  }

  const snapshot = await query.get();

  const timetables = [];
  snapshot.forEach(doc => {
    timetables.push(expandTimetable(doc));
  });

  console.log('✅ 전체 시간표 조회 완료:', timetables.length, '개');
  return timetables;
}

/**
 * 시간표 이미지 URL 수정 (관리자용)
 * @param {string} timetableId
 * @param {string} newImageUrl
 * @returns {Promise<void>}
 */
async function updateTimetableImageUrl(timetableId, newImageUrl) {
  await ensureAuthenticated();

  console.log('🖼️ 시간표 이미지 URL 수정:', timetableId, newImageUrl);

  // URL 검증
  if (!newImageUrl.startsWith('http://') && !newImageUrl.startsWith('https://')) {
    throw new Error('유효한 이미지 URL이 아닙니다. (http:// 또는 https://로 시작해야 합니다)');
  }

  await db.collection('timetables').doc(timetableId).update({
    img: newImageUrl
  });

  console.log('✅ 시간표 이미지 URL 수정 완료');

  // 캐시 무효화
  await clearTimetableCaches();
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
  try {
    const snapshot = await db.collection('streamerGroups').get();
    return snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));
  } catch (error) {
    console.error('❌ 그룹 목록 가져오기 실패:', error);
    return [];
  }
}

/**
 * 특정 채널이 속한 그룹 찾기
 * @param {string} channelId - 채널 ID
 * @returns {Promise<Object|null>} 그룹 정보 또는 null
 */
async function getGroupForChannel(channelId) {
  try {
    const groups = await getStreamerGroups();
    const group = groups.find(g => g.channelIds && g.channelIds.includes(channelId));
    return group || null;
  } catch (error) {
    console.error('❌ 채널 그룹 찾기 실패:', error);
    return null;
  }
}

/**
 * 스트리머 그룹 추가
 * @param {string} name - 그룹 이름
 * @param {Array<string>} channelIds - 채널 ID 목록
 * @returns {Promise<string|null>} 생성된 그룹 ID 또는 null
 */
async function addStreamerGroup(name, channelIds) {
  try {
    const docRef = await db.collection('streamerGroups').add({
      name: name,
      channelIds: channelIds,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    console.log('✅ 그룹 추가 성공:', docRef.id);
    return docRef.id;
  } catch (error) {
    console.error('❌ 그룹 추가 실패:', error);
    return null;
  }
}

/**
 * 스트리머 그룹 수정
 * @param {string} groupId - 그룹 ID
 * @param {string} name - 그룹 이름
 * @param {Array<string>} channelIds - 채널 ID 목록
 * @returns {Promise<boolean>} 성공 여부
 */
async function updateStreamerGroup(groupId, name, channelIds) {
  try {
    await db.collection('streamerGroups').doc(groupId).update({
      name: name,
      channelIds: channelIds,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    console.log('✅ 그룹 수정 성공:', groupId);
    return true;
  } catch (error) {
    console.error('❌ 그룹 수정 실패:', error);
    return false;
  }
}

/**
 * 스트리머 그룹 삭제
 * @param {string} groupId - 그룹 ID
 * @returns {Promise<boolean>} 성공 여부
 */
async function deleteStreamerGroup(groupId) {
  try {
    await db.collection('streamerGroups').doc(groupId).delete();
    console.log('✅ 그룹 삭제 성공:', groupId);
    return true;
  } catch (error) {
    console.error('❌ 그룹 삭제 실패:', error);
    return false;
  }
}

// ============================================================
// 그룹 제보 처리 (관리자)
// ============================================================

/**
 * 그룹 제보 목록 (관리자)
 * st 단일 등식 + 클라이언트 정렬 — 복합 인덱스 없이 동작하도록.
 * @param {'p'|'a'|'r'} status
 */
async function getGroupReportsAdmin(status) {
  await ensureAuthenticated();
  const snapshot = await db.collection('groupReports')
    .where('st', '==', status)
    .limit(200)
    .get();
  return snapshot.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}

/** 대기 중 그룹 제보 수 (관리자 탭 배지용) */
async function countPendingGroupReports() {
  await ensureAuthenticated();
  const snapshot = await db.collection('groupReports').where('st', '==', 'p').get();
  return snapshot.size;
}

/**
 * 그룹 제보를 streamerGroups에 반영하고 제보를 '반영됨'으로 표시한다. (관리자)
 * 그룹 변경과 제보 상태 변경을 한 트랜잭션으로 묶는다.
 *
 * @param {string} reportId
 * @param {object} opts
 * @param {string} [opts.name] 새 그룹 / 이름 수정 시 관리자가 확정한 이름
 * @returns {Promise<{action: string, groupId: string|null}>}
 */
async function applyGroupReportAdmin(reportId, { name } = {}) {
  await ensureAuthenticated();
  const reportRef = db.collection('groupReports').doc(reportId);
  const groups = db.collection('streamerGroups');
  const now = firebase.firestore.FieldValue.serverTimestamp();

  return db.runTransaction(async (tx) => {
    const reportSnap = await tx.get(reportRef);
    if (!reportSnap.exists) throw new Error('제보를 찾을 수 없습니다.');
    const r = reportSnap.data();
    if (r.st !== 'p') throw new Error('이미 처리된 제보입니다.');

    let result;

    if (r.t === 'new') {
      const finalName = (name || r.nm || '').trim();
      if (!finalName) throw new Error('그룹 이름을 정해 주세요.');
      if (!r.ch || r.ch.length < 2) throw new Error('멤버가 2명 이상이어야 합니다.');
      const groupRef = groups.doc();
      tx.set(groupRef, { name: finalName, channelIds: r.ch, createdAt: now });
      result = { action: 'created', groupId: groupRef.id };
    } else {
      const groupRef = groups.doc(r.gid);
      const groupSnap = await tx.get(groupRef);
      if (!groupSnap.exists) throw new Error('대상 그룹이 이미 없습니다. 거절로 처리해 주세요.');
      const g = groupSnap.data();
      const members = g.channelIds || [];

      if (r.t === 'gone') {
        tx.delete(groupRef);
        result = { action: 'deleted', groupId: r.gid };
      } else if (r.t === 'rename') {
        const finalName = (name || r.nm || '').trim();
        if (!finalName) throw new Error('새 그룹 이름이 비어 있습니다.');
        tx.update(groupRef, { name: finalName, updatedAt: now });
        result = { action: 'renamed', groupId: r.gid };
      } else if (r.t === 'add') {
        const next = Array.from(new Set([...members, ...(r.ch || [])]));
        tx.update(groupRef, { channelIds: next, updatedAt: now });
        result = { action: 'updated', groupId: r.gid };
      } else if (r.t === 'remove') {
        const drop = new Set(r.ch || []);
        const next = members.filter((id) => !drop.has(id));
        if (next.length === 0) {
          // 모두 빠지면 그룹 자체를 정리한다
          tx.delete(groupRef);
          result = { action: 'deleted', groupId: r.gid };
        } else {
          tx.update(groupRef, { channelIds: next, updatedAt: now });
          result = { action: 'updated', groupId: r.gid };
        }
      } else {
        throw new Error('알 수 없는 제보 유형: ' + r.t);
      }
    }

    tx.update(reportRef, { st: 'a', ht: Date.now() });
    return result;
  });
}

/** 그룹 제보 거절 (관리자) */
async function rejectGroupReportAdmin(reportId) {
  await ensureAuthenticated();
  await db.collection('groupReports').doc(reportId).update({ st: 'r', ht: Date.now() });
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
 * 내가 업로드한 시간표의 채널 ID 목록을 distinct로 반환.
 * 외부 사이트 업로드 기능에서 채널 자동 추천에 사용.
 */
async function getMyUploadedChannelIds(uid) {
  if (!uid) return [];
  try {
    const snapshot = await db.collection('timetables').where('uid', '==', uid).get();
    const set = new Set();
    snapshot.forEach(doc => {
      const ch = doc.data().ch;
      if (ch) set.add(ch);
    });
    return Array.from(set);
  } catch (error) {
    console.error('❌ 내 업로드 채널 목록 조회 실패:', error);
    return [];
  }
}

console.log('✅ Firebase Service loaded');
