// 웹앱 빌드: 확장의 팝업 화면 · 공용 모듈 + web/src → web/dist
//
//   node web/build.mjs
//
// 확장 파일은 옮기지 않고 복사만 한다 (확장 manifest · HTML 경로를 그대로 두려고).
// - platform.js는 웹판(web/src/platform.js)을 쓴다 — 관리자 화면과 함께 쓰는 부분은 web/src/platform-core.js
// - 관리자 화면(admin.html → /admin): 확장과 같은 코드 + web/src/admin-web.js · admin-web.css (하단 탭 · 뒤로 가기)
//   권한은 Firestore 규칙(/config/admins)이 지키므로 코드가 공개돼도 관리자가 아니면 아무것도 못 한다
// - image-host-config.js는 예제 파일 → 직접 업로드(키 필요) 기능은 웹에서 자동으로 숨는다
// - firebase-config.js는 git에 없는 로컬 파일 (Firebase 웹 설정 — 웹앱에서는 공개되는 값)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(WEB, '..');
const SRC = path.join(WEB, 'src');
const DIST = path.join(WEB, 'dist');

const SHARED = [
  'popup.css', 'channel-search.css', 'image-fallback.css',
  'firebase-config.js', 'utils.js', 'timetable-status.js', 'firebase-service.js',
  'admin-config.js', 'image-host.js',
  'channel-search.js', 'image-fallback.js', 'popup-sheets.js', 'popup.js',
  'privacy.html',
  'admin.css', 'admin-service.js', 'admin.js',
];

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

for (const f of SHARED) {
  const from = path.join(ROOT, f);
  if (!fs.existsSync(from)) throw new Error(`없는 파일: ${f}`);
  copy(from, path.join(DIST, f));
}
copy(path.join(ROOT, 'image-host-config.example.js'), path.join(DIST, 'image-host-config.js'));
for (const f of fs.readdirSync(path.join(ROOT, 'firebase-sdk'))) {
  copy(path.join(ROOT, 'firebase-sdk', f), path.join(DIST, 'firebase-sdk', f));
}
fs.cpSync(SRC, DIST, { recursive: true });

// 서비스 워커 캐시 이름에 빌드 시각을 넣는다 → 배포할 때마다 예전 캐시를 버린다
const BUILD = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const swPath = path.join(DIST, 'sw.js');
fs.writeFileSync(swPath, fs.readFileSync(swPath, 'utf8').replace('__BUILD__', BUILD));

// index.html = popup.html + 웹 설정
// 주소가 /live/… 처럼 깊어도 파일을 찾도록 상대 경로를 절대 경로로 바꾼다.
// (<base href="/">는 SVG 아이콘의 <use href="#…">를 깨뜨려서 쓰지 않는다)
let html = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
const swap = (from, to) => {
  if (!html.includes(from)) throw new Error(`popup.html에서 못 찾음: ${from}`);
  html = html.replace(from, to);
};
html = html.replace(/\b(src|href)="(?!https?:|\/|#|data:|mailto:)([^"]+)"/g, '$1="/$2"');
swap('<meta charset="UTF-8" />', [
  '<meta charset="UTF-8" />',
  '    <meta name="description" content="치지직 스트리머의 주간 방송 시간표를 커뮤니티와 함께 공유하고 확인해요." />',
  '    <meta name="theme-color" content="#0f1012" />',
  '    <meta name="apple-mobile-web-app-capable" content="yes" />',
  '    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
  '    <meta name="apple-mobile-web-app-title" content="치지직 시간표" />',
  '    <link rel="manifest" href="/manifest.webmanifest" />',
  '    <link rel="icon" href="/icons/favicon-48.png" />',
  '    <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />',
].join('\n'));
// 노치 · 홈 표시줄 영역까지 쓰고 safe-area로 비켜 간다 (web.css)
swap('content="width=device-width, initial-scale=1.0"', 'content="width=device-width, initial-scale=1.0, viewport-fit=cover"');
swap('<link rel="stylesheet" href="/image-fallback.css" />', '<link rel="stylesheet" href="/image-fallback.css" />\n    <link rel="stylesheet" href="/web.css" />');
swap('<body>', '<body class="is-web">');
swap('<script src="/platform.js"></script>', '<script src="/platform-core.js"></script>\n    <script src="/platform.js"></script>');
fs.writeFileSync(path.join(DIST, 'index.html'), html);

// admin.html = 확장 관리자 화면 + 웹 연결점 (/admin 으로 열린다)
html = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
html = html.replace(/\b(src|href)="(?!https?:|\/|#|data:|mailto:)([^"]+)"/g, '$1="/$2"');
swap('<meta charset="UTF-8" />', [
  '<meta charset="UTF-8" />',
  '    <meta name="robots" content="noindex" />',
  '    <meta name="theme-color" content="#0f1012" />',
  '    <meta name="apple-mobile-web-app-capable" content="yes" />',
  '    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
  '    <meta name="apple-mobile-web-app-title" content="치지직 시간표" />',
  '    <link rel="manifest" href="/manifest.webmanifest" />',
  '    <link rel="icon" href="/icons/favicon-48.png" />',
  '    <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />',
].join('\n'));
swap('content="width=device-width, initial-scale=1.0"', 'content="width=device-width, initial-scale=1.0, viewport-fit=cover"');
swap('<link rel="stylesheet" href="/image-fallback.css" />', '<link rel="stylesheet" href="/image-fallback.css" />\n    <link rel="stylesheet" href="/admin-web.css" />');
swap('<body>', '<body class="is-web">');
swap('<script src="/platform.js"></script>', '<script src="/platform-core.js"></script>');
swap('<script src="/admin.js"></script>', '<script src="/admin.js"></script>\n    <script src="/admin-web.js"></script>');
fs.writeFileSync(path.join(DIST, 'admin.html'), html);

const count = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(path.join(dir, e.name)) : 1), 0);
console.log(`web/dist 빌드 완료 — 파일 ${count(DIST)}개`);
