# 변경 이력

## v1.3.1 (2026-04-28)

- 라이브 페이지 인젝션 버튼 + 커스텀 툴팁 (치지직 그린 #00FFA3, body 분리 fixed로 stacking context 회피)
- 인젝션 버튼과 popup 시간표 클릭 동작 단일화 (모두 content → background → DB 경로)
- 조회수(`vc`) 카운트 도입 + 디바이스 단위 10분 throttle (`chrome.storage.local`)
- 팝업 등록 영역 클립보드 붙여넣기 버튼 (`navigator.clipboard.readText`, `clipboardRead` 권한)
- 관리자 목록 서버 관리 전환 — 코드의 하드코딩 배열 제거, `/config/admins` 문서로 이동. DDD 분리 (`AdminPolicy` / `AdminRepository` / `checkIsAdmin`)
- 치지직 페이지가 아니어도 계정/관리자 기능 사용 가능 (popup 초기화 분리)
- 이미지 URL 저장 시 query/fragment 자동 제거 (`?type=w1600` 같은 크기 제한 우회)

## v1.3.0 (2025-11-24)

- 스트리머 그룹 기능 (`streamerGroups` 컬렉션)
- 같은 그룹 스트리머 간 빠른 전환 (popup 상단 프로필 이미지 탭)
- 관리자 페이지에 그룹 CRUD UI

## v1.2.0 (2025-11-22)

- 전체화면 모달에 날짜/시간 위젯 (한자 요일, 일요일 빨강, 토글 축소)

## v1.1.0 (2025-03-20)

- "백업 코드" → "계정 ID" 용어 정리
- UID 해시 시스템 제거 (UID 자체로 안전, 노출되어도 복원 불가)
- 계정 ID 모달 UI + 원클릭 복사
- 새 계정 생성 기능 (2단계 확인)
- 계정 복원 기능 제거 (Firebase Anonymous Auth 구조상 불가능했던 기능)

## v1.0.0 (2025-03-16)

- 첫 공개 릴리스
- Firestore 기반 시간표 공유, 좋아요/싫어요 투표, 신고, 관리자 페이지
- 다크 테마 UI

---

## 주요 마이그레이션 / 사건

### 관리자 관리 방식 변경 (v1.3.1)

기존: `admin-config.js`에 UID 배열을 하드코딩하고 Firestore 규칙에서도 같은 목록을 inline 비교. 관리자 변경 시 두 곳 모두 수정 + 확장 재배포 필요.

현재: `/config/admins` 문서의 `uids` 배열이 단일 출처. 클라이언트는 `AdminRepository`로 조회 후 `AdminPolicy.isAdmin()`로 판정. Firestore 규칙은 `get(...config/admins).data.uids`로 같은 문서 참조. **Firebase Console에서 문서만 수정하면 코드 변경/재배포 없이 즉시 반영.**

### 시간표 열기 동작 단일화 (v1.3.1)

이전: popup에서 시간표 클릭 시 popup이 직접 Firestore에 조회수 증가 요청. 인젝션 버튼은 별도 경로.

현재: 두 진입점 모두 `content.js`의 `openTimetable()`로 진입 → background에 `incrementViewCount` 메시지 → background가 throttle 정책 적용 후 Firestore 업데이트. popup은 더 이상 view count를 알지 못한다.

### Firebase API 키 노출 사고 (v1.0.0 직후)

`firebase-config.js`가 일시 커밋되어 API 키가 공개되었음. Git 히스토리 정리 + 강제 푸시로 제거. Firebase Web API 키는 보안 규칙으로 보호되므로 즉각적 위험은 없었으나 이후 `.gitignore` 강화 + `firebase-config.example.js` 템플릿 도입.

### Firestore 스키마 최적화 (초기)

원래 풀네임 필드(`channelId`, `imageUrl`, `weekStartDate` 등)와 별도 `channels` 컬렉션을 두려 했으나, 무료 티어 절약을 위해:
- 필드명 축약 (`ch`, `img`, `ws`, `we`, `l`, `d`, `h`, `r`)
- `channels` 컬렉션 제거 (채널 정보는 Chzzk API로 조회)
- 주차 형식 `2025-01-13` → `20250113` (compact)

문서 크기 약 40% 감소.

### 인증 방식 결정

치지직 OAuth 미제공, 이더리움 지갑은 일반 사용자에게 과도하게 복잡 → Firebase Anonymous Auth로 결정. 디바이스(브라우저 프로필)당 1계정, 동기화 없음.
