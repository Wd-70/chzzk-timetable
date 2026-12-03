# 치지직 시간표 — 모바일 웹앱

<https://chzzk-timetable.pages.dev>

확장 팝업의 화면과 코드를 그대로 웹에서 돌린다. 환경마다 다른 부분만 `src/platform.js`에 있다
(관리자 화면과 함께 쓰는 치지직 API 주소 · 저장소는 `src/platform-core.js`).

| 확장 | 웹앱 |
|---|---|
| 루트 `platform.js` | `src/platform.js` |
| 치지직 API 직접 호출 (host_permissions) | 같은 도메인의 중계 함수 `/api/chzzk/…` |
| `chrome.storage.local` | `localStorage` (`ctt:` 접두어) |
| 팝업을 연 탭 주소로 채널 판별 | 페이지 주소 `/{채널ID}` · `/live/{채널ID}` · `/video/{번호}` |
| 크게 보기 → 지금 탭 위 모달 | 전체화면 뷰어 — 확대 · 이동을 직접 처리 (두 번 탭: 화면을 꽉 채우는 크기, 핀치 확대, 끌어서 이동, 뒤로 가기로 닫힘) |

`popup.html`의 `ext-only` 요소는 웹에서 숨고, `web-only` 요소(`hidden`)는 웹에서만 보인다.

## 앱처럼 쓰기 (PWA)

- `manifest.webmanifest` + `sw.js`: 홈 화면에 추가(설치) · 오프라인 실행. 서비스 워커는 항상 네트워크를 먼저 쓰고
  안 될 때만 캐시를 쓴다. 캐시 이름에 빌드 시각이 들어가 배포할 때마다 예전 캐시를 지운다.
  `/api/`와 다른 도메인(Firestore · 이미지)은 건드리지 않는다.
- 하단 탭: 홈(`/` 검색 · 최근 본 채널) · 그룹(`/groups`) · 더보기(`/more` 내 계정 · 카페 글 바로 등록 · 설치 · 개인정보 · 후원).
  선택 화면 하나를 `body[data-tab]`으로 나눠 보여 준다 (`web.css`). 확장 팝업의 아래쪽 링크 줄은 웹에서 숨기고 더보기로 옮겼다.
- 뒤로 가기 (`history.state = { path, depth, overlay?, scroll?, openGroups? }`)
  - 홈이 맨 아래(depth 0) → 홈에서 뒤로 가기 = 앱 밖. 홈 → 다른 탭은 하나 쌓고 다른 탭끼리는 바꿔 쓴다
  - 목록 → 채널은 쌓고, 채널 → 채널(그룹 멤버)은 바꿔 쓴다. 채널 화면 왼쪽 위 버튼 · 들어온 탭 = 뒤로 가기
  - 시트 · 전체화면 뷰어는 열 때 기록을 하나 쌓아 뒤로 가기로 닫는다 (`Platform.overlayOpened/overlayClosed`)
  - 목록으로 돌아오면 스크롤 · 펼친 그룹을 되살린다 (`history.scrollRestoration = 'manual'`)
- 설치 안내: 선택 화면 아래 카드. 안드로이드 크롬은 설치 창, iOS는 '공유 → 홈 화면에 추가' 안내 시트.
- 공유받기(`share_target`, 설치한 안드로이드만): 카페 · X 앱의 '공유 → 치지직 시간표'가 `/share?title&text&url`로 들어온다.
  - 이미지 주소가 있으면 → 채널을 고르면 그 채널 화면의 등록 칸에 넣어 준다 (`Platform.afterChannelOpen`)
  - 치지직 주소면 → 그 채널을 연다
  - 카페 · X 글 주소면 → `/api/resolve`가 글을 읽어 이미지를 찾는다. 여러 장이면 고르고, 글에 치지직 채널 링크가 있으면 '그 채널에 등록' 버튼
  - 카페 멤버 공개 글처럼 읽을 수 없으면 → '이미지 주소 복사 → 붙여넣기' 안내 + 북마클릿 안내 시트
  - 선택 화면 검색창에 이미지 · 카페 · X 주소를 붙여 넣어도 같은 흐름 (네이버 앱처럼 공유가 안 되는 곳용)
  - 복사해 둔 주소 알아채기: 선택 화면 '📋 복사한 주소로 등록'으로 클립보드 권한을 한 번 받으면, 이후 앱을 열거나 돌아올 때
    복사한 이미지 · 카페 · X 주소를 아래쪽 띠로 제안한다 (같은 주소는 한 번만, '자동 확인 끄기' 가능, 글 주소는 '찾기'를 눌러야 서버로)
  - 공유받은 값은 탭을 닫을 때까지 `sessionStorage`에만 둔다
- 북마클릿 (아래쪽 '카페 글 바로 등록'): 휴대폰 크롬 · 사파리에서 보던 글 위에서 실행돼 본문 이미지 주소 · 제목 · 치지직 링크를 모아
  `/#bm={v,u,t,i,c}`로 넘긴다. 로그인한 화면을 그대로 읽으므로 멤버 공개 카페 글도 된다. # 뒤라 서버로 가지 않는다.
  - 북마크에는 `/bm.js`를 불러오는 짧은 코드만 넣는다 (휴대폰 크롬 북마크 주소는 2048자까지). 본문은 `web/src/bm.js`라
    고치면 다음 실행부터 바로 반영된다. 불러오기에 실패하면 글 주소를 `/share`로 넘겨 서버가 읽게 한다
  - 카페 앱 · 네이버 앱 안에서는 실행되지 않는다 ('다른 브라우저로 열기' 안내)
  - 실기기 확인(안드로이드): 크롬 주소창에 이름을 쳐서 ★ 제안을 누를 때만 실행된다. 북마크 목록에서 누르면 크롬 · 삼성 인터넷 모두 반응 없음,
    삼성 인터넷은 주소창에서도 안 된다 → 삼성 인터넷은 '이미지 주소 복사 → 앱 열기'(클립보드 제안) 안내
  - 코드를 주소창에 바로 붙여 넣으면 크롬이 `javascript:`를 지워 검색어가 된다 → 북마크 URL 칸에 넣도록 안내
- 지난번 채널 기억: 공유 · 북마클릿으로 받은 이미지를 그대로 등록하면 글의 카페(`cafe:{id}`) · X 계정(`x:{id}`)과 채널을
  `sourceChannels`(localStorage)에 짝지어 두고, 다음에 같은 곳의 글이면 '그 채널에 등록'을 제안한다 (`Platform.afterUpload`)
- 공유 · 북마클릿 시작 처리는 `web/src/platform.js` 맨 끝에 둔다. 위쪽 `const`(ClipBar · ShareBanner)가 만들어지기 전에 부르면
  TDZ 오류로 앱 전체가 멈춘다

## 관리자 화면 (`/admin`)

확장의 `admin.html` · `admin.js` · `admin-service.js`를 그대로 쓰고, 웹에서만 `src/admin-web.js` · `admin-web.css`를 더한다.

- 앱: 관리자 권한이 확인되면 하단에 '관리' 탭이 생긴다 (배지 = 검토함에서 기다리는 일 수). 누르면 `/admin`으로 넘어간다
- 관리자 화면: 좁은 화면은 하단 탭 검토함 · 시간표 · 그룹 · ← 앱으로, 넓은 화면은 확장과 같은 위쪽 메뉴 + '앱으로'
- 기록: 관리자 화면 전체가 한 칸. 탭끼리는 바꿔 쓰고 옆 패널 · 크게 보기만 쌓는다 → 뒤로 가기 = 창 닫기 → 앱.
  '앱으로'는 앱의 '관리' 탭으로 들어왔으면(`sessionStorage ctt:adminFromApp`) 뒤로 가기, 아니면 첫 화면을 연다
- 권한은 Firestore 규칙이 지킨다 (`/config/admins`의 `uids`). 웹앱 계정은 확장과 따로라 그 ID를 목록에 넣어야 한다.
  권한 없음 화면에 이 기기 계정 ID와 복사 버튼이 나온다. 브라우저 데이터를 지우거나 다른 주소(preview)로 열면 계정이 다르다
- FlareBridge 키가 없어 시간표를 지워도 올려 둔 이미지 파일은 남는다 (이미지까지 지우려면 PC 확장에서)

## 폴더

```
web/
├─ src/                 웹 전용 파일 (platform-core.js · platform.js · web.css · admin-web.js/.css · sw.js · manifest · icons/ · _headers)
├─ functions/api/chzzk/ 치지직 중계 — 허용한 4개 경로만, 엣지 캐시
├─ src/bm.js                북마클릿 본문 (북마크는 이 파일을 불러오기만 한다)
├─ functions/api/resolve.js 글 주소 → 이미지 (X syndication · 카페 글 API · naver.me만 읽음)
├─ build.mjs            popup.html → index.html, admin.html → admin.html(/admin) + 공용 모듈 복사 → dist/
└─ wrangler.toml
```

## 빌드 · 확인 · 배포

```sh
node web/build.mjs                                   # → web/dist
cd web && npx wrangler pages dev dist --port 8788    # 로컬 (중계 함수 포함)
cd web && npx wrangler pages deploy --branch main    # 배포
```

- `firebase-config.js`는 git에 없는 로컬 파일이라 로컬에서 빌드해 배포한다.
- 직접 업로드(FlareBridge)는 키가 필요해 웹에서는 숨는다 (`image-host-config.example.js`를 넣는다).
