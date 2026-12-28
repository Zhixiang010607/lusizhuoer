const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../miniprogram-app/miniprogram/services/training-material-upload-queue.js"), "utf8");
const tick = () => new Promise((resolve) => setImmediate(resolve));

function harness({ bytes = 280 * 1024, savedStorage = null } = {}) {
  const module = { exports: {} }, storage = savedStorage || new Map(), calls = [], timers = new Map(), requests = [], diagnostics = [], unlinked = [], caches = [];
  const data = { startupReady: true, session: { role: "hq", staffId: "test-owner" } };
  let clock = 100000000, timerId = 0, abortCount = 0;
  const faults = { begin: null, confirm: null, unlink: null, read: null, info: null, request: null, http: 200, published: true, cache: null, profile: null, storage: null, discard: null, material: null };
  const headerListeners = [];
  const wx = {
    getStorageSync: (key) => storage.get(key), setStorageSync: (key, value) => { if (faults.storage) faults.storage(value); storage.set(key, structuredClone(value)); },
    getFileSystemManager: () => ({
      getFileInfo: ({ success, fail }) => { if (faults.info) fail(new Error("local file missing")); else success({ size: bytes }); },
      readFile: async ({ success, fail }) => {
        try { if (faults.read) await faults.read(); success({ data: new ArrayBuffer(bytes) }); } catch (error) { fail(error); }
      },
      unlink: async ({ filePath, success, fail }) => {
        try { if (faults.unlink) await faults.unlink(filePath); unlinked.push(filePath); success({}); }
        catch (error) { fail(error); }
      }
    }),
    request: (options) => {
      calls.push("PUT"); requests.push(options);
      void (async () => {
        try { if (faults.request) await faults.request(options); options.success({ statusCode: faults.http, profile: faults.profile }); }
        catch (error) { options.fail(error); }
      })();
      return { abort() { abortCount += 1; options.fail(new Error("request:fail abort")); }, onHeadersReceived(fn) { headerListeners.push(fn); } };
    }
  };
  vm.runInNewContext(source, {
    module, wx, getApp: () => ({ globalData: data }), Uint8Array,
    console: { info: (...args) => diagnostics.push(args) },
    Date: { now: () => clock },
    setTimeout: (fn, delay) => { const id = ++timerId; timers.set(id, { fn, at: clock + delay }); return id; },
    clearTimeout: (id) => timers.delete(id),
    require: (name) => name.endsWith("training-material-cache") ? { store: async (file) => { caches.push(file); if (faults.cache) await faults.cache(); } } : ({ callStaff: async (action, payload) => {
      calls.push(action);
      if (action === "prepareTrainingPdfCover") return faults.cover(payload);
      if (action === "beginTrainingMaterialUpload") {
        if (faults.begin) await faults.begin(payload);
        return { reference: "test-private-reference", upload: { url: "https://example.invalid/private", method: "PUT" } };
      }
      if (action === "confirmTrainingMaterialUpload") {
        if (faults.confirm) await faults.confirm(payload);
        return { material: faults.material || { id: "71", ...(faults.published ? { status: "PUBLISHED" } : {}) } };
      }
      if (action === "discardTrainingMaterialUpload") { if (faults.discard) await faults.discard(); return { discarded: true }; }
      return {};
    } })
  });
  const queue = module.exports;
  const input = (suffix = "one", ownerStaffId = "test-owner") => ({ ownerStaffId, clientRequestId: `test_request_${suffix}_123456`, title: "测试", originalName: "test.pdf", bytes, filePath: `/private/${suffix}.pdf` });
  const flush = async () => { for (let i = 0; i < 12; i++) await tick(); };
  const wake = async () => { const [id, timer] = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0]; timers.delete(id); clock = timer.at; timer.fn(); await flush(); };
  return { queue, calls, data, faults, timers, requests, diagnostics, storage, unlinked, caches, input, flush, wake, headerListeners, now: () => clock, aborts: () => abortCount };
}

function assertSingleTransferDeadline(h, remainingMs = 180000) {
  assert.deepEqual(Array.from(h.timers.values(), timer => timer.at - h.now()), [remainingMs],
    "only the hard PUT deadline, never a periodic storage probe");
}

test("cancelling an active large PUT aborts it and immediately drains the next job", async () => {
  const h = harness({ bytes: 2 * 1024 * 1024 }), events = [];
  h.queue.subscribe(event => events.push(event));
  h.faults.request = options => options === h.requests[0] ? new Promise(() => {}) : Promise.resolve();
  h.queue.enqueue(h.input("large")); await h.flush();
  h.queue.enqueue(h.input("small")); await h.flush();
  assert.equal(h.requests.length, 1);
  assert.equal(await h.queue.cancel(h.input("large").clientRequestId), true);
  await h.flush();
  assert.equal(h.aborts(), 1);
  assert.equal(h.requests.length, 2);
  assert.equal(h.calls.filter(x => x === "confirmTrainingMaterialUpload").length, 1, "only the next job publishes");
  assert.equal(h.queue.allTasks().length, 0);
  assert.ok(events.some(x => x.type === "cancelled"));
  assert.equal(events.some(x => x.type === "failed"), false);
  assert.ok(h.unlinked.includes("/private/large.pdf"));
});

test("queued cancellation never starts that file while the active upload completes", async () => {
  const h = harness({ bytes: 2 * 1024 * 1024 }); let release;
  h.faults.request = () => new Promise(resolve => { release = resolve; });
  h.queue.enqueue(h.input("active")); await h.flush();
  h.queue.enqueue(h.input("queued")); await h.flush();
  await h.queue.cancel(h.input("queued").clientRequestId);
  assert.equal(h.aborts(), 0);
  release(); await h.flush();
  assert.equal(h.requests.length, 1);
  assert.equal(h.queue.allTasks().length, 0);
  assert.ok(h.unlinked.includes("/private/queued.pdf"));
});

test("cancelled tasks remain cancelled across cold start, foreground and manual retry", async () => {
  const h = harness({ bytes: 2 * 1024 * 1024 });
  h.faults.request = () => new Promise(() => {});
  h.queue.enqueue(h.input()); await h.flush();
  await h.queue.cancel(h.input().clientRequestId); await h.flush();
  const fresh = harness({ savedStorage: h.storage });
  await fresh.queue.resume({ retryFailed: true }); await fresh.flush();
  assert.equal(fresh.calls.includes("PUT"), false);
  assert.equal(fresh.calls.includes("beginTrainingMaterialUpload"), false);
  assert.equal(fresh.calls.includes("confirmTrainingMaterialUpload"), false);
  assert.equal(fresh.queue.retry(h.input().clientRequestId), false);
  assert.equal(fresh.queue.allTasks().length, 0);
});

test("cold start during cancelled signing skips the persisted tombstone and starts a later job", async () => {
  const h = harness();
  h.faults.begin = () => new Promise(() => {});
  h.queue.enqueue(h.input("cancelled")); await h.flush();
  await h.queue.cancel(h.input("cancelled").clientRequestId); await h.flush();
  assert.equal(h.storage.get(h.queue.STORAGE_KEY)[0].state, "CANCELLED");
  h.storage.get(h.queue.STORAGE_KEY).push({ ...h.input("next"), state: "QUEUED" });
  const fresh = harness({ savedStorage: h.storage });
  await fresh.queue.resume(); await fresh.flush();
  assert.equal(fresh.requests.length, 1);
  assert.equal(fresh.queue.allTasks().length, 0);
  assert.equal(fresh.calls.filter(x => x === "confirmTrainingMaterialUpload").length, 1);
});

test("cancellation during a hung signing or file read frees the queue and ignores late work", async () => {
  for (const phase of ["begin", "read"]) {
    const h = harness(); let release;
    h.faults[phase] = () => new Promise(resolve => { release = resolve; });
    h.queue.enqueue(h.input("cancel")); await h.flush();
    h.faults[phase] = null;
    h.queue.enqueue(h.input("next"));
    await h.queue.cancel(h.input("cancel").clientRequestId); await h.flush();
    assert.equal(h.requests.length, 1, "next job advances without waiting for cancelled IO");
    release(); await h.flush();
    assert.equal(h.requests.length, 1, "late old IO cannot create a PUT");
    assert.equal(h.queue.allTasks().length, 0);
    assert.ok(h.calls.includes("discardTrainingMaterialUpload"));
  }
});

test("late native success after abort cannot publish or resurrect a cancelled job", async () => {
  const h = harness({ bytes: 2 * 1024 * 1024 }); let release;
  h.faults.request = () => new Promise(resolve => { release = resolve; });
  h.queue.enqueue(h.input()); await h.flush();
  await h.queue.cancel(h.input().clientRequestId); await h.flush();
  release(); await h.flush();
  assert.equal(h.calls.includes("confirmTrainingMaterialUpload"), false);
  assert.equal(h.queue.allTasks().length, 0);
  await h.wake();
  assert.equal(h.timers.size, 0);
});

test("cancelling during publication preserves the object and reports late published material", async () => {
  const h = harness(), events = []; let release;
  h.faults.published = true;
  h.faults.confirm = () => new Promise(resolve => { release = resolve; });
  h.queue.subscribe(event => events.push(event));
  h.queue.enqueue(h.input()); await h.flush();
  await h.queue.cancel(h.input().clientRequestId); await h.flush();
  assert.equal(h.calls.includes("discardTrainingMaterialUpload"), false);
  release(); await h.flush();
  assert.equal(h.calls.includes("discardTrainingMaterialUpload"), false);
  assert.ok(events.some(x => x.type === "committed" && x.cancelled && x.material.status === "PUBLISHED"));
  assert.equal(h.queue.allTasks().length, 0);
});

test("cancelling during the eight-second checkpoint aborts without deleting a possible publication", async () => {
  const h = harness(); let release;
  h.faults.request = () => new Promise(() => {});
  h.faults.confirm = () => new Promise(resolve => { release = resolve; });
  h.queue.enqueue(h.input()); await h.flush(); await h.wake();
  await h.queue.cancel(h.input().clientRequestId); await h.flush();
  assert.equal(h.aborts(), 1);
  assert.equal(h.calls.includes("discardTrainingMaterialUpload"), false);
  release(); await h.flush();
  assert.equal(h.requests.length, 1);
  assert.equal(h.queue.allTasks().length, 0);
});

test("unknown legacy confirmation history cannot authorize cancellation object deletion", async () => {
  const h = harness();
  h.storage.set(h.queue.STORAGE_KEY, [{ ...h.input(), state: "FAILED", reference: "legacy-reference" }]);
  await h.queue.cancel(h.input().clientRequestId); await h.flush();
  assert.equal(h.calls.includes("discardTrainingMaterialUpload"), false);
});

test("foreign-owner and completed jobs cannot be cancelled or deleted", async () => {
  const h = harness();
  h.storage.set(h.queue.STORAGE_KEY, [{ ...h.input("other", "other-owner"), state: "QUEUED" }, { ...h.input("done"), state: "COMMITTED" }]);
  assert.equal(await h.queue.cancel(h.input("other").clientRequestId), false);
  assert.equal(await h.queue.cancel(h.input("done").clientRequestId), false);
  assert.equal(h.calls.length, 0);
  assert.equal(h.unlinked.length, 0);
});

test("failed cancellation persistence neither aborts nor falsely reports cancellation", async () => {
  const h = harness({ bytes: 2 * 1024 * 1024 }); let release;
  h.faults.request = () => new Promise(resolve => { release = resolve; });
  h.queue.enqueue(h.input()); await h.flush();
  h.faults.storage = value => { if (value.some(x => x.state === "CANCELLED")) throw new Error("disk full"); };
  await assert.rejects(h.queue.cancel(h.input().clientRequestId), /取消未保存/);
  assert.equal(h.aborts(), 0);
  assert.equal(h.queue.allTasks()[0].state, "UPLOADING");
  h.faults.storage = null; release(); await h.flush();
  assert.equal(h.queue.allTasks().length, 0);
});

test("publication does not start unless its durable cancellation safety marker is stored", async () => {
  const h = harness();
  h.faults.storage = value => { if (value.some(x => x.publicationStarted)) throw new Error("disk full"); };
  h.queue.enqueue(h.input()); await h.flush();
  assert.equal(h.calls.includes("confirmTrainingMaterialUpload"), false);
});

test("cancel cleanup is deduplicated and compacted, not replayed on every foreground", async () => {
  const h = harness({ bytes: 2 * 1024 * 1024 });
  h.faults.request = () => new Promise(() => {});
  h.queue.enqueue(h.input()); await h.flush();
  await h.queue.cancel(h.input().clientRequestId); await h.flush();
  for (let i = 0; i < 3; i++) { await h.queue.resume(); await h.flush(); }
  assert.equal(h.calls.filter(x => x === "discardTrainingMaterialUpload").length, 0, "await cancelled PUT quiescence");
  await h.wake();
  assert.equal(h.calls.filter(x => x === "discardTrainingMaterialUpload").length, 1);
  assert.equal(h.unlinked.filter(x => x === "/private/one.pdf").length, 1);
  assert.equal(h.storage.get(h.queue.STORAGE_KEY).length, 0);
});

test("failed local cancellation cleanup never repeats cloud cleanup and eventually compacts", async () => {
  const h = harness(); let attempts = 0;
  h.storage.set(h.queue.STORAGE_KEY, [{ ...h.input(), state: "QUEUED", reference: "known-unconfirmed", publicationStarted: false }]);
  h.faults.unlink = async () => { if (++attempts === 1) throw new Error("temporarily busy"); };
  await h.queue.cancel(h.input().clientRequestId); await h.flush();
  await h.queue.resume(); await h.flush();
  assert.equal(h.calls.filter(x => x === "discardTrainingMaterialUpload").length, 1);
  assert.equal(h.storage.get(h.queue.STORAGE_KEY).length, 0);
});

test("cancelled PUT retains its exact reference for deferred reconciliation after a late server commit", async () => {
  const h = harness({ bytes: 2 * 1024 * 1024 }); let finishServer, objectPresent = false;
  h.faults.request = () => new Promise(resolve => { finishServer = () => { objectPresent = true; resolve(); }; });
  h.faults.discard = async () => { objectPresent = false; };
  h.queue.enqueue(h.input()); await h.flush();
  await h.queue.cancel(h.input().clientRequestId); await h.flush();
  assert.equal(h.storage.get(h.queue.STORAGE_KEY)[0].reference, "test-private-reference");
  assert.ok(h.storage.get(h.queue.STORAGE_KEY)[0].cancelReconcileAt > h.now());
  assert.equal(h.calls.includes("discardTrainingMaterialUpload"), false);
  finishServer(); await h.flush();
  assert.equal(objectPresent, true, "native abort did not prove server-side cancellation");
  await h.wake();
  assert.equal(objectPresent, false);
  assert.equal(h.calls.filter(x => x === "discardTrainingMaterialUpload").length, 1);
  assert.equal(h.storage.get(h.queue.STORAGE_KEY).length, 0);
  assert.equal(h.calls.includes("confirmTrainingMaterialUpload"), false);
});

test("cancellation from the state notification cannot resurrect work after fast cleanup", async () => {
  const h = harness();
  h.queue.subscribe(async event => { if (event.type === "state") await h.queue.cancel(event.task.id); });
  h.queue.enqueue(h.input()); await h.flush();
  assert.equal(h.calls.includes("PUT"), false);
  assert.equal(h.calls.includes("beginTrainingMaterialUpload"), false);
  assert.equal(h.queue.allTasks().length, 0);
});

test("280KB enqueue starts upload immediately without page re-entry", async () => {
  const h = harness();
  h.queue.enqueue(h.input());
  await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks().length, 0);
  assert.equal(h.requests[0].method, "PUT");
  assert.ok(h.requests[0].data instanceof ArrayBuffer);
  assert.equal(h.requests[0].header["Content-Type"], "application/pdf");
  assert.equal(h.requests[0].timeout, 180000, "preserve slow-but-progressing uploads");
  assert.equal(h.requests[0].enableHttp2, true);
  assert.equal(h.requests[0].enableProfile, true);
  assert.equal(h.requests[0].dataType, "text");
  assert.equal(h.timers.size, 0);
});

test("small PDF with a lost acknowledgement finishes from verified original result at eight seconds", async () => {
  const h = harness(), events = [];
  h.queue.subscribe((event) => { events.push(event); });
  h.faults.request = () => new Promise(() => {});
  h.queue.enqueue(h.input()); await h.flush();
  assert.equal(h.queue.allTasks()[0].uploadedBytes, 0);
  const before = h.now();
  await h.wake();
  assert.equal(h.now() - before, 8000);
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
  assert.equal(h.aborts(), 1, "only abandon the native wait after authoritative publication");
  assert.equal(h.queue.allTasks().length, 0);
  assert.ok(events.some((event) => event.task?.phase === "RECOVERING"));
});

test("early incomplete result neither cancels nor retransmits a still-running PUT", async () => {
  const h = harness(); let release;
  h.faults.request = () => new Promise((resolve) => { release = resolve; });
  h.faults.confirm = async () => { throw Object.assign(new Error("missing"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" }); };
  h.queue.enqueue(h.input()); await h.flush(); await h.wake();
  assert.equal(h.aborts(), 0);
  assert.equal(h.calls.filter((action) => action === "PUT").length, 1);
  assert.equal(h.queue.allTasks()[0].phase, "TRANSFERRING");
  assert.equal(h.queue.allTasks()[0].uploadedBytes, 0);
  assertSingleTransferDeadline(h, 172000); // Eight seconds already elapsed.
  h.faults.confirm = null; release(); await h.flush();
  assert.equal(h.queue.allTasks().length, 0);
  assert.equal(h.calls.filter((action) => action === "PUT").length, 1);
});

test("PUT completion during an in-flight checkpoint reuses that confirmation", async () => {
  const h = harness(); let finishPut, finishConfirmation;
  h.faults.request = () => new Promise((resolve) => { finishPut = resolve; });
  h.faults.confirm = () => new Promise((resolve) => { finishConfirmation = resolve; });
  h.queue.enqueue(h.input()); await h.flush(); await h.wake();
  finishPut(); await h.flush();
  assert.equal(h.queue.allTasks()[0].phase, "RECOVERING");
  assert.equal(h.calls.filter((action) => action === "confirmTrainingMaterialUpload").length, 1);
  finishConfirmation(); await h.flush();
  assert.equal(h.queue.allTasks().length, 0);
  assert.equal(h.calls.filter((action) => action === "confirmTrainingMaterialUpload").length, 1);
});

test("slow-transfer diagnostics expose only numeric timing, never signed URLs or private profile fields", async () => {
  const h = harness(); let finish;
  h.faults.request = () => new Promise((resolve) => { finish = resolve; });
  h.faults.confirm = async () => { throw Object.assign(new Error("missing"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" }); };
  h.faults.profile = {
    domainLookUpStart: 10, domainLookUpEnd: 30, connectStart: 30, connectEnd: 80,
    SSLconnectionStart: 40, SSLconnectionEnd: 80, requestStart: 80, responseStart: 200,
    url: "https://private.invalid/?token=not-for-logs", privateUid: "not-for-logs"
  };
  h.queue.enqueue(h.input()); await h.flush(); await h.wake();
  h.faults.confirm = null; finish(); await h.flush();
  const diagnostic = h.diagnostics[0][1];
  assert.equal(diagnostic.elapsedMs, 8000);
  assert.equal(diagnostic.dnsMs, 20);
  assert.equal(diagnostic.connectMs, 50);
  assert.equal(diagnostic.tlsMs, 40);
  assert.equal(diagnostic.untilResponseMs, 120);
  assert.ok(Object.values(diagnostic).every((value) => typeof value === "number" || value === null));
  assert.doesNotMatch(JSON.stringify(h.diagnostics), /private\.invalid|token=|not-for-logs/);
});

test("owner change before the checkpoint aborts transport without publishing or deleting", async () => {
  const h = harness(); h.faults.request = () => new Promise(() => {});
  h.queue.enqueue(h.input()); await h.flush();
  h.data.session = { role: "teacher", staffId: "other-owner" };
  await h.wake();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT"]);
  assert.equal(h.aborts(), 1);
  assert.equal(h.queue.allTasks().length, 1);
  assert.equal(h.timers.size, 0);
});

test("uncertain early storage read cannot authorize retransmission after a native failure", async () => {
  const h = harness(); let failPut;
  h.faults.request = () => new Promise((_, reject) => { failPut = reject; });
  h.faults.confirm = async () => { throw Object.assign(new Error("temporarily unreadable"), { code: "TRAINING_MATERIAL_READ_FAILED" }); };
  h.queue.enqueue(h.input()); await h.flush(); await h.wake();
  failPut(new Error("connection lost")); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks()[0].state, "FAILED");
  assert.equal(h.queue.allTasks()[0].reference, "test-private-reference");
});

test("a transient checkpoint error cannot mask a later terminal PUT rejection or schedule another upload", async () => {
  const h = harness(); let finishPut;
  h.faults.request = () => new Promise((resolve) => { finishPut = resolve; });
  h.faults.confirm = async () => { throw Object.assign(new Error("read unavailable"), { code: "TRAINING_MATERIAL_READ_FAILED" }); };
  h.queue.enqueue(h.input()); await h.flush(); await h.wake();
  h.faults.http = 403; finishPut(); await h.flush();
  assert.equal(h.queue.allTasks()[0].state, "FAILED");
  assert.equal(h.queue.allTasks()[0].nextAttemptAt, 0);
  assert.equal(h.timers.size, 0);
  h.faults.confirm = async () => { throw Object.assign(new Error("missing"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" }); };
  await h.queue.resume();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
});

test("an early missing-object checkpoint is refreshed after the PUT later commits but loses its acknowledgement", async () => {
  const h = harness(); let failPut;
  h.faults.request = () => new Promise((_, reject) => { failPut = reject; });
  h.faults.confirm = async () => { throw Object.assign(new Error("not uploaded yet"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" }); };
  h.queue.enqueue(h.input()); await h.flush(); await h.wake();
  h.faults.confirm = null; // Storage commits after the early checkpoint.
  failPut(new Error("timeout after storage commit")); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload", "confirmTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks().length, 0);
});

test("the final PUT cannot reuse a stale missing-object checkpoint to report false failure", async () => {
  const h = harness(); let failSecondPut, count = 0;
  h.faults.request = async () => {
    if (++count === 1) throw new Error("first connection failed");
    await new Promise((_, reject) => { failSecondPut = reject; });
  };
  h.faults.confirm = async () => { throw Object.assign(new Error("missing"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" }); };
  h.queue.enqueue(h.input()); await h.flush(); await h.wake();
  h.faults.confirm = null;
  failSecondPut(new Error("lost final acknowledgement")); await h.flush();
  assert.equal(h.calls.filter((action) => action === "PUT").length, 2);
  assert.equal(h.calls.filter((action) => action === "confirmTrainingMaterialUpload").length, 3);
  assert.equal(h.queue.allTasks().length, 0);
});

test("the final uncertain transfer is reconciled before reporting failure or scheduling another upload", async () => {
  const h = harness(); let putCount = 0;
  h.faults.request = async () => { putCount += 1; throw new Error("lost acknowledgement"); };
  h.faults.confirm = async () => {
    if (putCount === 1) throw Object.assign(new Error("missing"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" });
  };
  h.queue.enqueue(h.input()); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
  assert.equal(h.requests[0].url, h.requests[1].url);
  assert.equal(h.requests[0].data, h.requests[1].data, "retry keeps exact original bytes");
  assert.equal(h.queue.allTasks().length, 0);
});

test("HTTP conflict recovers a previously completed immutable object without another PUT", async () => {
  const h = harness(); h.faults.http = 409;
  h.queue.enqueue(h.input()); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks().length, 0);
});

test("large PDFs keep direct bytes, bounded timeout and no early incomplete-object polling", async () => {
  assert.match(source, /DIRECT_TRANSFER_TIMEOUT_MS = 180000/);
  assert.match(source, /timeout: DIRECT_TRANSFER_TIMEOUT_MS/);
  assert.match(source, /if \(bytes <= SMALL_PDF_BYTES\) checkpointTimer/);
  assert.doesNotMatch(source, /wx\.uploadFile|uploadTrainingMaterialByFunction|imageBase64|encoding:\s*["']base64/);
});

test("above-one-MiB actual queue path has a single binary PUT and no checkpoint request", async () => {
  const h = harness({ bytes: 2 * 1024 * 1024 }); let finish;
  h.faults.request = () => new Promise((resolve) => { finish = resolve; });
  h.queue.enqueue(h.input()); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT"]);
  assertSingleTransferDeadline(h);
  assert.equal(h.requests[0].data.byteLength, 2 * 1024 * 1024);
  assert.equal(h.requests[0].timeout, 180000);
  finish(); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks().length, 0);
});

test("missing object after ambiguous PUT retries the same upload only after original-result confirmation", async () => {
  const h = harness(); let attempts = 0;
  h.faults.request = async () => { if (++attempts === 1) throw new Error("connection failed before transfer"); };
  h.faults.confirm = async () => { if (attempts === 1) throw Object.assign(new Error("missing"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" }); };
  h.queue.enqueue(h.input()); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
  assert.equal(h.timers.size, 0, "confirmed-missing retry has no redundant sleep");
  assert.equal(h.queue.allTasks().length, 0);
});

test("confirmed upload settles UI before private caching, but preserves source until copy finishes", async () => {
  const h = harness(); let release, committed = false, removed = false;
  h.faults.published = true;
  h.faults.cache = () => new Promise((resolve) => { release = resolve; });
  h.faults.unlink = async () => { removed = true; };
  h.queue.subscribe((event) => { if (event.type === "committed") committed = true; });
  h.queue.enqueue(h.input()); await h.flush();
  assert.equal(committed, true);
  assert.equal(removed, false);
  assert.equal(h.queue.allTasks().length, 0);
  release(); await h.flush();
  assert.equal(removed, true);
});

test("a completed eight-MiB PUT retries publication without discarding or retransferring", async () => {
  const h = harness({ bytes: 8 * 1024 * 1024 });
  h.faults.confirm = async () => { throw Object.assign(new Error("not readable yet"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" }); };
  h.queue.enqueue(h.input()); await h.flush();
  assert.equal(h.queue.allTasks()[0].uploadedBytes, 8 * 1024 * 1024);
  await h.wake();
  assert.equal(h.calls.filter(x => x === "PUT").length, 1);
  assert.equal(h.calls.includes("discardTrainingMaterialUpload"), false);
  assert.equal(h.calls.filter(x => x === "beginTrainingMaterialUpload").length, 1);
  const fresh = harness({ bytes: 8 * 1024 * 1024, savedStorage: h.storage });
  fresh.faults.info = true; // No local source is needed to confirm the result.
  await fresh.queue.resume({ retryFailed: true }); await fresh.flush();
  assert.deepEqual(fresh.calls, ["confirmTrainingMaterialUpload"]);
  assert.equal(fresh.queue.allTasks().length, 0);
});

test("invalid publication responses never settle, cache or erase a durable upload", async () => {
  for (const material of [{ id: "undefined", status: "PUBLISHED" }, { id: "71", status: "ARCHIVED" }, { id: "71" }]) {
    const h = harness(); h.faults.material = material;
    h.queue.enqueue(h.input()); await h.flush();
    assert.equal(h.queue.allTasks()[0].state, "FAILED");
    assert.equal(h.caches.length, 0);
    assert.equal(h.unlinked.length, 0);
    assert.equal(h.calls.filter(x => x === "PUT").length, 1);
    h.faults.material = null; await h.wake();
    assert.equal(h.calls.filter(x => x === "PUT").length, 1);
    assert.equal(h.queue.allTasks().length, 0);
  }
});

test("optional local cache copying cannot hold up the next upload", async () => {
  const h = harness(); let release;
  h.faults.cache = () => new Promise(resolve => { release = resolve; });
  h.queue.enqueue(h.input("first")); await h.flush();
  h.queue.enqueue(h.input("second")); await h.flush();
  assert.equal(h.requests.length, 2);
  assert.equal(h.queue.allTasks().length, 0);
  assert.equal(h.caches.length, 2);
  assert.equal(h.unlinked.length, 0, "sources survive their own pending cache copy");
  release(); await h.flush();
  assert.equal(h.unlinked.includes("/private/second.pdf"), true);
  assert.equal(h.unlinked.includes("/private/first.pdf"), false);
});

test("large PDF successful headers can confirm the original publication before a delayed body callback", async () => {
  const h = harness({ bytes: 8 * 1024 * 1024 });
  h.faults.request = () => new Promise(() => {});
  h.queue.enqueue(h.input()); await h.flush();
  assertSingleTransferDeadline(h);
  h.headerListeners[0]({ statusCode: 200 }); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
  assert.equal(h.aborts(), 1, "stop only after authoritative PUBLISHED result");
  assert.equal(h.queue.allTasks().length, 0);
});

test("headers alone never count as published, start another PUT or create a polling loop", async () => {
  const h = harness({ bytes: 8 * 1024 * 1024 }); let finish;
  h.faults.request = () => new Promise(resolve => { finish = resolve; });
  h.faults.confirm = async () => { throw Object.assign(new Error("missing"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" }); };
  h.queue.enqueue(h.input()); await h.flush();
  h.headerListeners[0]({ statusCode: 200 }); await h.flush();
  h.headerListeners[0]({ statusCode: 200 }); await h.flush();
  assert.equal(h.calls.filter(x => x === "confirmTrainingMaterialUpload").length, 1);
  assert.equal(h.queue.allTasks()[0].uploadedBytes, 0);
  assert.equal(h.aborts(), 0);
  assertSingleTransferDeadline(h);
  h.faults.confirm = null; finish(); await h.flush();
  assert.equal(h.requests.length, 1);
  assert.equal(h.queue.allTasks().length, 0);
});

test("lost PUT acknowledgement recovers publication before any duplicate transfer", async () => {
  const h = harness();
  h.faults.request = async () => { throw new Error("network connection reset after storage commit"); };
  h.queue.enqueue(h.input()); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks().length, 0);
});

test("HTTP permission failure stops automatic upload retries rather than wasting minutes", async () => {
  const h = harness(); h.faults.http = 403;
  h.queue.enqueue(h.input()); await h.flush();
  assert.equal(h.calls.filter((x) => x === "PUT").length, 1);
  assert.equal(h.timers.size, 0);
  assert.equal(h.queue.allTasks()[0].nextAttemptAt, 0);
  await h.queue.resume();
  assert.equal(h.calls.filter((x) => x === "PUT").length, 1);
});

test("local file reading and signing overlap, with no PUT until both complete", async () => {
  const h = harness(); let release;
  h.faults.read = () => new Promise((resolve) => { release = resolve; });
  h.queue.enqueue(h.input()); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload"]);
  release(); await h.flush();
  assert.equal(h.calls.filter((x) => x === "PUT").length, 1);
});

test("failed local read cleans its allocated upload reference without transfer", async () => {
  const h = harness(); h.faults.read = async () => { throw new Error("read failed"); };
  h.queue.enqueue(h.input()); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "discardTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks()[0].reference, "");
});

test("upload stages persist actual milestones and never invent a byte percentage", async () => {
  const h = harness(), events = [];
  h.queue.subscribe((event) => { events.push(event); });
  let release;
  h.faults.request = () => new Promise((resolve) => { release = resolve; });
  h.queue.enqueue(h.input()); await h.flush();
  assert.equal(h.queue.allTasks()[0].phase, "TRANSFERRING");
  assert.equal(h.queue.allTasks()[0].uploadedBytes, 0);
  assert.equal(await h.queue.dismissFailed(h.input().clientRequestId), false);
  release(); await h.flush();
  const progress = events.filter((event) => event.type === "progress");
  assert.deepEqual(progress.map((event) => event.task.phase), ["PREPARING", "SIGNING", "TRANSFERRING", "VERIFYING"]);
  assert.equal(progress.at(-1).task.uploadedBytes, 280 * 1024);
  assert.equal(h.queue.allTasks().length, 0);
});

test("a lost publish acknowledgement recovers the original request even if local PDF is gone", async () => {
  const h = harness(); h.faults.info = true;
  h.storage.set(h.queue.STORAGE_KEY, [{ ...h.input(), reference: "test-private-reference", state: "FAILED" }]);
  await h.queue.resume();
  assert.deepEqual(h.calls, ["confirmTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks().length, 0);
});

test("committed cold-start residue is removed without a reupload or misleading failure", async () => {
  const h = harness(); h.faults.info = true;
  h.storage.set(h.queue.STORAGE_KEY, [{ ...h.input(), state: "COMMITTED", createdAt: h.now() - 25 * 60 * 60 * 1000 }]);
  await h.queue.resume();
  assert.deepEqual(h.calls, []);
  assert.equal(h.queue.allTasks().length, 0);
});

test("removing a failed task cannot resurrect it from another upload's queue snapshot", async () => {
  const h = harness(); let release;
  h.faults.begin = () => new Promise((resolve) => { release = resolve; });
  h.storage.set(h.queue.STORAGE_KEY, [{ ...h.input("one"), state: "QUEUED" }, { ...h.input("two"), state: "FAILED", reference: "already-bound-private-reference" }]);
  const pending = h.queue.resume(); await h.flush();
  assert.equal(await h.queue.dismissFailed(h.input("two").clientRequestId), true);
  h.faults.begin = null; release(); await pending; await h.flush();
  assert.equal(h.calls.filter((action) => action === "PUT").length, 1);
  assert.equal(h.calls.filter((action) => action === "discardTrainingMaterialUpload").length, 0,
    "unknown legacy confirmation history cannot authorize deletion");
  assert.equal(h.queue.allTasks().length, 0);
});

test("timer retry and manual retry retain request/reference and run under the same owner", async () => {
  const h = harness();
  h.faults.confirm = async () => { throw new Error("temporary disconnect"); };
  h.queue.enqueue(h.input());
  await h.flush();
  assert.equal(h.queue.allTasks()[0].state, "FAILED");
  h.faults.confirm = null;
  await h.wake();
  assert.equal(h.calls.filter((action) => action === "PUT").length, 1);
  assert.equal(h.queue.allTasks().length, 0);
  h.faults.begin = async () => { throw new Error("disconnect"); };
  h.queue.enqueue(h.input("two")); await h.flush();
  h.faults.begin = null;
  assert.equal(h.queue.retry(h.input("two").clientRequestId), true);
  await h.flush();
  assert.equal(h.queue.allTasks().length, 0);
});

test("failed publish stages are actionable and never retain signed URLs", async () => {
  const h = harness();
  h.faults.confirm = async () => { throw new Error("request:fail https://private.example.test/?token=secret"); };
  h.queue.enqueue(h.input()); await h.flush();
  assert.equal(h.queue.allTasks()[0].phase, "VERIFYING");
  assert.equal(h.queue.allTasks()[0].error, "PDF 已上传，发布暂未确认；重试只确认发布，无需重新上传");
  assert.ok(!JSON.stringify(h.queue.allTasks()).includes("token=secret"));
});

test("foreground and page entry cannot reset an exhausted PDF retry budget", async () => {
  const h = harness();
  h.storage.set(h.queue.STORAGE_KEY, [{ ...h.input(), state: "FAILED", attemptCount: 6, nextAttemptAt: 0 }]);
  await h.queue.resume({ ownerStaffId: "test-owner" });
  assert.equal(h.calls.length, 0);
  assert.equal(h.queue.allTasks()[0].attemptCount, 6);
  const app = fs.readFileSync(path.join(__dirname, "../miniprogram-app/miniprogram/app.js"), "utf8");
  const page = fs.readFileSync(path.join(__dirname, "../miniprogram-app/miniprogram/pages/training-materials/index.js"), "utf8");
  assert.doesNotMatch(app, /trainingMaterialUploadQueue\.resume\(\{ retryFailed: true/);
  assert.doesNotMatch(page, /uploadQueue\.resume\(\{ retryFailed: true/);
  assert.match(app, /verificationPhotoUploadQueue\.resume\(\{ retryFailed: true \}\)/);
});

test("enqueue during an in-flight upload drains both jobs exactly once", async () => {
  const h = harness();
  let release;
  h.faults.begin = () => new Promise((resolve) => { release = resolve; });
  h.queue.enqueue(h.input()); await h.flush();
  h.queue.enqueue(h.input("two"));
  h.faults.begin = null; release(); await h.flush();
  assert.equal(h.queue.allTasks().length, 0);
  assert.equal(h.calls.filter((action) => action === "PUT").length, 2);
});

test("startup validation, role and owner checks fail closed without deleting jobs", async () => {
  const h = harness();
  h.data.startupReady = false;
  assert.throws(() => h.queue.enqueue(h.input()), { code: "TRAINING_UPLOAD_OWNER_CHANGED" });
  h.data.startupReady = true;
  h.faults.begin = async () => { h.data.session = { role: "teacher", staffId: "other" }; };
  h.queue.enqueue(h.input()); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks().length, 1);
  assert.equal(h.queue.retry(h.input().clientRequestId), false);
  assert.equal(await h.queue.resume({ ownerStaffId: "test-owner" }), false);
  h.data.session = { role: "hq", staffId: "other" };
  await h.queue.resume();
  assert.equal(h.calls.length, 1);
  h.data.session.staffId = "test-owner";
  h.faults.begin = null;
  await h.queue.resume({ retryFailed: true });
  assert.equal(h.queue.allTasks().length, 0);
});

test("expiry cleanup preserves jobs enqueued during asynchronous file cleanup", async () => {
  const h = harness();
  h.storage.set(h.queue.STORAGE_KEY, [{ ...h.input("expired"), createdAt: h.now() - 25 * 60 * 60 * 1000 }, { ...h.input("other", "other-owner"), createdAt: 1 }]);
  let release;
  h.faults.unlink = () => new Promise((resolve) => { release = resolve; });
  const pending = h.queue.resume(); await h.flush();
  h.queue.enqueue(h.input("new")); h.faults.unlink = null; release();
  await pending; await h.flush();
  assert.equal(h.calls.filter((action) => action === "PUT").length, 1);
  assert.equal(h.queue.allTasks().length, 1);
  assert.equal(h.queue.allTasks()[0].ownerStaffId, "other-owner");
});

test("an interrupted PDF PUT (499 or 502) checks the original before a serial retry", async () => {
  for (const status of [499, 502]) {
    const h = harness({ bytes: 3293670 });
    h.faults.http = status;
    let checks = 0;
    h.faults.confirm = async () => {
      if (!checks++) {
        h.faults.http = 200;
        throw Object.assign(new Error("missing"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" });
      }
    };
    h.queue.enqueue(h.input()); await h.flush();
    assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
    assert.equal(h.requests[1].url, h.requests[0].url);
    assert.equal(h.requests[1].data, h.requests[0].data);
    assert.equal(h.queue.allTasks().length, 0);
    assert.equal(h.timers.size, 0);
  }
});

test("499 after commit does not transmit twice, even after an early missing result", async () => {
  const h = harness(); let finish;
  h.faults.request = () => new Promise(resolve => { finish = resolve; });
  h.faults.confirm = async () => { throw Object.assign(new Error("missing"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" }); };
  h.queue.enqueue(h.input()); await h.flush(); await h.wake();
  h.faults.confirm = null; h.faults.http = 499; finish(); await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload", "confirmTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks().length, 0);
});

test("a missing native callback aborts at 180 seconds, reconciles once and frees the next task", async () => {
  const h = harness({ bytes: 3293670 }); let finish;
  h.faults.request = () => new Promise(resolve => { finish = resolve; });
  h.queue.enqueue(h.input()); await h.flush();
  const start = h.now();
  h.faults.request = null; h.queue.enqueue(h.input("next")); await h.flush();
  assert.equal(h.requests.length, 1);
  assert.equal(h.timers.size, 1);
  await h.wake();
  assert.equal(h.now() - start, 180000);
  assert.equal(h.aborts(), 1);
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload",
    "beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload"]);
  finish(); await h.flush();
  assert.equal(h.queue.allTasks().length, 0);
  assert.equal(h.requests.length, 2);
  assert.equal(h.timers.size, 0);
});

test("a lost native callback and an uncertain publication do not authorize a second transfer", async () => {
  const h = harness({ bytes: 3293670 });
  h.faults.request = () => new Promise(() => {});
  h.faults.confirm = async () => { throw Object.assign(new Error("temporary"), { code: "TRAINING_MATERIAL_READ_FAILED" }); };
  h.queue.enqueue(h.input()); await h.flush();
  assert.equal(h.timers.size, 1);
  await h.wake();
  assert.equal(h.queue.allTasks()[0].state, "FAILED");
  h.faults.confirm = null; await h.wake();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload", "PUT", "confirmTrainingMaterialUpload", "confirmTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks().length, 0);
});

test("hanging PDF read, signing and publication each yield to the next job and ignore late results", async () => {
  for (const phase of ["read", "begin", "confirm"]) {
    const h = harness(); let finish;
    h.faults[phase] = () => new Promise(resolve => { finish = resolve; });
    h.queue.enqueue(h.input()); await h.flush();
    h.faults[phase] = null; h.queue.enqueue(h.input("next")); await h.flush();
    assert.ok(h.timers.size, phase);
    await h.wake();
    assert.equal(h.queue.allTasks().length, 1);
    assert.equal(h.queue.allTasks()[0].state, "FAILED");
    assert.deepEqual(h.caches, ["/private/next.pdf"]);
    finish(); await h.flush();
    assert.deepEqual(h.caches, ["/private/next.pdf"]);
    await h.wake();
    assert.equal(h.requests.length, 2, phase);
    assert.equal(h.queue.allTasks().length, 0);
    assert.equal(h.timers.size, 0);
  }
});

test("a full PUT receipt is durable while the header-triggered confirmation is still waiting", async () => {
  const h = harness({ bytes: 3293670 }); let finish;
  h.faults.request = () => new Promise(resolve => { finish = resolve; });
  h.faults.confirm = () => new Promise(() => {});
  h.queue.enqueue(h.input()); await h.flush();
  h.headerListeners[0]({ statusCode: 200 }); await h.flush();
  assert.equal(h.queue.allTasks()[0].uploadedBytes, 0);
  finish(); await h.flush();
  assert.equal(h.queue.allTasks()[0].uploadedBytes, 3293670);
  const fresh = harness({ savedStorage: h.storage, bytes: 3293670 });
  fresh.faults.confirm = async () => { throw Object.assign(new Error("missing"), { code: "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" }); };
  await fresh.queue.resume(); await fresh.flush();
  assert.deepEqual(fresh.calls, ["confirmTrainingMaterialUpload"]);
  fresh.faults.confirm = null; await fresh.wake();
  assert.deepEqual(fresh.calls, ["confirmTrainingMaterialUpload", "confirmTrainingMaterialUpload"]);
});

test("a failed local queue write cannot report a successful enqueue", async () => {
  const h = harness();
  h.faults.storage = () => { throw new Error("disk full"); };
  assert.throws(() => h.queue.enqueue(h.input()), /保存/);
  await h.flush();
  assert.equal(h.queue.allTasks().length, 0);
  assert.equal(h.calls.length, 0);
});

test("native completion alone can finish a confirmed PDF without waiting for the transfer timeout", async () => {
  const h = harness({ bytes: 3293670 });
  h.faults.request = options => {
    options.complete({ statusCode: 200 });
    return new Promise(() => {});
  };
  h.queue.enqueue(h.input());
  await h.flush();
  assert.deepEqual(h.calls, ["beginTrainingMaterialUpload","PUT","confirmTrainingMaterialUpload"]);
  assert.equal(h.queue.allTasks().length,0);
  assert.equal(h.timers.size,0);
});

test("a PDF reference that cannot be persisted blocks the PUT until local storage recovers",async()=>{
  const h=harness();
  h.faults.storage=rows=>{if(rows.some(row=>row.reference)) throw new Error("storage full");};
  h.queue.enqueue(h.input());
  await h.flush();
  assert(!h.calls.includes("PUT"));
  assert(!h.calls.includes("confirmTrainingMaterialUpload"));
});

test("chat PDF starts one cover job after publication, even without the learning page", async () => {
  const h = harness();
  let complete;
  h.faults.material = { id: "71", status: "PUBLISHED", kind: "PDF" };
  h.faults.cover = ({materialId}) => {
    assert.equal(materialId,"71");
    return new Promise(resolve=>{complete=resolve});
  };
  h.queue.enqueue(h.input()); await h.flush();
  assert.equal(h.queue.allTasks().length,0,"thumbnail should not delay the queue");
  const pending = h.queue.pdfCover("71","test-owner",false);
  assert(pending);
  assert.equal(h.queue.pdfCover("71","test-owner",true),pending);
  assert.equal(h.queue.pdfCover("71","other",true),undefined);
  assert.equal(h.calls.filter(x=>x==="prepareTrainingPdfCover").length,1);
  h.data.session.loginAt = "another-login";
  complete({jpeg:"/9j/fixture"});assert.equal(await pending,"");
  assert(!JSON.stringify([...h.storage]).includes("/9j/"));
});

test("queued PDFs snapshot independent per-file settings before transferring",async()=>{
  const h=harness(),seen=[],settings={teacherVisible:true,partnerVisible:false,watermarkEnabled:false};
  h.faults.confirm=data=>seen.push(JSON.parse(JSON.stringify(data.settings)));
  h.queue.enqueue({...h.input("alpha"),settings});
  settings.partnerVisible=true;
  h.queue.enqueue({...h.input("beta"),settings});
  await h.flush();
  assert.deepEqual(seen,[{...settings,partnerVisible:false},settings]);
});
