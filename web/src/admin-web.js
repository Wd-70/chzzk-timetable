// 관리자 화면 — 웹앱판 (/admin)
//
// admin.html · admin.js · admin-service.js는 확장과 같은 코드를 그대로 쓰고, 웹에서만 필요한 것을 여기서 더한다.
//   - 하단 탭: 검토함 · 시간표 · 그룹 · ← 앱 (좁은 화면). 넓은 화면은 위쪽 메뉴 그대로 + '앱으로' 버튼
//   - 기록: 관리자 화면 전체가 기록 한 칸 — 탭끼리는 바꿔 쓰고(replace), 옆 패널 · 크게 보기만 한 칸씩 쌓는다
//     → 뒤로 가기: 열린 창 닫기 → 앱으로
//   - 권한 없음 화면: 이 기기 계정 ID 복사 · 앱으로 돌아가기
// 이미지 업로드 키(FlareBridge)는 웹에 없다 → 시간표를 지워도 올려 둔 이미지 파일은 남는다 (image-host.js가 알아서 건너뜀).
//
// admin.js 다음에 불러온다 (Drawer · showView · state를 쓴다).

(() => {
  const ADMIN_FROM_APP_KEY = 'ctt:adminFromApp'; // platform.js와 같은 키 — 앱의 '관리' 탭으로 들어왔다
  const VIEWS = [
    ['inbox', '검토함', 'i-inbox'],
    ['timetables', '시간표', 'i-grid'],
    ['groups', '그룹', 'i-users'],
  ];

  const byId = (id) => document.getElementById(id);

  function useIcon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ic');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#' + name);
    svg.appendChild(use);
    return svg;
  }

  function backIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ic');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M19 12H5M12 19l-7-7 7-7');
    svg.appendChild(path);
    return svg;
  }

  function node(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  // ------------------------------------------------------------
  // 앱으로 — 앱의 '관리' 탭으로 들어왔으면 뒤로 가기 (앱 화면 · 스크롤이 그대로), 아니면 첫 화면을 연다
  // ------------------------------------------------------------
  function cameFromApp() {
    try {
      return sessionStorage.getItem(ADMIN_FROM_APP_KEY) === '1' && document.referrer.startsWith(location.origin + '/');
    } catch {
      return false;
    }
  }

  function goApp() {
    if (cameFromApp() && history.length > 1) {
      try {
        sessionStorage.removeItem(ADMIN_FROM_APP_KEY);
      } catch {
        // 무시
      }
      history.back();
    } else {
      location.href = '/';
    }
  }

  // ------------------------------------------------------------
  // 화면 전환 — 기록을 쌓지 않는다
  // ------------------------------------------------------------
  let pendingView = null; // 옆 패널을 닫은 뒤(뒤로 가기가 끝난 뒤) 갈 화면

  function switchTo(view) {
    history.replaceState(history.state, '', '#' + view);
    showView(view);
    window.scrollTo(0, 0);
  }

  function go(view) {
    if (view === state.view) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (Drawer.isOpen) {
      pendingView = view;
      if (!Drawer.close()) pendingView = null; // 저장 안 한 변경 — 그대로 머문다
      return;
    }
    switchTo(view);
  }

  function afterOverlayGone() {
    if (!pendingView) return;
    const v = pendingView;
    pendingView = null;
    switchTo(v);
  }

  // ------------------------------------------------------------
  // 옆 패널 · 크게 보기: 열리면 기록 한 칸, 뒤로 가기로 닫힌다
  // ------------------------------------------------------------
  function watchOverlay(elementId, kind) {
    const target = byId(elementId);
    new MutationObserver(() => {
      const st = history.state || {};
      if (!target.hidden) {
        if (st.overlay !== kind) history.pushState({ overlay: kind }, '');
      } else if (st.overlay === kind) {
        history.back(); // 버튼 · 바깥 누르기 · Esc로 닫았다 → 쌓아 둔 기록을 되돌린다
      } else {
        afterOverlayGone();
      }
    }).observe(target, { attributes: true, attributeFilter: ['hidden'] });
  }

  window.addEventListener('popstate', () => {
    const ov = history.state?.overlay;
    const lightbox = byId('lightbox');
    if (!lightbox.hidden && ov !== 'lightbox') lightbox.hidden = true;
    if (Drawer.isOpen && ov !== 'drawer' && ov !== 'lightbox') {
      // 저장 안 한 변경이 있어 닫기를 취소했으면 기록을 되살린다
      if (!Drawer.close()) history.pushState({ overlay: 'drawer' }, '');
      return;
    }
    afterOverlayGone();
  });

  // ------------------------------------------------------------
  // 하단 탭 (좁은 화면) · 위쪽 메뉴 (넓은 화면)
  // ------------------------------------------------------------
  function buildTabbar() {
    const bar = node('nav', 'admin-tabbar');
    bar.setAttribute('aria-label', '관리 메뉴');
    for (const [view, label, icon] of VIEWS) {
      const b = node('button', 'admin-tab');
      b.type = 'button';
      b.dataset.view = view;
      const ic = node('span', 'admin-tab-icon');
      ic.append(useIcon(icon));
      if (view === 'inbox') {
        const badge = node('span', 'admin-tab-badge');
        badge.id = 'tabInboxBadge';
        badge.hidden = true;
        ic.append(badge);
      }
      b.append(ic, node('span', '', label));
      b.addEventListener('click', () => go(view));
      bar.appendChild(b);
    }
    const back = node('button', 'admin-tab admin-tab-app');
    back.type = 'button';
    const ic = node('span', 'admin-tab-icon');
    ic.append(backIcon());
    back.append(ic, node('span', '', '앱으로'));
    back.addEventListener('click', goApp);
    bar.appendChild(back);
    document.body.appendChild(bar);

    // 위쪽 메뉴의 선택 · 검토함 배지를 하단 탭에 그대로 옮긴다 (admin.js가 위쪽 메뉴만 고친다)
    const sync = () => {
      for (const b of bar.querySelectorAll('[data-view]')) {
        const active = !!document.querySelector(`.nav-btn.active[data-view="${b.dataset.view}"]`);
        if (active) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      }
      const src = byId('navInboxBadge');
      const dst = byId('tabInboxBadge');
      dst.textContent = src.textContent;
      dst.hidden = src.hidden;
    };
    new MutationObserver(sync).observe(byId('nav'), { attributes: true, childList: true, characterData: true, subtree: true });
    sync();
  }

  function adaptTopbar() {
    // 위쪽 메뉴도 기록을 쌓지 않게 (admin.js는 location.hash로 바꾼다)
    byId('nav').addEventListener(
      'click',
      (e) => {
        const btn = e.target.closest('.nav-btn');
        if (!btn) return;
        e.stopImmediatePropagation();
        go(btn.dataset.view);
      },
      true
    );
    const app = node('button', 'btn btn-ghost btn-sm admin-app-link');
    app.type = 'button';
    app.append(backIcon(), '앱으로');
    app.addEventListener('click', goApp);
    document.querySelector('.topbar-right').prepend(app);
  }

  // ------------------------------------------------------------
  // 권한 없음 화면 — 이 기기 계정 ID 복사 · 앱으로
  // ------------------------------------------------------------
  function adaptGate() {
    const denied = byId('gateDenied');
    const msg = denied.querySelector('.muted');
    if (msg) msg.textContent = '이 페이지는 관리자만 쓸 수 있어요. 관리자로 쓰려면 아래 계정 ID를 관리자 목록(/config/admins)에 추가해 주세요.';
    const row = node('div', 'gate-actions');
    const copy = node('button', 'btn btn-ghost', 'ID 복사');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(byId('gateUid').textContent);
        copy.textContent = '복사했어요';
      } catch {
        copy.textContent = '길게 눌러 복사해 주세요';
      }
    });
    const app = node('button', 'btn btn-accent', '앱으로');
    app.type = 'button';
    app.addEventListener('click', goApp);
    row.append(copy, app);
    denied.append(row);
  }

  document.addEventListener('DOMContentLoaded', () => {
    adaptGate();
    adaptTopbar();
    buildTabbar();
    watchOverlay('drawer', 'drawer');
    watchOverlay('lightbox', 'lightbox');
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }
})();
