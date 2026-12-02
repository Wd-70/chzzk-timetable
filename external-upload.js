// 외부 사이트에서 Alt+Click(또는 우클릭 메뉴)으로 이미지를 시간표에 등록
// - 이미지 요소(<img>)와 background-image 둘 다 지원
// - 등록 창은 document.body에 fixed로 띄움 (외부 사이트 stacking context와 무관하게 최상단)
// - Firebase SDK 없이 background로 메시지만 송신 (채널 정보·검색·등록 모두 background 경유)
// - 스타일은 external-upload.css — 모든 선택자를 #chzzk-tt-upload-root 아래로 가둬 사이트 CSS와 섞이지 않게
//
// 의존: channel-directory.js (내 채널 목록), channel-search.js (채널 이름 검색 UI)

(function () {
  if (window.__chzzkExternalUploadLoaded) return;
  window.__chzzkExternalUploadLoaded = true;

  const ROOT_ID = "chzzk-tt-upload-root";

  // ----- 아이콘 (고정 SVG 문자열) -----
  const SVG = {
    cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/></svg>',
    prev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    star: '<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/></svg>',
    minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  };

  // ----- 주차 계산 (utils.js와 같은 규칙, 외부 페이지라 별도 인라인) -----
  function getMondayOf(date) {
    const d = new Date(date);
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    d.setHours(0, 0, 0, 0);
    return d;
  }
  function fmtCompact(d) {
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  }
  function getWeekRange(offsetWeeks) {
    const monday = getMondayOf(new Date());
    monday.setDate(monday.getDate() + offsetWeeks * 7);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    const two = (n) => String(n).padStart(2, "0");
    return {
      start: fmtCompact(monday),
      end: fmtCompact(sunday),
      label: `${monday.getMonth() + 1}/${two(monday.getDate())} ~ ${sunday.getMonth() + 1}/${two(sunday.getDate())}`,
    };
  }
  function weekName(offset) {
    if (offset === 0) return "이번 주";
    if (offset === 1) return "다음 주";
    if (offset === -1) return "지난 주";
    return offset > 0 ? `${offset}주 후` : `${-offset}주 전`;
  }

  // 치지직 URL / 채널 ID → 채널 ID (형식만 검사)
  function parseChannelRef(raw) {
    if (!raw) return null;
    if (raw.includes("chzzk.naver.com")) {
      const m1 = raw.match(/chzzk\.naver\.com\/live\/([a-zA-Z0-9]+)/);
      if (m1) return m1[1];
      const m2 = raw.match(/chzzk\.naver\.com\/([a-zA-Z0-9]{8,})(\/|$|\?)/);
      if (m2) {
        const excluded = ["live", "search", "category", "video", "clip", "vod"];
        if (!excluded.includes(m2[1])) return m2[1];
      }
      return null;
    }
    return /^[a-zA-Z0-9]{8,}$/.test(raw) ? raw : null;
  }

  // ----- background 경유 호출 (외부 사이트의 CSP/CORS에 막히지 않게) -----
  // 채널 이름 · 사진 주소는 background가 chrome.storage.local의 `cb:{채널ID}`에 며칠 남겨 둔다.
  // 여기서 먼저 읽으면 잠든 서비스 워커를 깨우지 않고 바로 그린다.
  const CHANNEL_BASIC_TTL_MS = 3 * 24 * 60 * 60 * 1000;
  const channelBasicPromises = new Map(); // 같은 채널을 한 페이지에서 여러 번 묻지 않게

  function fetchChannelBasic(channelId) {
    if (!channelBasicPromises.has(channelId)) {
      const p = loadChannelBasic(channelId);
      channelBasicPromises.set(channelId, p);
      p.then((info) => {
        if (!info.found) channelBasicPromises.delete(channelId); // 실패는 다음에 다시
      });
    }
    return channelBasicPromises.get(channelId);
  }

  async function loadChannelBasic(channelId) {
    try {
      const key = "cb:" + channelId;
      const hit = (await chrome.storage.local.get(key))[key];
      if (hit && Date.now() - hit.at < CHANNEL_BASIC_TTL_MS) return { id: channelId, name: hit.name, imageUrl: hit.imageUrl, found: true };
    } catch (e) {
      // 무시 — background로
    }
    try {
      const res = await chrome.runtime.sendMessage({ action: "fetchChannelBasic", channelId });
      if (res && res.id) return res;
    } catch (e) {
      // 무시
    }
    return { id: channelId, name: channelId, imageUrl: null, found: false };
  }

  async function searchViaBackground(keyword, { size = 6 } = {}) {
    const res = await chrome.runtime.sendMessage({ action: "searchChannels", keyword, size });
    if (!res || res.error) throw new Error(res?.error || "검색 실패");
    return res.channels || [];
  }

  /** 치지직 프로필 사진은 원본이 수백 KB라 120px 썸네일로 (약 8KB) */
  function avatarThumb(url) {
    try {
      const u = new URL(url);
      if (u.hostname.endsWith(".pstatic.net") && !u.searchParams.has("type")) u.searchParams.set("type", "f120_120_na");
      return u.href;
    } catch {
      return url;
    }
  }

  /** 아바타: 먼저 바로 불러오고, 사이트 CSP(img-src)에 막히면 background가 받아 data URL로 */
  function applyImageViaBackground(imgEl, url) {
    if (!url || !imgEl) return;
    const thumb = avatarThumb(url);
    imgEl.referrerPolicy = "no-referrer";
    imgEl.addEventListener(
      "error",
      async () => {
        try {
          const res = await chrome.runtime.sendMessage({ action: "fetchImageDataUrl", url: thumb });
          if (res && res.dataUrl) imgEl.src = res.dataUrl;
        } catch (e) {
          // 무시 — 회색 배경 그대로
        }
      },
      { once: true }
    );
    imgEl.src = thumb;
  }

  const isTopFrame = window.top === window.self;

  // ----- modifier + shortcut 활성화 설정 -----
  const DEFAULT_MODIFIERS = { alt: true, ctrl: false, shift: false };
  let activeModifiers = { ...DEFAULT_MODIFIERS };
  let shortcutEnabled = true;

  chrome.storage.local.get(["externalUploadModifiers", "externalUploadShortcutEnabled"]).then((res) => {
    if (res.externalUploadModifiers) activeModifiers = { ...DEFAULT_MODIFIERS, ...res.externalUploadModifiers };
    if (res.externalUploadShortcutEnabled === false) shortcutEnabled = false;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.externalUploadModifiers?.newValue) {
      activeModifiers = { ...DEFAULT_MODIFIERS, ...changes.externalUploadModifiers.newValue };
    }
    if (changes.externalUploadShortcutEnabled) {
      shortcutEnabled = changes.externalUploadShortcutEnabled.newValue !== false;
    }
  });

  function matchesModifier(e) {
    return e.altKey === activeModifiers.alt && e.ctrlKey === activeModifiers.ctrl && e.shiftKey === activeModifiers.shift;
  }

  // ----- 미리 불러오기 -----
  // 등록 창을 열 것 같은 순간(이미지 위에서 조합키를 누르거나, 이미지를 우클릭)에 미리 시작한다.
  // 서비스 워커가 잠들어 있으면 깨어나 Firebase를 준비하는 데만 한참 걸려, 클릭한 뒤에 시작하면 늦다.
  const PREFETCH_GAP_MS = 30 * 1000;
  const MOD_KEYS = { Alt: "alt", Control: "ctrl", Shift: "shift" };
  let lastPointerTarget = null;
  let lastPrefetchAt = 0;

  document.addEventListener("mouseover", (e) => (lastPointerTarget = e.target), { capture: true, passive: true });
  document.addEventListener(
    "keydown",
    (e) => {
      const mod = MOD_KEYS[e.key];
      if (!shortcutEnabled || !mod || !activeModifiers[mod] || e.repeat) return;
      if (lastPointerTarget && pickImageUrl(lastPointerTarget)) prefetch();
    },
    true
  );
  document.addEventListener(
    "contextmenu",
    (e) => {
      if (pickImageUrl(e.target)) prefetch();
    },
    true
  );

  async function prefetch() {
    if (Date.now() - lastPrefetchAt < PREFETCH_GAP_MS) return;
    lastPrefetchAt = Date.now();
    try {
      // 등록 창은 맨 위 프레임에 뜬다 — 안쪽 프레임에서는 서비스 워커만 깨워 둔다
      if (!isTopFrame) {
        chrome.runtime.sendMessage({ action: "warmup" }).catch(() => {});
        return;
      }
      const ids = (await getQuickChannels()).map((c) => c.id);
      if (!ids.length) {
        chrome.runtime.sendMessage({ action: "warmup" }).catch(() => {});
        return;
      }
      ids.forEach((id) => fetchChannelBasic(id));
      weekTimetableChannels(ids, getWeekRange(0).start).catch(() => {});
    } catch (e) {
      // 미리 불러오기는 실패해도 그만
    }
  }

  // ----- 클릭 캡처 -----
  document.addEventListener(
    "click",
    (e) => {
      if (!shortcutEnabled || !matchesModifier(e)) return;
      const imageUrl = pickImageUrl(e.target);
      if (!imageUrl) return;
      e.preventDefault();
      e.stopPropagation();
      if (isTopFrame) {
        openModal(imageUrl);
      } else {
        // iframe 안에서 잡힌 클릭은 top frame으로 라우팅 (창이 iframe에 갇히는 것 방지)
        chrome.runtime.sendMessage({ action: "openExternalUploadModal", imageUrl });
      }
    },
    true // capture — 외부 사이트의 다른 click handler가 stopPropagation해도 잡힘
  );

  if (isTopFrame) {
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.action === "showUploadModal" && message.imageUrl) openModal(message.imageUrl);
    });
  }

  function pickImageUrl(el) {
    if (!el) return null;
    if (el.tagName === "IMG" && el.src) return el.src;
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const bg = getComputedStyle(cur).backgroundImage;
      const m = bg && bg.match(/url\(["']?(.*?)["']?\)/);
      if (m && m[1] && m[1] !== "none") return m[1];
      cur = cur.parentElement;
    }
    return null;
  }

  // ----- 주차별 시간표 유무 캐시 -----
  // 창을 다시 열어도 유지되도록 모듈 스코프 (콘텐츠 스크립트 = 페이지 세션 동안 생존)
  // key: `${weekStart}::${정렬된 채널ID목록}` → { set: Set<channelId>, ts }
  const WEEK_STATUS_TTL_MS = 5 * 60 * 1000;
  const weekStatusCache = new Map();

  function weekStatusKey(ws, ids) {
    return ws + "::" + [...ids].sort().join(",");
  }

  function markUploadedInCache(weekStart, channelId) {
    for (const [key, val] of weekStatusCache) {
      if (key.startsWith(weekStart + "::")) val.set.add(channelId);
    }
  }

  // 진행 중인 요청 (미리 불러오기와 등록 창이 같은 요청을 나눠 쓴다)
  const weekStatusPending = new Map();

  async function weekTimetableChannels(ids, ws) {
    const key = weekStatusKey(ws, ids);
    const cached = weekStatusCache.get(key);
    if (cached && Date.now() - cached.ts < WEEK_STATUS_TTL_MS) return cached.set;
    if (weekStatusPending.has(key)) return weekStatusPending.get(key);
    const p = chrome.runtime
      .sendMessage({ action: "getWeekTimetableChannels", channelIds: ids, weekStart: ws })
      .then((res) => {
        if (res?.error) throw new Error(res.error);
        const set = new Set((res && res.channels) || []);
        weekStatusCache.set(key, { set, ts: Date.now() });
        return set;
      })
      .finally(() => weekStatusPending.delete(key));
    weekStatusPending.set(key, p);
    return p;
  }

  // ----- 등록 창 -----
  let modalState = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function openModal(imageUrl) {
    closeModal();

    const root = document.createElement("div");
    root.id = ROOT_ID;
    // 고정 마크업 (사용자 데이터는 아래에서 textContent/속성으로만 넣는다)
    root.innerHTML = `
      <div class="chzzk-tt-backdrop"></div>
      <div class="chzzk-tt-modal" role="dialog" aria-modal="true" aria-label="치지직 시간표 등록">
        <header class="chzzk-tt-header">
          <span class="chzzk-tt-brand"><span class="chzzk-tt-mark">${SVG.cal}</span>시간표 등록</span>
          <button class="chzzk-tt-close" type="button" aria-label="닫기">${SVG.x}</button>
        </header>
        <div class="chzzk-tt-body">
          <figure class="chzzk-tt-preview">
            <div class="chzzk-tt-preview-frame"><img alt="등록할 시간표 이미지" /></div>
            <figcaption class="chzzk-tt-source"></figcaption>
          </figure>
          <div class="chzzk-tt-form">
            <section class="chzzk-tt-field">
              <div class="chzzk-tt-label-row">
                <span class="chzzk-tt-label">채널</span>
                <span class="chzzk-tt-legends">
                  <span class="chzzk-tt-legend" title="채널에 마우스를 올려 ★를 누르면 맨 앞에 고정돼요"><i class="chzzk-tt-legend-star">${SVG.star}</i>고정</span>
                  <span class="chzzk-tt-legend"><i class="chzzk-tt-legend-dot">${SVG.check}</i>이 주 시간표 있음</span>
                </span>
              </div>
              <div class="chzzk-tt-channel-badges"></div>
              <div class="chzzk-tt-search">
                <span class="chzzk-tt-search-ic">${SVG.search}</span>
                <input class="chzzk-tt-channel-input" type="text" placeholder="다른 채널 — 이름 검색 또는 치지직 URL·ID" autocomplete="off" />
              </div>
              <div class="chzzk-tt-search-slot"></div>
              <p class="chzzk-tt-channel-msg" hidden></p>
            </section>
            <section class="chzzk-tt-field">
              <span class="chzzk-tt-label">주차</span>
              <div class="chzzk-tt-week-nav">
                <button class="chzzk-tt-week-prev" type="button" aria-label="이전 주">${SVG.prev}</button>
                <span class="chzzk-tt-week-label"></span>
                <button class="chzzk-tt-week-next" type="button" aria-label="다음 주">${SVG.next}</button>
              </div>
            </section>
            <div class="chzzk-tt-error"></div>
            <button class="chzzk-tt-submit" type="button" disabled></button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(root);

    root.querySelector(".chzzk-tt-preview img").src = imageUrl;
    let host = "";
    try {
      host = new URL(imageUrl).hostname;
    } catch {
      // 잘못된 주소
    }
    root.querySelector(".chzzk-tt-source").textContent = host;

    modalState = {
      root,
      imageUrl,
      channels: new Map(), // id → {id, name, imageUrl}
      pickedChannelId: null,
      newChannelIds: new Set(), // 검색/직접 입력으로 이번에 새로 고른 채널 (등록 성공 시 디렉토리에 저장)
      weekOffset: 0,
      weekSeq: 0,
      weekSet: new Set(),
    };

    root.querySelector(".chzzk-tt-close").addEventListener("click", closeModal);
    root.querySelector(".chzzk-tt-backdrop").addEventListener("click", closeModal);
    root.querySelector(".chzzk-tt-submit").addEventListener("click", onSubmit);
    setupChannelSearch(root);
    setupWeekNav(root);
    populateChannels(root);
    refreshSubmit();

    document.addEventListener("keydown", onEscape);
  }

  function closeModal() {
    const existing = document.getElementById(ROOT_ID);
    if (existing) existing.remove();
    modalState = null;
    document.removeEventListener("keydown", onEscape);
  }

  function onEscape(e) {
    if (e.key === "Escape") closeModal();
  }

  // ----- 채널 배지 (등록 창에 바로 보일 채널) -----
  // 감싸개 안에 고르기 버튼 + 마우스를 올리면 나오는 ★ 고정 · × 빼기 (button 안에 button을 넣을 수 없어 나란히 둔다)
  function makeBadge(channel, { pinned = false } = {}) {
    const wrap = el("div", "chzzk-tt-badge-wrap");
    wrap.dataset.channelId = channel.id;
    wrap.classList.toggle("is-pinned", pinned);

    const badge = el("button", "chzzk-tt-badge");
    badge.type = "button";
    badge.dataset.channelId = channel.id;
    badge.title = channel.name || channel.id;

    const avatar = el("span", "chzzk-tt-badge-avatar");
    const img = el("img");
    img.alt = "";
    avatar.appendChild(img);
    const check = el("span", "chzzk-tt-badge-check");
    check.innerHTML = SVG.check;
    avatar.append(check, el("span", "chzzk-tt-badge-spin"));

    const name = el("span", "chzzk-tt-badge-name", channel.name || "…");
    badge.append(avatar, name);
    badge.addEventListener("click", () => selectChannel(channel.id));

    const pin = el("button", "chzzk-tt-badge-pin");
    pin.type = "button";
    pin.innerHTML = SVG.star;
    const syncPin = () => {
      const on = wrap.classList.contains("is-pinned");
      pin.title = on ? "고정 풀기" : "맨 앞에 고정";
      pin.setAttribute("aria-label", pin.title);
      pin.setAttribute("aria-pressed", String(on));
    };
    syncPin();
    pin.addEventListener("click", async (e) => {
      e.stopPropagation();
      const on = !wrap.classList.contains("is-pinned");
      wrap.classList.toggle("is-pinned", on);
      syncPin();
      placeBadge(wrap);
      await setChannelPinned(channel.id, on);
    });

    const remove = el("button", "chzzk-tt-badge-remove");
    remove.type = "button";
    remove.innerHTML = SVG.minus;
    remove.title = "목록에서 빼기";
    remove.setAttribute("aria-label", "목록에서 빼기");
    remove.addEventListener("click", async (e) => {
      e.stopPropagation();
      wrap.remove();
      if (modalState?.pickedChannelId === channel.id) {
        modalState.pickedChannelId = null;
        refreshSubmit();
      }
      // 이번에 검색으로 처음 고른 채널은 아직 저장 전이라 화면에서만 뺀다
      if (!modalState?.newChannelIds.has(channel.id)) await removeQuickChannel(channel.id);
      modalState?.channels.delete(channel.id);
      const container = modalState?.root.querySelector(".chzzk-tt-channel-badges");
      if (container && !container.children.length) {
        container.appendChild(el("div", "chzzk-tt-badges-empty", "아래에서 채널을 검색해 골라 주세요."));
      }
    });

    wrap.append(badge, pin, remove);
    if (channel.imageUrl) applyImageViaBackground(img, channel.imageUrl);
    return { wrap, badge, img, name };
  }

  /** 고정한 배지는 고정한 배지들 맨 뒤로, 푼 배지는 고정 안 한 배지들 맨 앞으로 */
  function placeBadge(wrap) {
    const container = wrap.parentElement;
    if (!container) return;
    const pinnedWraps = [...container.children].filter((c) => c !== wrap && c.classList.contains("is-pinned"));
    const anchor = pinnedWraps[pinnedWraps.length - 1];
    if (anchor) anchor.after(wrap);
    else container.prepend(wrap);
  }

  async function populateChannels(root) {
    const container = root.querySelector(".chzzk-tt-channel-badges");
    const quick = await getQuickChannels();

    container.replaceChildren();
    if (quick.length === 0) {
      container.appendChild(el("div", "chzzk-tt-badges-empty", "아래에서 채널을 검색해 골라 주세요. 등록한 채널은 다음부터 여기에 보여요."));
      return;
    }

    for (const { id, pinned } of quick) {
      modalState.channels.set(id, { id, name: id, imageUrl: null });
      const { wrap, badge, img, name } = makeBadge({ id, name: "" }, { pinned });
      container.appendChild(wrap);
      fetchChannelBasic(id).then((basic) => {
        if (!modalState) return;
        const info = { id, name: basic.name || id, imageUrl: basic.imageUrl };
        modalState.channels.set(id, info);
        name.textContent = info.name;
        badge.title = info.name;
        applyImageViaBackground(img, basic.imageUrl);
        if (modalState.pickedChannelId === id) refreshSubmit();
      });
    }
    refreshWeekStatus();
  }

  /** 검색 · 직접 입력으로 고른 채널. 목록에서 뺐던 채널이면 목록에 되돌리고 알려 준다 */
  async function pickFromSearch(channel) {
    const restored = await restoreQuickChannel(channel.id);
    if (!modalState) return;
    addAndSelectChannel(channel, { restored });
    if (restored) showChannelMsg("목록에서 뺐던 채널이라 다시 넣었어요.");
  }

  /** 검색이나 직접 입력으로 고른 채널: 목록에 없으면 맨 앞에 배지를 추가하고 선택 */
  function addAndSelectChannel(channel, { restored = false } = {}) {
    const container = modalState.root.querySelector(".chzzk-tt-channel-badges");
    container.querySelector(".chzzk-tt-badges-empty")?.remove();
    if (!modalState.channels.has(channel.id)) {
      modalState.channels.set(channel.id, channel);
      // 되돌린 채널은 이미 목록에 저장됐다 (새로 고른 채널만 '+' 표시 · 등록할 때 저장)
      if (!restored) modalState.newChannelIds.add(channel.id);
      const { wrap, badge } = makeBadge(channel);
      if (!restored) badge.classList.add("is-new");
      container.prepend(wrap);
      placeBadge(wrap); // 고정한 채널 바로 뒤
      container.scrollTop = 0;
      refreshWeekStatus();
    }
    selectChannel(channel.id);
  }

  function selectChannel(channelId) {
    if (!modalState) return;
    modalState.pickedChannelId = channelId;
    modalState.root.querySelectorAll(".chzzk-tt-badge").forEach((b) => {
      b.classList.toggle("active", b.dataset.channelId === channelId);
    });
    showChannelMsg("");
    refreshSubmit();
  }

  function showChannelMsg(text, isError = false) {
    const msg = modalState.root.querySelector(".chzzk-tt-channel-msg");
    msg.textContent = text;
    msg.hidden = !text;
    msg.classList.toggle("error", isError);
  }

  // ----- 채널 이름 검색 / URL·ID 직접 입력 -----
  function setupChannelSearch(root) {
    const input = root.querySelector(".chzzk-tt-channel-input");

    attachChannelSearch(input, {
      anchor: root.querySelector(".chzzk-tt-search-slot"),
      search: searchViaBackground,
      // 등록하러 온 검색이라, 고른 주차에 이미 시간표가 있는 채널(중복 등록 방지)과
      // 목록에서 뺀 채널(고르면 되돌린다)을 알려 준다
      annotate: async (channels) => {
        const ids = channels.map((c) => c.id);
        const ws = getWeekRange(modalState.weekOffset).start;
        const [set, dir] = await Promise.all([
          weekTimetableChannels(ids, ws).catch(() => new Set()),
          getChannelDirectory(),
        ]);
        const hidden = new Set(dir.hidden);
        const label = `${weekName(modalState.weekOffset)} 시간표 있음`;
        const map = new Map();
        for (const id of ids) {
          const tags = [];
          if (hidden.has(id)) tags.push({ text: "목록에서 뺀 채널 · 고르면 되돌려요", kind: "hidden", title: "고르면 등록 창 목록에 다시 넣어요" });
          if (set.has(id)) tags.push({ text: label, kind: "week" });
          if (tags.length) map.set(id, tags);
        }
        return map;
      },
      onPick: (c) => pickFromSearch({ id: c.id, name: c.name, imageUrl: c.imageUrl }),
    });

    // URL·채널 ID는 Enter로 확인 (이름 검색어의 Enter는 검색 쪽이 먼저 처리한다)
    input.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const id = parseChannelRef(input.value.trim());
      if (!id) {
        showChannelMsg("채널 이름을 검색하거나 치지직 URL·채널 ID를 넣어 주세요.", true);
        return;
      }
      showChannelMsg("채널 확인 중…");
      const basic = await fetchChannelBasic(id);
      if (!modalState) return;
      if (!basic.found) {
        showChannelMsg("채널을 찾을 수 없어요. 주소를 다시 확인해 주세요.", true);
        return;
      }
      input.value = "";
      await pickFromSearch({ id, name: basic.name, imageUrl: basic.imageUrl });
    });
    input.addEventListener("input", () => showChannelMsg(""));
  }

  // ----- 주차별 시간표 유무 표시 -----
  async function refreshWeekStatus() {
    if (!modalState) return;
    const ws = getWeekRange(modalState.weekOffset).start;
    const badges = [...modalState.root.querySelectorAll(".chzzk-tt-badge")];
    const ids = badges.map((b) => b.dataset.channelId).filter(Boolean);
    if (ids.length === 0) return;

    const cached = weekStatusCache.get(weekStatusKey(ws, ids));
    if (!cached || Date.now() - cached.ts >= WEEK_STATUS_TTL_MS) {
      badges.forEach((b) => {
        b.classList.add("checking");
        b.classList.remove("has-timetable");
      });
    }
    const seq = ++modalState.weekSeq;
    let set = new Set();
    try {
      set = await weekTimetableChannels(ids, ws);
    } catch (e) {
      // 실패 시 표시 없이 진행
    }
    if (!modalState || seq !== modalState.weekSeq) return;
    modalState.weekSet = set;
    modalState.root.querySelectorAll(".chzzk-tt-badge").forEach((b) => {
      b.classList.remove("checking");
      b.classList.toggle("has-timetable", set.has(b.dataset.channelId));
    });
    refreshSubmit();
  }

  // ----- 주차 선택 (지난 2주 ~ 다음 주) -----
  const WEEK_MIN = -2;
  const WEEK_MAX = 1;

  function setupWeekNav(root) {
    root.querySelector(".chzzk-tt-week-prev").addEventListener("click", () => changeWeek(-1));
    root.querySelector(".chzzk-tt-week-next").addEventListener("click", () => changeWeek(1));
    renderWeekLabel();
  }

  function changeWeek(delta) {
    const next = modalState.weekOffset + delta;
    if (next < WEEK_MIN || next > WEEK_MAX) return;
    modalState.weekOffset = next;
    renderWeekLabel();
    refreshWeekStatus();
    refreshSubmit();
  }

  function renderWeekLabel() {
    const off = modalState.weekOffset;
    const w = getWeekRange(off);
    const label = modalState.root.querySelector(".chzzk-tt-week-label");
    label.replaceChildren(el("span", "chzzk-tt-week-name", weekName(off)), el("span", "chzzk-tt-week-range", w.label));
    label.classList.toggle("is-current", off === 0);
    modalState.root.querySelector(".chzzk-tt-week-prev").disabled = off <= WEEK_MIN;
    modalState.root.querySelector(".chzzk-tt-week-next").disabled = off >= WEEK_MAX;
  }

  /** 등록 버튼: 누르면 무슨 일이 생기는지 그대로 보여 준다 */
  function refreshSubmit() {
    if (!modalState) return;
    const submit = modalState.root.querySelector(".chzzk-tt-submit");
    const id = modalState.pickedChannelId;
    if (!id) {
      submit.disabled = true;
      submit.textContent = "채널을 골라 주세요";
      return;
    }
    const name = modalState.channels.get(id)?.name || id;
    submit.disabled = false;
    submit.textContent = `${name} · ${weekName(modalState.weekOffset)} 시간표로 등록`;
    submit.title = modalState.weekSet.has(id) ? "이 주에 이미 시간표가 있어요. 다른 버전으로 함께 등록돼요." : "";
  }

  // ----- 등록 -----
  async function onSubmit() {
    if (!modalState) return;
    const submit = modalState.root.querySelector(".chzzk-tt-submit");
    const errEl = modalState.root.querySelector(".chzzk-tt-error");
    const channelId = modalState.pickedChannelId;
    if (!channelId) {
      errEl.textContent = "채널을 골라 주세요.";
      return;
    }

    const w = getWeekRange(modalState.weekOffset);
    submit.disabled = true;
    submit.textContent = "등록 중…";
    errEl.textContent = "";

    try {
      const res = await chrome.runtime.sendMessage({
        action: "uploadExternal",
        channelId,
        imageUrl: modalState.imageUrl,
        weekStart: w.start,
        weekEnd: w.end,
      });

      if (!res || !res.success) {
        errEl.textContent = "등록하지 못했어요: " + (res?.error || "알 수 없는 오류");
        refreshSubmit();
        return;
      }

      markUploadedInCache(w.start, channelId);
      // 다음에도 바로 고를 수 있게 등록 창 채널 목록 앞쪽에 둔다 (검색으로 처음 고른 채널도 여기서 저장)
      await markChannelUsed(channelId);

      showToast("시간표를 등록했어요");
      closeModal();
    } catch (error) {
      errEl.textContent = "등록하지 못했어요: " + error.message;
      refreshSubmit();
    }
  }

  function showToast(text) {
    const toast = document.createElement("div");
    toast.id = "chzzk-tt-toast";
    toast.textContent = text;
    document.body.appendChild(toast);
    setTimeout(() => toast.classList.add("show"), 10);
    setTimeout(() => {
      toast.classList.remove("show");
      setTimeout(() => toast.remove(), 300);
    }, 2500);
  }
})();
