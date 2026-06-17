// 외부 사이트에서 Alt+Click으로 이미지를 시간표에 업로드
// - 이미지 요소(<img>)와 background-image 둘 다 지원
// - 모달은 document.body에 fixed로 띄움 (외부 사이트 stacking context와 무관하게 최상단)
// - Firebase SDK 없이 background로 메시지만 송신

(function () {
  if (window.__chzzkExternalUploadLoaded) return;
  window.__chzzkExternalUploadLoaded = true;

  const ROOT_ID = "chzzk-tt-upload-root";

  // ----- 주차 계산 (utils.js와 동일 규칙, 외부 페이지라 별도 인라인) -----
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
    return {
      start: fmtCompact(monday),
      end: fmtCompact(sunday),
      label: `${monday.getMonth() + 1}/${monday.getDate()} ~ ${sunday.getMonth() + 1}/${sunday.getDate()}`,
    };
  }

  function parseChannelInput(raw) {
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
    if (/^[a-zA-Z0-9]{8,}$/.test(raw)) return raw;
    return null;
  }

  // 외부 사이트의 CSP connect-src에 막히지 않도록 background를 거쳐 조회
  async function fetchChannelBasic(channelId) {
    try {
      const res = await chrome.runtime.sendMessage({
        action: "fetchChannelBasic",
        channelId,
      });
      if (res && res.id) return res;
    } catch (e) {
      // 무시
    }
    return { id: channelId, name: channelId, imageUrl: null, found: false };
  }

  // 외부 사이트 CSP가 외부 도메인 이미지를 막아도 표시되도록 background로 우회.
  async function applyImageViaBackground(imgEl, url) {
    if (!url || !imgEl) return;
    try {
      const res = await chrome.runtime.sendMessage({
        action: "fetchImageDataUrl",
        url,
      });
      if (res && res.dataUrl) imgEl.src = res.dataUrl;
    } catch (e) {
      // 무시 — 회색 배경 그대로
    }
  }

  const isTopFrame = window.top === window.self;

  // ----- modifier + shortcut 활성화 설정 -----
  const DEFAULT_MODIFIERS = { alt: true, ctrl: false, shift: false };
  let activeModifiers = { ...DEFAULT_MODIFIERS };
  let shortcutEnabled = true;

  chrome.storage.local
    .get(["externalUploadModifiers", "externalUploadShortcutEnabled"])
    .then((res) => {
      if (res.externalUploadModifiers) {
        activeModifiers = { ...DEFAULT_MODIFIERS, ...res.externalUploadModifiers };
      }
      if (res.externalUploadShortcutEnabled === false) {
        shortcutEnabled = false;
      }
    });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.externalUploadModifiers) {
      const next = changes.externalUploadModifiers.newValue;
      if (next) activeModifiers = { ...DEFAULT_MODIFIERS, ...next };
    }
    if (changes.externalUploadShortcutEnabled) {
      shortcutEnabled = changes.externalUploadShortcutEnabled.newValue !== false;
    }
  });

  function matchesModifier(e) {
    return (
      e.altKey === activeModifiers.alt &&
      e.ctrlKey === activeModifiers.ctrl &&
      e.shiftKey === activeModifiers.shift
    );
  }

  // ----- 클릭 캡처 -----
  document.addEventListener(
    "click",
    (e) => {
      if (!shortcutEnabled) return;
      if (!matchesModifier(e)) return;
      const imageUrl = pickImageUrl(e.target);
      if (!imageUrl) return;
      e.preventDefault();
      e.stopPropagation();
      if (isTopFrame) {
        openModal(imageUrl);
      } else {
        // iframe 안에서 잡힌 클릭은 top frame으로 라우팅 (모달이 iframe에 갇히는 것 방지)
        chrome.runtime.sendMessage({ action: "openExternalUploadModal", imageUrl });
      }
    },
    true // capture phase — 외부 사이트의 다른 click handler가 stopPropagation해도 잡힘
  );

  // top frame에서 background로부터 라우팅된 메시지 수신
  if (isTopFrame) {
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.action === "showUploadModal" && message.imageUrl) {
        openModal(message.imageUrl);
      }
    });
  }

  function pickImageUrl(el) {
    if (!el) return null;
    if (el.tagName === "IMG" && el.src) return el.src;
    // background-image 가진 가장 가까운 요소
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
  // 모달을 다시 열어도 유지되도록 모듈 스코프에 둠 (콘텐츠 스크립트 = 페이지 세션 동안 생존).
  // key: `${weekStart}::${정렬된 채널ID목록}` → { set: Set<channelId>, ts }
  const WEEK_STATUS_TTL_MS = 5 * 60 * 1000;
  const weekStatusCache = new Map();

  function weekStatusKey(ws, ids) {
    return ws + "::" + [...ids].sort().join(",");
  }

  // 업로드 성공 시 해당 주차 캐시에 채널을 즉시 반영 (재오픈 시 바로 ✓)
  function markUploadedInCache(weekStart, channelId) {
    for (const [key, val] of weekStatusCache) {
      if (key.startsWith(weekStart + "::")) val.set.add(channelId);
    }
  }

  // ----- 모달 -----
  let modalState = null;

  function openModal(imageUrl) {
    closeModal();

    const root = document.createElement("div");
    root.id = ROOT_ID;
    root.innerHTML = `
      <div class="chzzk-tt-backdrop"></div>
      <div class="chzzk-tt-modal" role="dialog" aria-modal="true">
        <header class="chzzk-tt-header">
          <span class="chzzk-tt-brand">치지직 시간표</span>
          <button class="chzzk-tt-close" aria-label="닫기">×</button>
        </header>
        <div class="chzzk-tt-body">
          <div class="chzzk-tt-preview">
            <img alt="시간표 미리보기" />
          </div>
          <div class="chzzk-tt-form">
            <label class="chzzk-tt-label">채널 선택</label>
            <div class="chzzk-tt-channel-badges"></div>
            <div class="chzzk-tt-selected"></div>

            <div class="chzzk-tt-or">또는 직접 입력</div>
            <div class="chzzk-tt-channel-input-row">
              <input class="chzzk-tt-channel-input" type="text" placeholder="치지직 URL 또는 채널 ID" />
              <button class="chzzk-tt-channel-confirm" type="button">선택</button>
            </div>
            <div class="chzzk-tt-channel-preview"></div>

            <label class="chzzk-tt-label">주차 선택</label>
            <div class="chzzk-tt-week-nav">
              <button class="chzzk-tt-week-prev" type="button" aria-label="이전 주">◀</button>
              <span class="chzzk-tt-week-label"></span>
              <button class="chzzk-tt-week-next" type="button" aria-label="다음 주">▶</button>
            </div>

            <div class="chzzk-tt-error"></div>
            <button class="chzzk-tt-submit" disabled>등록하기</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(root);

    const previewImg = root.querySelector(".chzzk-tt-preview img");
    previewImg.src = imageUrl;

    modalState = {
      root,
      imageUrl,
      pickedChannelId: null,
      manualChannelId: null,
      weekOffset: 0,
      // 직접 입력 미리보기 중복 렌더 방지용 (배지 클릭 시 초기화됨)
      manualPreviewId: null,
      // 주차별 조회 레이스 방지 토큰 (캐시는 모듈 스코프 weekStatusCache 사용)
      weekStatus: { seq: 0 },
    };

    root.querySelector(".chzzk-tt-close").addEventListener("click", closeModal);
    root.querySelector(".chzzk-tt-backdrop").addEventListener("click", closeModal);
    root.querySelector(".chzzk-tt-submit").addEventListener("click", onSubmit);
    setupChannelInput(root);
    setupWeekNav(root);
    populateChannels(root);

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

  // ----- 채널 목록 채우기 (프로필 배지) -----
  async function populateChannels(root) {
    const container = root.querySelector(".chzzk-tt-channel-badges");
    const channelIds = await getAllDirectoryChannels();

    container.innerHTML = "";
    if (channelIds.length === 0) {
      const empty = document.createElement("div");
      empty.className = "chzzk-tt-badges-empty";
      empty.textContent = "등록된 채널이 없습니다 — 아래에서 직접 입력하세요";
      container.appendChild(empty);
      return;
    }

    for (const id of channelIds) {
      const badge = document.createElement("button");
      badge.type = "button";
      badge.className = "chzzk-tt-badge";
      badge.dataset.channelId = id;
      badge.title = id;

      const img = document.createElement("img");
      img.alt = "";
      badge.appendChild(img);

      // 해당 주차에 시간표가 있으면 표시할 체크 마커
      const check = document.createElement("span");
      check.className = "chzzk-tt-badge-check";
      check.textContent = "✓";
      badge.appendChild(check);

      // 시간표 유무 조회 중 표시할 스피너 (없음/로딩 구분용)
      const spin = document.createElement("span");
      spin.className = "chzzk-tt-badge-spin";
      badge.appendChild(spin);

      badge.addEventListener("click", () => selectBadge(id));
      container.appendChild(badge);

      fetchChannelBasic(id).then((basic) => {
        const name = basic.name || id;
        badge.title = name;
        badge.dataset.name = name;
        applyImageViaBackground(img, basic.imageUrl);
        // 이미 선택된 배지라면 선택 표시도 이름으로 갱신
        if (modalState && modalState.pickedChannelId === id) {
          updateSelectedDisplay(name);
        }
      });
    }

    // 배지가 모두 생성된 뒤 현재 주차 기준 시간표 유무 표시
    refreshWeekStatus();
  }

  function updateSelectedDisplay(name) {
    if (!modalState) return;
    const el = modalState.root.querySelector(".chzzk-tt-selected");
    if (!el) return;
    if (name) {
      el.textContent = `선택된 채널: ${name}`;
      el.style.display = "block";
    } else {
      el.textContent = "";
      el.style.display = "none";
    }
  }

  // ----- 주차별 시간표 유무 마킹 -----
  async function refreshWeekStatus() {
    if (!modalState) return;
    const ws = getWeekRange(modalState.weekOffset).start;
    const badges = [...modalState.root.querySelectorAll(".chzzk-tt-badge")];
    const ids = badges.map((b) => b.dataset.channelId).filter(Boolean);
    if (ids.length === 0) return;

    // 캐시 히트(TTL 이내) → 즉시 반영 (깜빡임 없음)
    const key = weekStatusKey(ws, ids);
    const cached = weekStatusCache.get(key);
    if (cached && Date.now() - cached.ts < WEEK_STATUS_TTL_MS) {
      applyWeekMarks(cached.set);
      return;
    }

    // 캐시 미스/만료 → 조회 중 표시(스피너)로 전환. "없음"과 구분됨.
    setWeekLoading();
    const seq = ++modalState.weekStatus.seq;
    try {
      const res = await chrome.runtime.sendMessage({
        action: "getWeekTimetableChannels",
        channelIds: ids,
        weekStart: ws,
      });
      // 모달이 닫혔거나 더 최신 요청이 있으면 무시
      if (!modalState || seq !== modalState.weekStatus.seq) return;
      const set = new Set((res && res.channels) || []);
      weekStatusCache.set(key, { set, ts: Date.now() });
      applyWeekMarks(set);
    } catch (e) {
      // 실패 시 로딩 표시만 해제 (마커 없이 진행)
      if (modalState && seq === modalState.weekStatus.seq) applyWeekMarks(new Set());
    }
  }

  // 조회 중: 모든 배지에 스피너 표시, 기존 체크는 숨김
  function setWeekLoading() {
    if (!modalState) return;
    modalState.root.querySelectorAll(".chzzk-tt-badge").forEach((b) => {
      b.classList.add("checking");
      b.classList.remove("has-timetable");
    });
  }

  function applyWeekMarks(channelSet) {
    if (!modalState) return;
    modalState.root.querySelectorAll(".chzzk-tt-badge").forEach((b) => {
      b.classList.remove("checking");
      b.classList.toggle("has-timetable", channelSet.has(b.dataset.channelId));
    });
  }

  function selectBadge(channelId) {
    modalState.pickedChannelId = channelId;
    // 직접 입력 확정만 해제 (입력해 둔 텍스트는 유지)
    const previewEl = modalState.root.querySelector(".chzzk-tt-channel-preview");
    previewEl.innerHTML = "";
    previewEl.className = "chzzk-tt-channel-preview";
    modalState.root
      .querySelector(".chzzk-tt-channel-input-row")
      .classList.remove("confirmed");
    modalState.manualChannelId = null;
    modalState.manualPreviewId = null;
    // active 배지 표시
    let selectedName = channelId;
    modalState.root.querySelectorAll(".chzzk-tt-badge").forEach((b) => {
      const isSel = b.dataset.channelId === channelId;
      b.classList.toggle("active", isSel);
      if (isSel) selectedName = b.dataset.name || channelId;
    });
    updateSelectedDisplay(selectedName);
    refreshSubmit();
  }

  // ----- 직접 입력 (명시적 "선택" 버튼으로 확정) -----
  function setupChannelInput(root) {
    const input = root.querySelector(".chzzk-tt-channel-input");
    const confirmBtn = root.querySelector(".chzzk-tt-channel-confirm");
    const previewEl = root.querySelector(".chzzk-tt-channel-preview");
    const inputRow = root.querySelector(".chzzk-tt-channel-input-row");

    // 입력이 바뀌면 이전 확정을 무효화 (다시 "선택"을 눌러야 등록 가능)
    input.addEventListener("input", () => {
      if (modalState.manualChannelId || modalState.manualPreviewId) {
        modalState.manualChannelId = null;
        modalState.manualPreviewId = null;
        inputRow.classList.remove("confirmed");
        previewEl.innerHTML = "";
        previewEl.className = "chzzk-tt-channel-preview";
        refreshSubmit();
      }
    });

    confirmBtn.addEventListener("click", () => confirmManualChannel());
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        confirmManualChannel();
      }
    });
  }

  async function confirmManualChannel() {
    const root = modalState.root;
    const input = root.querySelector(".chzzk-tt-channel-input");
    const previewEl = root.querySelector(".chzzk-tt-channel-preview");
    const inputRow = root.querySelector(".chzzk-tt-channel-input-row");

    const id = parseChannelInput(input.value.trim());

    // 형식이 올바르지 않음
    if (!id) {
      modalState.manualChannelId = null;
      modalState.manualPreviewId = null;
      inputRow.classList.remove("confirmed");
      previewEl.className = "chzzk-tt-channel-preview error";
      previewEl.textContent = "올바른 치지직 URL 또는 채널 ID가 아닙니다.";
      refreshSubmit();
      return;
    }

    // 직접 입력을 의도적으로 선택 → 배지 선택 해제
    root.querySelectorAll(".chzzk-tt-badge").forEach((b) => b.classList.remove("active"));
    modalState.pickedChannelId = null;
    updateSelectedDisplay(null);

    // 조회 중에는 일단 미확정 상태
    modalState.manualChannelId = null;
    modalState.manualPreviewId = id;
    inputRow.classList.remove("confirmed");
    previewEl.className = "chzzk-tt-channel-preview";
    previewEl.textContent = "채널 확인 중…";
    refreshSubmit();

    const basic = await fetchChannelBasic(id);
    // 그새 입력이 바뀌었거나 모달이 닫힘 → 무시
    if (!modalState || modalState.manualPreviewId !== id) return;

    if (!basic.found) {
      // 존재하지 않는 채널
      modalState.manualChannelId = null;
      inputRow.classList.remove("confirmed");
      previewEl.className = "chzzk-tt-channel-preview error";
      previewEl.textContent = "채널 정보를 확인할 수 없습니다. ID를 다시 확인해주세요.";
      refreshSubmit();
      return;
    }

    // 확인됨 → 채널명 표시 + 등록 활성화
    modalState.manualChannelId = id;
    inputRow.classList.add("confirmed");
    previewEl.className = "chzzk-tt-channel-preview ok";
    previewEl.innerHTML = "";
    const img = document.createElement("img");
    const span = document.createElement("span");
    span.textContent = basic.name;
    previewEl.appendChild(img);
    previewEl.appendChild(span);
    applyImageViaBackground(img, basic.imageUrl);
    refreshSubmit();
  }

  // ----- 주차 선택 (지난 2주 ~ 다음 주, 좌우 화살표) -----
  const WEEK_MIN = -2;
  const WEEK_MAX = 1;

  function setupWeekNav(root) {
    const prevBtn = root.querySelector(".chzzk-tt-week-prev");
    const nextBtn = root.querySelector(".chzzk-tt-week-next");
    prevBtn.addEventListener("click", () => changeWeek(-1));
    nextBtn.addEventListener("click", () => changeWeek(1));
    renderWeekLabel();
  }

  function changeWeek(delta) {
    const next = modalState.weekOffset + delta;
    if (next < WEEK_MIN || next > WEEK_MAX) return;
    modalState.weekOffset = next;
    renderWeekLabel();
    refreshWeekStatus();
  }

  function renderWeekLabel() {
    const off = modalState.weekOffset;
    const w = getWeekRange(off);
    let prefix;
    if (off === 0) prefix = "이번 주";
    else if (off === 1) prefix = "다음 주";
    else if (off === -1) prefix = "지난 주";
    else if (off > 0) prefix = `${off}주 후`;
    else prefix = `${Math.abs(off)}주 전`;

    const labelEl = modalState.root.querySelector(".chzzk-tt-week-label");
    labelEl.innerHTML = `<span class="chzzk-tt-week-name">${prefix}</span><span class="chzzk-tt-week-range">${w.label}</span>`;

    const prevBtn = modalState.root.querySelector(".chzzk-tt-week-prev");
    const nextBtn = modalState.root.querySelector(".chzzk-tt-week-next");
    prevBtn.disabled = off <= WEEK_MIN;
    nextBtn.disabled = off >= WEEK_MAX;
  }

  function refreshSubmit() {
    const submit = modalState.root.querySelector(".chzzk-tt-submit");
    const has = modalState.pickedChannelId || modalState.manualChannelId;
    submit.disabled = !has;
  }

  // ----- 등록 -----
  async function onSubmit() {
    if (!modalState) return;
    const submit = modalState.root.querySelector(".chzzk-tt-submit");
    const errEl = modalState.root.querySelector(".chzzk-tt-error");

    const channelId = modalState.pickedChannelId || modalState.manualChannelId;
    if (!channelId) {
      errEl.textContent = "채널을 선택하거나 입력해주세요.";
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
        errEl.textContent = "등록 실패: " + (res?.error || "알 수 없는 오류");
        submit.disabled = false;
        submit.textContent = "등록하기";
        return;
      }

      // 방금 업로드한 채널을 해당 주차 캐시에 즉시 반영 (재오픈 시 바로 ✓)
      markUploadedInCache(w.start, channelId);

      // 직접 입력으로 추가한 채널은 디렉토리에 누적
      if (modalState.manualChannelId) {
        await addManualChannel(modalState.manualChannelId);
      }

      showToast("시간표가 등록되었습니다");
      closeModal();
    } catch (error) {
      errEl.textContent = "등록 실패: " + error.message;
      submit.disabled = false;
      submit.textContent = "등록하기";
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
