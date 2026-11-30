// 치지직 페이지에서 채널 정보 추출
// 새 버전에서는 버튼 삽입 없이 채널명만 추출

/**
 * 채널명 추출
 * 치지직 페이지의 DOM 구조를 분석하여 채널명을 가져옴
 */
function getChannelName() {
  try {
    // 방법 1: 페이지 타이틀에서 추출
    const title = document.title;
    if (title && title.includes('치지직')) {
      // "채널명 - 치지직" 형식에서 채널명 추출
      const match = title.match(/^(.+?)\s*[-–]\s*치지직/);
      if (match) {
        return match[1].trim();
      }
    }

    // 방법 2: 다양한 선택자로 시도
    const selectors = [
      '[class*="channel_name"]',
      '[class*="streamer_name"]',
      '[class*="broadcaster_name"]',
      '[class*="live_information_user_name"]',
      'h1[class*="name"]',
      'a[href*="/live/"] > span',
    ];

    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (element && element.textContent.trim()) {
        return element.textContent.trim();
      }
    }

    // 방법 3: 타이틀의 첫 부분 사용
    if (title) {
      return title.split(/[-–|]/)[0].trim();
    }

    return null;
  } catch (error) {
    console.error('채널명 추출 오류:', error);
    return null;
  }
}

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

/**
 * 메시지 리스너
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'getChannelInfo') {
    const channelName = getChannelName();
    sendResponse({ channelName });
  } else if (message.action === 'openTimetable') {
    // 단일화된 진입점
    openTimetable(message.imageUrl, message.timetableId);
    sendResponse({ success: true });
  } else if (message.action === 'openImageModal') {
    // 하위 호환 (조회수 카운트 안 됨)
    showImageModal(message.imageUrl);
    sendResponse({ success: true });
  }
  return true;
});

// ============================================================
// 라이브 화면 인젝션 — 시간표 보기 버튼
// ============================================================

const INJECT_BTN_ID = 'chzzk-timetable-inject-btn';
const INJECT_TIP_ID = 'chzzk-timetable-inject-tooltip';
let lastEvaluatedChannelId = null;

/**
 * 현재 URL에서 라이브 채널 ID 추출
 * https://chzzk.naver.com/live/{channelId}
 */
function extractLiveChannelId() {
  const m = location.pathname.match(/^\/live\/([a-zA-Z0-9]+)/);
  return m ? m[1] : null;
}

/**
 * 팝업의 '최근 본 채널'에 기록한다 (popup.js의 recentChannels와 같은 형식).
 * 이름/이미지는 여기서 알 수 없으니 비워 두고, 팝업이 열릴 때 채운다.
 */
async function recordRecentChannel(channelId) {
  if (!channelId) return;
  try {
    const { recentChannels } = await chrome.storage.local.get('recentChannels');
    const list = Array.isArray(recentChannels) ? recentChannels : [];
    const prev = list.find((c) => c.id === channelId);
    const next = [
      { id: channelId, name: prev?.name || null, img: prev?.img || null, at: Date.now() },
      ...list.filter((c) => c.id !== channelId),
    ].slice(0, 24);
    await chrome.storage.local.set({ recentChannels: next });
  } catch (error) {
    // 확장 재로드 직후 등 컨텍스트가 무효하면 조용히 무시
  }
}

function removeInjectButton() {
  const el = document.getElementById(INJECT_BTN_ID);
  if (el) el.remove();
  const tip = document.getElementById(INJECT_TIP_ID);
  if (tip) tip.remove();
}

/**
 * 방송 제목 컨테이너를 찾는다.
 * 치지직은 클래스 이름이 빌드마다 해시로 바뀌므로(예: _title_1nl77_25) 해시를
 * 하드코딩하지 않는다. 안정적 ID(#aside-chatting)로 채팅 제목을 배제하고,
 * 클래스에 "title"이 포함된 방송 제목 헤딩을 문서 순서대로 찾는다.
 */
function findLiveTitleHost() {
  const chat = document.getElementById('aside-chatting');
  const inChat = (el) => !!chat && chat.contains(el);

  // 1) 구버전 명시 셀렉터 우선 (하위호환)
  const legacy = [
    '[class*="video_information_title"]',
    '[class*="live_information_title"]',
    '[class*="live_information_player_title"]',
    '[class*="live_title"]',
    '[class*="player_title"]',
  ];
  for (const sel of legacy) {
    const el = document.querySelector(sel);
    if (el && !inChat(el)) return el;
  }

  // 2) 신버전: 클래스에 title이 들어간 헤딩 (해시 무관).
  //    채팅 제목(#aside-chatting)과 빈 텍스트는 제외, 문서 순서상 방송 제목이 먼저 나온다.
  const heads = document.querySelectorAll('h2[class*="title"], h1[class*="title"]');
  for (const el of heads) {
    if (inChat(el)) continue;
    if (el.textContent.trim()) return el;
  }
  return null;
}

/**
 * 채널 헤더 행(프로필 썸네일 + 채널명 + 팔로우/구독/공유 버튼)을 찾는다.
 * 종료된 방송 페이지처럼 방송 제목이 없을 때의 인젝션 대상(제목 옆 대신 액션 버튼 옆).
 * 해시 무관: 프로필 썸네일은 현재 채널로 가는 링크(a[href="/{channelId}"]) + 이미지로 식별하고,
 * 그 링크의 부모 행을 헤더 행으로 본다. 채팅 영역은 배제.
 */
function findChannelHeaderRow() {
  const channelId = extractLiveChannelId();
  if (!channelId) return null;
  const chat = document.getElementById('aside-chatting');
  const inChat = (el) => !!chat && chat.contains(el);
  const hasActionBtn = (el) =>
    [...el.querySelectorAll('button')].some((b) => /팔로우|구독/.test(b.textContent));

  // 채널 썸네일 링크에서 위로 올라가며, 같은 행 안에 액션 버튼(팔로우/구독)이 있는
  // 조상을 채널 헤더 행으로 본다(작은 단독 프로필 아바타 등은 제외).
  const links = document.querySelectorAll(`a[href="/${channelId}"]`);
  for (const a of links) {
    if (inChat(a) || !a.querySelector('img')) continue; // 프로필 썸네일 링크만
    let node = a.parentElement;
    for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
      if (inChat(node)) break;
      if (hasActionBtn(node)) return node;
    }
  }
  return null;
}

/** 버튼을 삽입할 행을 결정 — 방송 제목 행 우선, 없으면 채널 헤더 행 */
function findInjectRow() {
  const titleHost = findLiveTitleHost();
  if (titleHost) return titleHost.parentElement || titleHost;
  return findChannelHeaderRow();
}

function injectButton(timetable, retriesLeft = 10) {
  removeInjectButton();
  // 호스트가 아직 안 그려졌으면 잠시 후 재시도 (SPA 렌더링 대기)
  if (!findInjectRow() && retriesLeft > 0) {
    setTimeout(() => injectButton(timetable, retriesLeft - 1), 500);
    return;
  }
  const btn = document.createElement('button');
  btn.id = INJECT_BTN_ID;
  btn.type = 'button';
  btn.setAttribute('aria-label', '치지직 시간표 — 이번 주 시간표 보기');

  const icon = document.createElement('span');
  icon.className = 'inject-btn-icon';
  icon.textContent = '📅';
  btn.appendChild(icon);

  // 툴팁은 stacking context를 벗어나기 위해 body에 fixed로 띄움
  const tip = document.createElement('div');
  tip.id = INJECT_TIP_ID;
  tip.innerHTML = '<span class="tooltip-brand">치지직 시간표</span>'
    + '<span class="tooltip-title">이번 주 시간표 보기</span>'
    + '<span class="tooltip-arrow"></span>';
  document.body.appendChild(tip);

  const positionTip = () => {
    const r = btn.getBoundingClientRect();
    tip.classList.add('measuring');
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    tip.classList.remove('measuring');
    const margin = 8;
    // 버튼 아래 + 우측 정렬 (버튼 우측 끝과 툴팁 우측 끝 정렬)
    let left = r.right - tw;
    if (left < margin) left = margin;
    if (left + tw > window.innerWidth - margin) left = window.innerWidth - margin - tw;
    // 기본은 버튼 아래. 아래 공간이 부족하면(우하단 fallback 등) 위로 뒤집는다
    const flipUp = r.bottom + 10 + th > window.innerHeight - margin;
    const top = flipUp ? r.top - th - 10 : r.bottom + 10;
    tip.classList.toggle('flip-up', flipUp);
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
    // 화살표는 버튼 중심에 맞춤
    const arrowLeft = r.left + r.width / 2 - left;
    tip.style.setProperty('--arrow-left', `${Math.round(arrowLeft)}px`);
  };

  const showTip = () => {
    positionTip();
    tip.classList.add('visible');
  };
  const hideTip = () => tip.classList.remove('visible');

  btn.addEventListener('mouseenter', showTip);
  btn.addEventListener('mouseleave', hideTip);
  btn.addEventListener('focus', showTip);
  btn.addEventListener('blur', hideTip);
  window.addEventListener('scroll', positionTip, { passive: true });
  window.addEventListener('resize', positionTip);

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    hideTip();
    recordRecentChannel(extractLiveChannelId());
    openTimetable(timetable.imageUrl, timetable.id);
  });

  // 방송 제목 행 우선, 없으면(종료 방송 등) 채널 헤더 행에 삽입하고 absolute로 우측 끝에 배치
  const row = findInjectRow();
  if (row) {
    // row가 static이면 relative로 만들어 absolute 기준점 확보
    const cs = getComputedStyle(row);
    if (cs.position === 'static') {
      row.style.position = 'relative';
    }
    // 제목/버튼이 시간표 버튼 영역까지 침범하지 않도록 우측 패딩 확보
    row.style.paddingRight = '36px';
    row.appendChild(btn);
  } else {
    // 최후 fallback: 어떤 행도 못 찾으면 fixed 위치 (드묾)
    btn.classList.add('fallback-fixed');
    document.body.appendChild(btn);
  }
}

/**
 * 현재 라이브 채널의 이번주 시간표 존재 여부를 background에 묻고
 * 있으면 floating 버튼 인젝션, 없으면 제거
 */
async function evaluateInjectButton() {
  // 표시 설정 확인 (기본 ON). 꺼져 있으면 버튼을 만들지 않음
  const { injectButtonEnabled } = await chrome.storage.local.get('injectButtonEnabled');
  if (injectButtonEnabled === false) {
    removeInjectButton();
    lastEvaluatedChannelId = null;
    return;
  }

  const channelId = extractLiveChannelId();
  if (!channelId) {
    removeInjectButton();
    lastEvaluatedChannelId = null;
    return;
  }

  // 같은 채널에 대해 이미 평가했고 버튼이 살아있으면 스킵
  if (channelId === lastEvaluatedChannelId && document.getElementById(INJECT_BTN_ID)) {
    return;
  }
  lastEvaluatedChannelId = channelId;

  try {
    console.log('[chzzk-timetable] 인젝션 평가 시작:', channelId);
    const res = await chrome.runtime.sendMessage({
      action: 'getTopTimetable',
      channelId,
    });
    console.log('[chzzk-timetable] background 응답:', res);
    if (res && res.timetable) {
      injectButton(res.timetable);
    } else {
      removeInjectButton();
    }
  } catch (err) {
    console.warn('[chzzk-timetable] 시간표 인젝션 평가 실패:', err);
    removeInjectButton();
  }
}

/**
 * SPA 라우팅 대응 — URL 변경 감지
 */
function watchUrlChanges() {
  let lastUrl = location.href;
  const check = () => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      lastEvaluatedChannelId = null;
      evaluateInjectButton();
    }
  };
  // history API hook
  const origPush = history.pushState;
  const origReplace = history.replaceState;
  history.pushState = function () {
    origPush.apply(this, arguments);
    check();
  };
  history.replaceState = function () {
    origReplace.apply(this, arguments);
    check();
  };
  window.addEventListener('popstate', check);
  // 안전망: 5초마다 체크 (history API 우회 케이스)
  setInterval(check, 5000);
}

// 표시 설정이 바뀌면 즉시 반영 (페이지 새로고침 불필요)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.injectButtonEnabled) return;
  // 다시 평가하도록 캐시 초기화 후 재평가
  lastEvaluatedChannelId = null;
  evaluateInjectButton();
});

// 초기 평가 + URL 변경 감지 시작
evaluateInjectButton();
watchUrlChanges();

console.log('✅ Chzzk Timetable Content Script loaded');
