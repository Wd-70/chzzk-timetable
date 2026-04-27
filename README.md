# 치지직 시간표

<div align="center">

![Version](https://img.shields.io/badge/version-1.3.1-blue.svg)
![License](https://img.shields.io/badge/license-MIT-green.svg)

치지직 스트리머의 주간 방송 시간표를 커뮤니티와 함께 공유하고 확인하는 Chrome 확장 프로그램

</div>

---

## 소개

치지직(Chzzk) 스트리머의 주간 방송 시간표를 커뮤니티 기반으로 공유하고 확인할 수 있는 확장 프로그램. 누구나 시간표를 등록할 수 있고, 좋아요/싫어요 투표로 정확한 시간표를 검증한다.

## 주요 기능

- **주간 시간표 조회** — 이전/다음 주 탐색, 여러 시간표 썸네일 비교, 전체화면 보기
- **라이브 페이지 인젝션** — 방송 제목 옆에 시간표 보기 버튼 표시 (현재 주 시간표가 있을 때)
- **커뮤니티 투표** — 좋아요/싫어요로 검증, 점수 낮은 시간표 자동 숨김
- **누구나 등록** — 이미지 URL만으로 등록, 익명 인증
- **스트리머 그룹** — 같은 그룹 멤버 간 빠른 전환
- **신고 / 관리** — 잘못된 시간표 신고, 본인 등록 시간표 삭제, 관리자 검토

## 설치

### Chrome 웹스토어 (권장)

곧 출시 예정.

### 개발자 모드

```bash
git clone https://github.com/Wd-70/chzzk-timetable.git
```

`chrome://extensions/` → 개발자 모드 ON → "압축해제된 확장 프로그램 로드" → 폴더 선택.

Firebase 설정은 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) 참고.

## 사용 방법

1. 치지직 스트리머 페이지 진입 (`chzzk.naver.com/{xxx}` 또는 `/live/{xxx}`)
2. 확장 프로그램 아이콘 클릭, 또는 라이브 페이지 제목 옆 인젝션 버튼 클릭
3. 시간표 확인, 투표, 등록, 신고

자세한 안내는 [STORE_DESCRIPTION.txt](STORE_DESCRIPTION.txt).

## 기술 스택

- Chrome Extension Manifest V3 (Vanilla HTML/CSS/JS)
- Firebase: Firestore + Anonymous Auth (compat SDK)
- Chzzk API (채널 정보)

## 문서

| 문서 | 내용 |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 컴포넌트 / 메시지 흐름 / DDD 계층 |
| [docs/FIRESTORE.md](docs/FIRESTORE.md) | 데이터 모델 / 보안 규칙 / 인덱스 |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Firebase 설정 / 로컬 실행 / 웹스토어 배포 |
| [docs/HISTORY.md](docs/HISTORY.md) | 버전별 변경 이력 / 주요 마이그레이션 |
| [docs/ROADMAP.md](docs/ROADMAP.md) | 향후 계획 (P1~P3) |
| [docs/PRIVACY_POLICY.md](docs/PRIVACY_POLICY.md) | 개인정보 처리방침 |

## 개인정보 처리방침

- 익명 인증 사용 (이메일/이름 등 수집 안 함)
- 데이터는 Firebase에 암호화 저장
- 제3자 미공유

상세: [docs/PRIVACY_POLICY.md](docs/PRIVACY_POLICY.md) — 호스팅 URL: <https://wd-70.github.io/chzzk-timetable/privacy.html>

## 기여

- 버그 리포트 / 기능 제안: [Issues](https://github.com/Wd-70/chzzk-timetable/issues)
- PR 환영 — 기여 전 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)와 [docs/ROADMAP.md](docs/ROADMAP.md) 확인 권장

## 문의

- 이메일: kjk7052@gmail.com
- GitHub Issues: <https://github.com/Wd-70/chzzk-timetable/issues>
- 후원: <https://buymeacoffee.com/wd70>

## 라이선스

MIT — [LICENSE](LICENSE) 참조.
