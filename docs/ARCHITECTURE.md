# 아키텍처

> 현재 버전: v1.4.0

이 문서는 chzzk-timetable 확장의 **현재** 구조를 설명한다. 과거 의사결정 과정은 [HISTORY.md](HISTORY.md), 향후 계획은 [ROADMAP.md](ROADMAP.md)를 참고.

---

## 1. 컴포넌트 개요

```
┌──────────────────────┐     ┌──────────────────────┐
│  popup.html / .js    │     │  admin.html / .js    │
│  (Presentation)      │     │  (Admin Panel)       │
└──────────┬───────────┘     └──────────┬───────────┘
           │                            │
           │ chrome.tabs.sendMessage    │ Firestore 직접 호출
           │ ('openTimetable')          │ (관리자 권한)
           ▼                            ▼
┌──────────────────────┐     ┌──────────────────────┐
│  content.js / .css   │     │      Firestore       │
│  (View Renderer +    │◀────│  (DB / Auth / Rules) │
│   Live Page Inject)  │     └──────────────────────┘
└──────────┬───────────┘                ▲
           │                            │
           │ chrome.runtime             │
           │ .sendMessage               │
           ▼                            │
┌──────────────────────────────────────┘
│  background.js (service worker)
│  Application + Infrastructure Gateway
│  - 익명 auth (자체 UID)
│  - ViewCount 10분 throttle
│  - Firestore 게이트웨이
│  - 외부 업로드: 동적 스크립트/컨텍스트 메뉴 등록, CSP 우회 fetch
└──────────────────────
```

background.js 메시지 API:

| action | 응답 | 용도 |
|---|---|---|
| `incrementViewCount` | `{ counted }` | 조회수 throttle 후 증가 |
| `getTopTimetable` | `{ timetable \| null }` | 인젝션 버튼용 top 1 |
| `uploadExternal` | `{ success, id? }` | 외부 사이트에서 시간표 등록 |
| `refreshUploadedChannels` | `{ channelIds }` | 내 업로드 이력 → 디렉토리 auto 갱신 |
| `register/unregisterExternalUpload` | `{ ok }` | 외부 content script 동적 등록/해제 |
| `fetchChannelBasic` | `{ id, name, imageUrl }` | (CSP 우회) 채널 정보 |
| `fetchImageDataUrl` | `{ dataUrl }` | (CSP 우회) 이미지 → data URL |
| `openExternalUploadModal` | `{ ok }` | iframe → top frame 모달 라우팅 |

### 1.1 각 컨텍스트의 책임

| 파일 | 역할 |
|---|---|
| `popup.html` / `popup.js` | 시간표 뷰어 UI, 등록/투표/신고/그룹 전환. 사용자 액션을 message intent로 변환. 인젝션 버튼 표시 토글. |
| `settings.html` / `settings.js` / `settings.css` | **options_page.** 외부 사이트 업로드 토글(권한 요청), 트리거(단축키/우클릭) 설정, 단축키 조합, 채널 디렉토리 관리. |
| `admin.html` / `admin.js` | 관리자 페이지: 신고 처리, 시간표 검토, 스트리머 그룹 CRUD. Firestore 직접 호출. popup에서 `chrome.tabs.create`로 진입. |
| `content.js` / `content.css` | (1) 이미지 모달 렌더러 (2) 라이브 페이지 인젝션 버튼. popup/inject 둘 다 `openTimetable` 메시지로 진입. |
| `external-upload.js` / `external-upload.css` | 외부 사이트(`<all_urls>`)에 동적 등록되는 content script. 단축키+클릭/우클릭으로 이미지 → 업로드 모달. CSP 우회 위해 채널정보/이미지 fetch는 background 경유. |
| `channel-directory.js` | `chrome.storage.local` 기반 채널 디렉토리 헬퍼 (auto/manual/hidden). Firebase 비의존 — settings와 external-upload 양쪽에서 로드. |
| `background.js` (SW) | Firebase compat SDK + 익명 auth. 메시지 핸들러 + 외부 업로드 동적 스크립트/컨텍스트 메뉴 등록. |
| `firebase-service.js` | popup/admin에서 사용하는 Firestore CRUD 래퍼. 트랜잭션 기반 투표, 자동 숨김, 캐시 무효화. |
| `admin-config.js` | DDD 분리된 관리자 정책: `AdminPolicy.isAdmin()` (pure) + `AdminRepository.fetchAdminUids()` (Firestore 조회) + `checkIsAdmin(uid)` (조합). 관리자 목록은 `/config/admins` 문서로 서버 관리. |
| `utils.js` | 날짜/주차 변환, 이미지 URL 검증, Chzzk API 채널 조회(기본 정보/라이브 상태 분리), 캐시 헬퍼. |

---

## 2. 시간표 열기 단일 경로

popup의 시간표 클릭과 라이브 페이지 인젝션 버튼 클릭은 **완전히 동일한 경로**로 동작한다.

```
[popup 클릭]                     [인젝션 버튼 클릭]
      │                                │
      └── chrome.tabs.sendMessage ─────┤ (openTimetable)
                                       ▼
                ┌──────── content.js ────────┐
                │  openTimetable(url, tid):   │
                │    showImageModal(url)      │
                │    runtime.sendMessage(     │
                │      'incrementViewCount')  │
                └──────────────┬──────────────┘
                               ▼
                ┌────── background.js ────────┐
                │  10분 throttle 체크 →        │
                │  Firestore vc++ 트랜잭션      │
                └─────────────────────────────┘
```

### 2.1 라이브 페이지 인젝션 버튼

- 트리거: `chzzk.naver.com/live/{channelId}` 진입 시 background에 `getTopTimetable` 요청.
- 표시 조건: 이번 주 `r=false && h=false` 시간표 1건 이상 존재.
- 위치: 방송 제목 영역 우측 끝 (`absolute; right:0`).
- SPA 라우팅 대응: `history.pushState` 후킹 + 5초 polling fallback.
- 툴팁: `document.body`에 fixed로 분리 (stacking context 회피, z-index int32-max).
- 표시 토글: `chrome.storage.local`의 `injectButtonEnabled` (키 부재 시 기본 ON). popup 푸터에서 설정하며, `storage.onChanged`로 즉시 반영. OFF면 `evaluateInjectButton` 진입부에서 차단.

### 2.2 조회수 throttle

- 정책: 동일 timetableId에 대해 디바이스 단위 10분 1회.
- 저장소: `chrome.storage.local` (background 단일 출처).
- 순수 함수: `canCountView(lastViewedAt, now)` — 테스트 가능.

---

## 3. 외부 사이트 업로드 (선택 기능)

치지직 외 임의의 사이트에서 이미지를 시간표로 등록하는 기능. **사용자가 settings에서 직접 켤 때만** 활성화된다.

### 3.1 활성화 흐름

```
settings.js: 토글 ON
   │
   ├─ chrome.permissions.request({ origins: <all_urls> })   # 동적 권한 요청
   │
   └─ runtime.sendMessage('registerExternalUpload')
          │
          ▼
     background.js
       chrome.scripting.registerContentScripts(             # allFrames, chzzk 제외
         [channel-directory.js, external-upload.js], external-upload.css)
       syncContextMenu()                                    # 우클릭 메뉴 생성
```

- 토글 OFF: 스크립트 unregister + 컨텍스트 메뉴 제거 + 권한 회수(`permissions.remove`).
- 복원: SW 평가 시 / `onStartup` / `onInstalled`에서 `syncExternalUploadRegistration()` — 토글 ON + 권한 보유면 재등록.
- 권한·토글 불일치 자동 보정: settings 진입 시 `permissions.contains`로 실제 권한과 storage 토글 동기화.

### 3.2 트리거

| 트리거 | 경로 | 비고 |
|---|---|---|
| 단축키 + 클릭 | `external-upload.js` click(capture) → `matchesModifier` | 조합키(Alt/Ctrl/Shift) 사용자화, `externalUploadModifiers` |
| 이미지 우클릭 | `background.js` `contextMenus.onClicked` → `srcUrl` | iframe/라이트박스 무관하게 동작 |

두 트리거는 `externalUploadShortcutEnabled` / `externalUploadContextMenuEnabled`로 개별 ON/OFF (최소 하나 유지).

### 3.3 모달 / iframe 처리

- 모달은 항상 **top frame**의 `document.body`에 fixed로 렌더 (`all: initial` + z-index int32-max로 외부 CSS 격리).
- iframe(예: 네이버 카페)에서 클릭이 잡히면 background를 거쳐 `openExternalUploadModal` → top frame으로 라우팅 (모달이 iframe에 갇히는 것 방지).
- 채널 선택: 디렉토리 채널을 프로필 배지로 표시 + 직접 입력. 주차는 좌우 화살표(지난 2주~다음 주).

### 3.4 CSP 우회

외부 사이트의 `connect-src` / `img-src` 정책에 막히지 않도록, 채널 정보(`fetchChannelBasic`)와 프로필 이미지(`fetchImageDataUrl`, base64 data URL)를 모두 background에서 fetch해 전달한다.

### 3.5 채널 디렉토리 (`channel-directory.js`)

| 필드 | 의미 | 출처 |
|---|---|---|
| `auto` | 내가 업로드한 채널 | Firestore `uid==me` distinct `ch` → `refreshUploadedChannels` |
| `manual` | 직접 추가한 채널 | settings 입력 또는 모달에서 신규 입력 시 누적 |
| `hidden` | auto에서 감춘 채널 | 자동 새로고침에도 다시 안 나옴. `getAllDirectoryChannels`에서 제외 |

---

## 4. DDD 계층 매핑 (현재 적용)

본격적인 계층 분리는 [ROADMAP.md](ROADMAP.md)에서 점진적으로 진행한다. 현재까지 정착된 계층 구조:

| 계층 | 위치 | 예시 |
|---|---|---|
| **Presentation** | `popup.js`, `admin.js` | UI 렌더링, 사용자 입력 |
| **View Renderer / ACL** | `content.js` | 모달 렌더링, 외부 진입점 단일화 (Anti-Corruption Layer) |
| **Application (UseCase)** | `background.js` 내 함수 | `incrementViewCountUseCase`, `getTopTimetableUseCase`, `uploadExternalTimetableUseCase`, `refreshUploadedChannelsUseCase` |
| **Domain Policy** | `admin-config.js`, `background.js` | `AdminPolicy.isAdmin()`, `canCountView()`, `isTimetableVisible()` |
| **Infrastructure (Repository)** | `background.js` 내 `TimetableRepo`, `admin-config.js` 내 `AdminRepository` | Firestore 호출 모음 |

### 4.1 도메인 규칙 위치

| 규칙 | 위치 | 형태 |
|---|---|---|
| 시간표 가시성 (`!h && !r`) | `background.js` `isTimetableVisible()` | pure function |
| 점수 (`l - d`), 자동숨김 (`d > l + 5`) | `firebase-service.js` 내 트랜잭션 | (P1: 도메인 모델로 추출 예정) |
| 관리자 판정 | `admin-config.js` `AdminPolicy.isAdmin(uid, uids)` | pure function |
| 조회수 throttle (10분) | `background.js` `canCountView(lastViewedAt, now)` | pure function |
| 이미지 URL 정규화 | `popup.js` 및 `background.js` `normalizeImageUrl()` | URL 파서로 query/fragment 제거 |
| 주차 계산 | `utils.js` (월요일 시작, compact `YYYYMMDD`) | helper |

---

## 5. 인증

- 익명 인증 (Firebase Anonymous Auth): popup/admin/content 컨텍스트 자체 UID, background 컨텍스트 별도 자체 UID.
- 사용자 입장에서는 디바이스(브라우저 프로필)당 1개 계정. 동기화 없음.
- 관리자 판정: 인증된 UID가 `/config/admins` 문서의 `uids` 배열에 있는지 확인.

---

## 6. 캐시

- popup 시간표 조회: `chrome.storage.local` (1시간 TTL, 키: `timetables_{channelId}_{ws}`). **빈 결과(`[]`)는 캐시하지 않음** — 타 사용자 신규 등록 즉시 반영.
- 관리자 목록: 세션 메모리 캐시 (페이지 열린 동안 1회 조회).
- 채널 기본 정보 / 외부 fetch: `utils.js`·`background.js`의 `Map` 메모리 캐시.
- 무효화: 시간표/투표 변경 시 관련 키만 삭제 (외부 업로드 시에도 본인 디바이스의 해당 키 제거).

---

## 7. 디렉토리 구조

```
chzzk-timetable/
├── manifest.json              # MV3, 권한(+optional <all_urls>), content_scripts
├── popup.html  / .js / .css   # 메인 UI + 인젝션 토글
├── settings.html / .js / .css # options_page (외부 업로드 설정)
├── admin.html  / .js / .css   # 관리자 페이지 (popup에서 tabs.create)
├── content.js  / .css         # 콘텐츠 스크립트 (모달 + 인젝션)
├── external-upload.js / .css  # 외부 사이트 동적 content script
├── channel-directory.js       # 채널 디렉토리 헬퍼 (storage 기반)
├── background.js              # service worker
├── firebase-config.js         # (gitignore) 실제 키
├── firebase-config.example.js # 템플릿
├── firebase-service.js        # popup/admin Firestore 래퍼
├── admin-config.js            # 관리자 정책 (DDD 분리)
├── utils.js                   # 헬퍼 모음
├── firestore.rules            # Firestore 보안 규칙
├── privacy.html               # GitHub Pages 호스팅
├── firebase-sdk/              # compat SDK 로컬 사본
├── images/                    # icon16/48/128 (+ icon.png 마스터)
├── releases/                  # 버전별 패키징 zip 보관
└── docs/                      # 이 문서들 (+ STORE_DESCRIPTION.txt)
```
