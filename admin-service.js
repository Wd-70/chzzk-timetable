// 관리자 전용 Firestore 조회·처리 (admin.html에서만 로드)
//
// 화면 코드(admin.js)는 AdminData만 부른다. 그래서 화면을 시험할 때는
// AdminData의 메서드만 바꿔 끼우면 된다.
//
// 인덱스: 아래 쿼리는 모두 기존 복합 인덱스(r/h + at desc, reports st + at desc)나
// 단일 필드 등식만 쓴다. 채널·주차 필터는 단일 등식으로 가져와 상태/정렬을 클라이언트에서 처리한다.
// (관리자는 보안 규칙의 isAdmin()으로 h/r 조건 없이 읽을 수 있다)
//
// 의존: firebase-config.js(db, auth), utils.js(expandTimetable), firebase-service.js(ensureAuthenticated),
//       image-host.js(deleteHostedImageByUrl)

const TIMETABLE_STATES = ['active', 'hidden', 'removed'];

/** 그룹을 고친 뒤: 이 기기의 그룹 보관본을 지우고, 이번 주 현황에 그룹 변경 시각을 적어 다른 기기도 다시 읽게 한다 */
async function groupsChanged() {
  await clearStreamerGroupsCache();
  await TimetableStatus.markGroupsChanged();
}

/** 문서 → 화면용 시간표 (hr: 관리자가 숨김을 확인했는지) */
function toAdminTimetable(doc) {
  const data = doc.data();
  return { ...expandTimetable(doc), reviewedHidden: !!data.hr };
}

function timetableStateOf(t) {
  if (t.isRemoved) return 'removed';
  if (t.isHidden) return 'hidden';
  return 'active';
}

/**
 * 개수 세기. 집계 쿼리(count)를 쓸 수 있으면 문서를 읽지 않고 센다.
 * 지금 쓰는 compat SDK(10.x)에는 count()가 없어 문서를 읽어 센다.
 * 그래서 수가 많은 '공개 시간표 전체'는 세지 않는다.
 */
async function countQuery(query) {
  if (typeof query.count === 'function') {
    try {
      const snap = await query.count().get();
      return snap.data().count;
    } catch (error) {
      console.warn('집계 쿼리 실패, 문서 수로 대체:', error);
    }
  }
  return (await query.get()).size;
}

/** 'in'은 10개까지라 나눠서 문서 ID로 조회 */
async function getDocsByIds(collection, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  const result = new Map();
  for (let i = 0; i < unique.length; i += 10) {
    const chunk = unique.slice(i, i + 10);
    const snap = await db
      .collection(collection)
      .where(firebase.firestore.FieldPath.documentId(), 'in', chunk)
      .get();
    snap.forEach((doc) => result.set(doc.id, doc));
  }
  return result;
}

const AdminData = {
  // ==========================================================
  // 개수 (상단 배지)
  // ==========================================================
  async counts() {
    await ensureAuthenticated();
    const tt = db.collection('timetables');
    const [reports, groupReports, removed, hiddenSnap] = await Promise.all([
      countQuery(db.collection('reports').where('st', '==', 'p')),
      countQuery(db.collection('groupReports').where('st', '==', 'p')),
      countQuery(tt.where('r', '==', true)),
      // 숨김은 '검토 필요' 여부(hr)를 봐야 해서 문서를 읽는다 (보통 수가 적다)
      tt.where('h', '==', true).where('r', '==', false).get(),
    ]);
    let hiddenNeedsReview = 0;
    hiddenSnap.forEach((doc) => {
      if (!doc.data().hr) hiddenNeedsReview++;
    });
    return {
      reports,
      groupReports,
      hiddenNeedsReview,
      inbox: reports + groupReports + hiddenNeedsReview,
      hidden: hiddenSnap.size,
      removed,
    };
  },

  // ==========================================================
  // 시간표
  // ==========================================================

  /**
   * @param {object} opts
   * @param {'active'|'hidden'|'removed'} opts.state
   * @param {string|null} opts.channelId 채널 필터 (있으면 페이지 없이 전부)
   * @param {string|null} opts.weekStart 주차 필터 "20261130"
   * @param {object|null} opts.cursor 다음 페이지 시작점 (이전 결과의 cursor)
   * @returns {Promise<{items: object[], cursor: object|null, hasMore: boolean}>}
   */
  async listTimetables({ state = 'active', channelId = null, weekStart = null, cursor = null, pageSize = 48 } = {}) {
    await ensureAuthenticated();
    const tt = db.collection('timetables');

    // 채널 / 주차 필터: 단일 등식으로 가져와 클라이언트에서 거른다
    if (channelId || weekStart) {
      let query = channelId ? tt.where('ch', '==', channelId) : tt.where('ws', '==', weekStart);
      const snap = await query.get();
      const items = snap.docs
        .map(toAdminTimetable)
        .filter((t) => timetableStateOf(t) === state)
        .filter((t) => !weekStart || t.weekStartCompact === weekStart)
        .sort((a, b) => b.uploadedAt - a.uploadedAt);
      return { items, cursor: null, hasMore: false };
    }

    let query;
    if (state === 'active') query = tt.where('r', '==', false).where('h', '==', false);
    else if (state === 'hidden') query = tt.where('h', '==', true).where('r', '==', false);
    else query = tt.where('r', '==', true);
    query = query.orderBy('at', 'desc');
    if (cursor) query = query.startAfter(cursor);

    const snap = await query.limit(pageSize).get();
    return {
      items: snap.docs.map(toAdminTimetable),
      cursor: snap.docs[snap.docs.length - 1] || null,
      hasMore: snap.docs.length === pageSize,
    };
  },

  /** 숨김 중 아직 관리자가 확인하지 않은 것 (자동 숨김 등) */
  async listHiddenForReview() {
    await ensureAuthenticated();
    const snap = await db.collection('timetables').where('h', '==', true).where('r', '==', false).get();
    return snap.docs
      .map(toAdminTimetable)
      .filter((t) => !t.reviewedHidden)
      .sort((a, b) => b.uploadedAt - a.uploadedAt);
  },

  async setFields(timetableId, fields) {
    await ensureAuthenticated();
    await db.collection('timetables').doc(timetableId).update(fields);
    // 숨김 · 삭제 · 복구는 공개 개수가 바뀐다 → 이번 주 현황을 실제 개수로 맞춘다
    if ('h' in fields || 'r' in fields) await AdminData.syncStatus(timetableId);
  },

  /**
   * 그 시간표의 채널 · 주차 공개 개수를 세어 이번 주 현황(timetable-status.js)에 적는다.
   * 관리자 작업은 앞뒤 상태가 여러 갈래라 ±1 대신 다시 센다 (현황이 지켜보는 주차만).
   */
  async syncStatus(timetableId) {
    try {
      const snap = await db.collection('timetables').doc(timetableId).get();
      const d = snap.data();
      if (!d || !isStatusTrackedWeek(d.ws)) return;
      const n = await countQuery(
        db.collection('timetables').where('ch', '==', d.ch).where('ws', '==', d.ws).where('h', '==', false).where('r', '==', false)
      );
      await TimetableStatus.setCount(d.ch, d.ws, n);
    } catch (error) {
      console.warn('이번 주 현황 맞추기 실패:', error);
    }
  },

  /** 관리자가 숨김 — 직접 숨긴 것은 검토함에 올리지 않는다 */
  hide: (id) => AdminData.setFields(id, { h: true, hr: true }),
  /** 숨김 해제 (다음 투표에서 다시 자동 숨김될 수 있다) */
  unhide: (id) => AdminData.setFields(id, { h: false, hr: false }),
  /** 숨김 유지 — 검토함에서만 내린다 */
  keepHidden: (id) => AdminData.setFields(id, { hr: true }),
  /** 휴지통으로 (복구 가능) */
  softDelete: (id) => AdminData.setFields(id, { r: true }),

  /** 휴지통에서 복구. 기존 정책대로 업로더를 관리자로 바꾼다. */
  async restore(id) {
    await ensureAuthenticated();
    await AdminData.setFields(id, { r: false, uid: auth.currentUser.uid });
  },

  /**
   * 영구 삭제. 직접 업로드한 이미지면 이미지도 정리한다.
   * 이미지 정리 실패가 시간표 삭제를 막지 않도록 실패 사유만 돌려준다.
   * @returns {Promise<string|null>} 이미지 정리 실패 사유
   */
  async permanentlyDelete(timetable) {
    await ensureAuthenticated();
    let imageError = null;
    if (timetable.imageUrl && isImageHostSupported()) {
      try {
        await deleteHostedImageByUrl(timetable.imageUrl);
      } catch (error) {
        console.warn('업로드 이미지 삭제 실패:', timetable.imageUrl, error);
        imageError = error.message;
      }
    }
    await db.collection('timetables').doc(timetable.id).delete();
    return imageError;
  },

  async updateImageUrl(id, url) {
    // firestore.rules의 isValidImageUrl과 같은 조건
    if (!/^https:\/\/[^ "<>]+$/.test(url) || url.length > 2048) {
      throw new Error('https://로 시작하고 공백·따옴표·꺾쇠가 없는 이미지 주소여야 해요.');
    }
    await AdminData.setFields(id, { img: url });
  },

  // ==========================================================
  // 시간표 신고
  // ==========================================================

  /**
   * 신고 목록 + 대상 시간표 (시간표는 ID 묶음 조회로 한 번에)
   * @returns {Promise<Array<{id, timetableId, reportedBy, reason, reportedAt, status, timetable}>>}
   */
  async listReports(status, limit = 100) {
    await ensureAuthenticated();
    const snap = await db
      .collection('reports')
      .where('st', '==', status)
      .orderBy('at', 'desc')
      .limit(limit)
      .get();
    const reports = snap.docs.map((doc) => {
      const d = doc.data();
      return {
        id: doc.id,
        timetableId: d.tid,
        reportedBy: d.uid,
        reason: d.rsn || '',
        reportedAt: new Date(d.at),
        handledAt: d.ht ? new Date(d.ht) : null, // 처리한 때 (이 기록을 남기기 전에 처리한 신고는 없음)
        status: d.st,
      };
    });
    const docs = await getDocsByIds('timetables', reports.map((r) => r.timetableId));
    for (const r of reports) {
      const doc = docs.get(r.timetableId);
      r.timetable = doc ? toAdminTimetable(doc) : null;
    }
    return reports;
  },

  /**
   * 같은 시간표에 대한 신고들을 한 번에 처리한다.
   * accept면 시간표를 휴지통으로 보낸다.
   */
  async resolveReports(reportIds, timetableId, accept) {
    await ensureAuthenticated();
    const batch = db.batch();
    const ht = Date.now();
    for (const id of reportIds) {
      batch.update(db.collection('reports').doc(id), { st: accept ? 'a' : 'r', ht });
    }
    if (accept && timetableId) {
      batch.update(db.collection('timetables').doc(timetableId), { r: true });
    }
    await batch.commit();
    if (accept && timetableId) await AdminData.syncStatus(timetableId);
  },

  /** resolveReports 되돌리기 */
  async reopenReports(reportIds, timetableId, wasAccepted) {
    await ensureAuthenticated();
    const batch = db.batch();
    for (const id of reportIds) {
      batch.update(db.collection('reports').doc(id), { st: 'p', ht: null });
    }
    if (wasAccepted && timetableId) {
      batch.update(db.collection('timetables').doc(timetableId), { r: false });
    }
    await batch.commit();
    if (wasAccepted && timetableId) await AdminData.syncStatus(timetableId);
  },

  // ==========================================================
  // 그룹
  // ==========================================================

  async listGroups() {
    await ensureAuthenticated();
    const snap = await db.collection('streamerGroups').get();
    return snap.docs
      .map((doc) => ({ id: doc.id, ...doc.data(), channelIds: doc.data().channelIds || [] }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
  },

  async createGroup(name, channelIds) {
    await ensureAuthenticated();
    const ref = await db.collection('streamerGroups').add({
      name,
      channelIds,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
    await groupsChanged();
    return ref.id;
  },

  async updateGroup(groupId, name, channelIds) {
    await ensureAuthenticated();
    await db.collection('streamerGroups').doc(groupId).update({
      name,
      channelIds,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
    await groupsChanged();
  },

  async deleteGroup(groupId) {
    await ensureAuthenticated();
    await db.collection('streamerGroups').doc(groupId).delete();
    await groupsChanged();
  },

  /** 이번 주(또는 주어진 주차)에 공개 시간표가 있는 채널 집합 — 쿼리 1회 */
  async channelsWithTimetable(weekStart) {
    await ensureAuthenticated();
    const snap = await db.collection('timetables').where('ws', '==', weekStart).get();
    const set = new Set();
    snap.forEach((doc) => {
      const d = doc.data();
      if (!d.r && !d.h && d.ch) set.add(d.ch);
    });
    return set;
  },

  // ==========================================================
  // 그룹 제보
  // ==========================================================

  /** st 단일 등식 + 클라이언트 정렬 — 복합 인덱스 없이 동작 */
  async listGroupReports(status, limit = 200) {
    await ensureAuthenticated();
    const snap = await db.collection('groupReports').where('st', '==', status).limit(limit).get();
    return snap.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => (b.at || 0) - (a.at || 0));
  },

  /** 기타 제보: 그룹 변경 없이 '처리 완료'로만 표시 (관리자가 직접 정리한 뒤) */
  async resolveGroupReport(reportId) {
    await ensureAuthenticated();
    await db.collection('groupReports').doc(reportId).update({ st: 'a', ht: Date.now() });
  },

  async rejectGroupReport(reportId) {
    await ensureAuthenticated();
    await db.collection('groupReports').doc(reportId).update({ st: 'r', ht: Date.now() });
  },

  async reopenGroupReport(reportId) {
    await ensureAuthenticated();
    await db.collection('groupReports').doc(reportId).update({ st: 'p', ht: null });
  },

  /**
   * 그룹 제보를 streamerGroups에 반영하고 제보를 '반영됨'으로 표시한다.
   * 그룹 변경과 제보 상태 변경을 한 트랜잭션으로 묶는다.
   * @param {string} reportId
   * @param {object} opts
   * @param {string} [opts.name] 새 그룹 / 이름 수정 시 관리자가 확정한 이름
   * @returns {Promise<{action: string, groupId: string|null}>}
   */
  async applyGroupReport(reportId, { name } = {}) {
    await ensureAuthenticated();
    const reportRef = db.collection('groupReports').doc(reportId);
    const groups = db.collection('streamerGroups');
    const now = firebase.firestore.FieldValue.serverTimestamp();

    const applied = await db.runTransaction(async (tx) => {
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
        const members = groupSnap.data().channelIds || [];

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
            tx.delete(groupRef); // 모두 빠지면 그룹 자체를 정리한다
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
    await groupsChanged();
    return applied;
  },
};
