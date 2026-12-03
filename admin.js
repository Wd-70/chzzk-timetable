// 치지직 시간표 관리자
//
// 화면은 세 가지다.
// - 검토함: 시간표 신고 / 그룹 제보 / 자동 숨김 — 관리자가 결정할 일을 한곳에
// - 시간표: 공개·숨김·휴지통, 채널 이름 검색, 주차 필터, 격자 + 옆 패널 상세, 일괄 작업
// - 그룹: 한 줄 요약 목록 + 옆 패널 편집기 (채널 이름 검색으로 멤버 추가)
//
// 데이터는 admin-service.js의 AdminData만 쓴다.
// 사용자 입력(신고 사유, 그룹 이름, 메모, 이미지 URL)은 모두 textContent / 속성으로만 넣는다.

// ============================================================
// DOM 헬퍼
// ============================================================

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  // 카페 등 외부 이미지는 다른 사이트에서 온 요청(Referer)을 막기도 한다 → 웹판(/admin)에서도 보이게 보내지 않는다
  if (tag === 'img') node.referrerPolicy = 'no-referrer';
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

function icon(name, extraClass = '') {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', `ic ${extraClass}`.trim());
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.appendChild(use);
  return svg;
}

function avatarEl(imageUrl, size = '') {
  const img = h('img', { alt: '' });
  if (imageUrl) img.src = imageUrl;
  return h('span', { class: `avatar ${size}`.trim() }, img);
}

const $ = (id) => document.getElementById(id);

function shortId(id, n = 8) {
  return id ? `${id.slice(0, n)}…` : '-';
}

function relTime(t) {
  return t ? getRelativeTime(t) : '-';
}

/** 날짜와 시각 (올해면 연도 생략) — 처리 내역에서 '언제'를 정확히 보여 줄 때 */
function dateTime(t) {
  if (!t) return '-';
  const d = t instanceof Date ? t : new Date(t);
  const pad = (n) => String(n).padStart(2, '0');
  const day = `${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
  const year = d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}.`;
  return `${year}${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function weekLabel(startCompact, endCompact) {
  return formatWeekRange(startCompact, endCompact);
}

// ============================================================
// 토스트 (되돌리기 지원) / 라이트박스
// ============================================================

function toast(message, { error = false, undo = null, duration } = {}) {
  const el = h('div', { class: `toast ${error ? 'error' : ''}`.trim() }, h('span', {}, message));
  if (undo) {
    el.append(
      h(
        'button',
        {
          class: 'btn btn-quiet',
          onclick: async () => {
            el.remove();
            try {
              await undo();
              toast('되돌렸어요.');
            } catch (e) {
              console.error('되돌리기 실패:', e);
              toast('되돌리지 못했어요: ' + e.message, { error: true });
            }
          },
        },
        '되돌리기'
      )
    );
  }
  $('toasts').append(el);
  setTimeout(() => el.remove(), duration ?? (undo ? 6500 : error ? 5000 : 2800));
}

function showError(prefix, error) {
  console.error(prefix, error);
  toast(`${prefix}: ${error.message || error}`, { error: true });
}

function openLightbox(url) {
  $('lightboxImg').src = url;
  $('lightbox').hidden = false;
}

// ============================================================
// 옆 패널
// ============================================================

const Drawer = {
  isDirty: null,
  onClose: null,

  open(title, body, footChildren = [], { isDirty = null, onClose = null } = {}) {
    $('drawerTitle').textContent = title;
    $('drawerBody').replaceChildren(body);
    $('drawerFoot').replaceChildren(...footChildren);
    this.isDirty = isDirty;
    this.onClose = onClose;
    $('drawer').hidden = false;
    $('drawerBody').scrollTop = 0;
  },

  get isOpen() {
    return !$('drawer').hidden;
  },

  /** @returns {boolean} 닫혔는지 */
  close(force = false) {
    if (!this.isOpen) return true;
    if (!force && this.isDirty && this.isDirty() && !confirm('저장하지 않은 변경이 있어요. 닫을까요?')) {
      return false;
    }
    $('drawer').hidden = true;
    $('drawerBody').replaceChildren();
    $('drawerFoot').replaceChildren();
    const cb = this.onClose;
    this.isDirty = null;
    this.onClose = null;
    if (cb) cb();
    return true;
  },
};

// ============================================================
// 상태
// ============================================================

const state = {
  view: null,
  rendered: new Set(), // 한 번이라도 그린 화면
  counts: null,
  week: null, // 이번 주 (getCurrentWeek)

  // 그룹 인덱스 (채널 표시의 소속 그룹 태그에 쓴다)
  groups: [],
  groupById: new Map(),
  groupsByChannel: new Map(),

  inbox: { mode: 'pending', filter: 'all', items: [] },

  tt: {
    state: 'active',
    channel: null, // {id, name, imageUrl}
    week: '',
    sort: 'recent',
    items: [],
    cursor: null,
    hasMore: false,
    selected: new Set(),
    loading: false,
  },

  g: { filter: '', sort: 'name', weekChannels: new Set(), pendingByGroup: new Map(), names: new Map() },
};

// ============================================================
// 채널 표시 (+ 소속 그룹 태그)
// ============================================================

/** 채널이 속한 그룹 태그들. exceptGroupId는 편집 중인 그룹을 뺄 때 */
function groupTags(channelId, { exceptGroupId = null } = {}) {
  const groups = (state.groupsByChannel.get(channelId) || []).filter((g) => g.id !== exceptGroupId);
  if (!groups.length) return null;
  return h(
    'div',
    { class: 'channel-tags' },
    groups.map((g) =>
      h(
        'button',
        {
          class: 'group-tag',
          title: `${g.name} 그룹 편집`,
          onclick: (e) => {
            e.stopPropagation();
            openGroupEditor(g);
          },
        },
        icon('users'),
        g.name || '이름 없는 그룹'
      )
    )
  );
}

/**
 * 채널 한 줄: 아바타 + 이름 + 소속 그룹 태그
 * @param {string} channelId
 * @param {object} opts
 */
function channelEl(channelId, { size = '', tags = true, exceptGroupId = null, sub = null } = {}) {
  const img = h('img', { alt: '' });
  const name = h('span', { class: 'channel-name', title: channelId }, '불러오는 중…');
  getChannelBasicInfo(channelId).then((info) => {
    if (info.imageUrl) img.src = info.imageUrl;
    name.textContent = info.name || channelId;
    name.title = `${info.name} · ${channelId}`;
    state.g.names.set(channelId, info.name || '');
  });
  return h(
    'div',
    { class: 'channel' },
    h('span', { class: `avatar ${size}`.trim() }, img),
    h('div', { class: 'channel-text' }, name, sub, tags ? groupTags(channelId, { exceptGroupId }) : null)
  );
}

/** 검색 결과용: 채널별 소속 그룹 태그 (exceptGroupId 제외) */
async function groupAnnotations(channels, exceptGroupId = null) {
  const map = new Map();
  for (const c of channels) {
    const tags = (state.groupsByChannel.get(c.id) || [])
      .filter((g) => g.id !== exceptGroupId)
      .map((g) => ({ text: g.name || '이름 없는 그룹', kind: 'group', title: '이미 속한 그룹' }));
    if (tags.length) map.set(c.id, tags);
  }
  return map;
}

/** 이번 주에 공개 시간표가 있는 채널 (세션 동안 1회 조회, 그룹 화면과 공유) */
let thisWeekChannelsPromise = null;
function thisWeekChannels() {
  if (!thisWeekChannelsPromise) {
    thisWeekChannelsPromise = AdminData.channelsWithTimetable(state.week.startCompact).catch((error) => {
      thisWeekChannelsPromise = null;
      throw error;
    });
  }
  return thisWeekChannelsPromise;
}

// ============================================================
// 초기화 / 라우팅
// ============================================================

document.addEventListener('DOMContentLoaded', async () => {
  try {
    await ensureAuthenticated();
    const uid = auth.currentUser.uid;

    if (!(await checkIsAdmin(uid, { fresh: true }))) {
      $('gateMessage').textContent = '접근 권한이 없어요';
      $('gateUid').textContent = uid;
      $('gateDenied').hidden = false;
      return;
    }

    $('gate').hidden = true;
    $('app').hidden = false;
    $('adminId').textContent = shortId(uid, 10);
    $('adminId').title = `관리자 ID: ${uid}`;

    state.week = getCurrentWeek();
    bindChrome();
    await loadGroups();
    refreshCounts();
    showView(viewFromHash());
  } catch (error) {
    console.error('관리자 화면 초기화 실패:', error);
    $('gateMessage').textContent = '관리자 화면을 불러오지 못했어요: ' + error.message;
  }
});

function viewFromHash() {
  const v = location.hash.replace('#', '');
  return ['inbox', 'timetables', 'groups'].includes(v) ? v : 'inbox';
}

function bindChrome() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      location.hash = btn.dataset.view;
    });
  });
  window.addEventListener('hashchange', () => showView(viewFromHash()));

  $('refreshBtn').addEventListener('click', async () => {
    const btn = $('refreshBtn');
    btn.classList.add('spinning');
    thisWeekChannelsPromise = null;
    try {
      await loadGroups();
      await Promise.all([refreshCounts(), renderView(state.view)]);
    } finally {
      btn.classList.remove('spinning');
    }
  });

  // 옆 패널 / 라이트박스 닫기
  $('drawer').addEventListener('click', (e) => {
    if (e.target.closest('[data-drawer-close]')) Drawer.close();
  });
  $('lightbox').addEventListener('click', () => ($('lightbox').hidden = true));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('lightbox').hidden) $('lightbox').hidden = true;
    else if (Drawer.isOpen) Drawer.close();
  });

  bindInbox();
  bindTimetables();
  bindGroups();
}

async function showView(view) {
  if (Drawer.isOpen && !Drawer.close()) {
    // 저장 안 한 변경 때문에 닫기를 취소했으면 주소도 되돌린다
    history.replaceState(null, '', `#${state.view}`);
    return;
  }
  state.view = view;
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((s) => (s.hidden = s.id !== `view-${view}`));
  document.body.classList.toggle('has-bulk', view === 'timetables' && state.tt.selected.size > 0);
  if (!state.rendered.has(view)) {
    state.rendered.add(view);
    await renderView(view);
  }
}

function renderView(view) {
  if (view === 'inbox') return renderInbox();
  if (view === 'timetables') return loadTimetables({ reset: true });
  if (view === 'groups') return renderGroups();
}

// ============================================================
// 개수 / 배지
// ============================================================

async function refreshCounts() {
  try {
    state.counts = await AdminData.counts();
  } catch (error) {
    console.warn('개수 조회 실패:', error);
    return;
  }
  const c = state.counts;
  const badge = $('navInboxBadge');
  badge.textContent = String(c.inbox);
  badge.hidden = c.inbox === 0;

  const labels = { active: '공개', hidden: '숨김', removed: '휴지통' };
  // 공개 시간표 전체 수는 세지 않는다 (문서를 모두 읽어야 해서 비용이 크다)
  document.querySelectorAll('#ttState button').forEach((b) => {
    const n = c[b.dataset.state];
    b.replaceChildren(labels[b.dataset.state], n === undefined ? '' : h('span', { class: 'count' }, String(n)));
  });
  $('ttSummary').textContent = `숨김 ${c.hidden}개 · 휴지통 ${c.removed}개`;
  if (state.view === 'inbox' && state.inbox.mode === 'pending') renderInboxFilters();
}

// ============================================================
// 그룹 인덱스
// ============================================================

async function loadGroups() {
  try {
    state.groups = await AdminData.listGroups();
  } catch (error) {
    showError('그룹을 불러오지 못했어요', error);
    state.groups = [];
  }
  state.groupById = new Map(state.groups.map((g) => [g.id, g]));
  state.groupsByChannel = new Map();
  for (const g of state.groups) {
    for (const ch of g.channelIds) {
      if (!state.groupsByChannel.has(ch)) state.groupsByChannel.set(ch, []);
      state.groupsByChannel.get(ch).push(g);
    }
  }
}

// ============================================================
// 검토함
// ============================================================

const INBOX_KINDS = {
  report: '시간표 신고',
  group: '그룹 제보',
  hidden: '자동 숨김',
};

const GROUP_REPORT_TYPES = {
  new: '새 그룹',
  add: '멤버 추가',
  remove: '멤버 제외',
  rename: '이름 수정',
  gone: '사라진 그룹',
  other: '기타',
};

function bindInbox() {
  $('inboxMode').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mode]');
    if (!btn || btn.dataset.mode === state.inbox.mode) return;
    state.inbox.mode = btn.dataset.mode;
    state.inbox.filter = 'all';
    document.querySelectorAll('#inboxMode button').forEach((b) => b.classList.toggle('active', b === btn));
    renderInbox();
  });
}

/** 다른 화면에서 검토함의 특정 종류로 이동 */
function goInbox(filter = 'all') {
  state.inbox.mode = 'pending';
  state.inbox.filter = filter;
  document.querySelectorAll('#inboxMode button').forEach((b) => b.classList.toggle('active', b.dataset.mode === 'pending'));
  state.rendered.delete('inbox');
  location.hash = 'inbox';
}

async function renderInbox() {
  const list = $('inboxList');
  list.replaceChildren(h('div', { class: 'loading-row' }, '불러오는 중…'));
  $('inboxFilters').replaceChildren();

  try {
    state.inbox.items = state.inbox.mode === 'pending' ? await loadPendingInbox() : await loadDoneInbox();
  } catch (error) {
    list.replaceChildren(h('div', { class: 'empty' }, icon('alert'), h('b', {}, '불러오지 못했어요'), error.message));
    console.error('검토함 로드 실패:', error);
    return;
  }
  renderInboxFilters();
  renderInboxList();
}

async function loadPendingInbox() {
  const [reports, groupReports, hidden] = await Promise.all([
    AdminData.listReports('p'),
    AdminData.listGroupReports('p'),
    AdminData.listHiddenForReview(),
  ]);

  // 같은 시간표에 대한 신고는 한 카드로 묶는다
  const byTimetable = new Map();
  for (const r of reports) {
    const key = r.timetableId;
    if (!byTimetable.has(key)) {
      byTimetable.set(key, { kind: 'report', key: `report:${key}`, timetable: r.timetable, timetableId: key, reports: [], at: 0 });
    }
    const item = byTimetable.get(key);
    item.reports.push(r);
    item.at = Math.max(item.at, r.reportedAt.getTime());
  }

  return [
    ...byTimetable.values(),
    ...groupReports.map((g) => ({ kind: 'group', key: `group:${g.id}`, report: g, at: g.at || 0 })),
    ...hidden.map((t) => ({ kind: 'hidden', key: `hidden:${t.id}`, timetable: t, at: t.uploadedAt.getTime() })),
  ].sort((a, b) => b.at - a.at);
}

async function loadDoneInbox() {
  const [ra, rr, ga, gr] = await Promise.all([
    AdminData.listReports('a', 50),
    AdminData.listReports('r', 50),
    AdminData.listGroupReports('a', 50),
    AdminData.listGroupReports('r', 50),
  ]);
  const items = [
    ...[...ra, ...rr].map((r) => ({ kind: 'report', key: `report:${r.id}`, done: r, uid: r.reportedBy, at: (r.handledAt || r.reportedAt).getTime() })),
    ...[...ga, ...gr].map((g) => ({ kind: 'group', key: `group:${g.id}`, done: g, uid: g.uid, at: g.ht || g.at || 0 })),
  ].sort((a, b) => b.at - a.at);
  // 같은 사람이 낸 신고 · 제보 수 (불러온 내역 안에서)
  const perUser = new Map();
  for (const i of items) if (i.uid) perUser.set(i.uid, (perUser.get(i.uid) || 0) + 1);
  for (const i of items) i.sameUser = perUser.get(i.uid) || 0;
  return items;
}

function renderInboxFilters() {
  const items = state.inbox.items;
  const kinds = state.inbox.mode === 'pending' ? ['report', 'group', 'hidden'] : ['report', 'group'];
  const count = (k) => items.filter((i) => i.kind === k).length;
  const chip = (key, label, n) =>
    h(
      'button',
      {
        class: `chip ${state.inbox.filter === key ? 'active' : ''}`.trim(),
        onclick: () => {
          state.inbox.filter = key;
          renderInboxFilters();
          renderInboxList();
        },
      },
      label,
      h('span', { class: 'count' }, String(n))
    );
  $('inboxFilters').replaceChildren(
    chip('all', '전체', items.length),
    ...kinds.map((k) => chip(k, INBOX_KINDS[k], count(k)))
  );
}

function renderInboxList() {
  const { items, filter, mode } = state.inbox;
  const visible = filter === 'all' ? items : items.filter((i) => i.kind === filter);
  const list = $('inboxList');

  if (!visible.length) {
    list.replaceChildren(
      mode === 'pending'
        ? h('div', { class: 'empty' }, icon('check'), h('b', {}, '검토할 일이 없어요'), '새 신고나 제보가 오면 여기에 모여요.')
        : h('div', { class: 'empty' }, icon('inbox'), h('b', {}, '처리 내역이 없어요'))
    );
    return;
  }

  list.replaceChildren(
    ...visible.map((item) => {
      if (mode === 'done') return renderDoneRow(item);
      if (item.kind === 'report') return renderReportCard(item);
      if (item.kind === 'group') return renderGroupReportCard(item);
      return renderHiddenCard(item);
    })
  );
}

/** 처리한 항목을 목록에서 빼고 개수를 갱신 */
function dropInboxItem(item, card) {
  state.inbox.items = state.inbox.items.filter((i) => i !== item);
  card.classList.add('leaving');
  setTimeout(() => {
    card.remove();
    if (!$('inboxList').children.length) renderInboxList();
  }, 200);
  renderInboxFilters();
  refreshCounts();
}

/** 되돌린 뒤에는 검토함을 다시 불러온다 */
function reloadInboxAfterUndo(fn) {
  return async () => {
    await fn();
    if (state.view === 'inbox') await renderInbox();
    else state.rendered.delete('inbox');
    refreshCounts();
  };
}

function thumbButton(timetable) {
  if (!timetable) return h('div', { class: 'thumb-btn' }, h('div', { class: 'thumb-missing' }, '시간표 없음'));
  return h(
    'button',
    { class: 'thumb-btn', title: '상세 보기', onclick: () => openTimetableDetail(timetable) },
    guardTimetableImage(h('img', { src: timetable.imageUrl, alt: '', loading: 'lazy' }))
  );
}

function timetableMeta(t) {
  return h(
    'div',
    { class: 'meta-row' },
    h('span', {}, weekLabel(t.weekStartCompact, t.weekEndCompact)),
    h('span', { class: 'stat' }, icon('like'), t.likes),
    h('span', { class: 'stat' }, icon('dislike'), t.dislikes),
    h('span', { class: 'stat' }, icon('view'), t.viewCount),
    h('span', {}, `등록 ${relTime(t.uploadedAt)}`)
  );
}

function busy(button, task) {
  return async (...args) => {
    const buttons = button.closest('.inbox-actions, .drawer-foot, .bulk-actions')?.querySelectorAll('button') || [button];
    buttons.forEach((b) => (b.disabled = true));
    try {
      await task(...args);
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  };
}

// ---- 시간표 신고 카드 ----
function renderReportCard(item) {
  const t = item.timetable;
  const ids = item.reports.map((r) => r.id);
  const card = h('article', { class: 'card inbox-card' });

  const accept = h('button', { class: 'btn btn-danger btn-sm' }, icon('trash'), t ? '휴지통으로' : '신고 정리');
  const reject = h('button', { class: 'btn btn-ghost btn-sm' }, '기각');

  accept.addEventListener(
    'click',
    busy(accept, async () => {
      try {
        await AdminData.resolveReports(ids, t ? item.timetableId : null, true);
        dropInboxItem(item, card);
        toast(t ? '시간표를 휴지통으로 보냈어요.' : '신고를 정리했어요.', {
          undo: reloadInboxAfterUndo(() => AdminData.reopenReports(ids, t ? item.timetableId : null, true)),
        });
      } catch (error) {
        showError('처리하지 못했어요', error);
      }
    })
  );
  reject.addEventListener(
    'click',
    busy(reject, async () => {
      try {
        await AdminData.resolveReports(ids, item.timetableId, false);
        dropInboxItem(item, card);
        toast('신고를 기각했어요.', {
          undo: reloadInboxAfterUndo(() => AdminData.reopenReports(ids, item.timetableId, false)),
        });
      } catch (error) {
        showError('처리하지 못했어요', error);
      }
    })
  );

  card.append(
    thumbButton(t),
    h(
      'div',
      { class: 'inbox-body' },
      h(
        'div',
        { class: 'inbox-title' },
        h('span', { class: 'pill pill-report' }, item.reports.length > 1 ? `신고 ${item.reports.length}건` : '시간표 신고'),
        t ? channelEl(t.channelId) : h('span', { class: 'muted' }, '시간표가 이미 삭제됐어요')
      ),
      t ? timetableMeta(t) : null,
      t?.isRemoved ? h('div', { class: 'note' }, '이미 휴지통에 있는 시간표예요.') : null,
      h(
        'div',
        { class: 'reasons' },
        item.reports.map((r) =>
          h(
            'div',
            { class: 'reason' },
            h('span', { class: 'reason-text' }, r.reason || '사유 없음'),
            h('span', { class: 'reason-meta', title: r.reportedBy }, `${shortId(r.reportedBy)} · ${relTime(r.reportedAt)}`)
          )
        )
      )
    ),
    h('div', { class: 'inbox-actions' }, accept, reject)
  );
  return card;
}

// ---- 자동 숨김 카드 ----
function renderHiddenCard(item) {
  const t = item.timetable;
  const card = h('article', { class: 'card inbox-card' });
  const diff = t.dislikes - t.likes;

  const act = (label, cls, run, undo, message) => {
    const btn = h('button', { class: `btn ${cls} btn-sm` }, label);
    btn.addEventListener(
      'click',
      busy(btn, async () => {
        try {
          await run(t.id);
          dropInboxItem(item, card);
          toast(message, { undo: reloadInboxAfterUndo(() => undo(t.id)) });
        } catch (error) {
          showError('처리하지 못했어요', error);
        }
      })
    );
    return btn;
  };

  card.append(
    thumbButton(t),
    h(
      'div',
      { class: 'inbox-body' },
      h('div', { class: 'inbox-title' }, h('span', { class: 'pill pill-hidden' }, '자동 숨김'), channelEl(t.channelId)),
      timetableMeta(t),
      h(
        'div',
        { class: 'note' },
        diff > 5
          ? `싫어요가 좋아요보다 ${diff}개 많아 자동으로 숨겨졌어요. 숨김을 풀어도 다음 투표 때 같은 조건이면 다시 숨겨져요.`
          : '숨김 상태예요. 확인 후 정리해 주세요.'
      )
    ),
    h(
      'div',
      { class: 'inbox-actions' },
      act('숨김 해제', 'btn-ghost', AdminData.unhide, (id) => AdminData.setFields(id, { h: true, hr: false }), '숨김을 해제했어요.'),
      act('숨김 유지', 'btn-ghost', AdminData.keepHidden, (id) => AdminData.setFields(id, { hr: false }), '숨긴 채로 두었어요.'),
      act('휴지통으로', 'btn-danger', AdminData.softDelete, (id) => AdminData.setFields(id, { r: false }), '휴지통으로 보냈어요.')
    )
  );
  return card;
}

// ---- 그룹 제보 카드 ----
function memberChip(channelId, variant = '') {
  const img = h('img', { alt: '' });
  const name = h('span', { class: 'mc-name' }, '…');
  getChannelBasicInfo(channelId).then((info) => {
    if (info.imageUrl) img.src = info.imageUrl;
    name.textContent = info.name || channelId;
  });
  return h(
    'a',
    { class: `member-chip ${variant}`.trim(), href: `https://chzzk.naver.com/${channelId}`, target: '_blank', rel: 'noopener', title: channelId },
    h('span', { class: 'avatar' }, img),
    name
  );
}

function diffRow(label, ...content) {
  return h('div', { class: 'diff-row' }, h('span', { class: 'diff-label' }, label), h('div', {}, content));
}

function renderGroupReportCard(item) {
  const r = item.report;
  const group = r.gid ? state.groupById.get(r.gid) : null;
  const members = group?.channelIds || [];
  const warnings = [];
  let nameInput = null;
  const card = h('article', { class: 'card inbox-card no-thumb' });
  const diff = h('div', { class: 'diff' });

  if (r.t !== 'new' && !group) warnings.push('대상 그룹이 이미 없어요. 거절로 정리해 주세요.');

  if (r.t === 'new') {
    diff.append(diffRow('멤버', h('div', { class: 'member-chips' }, (r.ch || []).map((id) => memberChip(id, 'is-new')))));
    nameInput = h('input', { class: 'input', type: 'text', maxlength: '40', placeholder: '그룹 이름 (필수)', value: r.nm || '' });
    diff.append(diffRow('그룹 이름', nameInput));
  } else if (r.t === 'add') {
    const already = (r.ch || []).filter((id) => members.includes(id));
    diff.append(
      diffRow('추가', h('div', { class: 'member-chips' }, (r.ch || []).map((id) => memberChip(id, already.includes(id) ? 'is-dim' : 'is-new')))),
      diffRow('현재 멤버', h('div', { class: 'member-chips' }, members.map((id) => memberChip(id))))
    );
    if (group && already.length) warnings.push(`이미 멤버인 채널 ${already.length}개는 무시돼요.`);
  } else if (r.t === 'remove') {
    const drop = new Set(r.ch || []);
    const missing = (r.ch || []).filter((id) => !members.includes(id));
    diff.append(diffRow('현재 멤버', h('div', { class: 'member-chips' }, members.map((id) => memberChip(id, drop.has(id) ? 'is-removed' : '')))));
    if (group && missing.length) {
      diff.append(diffRow('이미 없음', h('div', { class: 'member-chips' }, missing.map((id) => memberChip(id, 'is-dim')))));
    }
    const left = members.filter((id) => !drop.has(id)).length;
    if (group && left === 0) warnings.push('모든 멤버가 빠지므로 그룹이 삭제돼요.');
    else if (group && left === 1) warnings.push('반영하면 멤버가 1명만 남아요.');
  } else if (r.t === 'rename') {
    diff.append(diffRow('지금 이름', h('span', {}, group?.name || r.gnm || '-')));
    nameInput = h('input', { class: 'input', type: 'text', maxlength: '40', value: r.nm || '' });
    diff.append(diffRow('새 이름', nameInput));
  } else if (r.t === 'gone') {
    diff.append(diffRow('처리', h('span', { class: 'muted' }, '그룹을 삭제해요. 각 채널의 시간표는 그대로 남아요.')));
    if (group) diff.append(diffRow('현재 멤버', h('div', { class: 'member-chips' }, members.map((id) => memberChip(id)))));
  } else if (r.t === 'other') {
    // 자동 반영할 수 없는 상황: 설명과 관련 채널의 현재 소속을 보여 주고 관리자가 직접 정리한다
    diff.append(diffRow('상황', h('div', { class: 'other-desc' }, r.note || '(설명 없음)')));
    if (group) diff.append(diffRow('현재 멤버', h('div', { class: 'member-chips' }, members.map((id) => memberChip(id)))));
    if ((r.ch || []).length) {
      diff.append(
        diffRow(
          '관련 채널',
          h(
            'div',
            { class: 'other-channels' },
            r.ch.map((id) =>
              h('div', { class: 'other-channel' }, memberChip(id), groupTags(id) || h('span', { class: 'muted small' }, '그룹 없음'))
            )
          )
        )
      );
    }
  }

  // 새 그룹/추가 멤버가 다른 그룹에 속해 있으면 알린다 (팝업은 먼저 찾은 그룹 하나만 보여준다)
  if (r.t === 'new' || r.t === 'add') {
    const names = [
      ...new Set(
        (r.ch || [])
          .flatMap((id) => state.groupsByChannel.get(id) || [])
          .filter((g) => g.id !== r.gid)
          .map((g) => g.name || '이름 없는 그룹')
      ),
    ];
    if (names.length) warnings.push(`다른 그룹(${names.join(', ')})에도 속한 채널이 있어요. 팝업에는 먼저 찾은 그룹 하나만 보여요.`);
  }

  const isOther = r.t === 'other';
  const approve = h(
    'button',
    {
      class: 'btn btn-accent btn-sm',
      disabled: !isOther && r.t !== 'new' && !group,
      title: isOther ? '그룹 편집기에서 직접 정리한 뒤 눌러 주세요' : null,
    },
    icon('check'),
    isOther ? '처리 완료' : '반영'
  );
  const reject = h('button', { class: 'btn btn-ghost btn-sm' }, '거절');
  // 기타: 바로 정리할 수 있게 그룹 편집기 / 관련 채널로 새 그룹 만들기
  const extra = isOther
    ? group
      ? h('button', { class: 'btn btn-quiet btn-sm', onclick: () => openGroupEditor(group) }, icon('users'), '그룹 편집')
      : (r.ch || []).length
        ? h('button', { class: 'btn btn-quiet btn-sm', onclick: () => openGroupEditor(null, { presetIds: r.ch }) }, icon('plus'), '새 그룹으로')
        : null
    : null;

  approve.addEventListener(
    'click',
    busy(approve, async () => {
      const name = nameInput ? nameInput.value.trim() : undefined;
      if (nameInput && !name) {
        toast('그룹 이름을 입력해 주세요.', { error: true });
        nameInput.focus();
        return;
      }
      if (r.t === 'gone' && !confirm(`'${group?.name}' 그룹을 삭제할까요?`)) return;
      if (isOther) {
        try {
          await AdminData.resolveGroupReport(r.id);
          dropInboxItem(item, card);
          toast('처리 완료로 표시했어요.', { undo: reloadInboxAfterUndo(() => AdminData.reopenGroupReport(r.id)) });
        } catch (error) {
          showError('처리하지 못했어요', error);
        }
        return;
      }
      try {
        const result = await AdminData.applyGroupReport(r.id, { name });
        dropInboxItem(item, card);
        await loadGroups();
        state.rendered.delete('groups');
        const msg = { created: '새 그룹을 만들었어요.', deleted: '그룹을 삭제했어요.', renamed: '그룹 이름을 바꿨어요.', updated: '그룹 멤버를 바꿨어요.' };
        toast(msg[result.action] || '반영했어요.');
      } catch (error) {
        showError('반영하지 못했어요', error);
      }
    })
  );
  reject.addEventListener(
    'click',
    busy(reject, async () => {
      try {
        await AdminData.rejectGroupReport(r.id);
        dropInboxItem(item, card);
        toast('제보를 거절했어요.', { undo: reloadInboxAfterUndo(() => AdminData.reopenGroupReport(r.id)) });
      } catch (error) {
        showError('처리하지 못했어요', error);
      }
    })
  );

  const title =
    r.t === 'new'
      ? r.nm || '새 그룹 (이름 없음)'
      : group?.name || r.gnm || (isOther ? '그룹 지정 없음' : '(알 수 없는 그룹)');
  card.append(
    h(
      'div',
      { class: 'inbox-body' },
      h(
        'div',
        { class: 'inbox-title' },
        h('span', { class: `pill pill-${r.t}` }, GROUP_REPORT_TYPES[r.t] || r.t),
        group
          ? h('button', { class: 'group-tag', onclick: () => openGroupEditor(group) }, icon('users'), title)
          : h('b', {}, title),
        h('span', { class: 'meta-row' }, h('span', { title: r.uid }, `${shortId(r.uid)} · ${relTime(r.at)}`))
      ),
      diff,
      r.note && !isOther ? h('div', { class: 'note' }, h('b', {}, '메모'), r.note) : null,
      warnings.length ? h('ul', { class: 'warnings' }, warnings.map((w) => h('li', {}, icon('alert'), w))) : null
    ),
    h('div', { class: 'inbox-actions' }, approve, reject, extra)
  );
  return card;
}

// ---- 처리 내역 ----
/** 처리 내역 오른쪽: 누가 · 언제 제보했고 언제 처리했는지 */
function doneWhoWhen(item, reportedAt, handledAt) {
  const line = (label, ...content) => h('span', { class: 'done-when-line' }, h('span', { class: 'done-when-label' }, label), ...content);
  return h(
    'div',
    { class: 'done-when' },
    line(
      '제보',
      h('span', { class: 'done-uid', title: item.uid || '' }, shortId(item.uid)),
      item.sameUser > 1 ? h('span', { class: 'done-same', title: '불러온 처리 내역 안에서 같은 사람이 낸 신고 · 제보 수' }, `${item.sameUser}건`) : null,
      h('span', { title: relTime(reportedAt) }, dateTime(reportedAt))
    ),
    line('처리', h('span', { title: handledAt ? relTime(handledAt) : '처리 시각을 기록하기 전에 처리한 항목이에요' }, handledAt ? dateTime(handledAt) : '기록 없음'))
  );
}

/** 처리 내역 한 줄 — 누르면 자세히 (채널 정보는 펼칠 때 불러온다) */
function renderDoneRow(item) {
  const d = item.done;
  const isReport = item.kind === 'report';
  const reportedAt = isReport ? d.reportedAt : d.at;
  const handledAt = isReport ? d.handledAt : d.ht;
  let head;
  let detail;

  if (isReport) {
    const t = d.timetable;
    head = [
      h('span', { class: 'done-thumb' }, t ? guardTimetableImage(h('img', { src: t.imageUrl, alt: '', loading: 'lazy' }), { mode: 'icon' }) : null),
      h('span', { class: `pill ${d.status === 'a' ? 'pill-done-a' : 'pill-done-r'}` }, d.status === 'a' ? '신고 수락' : '신고 기각'),
      h('div', { class: 'inbox-body' }, t ? channelEl(t.channelId, { size: 'sm' }) : h('span', { class: 'muted' }, '삭제된 시간표'), h('span', { class: 'meta-row done-reason' }, d.reason || '사유 없음')),
    ];
    detail = () => [
      t ? h('div', { class: 'done-detail-tt' }, thumbButton(t), timetableMeta(t)) : null,
      diffRow('신고 사유', h('div', { class: 'other-desc' }, d.reason || '사유 없음')),
      diffRow('제보한 사람', h('code', { class: 'done-uid-full' }, d.reportedBy || '-')),
      diffRow('제보 · 처리', `${reportedAt.toLocaleString('ko-KR')} → ${handledAt ? handledAt.toLocaleString('ko-KR') : '처리 시각 기록 없음'}`),
    ];
  } else {
    const group = d.gid ? state.groupById.get(d.gid) : null;
    head = [
      h('span', { class: `pill pill-${d.t}` }, GROUP_REPORT_TYPES[d.t] || d.t),
      h('span', { class: `pill ${d.st === 'a' ? 'pill-done-a' : 'pill-done-r'}` }, d.st === 'a' ? (d.t === 'other' ? '처리 완료' : '반영') : '거절'),
      h('div', { class: 'inbox-body' }, h('b', {}, d.t === 'new' ? d.nm || '새 그룹' : group?.name || d.gnm || (d.t === 'other' ? '그룹 지정 없음' : '-')), d.note ? h('span', { class: 'meta-row done-reason' }, d.note) : null),
    ];
    const chips = (ids) => h('div', { class: 'member-chips' }, (ids || []).map((id) => memberChip(id)));
    detail = () => [
      d.t === 'new' ? diffRow('멤버', chips(d.ch)) : null,
      d.t === 'add' ? diffRow('추가 요청', chips(d.ch)) : null,
      d.t === 'remove' ? diffRow('제외 요청', chips(d.ch)) : null,
      d.t === 'rename' ? diffRow('이름', `${d.gnm || '-'} → ${d.nm || '-'}`) : null,
      d.t === 'gone' ? diffRow('대상 그룹', d.gnm || '-') : null,
      d.t === 'other' && (d.ch || []).length ? diffRow('관련 채널', chips(d.ch)) : null,
      d.note ? diffRow(d.t === 'other' ? '상황' : '메모', h('div', { class: 'other-desc' }, d.note)) : null,
      diffRow('제보한 사람', h('code', { class: 'done-uid-full' }, d.uid || '-')),
      diffRow('제보 · 처리', `${new Date(d.at).toLocaleString('ko-KR')} → ${d.ht ? new Date(d.ht).toLocaleString('ko-KR') : '처리 시각 기록 없음'}`),
    ];
  }

  const body = h('div', { class: 'done-detail diff' });
  const row = h(
    'details',
    { class: 'card done-item' },
    h('summary', { class: `done-row ${isReport ? '' : 'no-thumb'}`.trim() }, ...head, doneWhoWhen(item, reportedAt, handledAt)),
    body
  );
  row.addEventListener('toggle', () => {
    if (row.open && !body.childElementCount) body.append(...detail().filter(Boolean));
  });
  return row;
}

// ============================================================
// 시간표
// ============================================================

let ttChannelSearch = null;

function bindTimetables() {
  // 상태 탭
  $('ttState').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-state]');
    if (!btn || btn.dataset.state === state.tt.state) return;
    state.tt.state = btn.dataset.state;
    document.querySelectorAll('#ttState button').forEach((b) => b.classList.toggle('active', b === btn));
    loadTimetables({ reset: true });
  });

  // 주차 필터
  const weekSel = $('ttWeek');
  const opts = [['', '전체 기간']];
  for (const offset of [1, 0, -1, -2, -3, -4]) {
    const w = getOffsetWeek(state.week?.startCompact || getCurrentWeek().startCompact, offset);
    const name = offset === 0 ? '이번 주' : offset === 1 ? '다음 주' : offset === -1 ? '지난 주' : `${-offset}주 전`;
    opts.push([w.startCompact, `${name} · ${weekLabel(w.startCompact, w.endCompact)}`]);
  }
  weekSel.replaceChildren(...opts.map(([v, label]) => h('option', { value: v }, label)));
  weekSel.addEventListener('change', () => {
    state.tt.week = weekSel.value;
    loadTimetables({ reset: true });
  });

  $('ttSort').addEventListener('change', () => {
    state.tt.sort = $('ttSort').value;
    renderTtGrid();
  });

  // 채널 이름 검색 → 채널 필터
  const input = $('ttChannelInput');
  ttChannelSearch = attachChannelSearch(input, {
    anchor: $('ttChannelSearchSlot'),
    size: 8,
    // 시간표를 찾는 검색이라 이번 주 등록 여부와 소속 그룹을 함께 표시한다
    annotate: async (channels) => {
      const [week, groups] = await Promise.all([thisWeekChannels(), groupAnnotations(channels)]);
      const map = new Map();
      for (const c of channels) {
        const tags = [
          ...(week.has(c.id) ? [{ text: '이번 주 시간표 있음', kind: 'week' }] : []),
          ...(groups.get(c.id) || []),
        ];
        if (tags.length) map.set(c.id, tags);
      }
      return map;
    },
    onPick: (c) => setTtChannel({ id: c.id, name: c.name, imageUrl: c.imageUrl }),
  });
  input.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return; // 검색어 Enter는 검색 쪽이 먼저 처리
    e.preventDefault();
    const id = parseChannelInput(input.value);
    if (!id) return;
    const channel = await resolveChannel(id);
    if (!channel) {
      toast('채널을 찾을 수 없어요.', { error: true });
      return;
    }
    input.value = '';
    setTtChannel(channel);
  });

  $('ttMore').addEventListener('click', () => loadTimetables({ reset: false }));

  // 일괄 작업
  $('bulkSelectAll').addEventListener('click', () => {
    state.tt.items.forEach((t) => state.tt.selected.add(t.id));
    syncSelection();
  });
  $('bulkClear').addEventListener('click', () => {
    state.tt.selected.clear();
    syncSelection();
  });
}

function setTtChannel(channel) {
  state.tt.channel = channel;
  const chip = $('ttChannelChip');
  if (channel) {
    chip.replaceChildren(
      avatarEl(channel.imageUrl),
      h('span', {}, channel.name),
      h('button', { class: 'icon-btn', title: '채널 필터 해제', onclick: () => setTtChannel(null) }, icon('x'))
    );
  }
  chip.hidden = !channel;
  $('ttChannelField').hidden = !!channel;
  loadTimetables({ reset: true });
}

async function loadTimetables({ reset }) {
  const tt = state.tt;
  if (tt.loading) return;
  tt.loading = true;
  if (reset) {
    tt.items = [];
    tt.cursor = null;
    tt.selected.clear();
    syncSelection();
    $('ttGrid').replaceChildren(h('div', { class: 'loading-row' }, '불러오는 중…'));
  }
  $('ttMore').disabled = true;

  try {
    const page = await AdminData.listTimetables({
      state: tt.state,
      channelId: tt.channel?.id || null,
      weekStart: tt.week || null,
      cursor: reset ? null : tt.cursor,
    });
    tt.items = reset ? page.items : [...tt.items, ...page.items];
    tt.cursor = page.cursor;
    tt.hasMore = page.hasMore;
  } catch (error) {
    $('ttGrid').replaceChildren(h('div', { class: 'empty' }, icon('alert'), h('b', {}, '불러오지 못했어요'), error.message));
    console.error('시간표 로드 실패:', error);
    tt.loading = false;
    return;
  }
  tt.loading = false;
  $('ttMore').disabled = false;
  renderTtGrid();
}

function sortedTtItems() {
  const items = [...state.tt.items];
  const by = {
    recent: (a, b) => b.uploadedAt - a.uploadedAt,
    score: (a, b) => b.score - a.score || b.uploadedAt - a.uploadedAt,
    likes: (a, b) => b.likes - a.likes || b.uploadedAt - a.uploadedAt,
    views: (a, b) => b.viewCount - a.viewCount || b.uploadedAt - a.uploadedAt,
    week: (a, b) => (b.weekStartCompact || '').localeCompare(a.weekStartCompact || '') || b.uploadedAt - a.uploadedAt,
  };
  return items.sort(by[state.tt.sort] || by.recent);
}

function renderTtGrid() {
  const tt = state.tt;
  const grid = $('ttGrid');
  $('ttMoreWrap').hidden = !tt.hasMore;

  if (!tt.items.length) {
    const msg = { active: '공개된 시간표가 없어요', hidden: '숨긴 시간표가 없어요', removed: '휴지통이 비어 있어요' }[tt.state];
    grid.replaceChildren(h('div', { class: 'empty' }, icon('grid'), h('b', {}, msg), tt.channel || tt.week ? '필터를 바꿔 보세요.' : ''));
    return;
  }
  grid.replaceChildren(...sortedTtItems().map(ttCard));
  syncSelection();
}

function ttCard(t) {
  const isCurrent = t.weekStartCompact === state.week?.startCompact;
  const check = h('button', { class: 'tt-check', title: '선택' }, icon('check'));
  const card = h(
    'article',
    { class: 'card tt-card', dataset: { id: t.id } },
    h(
      'div',
      { class: 'tt-thumb' },
      guardTimetableImage(h('img', { src: t.imageUrl, alt: '', loading: 'lazy' })),
      h('span', { class: `tt-week ${isCurrent ? 'current' : ''}`.trim() }, isCurrent ? `이번 주 · ${weekLabel(t.weekStartCompact, t.weekEndCompact)}` : weekLabel(t.weekStartCompact, t.weekEndCompact)),
      check
    ),
    h(
      'div',
      { class: 'tt-info' },
      channelEl(t.channelId, { size: 'sm' }),
      h(
        'div',
        { class: 'meta-row' },
        h('span', { class: 'stat' }, icon('like'), t.likes),
        h('span', { class: 'stat' }, icon('dislike'), t.dislikes),
        h('span', { class: 'stat' }, icon('view'), t.viewCount),
        h('span', {}, relTime(t.uploadedAt))
      )
    )
  );
  check.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSelected(t.id);
  });
  card.addEventListener('click', () => {
    if (state.tt.selected.size) toggleSelected(t.id);
    else openTimetableDetail(t);
  });
  return card;
}

function toggleSelected(id) {
  const sel = state.tt.selected;
  if (sel.has(id)) sel.delete(id);
  else sel.add(id);
  syncSelection();
}

/** 선택 표시 / 일괄 작업 바 */
function syncSelection() {
  const sel = state.tt.selected;
  document.querySelectorAll('.tt-card').forEach((c) => c.classList.toggle('selected', sel.has(c.dataset.id)));
  $('ttGrid').classList.toggle('selecting', sel.size > 0);
  $('bulkBar').hidden = sel.size === 0;
  document.body.classList.toggle('has-bulk', sel.size > 0 && state.view === 'timetables');
  if (!sel.size) return;
  $('bulkCount').textContent = `${sel.size}개 선택`;

  const actions = {
    active: [
      ['숨기기', 'btn-ghost', 'hide'],
      ['휴지통으로', 'btn-danger', 'softDelete'],
    ],
    hidden: [
      ['숨김 해제', 'btn-ghost', 'unhide'],
      ['휴지통으로', 'btn-danger', 'softDelete'],
    ],
    removed: [
      ['복구', 'btn-ghost', 'restore'],
      ['영구 삭제', 'btn-danger', 'permanentlyDelete'],
    ],
  }[state.tt.state];
  $('bulkActions').replaceChildren(
    ...actions.map(([label, cls, op]) => {
      const btn = h('button', { class: `btn ${cls} btn-sm` }, label);
      btn.addEventListener('click', busy(btn, () => runBulk(op)));
      return btn;
    })
  );
}

/** 시간표 상태 변경 동작과 되돌리기 */
const TT_OPS = {
  hide: { run: (t) => AdminData.hide(t.id), undo: (t) => AdminData.setFields(t.id, { h: false, hr: false }), done: '숨겼어요' },
  unhide: { run: (t) => AdminData.unhide(t.id), undo: (t) => AdminData.setFields(t.id, { h: true, hr: true }), done: '숨김을 해제했어요' },
  softDelete: { run: (t) => AdminData.softDelete(t.id), undo: (t) => AdminData.setFields(t.id, { r: false }), done: '휴지통으로 보냈어요' },
  restore: {
    run: (t) => AdminData.restore(t.id),
    done: '복구했어요',
    confirm: (n) => `${n}개를 복구할까요?\n복구하면 업로더가 관리자 계정으로 바뀌어요.`,
  },
  permanentlyDelete: {
    run: (t) => AdminData.permanentlyDelete(t),
    done: '영구 삭제했어요',
    confirm: (n) => `${n}개를 영구 삭제할까요?\n되돌릴 수 없고, 직접 업로드한 이미지도 함께 지워져요.`,
  },
};

async function runBulk(opName) {
  const op = TT_OPS[opName];
  const targets = state.tt.items.filter((t) => state.tt.selected.has(t.id));
  if (!targets.length) return;
  if (op.confirm && !confirm(op.confirm(targets.length))) return;

  const ok = [];
  const imageErrors = [];
  for (const t of targets) {
    try {
      const result = await op.run(t);
      if (opName === 'permanentlyDelete' && result) imageErrors.push(result);
      ok.push(t);
    } catch (error) {
      console.error('일괄 작업 실패:', t.id, error);
    }
  }
  removeTtItems(ok.map((t) => t.id));
  refreshCounts();
  state.rendered.delete('inbox');

  const failed = targets.length - ok.length;
  let msg = `${ok.length}개를 ${op.done}.`;
  if (failed) msg += ` ${failed}개는 실패했어요.`;
  if (imageErrors.length) msg += ` 업로드 이미지 ${imageErrors.length}개는 지우지 못했어요.`;
  toast(msg, {
    error: failed > 0,
    undo: op.undo && ok.length
      ? async () => {
          for (const t of ok) await op.undo(t);
          await loadTimetables({ reset: true });
          refreshCounts();
        }
      : null,
  });
}

function removeTtItems(ids) {
  const drop = new Set(ids);
  state.tt.items = state.tt.items.filter((t) => !drop.has(t.id));
  ids.forEach((id) => state.tt.selected.delete(id));
  renderTtGrid();
}

/** 단건 상태 변경 (옆 패널에서) */
async function runSingle(opName, t) {
  const op = TT_OPS[opName];
  if (op.confirm && !confirm(op.confirm(1).replace('1개를', '이 시간표를'))) return;
  try {
    const result = await op.run(t);
    Drawer.close(true);
    removeTtItems([t.id]);
    refreshCounts();
    // 검토함 카드에서 연 상세였다면 검토함을 다시 불러온다
    if (state.view === 'inbox') renderInbox();
    else state.rendered.delete('inbox');
    let msg = `${op.done}.`;
    if (opName === 'permanentlyDelete' && result) msg += ` 업로드 이미지는 지우지 못했어요: ${result}`;
    toast(msg, {
      undo: op.undo
        ? async () => {
            await op.undo(t);
            await loadTimetables({ reset: true });
            refreshCounts();
          }
        : null,
    });
  } catch (error) {
    showError('처리하지 못했어요', error);
  }
}

// ---- 시간표 상세 (옆 패널) ----
function openTimetableDetail(t) {
  const st = t.isRemoved ? 'removed' : t.isHidden ? 'hidden' : 'active';
  const stateLabel = { active: '공개', hidden: t.reviewedHidden ? '숨김' : '숨김 (검토 대기)', removed: '휴지통' }[st];

  const urlInput = h('input', { class: 'input', type: 'text', value: t.imageUrl });
  const saveUrl = h('button', { class: 'btn btn-ghost btn-sm', disabled: true }, '저장');
  urlInput.addEventListener('input', () => (saveUrl.disabled = urlInput.value.trim() === t.imageUrl));
  saveUrl.addEventListener('click', async () => {
    const url = urlInput.value.trim();
    try {
      await AdminData.updateImageUrl(t.id, url);
      const prev = t.imageUrl;
      t.imageUrl = url;
      img.src = url;
      saveUrl.disabled = true;
      renderTtGrid();
      toast('이미지 URL을 바꿨어요.', {
        undo: async () => {
          await AdminData.updateImageUrl(t.id, prev);
          t.imageUrl = prev;
          renderTtGrid();
        },
      });
    } catch (error) {
      showError('저장하지 못했어요', error);
    }
  });

  const img = guardTimetableImage(
    h('img', { class: 'detail-image', src: t.imageUrl, alt: '시간표', onclick: () => openLightbox(t.imageUrl) }),
    { mode: 'block', detail: (url) => `${imageHostOf(url) || '잘못된 주소'} · 아래에서 이미지 주소를 고칠 수 있어요` }
  );
  const copyUid = h('button', { class: 'btn btn-quiet btn-sm', onclick: async () => {
    await navigator.clipboard.writeText(t.uploadedBy || '');
    toast('업로더 ID를 복사했어요.');
  } }, '복사');

  const body = h(
    'div',
    { style: 'display: contents' },
    h('div', { class: 'detail-image-wrap' }, img),
    h(
      'div',
      {},
      h('span', { class: 'section-label' }, '채널'),
      h(
        'div',
        { class: 'member-row' },
        channelEl(t.channelId, { size: 'lg' }),
        h('a', { class: 'icon-btn', href: `https://chzzk.naver.com/${t.channelId}`, target: '_blank', rel: 'noopener', title: '치지직에서 열기' }, icon('external'))
      )
    ),
    h(
      'dl',
      { class: 'kv' },
      h('dt', {}, '주차'),
      h('dd', {}, `${weekLabel(t.weekStartCompact, t.weekEndCompact)}${t.weekStartCompact === state.week?.startCompact ? ' (이번 주)' : ''}`),
      h('dt', {}, '상태'),
      h('dd', {}, stateLabel),
      h('dt', {}, '반응'),
      h('dd', {}, h('span', { class: 'meta-row' }, h('span', { class: 'stat' }, icon('like'), t.likes), h('span', { class: 'stat' }, icon('dislike'), t.dislikes), h('span', { class: 'stat' }, icon('view'), t.viewCount), `점수 ${t.score}`)),
      h('dt', {}, '등록'),
      h('dd', {}, `${t.uploadedAt.toLocaleString('ko-KR')} (${relTime(t.uploadedAt)})`),
      h('dt', {}, '업로더'),
      h('dd', {}, h('span', { class: 'mono' }, t.uploadedBy || '-'), ' ', t.uploadedBy ? copyUid : null)
    ),
    h(
      'div',
      {},
      h('span', { class: 'section-label' }, '이미지 URL'),
      h('div', { class: 'url-row' }, urlInput, saveUrl, h('a', { class: 'btn btn-ghost btn-sm', href: t.imageUrl, target: '_blank', rel: 'noopener', title: '새 탭에서 열기' }, icon('external')))
    )
  );

  const foot = {
    active: [['숨기기', 'btn-ghost', 'hide'], ['휴지통으로', 'btn-danger', 'softDelete']],
    hidden: [['숨김 해제', 'btn-ghost', 'unhide'], ['휴지통으로', 'btn-danger', 'softDelete']],
    removed: [['복구', 'btn-ghost', 'restore'], ['영구 삭제', 'btn-danger', 'permanentlyDelete']],
  }[st].map(([label, cls, op]) => {
    const btn = h('button', { class: `btn ${cls}` }, label);
    btn.addEventListener('click', busy(btn, () => runSingle(op, t)));
    return btn;
  });

  Drawer.open('시간표 상세', body, [h('span', { class: 'grow' }), ...foot], {
    isDirty: () => urlInput.value.trim() !== t.imageUrl,
  });
}

// ============================================================
// 그룹
// ============================================================

function bindGroups() {
  $('newGroupBtn').addEventListener('click', () => openGroupEditor(null));
  $('groupFilter').addEventListener('input', () => {
    state.g.filter = $('groupFilter').value.trim().toLowerCase();
    renderGroupList();
  });
  $('groupSort').addEventListener('change', () => {
    state.g.sort = $('groupSort').value;
    renderGroupList();
  });
}

async function renderGroups() {
  $('groupList').replaceChildren(h('div', { class: 'loading-row' }, '불러오는 중…'));
  try {
    const [weekChannels, pending] = await Promise.all([thisWeekChannels(), AdminData.listGroupReports('p')]);
    state.g.weekChannels = weekChannels;
    state.g.pendingByGroup = new Map();
    for (const r of pending) {
      if (r.gid) state.g.pendingByGroup.set(r.gid, (state.g.pendingByGroup.get(r.gid) || 0) + 1);
    }
  } catch (error) {
    console.warn('그룹 부가 정보 로드 실패:', error);
  }
  renderGroupList();
}

function weekCount(group) {
  return group.channelIds.filter((id) => state.g.weekChannels.has(id)).length;
}

function renderGroupList() {
  const { filter, sort } = state.g;
  let groups = [...state.groups];

  if (filter) {
    groups = groups.filter(
      (g) =>
        (g.name || '').toLowerCase().includes(filter) ||
        g.channelIds.some((id) => (state.g.names.get(id) || '').toLowerCase().includes(filter))
    );
  }
  const created = (g) => g.createdAt?.seconds || 0;
  const sorters = {
    name: (a, b) => (a.name || '').localeCompare(b.name || '', 'ko'),
    week: (a, b) => weekCount(b) - weekCount(a) || (a.name || '').localeCompare(b.name || '', 'ko'),
    size: (a, b) => b.channelIds.length - a.channelIds.length,
    recent: (a, b) => created(b) - created(a),
  };
  groups.sort(sorters[sort] || sorters.name);

  if (!groups.length) {
    $('groupList').replaceChildren(
      h('div', { class: 'empty' }, icon('users'), h('b', {}, filter ? '맞는 그룹이 없어요' : '아직 그룹이 없어요'), filter ? '' : "'새 그룹'으로 만들어 보세요.")
    );
    return;
  }
  $('groupList').replaceChildren(...groups.map(groupRow));
}

function groupRow(g) {
  const names = h('span', {}, '');
  const fillNames = () => {
    const list = g.channelIds.map((id) => state.g.names.get(id)).filter(Boolean);
    names.textContent = list.join(', ');
  };
  // 멤버 이름을 채워 두면 이름으로 거르기도 된다
  Promise.all(g.channelIds.map((id) => getChannelBasicInfo(id).then((i) => state.g.names.set(id, i.name || '')))).then(fillNames);
  fillNames();

  const wc = weekCount(g);
  const pending = state.g.pendingByGroup.get(g.id) || 0;
  return h(
    'button',
    { class: 'group-row', onclick: () => openGroupEditor(g) },
    h('span', { class: 'avatar-stack' }, g.channelIds.slice(0, 4).map((id) => {
      const a = avatarEl(null);
      getChannelBasicInfo(id).then((i) => i.imageUrl && (a.querySelector('img').src = i.imageUrl));
      return a;
    })),
    h(
      'span',
      { class: 'group-row-name' },
      h('b', {}, g.name || '이름 없는 그룹'),
      names,
      pending ? h('span', { class: 'group-row-pending' }, icon('mail'), `대기 중인 제보 ${pending}건`) : null
    ),
    h('span', { class: 'muted' }, `멤버 ${g.channelIds.length}명`),
    h(
      'span',
      { class: 'week-meter' },
      `이번 주 ${wc}/${g.channelIds.length}`,
      h('span', { class: 'week-meter-bar' }, h('i', { style: `width: ${g.channelIds.length ? (wc / g.channelIds.length) * 100 : 0}%` }))
    ),
    icon('next', 'chev')
  );
}

// ---- 그룹 편집기 (옆 패널) ----
function openGroupEditor(group, { presetIds = [] } = {}) {
  // 다른 화면에서 그룹 태그를 눌러도 그 화면에 머문 채 패널만 연다
  if (Drawer.isOpen && !Drawer.close()) return;

  const isNew = !group;
  const original = { name: group?.name || '', ids: [...(group?.channelIds || [])] };
  const members = [...original.ids]; // 편집 중 멤버 순서 유지
  const added = new Set();
  // 기타 제보에서 '새 그룹으로'를 누른 경우: 관련 채널을 미리 넣어 둔다
  if (!group) {
    for (const id of presetIds) {
      if (!members.includes(id)) {
        members.push(id);
        added.add(id);
      }
    }
  }

  const nameInput = h('input', { class: 'input', type: 'text', maxlength: '40', placeholder: '그룹 이름', value: original.name });
  const list = h('div', { class: 'member-list' });
  const countLabel = h('span', { class: 'section-label' });
  const addInput = h('input', { type: 'text', placeholder: '채널 이름 검색 또는 URL·ID', autocomplete: 'off' });
  const addField = h('div', { class: 'field' }, icon('search'), addInput);
  const addError = h('p', { class: 'field-error', hidden: true });
  // 검색 결과 목록은 addField 바로 뒤에 붙으므로, 붙이기 전에 부모가 있어야 한다
  const addBlock = h('div', {}, h('span', { class: 'section-label' }, '멤버 추가'), addField, addError);

  const render = () => {
    countLabel.textContent = `멤버 ${members.length}명`;
    list.replaceChildren(
      ...members.map((id) =>
        h(
          'div',
          { class: `member-row ${added.has(id) ? 'is-new' : ''}`.trim() },
          channelEl(id, { exceptGroupId: group?.id, sub: h('span', { class: 'mono' }, id) }),
          h(
            'div',
            { class: 'member-row-actions' },
            h('a', { class: 'icon-btn', href: `https://chzzk.naver.com/${id}`, target: '_blank', rel: 'noopener', title: '치지직에서 열기' }, icon('external')),
            h(
              'button',
              {
                class: 'icon-btn',
                title: '빼기',
                onclick: () => {
                  members.splice(members.indexOf(id), 1);
                  added.delete(id);
                  render();
                  search.refresh();
                },
              },
              icon('x')
            )
          )
        )
      )
    );
    if (!members.length) list.append(h('p', { class: 'muted' }, '아래에서 채널을 검색해 멤버를 추가하세요.'));
  };

  const addMember = (c) => {
    addError.hidden = true;
    if (members.includes(c.id)) {
      addError.textContent = '이미 멤버예요.';
      addError.hidden = false;
      return;
    }
    members.push(c.id);
    added.add(c.id);
    render();
    // 다른 그룹 소속이면 알려 준다 (막지는 않는다)
    const others = (state.groupsByChannel.get(c.id) || []).filter((g) => g.id !== group?.id);
    if (others.length) toast(`${c.name}님은 '${others.map((g) => g.name).join(', ')}' 그룹에도 있어요.`);
  };

  const search = attachChannelSearch(addInput, {
    anchor: addField,
    size: 8,
    disabledReason: (c) => (members.includes(c.id) ? '이미 멤버' : null),
    // 그룹 작업을 위한 검색이라 이미 속한 다른 그룹을 표시한다
    annotate: async (channels) => groupAnnotations(channels, group?.id),
    onPick: (c) => {
      addMember(c);
      addInput.focus();
    },
  });
  addInput.addEventListener('input', () => (addError.hidden = true));
  addInput.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return; // 검색어 Enter는 검색 쪽이 먼저 처리
    e.preventDefault();
    const id = parseChannelInput(addInput.value);
    if (!id) {
      addError.textContent = '채널 이름을 검색하거나 치지직 URL·채널 ID를 넣어 주세요.';
      addError.hidden = false;
      return;
    }
    const channel = await resolveChannel(id);
    if (!channel) {
      addError.textContent = '채널을 찾을 수 없어요.';
      addError.hidden = false;
      return;
    }
    addInput.value = '';
    addMember(channel);
  });

  const pending = group ? state.g.pendingByGroup.get(group.id) || 0 : 0;
  const body = h(
    'div',
    { style: 'display: contents' },
    pending
      ? h(
          'div',
          { class: 'callout' },
          icon('mail'),
          `이 그룹에 대기 중인 제보가 ${pending}건 있어요.`,
          h('button', { class: 'btn btn-ghost btn-sm', onclick: () => Drawer.close() && goInbox('group') }, '검토함에서 보기')
        )
      : null,
    h('div', {}, h('span', { class: 'section-label' }, '그룹 이름'), nameInput),
    h('div', {}, countLabel, list),
    addBlock
  );
  render();

  const isDirty = () =>
    nameInput.value.trim() !== original.name || members.join(',') !== original.ids.join(',');

  const save = h('button', { class: 'btn btn-accent' }, icon('check'), isNew ? '그룹 만들기' : '저장');
  save.addEventListener(
    'click',
    busy(save, async () => {
      const name = nameInput.value.trim();
      if (!name) {
        toast('그룹 이름을 입력해 주세요.', { error: true });
        nameInput.focus();
        return;
      }
      if (members.length < 2) {
        toast('멤버가 2명 이상이어야 해요.', { error: true });
        return;
      }
      try {
        if (isNew) await AdminData.createGroup(name, members);
        else await AdminData.updateGroup(group.id, name, members);
        Drawer.close(true);
        await loadGroups();
        if (state.view === 'groups') renderGroupList();
        else state.rendered.delete('groups');
        toast(isNew ? `'${name}' 그룹을 만들었어요.` : '저장했어요.');
      } catch (error) {
        showError('저장하지 못했어요', error);
      }
    })
  );

  const foot = [save];
  if (!isNew) {
    const del = h('button', { class: 'btn btn-danger' }, icon('trash'), '그룹 삭제');
    del.addEventListener(
      'click',
      busy(del, async () => {
        if (!confirm(`'${group.name}' 그룹을 삭제할까요?\n각 채널의 시간표는 그대로 남아요.`)) return;
        try {
          await AdminData.deleteGroup(group.id);
          Drawer.close(true);
          await loadGroups();
          if (state.view === 'groups') renderGroupList();
          else state.rendered.delete('groups');
          toast(`'${group.name}' 그룹을 삭제했어요.`, {
            undo: async () => {
              await AdminData.createGroup(group.name, group.channelIds);
              await loadGroups();
              renderGroupList();
            },
          });
        } catch (error) {
          showError('삭제하지 못했어요', error);
        }
      })
    );
    foot.unshift(del, h('span', { class: 'grow' }));
  } else {
    foot.unshift(h('span', { class: 'grow' }));
  }

  Drawer.open(isNew ? '새 그룹' : '그룹 편집', body, foot, { isDirty });
  if (isNew) nameInput.focus();
}
