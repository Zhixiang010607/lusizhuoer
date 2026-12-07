const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, "miniprogram-app/miniprogram", file), "utf8");
const MiB = 1024 * 1024;

function runtime({ type = "jpeg", width = 4032, height = 3024, size = MiB, ignoreNative = false, failCanvas = false, oversizedThumb = false } = {}) {
  const files = new Map([["/camera", { type, width, height, size, data: "c291cmNl" }]]);
  const native = [], draws = [], exports = [], reads = [], events = [];
  let chosen, sequence = 0;
  const canvas = { width: 1, height: 1, createImage() {
    const image = {};
    Object.defineProperty(image, "src", { get() { return this._path; }, set(value) {
      this._path = value; Object.assign(this, files.get(value)); queueMicrotask(() => failCanvas ? image.onerror() : image.onload());
    } }); return image;
  }, getContext() { return { fillRect() {}, drawImage(...args) { draws.push(args); } }; } };
  const wx = {
    chooseMedia(options) { chosen = options; options.success({ tempFiles: [{ tempFilePath: "/camera" }] }); },
    getImageInfo(options) { const f = files.get(options.src); f ? options.success(f) : options.fail({}); },
    getFileSystemManager() { return {
      getFileInfo(options) { const f = files.get(options.filePath); f ? options.success({ size: f.size }) : options.fail({}); },
      readFile(options) { reads.push(options.filePath); options.success({ data: files.get(options.filePath)?.data }); }
    }; },
    compressImage(options) {
      native.push(options);
      if (ignoreNative) return options.success({ tempFilePath: options.src });
      const edge = options.compressedWidth || options.compressedHeight, f = files.get(options.src);
      const scale = Math.min(1, edge / Math.max(f.width, f.height));
      const output = `/native-${++sequence}`;
      files.set(output, { type: f.type, width: Math.round(f.width * scale), height: Math.round(f.height * scale), size: 800000, data: "bmF0aXZl" });
      options.success({ tempFilePath: output });
    },
    canvasToTempFilePath(options) {
      exports.push(options);
      const output = `/canvas-${++sequence}`;
      const thumb = options.destWidth <= 640 && options.destHeight <= 640;
      files.set(output, { type: "jpeg", width: options.destWidth, height: options.destHeight,
        size: thumb ? (oversizedThumb && exports.filter(x => x.destWidth <= 640 && x.destHeight <= 640).length === 1 ? 360 * 1024 : 90000) : 700000,
        data: Buffer.from(output).toString("base64") });
      options.success({ tempFilePath: output });
    }
  };
  function load(file, dependencies) {
    const context = { wx, module: { exports: {} }, setTimeout, clearTimeout, require: id => dependencies[id] };
    vm.runInNewContext(read(file), context, { filename: file }); return context.module.exports;
  }
  const customer = load("services/customer-capture-photo.js", {});
  const normalizer = load("services/verification-capture-photo.js", { "./customer-capture-photo": customer });
  let definition;
  vm.runInNewContext(read("components/verification-camera-capture/index.js"), { wx,
    require: () => normalizer, Component(value) { definition = value; } });
  const component = { ...definition.methods, data: { ...definition.data },
    setData(patch) { Object.assign(this.data, patch); },
    triggerEvent(name, detail) { events.push({ name, detail, capture: this.getCapture() }); },
    createSelectorQuery() { return { select() { return this; }, fields() { return this; }, exec(callback) { callback([{ node: canvas }]); } }; }
  };
  return { component, normalizer, canvas, files, native, draws, exports, reads, events, wx, chosen: () => chosen, definition };
}

for (const options of [
  {}, { width: 3024, height: 4032 }, { size: 5 * MiB }, { type: "png", width: 3000, height: 4000 }, { type: "png", width: 1500, height: 2000 }
]) test(`verification capture bounds and converts ${JSON.stringify(options)}`, async () => {
  const r = runtime(options); await r.component.takePhoto(); const capture = r.component.getCapture();
  assert(capture, r.component.data.message);
  assert.match(capture.imageBase64, /^data:image\/jpeg;base64,/);
  assert.match(capture.thumbnailBase64, /^data:image\/jpeg;base64,/);
  assert(capture.originalBytes <= 3 * MiB); assert(capture.thumbnailBytes <= 350 * 1024);
  assert(Math.max(capture.imageWidth, capture.imageHeight) <= 4000);
  const thumbnail = r.files.get(capture.thumbnailPath); assert(Math.max(thumbnail.width, thumbnail.height) <= 640);
  assert.equal(r.events.filter(e => e.detail.ready).length, 1);
  assert(r.events.at(-1).capture.thumbnailBase64);
  assert.deepEqual([r.canvas.width, r.canvas.height], [1, 1]);
  assert(r.draws.every(args => args.length === 5 && args[1] === 0 && args[2] === 0));
  const chosen = r.chosen(); assert.deepEqual(Array.from(chosen.sourceType), ["camera"]); assert.equal(chosen.camera, "front");
});

test("a compliant JPEG preserves its original bytes while producing the bounded thumbnail", async () => {
  const r = runtime({ width: 1600, height: 1200 }); await r.component.takePhoto();
  assert.equal(r.component.getCapture().imageBase64, "data:image/jpeg;base64,c291cmNl");
  assert.equal(r.native.length, 0);
});

test("native resizing ignored: the accepted full frame and thumbnail both use the canvas fallback", async () => {
  const r = runtime({ ignoreNative: true }); await r.component.takePhoto(); const capture = r.component.getCapture();
  assert(capture, r.component.data.message); assert.equal(r.native.length, 3);
  assert.equal(Math.max(capture.imageWidth, capture.imageHeight), 2000);
  assert.equal(r.exports.length, 2); assert(r.draws.every(args => args.length === 5));
  assert.equal(r.draws[1][0].src, capture.originalPath);
});

test("a thumbnail exceeding its byte cap is redrawn from the same full image at the next bound", async () => {
  const r = runtime({ width: 1600, height: 1200, oversizedThumb: true }); await r.component.takePhoto();
  const capture = r.component.getCapture(); assert(capture, r.component.data.message);
  assert.deepEqual(r.exports.map(e => Math.max(e.destWidth, e.destHeight)), [640, 480]);
  assert.equal(r.draws[0][0].src, r.draws[1][0].src); assert(capture.thumbnailBytes <= 350 * 1024);
});

test("decode failure never makes an incomplete evidence pair ready", async () => {
  const r = runtime({ failCanvas: true }); await r.component.takePhoto();
  assert.equal(r.component.getCapture(), null); assert.equal(r.component.data.captureReady, false);
  assert.equal(r.component.data.busy, false); assert.equal(r.component.data.error, true);
  assert(r.events.every(e => e.detail.ready === false)); assert.deepEqual([r.canvas.width, r.canvas.height], [1, 1]);
});

for (const action of ["reset", "detach"]) test(`${action} during photo selection discards late photos and prevents overlapping captures`, async () => {
  const r = runtime(); let release;
  r.wx.chooseMedia = options => { release = options.success; };
  const pending = r.component.takePhoto();
  if (action === "reset") r.component.reset(); else r.definition.lifetimes.detached.call(r.component);
  await r.component.takePhoto();
  release({ tempFiles: [{ tempFilePath: "/camera" }] }); await pending;
  assert.equal(r.component.getCapture(), null); assert(r.events.every(e => e.detail.ready === false)); assert.equal(r.native.length, 0);
});
