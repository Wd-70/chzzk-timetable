// 외부 사이트 업로드 기능을 위한 채널 디렉토리 관리.
// auto: Firestore에서 가져온 내 업로드 이력 채널.
// manual: 사용자가 settings 또는 외부 업로드 모달에서 직접 추가한 채널.
// Firebase에 의존하지 않아 외부 사이트 content script에서도 안전하게 로드 가능.

const CHANNEL_DIRECTORY_KEY = 'channelDirectory';

function defaultDirectory() {
  return { auto: [], manual: [], hidden: [], lastFetchedAt: 0 };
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

// 외부 모달 등에서 사용. manual 우선 + auto, hidden은 제외.
async function getAllDirectoryChannels() {
  const dir = await getChannelDirectory();
  const hidden = new Set(dir.hidden);
  const set = new Set();
  for (const id of [...dir.manual, ...dir.auto]) {
    if (!hidden.has(id)) set.add(id);
  }
  return Array.from(set);
}

async function addManualChannel(channelId) {
  if (!channelId) return false;
  const dir = await getChannelDirectory();
  if (dir.manual.includes(channelId)) return false;
  dir.manual.push(channelId);
  // 수동 추가 시 hidden에서 자동 해제
  dir.hidden = dir.hidden.filter(c => c !== channelId);
  await setChannelDirectory(dir);
  return true;
}

async function removeManualChannel(channelId) {
  const dir = await getChannelDirectory();
  const before = dir.manual.length;
  dir.manual = dir.manual.filter(c => c !== channelId);
  if (dir.manual.length === before) return false;
  await setChannelDirectory(dir);
  return true;
}

async function setAutoChannels(channelIds) {
  const dir = await getChannelDirectory();
  dir.auto = Array.from(new Set(channelIds));
  dir.lastFetchedAt = Date.now();
  await setChannelDirectory(dir);
}

// 자동 목록의 채널을 감춤 (Firestore 이력은 그대로지만 UI/모달에 안 나옴)
async function hideAutoChannel(channelId) {
  const dir = await getChannelDirectory();
  if (dir.hidden.includes(channelId)) return false;
  dir.hidden.push(channelId);
  await setChannelDirectory(dir);
  return true;
}

async function unhideChannel(channelId) {
  const dir = await getChannelDirectory();
  const before = dir.hidden.length;
  dir.hidden = dir.hidden.filter(c => c !== channelId);
  if (dir.hidden.length === before) return false;
  await setChannelDirectory(dir);
  return true;
}

async function clearHiddenChannels() {
  const dir = await getChannelDirectory();
  if (dir.hidden.length === 0) return false;
  dir.hidden = [];
  await setChannelDirectory(dir);
  return true;
}
