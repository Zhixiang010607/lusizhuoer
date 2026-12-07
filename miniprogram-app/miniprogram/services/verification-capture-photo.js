const { prepareCustomerCapture } = require("./customer-capture-photo");

const MAX_ORIGINAL_BYTES = 3 * 1024 * 1024;
const MAX_THUMBNAIL_BYTES = 350 * 1024;

function nativeCall(start, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), 12000);
    const done = fn => value => { clearTimeout(timer); fn(value); };
    try { start(done(resolve), done(() => reject(new Error(message)))); }
    catch (_) { clearTimeout(timer); reject(new Error(message)); }
  });
}

function sameAspect(source, result) {
  const ratio = info => Math.max(info.imageWidth, info.imageHeight) / Math.min(info.imageWidth, info.imageHeight);
  return Math.abs(ratio(result) / ratio(source) - 1) <= Math.max(.01, 2 / Math.min(result.imageWidth, result.imageHeight));
}

async function drawJpeg(path, getCanvas, edge, quality) {
  if (typeof getCanvas !== "function") throw new Error("核销照片处理组件未就绪，请退出小程序后重试");
  const canvas = await nativeCall((success, fail) => Promise.resolve(getCanvas()).then(success, fail), "核销照片处理组件未就绪，请退出小程序后重试");
  if (!canvas || typeof canvas.createImage !== "function") throw new Error("核销照片处理组件未就绪，请退出小程序后重试");
  try {
    const image = canvas.createImage();
    await nativeCall((success, fail) => { image.onload = success; image.onerror = fail; image.src = path; }, "核销照片读取失败，请重新拍摄");
    const sourceWidth = Number(image.width), sourceHeight = Number(image.height);
    if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) throw new Error("核销照片尺寸读取失败，请重新拍摄");
    const scale = Math.min(1, edge / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale)), height = Math.max(1, Math.round(sourceHeight * scale));
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const result = await nativeCall((success, fail) => wx.canvasToTempFilePath({ canvas,
      x: 0, y: 0, width, height, destWidth: width, destHeight: height,
      fileType: "jpg", quality, success, fail }), "核销照片处理失败，请重新拍摄");
    const outputPath = String(result.tempFilePath || "").trim();
    if (!outputPath) throw new Error("核销照片处理未返回文件，请重新拍摄");
    return outputPath;
  } finally { canvas.width = 1; canvas.height = 1; }
}

function jpegWithin(result, edge, bytes) {
  return /^data:image\/jpeg;base64,/.test(result.imageBase64 || "")
    && result.originalBytes > 0 && result.originalBytes <= bytes
    && result.imageWidth > 0 && result.imageHeight > 0
    && Math.max(result.imageWidth, result.imageHeight) <= edge;
}

async function convertJpeg(source, options, attempts, maxEdge, maxBytes) {
  let lastError;
  for (const attempt of attempts) {
    try {
      const path = await drawJpeg(source.originalPath, options.getCanvas, attempt.edge, attempt.quality);
      const result = await prepareCustomerCapture({ originalPath: path }, options);
      if (!jpegWithin(result, maxEdge, maxBytes) || !sameAspect(source, result)) throw new Error("核销照片处理结果不完整，请重新拍摄");
      return result;
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error("核销照片处理失败，请重新拍摄");
}

async function prepareVerificationCapture(capture, options = {}) {
  let original = await prepareCustomerCapture(capture, options);
  if (!jpegWithin(original, 4000, MAX_ORIGINAL_BYTES)) {
    original = await convertJpeg(original, options, [{ edge: 2000, quality: .92 }, { edge: 1600, quality: .88 }], 4000, MAX_ORIGINAL_BYTES);
  }
  // Both artifacts depict the same accepted full frame; every thumbnail retry
  // starts from that frame rather than another thumbnail.
  const thumbnail = await convertJpeg(original, options, [{ edge: 640, quality: .8 }, { edge: 480, quality: .65 }], 640, MAX_THUMBNAIL_BYTES);
  return { ...original, thumbnailPath: thumbnail.originalPath, thumbnailBase64: thumbnail.imageBase64,
    thumbnailBytes: thumbnail.originalBytes };
}

module.exports = { prepareVerificationCapture };
