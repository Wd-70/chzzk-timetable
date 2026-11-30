// 실행 환경별 연결점 — 크롬 확장판.
//
// 공용 모듈(utils.js · firebase-service.js · channel-search.js)은 확장 API(chrome.*)나
// 치지직 API 주소를 직접 쓰지 않고 이 두 가지만 쓴다.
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
