# 작업 방향 문서 (Work Plan)

> 작성일: 2026-04-07
> 대상 버전: v1.4.0 (예정)

이 문서는 chzzk-timetable 확장의 향후 리팩토링 방향과 신규 기능 추가 계획을 기록한다.

---

## 1. 리팩토링 방향 (DDD 관점)

현재 코드는 기능적으로는 동작하지만 다음과 같이 계층이 섞여 있다.

- `popup.js` (766줄): UI + 전역 상태 + 비즈니스 로직 호출
- `admin.js` (1800+줄): 관리자 UI + 신고/시간표/그룹 관리 로직 일체
- `firebase-service.js`: 인프라(트랜잭션) + 비즈니스 규칙(자동 숨김 등) + 캐시 무효화 혼재
- `utils.js`: 날짜/검증/캐시/Chzzk API/해시가 한 파일에 잡동사니 형태로 존재

### 1.1 목표 계층 구조

```
presentation/   popup.js, admin.js, content.js  ← UI/상태만
application/    UseCase (Upload, Vote, ManageGroup, ViewTimetable)
domain/
  models/       Timetable, Vote, StreamerGroup
  services/     TimetableVisibilityService, VotingService
  repositories/ ITimetableRepository, IVoteRepository, IGroupRepository (인터페이스)
infrastructure/
  FirestoreTimetableRepository, FirestoreVoteRepository,
  CacheService, ChzzkApiService, FirebaseAuthService
```

### 1.2 핵심 비즈니스 규칙 (도메인으로 옮길 대상)

- **자동 숨김**: `dislikes > likes + 5` → `TimetableVisibilityService.shouldHide()`
- **점수 계산**: `likes - dislikes` → `Timetable.getScore()`
- **소유자 판정**: `uid === currentUserId` → `Timetable.isOwnedBy(userId)`
- **투표 토글/전환**: 같은 타입 재투표시 취소, 다른 타입이면 전환 → `VotingService.applyVote()`
- **이미지 URL 유효성**: HTTPS + 확장자 검증 → `Timetable.isImageValid()`
- **주차 범위(WeekRange)**: `ws`/`we` compact 포맷 처리 → ValueObject

### 1.3 우선순위별 단계

| 순위 | 작업 | 비고 |
|---|---|---|
| 🔴 P1 | `domain/models/`에 `Timetable`, `Vote`, `StreamerGroup` 엔티티 추출 | 기존 코드 영향 최소, 점진적 도입 |
| 🔴 P1 | `admin.js` 분할: `admin-reports.js` / `admin-timetables.js` / `admin-groups.js` | 가장 체감 효과 큼 |
| 🟡 P2 | Repository 인터페이스 + Firestore 구현 분리 | Firebase 의존 격리 |
| 🟡 P2 | UseCase 계층 도입 후 popup.js의 핸들러를 얇게 | UI는 렌더링만 |
| 🟡 P2 | 캐시 무효화: `chrome.storage.local.clear()` 전체 삭제 → 키 단위 무효화 | 성능 |
| 🟢 P3 | `utils.js` 해체 → 도메인/인프라 모듈로 이동 | 응집도 |
| 🟢 P3 | `background.js`의 미사용 `syncWithServer()` 정리 또는 구체화 결정 | |

> **원칙**: 큰 빅뱅 리팩토링 금지. 새 기능 추가시 그 기능이 닿는 영역부터 도메인 모델을 도입한다.

---

## 2. 신규 기능 계획

### 2.1 [F1] 치지직 라이브 화면에 "시간표 보기" 버튼 인젝션

#### 요구사항
- 현재 탭이 `https://chzzk.naver.com/live/{channelId}` 일 때
- 해당 스트리머의 **이번 주 시간표가 존재할 경우**에만
- 라이브 화면 위에 "시간표 보기" 버튼을 인젝션
- 클릭시 기존 `showImageModal()`로 가장 좋아요 많은(=1순위) 시간표를 띄움

#### 검토 / 설계 메모

**A. 어디서 호출하나?**
- `content.js`에서 직접 Firestore에 접근하기 어렵다 (현재 `firebase-service.js`는 popup/admin 컨텍스트에서만 로드됨, content script는 페이지 컨텍스트와 격리되어 있고 firebase SDK 미주입).
- 두 가지 옵션:
  1. **background.js를 데이터 게이트웨이로 사용**
     - content.js → `chrome.runtime.sendMessage({action:'getTopTimetableForChannel', channelId, week})`
     - background에서 Firestore 호출, 결과 반환
     - 단점: background(service worker)에 firebase SDK 도입 필요 → manifest/스크립트 import 추가
  2. **content.js에 firebase SDK 주입**
     - 무겁고 CSP 충돌 우려, 비추천
- **결정: 옵션 1 (background를 게이트웨이로).** 추후 캐시 공유에도 유리.

**B. 트리거 시점**
- SPA 라우팅 대응 필요. 치지직은 SPA이므로 `content.js`가 최초 1회만 실행됨.
- `MutationObserver` 또는 `history.pushState` 후킹으로 URL 변경을 감지하여 채널 변경시 버튼 재평가.
- 또는 단순히 주기적 polling (5초) — MVP는 polling으로 시작 가능.

**C. 채널 ID 추출**
- URL: `chzzk.naver.com/live/{channelId}` 에서 정규식으로 추출.

**D. 버튼 위치/스타일**
- 라이브 플레이어 컨트롤 영역 또는 채널명 옆 floating 버튼.
- DOM 구조 변경에 깨지지 않도록 **`position: fixed` floating 버튼**으로 시작 (우측 하단).
- `content.css`에 스타일 추가, 기존 모달 클래스 재사용.

**E. "이번 주 시간표 존재" 판정**
- 도메인 규칙: `currentWeek` (월~일) compact range로 Firestore 조회 → 결과 1개 이상 + `r=false` + 자동숨김 아닌 것.
- 캐시 활용 (기존 `getTimetables` 캐시 키 동일하게).

**F. DDD 관점 매핑**
- 신규 UseCase: `GetTopVisibleTimetableUseCase(channelId, week)`
- background.js는 application layer 진입점 역할
- `Timetable.shouldBeHidden()` 도메인 규칙을 background에서도 사용 → **이 기능을 만들면서 `domain/models/Timetable.js` 추출 P1을 함께 진행**한다.

#### 작업 항목
1. `domain/models/Timetable.js` 신설 (visibility/score/소유 규칙)
2. `background.js`에 firebase 초기화 + 메시지 핸들러 (`getTopTimetable`) 추가
3. `content.js`에 URL 변경 감지 + 버튼 인젝션 로직 + 클릭시 모달
4. `content.css`에 floating 버튼 스타일
5. `manifest.json` 권한/스크립트 점검 (background에서 firebase SDK 로드 가능한지)

---

### 2.2 [F2] 팝업 업로드 영역에 "클립보드 붙여넣기" 버튼

#### 요구사항
- 시간표 등록 영역의 URL `<input>` 옆에 "📋 붙여넣기" 버튼
- 클릭시 `navigator.clipboard.readText()` 호출 → input에 채움
- 권한 거부/HTTPS 아님 등 에러 처리 (alert)

#### 검토 메모
- `manifest.json` 권한: `clipboardRead`는 popup에서 `navigator.clipboard.readText()` 사용시 추가 필요할 수 있음. 확장 popup은 chrome-extension:// 컨텍스트라 일반적으로 권한 없이도 readText 동작하지만, 안전하게 `clipboardRead` 권한 추가 권장.
- UX: 붙여넣기 후 자동으로 input의 유효성(`isValidImageUrl`) 표시. 유효하면 등록 버튼 강조.
- 도메인 영향 없음 — 순수 UI 개선.

#### 작업 항목
1. `popup.html` upload-section에 paste 버튼 추가
2. `popup.js` paste 핸들러 추가
3. (선택) `popup.css` 버튼 스타일
4. `manifest.json`에 `clipboardRead` 권한 추가 검토

---

## 3. 작업 순서 제안

1. **F2 (붙여넣기 버튼)** — 가장 작고 위험 없음. 워밍업.
2. **`domain/models/Timetable.js` 추출** — 리팩토링 P1 시작.
3. **F1 (라이브 화면 버튼 인젝션)** — 도메인 모델을 활용해 구현.
4. 이후 admin.js 분할(P1) → Repository 분리(P2) 순서로 점진 진행.

---

## 4. 시간표 열기 동작 단일화 (결정됨)

팝업의 시간표 클릭과 라이브 화면 인젝션 버튼 클릭은 **완전히 동일한 경로**로 동작시킨다.
조회수 카운트도 두 경우 모두 적용한다.

### 4.1 단일 흐름

```
[popup 클릭]                        [인젝션 버튼 클릭]
      │                                    │
      └── chrome.tabs.sendMessage ─────────┤
                  (openTimetable)          │
                                           ▼
                        ┌─────────── content.js ───────────┐
                        │  openTimetable(imageUrl, tid) {  │
                        │    showImageModal(imageUrl);     │
                        │    runtime.sendMessage(          │
                        │      'incrementViewCount', tid)  │
                        │  }                               │
                        └────────────────┬─────────────────┘
                                         │
                                         ▼
                        ┌────────── background.js ─────────┐
                        │  firebase init + 익명 auth         │
                        │  on 'incrementViewCount':          │
                        │    10분 중복 체크 (storage.local)  │
                        │    db.timetables.update(vc+1)      │
                        │  on 'getTopTimetable': (F1용)       │
                        └────────────────────────────────────┘
```

### 4.2 결정 사항

- **A안 채택**: background.js에 Firebase compat SDK를 `importScripts`로 로드.
  - `firebase-config.js`의 `enablePersistence()`는 service worker에서 실패하므로 **재사용하지 않고** background 전용 초기화 코드 작성.
  - compat SDK가 SW에서 정상 동작하지 않으면 → B안(REST API) fallback.
- background는 **자체 익명 UID**로 인증 (popup과 분리). 조회수 중복 방지는 디바이스 단위(`chrome.storage.local`의 timestamp)로 충분.
- 10분 중복 체크 로직은 popup의 `localStorage` → `chrome.storage.local`로 이전하여 background가 단일 진실 출처로 관리.
- popup의 기존 `incrementViewCount()` 직접 호출은 제거. popup은 더 이상 view count에 관여하지 않음.

### 4.3 변경 대상 파일

| 파일 | 변경 |
|---|---|
| `background.js` | Firebase 초기화(SW 전용), 익명 auth, 메시지 핸들러 `incrementViewCount` / `getTopTimetable` 추가 |
| `content.js` | `openTimetable(imageUrl, timetableId)` 함수 + 메시지 핸들러 추가 |
| `popup.js` | `openImageModal()`에서 직접 호출 제거. content에 `openTimetable` 메시지 한 번만 전송 |
| `manifest.json` | background `service_worker` 그대로. 필요시 `type: "module"` 검토 |

---

## 5. 단일화 작업 — DDD 재검토

이 단일화 작업은 단순한 리팩토링처럼 보이지만, **DDD 관점에서 매우 의미 있는 첫 단추**다.
새 계층을 정식으로 만들지 않더라도, 다음과 같은 책임 재배치가 자연스럽게 일어난다.

### 5.1 책임 재배치 (Before / After)

**Before (책임 혼재):**
| 컨텍스트 | 가지고 있던 책임 |
|---|---|
| popup.js | UI + 상태 + "조회수 10분 룰" 도메인 규칙 + Firebase 직접 호출 + content에 메시지 |
| content.js | 모달 렌더링만 |
| background.js | (사실상 없음 — 미사용 코드만) |

**After (책임 분리):**
| 컨텍스트 | 책임 |
|---|---|
| popup.js | **Presentation only** — 사용자 클릭을 "시간표 열기 의도(intent)"로 변환해서 보냄 |
| content.js | **View / Renderer** — 모달 렌더링. 의도를 받아 실행 |
| background.js | **Application + Infrastructure 게이트웨이** — 도메인 규칙(10분 룰) 적용 후 Firestore에 위임 |

popup이 "조회수는 10분에 한 번"이라는 도메인 규칙을 직접 알 필요가 없어진다. **이는 정확히 DDD가 말하는 "비즈니스 규칙은 도메인 계층에"의 축소판**이다.

### 5.2 도메인 규칙이 한 곳으로 모임

흩어진 두 가지 규칙이 background로 응집된다:

- "10분 이내 중복 조회는 카운트하지 않는다" (Throttling Policy)
- "조회수는 1씩 증가한다"

이는 곧 **`ViewCountPolicy` 도메인 서비스**로 추출 가능한 형태:

```js
// 향후 domain/services/ViewCountPolicy.js 후보
class ViewCountPolicy {
  static THROTTLE_MS = 10 * 60 * 1000;
  static canCount(lastViewedAt, now = Date.now()) {
    return !lastViewedAt || (now - lastViewedAt) >= this.THROTTLE_MS;
  }
}
```

지금은 background.js 내부 함수로 두되, **Firebase API에 의존하지 않는 순수 함수**로 작성한다 (테스트 가능성 확보).

### 5.3 UseCase의 윤곽이 드러남

이번 작업으로 자연스럽게 두 개의 UseCase가 background에 등장한다:

| UseCase | 입력 | 동작 | 출력 |
|---|---|---|---|
| `IncrementViewCountUseCase` | `timetableId` | 10분 정책 확인 → Firestore update → 마지막 조회 시간 저장 | `{counted: bool}` |
| `GetTopVisibleTimetableUseCase` (F1용) | `channelId, week` | Firestore 쿼리 → 자동숨김/삭제 필터링 → 좋아요순 top 1 | `Timetable | null` |

두 UseCase 모두 **도메인 규칙을 알지만 UI는 모른다**. application layer 정의에 부합.

### 5.4 Repository 패턴의 씨앗

background에 Firebase가 들어오면서, 자연스럽게 "Firestore 호출"을 한곳에 모으고 싶어진다.
지금은 인터페이스까지 만들 필요는 없지만, background.js 내부에서 작은 함수 그룹으로만 분리해도 충분:

```js
// background.js 내부
const TimetableRepo = {
  async incrementViewCount(id) { /* db.update */ },
  async getTopVisibleByChannelAndWeek(channelId, week) { /* query */ },
};
```

추후 P2 단계에서 이 객체를 별도 모듈로 빼고 인터페이스화하면 그게 곧 Repository 패턴 도입.

### 5.5 단일화 작업의 DDD 가치

| 관점 | 효과 |
|---|---|
| **Bounded Context 명확화** | popup = Presentation, content = View Renderer, background = Application/Infra. 경계가 메시지(intent)로 명시화 |
| **Anti-Corruption Layer** | content.js의 메시지 핸들러가 ACL 역할 — 외부(popup, 인젝션 버튼)의 호출을 단일 진입점으로 받아 도메인 호출로 변환 |
| **Single Source of Truth** | 조회수 throttling 상태가 popup의 `localStorage` → background의 `chrome.storage.local`로 이동, 이중 관리 제거 |
| **Testability** | `ViewCountPolicy.canCount()`를 순수 함수로 분리하면 단위 테스트 가능 |
| **Open/Closed** | 새 진입점(옴니박스, 컨텍스트 메뉴 등)이 추가돼도 background 핸들러 재사용 |

### 5.6 주의할 안티패턴

- ❌ background.js를 단순 "메시지 라우터"로만 만들지 말 것 → 도메인 로직(throttle, 자동숨김 필터)을 명시적으로 표현
- ❌ content.js에서 background의 Firestore 응답을 추가 가공하지 말 것 → background가 이미 가공된 도메인 객체를 반환
- ❌ popup.js가 background에 직접 메시지 보내고 싶은 유혹 참기 → **반드시 content를 거친다**는 단일화 원칙 유지
- ❌ Firebase compat을 background에 import하면서 popup 코드와 강결합되지 않게 — background용 init은 별도 파일/별도 함수로

---

## 6. 미정 / 사용자 확인 필요

- [ ] F1 버튼의 정확한 위치/디자인 (floating vs 채널명 옆 inline)
- [ ] background firebase compat SDK가 SW에서 정상 동작하는지 — 작업 중 검증, 실패 시 REST API fallback
- [ ] 자동 숨김된 시간표만 있을 때 F1 버튼 표시 여부 (제안: 표시 안 함)
- [ ] v1.4.0으로 릴리스할지, 1.3.x 패치로 낼지
