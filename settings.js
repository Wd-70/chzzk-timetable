// 설정 페이지 메인 로직

const EXTERNAL_TOGGLE_KEY = "externalUploadEnabled";
const MODIFIERS_KEY = "externalUploadModifiers";
const SHORTCUT_ENABLED_KEY = "externalUploadShortcutEnabled";
const CONTEXT_MENU_ENABLED_KEY = "externalUploadContextMenuEnabled";
const DEFAULT_MODIFIERS = { alt: true, ctrl: false, shift: false };
const HOST_PATTERNS = ["https://*/*", "http://*/*"];
// image-host.js와 같은 키를 쓴다
const UPLOAD_KEY_STORAGE = "flarebridgeApiKey";
const UPLOAD_FOR_ALL_STORAGE = "directUploadForAll";

let previewChannelId = null;

document.addEventListener("DOMContentLoaded", async () => {
  await initToggle();
  await initTriggers();
  await initModifiers();
  await initDirectUpload();
  await renderChannelLists();
  setupChannelAdd();
  document.getElementById("refreshAuto").addEventListener("click", onRefreshAuto);
  document.getElementById("restoreAllHidden").addEventListener("click", async () => {
    await clearHiddenChannels();
    await renderChannelLists();
  });
});

// ============================================================
// 이미지 직접 업로드 (FlareBridge API 키)
// ============================================================

async function initDirectUpload() {
  // 배포판(FlareBridge 권한 없음)에서는 키 입력 카드를 보여 주지 않는다
  if (!isImageHostSupported()) {
    document.getElementById("uploadSection").style.display = "none";
    return;
  }
  const keyInput = document.getElementById("uploadApiKeyInput");
  const saveBtn = document.getElementById("saveUploadKeyBtn");
  const allToggle = document.getElementById("uploadForAllToggle");

  const stored = await chrome.storage.local.get([
    UPLOAD_KEY_STORAGE,
    UPLOAD_FOR_ALL_STORAGE,
  ]);

  // 저장된 키 원문은 되돌려 보여주지 않고 어떤 키가 쓰이는지만 알린다
  await refreshUploadKeyStatus(!!stored[UPLOAD_KEY_STORAGE], keyInput);

  allToggle.checked = stored[UPLOAD_FOR_ALL_STORAGE] === true;

  saveBtn.addEventListener("click", async () => {
    const value = keyInput.value.trim();

    if (!value) {
      await chrome.storage.local.remove(UPLOAD_KEY_STORAGE);
      await refreshUploadKeyStatus(false, keyInput);
      return;
    }

    await chrome.storage.local.set({ [UPLOAD_KEY_STORAGE]: value });
    keyInput.value = "";
    await refreshUploadKeyStatus(true, keyInput);
  });

  allToggle.addEventListener("change", async () => {
    await chrome.storage.local.set({
      [UPLOAD_FOR_ALL_STORAGE]: allToggle.checked,
    });
  });
}

/**
 * 실제로 어떤 키가 쓰이는지 표시한다.
 * 직접 입력한 키 > image-host-config.js의 기본 키 > 없음
 */
async function refreshUploadKeyStatus(hasOverride, keyInput) {
  const effectiveKey = await getImageHostApiKey();

  if (hasOverride) {
    keyInput.placeholder = "입력한 키 사용 중 (변경하려면 새 키 입력)";
    setUploadKeyStatus("✅ 직접 입력한 API 키를 사용합니다.", "ok");
    return;
  }

  keyInput.placeholder = "기본 키 사용 중 (바꾸려면 새 키 입력)";
  if (effectiveKey) {
    setUploadKeyStatus("✅ 내장된 기본 API 키를 사용합니다.", "ok");
  } else {
    setUploadKeyStatus(
      "사용 가능한 API 키가 없습니다. 키를 입력해야 직접 업로드를 쓸 수 있습니다.",
      "err"
    );
  }
}

function setUploadKeyStatus(message, kind) {
  const el = document.getElementById("uploadKeyStatus");
  if (!el) return;
  el.textContent = message;
  el.className = kind ? `status-line ${kind}` : "status-line";
}

// ============================================================
// 트리거 (단축키 / 우클릭) ON/OFF
// ============================================================

async function initTriggers() {
  const stored = await chrome.storage.local.get([
    SHORTCUT_ENABLED_KEY,
    CONTEXT_MENU_ENABLED_KEY,
  ]);
  const shortcutEl = document.getElementById("shortcutToggle");
  const ctxEl = document.getElementById("contextMenuToggle");

  // 기본값 true (저장 안 되어 있으면 켜짐)
  shortcutEl.checked = stored[SHORTCUT_ENABLED_KEY] !== false;
  ctxEl.checked = stored[CONTEXT_MENU_ENABLED_KEY] !== false;

  applyShortcutSectionState(shortcutEl.checked);

  const warnEl = document.getElementById("triggerWarning");

  const onChange = async (target) => {
    // 둘 다 OFF 방지
    if (!shortcutEl.checked && !ctxEl.checked) {
      warnEl.textContent = "적어도 한 가지 방법은 켜져 있어야 합니다.";
      target.checked = true;
      return;
    }
    warnEl.textContent = "";
    await chrome.storage.local.set({
      [SHORTCUT_ENABLED_KEY]: shortcutEl.checked,
      [CONTEXT_MENU_ENABLED_KEY]: ctxEl.checked,
    });
    applyShortcutSectionState(shortcutEl.checked);
  };

  shortcutEl.addEventListener("change", (e) => onChange(e.target));
  ctxEl.addEventListener("change", (e) => onChange(e.target));
}

function applyShortcutSectionState(enabled) {
  const section = document.getElementById("shortcutSection");
  section.style.opacity = enabled ? "" : "0.45";
  section.style.pointerEvents = enabled ? "" : "none";
  const hint = document.getElementById("shortcutHint");
  if (hint) {
    hint.textContent = enabled
      ? "설정한 조합키를 누른 채로 이미지를 클릭"
      : "꺼져 있음";
  }
}

// ============================================================
// 단축키 modifier 설정
// ============================================================

async function initModifiers() {
  const stored = await chrome.storage.local.get(MODIFIERS_KEY);
  const mods = { ...DEFAULT_MODIFIERS, ...(stored[MODIFIERS_KEY] || {}) };

  const altEl = document.getElementById("modAlt");
  const ctrlEl = document.getElementById("modCtrl");
  const shiftEl = document.getElementById("modShift");

  altEl.checked = mods.alt;
  ctrlEl.checked = mods.ctrl;
  shiftEl.checked = mods.shift;

  const onChange = async () => {
    const next = {
      alt: altEl.checked,
      ctrl: ctrlEl.checked,
      shift: shiftEl.checked,
    };
    const warnEl = document.getElementById("modWarning");
    if (!next.alt && !next.ctrl && !next.shift) {
      warnEl.textContent = "최소 한 개 이상의 조합키를 선택해야 합니다. 마지막 선택을 유지합니다.";
      // 이전 상태로 되돌림
      const prev = (await chrome.storage.local.get(MODIFIERS_KEY))[MODIFIERS_KEY] || DEFAULT_MODIFIERS;
      altEl.checked = prev.alt;
      ctrlEl.checked = prev.ctrl;
      shiftEl.checked = prev.shift;
      return;
    }
    warnEl.textContent =
      next.ctrl || next.shift
        ? "Ctrl/Shift+클릭은 브라우저의 새 탭/창 열기와 겹칠 수 있습니다."
        : "";
    await chrome.storage.local.set({ [MODIFIERS_KEY]: next });
  };

  altEl.addEventListener("change", onChange);
  ctrlEl.addEventListener("change", onChange);
  shiftEl.addEventListener("change", onChange);
  // 초기 안내
  if (mods.ctrl || mods.shift) {
    document.getElementById("modWarning").textContent =
      "Ctrl/Shift+클릭은 브라우저의 새 탭/창 열기와 겹칠 수 있습니다.";
  }
}

// ============================================================
// 토글 (외부 사이트 업로드 권한)
// ============================================================

async function initToggle() {
  const toggle = document.getElementById("externalToggle");
  const stored = await chrome.storage.local.get(EXTERNAL_TOGGLE_KEY);
  const enabled = !!stored[EXTERNAL_TOGGLE_KEY];

  // 현재 권한 상태와 storage 동기화 (수동으로 권한 회수했을 수도 있음)
  const hasPermission = await chrome.permissions.contains({ origins: HOST_PATTERNS });
  const effective = enabled && hasPermission;
  if (enabled !== effective) {
    await chrome.storage.local.set({ [EXTERNAL_TOGGLE_KEY]: effective });
  }

  toggle.checked = effective;
  updateToggleStatus(effective);

  toggle.addEventListener("change", onToggleChange);
}

async function onToggleChange(e) {
  const toggle = e.target;
  const wantOn = toggle.checked;
  toggle.disabled = true;

  try {
    if (wantOn) {
      const granted = await chrome.permissions.request({ origins: HOST_PATTERNS });
      if (!granted) {
        toggle.checked = false;
        updateToggleStatus(false, "권한이 거부되었습니다.");
        return;
      }
      const res = await chrome.runtime.sendMessage({ action: "registerExternalUpload" });
      if (!res || !res.ok) {
        await chrome.permissions.remove({ origins: HOST_PATTERNS }).catch(() => {});
        toggle.checked = false;
        updateToggleStatus(false, "스크립트 등록 실패: " + (res?.error || "unknown"));
        return;
      }
      await chrome.storage.local.set({ [EXTERNAL_TOGGLE_KEY]: true });
      updateToggleStatus(true);
    } else {
      await chrome.runtime.sendMessage({ action: "unregisterExternalUpload" });
      await chrome.permissions.remove({ origins: HOST_PATTERNS }).catch(() => {});
      await chrome.storage.local.set({ [EXTERNAL_TOGGLE_KEY]: false });
      updateToggleStatus(false);
    }
  } finally {
    toggle.disabled = false;
  }
}

function updateToggleStatus(enabled, errorMsg) {
  const el = document.getElementById("toggleStatus");
  if (errorMsg) {
    el.className = "status-line err";
    el.textContent = errorMsg;
  } else if (enabled) {
    el.className = "status-line ok";
    el.textContent = "● 활성화됨 — 외부 사이트에서 Alt+클릭으로 이미지 등록 가능합니다.";
  } else {
    el.className = "status-line";
    el.textContent = "비활성화됨";
  }
}

// ============================================================
// 채널 디렉토리 표시
// ============================================================

async function renderChannelLists() {
  const dir = await getChannelDirectory();
  const hiddenSet = new Set(dir.hidden);
  const visibleAuto = dir.auto.filter((id) => !hiddenSet.has(id));

  renderList("manualList", dir.manual, {
    emptyText: "아직 수동 추가한 채널이 없습니다.",
    actionLabel: "제거",
    actionTitle: "수동 목록에서 제거",
    onAction: async (id) => {
      await removeManualChannel(id);
      await renderChannelLists();
    },
  });

  renderList("autoList", visibleAuto, {
    emptyText: dir.auto.length === 0
      ? "아직 업로드한 시간표가 없습니다."
      : "표시할 채널이 없습니다 (모두 감춰짐).",
    actionLabel: "×",
    actionTitle: "감춤 (자동 새로고침에도 보이지 않음)",
    onAction: async (id) => {
      await hideAutoChannel(id);
      await renderChannelLists();
    },
  });

  // 감춘 채널 섹션은 있을 때만 표시
  const hiddenSection = document.getElementById("hiddenSection");
  const hiddenCountEl = document.getElementById("hiddenCount");
  if (dir.hidden.length === 0) {
    hiddenSection.style.display = "none";
  } else {
    hiddenSection.style.display = "block";
    hiddenCountEl.textContent = `(${dir.hidden.length})`;
    renderList("hiddenList", dir.hidden, {
      emptyText: "",
      actionLabel: "복원",
      actionTitle: "다시 표시",
      onAction: async (id) => {
        await unhideChannel(id);
        await renderChannelLists();
      },
    });
  }
}

function renderList(containerId, channelIds, options) {
  const container = document.getElementById(containerId);
  container.innerHTML = "";

  if (channelIds.length === 0) {
    if (options.emptyText) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = options.emptyText;
      container.appendChild(empty);
    }
    return;
  }

  for (const channelId of channelIds) {
    const card = document.createElement("div");
    card.className = "channel-card";

    const img = document.createElement("img");
    img.alt = "";
    card.appendChild(img);

    const info = document.createElement("div");
    info.className = "info";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = channelId;
    const idEl = document.createElement("div");
    idEl.className = "id";
    idEl.textContent = channelId;
    info.appendChild(name);
    info.appendChild(idEl);
    card.appendChild(info);

    if (options.onAction) {
      const btn = document.createElement("button");
      btn.className = "remove-btn";
      btn.title = options.actionTitle || "";
      btn.textContent = options.actionLabel || "×";
      btn.addEventListener("click", () => options.onAction(channelId));
      card.appendChild(btn);
    }

    container.appendChild(card);

    getChannelBasicInfo(channelId).then((basic) => {
      if (basic.imageUrl) img.src = basic.imageUrl;
      name.textContent = basic.name || channelId;
    });
  }
}

async function onRefreshAuto() {
  const btn = document.getElementById("refreshAuto");
  btn.disabled = true;
  const original = btn.textContent;
  btn.textContent = "새로고침 중…";
  try {
    await chrome.runtime.sendMessage({ action: "refreshUploadedChannels" });
    await renderChannelLists();
  } finally {
    btn.disabled = false;
    btn.textContent = original;
  }
}

// ============================================================
// 채널 추가 (URL/ID 입력 + 미리보기)
// ============================================================

function setupChannelAdd() {
  const input = document.getElementById("addChannelInput");
  const btn = document.getElementById("addChannelBtn");
  const errEl = document.getElementById("addError");

  let debounceTimer = null;
  input.addEventListener("input", () => {
    errEl.textContent = "";
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(updatePreview, 250);
  });

  btn.addEventListener("click", async () => {
    errEl.textContent = "";
    const id = parseChannelInput(input.value.trim());
    if (!id) {
      errEl.textContent = "치지직 URL 또는 32자 채널 ID를 입력해주세요.";
      return;
    }
    const added = await addManualChannel(id);
    if (!added) {
      errEl.textContent = "이미 추가된 채널입니다.";
      return;
    }
    input.value = "";
    document.getElementById("addPreview").innerHTML = "";
    previewChannelId = null;
    await renderChannelLists();
  });
}

function parseChannelInput(raw) {
  if (!raw) return null;
  // URL이면 extractChannelId 사용
  if (raw.includes("chzzk.naver.com")) {
    return extractChannelId(raw);
  }
  // 영숫자 ID — 치지직 채널 ID는 32자 hex가 일반적이지만 길이 검증은 느슨하게
  if (/^[a-zA-Z0-9]{8,}$/.test(raw)) return raw;
  return null;
}

async function updatePreview() {
  const input = document.getElementById("addChannelInput");
  const previewEl = document.getElementById("addPreview");
  const id = parseChannelInput(input.value.trim());

  if (!id) {
    previewEl.innerHTML = "";
    previewChannelId = null;
    return;
  }
  if (id === previewChannelId) return;
  previewChannelId = id;

  previewEl.innerHTML = '<span class="muted">로딩 중…</span>';
  const basic = await getChannelBasicInfo(id);
  if (previewChannelId !== id) return; // race

  previewEl.innerHTML = "";
  const img = document.createElement("img");
  if (basic.imageUrl) img.src = basic.imageUrl;
  const name = document.createElement("div");
  name.innerHTML = `<strong>${escapeHtml(basic.name || id)}</strong> <span class="muted">${escapeHtml(id)}</span>`;
  previewEl.appendChild(img);
  previewEl.appendChild(name);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}
