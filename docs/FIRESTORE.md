# Firestore 데이터 모델

> 현재 버전: v1.4.0
> 권위 있는 보안 규칙 원본은 저장소 루트의 [`firestore.rules`](../firestore.rules)

---

## 1. 컬렉션 구조

### 1.1 `timetables/{timetableId}`

시간표 본체. 무료 티어 절약을 위해 필드명을 축약했다.

| 필드 | 타입 | 의미 |
|---|---|---|
| `ch` | string | channelId |
| `img` | string | 이미지 URL (HTTPS, query/fragment 제거됨) |
| `ws` | string | 주 시작일 `YYYYMMDD` (월요일) |
| `we` | string | 주 종료일 `YYYYMMDD` (일요일) |
| `uid` | string | 업로더 UID |
| `at` | number | 업로드 timestamp (ms) |
| `l` | number | 좋아요 수 |
| `d` | number | 싫어요 수 |
| `h` | boolean | 자동 숨김 (`d > l + 5`) |
| `r` | boolean | 관리자 삭제 |
| `vc` | number | 조회수 (선택) |

문서 크기 ≈ 240 bytes.

### 1.2 `votes/{userId}_{timetableId}`

복합 Document ID로 중복 투표를 자연스럽게 차단한다.

| 필드 | 타입 | 의미 |
|---|---|---|
| `v` | string | `'l'` or `'d'` |
| `t` | number | 투표 timestamp (ms) |

### 1.3 `reports/{reportId}`

| 필드 | 타입 | 의미 |
|---|---|---|
| `tid` | string | timetableId |
| `uid` | string | 신고자 UID |
| `rsn` | string | 사유 |
| `at` | number | 신고 timestamp |
| `st` | string | `'p'` pending / `'r'` resolved / `'d'` dismissed |

### 1.4 `streamerGroups/{groupId}`

같은 그룹 스트리머 간 빠른 전환에 사용.

| 필드 | 타입 | 의미 |
|---|---|---|
| `name` | string | 그룹 이름 |
| `members` | array<string> | 채널 ID 배열 |
| `createdAt` | number | 생성 timestamp |

### 1.5 `config/admins`

관리자 UID를 서버 단일 출처로 관리.

| 필드 | 타입 | 의미 |
|---|---|---|
| `uids` | array<string> | 관리자 Firebase UID 목록 |

관리자 변경은 Firebase Console에서 이 문서의 `uids`만 수정하면 된다. 클라이언트 코드 재배포 불필요.

---

## 2. 보안 규칙 요약

```javascript
function isAdmin() {
  return request.auth != null &&
         request.auth.uid in get(/databases/$(db)/documents/config/admins).data.uids;
}

match /config/{docId} {
  allow read: if request.auth != null;   // 관리자 목록 조회용
  allow write: if false;                  // Console에서만
}

match /timetables/{tid} {
  allow read: if request.auth != null &&
                 (isAdmin() || (resource.data.h == false && resource.data.r == false));
  allow create: if request.auth != null;
  allow update: if request.auth != null;
  allow delete: if isAdmin();
}

match /votes/{voteId}     { allow read, write: if request.auth != null; }
match /reports/{reportId} {
  allow create: if request.auth != null;
  allow read, update: if isAdmin();
}
match /streamerGroups/{groupId} {
  allow read: if request.auth != null;
  allow create, update, delete: if isAdmin();
}
```

핵심 포인트:
- 일반 사용자는 `h=false && r=false` 시간표만 읽을 수 있다 → background에서 인젝션 평가 시 쿼리에 `where('h','==',false).where('r','==',false)` 필요.
- 관리자는 모든 시간표 읽기/삭제 가능.
- `votes`는 클라이언트가 직접 트랜잭션으로 조작 (인증만 요구).

---

## 3. 인덱스

```
1) 채널 + 주차 + 가시성 (조회용)
   timetables: ch ASC, ws DESC, h ASC, r ASC

2) 채널 + 주차 + 좋아요 정렬 (top 1 인젝션용)
   timetables: ch ASC, ws ASC, h ASC, l DESC
```

신규 인덱스가 필요하면 콘솔에 자동 생성 링크가 표시된다.

---

## 4. 주요 쿼리 패턴

### 4.1 주간 시간표 목록 (popup)

```javascript
db.collection('timetables')
  .where('ch', '==', channelId)
  .where('ws', '==', '20260427')
  .where('h', '==', false)
  .where('r', '==', false)
  .orderBy('l', 'desc')
  .limit(10);
```

### 4.2 인젝션 버튼 평가 (background)

이번 주 top 1 visible 시간표 1건만 가져옴.

```javascript
db.collection('timetables')
  .where('ch', '==', channelId)
  .where('ws', '==', currentWeek)
  .where('h', '==', false)
  .where('r', '==', false)
  .orderBy('l', 'desc')
  .limit(1);
```

### 4.3 투표 (트랜잭션)

```javascript
runTransaction(async tx => {
  const vote = await tx.get(voteRef);
  const tt   = await tx.get(timetableRef);
  // 같은 타입 재투표 → 취소, 다른 타입 → 전환
  // 자동 숨김: d > l + 5 → h=true
  tx.set(voteRef, { v, t });
  tx.update(timetableRef, { l, d, h });
});
```

---

## 5. 사용량 (참고)

무료 티어 한계: 읽기 50K/일, 쓰기 20K/일, 저장소 1GB.

1,000 활성 사용자/일 가정 시 읽기 ~6K, 쓰기 ~250 — 1만 사용자까지는 무료 운영 가능.
