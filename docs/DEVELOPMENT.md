# 개발 가이드

> 현재 버전: v1.4.0

## 1. 환경 설정

### 1.1 Firebase 프로젝트 준비

1. [Firebase Console](https://console.firebase.google.com/)에서 새 프로젝트 생성.
2. **Firestore Database** 활성화 (리전: `asia-northeast3` 권장).
3. **Authentication → Sign-in method → 익명** 활성화.
4. 웹 앱 등록 후 설정 정보 복사.

### 1.2 `firebase-config.js` 생성

```bash
cp firebase-config.example.js firebase-config.js
```

`firebase-config.js`를 열어 실제 값으로 교체:

```javascript
const firebaseConfig = {
  apiKey: "...",
  authDomain: "...firebaseapp.com",
  projectId: "...",
  storageBucket: "....firebasestorage.app",
  messagingSenderId: "...",
  appId: "...",
};
```

⚠️ `firebase-config.js`는 `.gitignore`에 포함되어 있다. 절대 커밋하지 말 것.

### 1.3 보안 규칙 / 인덱스

- 보안 규칙: 저장소 루트 [`firestore.rules`](../firestore.rules)의 내용을 Firebase Console → Firestore → 규칙에 붙여넣기.
- 인덱스: [FIRESTORE.md §3](FIRESTORE.md#3-인덱스) 참조. 앱 사용 중 인덱스 누락 오류가 나면 콘솔에 표시되는 자동 생성 링크를 클릭한다.

### 1.4 관리자 등록

Firebase Console → Firestore → `config/admins` 문서를 만들고 `uids` 필드(array<string>)에 관리자 UID를 추가한다. 코드 수정 없이 즉시 반영된다 (클라이언트는 세션 메모리 캐시이므로 팝업/관리자 페이지 재진입 시 적용).

---

## 2. 로컬 실행

```
chrome://extensions/ → 개발자 모드 ON → "압축해제된 확장 프로그램 로드" → 프로젝트 폴더 선택
```

수정 후 `chrome://extensions/`의 새로고침 아이콘으로 재로드.

### 2.1 디버깅 팁

| 컨텍스트 | 콘솔 위치 |
|---|---|
| popup | popup 창에서 우클릭 → "검사" |
| content script | 치지직 페이지에서 F12 → Console |
| background (SW) | `chrome://extensions/` → 확장 카드의 "Service Worker" 링크 |
| admin page | admin 페이지에서 F12 |

### 2.2 자주 만나는 오류

| 오류 | 원인 | 대응 |
|---|---|---|
| `Missing or insufficient permissions` | 보안 규칙 충돌, 또는 인젝션 쿼리에 `h/r` 필터 누락 | `firestore.rules` 재배포, 쿼리에 `where('h','==',false).where('r','==',false)` 추가 |
| `The query requires an index` | 복합 인덱스 미생성 | 오류 메시지 링크 클릭 → 자동 생성 |
| `auth/operation-not-allowed` | 익명 로그인 비활성 | Authentication → Sign-in method → 익명 활성화 |
| `firebase is not defined` | popup.html에서 SDK 로드 순서 문제 | `firebase-app-compat.js`가 가장 먼저 로드되는지 확인 |

---

## 3. 웹스토어 배포

### 3.1 새 버전 패키징

1. `manifest.json`의 `version`을 올린다 (semver 권장).
2. 다음 항목만 ZIP으로 묶는다:
   - `manifest.json`
   - `popup.{html,js,css}`
   - `settings.{html,js,css}`
   - `admin.{html,js,css}`, `admin-config.js`
   - `content.{js,css}`
   - `external-upload.{js,css}`, `channel-directory.js`
   - `background.js`
   - `firebase-config.js`, `firebase-service.js`
   - `utils.js`
   - `privacy.html`
   - `firebase-sdk/`, `images/`
3. 제외: `.git/`, `*.md`, `docs/`, `releases/`, `firestore.rules`, `firebase-config.example.js`, `node_modules/`.

### 3.2 업로드

[Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)에서 기존 항목 → 패키지 → 새 패키지 업로드.

배포 정보 (재사용 항목):

| 항목 | 값 |
|---|---|
| 카테고리 | 생산성 |
| 지원 이메일 | kjk7052@gmail.com |
| 웹사이트 | https://github.com/Wd-70/chzzk-timetable |
| 개인정보 처리방침 URL | https://wd-70.github.io/chzzk-timetable/privacy.html |
| 원격 코드 사용 | 아니요 (Firebase SDK는 로컬 포함) |

스토어 상세 설명 본문은 [`docs/STORE_DESCRIPTION.txt`](STORE_DESCRIPTION.txt) 사용.

### 3.3 권한 사용 사유 (재사용)

| 권한 | 사유 |
|---|---|
| `storage` | 캐시(시간표/투표) 및 throttle 상태, 채널 디렉토리·외부 업로드 설정 저장 |
| `activeTab` | 현재 탭의 치지직 채널 ID 식별 |
| `clipboardRead` | 등록 화면 "붙여넣기" 버튼에서 클립보드 URL 읽기 |
| `scripting` | 외부 사이트 업로드 기능 ON 시 content script 동적 등록/해제 |
| `contextMenus` | 외부 사이트 이미지 우클릭 "치지직 시간표로 등록" 메뉴 |
| `host_permissions: chzzk.naver.com/*` | 라이브 페이지 인젝션 + 채널 페이지 식별 |
| `host_permissions: api.chzzk.naver.com/*` | 채널 이름 조회 |
| `host_permissions: googleapis.com/*`, `firebaseio.com/*`, `firebaseapp.com/*` | Firebase 통신 |
| `optional_host_permissions: <all_urls>` | 외부 사이트 업로드 기능(선택). 사용자가 옵션에서 켤 때만 동적 요청, 끄면 즉시 회수 |

### 3.4 스크린샷

크기 1280×800 또는 640×400, PNG/JPG, 최대 5개.
권장 구성: (1) 메인 시간표 화면 (2) 라이브 페이지 인젝션 버튼 (3) 투표 (4) 등록 (5) 그룹 전환.

---

## 4. 커밋 / 브랜치

- 커밋 메시지: `feat(scope): ...`, `fix(scope): ...`, `style(scope): ...`, `refactor(scope): ...`, `chore: ...` (한국어 본문 OK).
- `master` 브랜치 단일 운영. 큰 기능은 별도 브랜치 후 PR.
- 푸시 전 로컬에서 모든 컨텍스트(popup/admin/live page) 한 번씩 동작 확인.
