// Customer enrolment only. Do not change the shared camera or verification photos.
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_EDGE = { jpeg: 4000, png: 2000 };
const QUALITIES = [92, 88, 80];
const CANVAS_ATTEMPTS = [{ edge: 2000, quality: .92 }, { edge: 1600, quality: .88 }];

function photoError(message, code) { const error = new Error(message); error.photoCode = code; return error; }
function call(start, message, code, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(photoError(message, code)), timeout);
    const done = callback => value => { clearTimeout(timer); callback(value); };
    try { start(done(resolve), done(() => reject(photoError(message, code)))); }
    catch (_) { clearTimeout(timer); reject(photoError(message, code)); }
  });
}

// Only a metadata fallback: real face decoding/quality/liveness stays on the server.
// Some WeChat hosts can read a temporary file but getImageInfo cannot open it.
function headerInfo(buffer) {
  const a = new Uint8Array(buffer), n = a.length;
  const u16 = i => a[i] * 256 + a[i + 1];
  const u32 = i => a[i] * 16777216 + a[i + 1] * 65536 + a[i + 2] * 256 + a[i + 3];
  if (n >= 33 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => a[i] === v)
      && u32(8) === 13 && [73, 72, 68, 82].every((v, i) => a[12 + i] === v)) {
    const width = u32(16), height = u32(20);
    if (width > 0 && height > 0 && width <= 0x7fffffff && height <= 0x7fffffff) return { type: "png", width, height };
  }
  if (n >= 4 && a[0] === 255 && a[1] === 216) {
    let i = 2;
    while (i + 1 < n) {
      if (a[i++] !== 255) break;
      while (i < n && a[i] === 255) i++;
      const marker = a[i++];
      if (marker === 217 || marker === 218 || marker === 0) break;
      if (marker === 1 || marker >= 208 && marker <= 215) continue;
      if (i + 2 > n) break;
      const length = u16(i);
      if (length < 2 || i + length > n) break;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
        const components = a[i + 7];
        if (length === 8 + components * 3 && components >= 1 && components <= 4) {
          const height = u16(i + 3), width = u16(i + 5);
          if (width && height) return { type: "jpeg", width, height };
        }
        break;
      }
      i += length;
    }
  }
  throw photoError("无法读取照片尺寸，请重新拍摄（P02）", "P02");
}

async function metadata(path) {
  const file = await call((success, fail) => wx.getFileSystemManager().getFileInfo({ filePath: path, success, fail }),
    "照片文件读取失败，请重新拍摄（P02）", "P02");
  const bytes = Number(file.size);
  if (!Number.isInteger(bytes) || bytes <= 0) throw photoError("照片文件读取失败，请重新拍摄（P02）", "P02");
  let image;
  try {
    image = await call((success, fail) => wx.getImageInfo({ src: path, success, fail }),
      "照片尺寸读取失败（P02）", "P02");
    const type = String(image.type || "").toLowerCase().replace(/^jpg$/, "jpeg");
    const width = Number(image.width), height = Number(image.height);
    if (!type || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new Error("metadata");
    return { type, width, height, bytes };
  } catch (_) {
    const read = await call((success, fail) => wx.getFileSystemManager().readFile({
      filePath: path, position: 0, length: Math.min(bytes, 1024 * 1024), success, fail
    }), "照片文件读取失败，请重新拍摄（P02）", "P02");
    if (!read.data || typeof read.data === "string") throw photoError("照片尺寸读取失败，请重新拍摄（P02）", "P02");
    return { ...headerInfo(read.data), bytes };
  }
}

function withinLimits(info) {
  return Boolean(MAX_EDGE[info.type]) && Math.max(info.width, info.height) <= MAX_EDGE[info.type] && info.bytes <= MAX_BYTES;
}
function sameAspect(source, output) {
  const sourceRatio = Math.max(source.width, source.height) / Math.min(source.width, source.height);
  const outputRatio = Math.max(output.width, output.height) / Math.min(output.width, output.height);
  return Math.abs(outputRatio / sourceRatio - 1) <= Math.max(.01, 2 / Math.min(output.width, output.height));
}
function assertOutput(source, output) {
  if (!MAX_EDGE[output.type] || Math.max(output.width, output.height) > MAX_EDGE[output.type]) {
    throw photoError("照片缩放未生效，请更新微信后重试（P03）", "P03");
  }
  if (output.bytes > MAX_BYTES) throw photoError("照片仍超过大小限制，请重新拍摄（P05）", "P05");
  if (!sameAspect(source, output)) throw photoError("照片比例异常，请重新拍摄（P06）", "P06");
}
async function payload(path, info, capture) {
  const read = await call((success, fail) => wx.getFileSystemManager().readFile({ filePath: path, encoding: "base64", success, fail }),
    "照片内容读取失败，请重新拍摄（P02）", "P02");
  const data = String(read.data || "");
  if (!data) throw photoError("照片内容读取失败，请重新拍摄（P02）", "P02");
  return { ...capture, originalPath: path, imageBase64: `data:image/${info.type};base64,${data}`,
    imageWidth: info.width, imageHeight: info.height, originalBytes: info.bytes };
}
async function canvasPhoto(path, source, getCanvas, attempt) {
  const canvas = await call((success, fail) => Promise.resolve(getCanvas()).then(success, fail),
    "照片缩放组件未就绪，请退出小程序后重试（P04）", "P04");
  if (!canvas || typeof canvas.createImage !== "function") throw photoError("照片缩放组件未就绪，请退出小程序后重试（P04）", "P04");
  try {
    const image = canvas.createImage();
    await call((success, fail) => { image.onload = success; image.onerror = fail; image.src = path; },
      "照片解码失败，请重新拍摄（P07）", "P07");
    const decoded = { width: Number(image.width), height: Number(image.height) };
    if (!decoded.width || !decoded.height || !sameAspect(source, decoded)) throw photoError("照片比例异常，请重新拍摄（P06）", "P06");
    const scale = Math.min(1, attempt.edge / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale)), height = Math.max(1, Math.round(decoded.height * scale));
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, width, height);
    // Five arguments draw the complete decoded source; no source crop rectangle.
    context.drawImage(image, 0, 0, width, height);
    const result = await call((success, fail) => wx.canvasToTempFilePath({ canvas,
      x: 0, y: 0, width, height, destWidth: width, destHeight: height,
      fileType: "jpg", quality: attempt.quality, success, fail }),
    "照片缩放失败，请退出小程序后重试（P07）", "P07");
    return String(result.tempFilePath || "").trim();
  } finally { canvas.width = 1; canvas.height = 1; }
}
async function prepareCustomerCapture(capture, options = {}) {
  const path = String(capture?.originalPath || "").trim();
  if (!path) throw photoError("现场照片已失效，请重新拍摄", "P01");
  let source;
  try { source = await metadata(path); }
  catch (_) { throw photoError("无法读取现场照片，请重新拍摄（P01）", "P01"); }
  if (withinLimits(source)) return payload(path, source, capture);
  let lastError = photoError("照片缩放失败，请更新微信后重试（P07）", "P07");
  if (typeof wx.compressImage === "function") {
    for (const quality of QUALITIES) {
      try {
        const request = { src: path, quality };
        const edge = Math.min(Math.max(source.width, source.height), MAX_EDGE[source.type] || 2000);
        if (source.width >= source.height) request.compressedWidth = edge;
        else request.compressedHeight = edge;
        const compressed = await call((success, fail) => wx.compressImage({ ...request, success, fail }),
          "照片缩放失败，请更新微信后重试（P07）", "P07");
        const outputPath = String(compressed.tempFilePath || "").trim();
        if (!outputPath) throw photoError("照片缩放未返回文件，请重试（P07）", "P07");
        const output = await metadata(outputPath); assertOutput(source, output);
        return await payload(outputPath, output, capture);
      } catch (error) { lastError = error; }
    }
  }
  // Only the customer page owns this fallback canvas. Every attempt uses the source.
  if (typeof options.getCanvas === "function") {
    for (const attempt of CANVAS_ATTEMPTS) {
      try {
        const outputPath = await canvasPhoto(path, source, options.getCanvas, attempt);
        const output = await metadata(outputPath); assertOutput(source, output);
        return await payload(outputPath, output, capture);
      } catch (error) { lastError = error; }
    }
  }
  // Never upload the original rejected photo or bypass face quality/liveness.
  throw lastError?.photoCode ? lastError : photoError("照片处理失败，请重新拍摄（P07）", "P07");
}
module.exports = { prepareCustomerCapture };
