// ============================================================
// 이미지 호스팅 클라이언트 (FlareBridge)
//
// 파일/클립보드 이미지를 FlareBridge에 업로드하고 CDN URL(deliveryUrl)을 얻는다.
// 시간표 등록은 기존과 동일하게 "이미지 URL"을 저장하므로, 이 모듈은 그 URL을
// 만들어 주는 역할만 한다. Firestore 스키마는 바뀌지 않는다.
//
// API 키는 `image-host-config.js`(git 제외)에 두고, 설정 페이지에서 입력한 값이
// 있으면 그쪽을 우선한다. `firebase-config.js`와 동일한 방식.
//
// 호출 위치: 확장 페이지(popup/settings)에서 직접 fetch한다.
// host_permissions에 FlareBridge 호스트가 있으면 확장 페이지는 CORS 제약을 받지
// 않는다. content script에서는 차단되므로 그쪽에서 쓰려면 background 경유가 필요.
// ============================================================

const IMAGE_HOST_ENDPOINT = "https://flarebridge.vercel.app/api/images";

/** FlareBridge API 키에 바인딩된 스코프. 이 값과 다르면 서버가 403을 준다. */
const IMAGE_HOST_PROJECT_ID = "chzzk-timetable";

/** 서버(validation.ts)와 동일한 제약 — 업로드 전에 걸러 빠르게 실패시킨다. */
const IMAGE_HOST_MAX_BYTES = 10 * 1024 * 1024;

// SVG는 서버에서도 거부한다 (스크립트 삽입 가능).
const IMAGE_HOST_ALLOWED_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
]);

const IMAGE_HOST_KEY_STORAGE = "flarebridgeApiKey";
const IMAGE_HOST_ALLOW_ALL_STORAGE = "directUploadForAll";

/**
 * 업로드에 쓸 API 키를 가져온다.
 *
 * 우선순위:
 *   1. 설정 페이지에서 직접 입력한 키 (chrome.storage.local)
 *   2. `image-host-config.js`의 기본 키 (firebase-config.js와 같은 방식으로
 *      git 추적에서 제외된다)
 *
 * 일반 사용자에게 개방할 때 키 조달 방식을 바꾸려면 이 함수만 고치면 된다.
 * 호출부는 그대로 둔다.
 */
async function getImageHostApiKey() {
  const stored = await chrome.storage.local.get(IMAGE_HOST_KEY_STORAGE);
  const override = (stored[IMAGE_HOST_KEY_STORAGE] || "").trim();
  if (override) return override;

  // 설정 파일이 없을 수도 있으므로 typeof로 확인한다 (ReferenceError 방지)
  if (typeof IMAGE_HOST_DEFAULT_API_KEY === "string") {
    const fallback = IMAGE_HOST_DEFAULT_API_KEY.trim();
    if (fallback && fallback !== "YOUR_FLAREBRIDGE_API_KEY") return fallback;
  }
  return null;
}

/**
 * 직접 업로드 UI를 보여줄지 판단한다.
 *
 * 기본은 관리자 전용. 설정에서 `directUploadForAll`을 켜면 일반 사용자에게도
 * 노출된다(키가 공용으로 제공될 때를 대비한 스위치).
 */
/**
 * 이 빌드가 이미지 호스팅(FlareBridge)을 쓸 수 있는가.
 * 관리자용 로컬 빌드만 매니페스트에 FlareBridge 호스트 권한이 있고,
 * 스토어 배포판은 create-zip.ps1이 패키징할 때 권한과 API 키를 뺀다.
 * 배포판에서는 키가 필요한 기능(직접 업로드, 업로드 이미지 정리)을 모두 숨긴다.
 */
function isImageHostSupported() {
  try {
    const perms = chrome.runtime.getManifest().host_permissions || [];
    return perms.some((p) => p.startsWith('https://flarebridge.vercel.app/'));
  } catch {
    return false;
  }
}

async function isDirectUploadAvailable(isAdminUser) {
  if (!isImageHostSupported()) return false;
  if (isAdminUser) return true;
  const stored = await chrome.storage.local.get(IMAGE_HOST_ALLOW_ALL_STORAGE);
  return stored[IMAGE_HOST_ALLOW_ALL_STORAGE] === true;
}

/**
 * 이미 사용자용 문구인 오류를 만든다. 호출부에서 `error.imageHost`를 보고
 * `getFriendlyErrorMessage`의 "오류가 발생했습니다:" 접두사를 붙이지 않는다.
 */
function imageHostError(message) {
  const error = new Error(message);
  error.imageHost = true;
  return error;
}

/** 업로드 전 로컬 검증. 통과하면 null, 실패하면 사용자에게 보여줄 메시지. */
function validateImageBlob(blob) {
  if (!blob || typeof blob.size !== "number") {
    return "이미지를 읽을 수 없습니다.";
  }
  if (blob.size === 0) {
    return "빈 파일은 업로드할 수 없습니다.";
  }
  if (blob.size > IMAGE_HOST_MAX_BYTES) {
    const mb = (blob.size / 1024 / 1024).toFixed(1);
    return `파일이 너무 큽니다 (${mb}MB). 최대 10MB까지 업로드할 수 있습니다.`;
  }
  if (!IMAGE_HOST_ALLOWED_MIMES.has(blob.type)) {
    const label = blob.type || "알 수 없는 형식";
    return `지원하지 않는 형식입니다 (${label}). PNG, JPEG, WebP, GIF만 가능합니다.`;
  }
  return null;
}

/** 클립보드/드롭 이미지처럼 이름이 없는 blob에 확장자 있는 파일명을 만들어 준다. */
function buildImageFileName(blob, fallbackBase = "timetable") {
  if (blob.name) return blob.name;
  const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg");
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T]/g, "")
    .slice(0, 14);
  return `${fallbackBase}-${stamp}.${ext}`;
}

/**
 * 이미지를 FlareBridge에 업로드하고 CDN URL을 반환한다.
 *
 * @param {Blob|File} blob 업로드할 이미지
 * @param {object} [options]
 * @param {string} [options.folderPath] 저장 폴더 (기본: 채널별 정리를 위해 "/")
 * @param {string} [options.fileName] 파일명 (없으면 자동 생성)
 * @returns {Promise<string>} deliveryUrl
 */
async function uploadImageToHost(blob, options = {}) {
  const validationError = validateImageBlob(blob);
  if (validationError) throw imageHostError(validationError);

  const apiKey = await getImageHostApiKey();
  if (!apiKey) {
    throw imageHostError(
      "이미지 업로드 API 키가 설정되지 않았습니다. 설정 페이지에서 키를 입력해주세요."
    );
  }

  const formData = new FormData();
  formData.append("file", blob, buildImageFileName(blob, options.fileName));
  formData.append("projectId", IMAGE_HOST_PROJECT_ID);
  formData.append("folderPath", options.folderPath || "/");

  let res;
  try {
    // Content-Type은 지정하지 않는다 — FormData가 boundary와 함께 자동으로 넣는다.
    res = await fetch(IMAGE_HOST_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: formData,
    });
  } catch (error) {
    console.error("이미지 업로드 요청 실패:", error);
    throw imageHostError("이미지 서버에 연결하지 못했습니다. 네트워크를 확인해주세요.");
  }

  if (!res.ok) {
    throw imageHostError(await describeUploadFailure(res));
  }

  const image = await res.json().catch(() => null);
  if (!image || !image.deliveryUrl) {
    throw imageHostError("이미지 서버 응답이 올바르지 않습니다.");
  }
  return image.deliveryUrl;
}

/** 실패 응답을 사용자용 메시지로 바꾼다. */
async function describeUploadFailure(res) {
  const body = await res.json().catch(() => null);
  const serverMessage = body && body.error ? body.error : null;

  switch (res.status) {
    case 400:
      return serverMessage || "이미지 형식이나 크기가 올바르지 않습니다.";
    case 401:
      return "이미지 업로드 API 키가 유효하지 않습니다. 설정 페이지에서 키를 확인해주세요.";
    case 403:
      return "이 API 키에는 업로드 권한이 없습니다. 설정 페이지에서 키를 확인해주세요.";
    case 413:
      return "파일이 너무 커서 서버가 거부했습니다. 10MB 이하로 줄여주세요.";
    case 429: {
      const retry = res.headers.get("Retry-After");
      const wait = retry ? `${retry}초 후` : "잠시 후";
      return `업로드 요청이 너무 잦습니다. ${wait} 다시 시도해주세요.`;
    }
    case 500:
      return serverMessage || "이미지 서버에 오류가 발생했습니다.";
    default:
      return serverMessage || `이미지 업로드에 실패했습니다 (HTTP ${res.status}).`;
  }
}

// ============================================================
// 업로드한 이미지 삭제
//
// 시간표를 "영구 삭제"할 때만 호출한다. 소프트 삭제(r=true)는 복구 가능해야
// 하므로 이미지를 건드리지 않는다.
//
// FlareBridge의 DELETE는 휴지통으로 이동시킨다. 실수로 지워도 FlareBridge
// 대시보드에서 복원할 수 있다.
// ============================================================

const IMAGE_HOST_CDN_HOST = "imagedelivery.net";

/** 우리가 업로드해서 호스팅 중인 이미지 URL인지. 외부 URL이면 삭제 대상이 아니다. */
function isHostedImageUrl(url) {
  try {
    return new URL(url).hostname === IMAGE_HOST_CDN_HOST;
  } catch {
    return false;
  }
}

/**
 * deliveryUrl에서 Cloudflare 이미지 ID를 뽑는다.
 * https://imagedelivery.net/<account_hash>/<imageId>/<variant>
 */
function extractHostedImageId(url) {
  try {
    const segments = new URL(url).pathname.split("/").filter(Boolean);
    return segments[1] || null;
  } catch {
    return null;
  }
}

// 대량 삭제 시 목록 조회를 반복하지 않도록 짧게 캐시한다.
let hostedImageIndex = null;
let hostedImageIndexAt = 0;
const HOSTED_INDEX_TTL_MS = 60 * 1000;

/** imageId → FlareBridge 문서 _id 맵을 만든다. */
async function getHostedImageIndex(apiKey) {
  if (hostedImageIndex && Date.now() - hostedImageIndexAt < HOSTED_INDEX_TTL_MS) {
    return hostedImageIndex;
  }

  const url = `${IMAGE_HOST_ENDPOINT}?projectId=${encodeURIComponent(IMAGE_HOST_PROJECT_ID)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!res.ok) {
    throw imageHostError(await describeUploadFailure(res));
  }

  // 응답은 배열이 아니라 { images, subfolders } 객체다
  const body = await res.json().catch(() => null);
  const images = (body && body.images) || [];

  hostedImageIndex = new Map(images.map((img) => [img.imageId, img._id]));
  hostedImageIndexAt = Date.now();
  return hostedImageIndex;
}

/** 목록 캐시를 비운다 (업로드/삭제 후 최신 목록이 필요할 때). */
function clearHostedImageIndex() {
  hostedImageIndex = null;
  hostedImageIndexAt = 0;
}

/**
 * 시간표 이미지 URL에 해당하는 호스팅 이미지를 삭제한다(휴지통으로 이동).
 *
 * 외부 URL이거나 이미 삭제된 이미지면 아무 일도 하지 않고 skipped를 반환한다.
 * 시간표 삭제 자체를 막지 않도록, 호출부에서 실패를 치명적으로 다루지 않는다.
 *
 * @returns {Promise<{deleted: boolean, skipped?: string}>}
 */
async function deleteHostedImageByUrl(imageUrl) {
  if (!isHostedImageUrl(imageUrl)) {
    return { deleted: false, skipped: "외부 URL" };
  }

  const imageId = extractHostedImageId(imageUrl);
  if (!imageId) return { deleted: false, skipped: "이미지 ID를 찾을 수 없음" };

  const apiKey = await getImageHostApiKey();
  if (!apiKey) {
    throw imageHostError("이미지 업로드 API 키가 설정되지 않아 이미지를 삭제할 수 없습니다.");
  }

  const index = await getHostedImageIndex(apiKey);
  const documentId = index.get(imageId);
  // 목록에 없으면 이미 삭제(휴지통 이동)된 것으로 본다
  if (!documentId) return { deleted: false, skipped: "이미 삭제됨" };

  const res = await fetch(`${IMAGE_HOST_ENDPOINT}/${documentId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) {
    throw imageHostError(await describeUploadFailure(res));
  }

  index.delete(imageId);
  return { deleted: true };
}

/**
 * 클립보드 이벤트에서 이미지 blob을 꺼낸다. 이미지가 없으면 null.
 * 텍스트만 붙여넣은 경우 null을 반환해 기존 URL 붙여넣기 동작을 방해하지 않는다.
 */
function extractImageFromClipboard(clipboardData) {
  if (!clipboardData) return null;

  // files가 채워지는 경우(탐색기에서 복사 등)를 먼저 확인
  for (const file of clipboardData.files || []) {
    if (file.type.startsWith("image/")) return file;
  }

  // 캡처 도구/브라우저 이미지 복사는 items로 들어온다
  for (const item of clipboardData.items || []) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  return null;
}
