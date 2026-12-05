// Customer enrolment only. Do not change the shared camera or verification photos.
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_EDGE = { jpeg: 4000, png: 2000 };
const QUALITIES = [92, 88, 80];

function photoError(message) { return new Error(message); }

async function metadata(path) {
  const [image, file] = await Promise.all([
    new Promise((resolve, reject) => wx.getImageInfo({ src: path, success: resolve, fail: reject })),
    new Promise((resolve, reject) => wx.getFileSystemManager().getFileInfo({ filePath: path, success: resolve, fail: reject }))
  ]);
  const type = String(image.type || "").toLowerCase().replace(/^jpg$/, "jpeg");
  const width = Number(image.width), height = Number(image.height), bytes = Number(file.size);
  if (!MAX_EDGE[type] || !Number.isInteger(width) || !Number.isInteger(height)
      || width <= 0 || height <= 0 || !Number.isInteger(bytes) || bytes <= 0) {
    throw photoError("无法确认照片格式和尺寸，请重新拍摄");
  }
  return { type, width, height, bytes };
}

function withinLimits(info) {
  return Math.max(info.width, info.height) <= MAX_EDGE[info.type] && info.bytes <= MAX_BYTES;
}

function sameAspect(source, output) {
  const sourceRatio = Math.max(source.width, source.height) / Math.min(source.width, source.height);
  const outputRatio = Math.max(output.width, output.height) / Math.min(output.width, output.height);
  const tolerance = Math.max(.01, 2 / Math.min(output.width, output.height));
  return Math.abs(outputRatio / sourceRatio - 1) <= tolerance;
}

async function payload(path, info, capture) {
  const imageBase64 = await new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
    filePath: path, encoding: "base64", success: (result) => {
      const data = String(result.data || "");
      if (!data) return reject(photoError("照片内容读取失败，请重新拍摄"));
      resolve(`data:image/${info.type};base64,${data}`);
    }, fail: () => reject(photoError("照片内容读取失败，请重新拍摄"))
  }));
  return { ...capture, originalPath: path, imageBase64,
    imageWidth: info.width, imageHeight: info.height, originalBytes: info.bytes };
}

async function prepareCustomerCapture(capture) {
  const path = String(capture?.originalPath || "").trim();
  if (!path) throw photoError("现场照片已失效，请重新拍摄");
  let source;
  try { source = await metadata(path); }
  catch (_) { throw photoError("无法读取现场照片，请重新拍摄"); }
  if (withinLimits(source)) return payload(path, source, capture);
  if (typeof wx.compressImage !== "function") throw photoError("请更新微信后重新拍摄，当前版本无法处理高像素照片");

  for (const quality of QUALITIES) {
    try {
      const request = { src: path, quality };
      const edge = Math.min(Math.max(source.width, source.height), MAX_EDGE[source.type]);
      // Specify only the long edge. WeChat calculates the other edge without cropping.
      if (source.width >= source.height) request.compressedWidth = edge;
      else request.compressedHeight = edge;
      const compressed = await new Promise((resolve, reject) => wx.compressImage({ ...request, success: resolve, fail: reject }));
      const outputPath = String(compressed.tempFilePath || "").trim();
      if (!outputPath) continue;
      const output = await metadata(outputPath);
      if (!withinLimits(output) || !sameAspect(source, output)) continue;
      return await payload(outputPath, output, capture);
    } catch (_) { /* Bounded retry from the original, never from a lossy intermediate. */ }
  }
  // Never fall back to the oversized image that the face API will reject.
  throw photoError("照片尺寸处理未完成，请重新拍摄后再试");
}

module.exports = { prepareCustomerCapture };
