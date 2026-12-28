"use strict";

// CloudBase PG Storage TUS, signed variant. Keep temporary paths, signed
// credentials and upload locations in memory, never in page data or logs.
const { callStaff } = require("../../services/api");
const { envId } = require("../../config/env");
const ORIGIN = `https://${envId}.api.tcloudbasegateway.com`;
const ROOT = "/v1/storages/upload/resumable";
const CHUNK = 4 * 1024 * 1024;
const MAX = 500 * 1024 * 1024;
const jobs = new Map();
const listeners = new Set();
const ownerKey = (session) => JSON.stringify([session.uid, session.staffId, session.loginAt]);
const issue = (message, code) => Object.assign(new Error(message), { code });
function current(owner) {
  const data = getApp().globalData;
  return data.startupReady === true && data.session?.role === "hq" && owner.role === "hq"
    && Boolean(owner.staffId && owner.uid) && ownerKey(data.session) === ownerKey(owner);
}
function guard(job) {
  if (jobs.get(job.key) !== job || !current(job.owner)) throw issue("上传已停止", "STOP");
}
function view(owner) {
  const job = current(owner) && jobs.get(ownerKey(owner));
  if (!job) return null;
  const { title, bytes } = job.input;
  return { id: job.input.clientRequestId, title, bytes, transferred: job.offset, percent: Math.floor(100 * job.offset / bytes),
    stage: job.stage, error: job.error, publishing: job.stage === "正在发布" && !job.error };
}
function emit(job, material) {
  for (const fn of listeners) {
    try { fn(job.key, material); } catch (_) {}
  }
}
function subscribe(owner, callback) {
  const fn = (key, material) => { if (key === ownerKey(owner) && current(owner)) callback(view(owner), material); };
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function bounded(work, ms, abort) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(issue("网络超时，请继续上传", "TRANSIENT"));
      try { abort?.(); } catch (_) {}
    }, ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
async function read(path, position, length) {
  const result = await bounded(new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
    filePath: path, position, length, success: resolve, fail: reject
  })), 30000);
  if (result.data?.byteLength !== length) throw issue("视频读取不完整，请重新选择", "FILE");
  return result.data;
}
async function choose() {
  const result = await new Promise((resolve, reject) => wx.chooseMedia({
    count: 1, mediaType: ["video"], sourceType: ["album"], sizeType: ["original"],
    success: resolve, fail: reject
  }));
  const file = result.tempFiles?.[0];
  const bytes = Number(file?.size);
  const path = file?.tempFilePath;
  if (!path || !Number.isSafeInteger(bytes) || bytes < 16 || bytes > MAX) {
    throw issue("请选择不超过 500 MB 的视频", "FILE");
  }
  const header = new DataView(await read(path, 0, 16));
  const fourCC = (i) => String.fromCharCode(...[0,1,2,3].map(n => header.getUint8(i+n)));
  const mov = fourCC(8) === "qt  ";
  if (header.getUint32(0) < 16 || header.getUint32(0) > bytes || fourCC(4) !== "ftyp" ||
      (!mov && !/^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|hvc1|hev1)$/.test(fourCC(8)))) {
    throw issue("请选择 MP4 或 MOV 视频", "FILE");
  }
  return { kind: "VIDEO", bytes, path, thumbnail: file.thumbTempFilePath || "", name: mov ? "相册视频.mov" : "相册视频.mp4",
    mimeType: mov ? "video/quicktime" : "video/mp4" };
}
// Resize only WeChat's local thumbnail. Never read the full movie to make a cover.
async function albumCover(path) {
  if (!path) return "";
  const canvas = wx.createOffscreenCanvas({ type: "2d", width: 1, height: 1 });
  const image = canvas.createImage();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = reject;
    image.src = path;
  });
  if (!image.width || !image.height) return "";
  const ratio = Math.min(1, 320 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return encodePreview(canvas);
}

function encodePreview(canvas) {
  const jpeg = canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
  return jpeg?.startsWith("/9j/") && jpeg.length <= 87384 ? jpeg : "";
}

// Some album providers omit the thumbnail. Decode one local frame only,
// with no network requests or full-resolution canvas allocation.
async function videoPreview(file) {
  const preview = await bounded(albumCover(file.thumbnail), 1000).catch(() => "");
  if (preview || !wx.createVideoDecoder || !wx.createOffscreenCanvas) return preview;
  const decoder = wx.createVideoDecoder();
  try {
    const frame = await bounded(Promise.resolve(decoder.start({ source: file.path, mode: 1 }))
      .then(() => decoder.getFrameData()), 1200);
    const { width, height, data } = frame || {};
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
        width * height > 4096 * 2160 || data?.byteLength !== width * height * 4) return "";
    const scale = Math.min(1, 320 / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    const canvas = wx.createOffscreenCanvas({ type: "2d", width: w, height: h });
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(w, h);
    const pixels = new Uint32Array(data);
    const dst = new Uint32Array(image.data.buffer);
    for (let y = 0; y < h; y++) {
      const row = Math.floor(y * height / h) * width;
      for (let x = 0; x < w; x++) dst[y*w+x] = pixels[row + Math.floor(x * width / w)];
    }
    ctx.putImageData(image, 0, 0);
    return encodePreview(canvas);
  } finally {
    Promise.resolve(decoder.remove()).catch(() => {});
  }
}

function metadata(input, name) {
  const fields = { bucketName: "training-videos", objectName: name, contentType: input.mimeType, cacheControl: "0" };
  return Object.keys(fields).map(key => {
    const ascii = new Uint8Array(Array.from(fields[key], char => char.charCodeAt(0)));
    return key + " " + wx.arrayBufferToBase64(ascii.buffer);
  }).join(",");
}
function locationFor(value) {
  const loc = String(value || "");
  const path = loc.startsWith(ORIGIN + "/") ? loc.slice(ORIGIN.length) : loc;
  // A Location must never redirect a scoped upload signature to a third party.
  if (!path.startsWith(ROOT + "/") || /[\\#\s]|\.\.|%2e/i.test(path) || path === ROOT + "/sign") {
    throw issue("视频续传地址无效，请稍后重试", "LOCATION");
  }
  return ORIGIN + path;
}
function offsetOf(headers, job, expected) {
  const offset = Number(headers["upload-offset"]);
  if (!/^\d+$/.test(headers["upload-offset"]) || !Number.isSafeInteger(offset)
      || offset < job.offset || offset > job.input.bytes || (expected != null && offset !== expected)
      || (headers["upload-length"] != null && Number(headers["upload-length"]) !== job.input.bytes)) {
    throw issue("续传进度未确认，请重试", "OFFSET");
  }
  job.offset = offset;
  emit(job);
}
async function request(job, method, extra = {}, data) {
  guard(job);
  let task;
  const timeout = 180000;
  const header = { "Tus-Resumable": "1.0.0", "x-signature": job.token, ...extra };
  // CloudBase only routes POST to session creation. Each chunk requires PATCH.
  const work = new Promise((resolve, reject) => {
    task = wx.request({
      url: job.url || ORIGIN + ROOT + "/sign", method,
      header, ...(data ? { data } : {}), timeout, enableHttp2: true, dataType: "text", responseType: "text",
      success: resolve, fail: () => reject(issue("视频上传中断，请继续上传", "TRANSIENT"))
    });
    job.abort = () => {
      reject(issue("已停止", "STOP"));
      task?.abort?.();
    };
  });
  let res;
  try { res = await bounded(work, timeout, () => task?.abort?.()); }
  finally { job.abort = null; }
  guard(job);
  const code = Number(res.statusCode);
  if (!(code >= 200 && code < 300)) {
    const retry = [408,409,429,499].includes(code) || code >= 500;
    throw issue("视频上传未完成，请重试", retry ? "TRANSIENT" : code);
  }
  const headers = {};
  for (const key of Object.keys(res.header || {})) headers[key.toLowerCase()] = res.header[key];
  return headers;
}
// After all bytes are acknowledged, only publication metadata is needed.
// A cold start must not require selecting or transmitting 500 MiB again.
const receiptKey = owner => "training-video-receipt-v1-" + owner.staffId;
function clearReceipt(job) {
  try {
    const key = receiptKey(job.owner);
    if (wx.getStorageSync(key)?.input?.clientRequestId === job.input.clientRequestId) wx.removeStorageSync(key);
  } catch (_) {}
}
function recover(owner) {
  if (!current(owner)) return;
  const key = ownerKey(owner);
  if (jobs.has(key)) return;
  let receipt;
  try { receipt = wx.getStorageSync(receiptKey(owner)); } catch (_) { return; }
  const input = receipt?.input;
  if (!input || !Number.isSafeInteger(input.bytes) || input.bytes < 16 || input.bytes > MAX ||
      !/^[\w-]{16,64}$/.test(input.clientRequestId) || typeof input.title !== "string") return;
  const ext = input.mimeType === "video/mp4" ? "mp4" : "mov";
  const name = `pg://training-videos/training-videos/${owner.staffId}/${input.clientRequestId}.${ext}`;
  if (receipt.reference !== name) return;
  const { title, bytes, mimeType, clientRequestId } = input;
  const job = { owner: { ...owner }, key, input: { title, bytes, mimeType, clientRequestId, ...(input.settings ? { settings: input.settings } : {}) },
    reference: name, offset: bytes };
  jobs.set(key, job);
  return run(job);
}
async function confirm(job) {
  guard(job);
  if (job.offset === job.input.bytes) {
    try { wx.setStorageSync(receiptKey(job.owner), { input: job.input, reference: job.reference }); } catch (_) {}
  }
  job.stage = "正在发布";
  emit(job);
  const coverJpeg = await job.preview;
  guard(job);
  const result = await bounded(callStaff("confirmTrainingVideoUpload", {
    ...job.input, reference: job.reference, ...(coverJpeg ? { coverJpeg } : {})
  }), 45000);
  guard(job);
  const row = result?.material;
  if (!/^[1-9]\d*$/.test(String(row?.id)) || row.status !== "PUBLISHED" || row.kind !== "VIDEO" ||
      row.bytes !== job.input.bytes || row.title !== job.input.title) {
    throw issue("视频发布尚未确认", "PENDING");
  }
  clearReceipt(job);
  jobs.delete(job.key);
  emit(job, row);
}
async function sign(job) {
  guard(job);
  const result = await bounded(callStaff("beginTrainingVideoUpload", job.input), 45000);
  guard(job);
  const ext = job.input.mimeType === "video/mp4" ? "mp4" : "mov";
  const name = `training-videos/${job.owner.staffId}/${job.input.clientRequestId}.${ext}`;
  if (!result?.token || result.reference !== "pg://training-videos/" + name) throw issue("视频上传授权失败", "SIGN");
  job.token = result.token;
  job.name = name;
  job.reference = result.reference;
}
async function transfer(job) {
  if (job.offset === job.input.bytes) return confirm(job);
  if (!job.token) await sign(job);
  let recover = Boolean(job.url);
  let retries = 0;
  while (job.offset < job.input.bytes) {
    guard(job);
    try {
      if (!job.url) {
        const headers = await request(job, "POST", {
          "Upload-Length": String(job.input.bytes), "Upload-Metadata": metadata(job.input, job.name)
        });
        job.url = locationFor(headers.location);
      } else if (recover) {
        // Only after an interruption. Never poll a healthy connection.
        const headers = await request(job, "HEAD");
        offsetOf(headers, job);
        recover = false;
        if (job.offset === job.input.bytes) break;
      }
      job.stage = "正在上传";
      const length = Math.min(CHUNK, job.input.bytes - job.offset);
      const buffer = await read(job.path, job.offset, length);
      guard(job);
      job.lastPart = job.offset + length === job.input.bytes;
      const headers = await request(job, "PATCH", {
        "Content-Type": "application/offset+octet-stream", "Upload-Offset": String(job.offset)
      }, buffer);
      offsetOf(headers, job, job.offset + length);
      retries = 0;
    } catch (error) {
      guard(job);
      // Cloud storage may retire a completed TUS session before the last
      // callback reaches us. Reconcile the original object before restarting.
      if (job.url && [404,410].includes(error.code)) {
        if (job.lastPart) {
          try { return await confirm(job); }
          catch (e) { if (e.code !== "TRAINING_MATERIAL_UPLOAD_INCOMPLETE") throw e; }
        }
        job.url = "";
        job.offset = 0;
        job.lastPart = false;
        throw issue("续传已过期，请重新上传", "EXPIRED");
      }
      if ([401,403].includes(error.code)) job.token = "";
      if (!["TRANSIENT","OFFSET"].includes(error.code) || ++retries > 2) throw error;
      recover = Boolean(job.url);
      job.stage = "正在恢复上传";
      emit(job);
      await new Promise(resolve => setTimeout(resolve, retries * 500));
    }
  }
  return confirm(job);
}
async function run(job) {
  job.error = "";
  job.stage = job.url ? "正在恢复上传" : "准备上传";
  emit(job);
  try { await transfer(job); }
  catch (error) {
    if (!current(job.owner) || error.code === "STOP") {
      if (jobs.get(job.key) === job) jobs.delete(job.key);
      return;
    }
    job.error = error.code === "FORBIDDEN" ? "当前账号没有上传权限"
      : error.code === "TRAINING_MATERIAL_DELETED" ? "视频已删除，请移除任务"
      : ["TRAINING_MATERIAL_FORMAT_INVALID", "TRAINING_MATERIAL_TYPE_INVALID"].includes(error.code) ? "文件校验失败，请移除任务后重新选择"
      : job.offset === job.input.bytes ? "视频已上传，请重试发布"
      : error.code === "EXPIRED" ? error.message : "上传中断，请检查网络后重试";
    job.stage = "上传未完成";
    emit(job);
  }
}
function start(owner, file, title, clientRequestId, settings) {
  const key = ownerKey(owner);
  if (!current(owner) || jobs.has(key) || !file.path || !title.trim() || !Number.isSafeInteger(file.bytes)
      || file.bytes < 16 || file.bytes > MAX) throw issue("请先处理当前上传任务", "BUSY");
  const job = { owner: { ...owner }, key, input: { title, clientRequestId, bytes: file.bytes, mimeType: file.mimeType, ...(settings ? { settings: { ...settings } } : {}) },
    path: file.path, offset: 0,
    preview: videoPreview(file).catch(() => "") };
  jobs.set(key, job);
  return run(job);
}
function retry(owner) {
  const job = jobs.get(ownerKey(owner));
  if (job?.error && current(owner)) return run(job);
}
function cancel(owner) {
  const job = jobs.get(ownerKey(owner));
  if (!job || !current(owner) || (job.stage === "正在发布" && !job.error)) return;
  jobs.delete(job.key);
  clearReceipt(job);
  job.abort?.();
  emit(job);
}
module.exports = { choose, start, subscribe, view, retry, cancel, recover };
