// 팝업 메인 로직
let currentChannelId = null;
let currentWeek = null; // 현재 주차 (오늘 기준)
let selectedWeek = null; // 선택된 주차 (사용자가 화살표로 변경 가능)
let timetables = [];
let selectedIndex = 0;
let userVotes = {};
let currentGroup = null; // 현재 채널이 속한 그룹
let isAdminUser = false; // 관리자 여부 (직접 업로드 노출 판단에 사용)
let stagedImage = null; // 업로드 대기 중인 이미지 { blob, name, previewUrl }

// 현재 날짜/시간 업데이트
function updateDateTime() {
  const now = new Date();
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const date = String(now.getDate()).padStart(2, '0');
  const dayName = days[now.getDay()];
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');

  const dateTimeText = `${year}-${month}-${date} (${dayName}) ${hours}:${minutes}:${seconds}`;
  document.getElementById('currentDateTime').textContent = dateTimeText;
}

// 초기화
document.addEventListener('DOMContentLoaded', async () => {
  console.log('🚀 Popup 초기화 시작');

  // 현재 시간 표시 시작 (1초마다 업데이트)
  updateDateTime();
  setInterval(updateDateTime, 1000);

  try {
    // 1. 인증 먼저 처리
    await ensureAuthenticated();

    // 1-1. 관리자 링크는 URL 무관하게 항상 평가 (치지직 페이지가 아니어도 접근 가능)
    const currentUserId = getCurrentUserId();
    isAdminUser = !!(currentUserId && (await checkIsAdmin(currentUserId)));
    if (isAdminUser) {
      document.getElementById('adminPageLink').style.display = 'inline';
      document.getElementById('adminLinkSeparator').style.display = 'inline';
    }

    // 1-2. 계정/관리자 링크 이벤트는 URL 무관하게 항상 바인딩
    setupAccountEventListeners();

    // 2. 현재 탭 정보 가져오기
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentTab = tabs[0];
    const url = currentTab.url;

    currentChannelId = extractChannelId(url);

    if (!currentChannelId) {
      // 치지직 방송 페이지가 아님 → 안내 화면만 표시, 계정/관리자 기능은 유지
      showGuideScreen();
      return;
    }

    // 3. 채널 정보 표시
    document.getElementById('channelId').textContent = currentChannelId;

    // API를 통해 채널명 가져오기
    try {
      const channelInfo = await getChannelInfo(currentChannelId);
      document.getElementById('channelName').textContent = channelInfo.name;
    } catch (error) {
      console.error('채널명 가져오기 오류:', error);
      document.getElementById('channelName').textContent = '알 수 없음';
    }

    // 4. 현재 주차 계산
    currentWeek = getCurrentWeek();
    selectedWeek = currentWeek; // 초기에는 현재 주차 선택
    updateWeekDisplay();
    updateWeekButtons();

    // 5. 사용자 투표 기록 로드
    userVotes = await getUserVotes();

    // 6. 시간표 로드
    await loadTimetables();

    // 7. 그룹 탭 로드
    await loadGroupTabs();

    // 8. 시간표 전용 이벤트 리스너 설정
    setupEventListeners();

    // 9. 직접 업로드 영역 노출 여부 결정 (관리자 또는 전체 개방 시)
    await initDirectUploadArea();

  } catch (error) {
    console.error('초기화 오류:', error);
    showError(getFriendlyErrorMessage(error));
  }
});

// 시간표 로드
async function loadTimetables() {
  try {
    document.getElementById('loadingState').style.display = 'block';
    document.getElementById('timetableView').style.display = 'none';
    document.getElementById('emptyState').style.display = 'none';

    timetables = await getTimetables(currentChannelId, selectedWeek.startCompact);

    if (timetables.length === 0) {
      // 빈 상태 표시
      document.getElementById('loadingState').style.display = 'none';
      document.getElementById('emptyState').style.display = 'block';
      return;
    }

    // 시간표 표시
    selectedIndex = 0;
    displayTimetable(selectedIndex);
    renderThumbnails();

    document.getElementById('loadingState').style.display = 'none';
    document.getElementById('timetableView').style.display = 'block';

  } catch (error) {
    console.error('시간표 로드 오류:', error);
    showError(getFriendlyErrorMessage(error));
  }
}

// 선택된 시간표 표시
function displayTimetable(index) {
  if (index < 0 || index >= timetables.length) return;

  const timetable = timetables[index];
  selectedIndex = index;

  // 메인 이미지
  document.getElementById('mainTimetable').src = timetable.imageUrl;

  // 좋아요/싫어요 수
  document.getElementById('likeCount').textContent = timetable.likes;
  document.getElementById('dislikeCount').textContent = timetable.dislikes;

  // 투표 상태 표시
  const userVote = userVotes[timetable.id];
  updateVoteButtons(userVote);

  // 업로더 정보 (계정 ID 표시)
  const uploaderId = timetable.uploadedBy || '알 수 없음';
  const uploaderDisplay = uploaderId.length > 12 ? `${uploaderId.slice(0, 8)}...` : uploaderId;
  document.getElementById('uploaderInfo').textContent = `업로더: ${uploaderDisplay}`;

  // 삭제 버튼 표시 (자신이 등록한 것만)
  const deleteBtn = document.getElementById('deleteBtn');
  if (timetable.isOwner) {
    deleteBtn.style.display = 'inline-block';
  } else {
    deleteBtn.style.display = 'none';
  }
}

// 투표 버튼 상태 업데이트
function updateVoteButtons(voteType) {
  const likeBtn = document.getElementById('likeBtn');
  const dislikeBtn = document.getElementById('dislikeBtn');

  likeBtn.classList.remove('active-like');
  dislikeBtn.classList.remove('active-dislike');

  if (voteType === 'l') {
    likeBtn.classList.add('active-like');
  } else if (voteType === 'd') {
    dislikeBtn.classList.add('active-dislike');
  }
}

// 썸네일 렌더링
function renderThumbnails() {
  const container = document.getElementById('thumbnails');
  const section = document.getElementById('thumbnailsSection');

  if (timetables.length <= 1) {
    section.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  document.getElementById('thumbnailCount').textContent = timetables.length;

  container.innerHTML = '';

  timetables.forEach((timetable, index) => {
    const thumbnailContainer = document.createElement('div');
    thumbnailContainer.className = 'thumbnail-container';

    const img = document.createElement('img');
    img.src = timetable.imageUrl;
    img.className = 'thumbnail';
    if (index === selectedIndex) {
      img.classList.add('active');
    }

    img.addEventListener('click', (e) => {
      // 일반 클릭: 썸네일 선택
      displayTimetable(index);
      updateThumbnailActive(index);
    });

    // 더블클릭: 이미지 확대
    img.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      openImageModal(timetable.imageUrl, timetable.id);
    });

    const score = document.createElement('div');
    score.className = 'thumbnail-score';
    const scoreValue = timetable.likes - timetable.dislikes;
    score.textContent = scoreValue >= 0 ? `+${scoreValue}` : scoreValue;

    thumbnailContainer.appendChild(img);
    thumbnailContainer.appendChild(score);
    container.appendChild(thumbnailContainer);
  });
}

// 썸네일 활성 상태 업데이트
function updateThumbnailActive(index) {
  const thumbnails = document.querySelectorAll('.thumbnail');
  thumbnails.forEach((thumb, i) => {
    if (i === index) {
      thumb.classList.add('active');
    } else {
      thumb.classList.remove('active');
    }
  });
}

// 계정/관리자 관련 이벤트 리스너 — 치지직 페이지가 아니어도 항상 바인딩
function setupAccountEventListeners() {
  // 계정 ID
  document.getElementById('backupCodeLink').addEventListener('click', async (e) => {
    e.preventDefault();
    await showBackupCode();
  });

  // 관리자 페이지 링크
  document.getElementById('adminPageLink').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: chrome.runtime.getURL('admin.html') });
  });

  // 외부 사이트 업로드 설정 진입 (안내 화면에서만 표시되지만 항상 바인딩)
  const settingsBtn = document.getElementById('openSettingsBtn');
  if (settingsBtn) {
    settingsBtn.addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
  }

  // 라이브 페이지 시간표 버튼 표시 토글
  const injectToggle = document.getElementById('injectToggle');
  if (injectToggle) {
    chrome.storage.local.get('injectButtonEnabled').then((res) => {
      // 저장값이 없으면 기본 ON
      injectToggle.checked = res.injectButtonEnabled !== false;
    });
    injectToggle.addEventListener('change', () => {
      chrome.storage.local.set({ injectButtonEnabled: injectToggle.checked });
    });
  }

  // 계정 모달 닫기
  document.getElementById('closeAccountModal').addEventListener('click', () => {
    closeAccountModal();
  });

  // 모달 오버레이 클릭 시 닫기
  document.querySelector('.modal-overlay').addEventListener('click', () => {
    closeAccountModal();
  });

  // 계정 ID 복사 버튼
  document.getElementById('copyAccountIdBtn').addEventListener('click', () => {
    copyAccountId();
  });

  // 새 계정 생성 버튼
  document.getElementById('createNewAccountBtn').addEventListener('click', async () => {
    await createNewAccount();
  });
}

// 시간표 관련 이벤트 리스너 — 치지직 방송 페이지에서만 바인딩
function setupEventListeners() {
  // 좋아요 버튼
  document.getElementById('likeBtn').addEventListener('click', async () => {
    await handleVote('l');
  });

  // 싫어요 버튼
  document.getElementById('dislikeBtn').addEventListener('click', async () => {
    await handleVote('d');
  });

  // 시간표 등록
  document.getElementById('uploadBtn').addEventListener('click', async () => {
    await handleUpload();
  });

  // 클립보드 붙여넣기 (URL 텍스트)
  document.getElementById('pasteBtn').addEventListener('click', async () => {
    await handlePaste();
  });

  // 이미지 직접 업로드 (붙여넣기 / 파일 선택 / 드래그 앤 드롭)
  setupDirectUploadListeners();

  // 신고 버튼
  document.getElementById('reportBtn').addEventListener('click', async () => {
    await handleReport();
  });

  // 삭제 버튼
  document.getElementById('deleteBtn').addEventListener('click', async () => {
    await handleDelete();
  });

  // 메인 이미지 클릭 - 확대
  document.getElementById('mainTimetable').addEventListener('click', () => {
    if (timetables.length > 0 && selectedIndex >= 0) {
      const currentTimetable = timetables[selectedIndex];
      openImageModal(currentTimetable.imageUrl, currentTimetable.id);
    }
  });

  // 이전 주 버튼
  document.getElementById('prevWeekBtn').addEventListener('click', async () => {
    selectedWeek = getOffsetWeek(selectedWeek.startCompact, -1);
    updateWeekDisplay();
    updateWeekButtons();
    await loadTimetables();
  });

  // 다음 주 버튼
  document.getElementById('nextWeekBtn').addEventListener('click', async () => {
    selectedWeek = getOffsetWeek(selectedWeek.startCompact, 1);
    updateWeekDisplay();
    updateWeekButtons();
    await loadTimetables();
  });
}

// 투표 처리
async function handleVote(voteType) {
  if (timetables.length === 0) return;

  const timetable = timetables[selectedIndex];

  try {
    await vote(timetable.id, voteType);

    // UI 업데이트
    const oldVote = userVotes[timetable.id];

    // 카운트 업데이트
    if (oldVote === 'l') timetable.likes--;
    if (oldVote === 'd') timetable.dislikes--;

    if (oldVote !== voteType) {
      // 새로운 투표
      if (voteType === 'l') timetable.likes++;
      if (voteType === 'd') timetable.dislikes++;
      userVotes[timetable.id] = voteType;
    } else {
      // 투표 취소
      delete userVotes[timetable.id];
    }

    // 화면 갱신
    displayTimetable(selectedIndex);
    renderThumbnails();

  } catch (error) {
    console.error('투표 오류:', error);
    alert(getFriendlyErrorMessage(error));
  }
}

// 클립보드 붙여넣기 처리
async function handlePaste() {
  const input = document.getElementById('imageUrlInput');
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) {
      alert('클립보드가 비어있습니다.');
      return;
    }
    input.value = text;
    input.focus();
  } catch (error) {
    console.error('클립보드 읽기 실패:', error);
    alert('클립보드 읽기에 실패했습니다. 권한을 확인해주세요.');
  }
}

// ============================================================
// 이미지 직접 업로드 (FlareBridge)
// ============================================================

/**
 * 직접 업로드 영역 노출 여부를 결정한다.
 * 관리자이거나 설정에서 전체 개방을 켠 경우에만 보인다.
 */
async function initDirectUploadArea() {
  const area = document.getElementById('directUploadArea');
  if (!area) return;

  const available = await isDirectUploadAvailable(isAdminUser);
  area.style.display = available ? 'block' : 'none';
  if (!available) return;

  // 키가 없으면 업로드 시점에 실패하므로 미리 안내한다
  const apiKey = await getImageHostApiKey();
  if (!apiKey) {
    showDirectUploadHint(
      '이미지 업로드를 쓰려면 설정 페이지에서 API 키를 먼저 입력해주세요.',
      true
    );
  }
}

function setupDirectUploadListeners() {
  const dropZone = document.getElementById('dropZone');
  const fileInput = document.getElementById('imageFileInput');
  const clearBtn = document.getElementById('stagedClear');
  if (!dropZone || !fileInput) return;

  // 클릭 → 파일 선택
  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) stageImage(file);
    // 같은 파일을 다시 골라도 change가 발생하도록 초기화
    fileInput.value = '';
  });

  // 드래그 앤 드롭
  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });
  dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('dragover');
  });
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) stageImage(file);
  });

  // 팝업 어디서든 Ctrl+V로 이미지 붙여넣기.
  // 이미지가 없으면 아무것도 하지 않아 URL 입력창의 일반 텍스트 붙여넣기를 방해하지 않는다.
  document.addEventListener('paste', (e) => {
    const area = document.getElementById('directUploadArea');
    if (!area || area.style.display === 'none') return;
    const blob = extractImageFromClipboard(e.clipboardData);
    if (!blob) return;
    e.preventDefault();
    stageImage(blob);
  });

  if (clearBtn) {
    clearBtn.addEventListener('click', clearStagedImage);
  }
}

/** 업로드할 이미지를 선택 상태로 만들고 미리보기를 띄운다. */
function stageImage(blob) {
  const error = validateImageBlob(blob);
  if (error) {
    showDirectUploadHint(error, true);
    return;
  }

  clearStagedImage();

  const name = buildImageFileName(blob);
  stagedImage = {
    blob,
    name,
    previewUrl: URL.createObjectURL(blob),
  };

  document.getElementById('stagedThumb').src = stagedImage.previewUrl;
  document.getElementById('stagedName').textContent = name;
  document.getElementById('stagedSize').textContent = formatFileSize(blob.size);
  document.getElementById('stagedPreview').style.display = 'flex';
  document.getElementById('dropZone').style.display = 'none';
  showDirectUploadHint('등록하기를 누르면 이미지를 업로드한 뒤 시간표로 등록합니다.');
}

/** 선택된 이미지를 해제하고 입력 UI를 원래대로 되돌린다. */
function clearStagedImage() {
  if (stagedImage) {
    URL.revokeObjectURL(stagedImage.previewUrl);
    stagedImage = null;
  }
  const preview = document.getElementById('stagedPreview');
  const dropZone = document.getElementById('dropZone');
  if (preview) preview.style.display = 'none';
  if (dropZone) dropZone.style.display = 'block';
  showDirectUploadHint('');
}

function showDirectUploadHint(message, isError = false) {
  const hint = document.getElementById('directUploadHint');
  if (!hint) return;
  hint.textContent = message;
  hint.style.display = message ? 'block' : 'none';
  hint.classList.toggle('error', isError);
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// 이미지 URL 정규화: query string / fragment 제거
// 예) https://host/a.png?type=w1600 → https://host/a.png
function normalizeImageUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return rawUrl;
  }
}

// 시간표 등록 처리
async function handleUpload() {
  const input = document.getElementById('imageUrlInput');
  const rawUrl = input.value.trim();

  // 이미지를 직접 선택했으면 업로드 후 그 URL로 등록한다.
  // 둘 다 입력된 경우 사용자가 방금 고른 이미지를 우선한다.
  if (!stagedImage && !rawUrl) {
    alert('이미지 URL을 입력하거나 등록할 이미지를 선택해주세요.');
    return;
  }

  let url = null;
  if (!stagedImage) {
    url = normalizeImageUrl(rawUrl);
    if (!isValidImageUrl(url)) {
      alert('올바른 HTTPS 이미지 URL을 입력해주세요.');
      return;
    }
  }

  const uploadBtn = document.getElementById('uploadBtn');
  try {
    uploadBtn.disabled = true;

    if (stagedImage) {
      uploadBtn.textContent = '이미지 업로드 중...';
      url = await uploadImageToHost(stagedImage.blob, {
        // 채널별로 폴더를 나눠 FlareBridge 대시보드에서 찾기 쉽게 한다
        folderPath: `/${currentChannelId}`,
        fileName: stagedImage.name,
      });
    }

    uploadBtn.textContent = '등록 중...';

    // 선택된 주차로 등록
    await createTimetable(
      currentChannelId,
      url,
      selectedWeek.startCompact,
      selectedWeek.endCompact
    );

    alert('✅ 시간표가 등록되었습니다!');

    // 입력 필드 초기화
    input.value = '';
    clearStagedImage();

    // 시간표 다시 로드 (선택된 주차 유지)
    await loadTimetables();

  } catch (error) {
    console.error('등록 오류:', error);
    // 업로드 실패 메시지는 이미 사용자용 문구라 그대로 보여준다
    alert(error.imageHost ? `❌ ${error.message}` : getFriendlyErrorMessage(error));
  } finally {
    uploadBtn.disabled = false;
    uploadBtn.textContent = '등록하기';
  }
}

// 삭제 처리
async function handleDelete() {
  if (timetables.length === 0) return;

  const confirmed = confirm(
    '정말로 이 시간표를 삭제하시겠습니까?\n\n' +
    '삭제된 시간표는 관리자가 복구하거나 완전히 제거할 수 있습니다.'
  );

  if (!confirmed) return;

  try {
    const timetable = timetables[selectedIndex];
    await deleteTimetable(timetable.id);

    alert('✅ 시간표가 삭제되었습니다.');

    // 시간표 다시 로드
    await loadTimetables();

  } catch (error) {
    console.error('삭제 오류:', error);
    alert(getFriendlyErrorMessage(error));
  }
}

// 신고 처리
async function handleReport() {
  if (timetables.length === 0) return;

  const reasons = [
    '잘못된 시간표',
    '부적절한 이미지',
    '광고/스팸',
    '기타'
  ];

  const reason = prompt(
    '신고 사유를 선택해주세요:\n\n' +
    '0. 사유 없음 (바로 신고)\n' +
    '1. 잘못된 시간표\n' +
    '2. 부적절한 이미지\n' +
    '3. 광고/스팸\n' +
    '4. 기타 (직접 입력)\n\n' +
    '번호를 입력하세요 (0-4, Enter만 눌러도 신고 가능):'
  );

  // 취소 시 종료
  if (reason === null) return;

  let selectedReason;
  const input = reason.trim();
  const num = parseInt(input);

  if (input === '' || num === 0) {
    // 빈 값 또는 0 입력 시 사유 없음
    selectedReason = '사유 없음';
  } else if (num >= 1 && num <= 3) {
    selectedReason = reasons[num - 1];
  } else if (num === 4) {
    selectedReason = prompt('신고 사유를 입력해주세요:');
    if (!selectedReason || selectedReason.trim() === '') {
      selectedReason = '사유 없음';
    }
  } else {
    alert('잘못된 입력입니다.');
    return;
  }

  try {
    const timetable = timetables[selectedIndex];
    await reportTimetable(timetable.id, selectedReason);

    alert('✅ 신고가 접수되었습니다. 검토 후 조치하겠습니다.');

  } catch (error) {
    console.error('신고 오류:', error);
    alert(getFriendlyErrorMessage(error));
  }
}

// 계정 ID 모달 표시
async function showBackupCode() {
  try {
    const userId = getCurrentUserId();

    if (!userId) {
      alert('❌ 계정 정보를 가져올 수 없습니다.');
      return;
    }

    // 모달에 계정 ID 표시
    document.getElementById('accountIdText').textContent = userId;

    // 모달 표시
    document.getElementById('accountModal').style.display = 'flex';

  } catch (error) {
    console.error('계정 ID 조회 오류:', error);
    alert(getFriendlyErrorMessage(error));
  }
}

// 계정 ID 모달 닫기
function closeAccountModal() {
  document.getElementById('accountModal').style.display = 'none';
}

// 계정 ID 복사
function copyAccountId() {
  const accountId = document.getElementById('accountIdText').textContent;

  navigator.clipboard.writeText(accountId).then(() => {
    const copyBtn = document.getElementById('copyAccountIdBtn');
    const originalText = copyBtn.textContent;
    copyBtn.textContent = '✓ 복사됨!';
    copyBtn.style.background = '#4CAF50';

    setTimeout(() => {
      copyBtn.textContent = originalText;
      copyBtn.style.background = '';
    }, 2000);
  }).catch(error => {
    console.error('복사 실패:', error);
    alert('클립보드 복사에 실패했습니다.');
  });
}

// 새 계정 생성
async function createNewAccount() {
  const confirmed = confirm(
    '⚠️ 정말로 새 계정을 생성하시겠습니까?\n\n' +
    '현재 계정으로 업로드한 시간표는 더 이상 삭제하거나 수정할 수 없게 됩니다.\n' +
    '현재 계정으로 돌아갈 수 있는 방법이 없습니다.\n\n' +
    '계속하시겠습니까?'
  );

  if (!confirmed) return;

  const doubleConfirm = confirm(
    '🚨 최종 확인\n\n' +
    '정말로 새 계정을 생성하시겠습니까?\n' +
    '이 작업은 취소할 수 없습니다!'
  );

  if (!doubleConfirm) return;

  try {
    console.log('🔄 새 계정 생성 시작...');

    // 현재 계정에서 로그아웃
    await auth.signOut();
    console.log('✅ 기존 계정 로그아웃');

    // 새 익명 계정 생성
    await auth.signInAnonymously();
    console.log('✅ 새 계정 생성 완료');

    // 모달 닫기
    closeAccountModal();

    // 성공 메시지
    alert('✅ 새 계정이 생성되었습니다!\n\n페이지를 새로고침합니다.');

    // 페이지 새로고침
    location.reload();

  } catch (error) {
    console.error('❌ 계정 생성 실패:', error);
    alert('계정 생성에 실패했습니다:\n' + error.message);
  }
}

// 안내 화면 표시 (치지직 방송 페이지가 아닐 때)
// 계정/관리자 기능은 계속 사용할 수 있도록 footer는 유지한다.
function showGuideScreen() {
  document.getElementById('channelInfo').style.display = 'none';
  document.querySelector('.week-info').style.display = 'none';
  document.getElementById('loadingState').style.display = 'none';
  document.getElementById('timetableView').style.display = 'none';
  document.getElementById('emptyState').style.display = 'none';
  document.querySelector('.upload-section').style.display = 'none';

  // footer는 의도적으로 숨기지 않음 (내 계정 ID / 관리자 페이지 링크 유지)

  document.getElementById('guideScreen').style.display = 'block';
}

// 에러 표시 (예기치 못한 오류용) — 기본적으로 guide 화면 재사용
function showError(message) {
  if (message) console.error('popup error:', message);
  showGuideScreen();
}

// 주차 표시 업데이트
function updateWeekDisplay() {
  document.getElementById('weekRange').textContent =
    formatWeekRange(selectedWeek.startCompact, selectedWeek.endCompact);
}

// 주차 버튼 활성화/비활성화
function updateWeekButtons() {
  const prevWeekBtn = document.getElementById('prevWeekBtn');
  const nextWeekBtn = document.getElementById('nextWeekBtn');

  // 이전 주 버튼: 항상 활성화 (제한 없음)
  prevWeekBtn.disabled = false;

  // 다음 주 버튼: 현재 주의 다음 주까지만 허용
  // 현재 주 + 1주까지 이동 가능
  const nextWeek = getOffsetWeek(currentWeek.startCompact, 1);

  // 선택된 주가 다음 주보다 크거나 같으면 비활성화
  const canGoNext = selectedWeek.startCompact < nextWeek.startCompact;
  nextWeekBtn.disabled = !canGoNext;

  console.log('주차 버튼 상태:', {
    currentWeek: currentWeek.startCompact,
    selectedWeek: selectedWeek.startCompact,
    nextWeek: nextWeek.startCompact,
    canGoNext,
    nextWeekBtnDisabled: !canGoNext
  });
}

// 이미지 모달 열기 (브라우저 화면에)
// 단일화된 흐름: content.js의 openTimetable로 위임 → 모달 + 조회수까지 한번에
async function openImageModal(imageUrl, timetableId = null) {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.tabs.sendMessage(tabs[0].id, {
      action: 'openTimetable',
      imageUrl,
      timetableId,
    });
    window.close();
  } catch (error) {
    console.error('모달 열기 실패:', error);
    // 실패 시 새 탭으로 열기
    window.open(imageUrl, '_blank');
    window.close();
  }
}

// ============================================================
// 그룹 멤버 탭
// ============================================================

/**
 * 그룹 멤버 탭 로드 및 렌더링
 */
async function loadGroupTabs() {
  try {
    // 현재 채널이 속한 그룹 찾기
    currentGroup = await getGroupForChannel(currentChannelId);

    if (!currentGroup || !currentGroup.channelIds || currentGroup.channelIds.length <= 1) {
      // 그룹이 없거나 멤버가 1명 이하면 탭 숨김
      document.getElementById('groupTabs').style.display = 'none';
      return;
    }

    console.log('👥 그룹 발견:', currentGroup.name, currentGroup.channelIds);

    // 그룹 탭 컨테이너 표시
    document.getElementById('groupTabs').style.display = 'block';

    // 그룹 멤버들의 채널 정보 가져오기
    const container = document.getElementById('groupTabsContainer');
    container.innerHTML = '';

    for (const channelId of currentGroup.channelIds) {
      // 프로필 이미지 로딩 중 표시
      const loadingDiv = document.createElement('div');
      loadingDiv.className = 'group-tab-loading';
      loadingDiv.textContent = '⏳';
      container.appendChild(loadingDiv);

      // 1단계: 기본 정보(이름/이미지)로 뱃지 즉시 표시 + 클릭 핸들러 등록
      getChannelBasicInfo(channelId).then(basic => {
        if (loadingDiv.parentNode !== container) return;

        const img = document.createElement('img');
        if (basic.imageUrl) img.src = basic.imageUrl;
        img.alt = basic.name;
        img.title = basic.name;
        img.className = 'group-tab offline'; // live 상태 도착 전까지는 오프라인 가정
        img.dataset.channelId = channelId;

        if (channelId === currentChannelId) {
          img.classList.add('active');
        }

        img.addEventListener('click', () => {
          switchChannel(channelId);
        });

        container.replaceChild(img, loadingDiv);

        // 2단계: 라이브 상태는 별도 비동기 — 늦거나 timeout이어도 뱃지/클릭은 이미 동작
        getChannelLiveStatus(channelId).then(isLive => {
          if (isLive) {
            img.classList.remove('offline');
            img.title = `${basic.name} 🔴 LIVE`;
          }
        });
      }).catch(error => {
        console.error(`채널 정보 로드 실패 (${channelId}):`, error);
        if (loadingDiv.parentNode === container) {
          container.removeChild(loadingDiv);
        }
      });
    }

  } catch (error) {
    console.error('❌ 그룹 탭 로드 실패:', error);
    document.getElementById('groupTabs').style.display = 'none';
  }
}

/**
 * 다른 채널로 전환
 * @param {string} channelId - 전환할 채널 ID
 */
async function switchChannel(channelId) {
  if (channelId === currentChannelId) {
    return; // 이미 현재 채널이면 아무것도 안 함
  }

  try {
    console.log('🔄 채널 전환:', currentChannelId, '->', channelId);

    // 채널 ID 업데이트
    currentChannelId = channelId;

    // 채널 정보 업데이트
    document.getElementById('channelId').textContent = currentChannelId;
    try {
      const channelInfo = await getChannelInfo(currentChannelId);
      document.getElementById('channelName').textContent = channelInfo.name;
    } catch (error) {
      console.error('채널명 가져오기 오류:', error);
      document.getElementById('channelName').textContent = '알 수 없음';
    }

    // 시간표 다시 로드
    await loadTimetables();

    // 그룹 탭 active 상태 업데이트
    document.querySelectorAll('.group-tab').forEach(tab => {
      if (tab.dataset.channelId === channelId) {
        tab.classList.add('active');
      } else {
        tab.classList.remove('active');
      }
    });

  } catch (error) {
    console.error('❌ 채널 전환 실패:', error);
  }
}

// 이미지 모달 닫기 (사용하지 않음)
function closeImageModal() {
  // content script에서 처리
}

console.log('✅ Popup script loaded');
