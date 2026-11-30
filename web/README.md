# 치지직 시간표 — 모바일 웹앱

<https://chzzk-timetable.pages.dev>

확장 팝업의 화면과 코드를 그대로 웹에서 돌린다. 환경마다 다른 부분만 `src/platform.js`에 있다.

| 확장 | 웹앱 |
|---|---|
| 루트 `platform.js` | `src/platform.js` |
| 치지직 API 직접 호출 (host_permissions) | 같은 도메인의 중계 함수 `/api/chzzk/…` |
| `chrome.storage.local` | `localStorage` (`ctt:` 접두어) |
| 팝업을 연 탭 주소로 채널 판별 | 페이지 주소 `/{채널ID}` · `/live/{채널ID}` · `/video/{번호}` |
| 크게 보기 → 치지직 탭의 모달 | 전체화면 뷰어 (뒤로 가기로 닫힘) |

`popup.html`의 `ext-only` 요소는 웹에서 숨고, `web-only` 요소(`hidden`)는 웹에서만 보인다.

## 폴더

```
web/
├─ src/                 웹 전용 파일 (platform.js · web.css · _headers)
├─ functions/api/chzzk/ 치지직 중계 — 허용한 4개 경로만, 엣지 캐시
├─ build.mjs            popup.html → index.html + 공용 모듈 복사 → dist/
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
