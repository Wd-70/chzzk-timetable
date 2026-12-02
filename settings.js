// 설정 페이지
//
// 화면 구성
//   치지직에서         — 라이브 화면 시간표 버튼 (팝업 아래 스위치와 같은 값)
//   다른 사이트에서 등록 — 기능 켜기(모든 사이트 권한), 등록 창 여는 방법(조합키 · 우클릭), 등록 창에 바로 보일 채널
//   관리자             — 이미지 직접 업로드 (FlareBridge 권한이 있는 관리자용 빌드에서만)
// 모든 설정은 바꾸는 즉시 chrome.storage.local에 저장하고 토스트로 알린다.
//
// 의존: channel-directory.js(채널 목록), channel-search.js(이름 검색 · resolveChannel · parseChannelInput),
//       utils.js(getChannelBasicInfo · getRelativeTime), image-host.js(직접 업로드 키)

const INJECT_KEY = "injectButtonEnabled";
const EXTERNAL_TOGGLE_KEY = "externalUploadEnabled";
const MODIFIERS_KEY = "externalUploadModifiers";
const SHORTCUT_ENABLED_KEY = "externalUploadShortcutEnabled";
const CONTEXT_MENU_ENABLED_KEY = "externalUploadContextMenuEnabled";
const DEFAULT_MODIFIERS = { alt: true, ctrl: false, shift: false };
const HOST_PATTERNS = ["https://*/*", "http://*/*"];
// image-host.js와 같은 키를 쓴다
const UPLOAD_KEY_STORAGE = "flarebridgeApiKey";
const UPLOAD_FOR_ALL_STORAGE = "directUploadForAll";
const MOD_LABELS = { ctrl: "Ctrl", alt: "Alt", shift: "Shift" };

const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;

document.addEventListener("DOMContentLoaded", async () => {
  $("versionLabel").textContent = `버전 ${chrome.runtime.getManifest().version}`;
  await Promise.all([initInjectToggle(), initExternal(), initMethods(), initDirectUpload()]);
  initChannels();
  await renderChannelLists();

  // 팝업 스위치나 등록 창(채널 추가)에서 바뀐 값도 바로 반영한다
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[INJECT_KEY]) $("injectToggle").checked = changes[INJECT_KEY].newValue !== false;
    if (changes[CHANNEL_DIRECTORY_KEY]) renderChannelLists();
  });
});

// ============================================================
// 공용
// ============================================================

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function icon(name) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "ic");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.appendChild(use);
  return svg;
}

let toastTimer = 0;
function toast(message, { error = false } = {}) {
  const el = $("toast");
  el.replaceChildren(icon(error ? "alert" : "check"), document.createTextNode(message));
  el.className = `toast ${error ? "err" : ""}`.trim();
  el.hidden = false;
  // 같은 토스트를 다시 띄울 때도 애니메이션이 다시 돌게
  el.style.animation = "none";
  void el.offsetWidth;
  el.style.animation = "";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), error ? 3600 : 1800);
}

const saved = () => toast("저장했어요");

// ============================================================
// 치지직에서 — 라이브 화면 시간표 버튼
// ============================================================

async function initInjectToggle() {
  const toggle = $("injectToggle");
  const stored = await store.get(INJECT_KEY);
  toggle.checked = stored[INJECT_KEY] !== false; // 기본 켜짐
  toggle.addEventListener("change", async () => {
    await store.set({ [INJECT_KEY]: toggle.checked });
    toast(toggle.checked ? "라이브 화면에 시간표 버튼을 보여 줄게요" : "라이브 화면의 시간표 버튼을 숨겼어요");
  });
}

// ============================================================
// 다른 사이트에서 등록 — 켜기 (모든 사이트 권한)
// ============================================================

async function initExternal() {
  const toggle = $("externalToggle");
  const stored = await store.get(EXTERNAL_TOGGLE_KEY);
  const enabled = !!stored[EXTERNAL_TOGGLE_KEY];

  // 권한을 크롬 설정에서 직접 회수했을 수도 있어 실제 권한과 맞춘다
  const hasPermission = await chrome.permissions.contains({ origins: HOST_PATTERNS });
  const effective = enabled && hasPermission;
  if (enabled !== effective) await store.set({ [EXTERNAL_TOGGLE_KEY]: effective });

  toggle.checked = effective;
  applyExternalState(effective);
  toggle.addEventListener("change", onExternalChange);
}

async function onExternalChange(e) {
  const toggle = e.target;
  const wantOn = toggle.checked;
  toggle.disabled = true;
  try {
    if (wantOn) {
      const granted = await chrome.permissions.request({ origins: HOST_PATTERNS });
      if (!granted) {
        toggle.checked = false;
        applyExternalState(false, "권한을 허용하지 않아 켜지 못했어요.");
        return;
      }
      const res = await chrome.runtime.sendMessage({ action: "registerExternalUpload" });
      if (!res?.ok) {
        await chrome.permissions.remove({ origins: HOST_PATTERNS }).catch(() => {});
        toggle.checked = false;
        applyExternalState(false, `켜지 못했어요: ${res?.error || "알 수 없는 오류"}`);
        return;
      }
      await store.set({ [EXTERNAL_TOGGLE_KEY]: true });
      applyExternalState(true);
      toast("켰어요. 새로 여는 페이지부터 쓸 수 있어요");
    } else {
      await chrome.runtime.sendMessage({ action: "unregisterExternalUpload" });
      await chrome.permissions.remove({ origins: HOST_PATTERNS }).catch(() => {});
      await store.set({ [EXTERNAL_TOGGLE_KEY]: false });
      applyExternalState(false);
      toast("껐어요. 모든 사이트 권한도 돌려줬어요");
    }
  } finally {
    toggle.disabled = false;
  }
}

/** 켜면 세부 설정을 펼치고, 끄면 접는다 (접힌 동안은 키보드로도 닿지 않게 inert) */
function applyExternalState(on, errorMessage = "") {
  $("externalCard").classList.toggle("is-on", on);
  $("externalBody").inert = !on;
  const status = $("externalStatus");
  if (errorMessage) {
    status.className = "status err";
    status.textContent = errorMessage;
  } else if (on) {
    status.className = "status ok";
    status.textContent = "켜져 있어요 — 이미 열려 있던 탭은 새로 고침한 뒤부터 쓸 수 있어요.";
  } else {
    status.className = "status";
    status.textContent = ""; // 꺼진 건 스위치로 보인다 (세부 설정은 켜면 나타난다)
  }
}

// ============================================================
// 등록 창 여는 방법 — 조합키 + 클릭 / 우클릭 메뉴
// ============================================================

let mods = { ...DEFAULT_MODIFIERS };

async function initMethods() {
  const stored = await store.get([SHORTCUT_ENABLED_KEY, CONTEXT_MENU_ENABLED_KEY, MODIFIERS_KEY]);
  const shortcut = $("shortcutToggle");
  const ctx = $("contextMenuToggle");
  shortcut.checked = stored[SHORTCUT_ENABLED_KEY] !== false; // 기본 켜짐
  ctx.checked = stored[CONTEXT_MENU_ENABLED_KEY] !== false;
  mods = { ...DEFAULT_MODIFIERS, ...(stored[MODIFIERS_KEY] || {}) };

  const onTrigger = async (changed) => {
    // 둘 다 끄면 등록 창을 열 방법이 없다
    if (!shortcut.checked && !ctx.checked) {
      changed.checked = true;
      toast("둘 중 하나는 켜 두어야 등록 창을 열 수 있어요", { error: true });
      return;
    }
    await store.set({ [SHORTCUT_ENABLED_KEY]: shortcut.checked, [CONTEXT_MENU_ENABLED_KEY]: ctx.checked });
    renderMethods();
    saved();
  };
  shortcut.addEventListener("change", () => onTrigger(shortcut));
  ctx.addEventListener("change", () => onTrigger(ctx));

  document.querySelectorAll("#keysRow .key[data-mod]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const key = btn.dataset.mod;
      const next = { ...mods, [key]: !mods[key] };
      if (!next.alt && !next.ctrl && !next.shift) {
        toast("조합키는 하나 이상 골라야 해요", { error: true });
        return;
      }
      mods = next;
      await store.set({ [MODIFIERS_KEY]: mods });
      renderMethods();
      saved();
    });
  });

  renderMethods();
}

/** 고른 조합키를 사람이 읽는 글자로 (Ctrl + Alt + Shift 순) */
function comboText() {
  return ["ctrl", "alt", "shift"].filter((k) => mods[k]).map((k) => MOD_LABELS[k]).join(" + ");
}

function renderMethods() {
  const shortcutOn = $("shortcutToggle").checked;
  const ctxOn = $("contextMenuToggle").checked;
  const combo = comboText();

  document.querySelectorAll("#keysRow .key[data-mod]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(!!mods[btn.dataset.mod]));
  });
  $("keysRow").classList.toggle("is-off", !shortcutOn);
  $("shortcutDesc").textContent = shortcutOn
    ? `${combo}를 누른 채 이미지를 클릭하면 등록 창이 열려요.`
    : "꺼져 있어요.";

  // 사용 순서 2단계: 켜 둔 방법을 그대로 보여 준다
  const ways = [];
  if (shortcutOn) ways.push(`${combo} + 클릭`);
  if (ctxOn) ways.push("우클릭 메뉴");
  $("stepTrigger").textContent = ways.join(" 또는 ");

  // 이미지가 링크일 때 브라우저 동작과 겹친다
  const clash = [];
  if (mods.ctrl) clash.push("Ctrl + 클릭은 새 탭 열기");
  if (mods.shift) clash.push("Shift + 클릭은 새 창 열기");
  const warn = $("modWarning");
  warn.hidden = !shortcutOn || clash.length === 0;
  warn.textContent = clash.length ? `이미지에 링크가 걸려 있으면 ${clash.join(", ")}와 겹칠 수 있어요.` : "";
}

// ============================================================
// 등록 창에 바로 보일 채널 (channel-directory.js)
// ============================================================

let channelSearch = null;

function initChannels() {
  const input = $("addChannelInput");

  channelSearch = attachChannelSearch(input, {
    anchor: $("addSearchSlot"),
    size: 6,
    onPick: (c) => addChannel(c.id, c.name),
    disabledReason: (c) => (currentListed.has(c.id) ? "이미 있어요" : null),
  });

  input.addEventListener("input", () => setAddMessage(""));
  // 검색어가 아닌 주소 · ID의 Enter는 여기서 (검색어 Enter는 channel-search가 먼저 가져간다)
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addFromInput();
    }
  });
  $("addChannelBtn").addEventListener("click", addFromInput);
  $("refreshAuto").addEventListener("click", onRefreshAuto);
  $("restoreAllHidden").addEventListener("click", async () => {
    await clearHiddenChannels();
    await renderChannelLists();
    toast("숨긴 채널을 모두 다시 보이게 했어요");
  });
}

function setAddMessage(text, kind = "") {
  const el = $("addMessage");
  el.textContent = text;
  el.className = `field-msg ${kind}`.trim();
  el.hidden = !text;
}

async function addFromInput() {
  const input = $("addChannelInput");
  const raw = input.value.trim();
  if (!raw) {
    input.focus();
    return;
  }
  if (/^https?:\/\//i.test(raw) && !raw.includes("chzzk.naver.com")) {
    channelSearch.close();
    setAddMessage("치지직 채널 주소가 아니에요. chzzk.naver.com 주소나 채널 이름을 넣어 주세요.", "err");
    return;
  }
  if (channelSearch.isSearching()) {
    if (!channelSearch.pickBest()) setAddMessage("검색 결과에서 채널을 골라 주세요.");
    return;
  }
  const id = parseChannelInput(raw);
  if (!id) {
    setAddMessage("채널 이름, 치지직 주소, 또는 32자리 채널 ID를 넣어 주세요.", "err");
    return;
  }
  setAddMessage("채널을 확인하는 중…");
  const channel = await resolveChannel(id);
  if (!channel) {
    setAddMessage("그런 채널을 찾지 못했어요. 주소나 ID를 다시 확인해 주세요.", "err");
    return;
  }
  input.value = "";
  await addChannel(channel.id, channel.name);
}

let lastAdded = null;

async function addChannel(id, name = "") {
  const added = await addManualChannel(id);
  if (!added) {
    setAddMessage(`${name || "이 채널"}은(는) 이미 직접 추가한 채널에 있어요.`);
    return;
  }
  setAddMessage("");
  lastAdded = id;
  await renderChannelLists();
  toast(`${name || "채널"}을(를) 추가했어요`);
}

let currentListed = new Set();

async function renderChannelLists() {
  const dir = await getChannelDirectory();
  const hidden = new Set(dir.hidden);
  const manual = dir.manual;
  const manualSet = new Set(manual);
  // 직접 추가한 채널은 위에서 보여 주므로 아래 자동 목록에서는 뺀다
  const auto = dir.auto.filter((id) => !hidden.has(id) && !manualSet.has(id));
  currentListed = new Set([...manual, ...auto]);
  channelSearch?.refresh();

  $("manualCount").textContent = manual.length ? String(manual.length) : "";
  $("autoCount").textContent = auto.length ? String(auto.length) : "";

  renderChips($("manualList"), manual, {
    empty: "아직 없어요. 위 검색칸에서 자주 등록하는 채널을 추가해 보세요.",
    action: (id) =>
      h(
        "button",
        {
          type: "button",
          class: "chip-action danger",
          title: "목록에서 빼기",
          "aria-label": "목록에서 빼기",
          onclick: async () => {
            await removeManualChannel(id);
            await renderChannelLists();
            toast("목록에서 뺐어요");
          },
        },
        icon("x")
      ),
  });

  renderChips($("autoList"), auto, {
    empty: dir.auto.length ? "모두 숨겼어요." : "아직 등록한 시간표가 없어요.",
    action: (id) =>
      h(
        "button",
        {
          type: "button",
          class: "chip-action",
          title: "숨기기 — 다시 불러와도 보이지 않아요",
          "aria-label": "숨기기",
          onclick: async () => {
            await hideAutoChannel(id);
            await renderChannelLists();
            toast("숨겼어요. 아래 ‘숨긴 채널’에서 다시 보이게 할 수 있어요");
          },
        },
        icon("eye-off")
      ),
  });

  $("autoSub").textContent = dir.lastFetchedAt
    ? `시간표를 등록하면 자동으로 채워져요 · 마지막으로 불러온 때 ${getRelativeTime(new Date(dir.lastFetchedAt))}`
    : "시간표를 등록하면 자동으로 채워져요. 필요 없는 채널은 숨길 수 있어요.";

  const hiddenSection = $("hiddenSection");
  hiddenSection.hidden = dir.hidden.length === 0;
  $("hiddenCount").textContent = String(dir.hidden.length);
  renderChips($("hiddenList"), dir.hidden, {
    empty: "",
    action: (id) =>
      h(
        "button",
        {
          type: "button",
          class: "chip-action text",
          onclick: async () => {
            await unhideChannel(id);
            await renderChannelLists();
            toast("다시 보이게 했어요");
          },
        },
        "다시 보이기"
      ),
  });
}

function renderChips(container, ids, { empty, action }) {
  if (!ids.length) {
    container.replaceChildren(empty ? h("div", { class: "empty" }, empty) : "");
    return;
  }
  container.replaceChildren(
    ...ids.map((id) => {
      const img = h("img", { alt: "" });
      const link = h("a", { href: `https://chzzk.naver.com/${id}`, target: "_blank", rel: "noopener", title: id }, "…");
      const chip = h(
        "span",
        { class: `chip ${id === lastAdded ? "is-new" : ""}`.trim() },
        h("span", { class: "chip-avatar" }, img),
        h("span", { class: "chip-name" }, link),
        action(id)
      );
      getChannelBasicInfo(id).then((basic) => {
        if (basic.imageUrl) img.src = basic.imageUrl;
        link.textContent = basic.name || id;
      });
      return chip;
    })
  );
}

async function onRefreshAuto() {
  const btn = $("refreshAuto");
  btn.disabled = true;
  btn.classList.add("is-busy");
  try {
    await chrome.runtime.sendMessage({ action: "refreshUploadedChannels" });
    await renderChannelLists();
    toast("내가 등록한 채널을 다시 불러왔어요");
  } catch (error) {
    toast("불러오지 못했어요. 잠시 뒤 다시 해 주세요", { error: true });
  } finally {
    btn.disabled = false;
    btn.classList.remove("is-busy");
  }
}

// ============================================================
// 관리자 — 이미지 직접 업로드 (FlareBridge API 키)
// ============================================================

async function initDirectUpload() {
  // 배포판(FlareBridge 권한 없음)에서는 보여 주지 않는다
  if (!isImageHostSupported()) return;
  $("uploadSection").hidden = false;

  const keyInput = $("uploadApiKeyInput");
  const allToggle = $("uploadForAllToggle");
  const stored = await store.get([UPLOAD_KEY_STORAGE, UPLOAD_FOR_ALL_STORAGE]);
  allToggle.checked = stored[UPLOAD_FOR_ALL_STORAGE] === true;
  await renderUploadKey(!!stored[UPLOAD_KEY_STORAGE]);

  const save = async () => {
    const value = keyInput.value.trim();
    if (!value) {
      keyInput.focus();
      return;
    }
    await store.set({ [UPLOAD_KEY_STORAGE]: value });
    keyInput.value = "";
    await renderUploadKey(true);
    toast("입력한 키를 저장했어요");
  };
  $("saveUploadKeyBtn").addEventListener("click", save);
  keyInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") save();
  });
  $("resetUploadKeyBtn").addEventListener("click", async () => {
    await store.remove(UPLOAD_KEY_STORAGE);
    await renderUploadKey(false);
    toast("기본 키로 되돌렸어요");
  });
  allToggle.addEventListener("change", async () => {
    await store.set({ [UPLOAD_FOR_ALL_STORAGE]: allToggle.checked });
    saved();
  });
}

/** 지금 어떤 키가 쓰이는지 (저장된 키 원문은 다시 보여 주지 않는다) */
async function renderUploadKey(hasOverride) {
  const status = $("uploadKeyStatus");
  const effective = await getImageHostApiKey();
  $("resetUploadKeyBtn").hidden = !hasOverride;
  if (hasOverride) {
    status.className = "pill ok";
    status.textContent = "입력한 키 사용 중";
  } else if (effective) {
    status.className = "pill ok";
    status.textContent = "기본 키 사용 중";
  } else {
    status.className = "pill err";
    status.textContent = "키 없음 — 입력해야 업로드할 수 있어요";
  }
}
