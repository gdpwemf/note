import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.4/firebase-app.js";
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  getDocs,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.4/firebase-firestore.js";

/* =========================
   Firebase
========================= */
const firebaseConfig = {
  apiKey: "AIzaSyAgfsw3WUL3-K_4nebyVv5gixYu1CZZWRg",
  authDomain: "note-95060.firebaseapp.com",
  projectId: "note-95060",
  storageBucket: "note-95060.firebasestorage.app",
  messagingSenderId: "650039573006",
  appId: "1:650039573006:web:1f318dd4d1ad525b3e1a5f",
  measurementId: "G-9BH2QWB5SX"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

/* =========================
   Cloudinary
========================= */
const CLOUDINARY_CLOUD_NAME = "dsslzuyhz";
const CLOUDINARY_UPLOAD_PRESET = "noteboard_unsigned";

console.log("Cloudinary config:", {
  cloudName: CLOUDINARY_CLOUD_NAME,
  uploadPreset: CLOUDINARY_UPLOAD_PRESET
});

/* =========================
   UI refs
========================= */
const canvasWrap = document.querySelector(".canvas-wrap");
const workspace = document.getElementById("workspace");
const contextMenu = document.getElementById("contextMenu");
const syncState = document.getElementById("syncState");

const fontStyle = document.getElementById("fontStyle");
const fontSize = document.getElementById("fontSize");
const backgroundColor = document.getElementById("backgroundColor");

const pinBtn = document.getElementById("pinBtn");
const deleteBtn = document.getElementById("deleteBtn");

const boardNameInput = document.getElementById("boardNameInput");
const loadBoardBtn = document.getElementById("loadBoardBtn");
const newBoardBtn = document.getElementById("newBoardBtn");

const searchBtn = document.getElementById("searchBtn");
const searchResults = document.getElementById("searchResults");

let currentElement = null;
let unsubscribeBoard = null;
let currentBoardName = "";

/* =========================
   Infinite board state
========================= */
let boardWidth = 3000;
let boardHeight = 2000;

const BOARD_STEP = 1200;
const BOARD_PAD = 240;

/* =========================
   Helpers
========================= */
function genId() {
  return "item_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
}

function normalizeBoardName(name) {
  return (name || "")
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[\/\\.#$\[\]]/g, "_");
}

function getBoardName() {
  return normalizeBoardName((boardNameInput?.value || "").trim());
}

function setBoardName(name) {
  const norm = normalizeBoardName(name);
  currentBoardName = norm;
  if (boardNameInput) boardNameInput.value = norm;
  location.hash = norm;
}

function ensureMeta(el, type) {
  if (!el.dataset.id) el.dataset.id = genId();
  el.dataset.type = type;
  if (el.dataset.pinned == null) el.dataset.pinned = "false";
  if (el.dataset.uploading == null) el.dataset.uploading = "false";
}

function clearSelection() {
  workspace?.querySelectorAll(".note, .frame-box, .ink-wrap, .file-card").forEach((el) => {
    el.classList.remove("selected");
  });
}

function selectElement(el) {
  clearSelection();
  el.classList.add("selected");
  currentElement = el;

  if (backgroundColor) backgroundColor.value = el.style.backgroundColor || "#ffff00";

  const ta = el.querySelector("textarea");
  if (fontStyle) fontStyle.value = ta ? (ta.style.fontFamily || "Arial") : "Arial";
  if (fontSize) fontSize.value = ta ? (parseInt(ta.style.fontSize || "16", 10) || 16) : 16;
}

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function getExt(fileName = "") {
  const idx = String(fileName).lastIndexOf(".");
  return idx >= 0 ? String(fileName).slice(idx + 1).toLowerCase() : "";
}

async function fetchBlobFromUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("파일 복사 실패");
  return await res.blob();
}

async function fetchTextFromUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("텍스트 파일 불러오기 실패");
  return await res.text();
}

function formatBytes(bytes = 0) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let size = bytes;
  let i = 0;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  return `${size.toFixed(size >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function extractVideoID(url) {
  const r =
    /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/(?:[^/\n\s]+\/\S+\/|(?:v|e(?:mbed)?)\/|\S*?[?&]v=)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i;
  const m = url ? url.match(r) : null;
  return m ? m[1] : null;
}

function normalizeEmbedUrl(url) {
  if (!url) return "";
  let finalUrl = url.trim();
  if (!/^https?:\/\//i.test(finalUrl)) {
    finalUrl = "https://" + finalUrl;
  }
  const youtubeId = extractVideoID(finalUrl);
  if (youtubeId) {
    return `https://www.youtube.com/embed/${youtubeId}`;
  }
  return finalUrl;
}

function isYoutubeUrl(url) {
  return !!extractVideoID(url || "");
}

function isInteractiveFrameType(type) {
  return type === "link" || type === "youtube" || type === "file";
}

function getFilePreviewType(mime = "", fileName = "") {
  const lowerName = (fileName || "").toLowerCase();
  const lowerMime = (mime || "").toLowerCase();
  const ext = getExt(lowerName);

  if (
    lowerMime.startsWith("image/") ||
    ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"].includes(ext)
  ) return "image";

  if (
    lowerMime === "application/pdf" ||
    ext === "pdf"
  ) return "pdf";

  if (
    lowerMime.startsWith("audio/") ||
    ["mp3", "wav", "ogg", "m4a", "aac", "flac", "webm"].includes(ext)
  ) return "audio";

  if (
    lowerMime.startsWith("video/") ||
    ["mp4", "webm", "mov", "mkv", "avi"].includes(ext)
  ) return "video";

  if (
    lowerMime.startsWith("text/") ||
    [
      "txt", "md", "json", "csv", "js", "html", "css", "xml", "yml", "yaml",
      "ts", "jsx", "tsx", "py", "java", "c", "cpp", "sql"
    ].includes(ext)
  ) return "text";

  return "none";
}

function buildPdfViewerUrl(downloadURL = "") {
  if (!downloadURL) return "";
  if (String(downloadURL).startsWith("blob:")) return downloadURL;
  return `https://docs.google.com/gview?embedded=1&url=${encodeURIComponent(downloadURL)}`;
}


function getVisibleWorkspacePoint() {
  const wrap = canvasWrap || workspace?.parentElement;
  const scrollLeft = wrap?.scrollLeft || 0;
  const scrollTop = wrap?.scrollTop || 0;
  const visibleWidth = wrap?.clientWidth || 0;
  const visibleHeight = wrap?.clientHeight || 0;

  return {
    x: Math.max(24, Math.round(scrollLeft + visibleWidth / 2 - 180)),
    y: Math.max(24, Math.round(scrollTop + visibleHeight / 2 - 120))
  };
}

function stopControlEvent(e) {
  e?.stopPropagation?.();
}

function bindTapPress(el, handler, options = {}) {
  if (!el || typeof handler !== "function") return;

  const {
    preventDefault = false,
    stopPropagation = true
  } = options;

  let skipClickUntil = 0;

  const run = (e) => {
    if (stopPropagation) e?.stopPropagation?.();
    if (preventDefault && e?.cancelable) e.preventDefault();
    handler(e);
  };

  el.style.touchAction = el.style.touchAction || "manipulation";

  el.addEventListener("pointerup", (e) => {
    skipClickUntil = Date.now() + 500;
    run(e);
  });

  el.addEventListener("click", (e) => {
    if (Date.now() < skipClickUntil) return;
    run(e);
  });

  el.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    run(e);
  });
}

function setUploadingState(el, on, text = "") {
  el.dataset.uploading = on ? "true" : "false";

  let badge = el.querySelector(".upload-badge");
  if (!badge) {
    badge = document.createElement("div");
    badge.className = "upload-badge";
    badge.style.position = "absolute";
    badge.style.top = "8px";
    badge.style.right = "8px";
    badge.style.zIndex = "999";
    badge.style.padding = "6px 10px";
    badge.style.borderRadius = "999px";
    badge.style.fontSize = "12px";
    badge.style.background = "rgba(17,17,17,.84)";
    badge.style.color = "#fff";
    badge.style.pointerEvents = "none";
    badge.style.maxWidth = "70%";
    badge.style.whiteSpace = "nowrap";
    badge.style.overflow = "hidden";
    badge.style.textOverflow = "ellipsis";
    el.appendChild(badge);
  }

  if (on) {
    badge.textContent = text || "업로드 중…";
    badge.style.display = "block";
  } else {
    badge.style.display = "none";
  }
}

function revokeIfBlobUrl(url) {
  if (url && typeof url === "string" && url.startsWith("blob:")) {
    try { URL.revokeObjectURL(url); } catch {}
  }
}

function safeOpen(url) {
  if (!url) return;
  window.open(url, "_blank", "noopener,noreferrer");
}

async function sha1(message) {
  const encoder = new TextEncoder();
  const data = encoder.encode(message);
  const hashBuffer = await crypto.subtle.digest("SHA-1", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* =========================
   Infinite board helpers
========================= */
function setWorkspaceSize(w, h) {
  boardWidth = Math.max(w, window.innerWidth, 3000);
  boardHeight = Math.max(h, window.innerHeight, 2000);

  if (workspace) {
    workspace.style.width = boardWidth + "px";
    workspace.style.height = boardHeight + "px";
  }
}

function getElementBox(el) {
  const left = parseInt(el.style.left || "0", 10) || 0;
  const top = parseInt(el.style.top || "0", 10) || 0;
  const width = parseInt(getComputedStyle(el).width || "200", 10) || 200;
  const height = parseInt(getComputedStyle(el).height || "120", 10) || 120;
  return { left, top, width, height };
}

function ensureWorkspaceFitsRect(left, top, width, height) {
  let nextW = boardWidth;
  let nextH = boardHeight;

  if (left + width + BOARD_PAD > boardWidth) {
    const need = left + width + BOARD_PAD - boardWidth;
    nextW = boardWidth + Math.ceil(need / BOARD_STEP) * BOARD_STEP;
  }

  if (top + height + BOARD_PAD > boardHeight) {
    const need = top + height + BOARD_PAD - boardHeight;
    nextH = boardHeight + Math.ceil(need / BOARD_STEP) * BOARD_STEP;
  }

  if (nextW !== boardWidth || nextH !== boardHeight) {
    setWorkspaceSize(nextW, nextH);
  }
}

function ensureWorkspaceFitsElement(el) {
  if (!el) return;
  const { left, top, width, height } = getElementBox(el);
  ensureWorkspaceFitsRect(left, top, width, height);
}

function recalcWorkspaceBoundsFromDom() {
  let maxRight = 0;
  let maxBottom = 0;

  workspace?.querySelectorAll(".note, .frame-box, .ink-wrap, .file-card").forEach((el) => {
    const { left, top, width, height } = getElementBox(el);
    maxRight = Math.max(maxRight, left + width);
    maxBottom = Math.max(maxBottom, top + height);
  });

  setWorkspaceSize(
    Math.max(3000, maxRight + BOARD_PAD),
    Math.max(2000, maxBottom + BOARD_PAD)
  );
}

/* =========================
   Cloudinary upload only
   - 업로드만 Cloudinary 사용
   - 삭제는 Firestore 문서만 삭제
========================= */
function uploadToCloudinary(fileOrBlob, fileName = "file", onProgress) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("file", fileOrBlob);
    form.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
    form.append("public_id", `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${fileName.replace(/[^\w.-]/g, "_")}`);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/auto/upload`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && typeof onProgress === "function") {
        const percent = Math.round((e.loaded / e.total) * 100);
        onProgress(percent);
      }
    };

    xhr.onload = () => {
      let data = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {}

      if (xhr.status < 200 || xhr.status >= 300) {
        console.error("Cloudinary upload error response:", {
          status: xhr.status,
          responseText: xhr.responseText,
          parsed: data
        });
        reject(new Error(data?.error?.message || xhr.responseText || `HTTP ${xhr.status}`));
        return;
      }

      resolve({
        url: data?.secure_url || data?.url || "",
        secureUrl: data?.secure_url || "",
        publicId: data?.public_id || "",
        resourceType: data?.resource_type || "",
        format: data?.format || "",
        bytes: data?.bytes || 0
      });
    };

    xhr.onerror = () => {
      console.error("Cloudinary network error");
      reject(new Error("네트워크 오류 또는 CORS 오류"));
    };

    xhr.send(form);
  });
}

async function deleteCloudinaryAsset() {
  // Functions/서버 없이 프론트만 사용할 때는
  // Cloudinary 원본 삭제를 안전하게 처리할 수 없습니다.
  // 따라서 실제 파일 삭제는 생략합니다.
  return false;
}

/* =========================
   Context menu
========================= */
function hideContextMenu() {
  if (contextMenu) contextMenu.style.display = "none";
}
document.addEventListener("click", (e) => {
  if (contextMenu && !contextMenu.contains(e.target)) hideContextMenu();
});

function showContextMenu(x, y, el) {
  if (!contextMenu) return;
  contextMenu.style.display = "block";
  contextMenu.style.left = x + "px";
  contextMenu.style.top = y + "px";

  const pin = contextMenu.querySelector('[data-action="pin"]');
  const unpin = contextMenu.querySelector('[data-action="unpin"]');
  if (pin) pin.style.display = el.dataset.pinned === "true" ? "none" : "block";
  if (unpin) unpin.style.display = el.dataset.pinned === "true" ? "block" : "none";
}

/* =========================
   Creators
========================= */
function createNote(x, y) {
  const el = document.createElement("div");
  el.className = "note";
  el.style.position = "absolute";
  el.innerHTML = '<textarea placeholder="메모..."></textarea><div class="resize-handle"></div>';
  el.style.left = x + "px";
  el.style.top = y + "px";
  el.addEventListener("click", () => selectElement(el));
  return el;
}

function createLink(url, x, y) {
  const finalUrl = normalizeEmbedUrl(url);

  const el = document.createElement("div");
  el.className = "frame-box";
  el.style.position = "absolute";
  el.style.left = x + "px";
  el.style.top = y + "px";
  el.style.width = "460px";
  el.style.height = "320px";

  el.innerHTML = `
    <div class="frame-toolbar drag-handle">
      <input class="link-url-input" type="text" value="${escapeHtml(finalUrl)}" />
      <button type="button" class="open-link-btn">이동</button>
      <button type="button" class="open-link-newtab-btn">새 탭</button>
    </div>
    <div class="frame-body" style="position:relative;">
      <iframe
        class="link-frame"
        src="${escapeHtml(finalUrl)}"
        referrerpolicy="no-referrer-when-downgrade"
        allow="autoplay; encrypted-media; picture-in-picture"
        allowfullscreen
      ></iframe>

      <div class="frame-fallback" style="
        display:none;
        position:absolute;
        inset:0;
        background:#fff;
        align-items:center;
        justify-content:center;
        flex-direction:column;
        gap:10px;
        padding:20px;
        text-align:center;
        z-index:3;
      ">
        <div style="font-size:14px;color:#333;line-height:1.5;">
          이 사이트는 iframe 보안정책 때문에 내부 표시가 안 될 수 있음
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
          <button type="button" class="fallback-open-here">다시 시도</button>
          <button type="button" class="fallback-open-newtab">새 탭에서 열기</button>
        </div>
      </div>
    </div>
    <div class="resize-handle"></div>
  `;

  el.addEventListener("click", () => selectElement(el));
  return el;
}

function createImage(src, x, y) {
  const el = document.createElement("div");
  el.className = "note";
  el.style.position = "absolute";
  el.innerHTML = `<img src="${escapeHtml(src)}" alt="image"><div class="resize-handle"></div>`;
  el.style.left = x + "px";
  el.style.top = y + "px";
  el.style.width = "260px";
  el.addEventListener("click", () => selectElement(el));
  return el;
}

function createYoutube(src, x, y) {
  const el = document.createElement("div");
  el.className = "frame-box";
  el.style.position = "absolute";
  el.style.left = x + "px";
  el.style.top = y + "px";
  el.style.width = "460px";
  el.style.height = "320px";

  el.innerHTML = `
    <div class="frame-toolbar drag-handle">
      <div style="font-size:12px;color:#666;flex:1;">YouTube</div>
      <button type="button" class="yt-open-btn">새 탭</button>
    </div>
    <div class="frame-body">
      <iframe
        class="yt-frame"
        src="${escapeHtml(src)}"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowfullscreen
      ></iframe>
    </div>
    <div class="resize-handle"></div>
  `;

  const openBtn = el.querySelector(".yt-open-btn");
  bindTapPress(openBtn, () => {
    window.open(src, "_blank", "noopener,noreferrer");
  });
  openBtn?.addEventListener("mousedown", stopControlEvent);

  el.addEventListener("click", () => selectElement(el));
  return el;
}

function getPreviewHtml(downloadURL, fileName, mime) {
  const previewType = getFilePreviewType(mime, fileName);

  if (previewType === "image") {
    return `
      <img class="file-preview-image" src="${escapeHtml(downloadURL)}" alt="${escapeHtml(fileName)}"
           style="width:100%; height:100%; object-fit:contain; display:block;">
    `;
  }

  if (previewType === "pdf") {
    const viewerUrl = buildPdfViewerUrl(downloadURL);

    return `
      <div style="position:relative; width:100%; height:100%; background:#fafafa;">
        <iframe
          class="file-preview-pdf"
          src="${escapeHtml(viewerUrl)}"
          style="width:100%; height:100%; border:0; display:block; background:#fff;"
          referrerpolicy="no-referrer"
        ></iframe>

        <div style="
          position:absolute;
          right:10px;
          bottom:10px;
          z-index:2;
          display:flex;
          gap:8px;
          flex-wrap:wrap;
        ">
          <a href="${escapeHtml(downloadURL)}" target="_blank" rel="noopener noreferrer"
             style="
               display:inline-flex;
               align-items:center;
               justify-content:center;
               padding:8px 10px;
               border-radius:10px;
               background:rgba(17,17,17,.84);
               color:#fff;
               text-decoration:none;
               font-size:12px;
             ">PDF 열기</a>
        </div>
      </div>
    `;
  }

  if (previewType === "audio") {
    return `
      <div style="padding:18px;">
        <audio class="file-preview-audio" controls style="width:100%;" src="${escapeHtml(downloadURL)}"></audio>
      </div>
    `;
  }

  if (previewType === "video") {
    return `
      <video class="file-preview-video" controls style="width:100%; height:100%; background:#000;" src="${escapeHtml(downloadURL)}"></video>
    `;
  }

  if (previewType === "text") {
    return `
      <pre class="file-preview-text" style="
        margin:0;
        padding:12px;
        white-space:pre-wrap;
        word-break:break-word;
        font-size:12px;
        line-height:1.45;
        overflow:auto;
        height:100%;
        background:#fafafa;
      ">텍스트 불러오는 중…</pre>
    `;
  }

  return `
    <div style="
      height:100%;
      display:flex;
      align-items:center;
      justify-content:center;
      color:#666;
      font-size:13px;
      padding:16px;
      text-align:center;
      background:#fafafa;
    ">
      미리보기를 지원하지 않는 파일 형식
    </div>
  `;
}

async function hydrateTextPreview(el, downloadURL, fileName, mime) {
  const previewType = getFilePreviewType(mime, fileName);
  if (previewType !== "text") return;
  if (!downloadURL || String(downloadURL).startsWith("blob:")) return;

  const pre = el.querySelector(".file-preview-text");
  if (!pre) return;

  try {
    pre.textContent = await fetchTextFromUrl(downloadURL);
  } catch {
    pre.textContent = "텍스트 미리보기를 불러오지 못했습니다.";
  }
}

function createFileCard(data, x, y) {
  const el = document.createElement("div");
  el.className = "file-card";
  el.style.position = "absolute";
  el.style.left = x + "px";
  el.style.top = y + "px";
  el.style.width = "420px";
  el.style.height = "320px";
  el.style.background = "#fffef8";
  el.style.border = "1px solid #d9d9d9";
  el.style.borderRadius = "16px";
  el.style.boxShadow = "0 8px 24px rgba(0,0,0,.12)";
  el.style.overflow = "hidden";
  el.style.display = "flex";
  el.style.flexDirection = "column";
  el.style.zIndex = "10";

  const fileName = data?.fileName || "file";
  const mime = data?.mime || "";
  const size = formatBytes(Number(data?.size || 0));
  const downloadURL = data?.downloadURL || "";

  el.innerHTML = `
    <div class="file-header drag-handle" style="
      flex:0 0 auto;
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:12px;
      padding:12px 14px;
      background:#fff7cc;
      border-bottom:1px solid #ececec;
      cursor:move;
    ">
      <div class="file-title" style="
        font-size:14px;
        font-weight:700;
        color:#222;
        overflow:hidden;
        text-overflow:ellipsis;
        white-space:nowrap;
      ">📎 ${escapeHtml(fileName)}</div>
      <div style="font-size:12px;color:#666;">FILE</div>
    </div>

    <div class="file-body" style="
      flex:1 1 auto;
      min-height:0;
      display:flex;
      flex-direction:column;
      background:#fff;
    ">
      <div style="padding:12px 12px 8px 12px; flex:0 0 auto;">
        <div class="file-meta" style="font-size:12px; line-height:1.5; color:#222;">
          <div><span style="color:#666">이름:</span> <span class="file-name-text">${escapeHtml(fileName)}</span></div>
          <div><span style="color:#666">형식:</span> <span class="file-mime-text">${escapeHtml(mime || "-")}</span></div>
          <div><span style="color:#666">크기:</span> <span class="file-size-text">${escapeHtml(size)}</span></div>
        </div>

        <div class="file-actions" style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="file-open-btn">새 탭에서 열기</button>
          <a class="file-download-link" href="${escapeHtml(downloadURL)}" download="${escapeHtml(fileName)}">다운로드</a>
        </div>
      </div>

      <div class="file-preview" style="
        flex:1 1 auto;
        min-height:120px;
        border-top:1px solid #eee;
        background:#fafafa;
        overflow:hidden;
      ">
        ${getPreviewHtml(downloadURL, fileName, mime)}
      </div>
    </div>

    <div class="resize-handle"></div>
  `;

  const openBtn = el.querySelector(".file-open-btn");
  bindTapPress(openBtn, () => {
    const url = el.dataset.downloadUrl || downloadURL;
    if (!url) {
      alert("파일 URL이 없습니다.");
      return;
    }
    safeOpen(url);
  });
  openBtn?.addEventListener("mousedown", stopControlEvent);

  const downloadLink = el.querySelector(".file-download-link");
  downloadLink?.addEventListener("mousedown", stopControlEvent);
  downloadLink?.addEventListener("click", stopControlEvent);
  downloadLink?.addEventListener("pointerdown", stopControlEvent);

  el.addEventListener("click", () => selectElement(el));

  hydrateTextPreview(el, downloadURL, fileName, mime);

  return el;
}

/* =========================
   Ink
========================= */
function createInk(x, y) {
  const el = document.createElement("div");
  el.className = "ink-wrap";
  el.style.position = "absolute";
  el.style.left = x + "px";
  el.style.top = y + "px";
  el.innerHTML = `
    <div class="ink-toolbar">
      <button type="button" data-ink-action="clear">지우기</button>
      <button type="button" data-ink-action="download">PNG 다운로드</button>
      <span style="font-size:12px;color:#666">* 필기 내용도 저장됨</span>
    </div>
    <canvas class="ink-canvas"></canvas>
    <div class="resize-handle"></div>
  `;
  el.addEventListener("click", () => selectElement(el));
  return el;
}

function setupInkCanvas(el, initialDownloadURL = "") {
  const canvas = el.querySelector("canvas.ink-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  canvas.style.touchAction = "none";

  let drawing = false;
  let lastX = 0;
  let lastY = 0;
  let saveTimer = null;

  function getBaseCanvasDataUrl() {
    try {
      return canvas.toDataURL("image/png");
    } catch {
      return "";
    }
  }

  function drawDataUrl(dataUrl) {
    return new Promise((resolve) => {
      if (!dataUrl) return resolve();
      const img = new Image();
      img.onload = () => {
        const rect = canvas.getBoundingClientRect();
        ctx.clearRect(0, 0, rect.width, rect.height);
        ctx.drawImage(img, 0, 0, rect.width, rect.height);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = dataUrl;
    });
  }

  async function drawRemoteUrl(url) {
    if (!url) return;
    try {
      const img = new Image();
      await new Promise((resolve) => {
        img.onload = resolve;
        img.onerror = resolve;
        img.src = url;
      });
      const rect = canvas.getBoundingClientRect();
      ctx.clearRect(0, 0, rect.width, rect.height);
      ctx.drawImage(img, 0, 0, rect.width, rect.height);
    } catch (err) {
      console.warn("drawRemoteUrl error:", err);
    }
  }

  function resizeCanvasPreserve() {
    const prev = getBaseCanvasDataUrl();
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;

    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));

    canvas.width = w;
    canvas.height = h;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = "#111";

    if (prev && prev !== "data:,") {
      drawDataUrl(prev);
    } else if (el.dataset.downloadUrl) {
      drawRemoteUrl(el.dataset.downloadUrl);
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (typeof el._saveInkNow === "function") el._saveInkNow();
    }, 500);
  }

  function getPos(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  requestAnimationFrame(() => {
    resizeCanvasPreserve();
    if (initialDownloadURL) {
      el.dataset.downloadUrl = initialDownloadURL;
      drawRemoteUrl(initialDownloadURL);
    }
  });

  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    drawing = true;
    canvas.setPointerCapture(e.pointerId);
    const p = getPos(e);
    lastX = p.x;
    lastY = p.y;
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    e.preventDefault();
    const p = getPos(e);
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    lastX = p.x;
    lastY = p.y;
  });

  canvas.addEventListener("pointerup", () => {
    drawing = false;
    scheduleSave();
  });
  canvas.addEventListener("pointercancel", () => {
    drawing = false;
    scheduleSave();
  });

  bindTapPress(el.querySelector('[data-ink-action="clear"]'), async () => {
    const rect = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);

    el.dataset.downloadUrl = "";
    el.dataset.publicId = "";
    el.dataset.mime = "";
    el.dataset.resourceType = "";

    await upsertItem(el);
  });

  bindTapPress(el.querySelector('[data-ink-action="download"]'), () => {
    const png = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = png;
    a.download = `ink_${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  });

  el._resizeInkCanvas = resizeCanvasPreserve;
  el._getInkBlob = () => new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  el._loadInkFromUrl = async (url) => {
    el.dataset.downloadUrl = url || "";
    await drawRemoteUrl(url);
  };
  el._saveInkNow = async () => {
    try {
      const boardName = currentBoardName || getBoardName();
      if (!boardName || !el.dataset.id) return;

      const blob = await el._getInkBlob();
      if (!blob || blob.size === 0) return;

      setUploadingState(el, true, "필기 업로드 중…");
      if (syncState) syncState.textContent = "sync: saving ink…";

      const uploaded = await uploadToCloudinary(blob, `${boardName}_${el.dataset.id}_ink.png`, (p) => {
        setUploadingState(el, true, `필기 업로드 ${p}%`);
      });

      el.dataset.downloadUrl = uploaded.url;
      el.dataset.publicId = uploaded.publicId;
      el.dataset.mime = "image/png";
      el.dataset.resourceType = uploaded.resourceType || "image";

      await upsertItem(el);
      setUploadingState(el, false);
    } catch (err) {
      console.error("필기 업로드 실패 상세:", err);
      if (syncState) syncState.textContent = "sync: ink error";
      setUploadingState(el, false);
      alert("필기 업로드 실패: " + (err?.message || err));
    }
  };
}

/* =========================
   Audio
========================= */
function createAudioBox(x, y) {
  const el = document.createElement("div");
  el.className = "note";
  el.style.position = "absolute";
  el.style.width = "460px";
  el.style.height = "240px";
  el.style.left = x + "px";
  el.style.top = y + "px";

  el.innerHTML = `
    <div style="display:flex; gap:12px; height:100%;">
      <div style="flex:1;">
        <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
          <button type="button" data-audio="start">녹음+인식 시작</button>
          <button type="button" data-audio="stop">끝내기</button>
          <button type="button" data-audio="clear">삭제</button>
        </div>

        <div style="display:flex; gap:8px; margin-bottom:8px;">
          <input type="text" data-audio="filename" placeholder="파일 이름 (예: meeting_1)"
                 style="flex:1; padding:6px; border:1px solid #d7d7d7; border-radius:10px;">
          <button type="button" data-audio="downloadText">자막(.txt)</button>
          <button type="button" data-audio="downloadAudio">음성</button>
        </div>

        <audio data-audio="player" controls style="width:100%;"></audio>
        <div style="font-size:12px; color:#666; margin-top:6px;">
          * 음성 파일도 저장됨
        </div>
      </div>

      <div style="flex:1; text-align:left; overflow:auto; border-left:1px solid #eee; padding-left:10px;">
        <div data-audio="status" style="font-size:12px; color:#666; margin-bottom:6px;">대기 중…</div>
        <div data-audio="subtitle" style="white-space:pre-wrap; font-size:14px;"></div>
      </div>
    </div>

    <div class="resize-handle"></div>
  `;

  el.addEventListener("click", () => selectElement(el));
  return el;
}

function setupAudioBox(el, initial = {}) {
  const btnStart = el.querySelector('[data-audio="start"]');
  const btnStop = el.querySelector('[data-audio="stop"]');
  const btnClear = el.querySelector('[data-audio="clear"]');
  const btnDownloadText = el.querySelector('[data-audio="downloadText"]');
  const btnDownloadAudio = el.querySelector('[data-audio="downloadAudio"]');

  const filenameInput = el.querySelector('[data-audio="filename"]');
  const statusEl = el.querySelector('[data-audio="status"]');
  const subtitleEl = el.querySelector('[data-audio="subtitle"]');
  const player = el.querySelector('[data-audio="player"]');

  let recognition = null;
  let mediaRecorder = null;
  let audioChunks = [];
  let audioBlob = null;
  let localAudioUrl = "";

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  function setStatus(t) {
    if (statusEl) statusEl.textContent = t;
  }

  function getBaseName() {
    const raw = (filenameInput?.value || "").trim();
    return raw || "recording";
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  if (subtitleEl) subtitleEl.textContent = initial.transcript || "";
  if (player && initial.downloadURL) player.src = initial.downloadURL;
  if (initial.fileName && filenameInput) filenameInput.value = initial.fileName.replace(/\.[^.]+$/, "");
  if (initial.publicId) el.dataset.publicId = initial.publicId;
  if (initial.downloadURL) el.dataset.downloadUrl = initial.downloadURL;
  if (initial.mime) el.dataset.mime = initial.mime;
  if (initial.fileName) el.dataset.fileName = initial.fileName;
  if (initial.resourceType) el.dataset.resourceType = initial.resourceType;
  setStatus("대기 중…");

  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

      let options = {};
      if (window.MediaRecorder) {
        const preferred = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"];
        for (const mt of preferred) {
          if (MediaRecorder.isTypeSupported(mt)) {
            options.mimeType = mt;
            break;
          }
        }
      }

      audioChunks = [];
      mediaRecorder = new MediaRecorder(stream, options);
      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunks.push(ev.data);
      };
      mediaRecorder.start();

      if (SR) {
        recognition = new SR();
        recognition.lang = "ko-KR";
        recognition.interimResults = true;
        recognition.continuous = true;

        let finalTranscript = subtitleEl?.textContent || "";

        recognition.onresult = (event) => {
          let interim = "";
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const r = event.results[i];
            if (r.isFinal) finalTranscript += r[0].transcript;
            else interim += r[0].transcript;
          }
          if (subtitleEl) subtitleEl.textContent = finalTranscript + interim;
        };

        recognition.onerror = (e) => setStatus("인식 오류: " + (e.error || "unknown"));
        recognition.start();
        setStatus("녹음 및 인식 중…");
      } else {
        setStatus("녹음 중… (이 브라우저는 SpeechRecognition 미지원)");
      }
    } catch (err) {
      console.error(err);
      setStatus("오류: " + (err?.message || err));
    }
  }

  async function stop() {
    try {
      if (recognition) {
        try { recognition.stop(); } catch {}
        recognition = null;
      }
      if (!mediaRecorder) return;

      setStatus("처리 중…");

      await new Promise((resolve) => {
        mediaRecorder.onstop = () => resolve();
        mediaRecorder.stop();
      });

      try {
        const tracks = mediaRecorder.stream?.getTracks?.() || [];
        tracks.forEach((t) => t.stop());
      } catch {}

      const mime = mediaRecorder.mimeType || "audio/webm";
      audioBlob = new Blob(audioChunks, { type: mime });

      if (localAudioUrl) {
        try { URL.revokeObjectURL(localAudioUrl); } catch {}
      }
      localAudioUrl = URL.createObjectURL(audioBlob);
      if (player) player.src = localAudioUrl;

      const boardName = currentBoardName || getBoardName();
      if (boardName && el.dataset.id) {
        const ext = mime.includes("ogg") ? "ogg" : "webm";
        const fileName = `${getBaseName()}.${ext}`;

        setUploadingState(el, true, "음성 업로드 중…");
        const uploaded = await uploadToCloudinary(audioBlob, `${boardName}_${el.dataset.id}_${fileName}`, (p) => {
          setUploadingState(el, true, `음성 업로드 ${p}%`);
        });

        el.dataset.publicId = uploaded.publicId;
        el.dataset.downloadUrl = uploaded.url;
        el.dataset.mime = mime;
        el.dataset.fileName = fileName;
        el.dataset.resourceType = uploaded.resourceType || "video";
      }

      mediaRecorder = null;
      audioChunks = [];
      setStatus("완료");
      await upsertItem(el);
      setUploadingState(el, false);
    } catch (err) {
      console.error("음성 업로드 실패 상세:", err);
      setStatus("중지 오류: " + (err?.message || err));
      setUploadingState(el, false);
      alert("음성 업로드 실패: " + (err?.message || err));
    }
  }

  async function clear() {
    if (subtitleEl) subtitleEl.textContent = "";
    if (player) player.src = "";

    if (localAudioUrl) {
      try { URL.revokeObjectURL(localAudioUrl); } catch {}
      localAudioUrl = "";
    }
    audioBlob = null;

    el.dataset.publicId = "";
    el.dataset.downloadUrl = "";
    el.dataset.mime = "";
    el.dataset.fileName = "";
    el.dataset.resourceType = "";

    setStatus("대기 중…");
    await upsertItem(el);
  }

  function downloadText() {
    const text = (subtitleEl?.textContent || "").trim();
    if (!text) return alert("다운로드할 자막이 없습니다.");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    downloadBlob(blob, `${getBaseName()}.txt`);
  }

  async function downloadAudio() {
    try {
      if (audioBlob) {
        const mt = audioBlob.type || "";
        const ext = mt.includes("ogg") ? "ogg" : "webm";
        downloadBlob(audioBlob, `${getBaseName()}.${ext}`);
        return;
      }

      const remoteUrl = el.dataset.downloadUrl || player?.src || "";
      if (!remoteUrl) return alert("다운로드할 녹음 파일이 없습니다.");

      const blob = await fetchBlobFromUrl(remoteUrl);
      const mt = blob.type || el.dataset.mime || "audio/webm";
      const ext = mt.includes("ogg") ? "ogg" : "webm";
      downloadBlob(blob, `${getBaseName()}.${ext}`);
    } catch (err) {
      console.error(err);
      alert("음성 파일 다운로드 실패");
    }
  }

  bindTapPress(btnStart, () => start());
  bindTapPress(btnStop, () => stop());
  bindTapPress(btnClear, () => clear());
  bindTapPress(btnDownloadText, () => downloadText());
  bindTapPress(btnDownloadAudio, () => downloadAudio());

  el._getAudioTranscript = () => (subtitleEl?.textContent || "");
  el._setAudioTranscript = (t) => {
    if (subtitleEl) subtitleEl.textContent = t || "";
  };
}

/* =========================
   File pickers
========================= */
function pickLocalImageFile() {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = () => resolve(input.files?.[0] || null);
    input.click();
  });
}

function pickAnyFile() {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.onchange = () => resolve(input.files?.[0] || null);
    input.click();
  });
}

/* =========================
   Drag / resize
========================= */
function makeDraggable(el) {
  let dragging = false;
  let resizing = false;
  let ox = 0;
  let oy = 0;
  let sx = 0;
  let sy = 0;
  let sw = 0;
  let sh = 0;

  const rh = el.querySelector(".resize-handle");

  rh?.addEventListener("mousedown", (e) => {
    e.stopPropagation();
    if (el.dataset.pinned === "true") return;
    resizing = true;
    sx = e.clientX;
    sy = e.clientY;
    sw = parseInt(getComputedStyle(el).width, 10);
    sh = parseInt(getComputedStyle(el).height, 10);
  });

  el.addEventListener("mousedown", (e) => {
    if (e.target === rh) return;
    if (el.dataset.pinned === "true") return;

    const dragHandle = e.target.closest(".drag-handle");
    if (isInteractiveFrameType(el.dataset.type)) {
      if (!dragHandle) return;
      dragging = true;
      ox = e.clientX - el.offsetLeft;
      oy = e.clientY - el.offsetTop;
      return;
    }

    const tag = e.target.tagName;
    if (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "BUTTON" ||
      tag === "A" ||
      tag === "IFRAME" ||
      tag === "OBJECT" ||
      tag === "AUDIO" ||
      tag === "VIDEO" ||
      tag === "PRE"
    ) return;

    dragging = true;
    ox = e.clientX - el.offsetLeft;
    oy = e.clientY - el.offsetTop;
  });

  document.addEventListener("mousemove", (e) => {
    if (resizing) {
      el.style.width = sw + (e.clientX - sx) + "px";
      el.style.height = sh + (e.clientY - sy) + "px";
      ensureWorkspaceFitsElement(el);
    } else if (dragging) {
      el.style.left = (e.clientX - ox) + "px";
      el.style.top = (e.clientY - oy) + "px";
      ensureWorkspaceFitsElement(el);
    }
  });

  document.addEventListener("mouseup", async () => {
    const didDrag = dragging;
    const didResize = resizing;

    dragging = false;
    resizing = false;

    if (didDrag || didResize) {
      if (didResize && el.dataset.type === "ink" && typeof el._resizeInkCanvas === "function") {
        el._resizeInkCanvas();
        if (typeof el._saveInkNow === "function") {
          await el._saveInkNow();
        }
      } else {
        await upsertItem(el);
      }
    }
  });

  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    currentElement = el;
    showContextMenu(e.pageX, e.pageY, el);
  });
}

/* =========================
   Firestore I/O
========================= */
async function ensureBoardMeta(boardName) {
  await setDoc(
    doc(db, "boards", boardName),
    { name: boardName, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

function elementToData(el) {
  const type = el.dataset.type;

  const base = {
    id: el.dataset.id,
    type,
    left: el.style.left || "0px",
    top: el.style.top || "0px",
    width: el.style.width || "",
    height: el.style.height || "",
    zIndex: el.style.zIndex || "",
    pinned: el.dataset.pinned === "true",
    bg: el.style.backgroundColor || "",
    uploading: el.dataset.uploading === "true"
  };

  if (type === "note") {
    const ta = el.querySelector("textarea");
    base.text = ta ? ta.value : "";
    base.fontFamily = ta ? (ta.style.fontFamily || "") : "";
    base.fontSize = ta ? (ta.style.fontSize || "") : "";
  }

  if (type === "link") {
    const input = el.querySelector(".link-url-input");
    const iframe = el.querySelector(".link-frame");
    base.url = input ? input.value : (iframe ? iframe.getAttribute("src") : "");
  }

  if (type === "image") {
    base.srcType = el.dataset.srcType || "url";
    if (base.srcType === "url") {
      const img = el.querySelector("img");
      base.url = img ? img.getAttribute("src") : "";
    } else {
      base.downloadURL = el.dataset.downloadUrl || "";
      base.fileName = el.dataset.fileName || "";
      base.mime = el.dataset.mime || "";
      base.size = Number(el.dataset.size || 0);
      base.publicId = el.dataset.publicId || "";
      base.resourceType = el.dataset.resourceType || "";
    }
  }

  if (type === "youtube") {
    const iframe = el.querySelector(".yt-frame");
    base.src = iframe ? iframe.getAttribute("src") : "";
  }

  if (type === "file") {
    base.downloadURL = el.dataset.downloadUrl || "";
    base.fileName = el.dataset.fileName || "";
    base.mime = el.dataset.mime || "";
    base.size = Number(el.dataset.size || 0);
    base.publicId = el.dataset.publicId || "";
    base.resourceType = el.dataset.resourceType || "";
  }

  if (type === "ink") {
    base.downloadURL = el.dataset.downloadUrl || "";
    base.mime = el.dataset.mime || "";
    base.publicId = el.dataset.publicId || "";
    base.resourceType = el.dataset.resourceType || "";
  }

  if (type === "audio") {
    base.transcript = el._getAudioTranscript ? el._getAudioTranscript() : "";
    base.downloadURL = el.dataset.downloadUrl || "";
    base.fileName = el.dataset.fileName || "";
    base.mime = el.dataset.mime || "";
    base.publicId = el.dataset.publicId || "";
    base.resourceType = el.dataset.resourceType || "";
  }

  return base;
}

async function upsertItem(el) {
  const boardName = currentBoardName || getBoardName();
  if (!boardName) return;

  const data = elementToData(el);
  if (!data.id) return;

  if (syncState) syncState.textContent = "sync: saving…";
  await ensureBoardMeta(boardName);
  await setDoc(doc(db, "boards", boardName, "items", data.id), data, { merge: true });
  if (syncState) syncState.textContent = "sync: ok";
}

async function removeItem(el) {
  const boardName = currentBoardName || getBoardName();
  if (!boardName) return;

  const previewImg = el.querySelector("img");
  if (previewImg) revokeIfBlobUrl(previewImg.src);

  // 무료 구성에서는 Firestore 문서만 삭제합니다.
  // Cloudinary 원본 파일은 자동 삭제되지 않고 남습니다.
  await deleteDoc(doc(db, "boards", boardName, "items", el.dataset.id));
}

/* =========================
   Tools drag/drop + click/tap
========================= */
async function ensureBoardReady() {
  if (currentBoardName) return true;
  const n = prompt("보드 닉네임을 입력해줘:");
  if (!n) return false;
  setBoardName(n);
  return true;
}

async function createItemFromTool(type, x, y) {
  if (!(await ensureBoardReady())) return;

  let el = null;

  if (type === "note") {
    el = createNote(x, y);
    ensureMeta(el, "note");

    workspace.appendChild(el);
    ensureWorkspaceFitsElement(el);
    makeDraggable(el);

    const ta = el.querySelector("textarea");
    if (ta) ta.addEventListener("input", () => upsertItem(el));
    await upsertItem(el);
    return;
  }

  if (type === "link") {
    const url = prompt("URL?");
    if (!url) return;

    if (isYoutubeUrl(url)) {
      const vid = extractVideoID(url);
      el = createYoutube(`https://www.youtube.com/embed/${vid}`, x, y);
      ensureMeta(el, "youtube");
    } else {
      el = createLink(url, x, y);
      ensureMeta(el, "link");
    }

    workspace.appendChild(el);
    ensureWorkspaceFitsElement(el);
    makeDraggable(el);
    if (el.dataset.type === "link") bindLinkElement(el);
    await upsertItem(el);
    return;
  }

  if (type === "image") {
    const mode = prompt('이미지 추가 방식 입력: "url" 또는 "file"', "file");
    if (!mode) return;

    if (mode.toLowerCase() === "url") {
      const url = prompt("Image URL?");
      if (!url) return;

      el = createImage(url, x, y);
      ensureMeta(el, "image");
      el.dataset.srcType = "url";

      workspace.appendChild(el);
      ensureWorkspaceFitsElement(el);
      makeDraggable(el);
      await upsertItem(el);
      return;
    }

    const file = await pickLocalImageFile();
    if (!file) return;

    const localUrl = URL.createObjectURL(file);

    el = createImage(localUrl, x, y);
    ensureMeta(el, "image");
    el.dataset.srcType = "cloudinary";
    el.dataset.fileName = file.name || "image";
    el.dataset.mime = file.type || "image/*";
    el.dataset.size = String(file.size || 0);
    el.dataset.downloadUrl = localUrl;
    el.dataset.resourceType = "image";

    workspace.appendChild(el);
    ensureWorkspaceFitsElement(el);
    makeDraggable(el);
    setUploadingState(el, true, "이미지 업로드 중…");
    await upsertItem(el);

    try {
      const uploaded = await uploadToCloudinary(file, file.name || "image", (p) => {
        setUploadingState(el, true, `이미지 업로드 ${p}%`);
      });

      const img = el.querySelector("img");
      if (img) {
        revokeIfBlobUrl(img.src);
        img.src = uploaded.url;
      }

      el.dataset.downloadUrl = uploaded.url;
      el.dataset.publicId = uploaded.publicId;
      el.dataset.fileName = file.name || "image";
      el.dataset.mime = file.type || "image/*";
      el.dataset.size = String(uploaded.bytes || file.size || 0);
      el.dataset.resourceType = uploaded.resourceType || "image";

      await upsertItem(el);
    } catch (err) {
      console.error("이미지 업로드 실패 상세:", err);
      alert("이미지 업로드 실패: " + (err?.message || err));
    } finally {
      setUploadingState(el, false);
    }
    return;
  }

  if (type === "youtube") {
    const url = prompt("YouTube URL?");
    const vid = extractVideoID(url);
    if (!vid) return alert("Invalid YouTube URL");

    el = createYoutube(`https://www.youtube.com/embed/${vid}`, x, y);
    ensureMeta(el, "youtube");
    workspace.appendChild(el);
    ensureWorkspaceFitsElement(el);
    makeDraggable(el);
    await upsertItem(el);
    return;
  }

  if (type === "file") {
    const file = await pickAnyFile();
    if (!file) return;

    const localUrl = URL.createObjectURL(file);

    const tempData = {
      fileName: file.name || "file",
      mime: file.type || "application/octet-stream",
      size: file.size || 0,
      downloadURL: localUrl
    };

    el = createFileCard(tempData, x, y);
    ensureMeta(el, "file");
    el.dataset.downloadUrl = localUrl;
    el.dataset.fileName = file.name || "file";
    el.dataset.mime = file.type || "application/octet-stream";
    el.dataset.size = String(file.size || 0);
    el.dataset.resourceType = "raw";
    el.style.zIndex = "10";

    workspace.appendChild(el);
    ensureWorkspaceFitsElement(el);
    makeDraggable(el);
    setUploadingState(el, true, "파일 업로드 중…");

    await upsertItem(el);

    try {
      const uploaded = await uploadToCloudinary(file, file.name || "file", (p) => {
        setUploadingState(el, true, `파일 업로드 ${p}%`);
      });

      const finalUrl = uploaded.url;

      el.dataset.downloadUrl = finalUrl;
      el.dataset.publicId = uploaded.publicId;
      el.dataset.fileName = file.name || "file";
      el.dataset.mime = file.type || "application/octet-stream";
      el.dataset.size = String(uploaded.bytes || file.size || 0);
      el.dataset.resourceType = uploaded.resourceType || "raw";

      const downloadLink = el.querySelector(".file-download-link");
      const title = el.querySelector(".file-title");
      const nameText = el.querySelector(".file-name-text");
      const mimeText = el.querySelector(".file-mime-text");
      const sizeText = el.querySelector(".file-size-text");
      const previewWrap = el.querySelector(".file-preview");

      if (title) title.textContent = `📎 ${file.name || "file"}`;
      if (nameText) nameText.textContent = file.name || "file";
      if (mimeText) mimeText.textContent = file.type || "application/octet-stream";
      if (sizeText) sizeText.textContent = formatBytes(uploaded.bytes || file.size || 0);

      if (downloadLink) {
        downloadLink.href = finalUrl;
        downloadLink.setAttribute("download", file.name || "file");
      }

      if (previewWrap) {
        previewWrap.innerHTML = getPreviewHtml(finalUrl, file.name || "file", file.type || "application/octet-stream");
        await hydrateTextPreview(el, finalUrl, file.name || "file", file.type || "application/octet-stream");
      }

      await upsertItem(el);
    } catch (err) {
      console.error("파일 업로드 실패 상세:", err);
      alert("파일 업로드 실패: " + (err?.message || err));
    } finally {
      setUploadingState(el, false);
    }
    return;
  }

  if (type === "ink") {
    el = createInk(x, y);
    ensureMeta(el, "ink");
    workspace.appendChild(el);
    ensureWorkspaceFitsElement(el);
    makeDraggable(el);
    setupInkCanvas(el, "");
    await upsertItem(el);
    return;
  }

  if (type === "audio") {
    el = createAudioBox(x, y);
    ensureMeta(el, "audio");
    workspace.appendChild(el);
    ensureWorkspaceFitsElement(el);
    makeDraggable(el);
    setupAudioBox(el, {});
    await upsertItem(el);
    return;
  }
}

document.querySelectorAll(".tool").forEach((t) => {
  t.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", t.dataset.tool));
  t.tabIndex = 0;
  bindTapPress(t, async () => {
    const { x, y } = getVisibleWorkspacePoint();
    await createItemFromTool(t.dataset.tool, x, y);
  }, { preventDefault: true });
});

workspace.addEventListener("dragover", (e) => e.preventDefault());

workspace.addEventListener("drop", async (e) => {
  e.preventDefault();

  const type = e.dataTransfer.getData("text/plain");
  const rect = workspace.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;

  await createItemFromTool(type, x, y);
});

/* =========================
   Settings
========================= */
fontStyle.addEventListener("change", async () => {
  if (!currentElement) return;
  const ta = currentElement.querySelector("textarea");
  if (!ta) return;
  ta.style.fontFamily = fontStyle.value;
  await upsertItem(currentElement);
});

fontSize.addEventListener("change", async () => {
  if (!currentElement) return;
  const ta = currentElement.querySelector("textarea");
  if (!ta) return;
  ta.style.fontSize = fontSize.value + "px";
  await upsertItem(currentElement);
});

backgroundColor.addEventListener("change", async () => {
  if (!currentElement) return;
  currentElement.style.backgroundColor = backgroundColor.value;
  await upsertItem(currentElement);
});

bindTapPress(pinBtn, async () => {
  if (!currentElement) return;
  currentElement.dataset.pinned = currentElement.dataset.pinned === "true" ? "false" : "true";
  await upsertItem(currentElement);
});

bindTapPress(deleteBtn, async () => {
  if (!currentElement) return;
  await removeItem(currentElement);
  currentElement.remove();
  currentElement = null;
});

workspace.addEventListener("click", (e) => {
  if (e.target === workspace) {
    clearSelection();
    currentElement = null;
  }
});

/* =========================
   Bindings
========================= */
function bindLinkElement(el) {
  const input = el.querySelector(".link-url-input");
  const iframe = el.querySelector(".link-frame");
  const btn = el.querySelector(".open-link-btn");
  const newTabBtn = el.querySelector(".open-link-newtab-btn");
  const fallback = el.querySelector(".frame-fallback");
  const retryBtn = el.querySelector(".fallback-open-here");
  const fallbackNewTabBtn = el.querySelector(".fallback-open-newtab");

  let loadTimer = null;

  function showFallback() {
    if (fallback) fallback.style.display = "flex";
  }

  function hideFallback() {
    if (fallback) fallback.style.display = "none";
  }

  function startFallbackTimer() {
    clearTimeout(loadTimer);
    hideFallback();
    loadTimer = setTimeout(() => {
      showFallback();
    }, 5000);
  }

  async function updateFrame() {
    if (!input || !iframe) return;
    const raw = input.value.trim();
    const nextUrl = normalizeEmbedUrl(raw);
    input.value = nextUrl;
    startFallbackTimer();
    iframe.src = nextUrl;
    await upsertItem(el);
  }

  iframe?.addEventListener("load", () => {
    clearTimeout(loadTimer);
    hideFallback();
  });

  iframe?.addEventListener("error", () => {
    clearTimeout(loadTimer);
    showFallback();
  });

  bindTapPress(btn, async () => {
    await updateFrame();
  });

  bindTapPress(newTabBtn, () => {
    const url = normalizeEmbedUrl(input?.value || "");
    if (url) safeOpen(url);
  });

  bindTapPress(retryBtn, async () => {
    await updateFrame();
  });

  bindTapPress(fallbackNewTabBtn, () => {
    const url = normalizeEmbedUrl(input?.value || "");
    if (url) safeOpen(url);
  });

  input?.addEventListener("keydown", async (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      await updateFrame();
    }
  });

  input?.addEventListener("click", (e) => e.stopPropagation());
  input?.addEventListener("mousedown", (e) => e.stopPropagation());
  btn?.addEventListener("mousedown", (e) => e.stopPropagation());
  newTabBtn?.addEventListener("mousedown", (e) => e.stopPropagation());
  retryBtn?.addEventListener("mousedown", (e) => e.stopPropagation());
  fallbackNewTabBtn?.addEventListener("mousedown", (e) => e.stopPropagation());

  startFallbackTimer();
}

/* =========================
   Copy helpers
========================= */
async function duplicateStoredFile(oldUrl, fileName, contentType = "") {
  const blob = await fetchBlobFromUrl(oldUrl);
  const uploaded = await uploadToCloudinary(blob, fileName || "file");
  return {
    downloadURL: uploaded.url,
    publicId: uploaded.publicId,
    mime: contentType || blob.type || "",
    size: uploaded.bytes || blob.size || 0,
    resourceType: uploaded.resourceType || ""
  };
}

/* =========================
   Context menu actions
========================= */
contextMenu.addEventListener("click", async (e) => {
  const li = e.target.closest("li");
  if (!li || !currentElement) return;
  const action = li.dataset.action;

  if (action === "copy") {
    const copy = currentElement.cloneNode(true);
    copy.dataset.id = genId();
    copy.style.left = (parseInt(currentElement.style.left || "0", 10) + 12) + "px";
    copy.style.top = (parseInt(currentElement.style.top || "0", 10) + 12) + "px";

    workspace.appendChild(copy);
    ensureWorkspaceFitsElement(copy);
    makeDraggable(copy);

    const ta = copy.querySelector("textarea");
    if (ta) ta.addEventListener("input", () => upsertItem(copy));

    if (copy.dataset.type === "link") {
      bindLinkElement(copy);
    }

    if (copy.dataset.type === "ink") {
      const oldUrl = currentElement.dataset.downloadUrl || "";
      setupInkCanvas(copy, oldUrl);

      if (oldUrl) {
        try {
          const duplicated = await duplicateStoredFile(oldUrl, "ink.png", "image/png");
          copy.dataset.downloadUrl = duplicated.downloadURL;
          copy.dataset.publicId = duplicated.publicId;
          copy.dataset.mime = duplicated.mime || "image/png";
          copy.dataset.resourceType = duplicated.resourceType || "image";
          await copy._loadInkFromUrl(duplicated.downloadURL);
        } catch (err) {
          console.warn("ink copy failed:", err);
        }
      }
    }

    if (copy.dataset.type === "audio") {
      const transcript = currentElement._getAudioTranscript ? currentElement._getAudioTranscript() : "";
      setupAudioBox(copy, { transcript });

      const oldUrl = currentElement.dataset.downloadUrl || "";
      const oldMime = currentElement.dataset.mime || "audio/webm";
      const oldName = currentElement.dataset.fileName || "recording.webm";

      if (oldUrl) {
        try {
          const duplicated = await duplicateStoredFile(oldUrl, oldName, oldMime);
          copy.dataset.publicId = duplicated.publicId;
          copy.dataset.downloadUrl = duplicated.downloadURL;
          copy.dataset.mime = oldMime;
          copy.dataset.fileName = oldName;
          copy.dataset.resourceType = duplicated.resourceType || "video";
          const player = copy.querySelector('[data-audio="player"]');
          if (player) player.src = duplicated.downloadURL;
        } catch (err) {
          console.warn("audio copy failed:", err);
        }
      }
    }

    if (copy.dataset.type === "image") {
      if (currentElement.dataset.srcType === "cloudinary") {
        copy.dataset.srcType = "cloudinary";
        const oldUrl = currentElement.dataset.downloadUrl || "";
        const oldMime = currentElement.dataset.mime || "image/*";
        const oldName = currentElement.dataset.fileName || "image";

        if (oldUrl) {
          try {
            const duplicated = await duplicateStoredFile(oldUrl, oldName, oldMime);
            copy.dataset.publicId = duplicated.publicId;
            copy.dataset.downloadUrl = duplicated.downloadURL;
            copy.dataset.fileName = oldName;
            copy.dataset.mime = oldMime;
            copy.dataset.size = String(duplicated.size || 0);
            copy.dataset.resourceType = duplicated.resourceType || "image";
            const img = copy.querySelector("img");
            if (img) img.src = duplicated.downloadURL;
          } catch (err) {
            console.warn("image copy failed:", err);
          }
        }
      } else {
        copy.dataset.srcType = "url";
      }
    }

    if (copy.dataset.type === "file") {
      const oldUrl = currentElement.dataset.downloadUrl || "";
      const oldMime = currentElement.dataset.mime || "application/octet-stream";
      const oldName = currentElement.dataset.fileName || "file";

      if (oldUrl) {
        try {
          const duplicated = await duplicateStoredFile(oldUrl, oldName, oldMime);
          copy.dataset.publicId = duplicated.publicId;
          copy.dataset.downloadUrl = duplicated.downloadURL;
          copy.dataset.fileName = oldName;
          copy.dataset.mime = oldMime;
          copy.dataset.size = String(duplicated.size || 0);
          copy.dataset.resourceType = duplicated.resourceType || "raw";
          copy.style.zIndex = "10";

          const openBtn = copy.querySelector(".file-open-btn");
          const downloadLink = copy.querySelector(".file-download-link");
          const title = copy.querySelector(".file-title");
          const nameText = copy.querySelector(".file-name-text");
          const mimeText = copy.querySelector(".file-mime-text");
          const sizeText = copy.querySelector(".file-size-text");
          const previewWrap = copy.querySelector(".file-preview");

          if (title) title.textContent = `📎 ${oldName}`;
          if (nameText) nameText.textContent = oldName;
          if (mimeText) mimeText.textContent = oldMime;
          if (sizeText) sizeText.textContent = formatBytes(duplicated.size || 0);

          if (openBtn) {
            openBtn.onclick = (ev) => {
              ev.stopPropagation();
              safeOpen(duplicated.downloadURL);
            };
          }

          if (downloadLink) {
            downloadLink.href = duplicated.downloadURL;
            downloadLink.setAttribute("download", oldName);
          }

          if (previewWrap) {
            previewWrap.innerHTML = getPreviewHtml(duplicated.downloadURL, oldName, oldMime);
            await hydrateTextPreview(copy, duplicated.downloadURL, oldName, oldMime);
          }
        } catch (err) {
          console.warn("file copy failed:", err);
        }
      }
    }

    await upsertItem(copy);
    hideContextMenu();
    return;
  }

  if (action === "pin") {
    currentElement.dataset.pinned = "true";
    await upsertItem(currentElement);
    hideContextMenu();
    return;
  }

  if (action === "unpin") {
    currentElement.dataset.pinned = "false";
    await upsertItem(currentElement);
    hideContextMenu();
    return;
  }

  if (action === "bringToFront") {
    currentElement.style.zIndex = String(Date.now());
    await upsertItem(currentElement);
    hideContextMenu();
    return;
  }

  if (action === "sendToBack") {
    currentElement.style.zIndex = "0";
    await upsertItem(currentElement);
    hideContextMenu();
    return;
  }

  if (action === "delete") {
    await removeItem(currentElement);
    currentElement.remove();
    currentElement = null;
    hideContextMenu();
    return;
  }
});

/* =========================
   Realtime subscribe
========================= */
function removeFromDom(id) {
  const el = workspace.querySelector(`[data-id="${id}"]`);
  if (el) el.remove();
}

function renderFromDoc(data) {
  let el = workspace.querySelector(`[data-id="${data.id}"]`);

  const make = () => {
    const x = parseInt(data.left || "0", 10);
    const y = parseInt(data.top || "0", 10);

    if (data.type === "note") return createNote(x, y);
    if (data.type === "link") return createLink(data.url || "", x, y);
    if (data.type === "image") {
      const src = data.srcType === "cloudinary" ? (data.downloadURL || "") : (data.url || "");
      return createImage(src, x, y);
    }
    if (data.type === "youtube") return createYoutube(data.src || "", x, y);
    if (data.type === "file") return createFileCard(data, x, y);
    if (data.type === "ink") return createInk(x, y);
    if (data.type === "audio") return createAudioBox(x, y);
    return null;
  };

  if (!el) {
    el = make();
    if (!el) return;

    workspace.appendChild(el);
    ensureMeta(el, data.type);
    el.dataset.id = data.id;

    makeDraggable(el);

    const ta = el.querySelector("textarea");
    if (ta) ta.addEventListener("input", () => upsertItem(el));

    if (data.type === "ink") {
      setupInkCanvas(el, data.downloadURL || "");
    }

    if (data.type === "audio") {
      setupAudioBox(el, {
        transcript: data.transcript || "",
        publicId: data.publicId || "",
        downloadURL: data.downloadURL || "",
        fileName: data.fileName || "",
        mime: data.mime || "",
        resourceType: data.resourceType || ""
      });
    }

    if (data.type === "link") {
      bindLinkElement(el);
    }
  }

  el.dataset.type = data.type;
  el.style.left = data.left || el.style.left;
  el.style.top = data.top || el.style.top;
  if (data.width) el.style.width = data.width;
  if (data.height) el.style.height = data.height;
  if (data.zIndex) el.style.zIndex = data.zIndex;
  el.dataset.pinned = data.pinned ? "true" : "false";
  el.dataset.uploading = data.uploading ? "true" : "false";
  el.style.backgroundColor = data.bg || "";

  if (data.type === "note") {
    const ta = el.querySelector("textarea");
    if (ta) {
      ta.value = data.text || "";
      if (data.fontFamily) ta.style.fontFamily = data.fontFamily;
      if (data.fontSize) ta.style.fontSize = data.fontSize;
    }
  }

  if (data.type === "link") {
    const input = el.querySelector(".link-url-input");
    const iframe = el.querySelector(".link-frame");
    if (input) input.value = data.url || "";
    if (iframe && data.url) iframe.src = data.url;
  }

  if (data.type === "youtube") {
    const iframe = el.querySelector(".yt-frame");
    if (iframe && data.src) iframe.src = data.src;
  }

  if (data.type === "file") {
    el.dataset.downloadUrl = data.downloadURL || "";
    el.dataset.fileName = data.fileName || "";
    el.dataset.mime = data.mime || "";
    el.dataset.size = String(data.size || 0);
    el.dataset.publicId = data.publicId || "";
    el.dataset.resourceType = data.resourceType || "";
    el.style.zIndex = data.zIndex || "10";

    const title = el.querySelector(".file-title");
    const nameText = el.querySelector(".file-name-text");
    const mimeText = el.querySelector(".file-mime-text");
    const sizeText = el.querySelector(".file-size-text");
    const downloadLink = el.querySelector(".file-download-link");
    const openBtn = el.querySelector(".file-open-btn");
    const previewWrap = el.querySelector(".file-preview");

    if (title) title.textContent = `📎 ${data.fileName || "file"}`;
    if (nameText) nameText.textContent = data.fileName || "file";
    if (mimeText) mimeText.textContent = data.mime || "-";
    if (sizeText) sizeText.textContent = formatBytes(Number(data.size || 0));

    if (downloadLink) {
      downloadLink.href = data.downloadURL || "#";
      downloadLink.setAttribute("download", data.fileName || "file");
    }

    if (openBtn) {
      openBtn.onclick = (ev) => {
        ev.stopPropagation();
        const url = data.downloadURL || "";
        if (!url) {
          alert("파일 URL이 없습니다.");
          return;
        }
        safeOpen(url);
      };
    }

    if (previewWrap) {
      previewWrap.innerHTML = getPreviewHtml(
        data.downloadURL || "",
        data.fileName || "file",
        data.mime || ""
      );
      hydrateTextPreview(el, data.downloadURL || "", data.fileName || "file", data.mime || "");
    }
  }

  if (data.type === "ink") {
    el.dataset.downloadUrl = data.downloadURL || "";
    el.dataset.mime = data.mime || "";
    el.dataset.publicId = data.publicId || "";
    el.dataset.resourceType = data.resourceType || "";
    if (data.downloadURL && el._loadInkFromUrl) {
      el._loadInkFromUrl(data.downloadURL);
    }
  }

  if (data.type === "audio") {
    el.dataset.downloadUrl = data.downloadURL || "";
    el.dataset.fileName = data.fileName || "";
    el.dataset.mime = data.mime || "";
    el.dataset.publicId = data.publicId || "";
    el.dataset.resourceType = data.resourceType || "";
    if (el._setAudioTranscript) el._setAudioTranscript(data.transcript || "");
    const player = el.querySelector('[data-audio="player"]');
    if (player && data.downloadURL) player.src = data.downloadURL;
  }

  if (data.type === "image") {
    if (data.srcType === "cloudinary") {
      el.dataset.srcType = "cloudinary";
      el.dataset.downloadUrl = data.downloadURL || "";
      el.dataset.fileName = data.fileName || "";
      el.dataset.mime = data.mime || "";
      el.dataset.size = String(data.size || 0);
      el.dataset.publicId = data.publicId || "";
      el.dataset.resourceType = data.resourceType || "";
      const img = el.querySelector("img");
      if (img && data.downloadURL) img.src = data.downloadURL;
    } else {
      el.dataset.srcType = "url";
      const img = el.query
            if (img && data.url) img.src = data.url;
    }
  }

  if (data.uploading) {
    setUploadingState(el, true, "업로드 중…");
  } else {
    setUploadingState(el, false);
  }

  ensureWorkspaceFitsElement(el);
}

function subscribeBoard(boardName) {
  if (!boardName) return;

  if (unsubscribeBoard) unsubscribeBoard();
  workspace.querySelectorAll(".note, .frame-box, .ink-wrap, .file-card").forEach((el) => el.remove());
  currentElement = null;
  setWorkspaceSize(3000, 2000);

  if (syncState) syncState.textContent = "sync: loading…";

  const q = query(collection(db, "boards", boardName, "items"));
  unsubscribeBoard = onSnapshot(
    q,
    (snap) => {
      snap.docChanges().forEach((ch) => {
        const data = { ...ch.doc.data(), id: ch.doc.id };
        if (ch.type === "removed") removeFromDom(data.id);
        else renderFromDoc(data);
      });

      recalcWorkspaceBoundsFromDom();

      if (syncState) syncState.textContent = "sync: live";
    },
    (err) => {
      console.error(err);
      if (syncState) syncState.textContent = "sync: error";
    }
  );
}

/* =========================
   Top controls
========================= */
bindTapPress(loadBoardBtn, () => {
  const name = getBoardName();
  if (!name) return alert("보드 닉네임 입력");
  setBoardName(name);
  subscribeBoard(name);
});

bindTapPress(newBoardBtn, async () => {
  const nameRaw = prompt("새 보드 닉네임?");
  if (!nameRaw) return;
  const name = normalizeBoardName(nameRaw);
  setBoardName(name);
  await ensureBoardMeta(name);
  subscribeBoard(name);
});

bindTapPress(searchBtn, async () => {
  const keyword = normalizeBoardName((boardNameInput?.value || "").trim());
  if (!keyword) return;

  if (searchResults) searchResults.textContent = "검색 중…";

  const q = query(collection(db, "boards"), where("name", "==", keyword));
  const snap = await getDocs(q);

  searchResults.innerHTML = "";
  if (snap.empty) {
    searchResults.textContent = "검색 결과 없음";
    return;
  }

  snap.forEach((d) => {
    const div = document.createElement("div");
    div.textContent = d.id;
    div.style.cursor = "pointer";
    div.style.padding = "6px 8px";
    div.style.borderRadius = "10px";
    div.style.border = "1px solid #ddd";
    div.addEventListener("click", () => {
      setBoardName(d.id);
      subscribeBoard(d.id);
    });
    searchResults.appendChild(div);
  });
});

/* =========================
   Init from hash
========================= */
const initial = (location.hash || "").replace("#", "");
if (initial) {
  const name = normalizeBoardName(initial);
  setBoardName(name);
  subscribeBoard(name);
} else {
  if (syncState) syncState.textContent = "sync: idle";
}

setWorkspaceSize(boardWidth, boardHeight);

window.addEventListener("resize", () => {
  setWorkspaceSize(boardWidth, boardHeight);
});
