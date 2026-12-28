const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(`${__dirname}/../miniprogram-app/miniprogram/pages/training-materials/index.js`, "utf8");
const tap = { currentTarget: { dataset: { id: "pdf" } } };

function harness(options = {}) {
  let page, current = { staffName: "示例姓名", staffCode: "TCH007", staffId: "teacher", uid: "uid", role: options.role || "teacher" };
  const calls = [], opened = [], loading = [], invalidated = [];
  let openCount = 0;
  const material = { id: "pdf", title: "测试", kind: "PDF", status: "PUBLISHED", createdAt: "", publishedAt: "", bytes: 280 * 1024 };
  vm.runInNewContext(source, {
    setTimeout, clearTimeout,
    Page: (value) => { page = value; },
    getApp: () => ({ globalData: { startupReady: true, session: current } }),
    require: (name) => {
      if (name.endsWith("session")) return { requireSession: () => current };
      if (name.endsWith("pdf-reader")) return { open: async (owner, filePath, item, check) => {
        check();
        options.beforeOpen?.();
        opened.push({ filePath });
        if (options.allOpenFail || options.firstOpenFail && openCount++ === 0) throw new Error("invalid PDF");
        owner._reader = { close() { owner.closed = true; } };
        owner.setData({ reader: { count: 2 } });
      } };
      if (name.endsWith("api")) return { callStaff: async (action, payload) => {
        calls.push(action);
        if (options.access) {
          const result = await options.access(payload);
          return result.access ? { access: { material, ...result.access } } : result;
        }
        if (options.denied) throw Object.assign(new Error("denied"), { code: options.denied });
        return { access: { material, url: "https://private.example.test/signed" } };
      } };
      if (name.endsWith("training-material-cache")) return {
        hasEntry: () => Boolean(options.cached || options.staleEntry),
        find: async () => { calls.push("cache"); return options.cached || ""; },
        store: async () => { calls.push("store"); if (options.store) await options.store(); if (options.cacheFull) throw new Error("disk full"); return options.emptyCache ? "" : "/private/good.pdf"; },
        invalidate: async (id) => { invalidated.push(id); }
      };
      return {};
    },
    wx: {
      setVisualEffectOnCapture: options.capture,
      showLoading: (value) => loading.push(value.title), hideLoading: () => {},
      downloadFile: (request) => {
        calls.push("download");
        queueMicrotask(() => {
          if (options.downloadError) request.fail({ errMsg: options.downloadError });
          else request.success({ statusCode: options.http || 200, tempFilePath: "/temp/new.pdf" });
        });
        return { onProgressUpdate: (callback) => callback({ progress: 34 }), abort: () => {} };
      },
      getFileSystemManager: () => ({ getFileInfo: ({ success }) => success({ size: options.bytes ?? 280 * 1024 }) }),
      openDocument: () => assert.fail("readers must not leave the watermarked page")
    }
  });
  page.data = { ...page.data, session: { ...current }, materials: [material], isHq: current.role === "hq" };
  page.setData = (data) => Object.assign(page.data, data);
  return { page, calls, opened, loading, invalidated, switchActor: () => { current = { ...current, staffId: "other", uid: "other-uid" }; } };
}

test("teacher reauthorizes cached PDF, reuses bytes and disables native document menu", async () => {
  const h = harness({ cached: "/private/cached.pdf" });
  await h.page.openMaterial(tap);
  assert.deepEqual(h.calls, ["getTrainingMaterialAccess", "cache"]);
  assert.deepEqual(h.opened, [{ filePath: "/private/cached.pdf" }]);
});

test("valid private cache opens after permission without signing or downloading", async () => {
  const h = harness({ cached: "/private/cached.pdf", access: async (payload) => {
    assert.equal(payload.authorizeOnly, true);
    return { access: { cacheAuthorized: true } };
  } });
  await h.page.openMaterial(tap);
  assert.equal(h.opened[0].filePath, "/private/cached.pdf");
  assert.equal(h.calls.filter((x) => x === "getTrainingMaterialAccess").length, 1);
  assert.ok(!h.calls.includes("download"));
});

test("missing indexed cache requests a fresh signed address once", async () => {
  const h = harness({ staleEntry: true, access: async (payload) => payload.authorizeOnly
    ? { access: { cacheAuthorized: true } } : { access: { url: "https://private.example.test/signed" } } });
  await h.page.openMaterial(tap);
  assert.equal(h.calls.filter((x) => x === "getTrainingMaterialAccess").length, 2);
  assert.equal(h.calls.filter((x) => x === "download").length, 1);
  assert.equal(h.opened[0].filePath, "/temp/new.pdf");
});

test("changed authoritative PDF metadata cannot reuse the old private cache", async () => {
  const h = harness({ cached: "/private/old.pdf", access: async (payload) => ({ access: {
    material: { id: "pdf", status: "PUBLISHED", bytes: 280 * 1024, publishedAt: "new-version" },
    ...(payload.authorizeOnly ? { cacheAuthorized: true } : { url: "https://private.example.test/signed" })
  } }) });
  await h.page.openMaterial(tap);
  assert.equal(h.opened.length, 1);
  assert.equal(h.opened[0].filePath, "/temp/new.pdf");
});

test("complete downloaded PDF opens before a slow cache copy finishes", async () => {
  let copied = false, release;
  const h = harness({ store: () => new Promise((resolve) => { release = () => { copied = true; resolve(); }; }) });
  await h.page.openMaterial(tap);
  assert.equal(h.opened.length, 1);
  assert.equal(copied, false);
  release();
});

test("downlisted or forbidden PDF cannot be opened from teacher cache", async () => {
  for (const denied of ["NOT_FOUND", "FORBIDDEN"]) {
    const h = harness({ cached: "/private/cached.pdf", denied });
    await h.page.openMaterial(tap);
    assert.deepEqual(h.calls, ["getTrainingMaterialAccess", "cache", "listTrainingMaterials"]);
    assert.equal(h.opened.length, 0);
    assert.deepEqual(h.invalidated, ["pdf"]);
    assert.equal(h.page.data.error, true);
  }
});

test("fresh PDF uses real download progress and byte validation before caching", async () => {
  const h = harness(); await h.page.openMaterial(tap);
  assert.deepEqual(h.calls, ["getTrainingMaterialAccess", "cache", "download", "store"]);
  assert.ok(h.loading.includes("读取 PDF 34%"));
  assert.equal(h.opened[0].filePath, "/temp/new.pdf");
});

test("partial PDF is never cached or opened", async () => {
  const h = harness({ bytes: 8 }); await h.page.openMaterial(tap);
  assert.equal(h.opened.length, 0);
  assert.ok(!h.calls.includes("store"));
  assert.equal(h.page.data.message, "PDF 文件不完整，请重新读取");
});

test("failed in-app cached PDF is invalidated and redownloaded exactly once", async () => {
  const h = harness({ cached: "/private/broken.pdf", firstOpenFail: true });
  await h.page.openMaterial(tap);
  assert.deepEqual(h.invalidated, ["pdf"]);
  assert.equal(h.calls.filter((call) => call === "download").length, 1);
  assert.equal(h.opened.length, 2);
  assert.equal(h.page.data.error, false);
});

test("reader failure after one refresh does not loop or keep a broken cache", async () => {
  const h = harness({ cached: "/private/broken.pdf", allOpenFail: true });
  await h.page.openMaterial(tap);
  assert.equal(h.opened.length, 2);
  assert.equal(h.invalidated.length, 2);
  assert.equal(h.page.data.error, true);
});

test("full/unavailable cache can open only the already byte-verified temp PDF", async () => {
  for (const options of [{ cacheFull: true }, { emptyCache: true }]) {
    const h = harness(options); await h.page.openMaterial(tap);
    assert.equal(h.opened[0].filePath, "/temp/new.pdf");
  }
});

test("domain and network failures have actionable Chinese rather than raw signed URLs", async () => {
  for (const [downloadError, message] of [
    ["downloadFile:fail url not in domain list https://private.example.test/?token=secret", "PDF 下载域名未配置，请联系总部"],
    ["downloadFile:fail timeout", "PDF 读取超时，请重试"],
    ["downloadFile:fail network error", "网络连接失败，请重试"]
  ]) {
    const h = harness({ downloadError }); await h.page.openMaterial(tap);
    assert.equal(h.opened.length, 0);
    assert.equal(h.page.data.message, message);
  }
});

test("unloaded page or switched account cannot open a late authorized document", async () => {
  for (const unload of [false, true]) {
    let resolveAccess;
    const h = harness({ access: () => new Promise((resolve) => { resolveAccess = resolve; }) });
    const operation = h.page.openMaterial(tap);
    if (unload) h.page.onUnload(); else h.switchActor();
    resolveAccess({ access: { url: "https://private.example.test/signed" } });
    await operation;
    assert.equal(h.opened.length, 0);
    assert.ok(!h.calls.includes("download"));
  }
});

test("in-app PDF capture protection precedes opening and resets on return or unload", async () => {
  for (const role of ["hq","teacher"]) {
    const seen = [];
    const h = harness({ role, cached: "/private/cached.pdf", capture: o => {
      seen.push(o.visualEffect); o.success?.();
    }, beforeOpen: () => seen.push("reader") });
    await h.page.openMaterial(tap);
    assert.deepEqual(seen, ["hidden","reader"]);
    assert.equal(h.page.data.mark.name, "示例姓名");
    assert.equal(h.page.data.mark.code, "TCH007");
    assert.match(h.page.data.mark.time, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    h.page.onHide();
    assert.equal(h.page.data.mark, null);
    assert.equal(h.page._markTimer, null);
    assert.equal(h.page.data.reader, null);
    assert.equal(h.page.closed, true);
    assert.deepEqual(seen, ["hidden","reader","none"]);
    if (role === "teacher") h.page.onShow();
    h.page.onUnload();
    assert.deepEqual(seen, ["hidden","reader","none"]);
  }
});

test("PDF retry, failure and unsupported controls never lock the rest of the mini program", async () => {
  const seen = [];
  const h = harness({ cached: "/private/cached.pdf", allOpenFail: true, capture: o => {
    seen.push(o.visualEffect); o.success?.();
  } });
  await h.page.openMaterial(tap);
  assert.deepEqual(seen, ["hidden","none","hidden","none"]);
  const denied = harness({ denied:"FORBIDDEN", capture: o => seen.push(o.visualEffect) });
  await denied.page.openMaterial(tap);
  assert.equal(seen.length, 4);
  for (const capture of [o => o.fail(), () => { throw Error("unsupported"); }, () => {}]) {
    const fallback = harness({ capture });
    await fallback.page.openMaterial(tap);
    assert.equal(fallback.opened.length, 1);
    fallback.page.onUnload();
  }
});

test("missing authorization, swapped media and missing publication cannot reuse PDF cache", async () => {
  for (const access of [{}, {cacheAuthorized:true,material:null},
    ...[{id:"other"},{kind:"VIDEO"},{status:"ARCHIVED"}].map(changes =>
      ({cacheAuthorized:true,material:{id:"pdf",kind:"PDF",status:"PUBLISHED",...changes}}))]) {
    const h=harness({cached:"/private/cached.pdf",access:async()=>({access})});
    await h.page.openMaterial(tap);
    assert.equal(h.opened.length,0);
    assert.equal(h.page.data.mark,null);
    assert.equal(h.page.data.error,true);
  }
});

test("a hidden reader cannot reopen from late access even after immediate return", async () => {
  let done;
  const h=harness({cached:"/private/cached.pdf",access:()=>new Promise(resolve=>{done=resolve;})});
  const op=h.page.openMaterial(tap);
  h.page.onHide();
  h.page._visible=true;
  done({access:{cacheAuthorized:true}});
  await op;
  assert.equal(h.opened.length,0);
  assert.equal(h.page.data.openingId,"");
  assert.equal(h.page.data.mark,null);
});

test("cached PDF honors a fresh watermark disable, and capture protection still applies",async()=>{
  const effects=[];
  const h=harness({cached:"/private/cached.pdf",role:"distributor",
    capture:o=>{effects.push(o.visualEffect);o.success?.();},
    access:async()=>({access:{cacheAuthorized:true,material:{id:"pdf",kind:"PDF",bytes:280*1024,status:"PUBLISHED",watermarkEnabled:false}}})});
  await h.page.openMaterial(tap);
  assert.equal(h.opened.length,1);
  assert.equal(h.page.data.mark,null);
  assert.deepEqual(effects,["hidden"]);
  h.page.onHide();assert.deepEqual(effects,["hidden","none"]);
});

test("PDF controls float over the same pages, ignore a pinch and reset on back or an account change", async () => {
  for (const role of ["hq","teacher","store","distributor"]) {
    const h = harness({ role, cached:"/private/cached.pdf" });
    const p = h.page;
    await p.openMaterial(tap);
    const {reader, mark} = p.data;
    const touches=[];
    p._reader.touch = points => touches.push(points.length);
    const touch = (type, n) => p.touchPdf({type, touches: Array(n).fill({})});
    assert.equal(p.data.pdfTools, false);
    p.togglePdfTools();
    assert.equal(p.data.pdfTools, true);
    touch("touchstart",2); touch("touchend",1); touch("touchend",0);
    p.togglePdfTools();
    assert.equal(p.data.pdfTools, true);
    touch("touchstart",1); touch("touchend",0);
    p.togglePdfTools();
    assert.equal(p.data.pdfTools, false);
    assert.deepEqual(touches,[2,1,0,1,0]);
    assert.equal(p.data.reader, reader);
    assert.equal(p.data.mark, mark);
    assert.equal(h.opened.length,1);
    p.togglePdfTools();
    p.leaveViewer();
    assert.equal(p.data.reader,null);
    assert.equal(p.data.pdfTools,false);
    assert.equal(p.data.mark,null);
    await p.openMaterial(tap);
    h.switchActor();
    p.togglePdfTools();
    assert.equal(p.data.reader,null);
    assert.equal(p.data.pdfTools,false);
  }
});
