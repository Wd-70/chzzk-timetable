// 설정 페이지
//
// 화면 구성
//   치지직에서         — 라이브 화면 시간표 버튼 (팝업 아래 스위치와 같은 값)
//   다른 사이트에서 등록 — 기능 켜기(모든 사이트 권한), 등록 창 여는 방법(조합키 · 우클릭), 등록 창 채널 목록 안내
//   관리자             — 이미지 직접 업로드 (FlareBridge 권한이 있는 관리자용 빌드에서만)
// 모든 설정은 바꾸는 즉시 chrome.storage.local에 저장하고 토스트로 알린다.
//
// 의존: channel-directory.js(등록 창 채널 목록), image-host.js(직접 업로드 키)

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
// 등록 창의 채널 목록 — 고정 · 빼기는 등록 창에서. 여기서는 뺀 채널을 펼쳐 보고 되돌린다
// ============================================================

function initChannels() {
  $("restoreAllHidden").addEventListener("click", async () => {
    await clearHiddenChannels();
    await renderChannelLists();
    toast("뺀 채널을 모두 되돌렸어요");
  });
}

async function renderChannelLists() {
  const dir = await getChannelDirectory();
  const section = $("hiddenSection");
  section.hidden = dir.hidden.length === 0;
  if (section.hidden) section.open = false;
  $("hiddenCount").textContent = String(dir.hidden.length);
  $("restoreAllHidden").hidden = dir.hidden.length < 2; // 하나뿐이면 그 줄의 되돌리기로 충분

  // 새로 뺀 채널이 위로
  $("hiddenList").replaceChildren(...[...dir.hidden].reverse().map(hiddenItem));
}

function hiddenItem(id) {
  const img = h("img", { alt: "" });
  const name = h("a", { class: "hidden-name", href: `https://chzzk.naver.com/${id}`, target: "_blank", rel: "noopener", title: id }, "…");
  const item = h(
    "li",
    { class: "hidden-item" },
    h("span", { class: "hidden-avatar" }, img),
    name,
    h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet btn-sm",
        onclick: async () => {
          item.classList.add("is-leaving");
          await restoreQuickChannel(id);
          await renderChannelLists();
          toast("되돌렸어요. 등록 창 목록에 다시 보여요");
        },
      },
      "되돌리기"
    )
  );
  getChannelBasicInfo(id).then((basic) => {
    if (basic.imageUrl) img.src = basic.imageUrl;
    name.textContent = basic.name || id;
  });
  return item;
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
