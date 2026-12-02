// 등록 창(외부 사이트 업로드)에 바로 보일 채널 목록.
//
// 사용자가 따로 관리하지 않아도 저절로 채워지고, 등록 창에서 ★로 고정하거나 ×로 뺀다.
//   auto   : 내가 시간표를 등록한 채널 (background가 Firestore에서 모은다, 최근에 등록한 순)
//   manual : 등록 창에서 검색해 등록했거나 ★로 고정한 채널 (아직 auto에 없을 수 있다)
//   pinned : ★로 고정한 채널 — 맨 앞, 고정한 순서대로
//   hidden : ×로 뺀 채널 — auto가 다시 채워도 보이지 않는다 (다시 등록하거나 고정하면 풀린다)
//   used   : { channelId: 마지막으로 등록 창에서 등록한 때 } — 고정 아닌 채널의 순서
// Firebase에 의존하지 않아 외부 사이트 content script에서도 안전하게 로드 가능.

const CHANNEL_DIRECTORY_KEY = 'channelDirectory';

function defaultDirectory() {
  return { auto: [], manual: [], pinned: [], hidden: [], used: {}, lastFetchedAt: 0 };
}

async function getChannelDirectory() {
  const result = await chrome.storage.local.get(CHANNEL_DIRECTORY_KEY);
  const stored = result[CHANNEL_DIRECTORY_KEY] || {};
  // 누락 필드 보정 (구버전 storage 호환)
  return { ...defaultDirectory(), ...stored };
}

async function setChannelDirectory(dir) {
  await chrome.storage.local.set({ [CHANNEL_DIRECTORY_KEY]: dir });
}

/**
 * 등록 창에 보일 채널: 고정한 채널(고정한 순) → 나머지(최근에 등록한 순). 뺀 채널은 제외.
 * @returns {Promise<Array<{id: string, pinned: boolean}>>}
 */
async function getQuickChannels() {
  const dir = await getChannelDirectory();
  const hidden = new Set(dir.hidden);
  const pinned = dir.pinned.filter((id) => !hidden.has(id));
  const pinnedSet = new Set(pinned);

  // 등록 창에서 쓴 때가 있으면 그 순서, 없으면 auto(최근 등록 순) → manual 순서
  const pool = [...new Set([...dir.manual, ...dir.auto])].filter((id) => !hidden.has(id) && !pinnedSet.has(id));
  const baseRank = new Map([...dir.auto, ...dir.manual].map((id, i) => [id, i]));
  pool.sort((a, b) => {
    const ua = dir.used[a] || 0;
    const ub = dir.used[b] || 0;
    if (ua !== ub) return ub - ua;
    return (baseRank.get(a) ?? 1e9) - (baseRank.get(b) ?? 1e9);
  });

  return [...pinned.map((id) => ({ id, pinned: true })), ...pool.map((id) => ({ id, pinned: false }))];
}

/** 이전 이름 — 채널 ID만 */
async function getAllDirectoryChannels() {
  return (await getQuickChannels()).map((c) => c.id);
}

/** 등록 창에서 이 채널로 등록했다 → 목록에 남기고 맨 앞쪽으로 */
async function markChannelUsed(channelId) {
  if (!channelId) return;
  const dir = await getChannelDirectory();
  dir.used = { ...dir.used, [channelId]: Date.now() };
  if (!dir.manual.includes(channelId) && !dir.auto.includes(channelId)) dir.manual.push(channelId);
  dir.hidden = dir.hidden.filter((c) => c !== channelId);
  await setChannelDirectory(dir);
}

/** ★ 고정 / 풀기. 고정하면 뺀 목록에서도 나온다 */
async function setChannelPinned(channelId, pinned) {
  if (!channelId) return;
  const dir = await getChannelDirectory();
  dir.pinned = dir.pinned.filter((c) => c !== channelId);
  if (pinned) {
    dir.pinned.push(channelId);
    if (!dir.manual.includes(channelId) && !dir.auto.includes(channelId)) dir.manual.push(channelId);
    dir.hidden = dir.hidden.filter((c) => c !== channelId);
  }
  await setChannelDirectory(dir);
}

/** × 목록에서 빼기 — auto가 다시 채워도 보이지 않게 hidden에 둔다 */
async function removeQuickChannel(channelId) {
  if (!channelId) return;
  const dir = await getChannelDirectory();
  dir.pinned = dir.pinned.filter((c) => c !== channelId);
  dir.manual = dir.manual.filter((c) => c !== channelId);
  if (!dir.hidden.includes(channelId)) dir.hidden.push(channelId);
  await setChannelDirectory(dir);
}

/** 뺀 채널을 목록에 되돌린다 — auto에 없는 채널(빼면서 manual에서도 지웠다)은 manual로 다시 넣는다 */
function restoreInto(dir, channelId) {
  dir.hidden = dir.hidden.filter((c) => c !== channelId);
  if (!dir.manual.includes(channelId) && !dir.auto.includes(channelId)) dir.manual.push(channelId);
}

/** 뺀 채널 하나 되돌리기 (설정 화면 · 등록 창 검색) */
async function restoreQuickChannel(channelId) {
  if (!channelId) return false;
  const dir = await getChannelDirectory();
  if (!dir.hidden.includes(channelId)) return false;
  restoreInto(dir, channelId);
  await setChannelDirectory(dir);
  return true;
}

/** 뺀 채널을 모두 되돌린다 (설정 화면) */
async function clearHiddenChannels() {
  const dir = await getChannelDirectory();
  if (dir.hidden.length === 0) return false;
  for (const id of [...dir.hidden]) restoreInto(dir, id);
  await setChannelDirectory(dir);
  return true;
}
