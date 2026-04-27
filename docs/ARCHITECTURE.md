# 아키텍처

> 현재 버전: v1.3.1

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
└──────────────────────
```

### 1.1 각 컨텍스트의 책임

| 파일 | 역할 |
|---|---|
| `popup.html` / `popup.js` | 시간표 뷰어 UI, 등록/투표/신고/그룹 전환. 사용자 액션을 message intent로 변환. |
| `admin.html` / `admin.js` | 관리자 페이지: 신고 처리, 시간표 검토, 스트리머 그룹 CRUD. Firestore 직접 호출. |
| `content.js` / `content.css` | (1) 이미지 모달 렌더러 (2) 라이브 페이지 인젝션 버튼. popup/inject 둘 다 `openTimetable` 메시지로 진입. |
| `background.js` (SW) | Firebase compat SDK + 익명 auth. `incrementViewCount` / `getTopTimetable` 메시지 핸들러. |
| `firebase-service.js` | popup/admin에서 사용하는 Firestore CRUD 래퍼. 트랜잭션 기반 투표, 자동 숨김, 캐시 무효화. |
| `admin-config.js` | DDD 분리된 관리자 정책: `AdminPolicy.isAdmin()` (pure) + `AdminRepository.fetchAdminUids()` (Firestore 조회) + `checkIsAdmin(uid)` (조합). 관리자 목록은 `/config/admins` 문서로 서버 관리. |
| `utils.js` | 날짜/주차 변환, 이미지 URL 검증, Chzzk API 채널 조회, 캐시 헬퍼. |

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

### 2.2 조회수 throttle

- 정책: 동일 timetableId에 대해 디바이스 단위 10분 1회.
- 저장소: `chrome.storage.local` (background 단일 출처).
- 순수 함수: `canCountView(lastViewedAt, now)` — 테스트 가능.

---

## 3. DDD 계층 매핑 (현재 적용)

본격적인 계층 분리는 [ROADMAP.md](ROADMAP.md)에서 점진적으로 진행한다. 현재까지 정착된 계층 구조:

| 계층 | 위치 | 예시 |
|---|---|---|
| **Presentation** | `popup.js`, `admin.js` | UI 렌더링, 사용자 입력 |
| **View Renderer / ACL** | `content.js` | 모달 렌더링, 외부 진입점 단일화 (Anti-Corruption Layer) |
| **Application (UseCase)** | `background.js` 내 함수 | `incrementViewCountUseCase`, `getTopTimetableUseCase` |
| **Domain Policy** | `admin-config.js`, `background.js` | `AdminPolicy.isAdmin()`, `canCountView()`, `isTimetableVisible()` |
| **Infrastructure (Repository)** | `background.js` 내 `TimetableRepo`, `admin-config.js` 내 `AdminRepository` | Firestore 호출 모음 |

### 3.1 도메인 규칙 위치

| 규칙 | 위치 | 형태 |
|---|---|---|
| 시간표 가시성 (`!h && !r`) | `background.js` `isTimetableVisible()` | pure function |
| 점수 (`l - d`), 자동숨김 (`d > l + 5`) | `firebase-service.js` 내 트랜잭션 | (P1: 도메인 모델로 추출 예정) |
| 관리자 판정 | `admin-config.js` `AdminPolicy.isAdmin(uid, uids)` | pure function |
| 조회수 throttle (10분) | `background.js` `canCountView(lastViewedAt, now)` | pure function |
| 이미지 URL 정규화 | `popup.js` `normalizeImageUrl()` | URL 파서로 query/fragment 제거 |
| 주차 계산 | `utils.js` (월요일 시작, compact `YYYYMMDD`) | helper |

---

## 4. 인증

- 익명 인증 (Firebase Anonymous Auth): popup/admin/content 컨텍스트 자체 UID, background 컨텍스트 별도 자체 UID.
- 사용자 입장에서는 디바이스(브라우저 프로필)당 1개 계정. 동기화 없음.
- 관리자 판정: 인증된 UID가 `/config/admins` 문서의 `uids` 배열에 있는지 확인.

---

## 5. 캐시

- popup 시간표 조회: `chrome.storage.local` (1시간 TTL, 키: `timetables_{channelId}_{ws}`).
- 관리자 목록: 세션 메모리 캐시 (페이지 열린 동안 1회 조회).
- 무효화: 시간표/투표 변경 시 popup이 관련 키만 삭제. (이전: `clear()` 전체 → ROADMAP.md P2 항목으로 키 단위 무효화 진행됨.)

---

## 6. 디렉토리 구조

```
chzzk-timetable/
├── manifest.json              # MV3, 권한, content_scripts
├── popup.html  / .js / .css   # 메인 UI
├── admin.html  / .js / .css   # 관리자 페이지 (options_page)
├── content.js  / .css         # 콘텐츠 스크립트 (모달 + 인젝션)
├── background.js              # service worker
├── firebase-config.js         # (gitignore) 실제 키
├── firebase-config.example.js # 템플릿
├── firebase-service.js        # popup/admin Firestore 래퍼
├── admin-config.js            # 관리자 정책 (DDD 분리)
├── utils.js                   # 헬퍼 모음
├── firestore.rules            # Firestore 보안 규칙
├── privacy.html               # GitHub Pages 호스팅
├── firebase-sdk/              # compat SDK 로컬 사본
├── images/                    # icon16/48/128
└── docs/                      # 이 문서들
```
