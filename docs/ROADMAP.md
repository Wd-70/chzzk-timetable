# 로드맵

> 향후 진행 예정. 우선순위는 P1 → P2 → P3.

큰 빅뱅 리팩토링은 하지 않는다. 새 기능을 추가할 때 그 기능이 닿는 영역부터 도메인 모델을 도입한다.

---

## P1 — 도메인 모델 추출

### `domain/models/Timetable.js`

지금은 `firebase-service.js`의 트랜잭션 코드 안에 비즈니스 규칙이 섞여 있다. 다음 규칙을 엔티티/값 객체로 추출.

| 규칙 | 현재 위치 | 목표 |
|---|---|---|
| 자동 숨김 (`d > l + 5`) | `firebase-service.js` 트랜잭션 | `Timetable.shouldBeHidden()` |
| 점수 (`l - d`) | popup/admin 곳곳 | `Timetable.getScore()` |
| 가시성 (`!h && !r`) | 여러 곳 | `Timetable.isVisible()` |
| 소유자 판정 | popup 삭제 버튼 | `Timetable.isOwnedBy(uid)` |
| 이미지 URL 유효성 | `popup.js` `isValidImageUrl` | `Timetable.isImageValid()` |
| 주차 범위 (`ws`/`we`) | `utils.js` | `WeekRange` 값 객체 |

### `admin.js` 분할

현재 1800줄 단일 파일. 책임별로 분리.

```
admin-reports.js     — 신고 처리
admin-timetables.js  — 시간표 검토/삭제/복구
admin-groups.js      — 스트리머 그룹 CRUD
admin.js             — 공통 UI/탭 전환만
```

체감 효과 가장 큼. 신규 기능 추가가 더 쉬워진다.

---

## P2 — Repository 분리 + UseCase 도입

### Repository 인터페이스화

현재 `background.js` 안에 `TimetableRepo` 객체로 작은 씨앗만 있다. 정식으로 분리:

```
infrastructure/
  FirestoreTimetableRepository.js
  FirestoreVoteRepository.js
  FirestoreGroupRepository.js
  FirestoreReportRepository.js
domain/repositories/
  ITimetableRepository.js   (인터페이스)
  ...
```

### UseCase 계층

popup/admin의 핸들러를 얇게 만들고, 비즈니스 로직은 UseCase로 이동.

```
application/usecases/
  UploadTimetableUseCase
  VoteOnTimetableUseCase   (자동 숨김 규칙 포함)
  ReportTimetableUseCase
  ManageGroupUseCase
  GetTimetablesForWeekUseCase
```

이미 `background.js`에 두 개가 함수 형태로 존재 (`incrementViewCountUseCase`, `getTopTimetableUseCase`) — 이 패턴을 popup/admin에도 적용.

### 캐시 키 단위 무효화 (이미 부분 적용, 정리 필요)

이전: `chrome.storage.local.clear()` 전체 삭제.
현재: 변경된 키만 삭제하지만 일관성 부족.
목표: `CacheService` 추상화로 통일.

---

## P3 — 정리 작업

### `utils.js` 해체

현재 날짜/검증/캐시/Chzzk API/해시가 한 파일. 도메인/인프라 모듈로 이전:

| 현재 위치 | 이전 대상 |
|---|---|
| 주차 계산 (`getCurrentWeekCompact`, `compactToDate` 등) | `domain/values/WeekRange.js` |
| 이미지 URL 검증 | `Timetable` 엔티티 |
| Chzzk API 호출 | `infrastructure/ChzzkApiService.js` |
| 캐시 헬퍼 | `infrastructure/CacheService.js` |

### `background.js`의 미사용 `syncWithServer()`

미사용 코드. 구체적 용도가 없으면 제거, 필요하면 명세화.

### 기타

- 인젝션 버튼 표시 정책 재검토 (자동 숨김된 시간표만 있을 때 표시 여부)
- 라이브 페이지 외 다른 진입점 (옴니박스, 컨텍스트 메뉴) — Open/Closed 원칙으로 background 핸들러 재사용 가능

---

## 검토 / 미정

- [ ] 인젝션 버튼: 자동 숨김된 시간표만 있을 때 표시 여부 (현재: 표시 안 함)
- [ ] 다음 마일스톤(v1.4.0) 범위 — P1 완료가 적정한지, 일부만 진행할지
- [ ] 그룹 기능 확장: 그룹 내 정렬, 즐겨찾기 등
