// 시간표 크게 보기 모달 — 치지직 탭에는 content.js와 함께 실리고,
// 다른 사이트에서는 팝업이 그 탭에 직접 넣는다 (chrome.scripting, activeTab).
// 같은 탭에 여러 번 넣어도 되게 맨 위에는 function 선언만 둔다 (const · let 금지).

/**
 * 날짜/시간 포맷팅 (확장 상태용)
 */
function formatDateTime() {
  const now = new Date();
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const date = String(now.getDate()).padStart(2, '0');
  const dayName = days[now.getDay()];
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');

  return `${year}-${month}-${date} (${dayName}) ${hours}:${minutes}:${seconds}`;
}

/**
 * 요일 (한자) 가져오기
 */
function getDayNameChinese() {
  const days = ['日', '月', '火', '水', '木', '金', '土'];
  return days[new Date().getDay()];
}

/**
 * 요일 아이콘 가져오기 (한자)
 */
function getDayIcon() {
  const icons = ['日', '月', '火', '水', '木', '金', '土'];
  return icons[new Date().getDay()];
}

/**
 * 일요일 여부 확인
 */
function isSunday() {
  return new Date().getDay() === 0; // 일요일(0)만
}

/**
 * 시간표 이미지를 불러오지 못했을 때 모달에 보여줄 안내 카드
 */
function createImageFallback(imageUrl) {
  const box = document.createElement('div');
  box.className = 'chzzk-modal-fallback';
  // 고정 아이콘 (사용자 데이터 없음)
  box.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M2 2l20 20"/><path d="M10.41 10.41a2 2 0 1 1-2.83-2.83"/><path d="M13.5 13.5 6 21"/><path d="M18 12l3 3"/>' +
    '<path d="M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.05-.22 1.41-.59"/><path d="M21 15V5a2 2 0 0 0-2-2H9"/></svg>';

  const title = document.createElement('strong');
  title.textContent = '시간표 이미지를 불러올 수 없어요';
  const desc = document.createElement('p');
  desc.textContent = '원본이 지워졌거나 주소가 바뀌었을 수 있어요. 확장 프로그램 팝업에서 다른 시간표를 확인하거나 신고해 주세요.';
  box.append(title, desc);

  let host = '';
  try {
    host = new URL(imageUrl).hostname;
  } catch {
    // 잘못된 주소
  }
  if (host) {
    const link = document.createElement('a');
    link.href = imageUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = `${host}에서 직접 열기`;
    box.appendChild(link);
  }
  return box;
}

/**
 * 이미지 모달 생성 및 표시
 */
function showImageModal(imageUrl) {
  // 기존 모달이 있으면 제거
  const existingModal = document.getElementById('chzzk-timetable-image-modal');
  if (existingModal) {
    existingModal.remove();
  }

  // 모달 생성
  const modal = document.createElement('div');
  modal.id = 'chzzk-timetable-image-modal';

  const dayIcon = getDayIcon();
  const sundayClass = isSunday() ? 'sunday' : '';

  modal.innerHTML = `
    <div class="chzzk-modal-overlay"></div>
    <div class="chzzk-modal-datetime">
      <span class="datetime-text">${formatDateTime()}</span>
      <div class="day-badge ${sundayClass}">${dayIcon}</div>
    </div>
    <div class="chzzk-modal-content">
      <button class="chzzk-modal-close">&times;</button>
    </div>
  `;

  // 이미지 주소는 Firestore에서 온 값이라 HTML 문자열에 넣지 않고 속성으로만 넣는다
  const content = modal.querySelector('.chzzk-modal-content');
  const image = document.createElement('img');
  image.className = 'chzzk-modal-image';
  image.alt = '시간표 확대';
  image.addEventListener('error', () => image.replaceWith(createImageFallback(imageUrl)), { once: true });
  image.src = imageUrl;
  content.appendChild(image);

  document.body.appendChild(modal);

  // 날짜/시간 업데이트
  const datetimeElement = modal.querySelector('.chzzk-modal-datetime');
  const datetimeText = modal.querySelector('.datetime-text');
  const dayBadge = modal.querySelector('.day-badge');

  const updateInterval = setInterval(() => {
    // 확장 상태일 때는 시간 업데이트 (1초마다)
    if (!datetimeElement.classList.contains('minimized')) {
      datetimeText.textContent = formatDateTime();
    }

    // 날짜가 바뀌면 요일 아이콘 업데이트
    const newDayIcon = getDayIcon();
    if (dayBadge.textContent !== newDayIcon) {
      const newSundayClass = isSunday() ? 'sunday' : '';
      dayBadge.textContent = newDayIcon;
      dayBadge.className = `day-badge ${newSundayClass}`;
    }
  }, 1000); // 1초마다 업데이트

  // 날짜/시간 위젯 토글 기능
  datetimeElement.addEventListener('click', (e) => {
    e.stopPropagation(); // 오버레이 클릭 이벤트 방지
    datetimeElement.classList.toggle('minimized');
  });

  // 닫기 이벤트
  const closeModal = () => {
    clearInterval(updateInterval); // 타이머 정리
    modal.remove();
  };

  modal.querySelector('.chzzk-modal-close').addEventListener('click', closeModal);
  modal.querySelector('.chzzk-modal-overlay').addEventListener('click', closeModal);

  // ESC 키로 닫기
  const handleKeydown = (e) => {
    if (e.key === 'Escape') {
      closeModal();
      document.removeEventListener('keydown', handleKeydown);
    }
  };
  document.addEventListener('keydown', handleKeydown);
}

/**
 * 시간표 열기 단일 진입점
 * - 팝업의 시간표 클릭과 라이브 화면 인젝션 버튼이 모두 이 함수를 거친다.
 * - 모달 렌더링 + background에 조회수 증가 위임
 */
function openTimetable(imageUrl, timetableId) {
  if (!imageUrl) return;
  showImageModal(imageUrl);
  if (timetableId) {
    chrome.runtime.sendMessage({
      action: 'incrementViewCount',
      timetableId,
    }).catch((err) => console.warn('조회수 증가 요청 실패:', err));
  }
}
