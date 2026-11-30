// 관리자 페이지 로직

// 현재 상태
let currentTab = 'reports';
let currentReportStatus = 'p'; // pending

// Note: getChannelInfo 함수는 utils.js에서 제공됩니다.

// 초기화
document.addEventListener('DOMContentLoaded', async () => {
  console.log('🔧 관리자 페이지 초기화');

  try {
    // 인증 확인
    await ensureAuthenticated();
    const user = auth.currentUser;

    // 관리자 권한 체크 (Firestore /config/admins 기반)
    if (!(await checkIsAdmin(user.uid))) {
      showNoAccess(user.uid);
      return;
    }

    // 관리자 패널 표시
    showAdminPanel(user.uid);

    // 대시보드 로드
    await loadDashboard();

    // 초기 탭 로드
    await loadTabContent('reports');

    // 이벤트 리스너 설정
    setupEventListeners();

  } catch (error) {
    console.error('초기화 오류:', error);
    alert('초기화 중 오류가 발생했습니다: ' + error.message);
  }
});

// 권한 없음 표시
function showNoAccess(uid) {
  document.getElementById('authCheck').style.display = 'none';
  document.getElementById('noAccess').style.display = 'flex';
  document.getElementById('currentUserId').textContent = uid;
}

// 관리자 패널 표시
function showAdminPanel(uid) {
  document.getElementById('authCheck').style.display = 'none';
  document.getElementById('adminPanel').style.display = 'block';
  document.getElementById('adminUserId').textContent = uid.slice(0, 12) + '...';
}

// 대시보드 로드
async function loadDashboard() {
  try {
    const stats = await getAdminStats();

    document.getElementById('totalTimetables').textContent = stats.total;
    document.getElementById('pendingReports').textContent = stats.pendingReports;
    document.getElementById('removedTimetables').textContent = stats.removed;
    document.getElementById('hiddenTimetables').textContent = stats.hidden;

    console.log('✅ 대시보드 로드 완료:', stats);
  } catch (error) {
    console.error('대시보드 로드 오류:', error);
  }
  // 그룹 제보 탭 배지 (admin-group-reports.js)
  refreshGroupReportBadge();
}

// 탭 컨텐츠 로드
async function loadTabContent(tab) {
  currentTab = tab;

  // 탭 버튼 활성화
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });

  // 탭 패널 활성화
  document.querySelectorAll('.tab-pane').forEach(pane => {
    pane.classList.toggle('active', pane.id === `tab-${tab}`);
  });

  // 데이터 로드
  switch (tab) {
    case 'reports':
      await loadReports(currentReportStatus);
      break;
    case 'removed':
      await loadRemovedTimetables();
      break;
    case 'hidden':
      await loadHiddenTimetables();
      break;
    case 'all':
      await loadAllTimetables();
      break;
    case 'groups':
      await loadGroups();
      break;
    case 'groupReports':
      await loadGroupReports();
      break;
  }
}

// 신고 목록 로드
async function loadReports(status) {
  const container = document.getElementById('reportsList');
  container.innerHTML = '<div class="loading">신고 목록을 불러오는 중...</div>';

  try {
    const reports = await getReports(status);

    if (reports.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">📋</div>
          <p>신고가 없습니다.</p>
        </div>
      `;
      return;
    }

    // 각 신고에 대해 시간표 정보 가져오기
    const reportsWithTimetables = await Promise.all(
      reports.map(async (report) => {
        const timetable = await getTimetableById(report.timetableId);
        return { ...report, timetable };
      })
    );

    container.innerHTML = reportsWithTimetables.map(report => {
      const tt = report.timetable;
      const hasImage = tt && tt.imageUrl;

      return `
        <div class="data-item" data-id="${report.id}" ${tt ? `data-channel-id="${tt.channelId}"` : ''}>
          <div class="item-header">
            <div class="item-info">
              <div class="item-title ${tt ? 'channel-title' : ''}">
                ${tt ? `채널: <span class="channel-name">불러오는 중...</span>` : `시간표 ID: ${report.timetableId}`}
              </div>
              <div class="item-meta">
                ${tt ? `<span>📅 ${tt.weekStart} ~ ${tt.weekEnd}</span>` : ''}
                <span>🚨 신고: ${getRelativeTime(report.reportedAt)}</span>
                <span>👤 신고자: ${report.reportedBy.slice(0, 8)}...</span>
                <span class="status-badge status-${status === 'p' ? 'pending' : status === 'a' ? 'approved' : 'rejected'}">
                  ${status === 'p' ? '대기 중' : status === 'a' ? '승인됨' : '거부됨'}
                </span>
              </div>
            </div>
            <div class="item-actions">
              ${status === 'p' ? `
                <button class="btn btn-approve" data-action="approve-report" data-report-id="${report.id}" data-timetable-id="${report.timetableId}">
                  ✅ 승인 (삭제)
                </button>
                <button class="btn btn-reject" data-action="reject-report" data-report-id="${report.id}">
                  ❌ 거부
                </button>
              ` : ''}
            </div>
          </div>
          <div class="item-content">
            ${hasImage ? `<img src="${tt.imageUrl}" alt="시간표" class="item-image" data-image-url="${tt.imageUrl}" />` : '<p style="color: #999;">시간표가 삭제되었거나 찾을 수 없습니다.</p>'}
            <div class="item-reason">
              <strong>신고 사유:</strong> ${report.reason}
            </div>
          </div>
        </div>
      `;
    }).join('');

    // 이미지 클릭 이벤트 추가
    container.querySelectorAll('.item-image').forEach(img => {
      img.addEventListener('click', () => {
        showImageModal(img.getAttribute('data-image-url'));
      });
      img.style.cursor = 'pointer';
    });

    // 채널 정보 가져오기
    const channelIds = new Set();
    reportsWithTimetables.forEach(report => {
      if (report.timetable) {
        channelIds.add(report.timetable.channelId);
      }
    });

    for (const channelId of channelIds) {
      const channelInfo = await getChannelInfo(channelId);
      container.querySelectorAll(`[data-channel-id="${channelId}"] .channel-name`).forEach(el => {
        el.textContent = channelInfo.name;
      });
    }

    // 체크박스 추가
    container.querySelectorAll('.data-item').forEach((item) => {
      const reportId = item.getAttribute('data-id');
      if (reportId) {
        addCheckboxToItem(item, reportId, 'reports');
      }
    });

    // 버튼 이벤트 리스너 추가
    setupActionListeners(container);

  } catch (error) {
    console.error('신고 로드 오류:', error);
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">❌</div>
        <p>오류가 발생했습니다.</p>
      </div>
    `;
  }
}

// 삭제된 시간표 로드
async function loadRemovedTimetables() {
  const container = document.getElementById('removedList');
  container.innerHTML = '<div class="loading">삭제된 시간표를 불러오는 중...</div>';

  try {
    const timetables = await getRemovedTimetables();

    if (timetables.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">📋</div>
          <p>삭제된 시간표가 없습니다.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = timetables.map(tt => `
      <div class="data-item" data-id="${tt.id}" data-channel-id="${tt.channelId}">
        <div class="item-header">
          <div class="item-info">
            <div class="item-title channel-title">
              채널: <span class="channel-name">불러오는 중...</span>
            </div>
            <div class="item-meta">
              <span>📅 ${tt.weekStart} ~ ${tt.weekEnd}</span>
              <span>👤 업로더: ${tt.uploadedBy ? tt.uploadedBy.slice(0, 8) + '...' : '알 수 없음'}</span>
              <span>👍 ${tt.likes}</span>
              <span>👎 ${tt.dislikes}</span>
              <span>👁️ ${tt.viewCount || 0}</span>
            </div>
          </div>
          <div class="item-actions">
            <button class="btn btn-restore" data-action="restore-timetable" data-timetable-id="${tt.id}">
              ♻️ 복구 (내 ID로)
            </button>
            <button class="btn btn-delete" data-action="permanently-delete" data-timetable-id="${tt.id}">
              🗑️ 영구 삭제
            </button>
          </div>
        </div>
        <div class="item-content">
          <img src="${tt.imageUrl}" alt="시간표" class="item-image" data-image-url="${tt.imageUrl}" />
          <div class="item-url">
            <div class="url-display">
              <strong>이미지 URL:</strong>
              <span class="url-text">${tt.imageUrl}</span>
              <button class="btn-edit-url" data-action="edit-url" data-timetable-id="${tt.id}">✏️ 수정</button>
            </div>
            <div class="url-edit" style="display: none;">
              <input type="text" class="url-input" value="${tt.imageUrl}" />
              <button class="btn btn-approve" data-action="save-url" data-timetable-id="${tt.id}">💾 저장</button>
              <button class="btn btn-reject" data-action="cancel-edit-url" data-timetable-id="${tt.id}">❌ 취소</button>
            </div>
          </div>
        </div>
      </div>
    `).join('');

    // 이미지 클릭 이벤트 추가
    container.querySelectorAll('.item-image').forEach(img => {
      img.addEventListener('click', function() {
        const imageUrl = this.getAttribute('data-image-url');
        showImageModal(imageUrl);
      });
    });

    // 채널 정보 비동기 로드
    container.querySelectorAll('.data-item').forEach(async (item) => {
      const channelId = item.getAttribute('data-channel-id');
      const channelNameSpan = item.querySelector('.channel-name');

      if (channelId && channelNameSpan) {
        const channelInfo = await getChannelInfo(channelId);
        channelNameSpan.textContent = `${channelInfo.name} (${channelId})`;
      }
    });

    // 체크박스 추가
    container.querySelectorAll('.data-item').forEach((item) => {
      const timetableId = item.getAttribute('data-id');
      if (timetableId) {
        addCheckboxToItem(item, timetableId, 'removed');
      }
    });

    // URL 편집 버튼 이벤트 리스너 추가
    setupUrlEditListeners(container);

  } catch (error) {
    console.error('삭제된 시간표 로드 오류:', error);
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">❌</div>
        <p>오류가 발생했습니다.</p>
      </div>
    `;
  }
}

// 숨겨진 시간표 로드
async function loadHiddenTimetables() {
  const container = document.getElementById('hiddenList');
  container.innerHTML = '<div class="loading">숨겨진 시간표를 불러오는 중...</div>';

  try {
    const timetables = await getHiddenTimetables();

    if (timetables.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">📋</div>
          <p>숨겨진 시간표가 없습니다.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = timetables.map(tt => `
      <div class="data-item" data-id="${tt.id}" data-channel-id="${tt.channelId}">
        <div class="item-header">
          <div class="item-info">
            <div class="item-title channel-title">
              채널: <span class="channel-name">불러오는 중...</span>
            </div>
            <div class="item-meta">
              <span>📅 ${tt.weekStart} ~ ${tt.weekEnd}</span>
              <span>👤 업로더: ${tt.uploadedBy ? tt.uploadedBy.slice(0, 8) + '...' : '알 수 없음'}</span>
              <span>👍 ${tt.likes}</span>
              <span>👎 ${tt.dislikes}</span>
              <span>👁️ ${tt.viewCount || 0}</span>
              <span style="color: #f44336;">점수: ${tt.score}</span>
            </div>
          </div>
          <div class="item-actions">
            <button class="btn btn-restore" data-action="unhide-timetable" data-timetable-id="${tt.id}">
              👁️ 숨김 해제
            </button>
            <button class="btn btn-delete" data-action="delete-timetable" data-timetable-id="${tt.id}">
              🗑️ 삭제
            </button>
          </div>
        </div>
        <div class="item-content">
          <img src="${tt.imageUrl}" alt="시간표" class="item-image" data-image-url="${tt.imageUrl}" />
          <div class="item-url">
            <div class="url-display">
              <strong>이미지 URL:</strong>
              <span class="url-text">${tt.imageUrl}</span>
              <button class="btn-edit-url" data-action="edit-url" data-timetable-id="${tt.id}">✏️ 수정</button>
            </div>
            <div class="url-edit" style="display: none;">
              <input type="text" class="url-input" value="${tt.imageUrl}" />
              <button class="btn btn-approve" data-action="save-url" data-timetable-id="${tt.id}">💾 저장</button>
              <button class="btn btn-reject" data-action="cancel-edit-url" data-timetable-id="${tt.id}">❌ 취소</button>
            </div>
          </div>
        </div>
      </div>
    `).join('');

    // 이미지 클릭 이벤트 추가
    container.querySelectorAll('.item-image').forEach(img => {
      img.addEventListener('click', function() {
        const imageUrl = this.getAttribute('data-image-url');
        showImageModal(imageUrl);
      });
    });

    // 채널 정보 비동기 로드
    container.querySelectorAll('.data-item').forEach(async (item) => {
      const channelId = item.getAttribute('data-channel-id');
      const channelNameSpan = item.querySelector('.channel-name');

      if (channelId && channelNameSpan) {
        const channelInfo = await getChannelInfo(channelId);
        channelNameSpan.textContent = `${channelInfo.name} (${channelId})`;
      }
    });

    // 체크박스 추가
    container.querySelectorAll('.data-item').forEach((item) => {
      const timetableId = item.getAttribute('data-id');
      if (timetableId) {
        addCheckboxToItem(item, timetableId, 'hidden');
      }
    });

    // URL 편집 버튼 이벤트 리스너 추가
    setupUrlEditListeners(container);

  } catch (error) {
    console.error('숨겨진 시간표 로드 오류:', error);
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">❌</div>
        <p>오류가 발생했습니다.</p>
      </div>
    `;
  }
}

// 시간표 정렬
function sortTimetables(timetables, sortBy) {
  const sorted = [...timetables];

  switch (sortBy) {
    case 'date-desc':
      return sorted.sort((a, b) => b.uploadedAt - a.uploadedAt);
    case 'date-asc':
      return sorted.sort((a, b) => a.uploadedAt - b.uploadedAt);
    case 'score-desc':
      return sorted.sort((a, b) => b.score - a.score);
    case 'score-asc':
      return sorted.sort((a, b) => a.score - b.score);
    case 'likes-desc':
      return sorted.sort((a, b) => b.likes - a.likes);
    case 'likes-asc':
      return sorted.sort((a, b) => a.likes - b.likes);
    case 'views-desc':
      return sorted.sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0));
    case 'views-asc':
      return sorted.sort((a, b) => (a.viewCount || 0) - (b.viewCount || 0));
    case 'week-desc':
      return sorted.sort((a, b) => b.weekStartCompact.localeCompare(a.weekStartCompact));
    case 'week-asc':
      return sorted.sort((a, b) => a.weekStartCompact.localeCompare(b.weekStartCompact));
    default:
      return sorted;
  }
}

// 전체 시간표 캐시
let cachedAllTimetables = null;
let cachedChannelId = null;

// 전체 시간표 로드
async function loadAllTimetables(channelId = null, sortBy = 'date-desc', skipFetch = false) {
  const container = document.getElementById('allTimetablesList');

  let timetables;

  try {
    // 정렬만 변경하는 경우 (캐시된 데이터 사용)
    if (skipFetch && cachedAllTimetables !== null && cachedChannelId === channelId) {
      console.log('📦 캐시된 데이터 재정렬');
      timetables = cachedAllTimetables;
    } else {
      // 새로운 데이터 가져오기
      container.innerHTML = '<div class="loading">전체 시간표를 불러오는 중...</div>';
      timetables = await getAllTimetables(channelId, 100);
      cachedAllTimetables = timetables;
      cachedChannelId = channelId;
    }

    if (timetables.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">📋</div>
          <p>시간표가 없습니다.</p>
        </div>
      `;
      return;
    }

    // 정렬
    timetables = sortTimetables(timetables, sortBy);

    container.innerHTML = timetables.map(tt => `
      <div class="data-item" data-id="${tt.id}" data-channel-id="${tt.channelId}">
        <div class="item-header">
          <div class="item-info">
            <div class="item-title channel-title">
              채널: <span class="channel-name">불러오는 중...</span>
            </div>
            <div class="item-meta">
              <span>📅 ${tt.weekStart} ~ ${tt.weekEnd}</span>
              <span>👤 업로더: ${tt.uploadedBy ? tt.uploadedBy.slice(0, 8) + '...' : '알 수 없음'}</span>
              <span>👍 ${tt.likes}</span>
              <span>👎 ${tt.dislikes}</span>
              <span>👁️ ${tt.viewCount || 0}</span>
              <span>점수: ${tt.score}</span>
              <span>⏰ ${getRelativeTime(tt.uploadedAt)}</span>
            </div>
          </div>
          <div class="item-actions">
            <button class="btn btn-delete" data-action="delete-timetable" data-timetable-id="${tt.id}">
              🗑️ 삭제
            </button>
            <button class="btn btn-view" data-action="hide-timetable" data-timetable-id="${tt.id}">
              👁️ 숨기기
            </button>
          </div>
        </div>
        <div class="item-content">
          <img src="${tt.imageUrl}" alt="시간표" class="item-image" data-image-url="${tt.imageUrl}" />
          <div class="item-url">
            <div class="url-display">
              <strong>이미지 URL:</strong>
              <span class="url-text">${tt.imageUrl}</span>
              <button class="btn-edit-url" data-action="edit-url" data-timetable-id="${tt.id}">✏️ 수정</button>
            </div>
            <div class="url-edit" style="display: none;">
              <input type="text" class="url-input" value="${tt.imageUrl}" />
              <button class="btn btn-approve" data-action="save-url" data-timetable-id="${tt.id}">💾 저장</button>
              <button class="btn btn-reject" data-action="cancel-edit-url" data-timetable-id="${tt.id}">❌ 취소</button>
            </div>
          </div>
        </div>
      </div>
    `).join('');

    // 이미지 클릭 이벤트 추가
    container.querySelectorAll('.item-image').forEach(img => {
      img.addEventListener('click', function() {
        const imageUrl = this.getAttribute('data-image-url');
        showImageModal(imageUrl);
      });
    });

    // 채널 정보 비동기 로드
    container.querySelectorAll('.data-item').forEach(async (item) => {
      const channelId = item.getAttribute('data-channel-id');
      const channelNameSpan = item.querySelector('.channel-name');

      if (channelId && channelNameSpan) {
        const channelInfo = await getChannelInfo(channelId);
        channelNameSpan.textContent = `${channelInfo.name} (${channelId})`;
      }
    });

    // 체크박스 추가
    container.querySelectorAll('.data-item').forEach((item) => {
      const timetableId = item.getAttribute('data-id');
      if (timetableId) {
        addCheckboxToItem(item, timetableId, 'all');
      }
    });

    // URL 편집 버튼 이벤트 리스너 추가
    setupUrlEditListeners(container);

  } catch (error) {
    console.error('전체 시간표 로드 오류:', error);
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">❌</div>
        <p>오류가 발생했습니다.</p>
      </div>
    `;
  }
}

// 이벤트 리스너 설정
function setupEventListeners() {
  // 탭 버튼
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      loadTabContent(btn.dataset.tab);
    });
  });

  // 신고 상태 필터
  document.querySelectorAll('input[name="reportStatus"]').forEach(radio => {
    radio.addEventListener('change', (e) => {
      currentReportStatus = e.target.value;
      loadReports(currentReportStatus);
    });
  });

  // 새로고침 버튼
  document.getElementById('refreshStats').addEventListener('click', async () => {
    await loadDashboard();
    await loadTabContent(currentTab);
  });

  // 정렬 키 생성 (필드 + 순서)
  function getSortKey() {
    const field = document.getElementById('sortSelect').value;
    const order = document.getElementById('sortOrderBtn').dataset.order;
    return `${field}-${order}`;
  }

  // 전체 시간표 검색
  document.getElementById('searchBtn').addEventListener('click', async () => {
    const channelId = document.getElementById('channelFilter').value.trim();
    await loadAllTimetables(channelId || null, getSortKey());
  });

  // 필터 초기화
  document.getElementById('clearFilterBtn').addEventListener('click', async () => {
    document.getElementById('channelFilter').value = '';
    await loadAllTimetables(null, getSortKey());
  });

  // 정렬 기준 변경
  document.getElementById('sortSelect').addEventListener('change', async () => {
    const channelId = document.getElementById('channelFilter').value.trim();
    await loadAllTimetables(channelId || null, getSortKey(), true); // 정렬만 변경 (skipFetch=true)
  });

  // 정렬 순서 토글
  document.getElementById('sortOrderBtn').addEventListener('click', async () => {
    const btn = document.getElementById('sortOrderBtn');
    const currentOrder = btn.dataset.order;
    const newOrder = currentOrder === 'desc' ? 'asc' : 'desc';
    btn.dataset.order = newOrder;
    btn.textContent = newOrder === 'desc' ? '⬇️' : '⬆️';
    btn.title = newOrder === 'desc' ? '내림차순 (높은 값 우선)' : '오름차순 (낮은 값 우선)';

    const channelId = document.getElementById('channelFilter').value.trim();
    await loadAllTimetables(channelId || null, getSortKey(), true); // 정렬만 변경 (skipFetch=true)
  });

  // Enter 키로 검색
  document.getElementById('channelFilter').addEventListener('keypress', async (e) => {
    if (e.key === 'Enter') {
      const channelId = e.target.value.trim();
      await loadAllTimetables(channelId || null, getSortKey());
    }
  });

  // 전체 선택 체크박스
  document.getElementById('selectAllReports')?.addEventListener('change', () => {
    toggleSelectAll('reports');
  });
  document.getElementById('selectAllRemoved')?.addEventListener('change', () => {
    toggleSelectAll('removed');
  });
  document.getElementById('selectAllHidden')?.addEventListener('change', () => {
    toggleSelectAll('hidden');
  });
  document.getElementById('selectAllAll')?.addEventListener('change', () => {
    toggleSelectAll('all');
  });

  // 대량 작업 버튼
  document.querySelectorAll('[data-bulk-action]').forEach(button => {
    button.addEventListener('click', async (e) => {
      const action = e.target.dataset.bulkAction;

      switch(action) {
        case 'approve-reports':
          await bulkApproveReports();
          break;
        case 'reject-reports':
          await bulkRejectReports();
          break;
        case 'restore-removed':
          await bulkRestoreRemoved();
          break;
        case 'permanently-delete-bulk':
          await bulkPermanentlyDelete();
          break;
        case 'unhide-bulk':
          await bulkUnhide();
          break;
        case 'delete-hidden-bulk':
          await bulkDeleteHidden();
          break;
        case 'delete-all-bulk':
          await bulkDeleteAll();
          break;
        case 'hide-all-bulk':
          await bulkHideAll();
          break;
      }
    });
  });
}

// 신고 승인 (시간표 삭제)
async function approveReport(reportId, timetableId) {
  if (!confirm('이 신고를 승인하고 시간표를 삭제하시겠습니까?')) return;

  try {
    await approveReportAdmin(reportId, timetableId);
    alert('✅ 신고가 승인되고 시간표가 삭제되었습니다.');
    await loadReports(currentReportStatus);
    await loadDashboard();
  } catch (error) {
    console.error('신고 승인 오류:', error);
    alert('오류: ' + error.message);
  }
}

// 신고 거부
async function rejectReport(reportId) {
  if (!confirm('이 신고를 거부하시겠습니까?')) return;

  try {
    await rejectReportAdmin(reportId);
    alert('✅ 신고가 거부되었습니다.');
    await loadReports(currentReportStatus);
    await loadDashboard();
  } catch (error) {
    console.error('신고 거부 오류:', error);
    alert('오류: ' + error.message);
  }
}

// 시간표 복구 (관리자 ID로)
async function restoreTimetable(timetableId) {
  if (!confirm('이 시간표를 복구하시겠습니까?\n\n복구 시 업로더 ID가 관리자 ID로 변경됩니다.')) return;

  try {
    await restoreTimetableAdmin(timetableId);
    alert('✅ 시간표가 복구되었습니다.');
    await loadRemovedTimetables();
    await loadDashboard();
  } catch (error) {
    console.error('시간표 복구 오류:', error);
    alert('오류: ' + error.message);
  }
}

/**
 * 목록에 렌더된 항목에서 시간표 이미지 URL을 찾는다.
 * 마크업의 data-image-url을 그대로 쓰므로 추가 조회가 없다.
 */
function findRenderedImageUrl(timetableId) {
  const el = document.querySelector(
    `.data-item[data-id="${timetableId}"] [data-image-url]`
  );
  return el ? el.getAttribute('data-image-url') : null;
}

/**
 * 영구 삭제되는 시간표가 우리가 업로드한 이미지를 쓰고 있으면 그 이미지도 정리한다.
 * 외부 URL이면 아무 일도 하지 않는다.
 *
 * 이미지 삭제 실패가 시간표 삭제를 막지 않도록 예외를 삼키고 결과만 돌려준다.
 * @returns {Promise<string|null>} 실패 사유 (성공/해당없음이면 null)
 */
async function cleanupHostedImage(timetableId) {
  const imageUrl = findRenderedImageUrl(timetableId);
  if (!imageUrl) return null;

  try {
    await deleteHostedImageByUrl(imageUrl);
    return null;
  } catch (error) {
    console.warn('업로드 이미지 삭제 실패:', imageUrl, error);
    return error.message;
  }
}

// 시간표 영구 삭제
async function permanentlyDeleteTimetable(timetableId) {
  if (!confirm('⚠️ 경고: 이 시간표를 영구적으로 삭제하시겠습니까?\n\n이 작업은 되돌릴 수 없습니다!\n(직접 업로드한 이미지라면 이미지도 함께 삭제됩니다.)')) return;

  try {
    // 이미지를 먼저 정리한다. 실패해도 시간표 삭제는 계속 진행한다.
    const imageError = await cleanupHostedImage(timetableId);

    await permanentlyDeleteTimetableAdmin(timetableId);

    alert(
      imageError
        ? `✅ 시간표가 영구 삭제되었습니다.\n\n⚠️ 업로드 이미지는 삭제하지 못했습니다: ${imageError}`
        : '✅ 시간표가 영구 삭제되었습니다.'
    );
    await loadRemovedTimetables();
    await loadDashboard();
  } catch (error) {
    console.error('영구 삭제 오류:', error);
    alert('오류: ' + error.message);
  }
}

// 시간표 숨김 해제
async function unhideTimetable(timetableId) {
  if (!confirm('이 시간표의 숨김을 해제하시겠습니까?')) return;

  try {
    await unhideTimetableAdmin(timetableId);
    alert('✅ 시간표 숨김이 해제되었습니다.');
    await loadHiddenTimetables();
    await loadDashboard();
  } catch (error) {
    console.error('숨김 해제 오류:', error);
    alert('오류: ' + error.message);
  }
}

// 숨겨진 시간표 삭제
async function deleteTimetableAsAdmin(timetableId) {
  if (!confirm('이 시간표를 삭제하시겠습니까?')) return;

  try {
    await deleteTimetableAdmin(timetableId);
    alert('✅ 시간표가 삭제되었습니다.');
    await loadHiddenTimetables();
    await loadDashboard();
  } catch (error) {
    console.error('시간표 삭제 오류:', error);
    alert('오류: ' + error.message);
  }
}

// 시간표 보기
async function viewTimetable(timetableId) {
  try {
    const timetable = await getTimetableById(timetableId);
    if (timetable && timetable.imageUrl) {
      window.open(timetable.imageUrl, '_blank');
    } else {
      alert('시간표를 찾을 수 없습니다.');
    }
  } catch (error) {
    console.error('시간표 보기 오류:', error);
    alert('오류: ' + error.message);
  }
}

// 시간표 숨기기 (관리자)
async function hideTimetableAsAdmin(timetableId) {
  if (!confirm('이 시간표를 숨기시겠습니까?')) return;

  try {
    await db.collection('timetables').doc(timetableId).update({ h: true });
    alert('✅ 시간표가 숨겨졌습니다.');
    await loadAllTimetables();
    await loadDashboard();
  } catch (error) {
    console.error('시간표 숨기기 오류:', error);
    alert('오류: ' + error.message);
  }
}

// URL 편집 버튼 이벤트 리스너 설정
function setupActionListeners(container) {
  // 모든 버튼에 이벤트 위임 사용
  container.addEventListener('click', (e) => {
    const button = e.target.closest('[data-action]');
    if (!button) return;

    const action = button.getAttribute('data-action');
    const timetableId = button.getAttribute('data-timetable-id');
    const reportId = button.getAttribute('data-report-id');

    switch (action) {
      // 신고 관련
      case 'approve-report':
        if (reportId && timetableId) {
          approveReport(reportId, timetableId);
        }
        break;
      case 'reject-report':
        if (reportId) {
          rejectReport(reportId);
        }
        break;
      case 'view-timetable':
        if (timetableId) {
          viewTimetable(timetableId);
        }
        break;

      // 시간표 관리
      case 'restore-timetable':
        if (timetableId) {
          restoreTimetable(timetableId);
        }
        break;
      case 'permanently-delete':
        if (timetableId) {
          permanentlyDeleteTimetable(timetableId);
        }
        break;
      case 'unhide-timetable':
        if (timetableId) {
          unhideTimetable(timetableId);
        }
        break;
      case 'delete-timetable':
        if (timetableId) {
          deleteTimetableAsAdmin(timetableId);
        }
        break;
      case 'hide-timetable':
        if (timetableId) {
          hideTimetableAsAdmin(timetableId);
        }
        break;

      // URL 편집
      case 'edit-url':
        if (timetableId) {
          editImageUrl(timetableId);
        }
        break;
      case 'save-url':
        if (timetableId) {
          saveImageUrl(timetableId);
        }
        break;
      case 'cancel-edit-url':
        if (timetableId) {
          cancelEditUrl(timetableId);
        }
        break;
    }
  });
}

// 하위 호환성을 위한 별칭
function setupUrlEditListeners(container) {
  setupActionListeners(container);
}

// 이미지 모달 표시
function showImageModal(imageUrl) {
  // 기존 모달 제거
  const existingModal = document.querySelector('.image-modal');
  if (existingModal) {
    existingModal.remove();
  }

  // 모달 생성
  const modal = document.createElement('div');
  modal.className = 'image-modal';
  modal.innerHTML = `
    <div class="image-modal-overlay"></div>
    <div class="image-modal-content">
      <button class="image-modal-close">&times;</button>
      <img src="${imageUrl}" alt="시간표 확대" class="image-modal-image">
    </div>
  `;

  document.body.appendChild(modal);

  // 닫기 이벤트
  const closeModal = () => modal.remove();

  modal.querySelector('.image-modal-overlay').addEventListener('click', closeModal);
  modal.querySelector('.image-modal-close').addEventListener('click', closeModal);

  // ESC 키로 닫기
  const handleEscape = (e) => {
    if (e.key === 'Escape') {
      closeModal();
      document.removeEventListener('keydown', handleEscape);
    }
  };
  document.addEventListener('keydown', handleEscape);
}

// 이미지 URL 수정 모드 전환
function editImageUrl(timetableId) {
  const item = document.querySelector(`.data-item[data-id="${timetableId}"]`);
  if (!item) return;

  const urlDisplay = item.querySelector('.url-display');
  const urlEdit = item.querySelector('.url-edit');

  if (urlDisplay && urlEdit) {
    urlDisplay.style.display = 'none';
    urlEdit.style.display = 'flex';

    // 입력 필드에 포커스
    const input = urlEdit.querySelector('.url-input');
    if (input) {
      input.focus();
      input.select();
    }
  }
}

// 이미지 URL 수정 취소
function cancelEditUrl(timetableId) {
  const item = document.querySelector(`.data-item[data-id="${timetableId}"]`);
  if (!item) return;

  const urlDisplay = item.querySelector('.url-display');
  const urlEdit = item.querySelector('.url-edit');
  const urlInput = item.querySelector('.url-input');
  const originalUrl = item.querySelector('.url-text').textContent;

  if (urlDisplay && urlEdit && urlInput) {
    // 원래 URL로 복원
    urlInput.value = originalUrl;

    // UI 전환
    urlEdit.style.display = 'none';
    urlDisplay.style.display = 'flex';
  }
}

// 이미지 URL 저장
async function saveImageUrl(timetableId) {
  const item = document.querySelector(`.data-item[data-id="${timetableId}"]`);
  if (!item) return;

  const urlInput = item.querySelector('.url-input');
  const newUrl = urlInput.value.trim();

  if (!newUrl) {
    alert('URL을 입력해주세요.');
    return;
  }

  // URL 형식 검증
  if (!newUrl.startsWith('http://') && !newUrl.startsWith('https://')) {
    alert('유효한 이미지 URL을 입력해주세요.\n(http:// 또는 https://로 시작해야 합니다)');
    return;
  }

  // 저장 버튼 비활성화
  const saveBtn = item.querySelector('.url-edit .btn-approve');
  const cancelBtn = item.querySelector('.url-edit .btn-reject');
  if (saveBtn) saveBtn.disabled = true;
  if (cancelBtn) cancelBtn.disabled = true;

  try {
    // Firebase 업데이트
    await updateTimetableImageUrl(timetableId, newUrl);

    // UI 업데이트
    const urlText = item.querySelector('.url-text');
    const itemImage = item.querySelector('.item-image');

    if (urlText) urlText.textContent = newUrl;
    if (itemImage) {
      itemImage.src = newUrl;
      itemImage.setAttribute('data-image-url', newUrl);
    }

    // 편집 모드 종료
    const urlDisplay = item.querySelector('.url-display');
    const urlEdit = item.querySelector('.url-edit');

    if (urlDisplay && urlEdit) {
      urlEdit.style.display = 'none';
      urlDisplay.style.display = 'flex';
    }

    alert('✅ 이미지 URL이 성공적으로 수정되었습니다.');

  } catch (error) {
    console.error('이미지 URL 수정 오류:', error);
    alert('오류: ' + error.message);
  } finally {
    // 버튼 다시 활성화
    if (saveBtn) saveBtn.disabled = false;
    if (cancelBtn) cancelBtn.disabled = false;
  }
}

// ==================== 대량 관리 기능 ====================

// 선택 상태 관리
const bulkSelection = {
  reports: new Set(),
  removed: new Set(),
  hidden: new Set(),
  all: new Set()
};

// 체크박스를 항목에 추가하는 함수
function addCheckboxToItem(item, id, tabType) {
  // 이미 체크박스가 있으면 추가하지 않음
  if (item.querySelector('.item-checkbox')) return;

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = 'item-checkbox';
  checkbox.dataset.id = id;
  checkbox.dataset.tab = tabType;

  // 체크박스 상태 복원
  checkbox.checked = bulkSelection[tabType].has(id);
  if (checkbox.checked) {
    item.classList.add('selected');
  }

  // 체크박스 이벤트
  checkbox.addEventListener('change', (e) => {
    e.stopPropagation();
    handleCheckboxChange(id, tabType, checkbox.checked);
  });

  item.insertBefore(checkbox, item.firstChild);
}

// 체크박스 변경 처리
function handleCheckboxChange(id, tabType, checked) {
  if (checked) {
    bulkSelection[tabType].add(id);
  } else {
    bulkSelection[tabType].delete(id);
  }

  // 항목 선택 스타일 업데이트
  const item = document.querySelector(`[data-id="${id}"]`);
  if (item) {
    if (checked) {
      item.classList.add('selected');
    } else {
      item.classList.remove('selected');
    }
  }

  updateBulkActionsUI(tabType);
}

// 전체 선택 토글
function toggleSelectAll(tabType) {
  const selectAllCheckbox = document.getElementById(`selectAll${capitalize(tabType)}`);
  const allCheckboxes = document.querySelectorAll(`.item-checkbox[data-tab="${tabType}"]`);

  const shouldCheck = selectAllCheckbox.checked;

  allCheckboxes.forEach(checkbox => {
    checkbox.checked = shouldCheck;
    const id = checkbox.dataset.id;

    if (shouldCheck) {
      bulkSelection[tabType].add(id);
      checkbox.closest('.data-item').classList.add('selected');
    } else {
      bulkSelection[tabType].delete(id);
      checkbox.closest('.data-item').classList.remove('selected');
    }
  });

  updateBulkActionsUI(tabType);
}

// UI 업데이트 (선택 개수, 툴바 표시 등)
function updateBulkActionsUI(tabType) {
  const count = bulkSelection[tabType].size;
  const countElement = document.getElementById(`selectedCount${capitalize(tabType)}`);
  const bulkActionsElement = document.getElementById(`bulkActions${capitalize(tabType)}`);

  if (countElement) {
    countElement.textContent = count;
  }

  if (bulkActionsElement) {
    bulkActionsElement.style.display = count > 0 ? 'flex' : 'none';
  }

  // 전체 선택 체크박스 상태 업데이트
  const selectAllCheckbox = document.getElementById(`selectAll${capitalize(tabType)}`);
  const allCheckboxes = document.querySelectorAll(`.item-checkbox[data-tab="${tabType}"]`);

  if (selectAllCheckbox && allCheckboxes.length > 0) {
    const allChecked = Array.from(allCheckboxes).every(cb => cb.checked);
    const someChecked = Array.from(allCheckboxes).some(cb => cb.checked);

    selectAllCheckbox.checked = allChecked;
    selectAllCheckbox.indeterminate = someChecked && !allChecked;
  }
}

// 문자열 첫 글자 대문자화
function capitalize(str) {
  const map = {
    'reports': 'Reports',
    'removed': 'Removed',
    'hidden': 'Hidden',
    'all': 'All'
  };
  return map[str] || str;
}

// 선택 초기화
function clearSelection(tabType) {
  bulkSelection[tabType].clear();
  const checkboxes = document.querySelectorAll(`.item-checkbox[data-tab="${tabType}"]`);
  checkboxes.forEach(cb => {
    cb.checked = false;
    cb.closest('.data-item')?.classList.remove('selected');
  });
  updateBulkActionsUI(tabType);
}

// ==================== 대량 작업 함수 ====================

// 신고 대량 승인
async function bulkApproveReports() {
  const ids = Array.from(bulkSelection.reports);
  if (ids.length === 0) {
    alert('승인할 신고를 선택해주세요.');
    return;
  }

  if (!confirm(`${ids.length}개의 신고를 승인하고 시간표를 삭제하시겠습니까?`)) return;

  let successCount = 0;
  let failCount = 0;

  for (const reportId of ids) {
    try {
      // 신고 데이터에서 timetableId 찾기
      const reportDoc = await db.collection('reports').doc(reportId).get();
      if (reportDoc.exists) {
        const timetableId = reportDoc.data().tid;
        await approveReportAdmin(reportId, timetableId);
        successCount++;
      }
    } catch (error) {
      console.error(`신고 승인 실패 (${reportId}):`, error);
      failCount++;
    }
  }

  alert(`✅ 완료\n성공: ${successCount}개\n실패: ${failCount}개`);
  clearSelection('reports');
  await loadReports(currentReportStatus);
  await loadDashboard();
}

// 신고 대량 거부
async function bulkRejectReports() {
  const ids = Array.from(bulkSelection.reports);
  if (ids.length === 0) {
    alert('거부할 신고를 선택해주세요.');
    return;
  }

  if (!confirm(`${ids.length}개의 신고를 거부하시겠습니까?`)) return;

  let successCount = 0;
  let failCount = 0;

  for (const reportId of ids) {
    try {
      await rejectReportAdmin(reportId);
      successCount++;
    } catch (error) {
      console.error(`신고 거부 실패 (${reportId}):`, error);
      failCount++;
    }
  }

  alert(`✅ 완료\n성공: ${successCount}개\n실패: ${failCount}개`);
  clearSelection('reports');
  await loadReports(currentReportStatus);
  await loadDashboard();
}

// 삭제된 시간표 대량 복구
async function bulkRestoreRemoved() {
  const ids = Array.from(bulkSelection.removed);
  if (ids.length === 0) {
    alert('복구할 시간표를 선택해주세요.');
    return;
  }

  if (!confirm(`${ids.length}개의 시간표를 복구하시겠습니까?\n\n복구 시 업로더 ID가 관리자 ID로 변경됩니다.`)) return;

  let successCount = 0;
  let failCount = 0;

  for (const timetableId of ids) {
    try {
      await restoreTimetableAdmin(timetableId);
      successCount++;
    } catch (error) {
      console.error(`시간표 복구 실패 (${timetableId}):`, error);
      failCount++;
    }
  }

  alert(`✅ 완료\n성공: ${successCount}개\n실패: ${failCount}개`);
  clearSelection('removed');
  await loadRemovedTimetables();
  await loadDashboard();
}

// 삭제된 시간표 대량 영구 삭제
async function bulkPermanentlyDelete() {
  const ids = Array.from(bulkSelection.removed);
  if (ids.length === 0) {
    alert('영구 삭제할 시간표를 선택해주세요.');
    return;
  }

  if (!confirm(`⚠️ 경고: ${ids.length}개의 시간표를 영구적으로 삭제하시겠습니까?\n\n이 작업은 되돌릴 수 없습니다!\n(직접 업로드한 이미지라면 이미지도 함께 삭제됩니다.)`)) return;

  let successCount = 0;
  let failCount = 0;
  let imageFailCount = 0;

  for (const timetableId of ids) {
    try {
      // 이미지 정리 실패는 시간표 삭제를 막지 않고 건수만 집계한다
      if (await cleanupHostedImage(timetableId)) imageFailCount++;

      await permanentlyDeleteTimetableAdmin(timetableId);
      successCount++;
    } catch (error) {
      console.error(`영구 삭제 실패 (${timetableId}):`, error);
      failCount++;
    }
  }

  alert(
    `✅ 완료\n성공: ${successCount}개\n실패: ${failCount}개` +
      (imageFailCount ? `\n⚠️ 이미지 삭제 실패: ${imageFailCount}개` : '')
  );
  clearSelection('removed');
  await loadRemovedTimetables();
  await loadDashboard();
}

// 숨겨진 시간표 대량 숨김 해제
async function bulkUnhide() {
  const ids = Array.from(bulkSelection.hidden);
  if (ids.length === 0) {
    alert('숨김 해제할 시간표를 선택해주세요.');
    return;
  }

  if (!confirm(`${ids.length}개의 시간표 숨김을 해제하시겠습니까?`)) return;

  let successCount = 0;
  let failCount = 0;

  for (const timetableId of ids) {
    try {
      await unhideTimetableAdmin(timetableId);
      successCount++;
    } catch (error) {
      console.error(`숨김 해제 실패 (${timetableId}):`, error);
      failCount++;
    }
  }

  alert(`✅ 완료\n성공: ${successCount}개\n실패: ${failCount}개`);
  clearSelection('hidden');
  await loadHiddenTimetables();
  await loadDashboard();
}

// 숨겨진 시간표 대량 삭제
async function bulkDeleteHidden() {
  const ids = Array.from(bulkSelection.hidden);
  if (ids.length === 0) {
    alert('삭제할 시간표를 선택해주세요.');
    return;
  }

  if (!confirm(`${ids.length}개의 시간표를 삭제하시겠습니까?`)) return;

  let successCount = 0;
  let failCount = 0;

  for (const timetableId of ids) {
    try {
      await deleteTimetableAdmin(timetableId);
      successCount++;
    } catch (error) {
      console.error(`시간표 삭제 실패 (${timetableId}):`, error);
      failCount++;
    }
  }

  alert(`✅ 완료\n성공: ${successCount}개\n실패: ${failCount}개`);
  clearSelection('hidden');
  await loadHiddenTimetables();
  await loadDashboard();
}

// 전체 시간표 대량 삭제
async function bulkDeleteAll() {
  const ids = Array.from(bulkSelection.all);
  if (ids.length === 0) {
    alert('삭제할 시간표를 선택해주세요.');
    return;
  }

  if (!confirm(`${ids.length}개의 시간표를 삭제하시겠습니까?`)) return;

  let successCount = 0;
  let failCount = 0;

  for (const timetableId of ids) {
    try {
      await deleteTimetableAdmin(timetableId);
      successCount++;
    } catch (error) {
      console.error(`시간표 삭제 실패 (${timetableId}):`, error);
      failCount++;
    }
  }

  alert(`✅ 완료\n성공: ${successCount}개\n실패: ${failCount}개`);
  clearSelection('all');
  await loadAllTimetables();
  await loadDashboard();
}

// 전체 시간표 대량 숨기기
async function bulkHideAll() {
  const ids = Array.from(bulkSelection.all);
  if (ids.length === 0) {
    alert('숨길 시간표를 선택해주세요.');
    return;
  }

  if (!confirm(`${ids.length}개의 시간표를 숨기시겠습니까?`)) return;

  let successCount = 0;
  let failCount = 0;

  for (const timetableId of ids) {
    try {
      await db.collection('timetables').doc(timetableId).update({ h: true });
      successCount++;
    } catch (error) {
      console.error(`시간표 숨기기 실패 (${timetableId}):`, error);
      failCount++;
    }
  }

  alert(`✅ 완료\n성공: ${successCount}개\n실패: ${failCount}개`);
  clearSelection('all');
  await loadAllTimetables();
  await loadDashboard();
}

// ============================================================
// 그룹 관리
// ============================================================

/**
 * 그룹 목록 로드 및 렌더링
 */
async function loadGroups() {
  const container = document.getElementById('groupsList');
  container.innerHTML = '<div class="loading">그룹 목록을 불러오는 중...</div>';

  try {
    const groups = await getStreamerGroups();

    if (groups.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">📋</div>
          <p>등록된 그룹이 없습니다.</p>
        </div>
      `;
      return;
    }

    // 각 그룹 렌더링 (채널 정보는 비동기로 로드)
    container.innerHTML = groups.map(group => {
      const channelCount = group.channelIds ? group.channelIds.length : 0;

      return `
        <div class="data-item group-item" data-group-id="${group.id}">
          <!-- 보기 모드 -->
          <div class="group-view-mode">
            <div class="item-header">
              <div class="item-info">
                <div class="item-title" style="display: flex; align-items: center; gap: 10px;">
                  <span class="group-name-display" style="font-size: 18px; font-weight: bold;">👥 ${group.name || '이름 없는 그룹'}</span>
                  <span style="background: #2a2a2a; color: #00bcd4; padding: 2px 8px; border-radius: 12px; font-size: 12px;">
                    ${channelCount}명
                  </span>
                </div>
                <div class="item-meta" style="margin-top: 8px;">
                  <span>📅 ${group.createdAt ? new Date(group.createdAt.seconds * 1000).toLocaleDateString('ko-KR') : '알 수 없음'}</span>
                </div>
                <div class="item-details" style="margin-top: 12px; padding: 12px; background: #1a1a1a; border-radius: 6px; border-left: 3px solid #00bcd4;">
                  <strong style="color: #00bcd4; font-size: 13px;">멤버 목록</strong>
                  <div class="members-list" style="margin-top: 8px; display: flex; flex-direction: column; gap: 8px;">
                    ${group.channelIds ? group.channelIds.map(id => `
                      <div class="member-item" data-channel-id="${id}" style="display: flex; align-items: center; gap: 8px; padding: 8px; background: #2a2a2a; border-radius: 4px;">
                        <img class="member-avatar" style="width: 32px; height: 32px; border-radius: 50%; background: #1a1a1a;" />
                        <div style="flex: 1;">
                          <div class="member-name" style="color: #e0e0e0; font-size: 13px; font-weight: bold;">로딩 중...</div>
                          <div class="member-id" style="color: #666; font-size: 11px; font-family: monospace;">${id}</div>
                        </div>
                      </div>
                    `).join('') : '<span style="color: #666;">멤버 없음</span>'}
                  </div>
                </div>
              </div>
              <div class="item-actions" style="display: flex; gap: 8px;">
                <button class="btn btn-approve" data-action="edit-group" data-group-id="${group.id}">
                  ✏️ 수정
                </button>
                <button class="btn btn-delete" data-action="delete-group" data-group-id="${group.id}">
                  🗑️ 삭제
                </button>
              </div>
            </div>
          </div>

          <!-- 편집 모드 (초기에는 숨김) -->
          <div class="group-edit-mode" style="display: none;">
            <div class="item-header">
              <div class="item-info">
                <div style="margin-bottom: 15px;">
                  <label style="display: block; color: #00bcd4; font-size: 13px; font-weight: bold; margin-bottom: 5px;">그룹 이름</label>
                  <input type="text" class="edit-group-name input-field" value="${group.name || ''}" style="width: 100%; max-width: 400px;" />
                </div>
                <div>
                  <label style="display: block; color: #00bcd4; font-size: 13px; font-weight: bold; margin-bottom: 5px;">멤버 목록</label>
                  <div class="edit-members-list" style="display: flex; flex-direction: column; gap: 8px;">
                    ${group.channelIds ? group.channelIds.map((id, index) => `
                      <div class="edit-member-item" data-channel-id="${id}" style="display: flex; align-items: center; gap: 8px; padding: 8px; background: #2a2a2a; border-radius: 4px;">
                        <img class="edit-member-avatar" style="width: 32px; height: 32px; border-radius: 50%; background: #1a1a1a; flex-shrink: 0;" />
                        <div style="flex: 1; min-width: 0;">
                          <div class="edit-member-name" style="color: #e0e0e0; font-size: 12px; font-weight: bold; margin-bottom: 4px;">로딩 중...</div>
                          <input type="text" class="edit-member-input input-field" value="${id}" data-index="${index}" style="width: 100%; font-size: 11px; padding: 4px 8px;" />
                        </div>
                        <button class="btn btn-delete" data-action="remove-edit-member" data-index="${index}" style="padding: 8px 12px; flex-shrink: 0;">×</button>
                      </div>
                    `).join('') : ''}
                  </div>
                  <button class="btn btn-approve" data-action="add-edit-member" style="margin-top: 8px; padding: 6px 12px; font-size: 12px;">
                    + 멤버 추가
                  </button>
                </div>
              </div>
              <div class="item-actions" style="display: flex; gap: 8px;">
                <button class="btn btn-approve" data-action="save-group" data-group-id="${group.id}">
                  ✅ 적용
                </button>
                <button class="btn btn-reject" data-action="cancel-edit" data-group-id="${group.id}">
                  ❌ 취소
                </button>
              </div>
            </div>
          </div>
        </div>
      `;
    }).join('');

    // 채널 정보 비동기 로드 (보기 모드 + 편집 모드)
    groups.forEach(group => {
      if (!group.channelIds) return;

      group.channelIds.forEach(async channelId => {
        try {
          const channelInfo = await getChannelInfo(channelId);
          const groupItem = container.querySelector(`[data-group-id="${group.id}"]`);
          if (!groupItem) return;

          // 보기 모드 업데이트
          const viewMemberItem = groupItem.querySelector(`.group-view-mode .member-item[data-channel-id="${channelId}"]`);
          if (viewMemberItem) {
            const avatar = viewMemberItem.querySelector('.member-avatar');
            const nameEl = viewMemberItem.querySelector('.member-name');

            if (avatar && channelInfo.imageUrl) {
              avatar.src = channelInfo.imageUrl;
            }
            if (nameEl) {
              nameEl.textContent = channelInfo.name;
            }
          }

          // 편집 모드 업데이트
          const editMemberItem = groupItem.querySelector(`.group-edit-mode .edit-member-item[data-channel-id="${channelId}"]`);
          if (editMemberItem) {
            const avatar = editMemberItem.querySelector('.edit-member-avatar');
            const nameEl = editMemberItem.querySelector('.edit-member-name');

            if (avatar && channelInfo.imageUrl) {
              avatar.src = channelInfo.imageUrl;
            }
            if (nameEl) {
              nameEl.textContent = channelInfo.name;
            }
          }
        } catch (error) {
          console.error(`채널 정보 로드 실패 (${channelId}):`, error);
        }
      });
    });

  } catch (error) {
    console.error('❌ 그룹 목록 로드 실패:', error);
    container.innerHTML = `
      <div class="error-state">
        <div class="error-icon">❌</div>
        <p>그룹 목록을 불러오는데 실패했습니다.</p>
        <p style="font-size: 12px; color: #999;">${error.message}</p>
      </div>
    `;
  }
}

/**
 * 새 그룹 추가 이벤트 핸들러
 */
document.addEventListener('DOMContentLoaded', () => {
  // 그룹 추가 버튼
  document.getElementById('addGroupBtn')?.addEventListener('click', async () => {
    const nameInput = document.getElementById('groupNameInput');
    const channelsInput = document.getElementById('groupChannelsInput');

    const name = nameInput.value.trim();
    const channelsText = channelsInput.value.trim();

    if (!name) {
      alert('⚠️ 그룹 이름을 입력해주세요.');
      return;
    }

    if (!channelsText) {
      alert('⚠️ 채널 ID를 입력해주세요.');
      return;
    }

    // 쉼표와 줄바꿈을 모두 구분자로 처리
    const channelIds = channelsText
      .split(/[,\n]/)  // 쉼표 또는 줄바꿈으로 분리
      .map(id => id.trim())  // 공백 제거
      .filter(id => id.length > 0);  // 빈 문자열 제거

    if (channelIds.length < 2) {
      alert('⚠️ 최소 2개 이상의 채널 ID를 입력해주세요.');
      return;
    }

    try {
      const groupId = await addStreamerGroup(name, channelIds);
      if (groupId) {
        alert('✅ 그룹이 추가되었습니다.');
        nameInput.value = '';
        channelsInput.value = '';
        await loadGroups();
      } else {
        alert('❌ 그룹 추가에 실패했습니다.');
      }
    } catch (error) {
      console.error('❌ 그룹 추가 실패:', error);
      alert('❌ 그룹 추가 중 오류가 발생했습니다.');
    }
  });

  // 이벤트 위임으로 그룹 관리 버튼 처리
  document.getElementById('groupsList')?.addEventListener('click', async (e) => {
    const action = e.target.dataset.action;
    const groupId = e.target.dataset.groupId;

    if (!action) return;

    // 그룹 삭제
    if (action === 'delete-group') {
      if (!groupId) return;
      if (!confirm('정말 이 그룹을 삭제하시겠습니까?')) return;

      try {
        const success = await deleteStreamerGroup(groupId);
        if (success) {
          alert('✅ 그룹이 삭제되었습니다.');
          await loadGroups();
        } else {
          alert('❌ 그룹 삭제에 실패했습니다.');
        }
      } catch (error) {
        console.error('❌ 그룹 삭제 실패:', error);
        alert('❌ 그룹 삭제 중 오류가 발생했습니다.');
      }
    }

    // 편집 모드로 전환
    else if (action === 'edit-group') {
      if (!groupId) return;
      const groupItem = e.target.closest('.group-item');
      if (!groupItem) return;

      const viewMode = groupItem.querySelector('.group-view-mode');
      const editMode = groupItem.querySelector('.group-edit-mode');

      if (viewMode && editMode) {
        viewMode.style.display = 'none';
        editMode.style.display = 'block';
      }
    }

    // 편집 모드 취소
    else if (action === 'cancel-edit') {
      if (!groupId) return;
      const groupItem = e.target.closest('.group-item');
      if (!groupItem) return;

      const viewMode = groupItem.querySelector('.group-view-mode');
      const editMode = groupItem.querySelector('.group-edit-mode');

      if (viewMode && editMode) {
        viewMode.style.display = 'block';
        editMode.style.display = 'none';
      }
    }

    // 편집 모드에서 멤버 추가
    else if (action === 'add-edit-member') {
      const groupItem = e.target.closest('.group-item');
      if (!groupItem) return;

      const membersList = groupItem.querySelector('.edit-members-list');
      if (!membersList) return;

      const currentCount = membersList.querySelectorAll('.edit-member-item').length;
      const newMemberHtml = `
        <div class="edit-member-item" style="display: flex; align-items: center; gap: 8px; padding: 8px; background: #2a2a2a; border-radius: 4px;">
          <img class="edit-member-avatar" style="width: 32px; height: 32px; border-radius: 50%; background: #1a1a1a; flex-shrink: 0; opacity: 0.3;" />
          <div style="flex: 1; min-width: 0;">
            <div class="edit-member-name" style="color: #999; font-size: 12px; font-weight: bold; margin-bottom: 4px; font-style: italic;">새 멤버</div>
            <input type="text" class="edit-member-input input-field" value="" data-index="${currentCount}" placeholder="채널 ID 입력" style="width: 100%; font-size: 11px; padding: 4px 8px;" />
          </div>
          <button class="btn btn-delete" data-action="remove-edit-member" data-index="${currentCount}" style="padding: 8px 12px; flex-shrink: 0;">×</button>
        </div>
      `;
      membersList.insertAdjacentHTML('beforeend', newMemberHtml);
    }

    // 편집 모드에서 멤버 제거
    else if (action === 'remove-edit-member') {
      const index = e.target.dataset.index;
      if (index === undefined) return;

      const memberItem = e.target.closest('.edit-member-item');
      if (memberItem) {
        memberItem.remove();
      }
    }

    // 변경사항 적용
    else if (action === 'save-group') {
      if (!groupId) return;
      const groupItem = e.target.closest('.group-item');
      if (!groupItem) return;

      const nameInput = groupItem.querySelector('.edit-group-name');
      const memberInputs = groupItem.querySelectorAll('.edit-member-input');

      const newName = nameInput ? nameInput.value.trim() : '';
      const newChannelIds = Array.from(memberInputs)
        .map(input => input.value.trim())
        .filter(id => id.length > 0);

      // 유효성 검사
      if (!newName) {
        alert('⚠️ 그룹 이름을 입력해주세요.');
        return;
      }

      if (newChannelIds.length < 2) {
        alert('⚠️ 최소 2개 이상의 채널 ID가 필요합니다.');
        return;
      }

      // 중복 검사
      const uniqueIds = [...new Set(newChannelIds)];
      if (uniqueIds.length !== newChannelIds.length) {
        alert('⚠️ 중복된 채널 ID가 있습니다.');
        return;
      }

      try {
        const success = await updateStreamerGroup(groupId, newName, newChannelIds);
        if (success) {
          alert('✅ 그룹이 수정되었습니다.');
          await loadGroups();
        } else {
          alert('❌ 그룹 수정에 실패했습니다.');
        }
      } catch (error) {
        console.error('❌ 그룹 수정 실패:', error);
        alert('❌ 그룹 수정 중 오류가 발생했습니다.');
      }
    }
  });
});

console.log('✅ Admin script loaded');
