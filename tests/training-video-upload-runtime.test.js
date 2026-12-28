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
    createOffscreenCanvas: options.canvas, createVideoDecoder: options.decoder,
    getStorageSync: key => db.get(key), setStorageSync: (key,val) => db.set(key,structuredClone(val)),
    removeStorageSync: key => db.delete(key),
    chooseMedia(args) {
      assert.equal(args.sourceType.join(), "album");
      assert.equal(args.mediaType.join(), "video");
      args.success({ tempFiles: [{ tempFilePath: video.path, thumbTempFilePath: options.thumb, size: bytes }] });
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
    options.inspect?.(action,data);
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

test("only final video confirmation carries the resized cover, never a path, progress or cold-start receipt", async () => {
  const storage = new Map(), payloads=[];
  const canvas = {
    createImage:()=>({width:1920,height:1080,set src(value){assert.equal(value,"frame.jpg");this.onload();}}),
    getContext:()=>({drawImage:(_image,x,y,width,height)=>assert.deepEqual([x,y,width,height],[0,0,320,180])}),
    toDataURL:()=> "data:image/jpeg;base64,/9j/frame"
  };
  const h=fixture(MB,{storage,canvas:()=>canvas,thumb:"frame.jpg",uncertain:true,inspect:(_action,input)=>payloads.push(input)});
  await h.api.start(h.owner,await h.api.choose(),title,id);
  assert.equal(payloads[0].coverJpeg,undefined);assert.equal(payloads[1].coverJpeg,"/9j/frame");
  assert.doesNotMatch(JSON.stringify([...storage,h.progress]),/frame\.jpg|\/9j\//);
  assert.equal(storage.size,1);
});
test("missing thumbnail, bad canvas and oversized frames cannot fail a video upload",async()=>{
  for (const thumb of ["", "frame.jpg"]) {
    const h=fixture(MB,{thumb,canvas:()=>({createImage:()=>({width:1,height:1,set src(v){this.onload()}}),
      getContext:()=>({drawImage(){}}),toDataURL:()=>"data:image/jpeg;base64,/9j/"+ "x".repeat(90000)}),
      inspect:(_action,input)=>assert(!input.coverJpeg)});
    await h.api.start(h.owner,await h.api.choose(),title,id);
    assert.equal(h.published.length,1);
  }
});

test("no album thumbnail decodes at most one local frame, releases decoder and never blocks on failure", async () => {
  for(const failure of [false,true]){
    let frameReads=0, removed=0, captured;
    const decoder={
      async start(options){assert.equal(options.source,"temporary");},
      async getFrameData(){
        frameReads++;
        if(failure) throw new Error("unsupported");
        return {width:2,height:1,data:new Uint8Array([22,33,44,255,55,66,77,255]).buffer};
      },
      async remove(){removed++;}
    };
    const canvas={getContext:()=>({
      createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
      putImageData:image=>{captured=[...image.data]}
    }),toDataURL:()=>"data:image/jpeg;base64,/9j/first"};
    const payloads=[];
    const h=fixture(MB,{canvas:()=>canvas,decoder:()=>decoder,inspect:(action,input)=>payloads.push(input)});
    await h.start();
    assert.equal(removed,1);assert.equal(frameReads,1);assert.equal(h.published.length,1);
    assert.equal(payloads[1].coverJpeg,failure?undefined:"/9j/first");
    if(!failure) assert.deepEqual(captured,[22,33,44,255,55,66,77,255]);
  }
});

test("video receipt recovery keeps the original settings and does not transfer the video again",async()=>{
  const storage=new Map(),settings={teacherVisible:false,partnerVisible:true,watermarkEnabled:false};
  const first=fixture(50000,{storage,uncertain:true});
  await first.api.start(first.owner,first.video,title,id,settings);
  settings.teacherVisible=true;
  let confirmed;
  const second=fixture(50000,{storage,inspect:(action,data)=>{confirmed=data.settings;}});
  await second.api.recover(second.owner);
  assert.deepEqual(second.calls,["confirmTrainingVideoUpload"]);
  assert.deepEqual(JSON.parse(JSON.stringify(confirmed)),{...settings,teacherVisible:false});
});
