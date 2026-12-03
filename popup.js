// 팝업 메인 로직
//
// 화면은 두 가지다.
// - 채널 화면: 치지직 방송 페이지에서 열었거나, 채널 선택 화면에서 채널을 고른 경우
// - 채널 선택 화면: 그 밖의 사이트에서 열었을 때 (최근 본 채널 / 그룹 / 직접 입력)
// 신고·그룹 제보·내 계정 시트는 popup-sheets.js에 있다.

let currentChannelId = null;
let currentWeek = null; // 현재 주차 (오늘 기준)
let selectedWeek = null; // 선택된 주차 (사용자가 화살표로 변경 가능)
let timetables = [];
let selectedIndex = 0;
let userVotes = null; // 최초 채널 진입 시 1회 로드
let currentGroup = null; // 현재 채널이 속한 그룹
let isAdminUser = false; // 관리자 여부 (직접 업로드 노출 판단에 사용)
let stagedImage = null; // 업로드 대기 중인 이미지 { blob, name, previewUrl }
let groupsPromise = null; // 스트리머 그룹 목록 (팝업 세션 동안 1회 조회)
let directUploadReady = false;
let channelLoadSeq = 0; // 채널 전환 레이스 방지

const RECENT_KEY = 'recentChannels';
const PINNED_KEY = 'pinnedChannels';
const RECENT_MAX = 12;
const GROUPS_PREVIEW = 6; // 선택 화면에서 처음 보여줄 그룹 수
let groupsExpanded = false;
let pickerSearch = null; // 채널 선택 화면의 치지직 채널 검색

// ============================================================
// 초기화
// ============================================================

document.addEventListener('DOMContentLoaded', async () => {
  Sheet.init();
  bindStaticListeners();

  currentWeek = getCurrentWeek();
  selectedWeek = currentWeek;

  try {
    await ensureAuthenticated();

    // 관리자 링크는 URL 무관하게 항상 평가
    const currentUserId = getCurrentUserId();
    isAdminUser = !!(currentUserId && (await checkIsAdmin(currentUserId)));
    setPreferFreshData(isAdminUser); // 관리자는 기기 보관본 대신 늘 최신 데이터 (firebase-service.js)
    document.getElementById('adminPageLink').hidden = !isAdminUser;
    document.getElementById('adminLinkSeparator').hidden = !isAdminUser;
    Platform.onAdminChecked?.(isAdminUser); // 웹앱: 하단 '관리' 탭

    // 확장: 팝업을 연 탭 주소 / 웹앱: 페이지 주소(/채널ID, /live/…, /video/…)
    const pageUrl = await Platform.currentPageUrl();
    let channelId = pageUrl ? extractChannelId(pageUrl) : null;

    // 다시보기 페이지면 영상의 채널로 연다
    let vod = null;
    const videoNo = !channelId && pageUrl ? extractVideoNo(pageUrl) : null;
    if (videoNo) {
      vod = await getVideoChannel(videoNo);
      channelId = vod?.channelId || null;
    }

    if (channelId) {
      await openChannel(channelId, { vod });
    } else {
      await showPicker();
    }
  } catch (error) {
    console.error('초기화 오류:', error);
    showToast(getFriendlyErrorMessage(error), { error: true, duration: 5000 });
    await showPicker();
  }
});

/** 화면 전환과 무관하게 한 번만 거는 리스너 */
function bindStaticListeners() {
  enhanceHorizontalScroll(document.getElementById('groupMembers'));
  guardTimetableImage(document.getElementById('mainTimetable'), {
    mode: 'block',
    detail: () => '원본이 지워졌거나 주소가 바뀌었을 수 있어요. 잘못된 시간표라면 신고해 주세요.',
  });

  const openSettings = (e) => {
    e?.preventDefault();
    Platform.openSettings();
  };
  document.getElementById('openSettingsBtn').addEventListener('click', openSettings);
  document.getElementById('footerSettingsLink').addEventListener('click', openSettings);

  document.getElementById('backupCodeLink').addEventListener('click', (e) => {
    e.preventDefault();
    openAccountSheet();
  });

  // 웹 버전 QR — 채널 화면이면 그 채널로 바로 가는 주소
  document.getElementById('phoneLink').addEventListener('click', (e) => {
    e.preventDefault();
    const inChannel = currentChannelId && !document.getElementById('channelView').hidden;
    openPhoneSheet(inChannel ? { channelId: currentChannelId, channelName: currentChannelName() } : {});
  });

  document.getElementById('adminPageLink').addEventListener('click', (e) => {
    e.preventDefault();
    Platform.openAdmin();
  });

  // 라이브 페이지 시간표 버튼 표시 토글 (저장값이 없으면 기본 ON)
  const injectToggle = document.getElementById('injectToggle');
  AppStorage.get('injectButtonEnabled').then((res) => {
    injectToggle.checked = res.injectButtonEnabled !== false;
  });
  injectToggle.addEventListener('change', () => {
    AppStorage.set({ injectButtonEnabled: injectToggle.checked });
  });

  // 채널 선택 화면
  document.getElementById('backToPickerBtn').addEventListener('click', () => {
    if (!Platform.navigateUp()) showPicker();
  });
  document.getElementById('channelPinBtn').addEventListener('click', onChannelPinClick);
  document.getElementById('pickerSearch').addEventListener('submit', onPickerSearch);
  document.getElementById('pickerInput').addEventListener('input', applyPickerFilter);
  pickerSearch = attachChannelSearch(document.getElementById('pickerInput'), {
    anchor: document.getElementById('pickerSearch'),
    title: '치지직 채널',
    // 시간표를 보러 온 검색이라 이번 주 시간표가 있는 채널을 표시한다
    annotate: async (channels) => {
      const withWeek = await timetablePresence(channels.map((c) => c.id), currentWeek.startCompact);
      return new Map([...withWeek].map((id) => [id, [{ kind: 'ring', title: '이번 주 시간표 있음' }]]));
    },
    onPick: (c) => {
      applyPickerFilter();
      openChannel(c.id);
    },
  });
  document.getElementById('groupsMoreBtn').addEventListener('click', () => {
    groupsExpanded = true;
    applyPickerFilter();
  });
  document.getElementById('pickerNewGroupBtn').addEventListener('click', () => openGroupReportSheet(null));

  // 채널 화면
  document.getElementById('likeBtn').addEventListener('click', () => handleVote('l'));
  document.getElementById('dislikeBtn').addEventListener('click', () => handleVote('d'));
  document.getElementById('reportBtn').addEventListener('click', () => {
    if (timetables[selectedIndex]) openTimetableReportSheet(timetables[selectedIndex]);
  });
  document.getElementById('deleteBtn').addEventListener('click', handleDelete);
  document.getElementById('mainTimetableBtn').addEventListener('click', () => {
    const t = timetables[selectedIndex];
    if (t) openImageModal(t.imageUrl, t.id);
  });

  document.getElementById('prevWeekBtn').addEventListener('click', () => moveWeek(-1));
  document.getElementById('nextWeekBtn').addEventListener('click', () => moveWeek(1));

  document.getElementById('groupReportBtn').addEventListener('click', () => {
    if (currentGroup) openGroupReportSheet(currentGroup);
  });
  document.getElementById('noGroupReportBtn').addEventListener('click', () => {
    openGroupReportSheet(null, currentChannelId);
  });

  // 등록
  document.getElementById('uploadToggle').addEventListener('click', () => {
    setUploadOpen(document.getElementById('uploadBody').hidden);
  });
  document.getElementById('uploadBtn').addEventListener('click', handleUpload);
  document.getElementById('pasteBtn').addEventListener('click', handlePaste);
  document.getElementById('imageUrlInput').addEventListener('input', () => updateUrlPreview());
  setupDirectUploadListeners();
}

// ============================================================
// 화면 전환
// ============================================================

function setView(name) {
  document.getElementById('pickerView').hidden = name !== 'picker';
  document.getElementById('channelView').hidden = name !== 'channel';
  document.getElementById('backToPickerBtn').hidden = name !== 'channel';
  Sheet.close();
}

/**
 * 채널 화면을 연다.
 * @param {string} channelId
 * @param {object} opts
 * @param {boolean} opts.keepWeek 그룹 멤버 간 전환처럼 보던 주차를 유지할 때
 */
async function openChannel(channelId, { keepWeek = false, vod = null } = {}) {
  const seq = ++channelLoadSeq;
  currentChannelId = channelId;
  if (!keepWeek) selectedWeek = currentWeek;

  Platform.onRoute({ view: 'channel', channelId });
  setView('channel');
  renderChannelHeader(null);
  renderChannelPin();
  renderVodNote(vod);
  updateWeekDisplay();
  window.scrollTo(0, 0);

  // 헤더 정보 (이름/이미지 + 라이브)
  getChannelInfo(channelId).then((info) => {
    if (seq !== channelLoadSeq) return;
    renderChannelHeader(info);
    recordRecentChannel(info);
  });

  if (!userVotes) {
    try {
      userVotes = await getUserVotes();
    } catch (error) {
      console.warn('투표 기록 로드 실패:', error);
      userVotes = {};
    }
  }

  if (!directUploadReady) {
    directUploadReady = true;
    initDirectUploadArea();
  }

  await Promise.all([loadTimetables(), loadGroupStrip(seq)]);
  if (seq === channelLoadSeq) Platform.afterChannelOpen(channelId);
}

/**
 * 다시보기 페이지에서 열었을 때: 방송 날짜를 알려 주고,
 * 그 방송이 이번 주가 아니면 그 주 시간표로 바로 갈 수 있게 한다.
 * 다른 채널로 옮기면(vod 없음) 숨긴다.
 */
function renderVodNote(vod) {
  const note = document.getElementById('vodNote');
  const btn = document.getElementById('vodWeekBtn');
  if (!vod) {
    note.hidden = true;
    return;
  }
  const at = vod.broadcastAt;
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  document.getElementById('vodNoteText').textContent = at
    ? `다시보기 · ${at.getMonth() + 1}/${at.getDate()}(${days[at.getDay()]}) 방송`
    : '다시보기';
  document.getElementById('vodNoteText').title = vod.title || '';
  note.hidden = false;

  const vodWeek = at ? getWeekFromDate(at) : null;
  const differs = vodWeek && vodWeek.startCompact !== currentWeek.startCompact;
  btn.hidden = !differs;
  if (differs) {
    btn.textContent = '그 주 시간표 보기';
    btn.onclick = async () => {
      selectedWeek = vodWeek;
      updateWeekDisplay();
      markGroupRings();
      btn.hidden = true;
      await loadTimetables();
    };
  }
}

/** 채널 머리에 표시 중인 이름 (아직 불러오는 중이면 빈 문자열) */
function currentChannelName() {
  const el = document.getElementById('channelName');
  return el.dataset.loaded ? el.textContent : '';
}

function renderChannelHeader(info) {
  const avatar = document.getElementById('channelAvatar');
  const wrap = document.getElementById('channelAvatarWrap');
  if (!info) {
    avatar.removeAttribute('src');
    wrap.classList.remove('is-live');
    document.getElementById('channelName').textContent = '불러오는 중…';
    delete document.getElementById('channelName').dataset.loaded;
    document.getElementById('channelSub').textContent = '';
    document.getElementById('liveBadge').hidden = true;
    return;
  }
  if (info.imageUrl) avatar.src = info.imageUrl;
  else avatar.removeAttribute('src');
  Platform.setTitle(info.name);
  wrap.classList.toggle('is-live', !!info.isLive);
  document.getElementById('channelName').textContent = info.name || info.id;
  document.getElementById('channelName').dataset.loaded = '1';
  document.getElementById('channelName').title = info.id;
  document.getElementById('liveBadge').hidden = !info.isLive;
  document.getElementById('channelSub').textContent = info.isLive ? '지금 방송 중' : '오프라인';
}

// ============================================================
// 채널 선택 화면
// ============================================================

async function showPicker() {
  Platform.onRoute({ view: 'picker' });
  Platform.setTitle(null);
  setView('picker');
  document.getElementById('pickerInputError').hidden = true;
  await Promise.all([renderRecentChannels(), renderPickerGroups()]);
  applyPickerFilter();
  Platform.afterPicker();
}

/**
 * 검색창 입력으로 최근 채널 / 그룹을 이름으로 거른다.
 * URL이나 채널 ID처럼 보이는 입력은 거르지 않는다 (엔터로 바로 열기용).
 */
function applyPickerFilter() {
  const raw = document.getElementById('pickerInput').value.trim();
  const q = looksLikeChannelRef(raw) ? '' : raw.toLowerCase();
  document.getElementById('pickerInputError').hidden = true;

  const tiles = [...document.querySelectorAll('#recentGrid .channel-tile')];
  let recentShown = 0;
  for (const tile of tiles) {
    const show = !q || tile.dataset.name.includes(q);
    tile.hidden = !show;
    if (show) recentShown++;
  }
  // 거르는 중에 맞는 채널이 없으면 최근 섹션 자체를 숨긴다
  document.getElementById('recentSection').hidden = !!q && recentShown === 0;

  const cards = [...document.querySelectorAll('#pickerGroups .group-card')];
  const matched = cards.filter((c) => !q || c.dataset.search.includes(q));
  const limit = q || groupsExpanded ? Infinity : GROUPS_PREVIEW;
  cards.forEach((c) => (c.hidden = true));
  matched.slice(0, limit).forEach((c) => (c.hidden = false));

  const more = document.getElementById('groupsMoreBtn');
  more.hidden = matched.length <= limit;
  more.textContent = `그룹 ${matched.length}개 모두 보기`;
  document.getElementById('pickerGroupsSection').hidden = matched.length === 0;
}

async function onPickerSearch(e) {
  e.preventDefault();
  const input = document.getElementById('pickerInput');
  const errorEl = document.getElementById('pickerInputError');
  const submit = e.target.querySelector('button[type=submit]');
  errorEl.hidden = true;

  // 웹앱: 이미지 · 카페 · X 주소는 공유받기로 (확장에서는 항상 false)
  if (Platform.handlePickerInput(input.value)) {
    input.value = '';
    input.dispatchEvent(new Event('input'));
    return;
  }

  // 채널 이름이면 검색 결과에서 고른다 (결과가 아직 없으면 Enter와 같은 흐름)
  if (pickerSearch?.isSearching()) {
    if (!pickerSearch.pickBest()) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    return;
  }

  const id = parseChannelInput(input.value);
  if (!id) {
    errorEl.textContent = '채널 이름을 검색하거나 치지직 URL·채널 ID를 넣어 주세요.';
    errorEl.hidden = false;
    return;
  }
  const channel = await withBusy(submit, '확인 중', () => resolveChannel(id));
  if (!channel) {
    errorEl.textContent = '채널을 찾을 수 없어요. 주소를 다시 확인해 주세요.';
    errorEl.hidden = false;
    return;
  }
  input.value = '';
  await openChannel(channel.id);
}

async function getRecentState() {
  const res = await AppStorage.get([RECENT_KEY, PINNED_KEY]);
  return {
    recent: Array.isArray(res[RECENT_KEY]) ? res[RECENT_KEY] : [],
    pinned: Array.isArray(res[PINNED_KEY]) ? res[PINNED_KEY] : [],
  };
}

/** 채널을 연 기록을 남긴다. 이름/이미지도 같이 저장해 선택 화면을 즉시 그린다. */
async function recordRecentChannel(info) {
  if (!info?.id) return;
  const { recent } = await getRecentState();
  const next = [
    { id: info.id, name: info.name || info.id, img: info.imageUrl || null, at: Date.now() },
    ...recent.filter((c) => c.id !== info.id),
  ].slice(0, RECENT_MAX * 2); // 고정 채널이 목록에서 밀려나지 않도록 여유 있게 보관
  await AppStorage.set({ [RECENT_KEY]: next });
}

async function togglePinned(channelId) {
  const { pinned } = await getRecentState();
  const next = pinned.includes(channelId)
    ? pinned.filter((id) => id !== channelId)
    : [channelId, ...pinned];
  await AppStorage.set({ [PINNED_KEY]: next });
  await renderRecentChannels();
  return next.includes(channelId);
}

/** 채널 화면 이름 옆 ☆ — 최근 본 채널 맨 앞에 고정 (휴대폰에서는 목록 타일의 별표가 작아 여기서 고정한다) */
async function renderChannelPin() {
  const btn = document.getElementById('channelPinBtn');
  const id = currentChannelId;
  const { pinned } = await getRecentState();
  if (id !== currentChannelId) return;
  const on = pinned.includes(id);
  btn.classList.toggle('is-pinned', on);
  btn.setAttribute('aria-pressed', String(on));
  btn.title = on ? '고정 해제' : '최근 본 채널 맨 앞에 고정';
}

async function onChannelPinClick() {
  if (!currentChannelId) return;
  const on = await togglePinned(currentChannelId);
  await renderChannelPin();
  showToast(on ? '최근 본 채널 맨 앞에 고정했어요.' : '고정을 풀었어요.');
}

async function renderRecentChannels() {
  const grid = document.getElementById('recentGrid');
  const { recent, pinned } = await getRecentState();
  const byId = new Map(recent.map((c) => [c.id, c]));

  // 고정 채널 먼저, 그다음 최근 순
  const ordered = [
    ...pinned.map((id) => byId.get(id) || { id, name: id, img: null }),
    ...recent.filter((c) => !pinned.includes(c.id)),
  ].slice(0, Math.max(RECENT_MAX, pinned.length));

  document.getElementById('recentEmpty').hidden = ordered.length > 0;
  grid.hidden = ordered.length === 0;

  grid.replaceChildren(
    ...ordered.map((c) => {
      const isPinned = pinned.includes(c.id);
      const pin = h(
        'button',
        {
          class: `pin-btn ${isPinned ? 'pinned' : ''}`,
          title: isPinned ? '고정 해제' : '맨 앞에 고정',
          onclick: (e) => {
            e.stopPropagation();
            togglePinned(c.id);
          },
        },
        icon('star')
      );
      const avatar = avatarEl(c.img);
      const nameEl = h('span', { class: 'channel-tile-name' }, c.name || '…');
      const tile = h(
        'div',
        {
          class: 'channel-tile',
          role: 'button',
          tabindex: '0',
          title: c.name || c.id,
          dataset: { name: (c.name || '').toLowerCase(), id: c.id, label: c.name || c.id },
          onclick: () => openChannel(c.id),
          onkeydown: (e) => {
            if (e.key === 'Enter') openChannel(c.id);
          },
        },
        avatar,
        nameEl,
        pin
      );

      // 라이브 화면 버튼으로 기록된 채널은 이름/이미지가 비어 있다 → 채우고 저장
      if (!c.name || c.name === c.id || !c.img) {
        getChannelBasicInfo(c.id).then((info) => {
          if (info.imageUrl) avatar.querySelector('img').src = info.imageUrl;
          nameEl.textContent = info.name;
          tile.dataset.label = info.name;
          refreshTitle(tile);
          tile.dataset.name = (info.name || '').toLowerCase();
          if (info.name !== c.id) fillRecentChannelInfo(c.id, info);
        });
      }
      return tile;
    })
  );
  markRecentRings();
}

/** 최근 본 채널 중 이번 주 시간표가 있는 채널에 링 */
async function markRecentRings() {
  const tiles = [...document.querySelectorAll('#recentGrid .channel-tile')];
  if (!tiles.length) return;
  const set = await timetablePresence(tiles.map((t) => t.dataset.id), currentWeek.startCompact);
  for (const tile of tiles) {
    const has = set.has(tile.dataset.id);
    tile.querySelector('.avatar').classList.toggle('has-tt', has);
    tile.dataset.tt = has ? '이번 주 시간표 있음' : '';
    refreshTitle(tile);
  }
}

/** 최근 채널 항목의 이름/이미지만 채운다 (순서와 시각은 유지) */
async function fillRecentChannelInfo(channelId, info) {
  const { recent } = await getRecentState();
  const next = recent.map((c) =>
    c.id === channelId ? { ...c, name: info.name, img: info.imageUrl || c.img || null } : c
  );
  await AppStorage.set({ [RECENT_KEY]: next });
}

function getGroups() {
  if (!groupsPromise) {
    groupsPromise = getStreamerGroups().catch((error) => {
      console.warn('그룹 목록 로드 실패:', error);
      groupsPromise = null;
      return [];
    });
  }
  return groupsPromise;
}

// ---- 그룹별 시간표 유무 (정렬용) ----
// 그룹을 세 단계로 나눠 정렬한다.
//   2: 이번 주 시간표가 있는 멤버가 있음  → 맨 위
//   1: 이번 주는 없지만 등록된 적은 있음   → 가운데
//   0: 시간표가 한 번도 등록되지 않음      → 맨 아래
// 그룹마다 Firestore 조회가 필요해 결과를 캐시한다. 멤버 구성이 바뀌면 다시 조회한다.
// '있음'은 잘 바뀌지 않으니 길게, '없음'은 곧 등록될 수 있으니 짧게 보관한다.
// 이번 주 '있음'은 주차가 바뀔 때까지 유효하다.
// 정렬 순서일 뿐이라 일반 사용자는 넉넉히(이번 주 '없음' 2시간 · 등록된 적 '없음' 12시간),
// 관리자는 최신에 가깝게(10분 · 1시간) 다시 확인한다. 이 기기에서 등록하면 그 그룹은 바로 다시 확인한다.
const GROUP_STATUS_KEY = 'groupTimetableStatus';
const GROUP_ANY_TTL_HAS_MS = 3 * 24 * 60 * 60 * 1000;
const groupAnyTtlNoneMs = () => (isAdminUser ? 60 * 60 * 1000 : 12 * 60 * 60 * 1000);
const groupWeekTtlNoneMs = () => (isAdminUser ? 10 * 60 * 1000 : 2 * 60 * 60 * 1000);
const TIER_THIS_WEEK = 2;
const TIER_EVER = 1;
const TIER_NONE = 0;

function groupMemberKey(group) {
  return [...(group.channelIds || [])].sort().join(',');
}

/** @returns {Promise<Map<groupId, number>>} 그룹별 단계 (TIER_*) */
async function getGroupTimetableStatus(groups) {
  const stored = (await AppStorage.get(GROUP_STATUS_KEY))[GROUP_STATUS_KEY] || {};
  const now = Date.now();
  const ws = currentWeek.startCompact;
  const result = new Map();
  const next = {};
  // 이번 주 유무는 '이번 주 현황' 한 건으로 바로 안다 (관리자는 직접 조회)
  const status = isAdminUser ? null : await TimetableStatus.get();
  const fromStatus = (g) => {
    const counts = (g.channelIds || []).map((id) => TimetableStatus.countOf(status, id, ws));
    return counts.includes(null) ? null : counts.some((n) => n > 0);
  };

  await Promise.all(
    groups.map(async (g) => {
      const k = groupMemberKey(g);
      const hit = stored[g.id]?.k === k ? stored[g.id] : null;
      try {
        let week = hit?.week;
        const known = status ? fromStatus(g) : null;
        if (known !== null) {
          week = { ws, has: known, at: now };
        } else {
          const weekValid =
            week && week.ws === ws && (week.has || now - week.at < groupWeekTtlNoneMs());
          if (!weekValid) {
            week = { ws, has: await hasAnyVisibleTimetable(g.channelIds, ws), at: now };
          }
        }

        let any = hit?.any;
        if (week.has) {
          any = { has: true, at: now }; // 이번 주에 있으면 '등록된 적 있음'도 참
        } else {
          const ttl = any?.has ? GROUP_ANY_TTL_HAS_MS : groupAnyTtlNoneMs();
          if (!any || now - any.at >= ttl) {
            any = { has: await hasAnyVisibleTimetable(g.channelIds), at: now };
          }
        }

        result.set(g.id, week.has ? TIER_THIS_WEEK : any.has ? TIER_EVER : TIER_NONE);
        next[g.id] = { k, week, any };
      } catch (error) {
        // 모르면 가운데에 둔다
        console.warn('그룹 시간표 유무 조회 실패:', g.name, error);
        result.set(g.id, TIER_EVER);
      }
    })
  );

  await AppStorage.set({ [GROUP_STATUS_KEY]: next });
  return result;
}

/** 시간표를 등록하면 그 채널이 속한 그룹의 캐시를 지운다 */
async function invalidateGroupStatusFor(channelId) {
  const stored = (await AppStorage.get(GROUP_STATUS_KEY))[GROUP_STATUS_KEY];
  if (!stored) return;
  const groups = await getGroups();
  for (const g of groups) {
    if ((g.channelIds || []).includes(channelId)) delete stored[g.id];
  }
  await AppStorage.set({ [GROUP_STATUS_KEY]: stored });
}

/** 단계 높은 그룹 먼저, 같은 단계는 이름순 */
function compareGroups(status) {
  return (a, b) => {
    const ta = status?.get(a.id) ?? TIER_EVER;
    const tb = status?.get(b.id) ?? TIER_EVER;
    if (ta !== tb) return tb - ta;
    return (a.name || '').localeCompare(b.name || '', 'ko');
  };
}

/** 렌더된 그룹 카드를 단계에 맞게 다시 정렬하고 표시를 붙인다 */
function applyGroupStatus(groups, status) {
  const list = document.getElementById('pickerGroups');
  const cards = new Map([...list.children].map((c) => [c.dataset.groupId, c]));
  [...groups].sort(compareGroups(status)).forEach((g) => {
    const card = cards.get(g.id);
    if (!card) return;
    const tier = status.get(g.id) ?? TIER_EVER;
    card.classList.toggle('no-timetable', tier === TIER_NONE);
    card.classList.toggle('this-week', tier === TIER_THIS_WEEK);
    const meta = card.querySelector('.group-card-meta');
    if (meta) {
      meta.replaceChildren(
        `멤버 ${g.channelIds.length}명`,
        tier === TIER_NONE ? ' · 시간표 없음' : '',
        tier === TIER_THIS_WEEK ? h('span', { class: 'week-tag' }, '이번 주') : ''
      );
    }
    list.appendChild(card); // 이동 (펼친 상태 유지)
  });
  applyPickerFilter();
}

async function renderPickerGroups() {
  const groups = (await getGroups()).filter((g) => (g.channelIds || []).length > 0);
  const section = document.getElementById('pickerGroupsSection');
  const list = document.getElementById('pickerGroups');
  section.hidden = groups.length === 0;

  // 캐시가 있으면 바로 정렬해서 그리고, 조회가 오래 걸리면 이름순으로 먼저 그린 뒤 다시 정렬한다
  const statusPromise = getGroupTimetableStatus(groups);
  const early = await Promise.race([
    statusPromise,
    new Promise((resolve) => setTimeout(() => resolve(null), 1200)),
  ]);
  groups.sort(compareGroups(early));

  list.replaceChildren(
    ...groups.map((group) => {
      const ids = group.channelIds;
      const stack = h('span', { class: 'avatar-stack' }, ids.slice(0, 3).map(() => avatarEl(null)));
      // 겹친 아바타는 앞의 3명만 미리 불러온다
      ids.slice(0, 3).forEach((id, i) => {
        getChannelBasicInfo(id).then((b) => {
          const img = stack.children[i]?.querySelector('img');
          if (img && b.imageUrl) img.src = b.imageUrl;
        });
      });

      const body = h('div', { class: 'group-card-body', hidden: true });
      const card = h('div', {
        class: 'group-card',
        dataset: { groupId: group.id, search: (group.name || '').toLowerCase() },
      });
      const head = h(
        'button',
        {
          class: 'group-card-head',
          onclick: () => {
            const opening = body.hidden;
            body.hidden = !opening;
            card.classList.toggle('open', opening);
            if (opening && !body.childElementCount) {
              const row = h('div', { class: 'group-members' });
              renderMemberRow(row, ids, { onSelect: (id) => openChannel(id) });
              // 최근 본 채널처럼 이번 주 시간표가 있는 멤버에 링
              markMemberRings(row, ids, currentWeek.startCompact, '이번 주 시간표 있음');
              body.append(
                row,
                h(
                  'div',
                  { class: 'group-card-foot' },
                  h(
                    'button',
                    { class: 'chip-btn', onclick: () => openGroupReportSheet(group) },
                    icon('more'),
                    h('span', {}, '그룹 제보')
                  )
                )
              );
              enhanceHorizontalScroll(row);
            }
          },
        },
        stack,
        h(
          'span',
          { class: 'group-card-title' },
          h('b', {}, group.name || '이름 없는 그룹'),
          h('span', { class: 'group-card-meta' }, `멤버 ${ids.length}명`)
        ),
        icon('down', 'chev')
      );
      card.append(head, body);
      return card;
    })
  );

  if (early) applyGroupStatus(groups, early);
  else statusPromise.then((status) => applyGroupStatus(groups, status));
}

// ============================================================
// 그룹 스트립 (채널 화면)
// ============================================================

/**
 * 멤버 아바타 줄을 그린다. 이름/이미지 → 라이브 상태 순으로 비동기 반영.
 */
function renderMemberRow(container, channelIds, { activeId = null, onSelect }) {
  container.replaceChildren();
  for (const id of channelIds) {
    const img = h('img', { alt: '' });
    const avatar = h('span', { class: 'avatar' }, img);
    const name = h('span', { class: 'member-name' }, '…');
    const item = h(
      'button',
      {
        class: `member ${id === activeId ? 'active' : ''}`.trim(),
        dataset: { channelId: id },
        onclick: () => onSelect(id),
      },
      avatar,
      name
    );
    container.appendChild(item);

    getChannelBasicInfo(id).then((basic) => {
      if (basic.imageUrl) img.src = basic.imageUrl;
      name.textContent = basic.name;
      item.dataset.label = basic.name;
      refreshTitle(item);
      getChannelLiveStatus(id).then((isLive) => {
        if (!isLive) return;
        avatar.classList.add('is-live');
        item.dataset.live = '방송 중';
        refreshTitle(item);
      });
    });
  }
}

async function loadGroupStrip(seq) {
  const strip = document.getElementById('groupStrip');
  const noGroup = document.getElementById('noGroupReportBtn');
  const groups = await getGroups();
  if (seq !== channelLoadSeq) return;

  currentGroup = groups.find((g) => (g.channelIds || []).includes(currentChannelId)) || null;

  if (!currentGroup) {
    strip.hidden = true;
    noGroup.hidden = false;
    return;
  }

  noGroup.hidden = true;
  strip.hidden = false;
  document.getElementById('groupName').textContent = currentGroup.name || '그룹';

  const row = document.getElementById('groupMembers');
  // 같은 그룹 안에서 전환할 때는 아바타를 다시 그리지 않고 선택 표시만 옮긴다
  if (row.dataset.groupId === currentGroup.id) {
    row.querySelectorAll('.member').forEach((m) => {
      m.classList.toggle('active', m.dataset.channelId === currentChannelId);
    });
    centerActiveMember(row);
    markGroupRings();
    return;
  }
  row.dataset.groupId = currentGroup.id;
  renderMemberRow(row, currentGroup.channelIds, {
    activeId: currentChannelId,
    onSelect: (id) => {
      if (id !== currentChannelId) openChannel(id, { keepWeek: true });
    },
  });
  // 레이아웃이 잡힌 뒤에 가운데로 옮긴다
  requestAnimationFrame(() => centerActiveMember(row, { smooth: false }));
  markGroupRings();
}

// ============================================================
// 가로로 넘치는 멤버 줄 — 가로 스크롤 수단이 없어도 닿을 수 있게
// ============================================================
// - 넘치는 쪽 가장자리에 페이드 + 원형 화살표 (끝에 닿으면 사라짐)
// - 세로 휠을 가로 이동으로 (끝에 닿으면 페이지 스크롤에 양보)
// - ←/→ 키로 멤버 사이 이동 (포커스된 멤버는 브라우저가 보이게 스크롤)

function enhanceHorizontalScroll(row) {
  if (!row || row.dataset.hscroll) return;
  row.dataset.hscroll = '1';

  const wrap = h('div', { class: 'hscroll' });
  row.parentNode.insertBefore(wrap, row);
  const prev = h('button', { class: 'hscroll-btn prev', type: 'button', tabindex: '-1', 'aria-hidden': 'true', title: '앞쪽 멤버' }, icon('prev'));
  const next = h('button', { class: 'hscroll-btn next', type: 'button', tabindex: '-1', 'aria-hidden': 'true', title: '뒤쪽 멤버' }, icon('next'));
  wrap.append(row, prev, next);

  const step = () => Math.max(row.clientWidth * 0.75, 120);
  prev.addEventListener('click', () => row.scrollBy({ left: -step(), behavior: 'smooth' }));
  next.addEventListener('click', () => row.scrollBy({ left: step(), behavior: 'smooth' }));

  const update = () => {
    const max = row.scrollWidth - row.clientWidth;
    wrap.classList.toggle('can-prev', row.scrollLeft > 2);
    wrap.classList.toggle('can-next', row.scrollLeft < max - 2);
  };
  row.addEventListener('scroll', update, { passive: true });
  new ResizeObserver(update).observe(row);
  new MutationObserver(update).observe(row, { childList: true });

  row.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // 이미 가로 입력이면 그대로
      const max = row.scrollWidth - row.clientWidth;
      if (max <= 0) return;
      const atStart = row.scrollLeft <= 0 && e.deltaY < 0;
      const atEnd = row.scrollLeft >= max - 1 && e.deltaY > 0;
      if (atStart || atEnd) return; // 끝이면 페이지 스크롤로
      e.preventDefault();
      row.scrollLeft += e.deltaY;
    },
    { passive: false }
  );

  row.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const items = [...row.querySelectorAll('.member')];
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    const target = items[e.key === 'ArrowRight' ? Math.min(i + 1, items.length - 1) : Math.max(i - 1, 0)];
    e.preventDefault();
    target.focus();
    target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  });

  update();
}

/** 선택된 멤버가 보이도록 줄 가운데로 */
function centerActiveMember(row, { smooth = true } = {}) {
  const active = row.querySelector('.member.active');
  if (!active || row.scrollWidth <= row.clientWidth) return;
  const left = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2;
  row.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' });
}

// ============================================================
// 시간표 있음 표시 (아바타 둘레 링)
// ============================================================
// 정확한 정보보다 '여기엔 뭔가 있다'는 느낌만 은은하게 준다.
// 뜻은 마우스를 올렸을 때 툴팁으로만 알려 준다.

const presenceCache = new Map(); // `${weekStart}:${channelId}` → boolean

// 팝업을 열 때마다 최근 본 채널 · 그룹 멤버를 다시 묻지 않도록 기기에 보관한다 (관리자는 열 때마다 새로).
// '있음'은 6시간, '없음'은 곧 등록될 수 있어 1시간. 하루 지난 것은 버린다.
const PRESENCE_KEY = 'timetablePresence';
const PRESENCE_TTL_HAS_MS = 6 * 60 * 60 * 1000;
const PRESENCE_TTL_NONE_MS = 60 * 60 * 1000;
let presenceLoaded = null;

function loadStoredPresence() {
  if (!presenceLoaded) {
    presenceLoaded = (async () => {
      if (isAdminUser) return;
      try {
        const stored = (await AppStorage.get(PRESENCE_KEY))[PRESENCE_KEY] || {};
        const now = Date.now();
        for (const [k, v] of Object.entries(stored)) {
          if (!presenceCache.has(k) && now - v.at < (v.h ? PRESENCE_TTL_HAS_MS : PRESENCE_TTL_NONE_MS)) presenceCache.set(k, v.h);
        }
      } catch {
        // 보관본 없이 조회
      }
    })();
  }
  return presenceLoaded;
}

/** 새로 알아낸 유무를 보관본에 더한다 */
async function storePresence(entries) {
  if (isAdminUser || !entries.length) return;
  try {
    const stored = (await AppStorage.get(PRESENCE_KEY))[PRESENCE_KEY] || {};
    const now = Date.now();
    for (const [k, h] of entries) stored[k] = { h, at: now };
    for (const [k, v] of Object.entries(stored)) if (now - v.at > 24 * 60 * 60 * 1000) delete stored[k];
    await AppStorage.set({ [PRESENCE_KEY]: stored });
  } catch {
    // 보관 못 해도 화면은 그대로
  }
}

/** 주어진 채널 중 그 주에 시간표가 있는 채널 ('이번 주 현황' 우선 → 보관본 → 없는 것만 조회) */
async function timetablePresence(channelIds, weekStart) {
  if (!isAdminUser) {
    const status = await TimetableStatus.get();
    if (status && isStatusTrackedWeek(weekStart)) {
      return new Set(channelIds.filter((id) => TimetableStatus.countOf(status, id, weekStart) > 0));
    }
  }
  await loadStoredPresence();
  const missing = [...new Set(channelIds)].filter((id) => !presenceCache.has(`${weekStart}:${id}`));
  if (missing.length) {
    try {
      const found = await channelsWithVisibleTimetable(missing, weekStart);
      const fresh = missing.map((id) => [`${weekStart}:${id}`, found.has(id)]);
      fresh.forEach(([k, h]) => presenceCache.set(k, h));
      storePresence(fresh);
    } catch (error) {
      console.warn('시간표 유무 조회 실패:', error);
    }
  }
  return new Set(channelIds.filter((id) => presenceCache.get(`${weekStart}:${id}`)));
}

/** 이름 · 방송 중 · 시간표 있음을 한 줄 툴팁으로 */
function refreshTitle(el) {
  el.title = [el.dataset.label, el.dataset.live, el.dataset.tt].filter(Boolean).join(' · ');
}

/** 멤버 줄(renderMemberRow)에서 그 주에 시간표가 있는 멤버에 링을 켠다 */
function applyMemberRings(row, set, label) {
  row.querySelectorAll('.member').forEach((m) => {
    const has = set.has(m.dataset.channelId);
    m.querySelector('.avatar').classList.toggle('has-tt', has);
    m.dataset.tt = has ? label : '';
    refreshTitle(m);
  });
}

async function markMemberRings(row, channelIds, weekStart, label) {
  applyMemberRings(row, await timetablePresence(channelIds, weekStart), label);
}

/** 채널 화면 그룹 멤버 줄: 지금 보고 있는 주차 기준으로 링을 켠다 */
async function markGroupRings() {
  if (!currentGroup) return;
  const weekStart = selectedWeek.startCompact;
  const set = await timetablePresence(currentGroup.channelIds, weekStart);
  if (weekStart !== selectedWeek.startCompact) return; // 그새 주차를 옮겼다
  const label = `${document.getElementById('weekName').textContent} 시간표 있음`;
  applyMemberRings(document.getElementById('groupMembers'), set, label);
}

// ============================================================
// 시간표
// ============================================================

async function loadTimetables() {
  const channelId = currentChannelId;
  const weekStart = selectedWeek.startCompact;

  document.getElementById('loadingState').hidden = false;
  document.getElementById('timetableView').hidden = true;
  document.getElementById('emptyState').hidden = true;
  document.getElementById('thumbnailsSection').hidden = true;

  try {
    const result = await getTimetables(channelId, weekStart);
    // 그사이 채널이나 주차가 바뀌었으면 버린다
    if (channelId !== currentChannelId || weekStart !== selectedWeek.startCompact) return;
    timetables = result;
    const known = presenceCache.get(`${weekStart}:${channelId}`);
    presenceCache.set(`${weekStart}:${channelId}`, result.length > 0);
    if (known !== result.length > 0) {
      storePresence([[`${weekStart}:${channelId}`, result.length > 0]]);
      markGroupRings();
    }
  } catch (error) {
    console.error('시간표 로드 오류:', error);
    timetables = [];
    showToast(getFriendlyErrorMessage(error), { error: true });
  }

  document.getElementById('loadingState').hidden = true;

  if (timetables.length === 0) {
    document.getElementById('emptyState').hidden = false;
    setUploadOpen(true);
    return;
  }

  selectedIndex = 0;
  displayTimetable(selectedIndex);
  renderThumbnails();
  document.getElementById('timetableView').hidden = false;
  setUploadOpen(false);
}

function displayTimetable(index) {
  if (index < 0 || index >= timetables.length) return;
  const timetable = timetables[index];
  selectedIndex = index;

  document.getElementById('mainTimetable').src = timetable.imageUrl;
  document.getElementById('likeCount').textContent = timetable.likes;
  document.getElementById('dislikeCount').textContent = timetable.dislikes;
  updateVoteButtons(userVotes?.[timetable.id]);

  const uploader = document.getElementById('uploaderInfo');
  if (timetable.isOwner) {
    uploader.textContent = '내가 등록함';
    uploader.classList.add('mine');
  } else {
    const id = timetable.uploadedBy || '';
    uploader.textContent = id ? `등록 ${id.slice(0, 6)}…` : '';
    uploader.title = id ? `등록한 계정 ID: ${id}` : '';
    uploader.classList.remove('mine');
  }

  document.getElementById('deleteBtn').hidden = !timetable.isOwner;
}

function updateVoteButtons(voteType) {
  document.getElementById('likeBtn').classList.toggle('active-like', voteType === 'l');
  document.getElementById('dislikeBtn').classList.toggle('active-dislike', voteType === 'd');
}

function renderThumbnails() {
  const section = document.getElementById('thumbnailsSection');
  if (timetables.length <= 1) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  document.getElementById('thumbnailCount').textContent = `${timetables.length}개`;

  document.getElementById('thumbnails').replaceChildren(
    ...timetables.map((t, index) => {
      const score = t.likes - t.dislikes;
      return h(
        'button',
        {
          class: `thumb ${index === selectedIndex ? 'active' : ''}`,
          title: '클릭: 선택 · 더블클릭: 크게 보기',
          onclick: () => {
            displayTimetable(index);
            document.querySelectorAll('.thumb').forEach((el, i) => el.classList.toggle('active', i === index));
          },
          ondblclick: () => openImageModal(t.imageUrl, t.id),
        },
        guardTimetableImage(h('img', { src: t.imageUrl, alt: '', referrerpolicy: 'no-referrer' }), { mode: 'icon' }),
        h('span', { class: 'thumb-score' }, score >= 0 ? `+${score}` : String(score))
      );
    })
  );
}

async function handleVote(voteType) {
  const timetable = timetables[selectedIndex];
  if (!timetable) return;

  try {
    await vote(timetable.id, voteType);

    const oldVote = userVotes[timetable.id];
    if (oldVote === 'l') timetable.likes--;
    if (oldVote === 'd') timetable.dislikes--;

    if (oldVote !== voteType) {
      if (voteType === 'l') timetable.likes++;
      if (voteType === 'd') timetable.dislikes++;
      userVotes[timetable.id] = voteType;
    } else {
      delete userVotes[timetable.id]; // 투표 취소
    }

    displayTimetable(selectedIndex);
    renderThumbnails();
  } catch (error) {
    console.error('투표 오류:', error);
    showToast(getFriendlyErrorMessage(error), { error: true });
  }
}

async function handleDelete() {
  const timetable = timetables[selectedIndex];
  if (!timetable) return;

  const confirmed = confirm(
    '내가 등록한 이 시간표를 삭제할까요?\n\n삭제된 시간표는 관리자가 복구하거나 완전히 제거할 수 있어요.'
  );
  if (!confirmed) return;

  try {
    await deleteTimetable(timetable.id);
    showToast('시간표를 삭제했어요.');
    await loadTimetables();
  } catch (error) {
    console.error('삭제 오류:', error);
    showToast(getFriendlyErrorMessage(error), { error: true });
  }
}

// ============================================================
// 주차
// ============================================================

async function moveWeek(delta) {
  selectedWeek = getOffsetWeek(selectedWeek.startCompact, delta);
  updateWeekDisplay();
  markGroupRings();
  await loadTimetables();
}

function weekOffsetFromCurrent() {
  const ms = compactToDate(selectedWeek.startCompact) - compactToDate(currentWeek.startCompact);
  return Math.round(ms / (7 * 24 * 60 * 60 * 1000));
}

function updateWeekDisplay() {
  const offset = weekOffsetFromCurrent();
  let name;
  if (offset === 0) name = '이번 주';
  else if (offset === 1) name = '다음 주';
  else if (offset === -1) name = '지난 주';
  else if (offset > 0) name = `${offset}주 후`;
  else name = `${-offset}주 전`;

  const range = formatWeekRange(selectedWeek.startCompact, selectedWeek.endCompact);
  document.getElementById('weekName').textContent = name;
  document.getElementById('weekRange').textContent = range;
  document.querySelector('.week-bar').classList.toggle('is-current', offset === 0);
  document.getElementById('uploadWeekHint').textContent = `${name} · ${range}`;

  // 다음 주까지만 이동 가능
  document.getElementById('nextWeekBtn').disabled = offset >= 1;
}

// ============================================================
// 시간표 등록
// ============================================================

function setUploadOpen(open) {
  document.getElementById('uploadBody').hidden = !open;
  document.getElementById('uploadToggle').setAttribute('aria-expanded', String(open));
}

async function handlePaste() {
  const input = document.getElementById('imageUrlInput');
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) {
      showToast('클립보드가 비어 있어요.', { error: true });
      return;
    }
    input.value = text;
    input.focus();
    updateUrlPreview({ immediate: true });
  } catch (error) {
    console.error('클립보드 읽기 실패:', error);
    showToast('클립보드를 읽지 못했어요. 권한을 확인해 주세요.', { error: true });
  }
}

// 이미지 주소 미리보기 — 실제로 저장될 주소(정규화한 주소)를 그대로 불러와 본다.
// 여기서 안 보이면 등록해도 안 보인다 (시간표 화면도 같은 no-referrer로 불러온다).
let urlPreviewTimer = null;
let urlPreviewSeq = 0;

function updateUrlPreview({ immediate = false } = {}) {
  clearTimeout(urlPreviewTimer);
  if (!immediate) {
    urlPreviewTimer = setTimeout(() => updateUrlPreview({ immediate: true }), 250);
    return;
  }
  const box = document.getElementById('urlPreview');
  const img = document.getElementById('urlPreviewImg');
  const meta = document.getElementById('urlPreviewMeta');
  const raw = document.getElementById('imageUrlInput').value.trim();
  const seq = ++urlPreviewSeq;
  img.onload = img.onerror = null;

  if (!raw) {
    box.hidden = true;
    img.removeAttribute('src');
    return;
  }
  const url = normalizeImageUrl(raw);
  box.hidden = false;

  // 웹앱: 카페 · X 글 주소면 글에서 이미지를 찾아 준다 (확장은 null)
  const action = Platform.postLinkAction(raw);
  if (action) {
    box.dataset.state = 'post';
    img.removeAttribute('src');
    const btn = h('button', { class: 'url-preview-action', type: 'button' }, action.label);
    btn.addEventListener('click', action.run);
    meta.replaceChildren('이미지가 아니라 글 주소예요. ', btn);
    return;
  }

  if (!isValidImageUrl(url)) {
    box.dataset.state = 'error';
    img.removeAttribute('src');
    meta.textContent = /^http:\/\//i.test(raw) ? 'https:// 로 시작하는 주소만 등록할 수 있어요.' : '이미지 주소(https://…)를 넣어 주세요.';
    return;
  }

  box.dataset.state = 'loading';
  meta.textContent = '미리보기 불러오는 중…';
  img.onload = () => {
    if (seq !== urlPreviewSeq) return;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const host = new URL(url).hostname;
    if (Math.max(w, h) < 300) {
      box.dataset.state = 'warn';
      meta.textContent = `이미지가 아주 작아요 (${w}×${h}). 시간표 이미지가 맞나요?`;
    } else {
      box.dataset.state = 'ok';
      meta.textContent = `${w}×${h} · ${host}`;
    }
  };
  img.onerror = () => {
    if (seq !== urlPreviewSeq) return;
    box.dataset.state = 'error';
    meta.textContent = "이미지를 불러올 수 없어요. 글 주소가 아니라, 이미지를 길게 누르거나 우클릭해서 '이미지 주소 복사'한 주소인지 확인해 주세요.";
  };
  img.src = url;
}

// 이미지 URL 정규화: query string / fragment 제거
// 예) https://host/a.png?type=w1600 → https://host/a.png
function normalizeImageUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return rawUrl;
  }
}

async function handleUpload() {
  const input = document.getElementById('imageUrlInput');
  const rawUrl = input.value.trim();

  if (!stagedImage && !rawUrl) {
    showToast('이미지 URL을 넣거나 올릴 이미지를 골라 주세요.', { error: true });
    return;
  }

  let url = null;
  if (!stagedImage) {
    url = normalizeImageUrl(rawUrl);
    if (!isValidImageUrl(url)) {
      showToast('올바른 HTTPS 이미지 URL을 넣어 주세요.', { error: true });
      return;
    }
  }

  const uploadBtn = document.getElementById('uploadBtn');
  try {
    uploadBtn.disabled = true;

    if (stagedImage) {
      uploadBtn.textContent = '이미지 업로드 중…';
      url = await uploadImageToHost(stagedImage.blob, {
        // 채널별로 폴더를 나눠 FlareBridge 대시보드에서 찾기 쉽게 한다
        folderPath: `/${currentChannelId}`,
        fileName: stagedImage.name,
      });
    }

    uploadBtn.textContent = '등록 중…';
    await createTimetable(currentChannelId, url, selectedWeek.startCompact, selectedWeek.endCompact);
    invalidateGroupStatusFor(currentChannelId).catch(() => {});
    Platform.afterUpload({ channelId: currentChannelId, imageUrl: url });

    showToast('시간표를 등록했어요!');
    input.value = '';
    updateUrlPreview({ immediate: true });
    clearStagedImage();
    await loadTimetables();
  } catch (error) {
    console.error('등록 오류:', error);
    // 업로드 실패 메시지는 이미 사용자용 문구라 그대로 보여준다
    showToast(error.imageHost ? error.message : getFriendlyErrorMessage(error), { error: true, duration: 4000 });
  } finally {
    uploadBtn.disabled = false;
    uploadBtn.textContent = '등록하기';
  }
}

// ============================================================
// 이미지 직접 업로드 (FlareBridge)
// ============================================================

/** 관리자이거나 설정에서 전체 개방을 켠 경우에만 직접 업로드 영역을 보인다. */
async function initDirectUploadArea() {
  const area = document.getElementById('directUploadArea');
  const available = await isDirectUploadAvailable(isAdminUser);
  area.hidden = !available;
  if (!available) return;

  const apiKey = await getImageHostApiKey();
  if (!apiKey) {
    showDirectUploadHint('이미지 업로드를 쓰려면 설정 페이지에서 API 키를 먼저 입력해 주세요.', true);
  }
}

function setupDirectUploadListeners() {
  const dropZone = document.getElementById('dropZone');
  const fileInput = document.getElementById('imageFileInput');

  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) stageImage(file);
    fileInput.value = ''; // 같은 파일을 다시 골라도 change가 발생하도록
  });

  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) stageImage(file);
  });

  // 팝업 어디서든 Ctrl+V로 이미지 붙여넣기. 등록 영역이 접혀 있으면 펼친다.
  // 이미지가 없으면 아무것도 하지 않아 입력창의 일반 텍스트 붙여넣기를 방해하지 않는다.
  document.addEventListener('paste', (e) => {
    const area = document.getElementById('directUploadArea');
    if (area.hidden || document.getElementById('channelView').hidden) return;
    if (!document.getElementById('sheet').hidden) return;
    const blob = extractImageFromClipboard(e.clipboardData);
    if (!blob) return;
    e.preventDefault();
    setUploadOpen(true);
    stageImage(blob);
  });

  document.getElementById('stagedClear').addEventListener('click', clearStagedImage);
}

/** 업로드할 이미지를 선택 상태로 만들고 미리보기를 띄운다. */
function stageImage(blob) {
  const error = validateImageBlob(blob);
  if (error) {
    showDirectUploadHint(error, true);
    return;
  }

  clearStagedImage();

  const name = buildImageFileName(blob);
  stagedImage = { blob, name, previewUrl: URL.createObjectURL(blob) };

  document.getElementById('stagedThumb').src = stagedImage.previewUrl;
  document.getElementById('stagedName').textContent = name;
  document.getElementById('stagedSize').textContent = formatFileSize(blob.size);
  document.getElementById('stagedPreview').hidden = false;
  document.getElementById('dropZone').hidden = true;
  showDirectUploadHint('등록하기를 누르면 이미지를 올린 뒤 시간표로 등록해요.');
}

/** 선택된 이미지를 해제하고 입력 UI를 원래대로 되돌린다. */
function clearStagedImage() {
  if (stagedImage) {
    URL.revokeObjectURL(stagedImage.previewUrl);
    stagedImage = null;
  }
  document.getElementById('stagedPreview').hidden = true;
  document.getElementById('dropZone').hidden = false;
  showDirectUploadHint('');
}

function showDirectUploadHint(message, isError = false) {
  const hint = document.getElementById('directUploadHint');
  hint.textContent = message;
  hint.hidden = !message;
  hint.classList.toggle('error', isError);
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// ============================================================
// 이미지 크게 보기
// ============================================================

// 확장: 치지직 탭의 전체화면 모달 / 웹앱: 전체화면 뷰어 (Platform.openTimetable)
function openImageModal(imageUrl, timetableId = null) {
  return Platform.openTimetable(imageUrl, timetableId);
}

console.log('✅ Popup script loaded');
