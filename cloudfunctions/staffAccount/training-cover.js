"use strict";

// No file paths, URLs, SDKs or storage credentials enter the renderer.
const { Worker, isMainThread, workerData, parentPort } = require("node:worker_threads");
const MAX_COVER = 24 * 1024;
const EDGE = 320;

function renderCover(kind, bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > (kind === "PDF" ? 100 * 1024 * 1024 : 65536)) {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    const data = bytes.byteOffset === 0 && bytes.buffer.byteLength === bytes.length ? bytes.buffer : Uint8Array.from(bytes).buffer;
    const worker = new Worker(__filename, {
      workerData: { kind, data }, transferList: [data], env: {}, execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16 }
    });
    const finish = value => {
      clearTimeout(timer);
      resolve(value || null);
      void worker.terminate();
    };
    const timer = setTimeout(() => finish(null), kind === "PDF" ? 12000 : 2000);
    worker.once("message", finish);
    worker.once("error", () => finish(null));
    worker.once("exit", () => { clearTimeout(timer); resolve(null); });
  });
}

async function thumbnail({ kind, data }) {
  const jpeg = require("jpeg-js");
  const source = new Uint8Array(data);
  let image;
  if (kind === "PDF") {
    const { PDFiumLibrary } = require("@hyzyla/pdfium");
    const library = await PDFiumLibrary.init();
    const document = await library.loadDocument(source);
    const page = document.getPage(0);
    const { originalWidth, originalHeight } = page.getOriginalSize();
    const scale = EDGE / Math.max(originalWidth, originalHeight);
    if (!(originalWidth > 0 && originalHeight > 0 && Number.isFinite(scale) && scale > 0)) return null;
    image = await page.render({ scale, transparent: false });
    document.destroy();
    library.destroy();
  } else if (kind === "VIDEO") {
    // Re-encode to strip metadata and reject non-images, even from an HQ client.
    image = jpeg.decode(source, { maxResolutionInMP: 0.12, maxMemoryUsageInMB: 16, tolerantDecoding: false });
  }
  if (!image || !image.width || !image.height || Math.max(image.width, image.height) > EDGE + 1) return null;
  for (const quality of [78, 55, 35]) {
    const encoded = jpeg.encode(image, quality).data;
    if (encoded.length <= MAX_COVER) return encoded.toString("base64");
  }
  return null;
}

if (!isMainThread && workerData?.data instanceof ArrayBuffer) {
  thumbnail(workerData).then(result => parentPort.postMessage(result), () => parentPort.postMessage(null));
}
module.exports = { renderCover };
