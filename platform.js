// 실행 환경별 연결점 — 크롬 확장판.
//
// 공용 모듈(utils.js · firebase-service.js · channel-search.js)은 확장 API(chrome.*)나
// 치지직 API 주소를 직접 쓰지 않고 chzzkApiUrl · AppStorage만 쓴다.
// 팝업 화면(popup.js)은 웹앱에서도 그대로 돌기 때문에, 확장에만 있는 동작은 Platform을 거친다.
// 모바일 웹앱(web/)은 같은 이름을 자기 환경에 맞게 정의한 platform.js를 대신 불러온다.
//   - 웹앱: 저장소 = localStorage, 치지직 API = 같은 도메인의 중계 함수(/api/chzzk/…)
//
// 공용 모듈보다 먼저 불러와야 한다.

/** 치지직 API 주소. path 예: 'service/v1/channels/{id}' */
function chzzkApiUrl(path) {
  return 'https://api.chzzk.naver.com/' + String(path).replace(/^\/+/, '');
}

/** 키-값 저장소 (chrome.storage.local과 같은 모양: get(키|키 배열|null) → 객체) */
const AppStorage = {
  get: (keys) => chrome.storage.local.get(keys),
  set: (items) => chrome.storage.local.set(items),
  remove: (keys) => chrome.storage.local.remove(keys),
};

/** 팝업 화면이 쓰는, 환경마다 다른 동작 */
const Platform = {
  kind: 'extension',

  /** 팝업을 연 탭의 주소 (치지직 채널 · 다시보기면 그 채널로 연다) */
  async currentPageUrl() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.url || null;
  },

  openSettings() {
    chrome.runtime.openOptionsPage();
  },

  openAdmin() {
    chrome.tabs.create({ url: chrome.runtime.getURL('admin.html') });
  },

  /**
   * 시간표 크게 보기. 치지직 탭이면 content.js의 openTimetable로 넘긴다
   * (모달 + 조회수까지 한 번에). 다른 사이트이거나 실패하면 새 탭으로 연다.
   */
  async openTimetable(imageUrl, timetableId = null) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.url?.startsWith('https://chzzk.naver.com/')) throw new Error('not-chzzk');
      await chrome.tabs.sendMessage(tab.id, { action: 'openTimetable', imageUrl, timetableId });
    } catch (error) {
      window.open(imageUrl, '_blank');
    }
    window.close();
  },

  /** 화면이 바뀔 때 (웹앱은 주소를 맞춘다) — 확장 팝업은 할 일 없음 */
  onRoute() {},

  /** 채널 이름을 알게 됐을 때 (웹앱은 문서 제목을 바꾼다) */
  setTitle() {},

  /** 채널 화면 · 선택 화면을 다 그린 뒤 (웹앱은 공유받은 이미지를 등록 칸에 넣는다) */
  afterChannelOpen() {},
  afterPicker() {},

  /** 선택 화면 검색창 Enter를 대신 맡았으면 true (웹앱은 이미지 · 카페 · X 주소를 공유받기로) */
  handlePickerInput() {
    return false;
  },

  /** 등록 칸에 글 주소를 넣었을 때 내놓을 동작 (웹앱은 '이 글에서 이미지 찾기') */
  postLinkAction() {
    return null;
  },

  /** 시간표를 등록한 뒤 (웹앱은 공유받은 글의 카페 · 계정과 채널을 짝지어 기억한다) */
  afterUpload() {},

  /** 채널 화면 왼쪽 위 버튼: 맡았으면 true (웹앱은 목록이 아래에 있으면 뒤로 가기로 돌아간다) */
  navigateUp() {
    return false;
  },

  /** 창(시트)이 열리고 닫힐 때 (웹앱은 뒤로 가기로 창이 닫히게 기록을 맞춘다) */
  overlayOpened() {},
  overlayClosed() {},
};
