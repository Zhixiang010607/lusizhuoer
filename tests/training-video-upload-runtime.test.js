"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const source = fs.readFileSync("miniprogram-app/miniprogram/pages/training-materials/video-upload.js", "utf8");
const MB = 1024 * 1024;
const id = "training-000000000000001";
const title = "测试资料";
const fixture = (bytes, options = {}) => {
  const owner = { uid: "fixture", staffId: "7", loginAt: "a", role: "hq" };
  const globalData = { session: owner, startupReady: true };
  const module = { exports: {} };
  const calls = [], reads = [], progress = [], published = [];
  let cursor = 0, pending, commitCount = 0;
  const base = "https://test.api.tcloudbasegateway.com/v1/storages/upload/resumable";
  const location = base + "/qa";
  const video = { name: "test.mp4", mimeType: "video/mp4", bytes, path: "temporary" };
  const db = options.storage || new Map();
  const wx = {
    getStorageSync: key => db.get(key), setStorageSync: (key,val) => db.set(key,structuredClone(val)),
    removeStorageSync: key => db.delete(key),
    chooseMedia(args) {
      assert.equal(args.sourceType.join(), "album");
      assert.equal(args.mediaType.join(), "video");
      args.success({ tempFiles: [{ tempFilePath: video.path, size: bytes }] });
    },
    arrayBufferToBase64: data => Buffer.from(data).toString("base64"),
    getFileSystemManager: () => ({
      readFile({ filePath, position, length, success }) {
        assert.equal(filePath, video.path);
        assert(length <= 4 * MB);
        reads.push([position, length]);
        const data = new ArrayBuffer(length);
        if (!position && length >= 16) {
          const b = Buffer.from(data);
          b.writeUInt32BE(24);
          b.write("ftyp" + (options.brand || "isom"), 4);
        }
        success({ data });
      }
    }),
    request(req) {
      assert.equal(req.header["x-signature"], "qa-only");
      const method = req.method;
      assert.equal(req.header["X-HTTP-Method-Override"], undefined);
      calls.push(method);
      if (method === "POST") {
        assert.equal(req.url, base + "/sign");
        assert.equal(+req.header["Upload-Length"], bytes);
        assert.match(req.header["Upload-Metadata"], /bucketName dHJhaW5pbmctdmlkZW9z/);
        req.success({ statusCode: 201, header: { Location: options.location || location } });
      } else if (method === "HEAD") {
        req.success({ statusCode: options.gone ? 410 : 200, header: { "upload-offset": String(cursor), "Upload-Length": String(bytes) } });
      } else {
        assert.equal(method, "PATCH");
        assert.equal(req.url, location);
        assert.equal(req.header["Content-Type"], "application/offset+octet-stream");
        assert.equal(+req.header["Upload-Offset"], cursor);
        if (options.stop) {
          pending = req;
          return { abort: () => req.fail({}) };
        }
        if (options.reject) return req.success({ statusCode: 403 });
        cursor += req.data.byteLength;
        if (options.drop && calls.length === 3) req.fail({});
        else req.success({ statusCode: 204, header: { "Upload-Offset": String(cursor) } });
        if (options.logout) globalData.session = { ...owner, loginAt: "changed" };
      }
    }
  };
  const callStaff = async (action, data) => {
    calls.push(action);
    assert.equal(data.clientRequestId, id);
    if (action === "beginTrainingVideoUpload") return { token: "qa-only", reference: "pg://training-videos/training-videos/7/" + id + ".mp4" };
    assert.equal(action, "confirmTrainingVideoUpload");
    if (++commitCount === 1 && options.uncertain) return {};
    return { material: { status: "PUBLISHED", kind: "VIDEO", title, bytes, id: "11" } };
  };
  vm.runInNewContext(source, { wx, getApp: () => ({ globalData }), module,
    require: name => name.endsWith("api") ? { callStaff } : { envId: "test" },
    setTimeout: (fn, ms) => setTimeout(fn, ms <= 1000 ? 1 : ms), clearTimeout });
  const api = module.exports;
  api.subscribe(owner, (item, result) => {
    if (item) progress.push(item);
    if (result) published.push(result);
  });
  return { owner, api, video, reads, calls, progress, published, pending: () => pending, start: () => api.start(owner, video, title, id) };
};

test("TUS creates with POST and sends 4 MiB plus 1 MiB using actual PATCH requests", async () => {
  const h = fixture(5 * MB);
  await h.start();
  assert.deepEqual(h.calls, ["beginTrainingVideoUpload", "POST", "PATCH", "PATCH", "confirmTrainingVideoUpload"]);
  assert.deepEqual(h.reads, [[0, 4 * MB], [4 * MB, MB]]);
  assert.equal(h.published.length, 1);
});
test("500 MiB upload reads 125 bounded slices, no polling, no duplicate submit", async () => {
  const h = fixture(500 * MB);
  const pending = h.start();
  assert.throws(h.start);
  await pending;
  assert.equal(h.reads.length, 125);
  assert.equal(h.calls.filter(c => c === "HEAD").length, 0);
  assert.equal(h.progress.at(-1).percent, 100);
  assert.equal(h.published.length, 1);
  assert.doesNotMatch(JSON.stringify(h.progress), /qa-only|temporary|https:/);
});
test("album accepts MP4 and MOV, rejects renamed non-video and 500 MiB plus one byte before reading", async () => {
  for (const [brand, type] of [["isom","video/mp4"],["qt  ","video/quicktime"]]) {
    const h = fixture(500 * MB, { brand });
    assert.equal((await h.api.choose()).mimeType, type);
    assert.deepEqual(h.reads, [[0,16]]);
  }
  const large = fixture(500 * MB + 1);
  await assert.rejects(large.api.choose(), { code: "FILE" });
  assert.equal(large.reads.length, 0);
  await assert.rejects(fixture(MB, { brand: "heic" }).api.choose(), { code: "FILE" });
});
test("lost accepted chunk is never sent twice and a partial tail uses the correct offset", async () => {
  const h = fixture(4 * MB + 117, { drop: true });
  await h.start();
  assert.deepEqual(h.reads, [[0,4*MB],[4*MB,117]]);
  assert.equal(h.calls.filter(c => c === "HEAD").length, 1);
  assert.equal(h.published.length, 1);
});
test("completed session retirement after lost last response confirms original object", async () => {
  const h = fixture(MB, { drop: true, gone: true });
  await h.start();
  assert.equal(h.reads.length, 1);
  assert.equal(h.published.length, 1);
});
test("uncertain publication retries metadata only", async () => {
  const h = fixture(50000, { uncertain: true });
  await h.start();
  assert.equal(h.published.length, 0);
  await h.api.retry(h.owner);
  assert.equal(h.published.length, 1);
  assert.equal(h.reads.length, 1);
});
test("owner switch, denial and non-gateway locations cannot publish", async () => {
  for (const opts of [{ logout: true }, { reject: true }, { location: "https://unrelated.invalid/file" }]) {
    const h = fixture(MB, opts);
    await h.start();
    assert.equal(h.published.length, 0);
    assert(!h.calls.includes("confirmTrainingVideoUpload"));
    if (opts.location) assert.equal(h.reads.length, 0);
  }
  const h = fixture(MB);
  assert.throws(() => h.api.start({ ...h.owner, role: "teacher" }, h.video, title, id));
});
test("cancel aborts in-flight work, late success cannot commit", async () => {
  const h = fixture(50000, { stop: true });
  const work = h.start();
  await new Promise(setImmediate);
  h.api.cancel(h.owner);
  h.pending().success({ statusCode: 204, header: { "Upload-Offset": "50000" } });
  await work;
  assert.equal(h.api.view(h.owner), null);
  assert.equal(h.published.length, 0);
});

test("a cold restart after lost publication response recovers without a local video, path or signature", async () => {
  const storage = new Map();
  const first = fixture(50000, { uncertain: true, storage });
  await first.start();
  assert.equal(storage.size, 1);
  assert.doesNotMatch(JSON.stringify([...storage]), /temporary|qa-only|https:|token/);
  const second = fixture(50000, { storage });
  await second.api.recover(second.owner);
  assert.deepEqual(second.calls, ["confirmTrainingVideoUpload"]);
  assert.equal(second.published.length, 1);
  assert.equal(storage.size, 0);
});
