"use strict";

const { callStaff } = require("./api");
const materialCache = require("./training-material-cache");

const STORAGE_KEY = "training-material-upload-queue-v1";
const MAX_TASK_AGE_MS = 24 * 60 * 60 * 1000;
const RETRY_DELAYS_MS = Object.freeze([1000, 3000, 8000, 20000, 60000]);
const SMALL_PDF_BYTES = 1024 * 1024;
const SLOW_ACK_CHECK_MS = 8000;
const DIRECT_TRANSFER_TIMEOUT_MS = 180000;
const STEP_TIMEOUT_MS = 45000;
// An aborted PUT may still finish. Defer one cleanup, never resend it.
const CANCEL_RECONCILE_DELAY_MS = 8 * 60 * 1000;
const listeners = new Set();
const activeOperations = new Map();
const cancellationCleanups = new Map();
let processing = false;
let rerunRequested = false;
let wakeTimer = null;
let wakeAt = 0;
let activeTaskId = "";

function clean(value) { return String(value ?? "").trim(); }
function boundedStep(promise, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(message), {
      code: "TRAINING_STEP_TIMEOUT", submissionUncertain: true
    })), STEP_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
function transferRejected(status) {
  return status >= 400 && status < 500 && ![408, 409, 429, 499].includes(status);
}
function cancellationError() { return Object.assign(new Error("上传已取消"), { code: "TRAINING_UPLOAD_CANCELLED" }); }
function isCancelled(task) {
  return task.state === "CANCELLED" || readTasks().some((item) => item.id === task.id && item.state === "CANCELLED");
}
function currentOwnerStaffId() {
  try {
    const data = getApp().globalData;
    return data?.startupReady === true && data.session?.role === "hq" ? clean(data.session.staffId) : "";
  } catch (_) { return ""; }
}
function assertOwner(task) {
  if (!task.ownerStaffId || currentOwnerStaffId() !== task.ownerStaffId) {
    throw Object.assign(new Error("请用提交资料的总部账号登录后继续上传"), { code: "TRAINING_UPLOAD_OWNER_CHANGED" });
  }
  if (isCancelled(task)) throw cancellationError();
}
function readFile(filePath) { return new Promise((resolve, reject) => wx.getFileSystemManager().readFile({ filePath, success: resolve, fail: reject })); }
function unlinkFile(filePath) { return new Promise((resolve, reject) => wx.getFileSystemManager().unlink({ filePath, success: resolve, fail: reject })); }

function normalizeTask(task = {}) {
  const createdAt = Number(task.createdAt || Date.now());
  return {
    id: clean(task.id || task.clientRequestId), clientRequestId: clean(task.clientRequestId || task.id),
    ownerStaffId: clean(task.ownerStaffId),
    ...(task.settings ? { settings: { ...task.settings } } : {}),
    title: clean(task.title), category: clean(task.category), originalName: clean(task.originalName),
    filePath: clean(task.filePath), bytes: Number(task.bytes || 0), reference: clean(task.reference),
    createdAt, updatedAt: Number(task.updatedAt || createdAt),
    attemptCount: Math.max(0, Number(task.attemptCount || 0)),
    state: clean(task.state || "QUEUED").toUpperCase(), error: clean(task.error),
    // Legacy references may already have a confirmation in flight.
    publicationStarted: task.publicationStarted === true || Boolean(task.reference) && task.publicationStarted !== false,
    cancelRemoteCleaned: task.cancelRemoteCleaned === true,
    cancelLocalCleaned: task.cancelLocalCleaned === true,
    cancelReconcileAt: Math.max(0, Number(task.cancelReconcileAt || 0)),
    phase: clean(task.phase), phaseStartedAt: Math.max(0, Number(task.phaseStartedAt || 0)),
    uploadedBytes: Math.max(0, Math.min(Number(task.bytes || 0), Number(task.uploadedBytes || 0))),
    nextAttemptAt: Math.max(0, Number(task.nextAttemptAt || 0))
  };
}

function validTask(task) {
  return /^[A-Za-z0-9_-]{16,64}$/.test(task.clientRequestId) && task.ownerStaffId
    && task.title && task.originalName && task.filePath
    && Number.isInteger(task.bytes) && task.bytes >= 8;
}

function readTasks(required = false) {
  try {
    const value = typeof wx.getStorageSync === "function" ? wx.getStorageSync(STORAGE_KEY) : [];
    return (Array.isArray(value) ? value : []).map(normalizeTask).filter(validTask);
  } catch (_) {
    if (required) throw new Error("无法读取本地上传队列，请稍后重试");
    return [];
  }
}

function writeTasks(tasks) {
  try {
    wx.setStorageSync(STORAGE_KEY, tasks.map(normalizeTask).filter(validTask));
    return true;
  } catch (_) { return false; }
}

function updateTask(task, changes) {
  const tasks = readTasks();
  const index = tasks.findIndex((item) => item.id === task.id);
  if (index >= 0 && tasks[index].state === "CANCELLED" && changes.state !== "CANCELLED") throw cancellationError();
  Object.assign(task, changes, { updatedAt: Date.now() });
  if (index >= 0) tasks[index] = normalizeTask(task); else tasks.push(normalizeTask(task));
  writeTasks(tasks);
  return task;
}

function removeTask(task) { writeTasks(readTasks().filter((item) => item.id !== task.id)); }
function snapshot(task) { return task ? { ...task } : null; }

// Share a single in-flight render with the library, even if the upload
// completes while its page is closed. No image bytes go into task storage.
const coverJobs = new Map();
let coverTail = Promise.resolve();
function pdfCover(materialId, ownerStaffId, prepare) {
  const id = clean(materialId);
  if (!/^[1-9]\d*$/.test(id) || !ownerStaffId || currentOwnerStaffId() !== clean(ownerStaffId)) return;
  const owner = { ...getApp().globalData.session };
  const key = JSON.stringify([owner.uid, owner.staffId, owner.loginAt, id]);
  if (coverJobs.has(key)) return coverJobs.get(key);
  if (!prepare) return;
  const current = () => {
    const now = getApp().globalData.session;
    return currentOwnerStaffId() === clean(ownerStaffId) && now?.uid === owner.uid && now?.loginAt === owner.loginAt;
  };
  const job = coverTail.then(async () => {
    if (!current()) return "";
    const response = await boundedStep(callStaff("prepareTrainingPdfCover", { materialId: id }), "封面生成超时");
    return current() ? response.jpeg : "";
  }).catch(() => "").finally(() => coverJobs.delete(key));
  coverJobs.set(key, job);
  coverTail = job.then(() => {});
  return job;
}

async function emit(event) {
  if (event.type === "committed" && event.material?.kind === "PDF" && event.material.status === "PUBLISHED") {
    void pdfCover(event.material.id, event.task.ownerStaffId, true);
  }
  const pending = Array.from(listeners).map((listener) => {
    try { return Promise.resolve(listener({ ...event, task: snapshot(event.task) })); }
    catch (error) { return Promise.reject(error); }
  });
  if (pending.length) await Promise.allSettled(pending);
}

async function setPhase(task, phase) {
  assertOwner(task);
  updateTask(task, { phase, phaseStartedAt: Date.now() });
  await emit({ type: "progress", task });
  assertOwner(task);
}

function uploadFailure(error, task) {
  const code = clean(error?.code).toUpperCase();
  const message = clean(error?.message || error?.errMsg);
  if (code === "TRAINING_UPLOAD_OWNER_CHANGED") return "请用提交资料的总部账号登录后继续上传";
  if (["UNAUTHENTICATED", "UNASSIGNED_IDENTITY"].includes(code)) return "登录已失效，请重新登录后重试";
  if (code === "FORBIDDEN") return "当前账号没有上传权限";
  if (task.uploadedBytes === task.bytes && ["VERIFYING", "RECOVERING"].includes(task.phase)
      && !["TRAINING_MATERIAL_SIZE_MISMATCH", "TRAINING_MATERIAL_TYPE_INVALID", "TRAINING_MATERIAL_FORMAT_INVALID", "TRAINING_MATERIAL_DELETED", "IDEMPOTENCY_CONFLICT"].includes(code)) {
    return "PDF 已上传，发布暂未确认；重试只确认发布，无需重新上传";
  }
  if (code === "TRAINING_STEP_TIMEOUT") return message;
  if ([499, 502, 503, 504].includes(Number(error?.statusCode))) return "PDF 传输中断，请检查网络后重试";
  if (/domain list|not.*domain|合法域名/i.test(message)) return "PDF 上传域名未配置，请联系总部";
  if (/timeout|timed out|超时/i.test(message)) return "PDF 上传超时，请重试";
  if (/[\u4e00-\u9fff]/.test(message) && !/https?:|token=|signature|不支持的操作/i.test(message)) return message;
  if (task.phase === "PREPARING") return "本地 PDF 读取失败，请重新选择";
  if (task.phase === "SIGNING") return "PDF 上传地址申请失败，请重试";
  if (["VERIFYING", "RECOVERING"].includes(task.phase)) return "PDF 发布结果暂未确认，请用原任务重试";
  return "PDF 传输失败，请检查网络后重试";
}

async function recoverUpload(task) {
  await setPhase(task, "RECOVERING");
  const recovered = await confirmUpload(task);
  assertOwner(task);
  if (!recovered?.material?.id) throw new Error("培训资料服务没有确认发布结果");
  return recovered;
}

async function confirmUpload(task) {
  assertOwner(task);
  updateTask(task, { publicationStarted: true });
  if (!readTasks().some((item) => item.id === task.id && item.publicationStarted)) {
    throw new Error("发布状态未保存，请重试");
  }
  const result = await boundedStep(callStaff("confirmTrainingMaterialUpload", confirmPayload(task)), "PDF 发布确认超时，请重试原任务");
  if (!/^[1-9]\d*$/.test(clean(result?.material?.id)) || result.material.status !== "PUBLISHED") {
    throw Object.assign(new Error("PDF 发布结果暂未确认，请重试原任务"), { code: "TRAINING_MATERIAL_PUBLISH_PENDING" });
  }
  if (isCancelled(task) && currentOwnerStaffId() === task.ownerStaffId && result?.material?.status === "PUBLISHED") {
    await emit({ type: "committed", task, material: result.material, cancelled: true });
  }
  return result;
}

function cleanupCancelledTask(task) {
  if (cancellationCleanups.has(task.id)) return cancellationCleanups.get(task.id);
  const cleanup = (async () => {
    const stored = readTasks().find((item) => item.id === task.id && item.state === "CANCELLED");
    if (!stored || currentOwnerStaffId() !== stored.ownerStaffId || activeOperations.has(task.id)) return;
    if (!stored.cancelLocalCleaned) {
      await unlinkFile(stored.filePath).catch((error) => {
        if (!/ENOENT|no such file|not exist/i.test(clean(error?.message || error?.errMsg))) throw error;
      });
      if (currentOwnerStaffId() !== stored.ownerStaffId) return;
      updateTask(stored, { state: "CANCELLED", cancelLocalCleaned: true });
    }
    if (!stored.publicationStarted && stored.cancelReconcileAt > Date.now()) {
      scheduleWake(stored.cancelReconcileAt - Date.now());
      return;
    }
    // Discard cannot race a publish that may have started.
    if (!stored.cancelRemoteCleaned) {
      if (stored.reference && !stored.publicationStarted) {
        const result = await callStaff("discardTrainingMaterialUpload", { reference: stored.reference });
        if (!result?.discarded && !result?.currentlyBound) return;
      }
      if (currentOwnerStaffId() !== stored.ownerStaffId) return;
      updateTask(stored, { state: "CANCELLED", cancelRemoteCleaned: true });
    }
    if (currentOwnerStaffId() === stored.ownerStaffId && !activeOperations.has(task.id)) removeTask(stored);
  })().catch(() => {}).finally(() => cancellationCleanups.delete(task.id));
  cancellationCleanups.set(task.id, cleanup);
  return cleanup;
}

function finishOperation(task, operation) {
  if (!operation.settled || !operation.drained) return;
  if (activeOperations.get(task.id) === operation) activeOperations.delete(task.id);
  if (isCancelled(task)) void cleanupCancelledTask(task);
}

function reportSlowTransfer(result, startedAt, bytes) {
  const elapsedMs = Math.max(0, Date.now() - startedAt);
  const status = Number(result?.statusCode || 0);
  if (elapsedMs < 5000 && status >= 200 && status < 300) return;
  const profile = result?.profile || {};
  const duration = (start, end) => Number.isFinite(profile[start]) && Number.isFinite(profile[end])
    ? Math.max(0, profile[end] - profile[start]) : null;
  console.info("training PDF direct transport", {
    bytes, elapsedMs, status,
    dnsMs: duration("domainLookUpStart", "domainLookUpEnd"),
    connectMs: duration("connectStart", "connectEnd"),
    tlsMs: duration("SSLconnectionStart", "SSLconnectionEnd"),
    untilResponseMs: duration("requestStart", "responseStart")
  });
}

async function signedUpload(upload, buffer, task) {
  const url = clean(upload?.url);
  const bytes = new Uint8Array(buffer).byteLength;
  if (!/^https:\/\//i.test(url) || clean(upload?.method || "PUT").toUpperCase() !== "PUT") {
    throw new Error("培训资料服务没有返回有效上传地址");
  }
  let requestTask;
  let checkpointTimer;
  let transferTimer;
  let rejectTransfer;
  let checkpointFlight;
  let nativeSettled = false;
  let resolveCheckpoint;
  let cancelled = false;
  const startedAt = Date.now();
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    clearTimeout(checkpointTimer);
    clearTimeout(transferTimer);
    rejectTransfer?.(cancellationError());
    try { requestTask?.abort?.(); } catch (_) {}
  };
  const operation = activeOperations.get(task.id);
  if (operation) operation.abort = cancel;
  const response = new Promise((resolve, reject) => {
    rejectTransfer = reject;
    // Network changes can swallow both native callbacks.
    transferTimer = setTimeout(() => {
      reject(new Error("PDF 上传超时，请重试"));
      cancel();
    }, DIRECT_TRANSFER_TIMEOUT_MS);
    requestTask = wx.request({
      url, method: "PUT", data: buffer,
      header: { ...(upload.headers || {}), "Content-Type": "application/pdf" },
      dataType: "text", responseType: "text", enableHttp2: true, enableProfile: true,
      timeout: DIRECT_TRANSFER_TIMEOUT_MS,
      complete(res) { if (res?.statusCode >= 200 && res.statusCode < 300) resolve(res); },
      success(response) {
        if (!cancelled) reportSlowTransfer(response, startedAt, bytes);
        const code = Number(response?.statusCode || 0);
        if (code >= 200 && code < 300) resolve(response);
        else reject(Object.assign(new Error(`培训 PDF 上传失败（HTTP ${code || "—"}，${bytes} 字节）`), { statusCode: code }));
      },
      fail(error) {
        if (!cancelled) reportSlowTransfer(error, startedAt, bytes);
        reject(error);
      }
    });
  });
  const nativeOutcome = response.then((value) => {
    nativeSettled = true;
    clearTimeout(transferTimer);
    if (!cancelled && currentOwnerStaffId() === task.ownerStaffId && !isCancelled(task)) {
      updateTask(task, { uploadedBytes: task.bytes });
    }
    return { value };
  }, (error) => {
    nativeSettled = true;
    clearTimeout(transferTimer);
    return { error };
  });
  const checkpoint = new Promise((resolve) => { resolveCheckpoint = resolve; });
  const checkOriginal = () => {
    if (checkpointFlight || cancelled || nativeSettled) return;
    clearTimeout(checkpointTimer);
    checkpointFlight = (async () => {
      try { return { recovered: await recoverUpload(task) }; }
      catch (error) {
        const code = clean(error?.code).toUpperCase();
        if (["TRAINING_MATERIAL_UPLOAD_INCOMPLETE", "TRAINING_MATERIAL_READ_FAILED", "TRAINING_MATERIAL_PUBLISH_PENDING"].includes(code) || error?.submissionUncertain) {
          await setPhase(task, "TRANSFERRING");
          return { error, incomplete: code === "TRAINING_MATERIAL_UPLOAD_INCOMPLETE" };
        }
        return { error, stop: true };
      }
    })().catch((error) => ({ error, stop: true }));
    checkpointFlight.then((outcome) => {
      if (outcome.recovered || outcome.stop) resolveCheckpoint({ checkpoint: outcome });
    });
  };
  if (bytes <= SMALL_PDF_BYTES) checkpointTimer = setTimeout(checkOriginal, SLOW_ACK_CHECK_MS);
  // Headers can trigger confirmation but cannot prove publication.
  try {
    requestTask?.onHeadersReceived?.(({ statusCode }) => {
      if (statusCode >= 200 && statusCode < 300) checkOriginal();
    });
  } catch (_) {}
  try {
    const first = await Promise.race([nativeOutcome, checkpoint]);
    clearTimeout(checkpointTimer);
    const checked = first.checkpoint || (checkpointFlight ? await checkpointFlight : null);
    assertOwner(task);
    if (checked?.recovered) { cancel(); return checked.recovered; }
    if (checked?.stop) { cancel(); checked.error.trainingRecoveryStopped = true; throw checked.error; }
    if (first.error) {
      const status = Number(first.error?.statusCode || 0);
      if (transferRejected(status)) throw first.error;
      if (checked?.error && !checked.incomplete) {
        checked.error.trainingRecoveryStopped = true;
        throw checked.error; // Unknown result: never blindly resend.
      }
      throw first.error;
    }
    return first.value;
  } finally {
    clearTimeout(checkpointTimer);
    clearTimeout(transferTimer);
    if (operation?.abort === cancel) operation.abort = null;
    if (currentOwnerStaffId() !== task.ownerStaffId || isCancelled(task)) cancel();
  }
}

async function signedUploadWithRetry(upload, buffer, task) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    assertOwner(task);
    try { return await signedUpload(upload, buffer, task); }
    catch (error) {
      assertOwner(task);
      lastError = error;
      if (error.trainingRecoveryStopped) throw error;
      const status = Number(error?.statusCode || 0);
      if (transferRejected(status) || (status > 0 && status < 400)) throw error;
      try {
        // Reconcile again after the PUT. An earlier miss is stale.
        return await recoverUpload(task);
      } catch (recoveryError) {
        if (clean(recoveryError?.code).toUpperCase() !== "TRAINING_MATERIAL_UPLOAD_INCOMPLETE") throw recoveryError;
      }
      assertOwner(task);
      if (status === 409 || attempt === 1) throw error;
      await setPhase(task, "TRANSFERRING");
    }
  }
  throw lastError || new Error("培训 PDF 上传失败");
}

function confirmPayload(task) {
  return {
    clientRequestId: task.clientRequestId, title: task.title, category: task.category,
    ...(task.settings ? { settings: task.settings } : {}),
    originalName: task.originalName, bytes: task.bytes, mimeType: "application/pdf",
    reference: task.reference
  };
}

function discardUnfinished(task) {
  return boundedStep(callStaff("discardTrainingMaterialUpload", { reference: task.reference }), "清理未完成的 PDF 超时").catch(() => {});
}

async function processTask(task) {
  assertOwner(task);
  if (task.reference) {
    await setPhase(task, "RECOVERING");
    try { return await confirmUpload(task); }
    catch (error) {
      if (task.uploadedBytes === task.bytes) throw error;
      if (!["TRAINING_MATERIAL_UPLOAD_INCOMPLETE", "TRAINING_MATERIAL_REFERENCE_INVALID", "TRAINING_MATERIAL_BUCKET_MISMATCH"].includes(clean(error?.code).toUpperCase())) throw error;
      assertOwner(task);
      await discardUnfinished(task);
      assertOwner(task);
      updateTask(task, { reference: "", uploadedBytes: 0 });
    }
  }
  await setPhase(task, "PREPARING");
  await setPhase(task, "SIGNING");
  // Validate the actual read below instead of serializing a second stat.
  const [local, signed] = await Promise.allSettled([
    boundedStep(readFile(task.filePath), "本地 PDF 读取超时，请重试"),
    boundedStep(callStaff("beginTrainingMaterialUpload", confirmPayload(task)), "申请 PDF 上传地址超时，请重试")
  ]);
  if (isCancelled(task) && signed.status === "fulfilled") {
    updateTask(task, { state: "CANCELLED", reference: clean(signed.value?.reference) });
  }
  assertOwner(task);
  if (signed.status === "rejected") throw signed.reason;
  const pending = signed.value;
  updateTask(task, { reference: clean(pending.reference), uploadedBytes: 0 });
  if (!task.reference || !readTasks(true).some(item => item.id === task.id && item.reference === task.reference)) {
    throw new Error("上传任务未保存，请检查微信存储空间");
  }
  if (local.status === "rejected" || local.value?.data?.byteLength !== task.bytes) {
    await discardUnfinished(task);
    assertOwner(task);
    updateTask(task, { reference: "" });
    if (local.reason?.code === "TRAINING_STEP_TIMEOUT") throw local.reason;
    throw local.status === "rejected" ? new Error("本地 PDF 读取失败，请重新选择") : new Error("待传 PDF 读取不完整，请重新选择");
  }
  await setPhase(task, "TRANSFERRING");
  const recovered = await signedUploadWithRetry(pending.upload || {}, local.value.data, task);
  assertOwner(task);
  updateTask(task, { uploadedBytes: task.bytes });
  await setPhase(task, "VERIFYING");
  if (recovered?.material?.id) return recovered;
  return confirmUpload(task);
}

function scheduleWake(delay) {
  const nextWakeAt = Date.now() + Math.max(250, Number(delay || 0));
  if (wakeTimer && wakeAt <= nextWakeAt) return;
  if (wakeTimer) clearTimeout(wakeTimer);
  wakeAt = nextWakeAt;
  wakeTimer = setTimeout(() => { wakeTimer = null; wakeAt = 0; void resume(); }, Math.max(250, Number(delay || 0)));
}

async function cleanupExpiredTasks(tasks, ownerStaffId) {
  const now = Date.now();
  for (const task of tasks) {
    if (task.ownerStaffId === ownerStaffId && task.state === "CANCELLED") {
      if (!activeOperations.has(task.id)) void cleanupCancelledTask(task);
      continue;
    }
    if (task.ownerStaffId === ownerStaffId && task.state !== "COMMITTED" && now - task.createdAt > MAX_TASK_AGE_MS) {
      assertOwner(task);
      if (task.reference && !task.publicationStarted) await discardUnfinished(task);
      assertOwner(task);
      await boundedStep(unlinkFile(task.filePath), "清理本地 PDF 超时").catch(() => {});
      removeTask(task);
      await emit({ type: "expired", task, error: "培训 PDF 待传时间已超过 24 小时，请重新选择" });
    }
  }
  return readTasks();
}

async function resume(options = {}) {
  const ownerStaffId = currentOwnerStaffId();
  if (!ownerStaffId || (options.ownerStaffId && clean(options.ownerStaffId) !== ownerStaffId)) return false;
  if (processing) { rerunRequested = true; return false; }
  processing = true;
  try {
    let tasks = await cleanupExpiredTasks(readTasks(), ownerStaffId);
    tasks = tasks.filter((task) => task.ownerStaffId === ownerStaffId);
    if (options.retryFailed === true) {
      tasks = tasks.map((task) => task.state === "FAILED" ? updateTask(task, { state: "QUEUED", error: "", attemptCount: 0, nextAttemptAt: 0 }) : task);
    }
    for (const stored of tasks) {
      if (currentOwnerStaffId() !== ownerStaffId) break;
      const current = readTasks().find((item) => item.id === stored.id && item.ownerStaffId === ownerStaffId);
      if (!current) continue;
      const task = normalizeTask(current);
      if (task.state === "CANCELLED") continue;
      if (task.state === "COMMITTED") {
        removeTask(task);
        await boundedStep(unlinkFile(task.filePath), "清理本地 PDF 超时").catch(() => {});
        await emit({ type: "settled", task });
        continue;
      }
      const now = Date.now();
      if (task.state === "FAILED" && task.nextAttemptAt > now) { scheduleWake(task.nextAttemptAt - now); continue; }
      if (task.state === "FAILED" && task.attemptCount > RETRY_DELAYS_MS.length) continue;
      activeTaskId = task.id;
      updateTask(task, { state: "UPLOADING", phase: "PREPARING", phaseStartedAt: now, error: "", attemptCount: task.attemptCount + 1, nextAttemptAt: 0 });
      await emit({ type: "state", task });
      if (!readTasks().some((item) => item.id === task.id && item.state !== "CANCELLED")) { activeTaskId = ""; continue; }
      const operation = { task, abort: null, cancel: null, settled: false, drained: false };
      const cancellation = new Promise((_, reject) => { operation.cancel = () => { operation.abort?.(); reject(cancellationError()); }; });
      activeOperations.set(task.id, operation);
      const work = processTask(task).finally(() => {
        operation.settled = true;
        finishOperation(task, operation);
      });
      try {
        const result = await Promise.race([work, cancellation]);
        assertOwner(task);
        if (!result?.material?.id) throw new Error("培训资料服务没有确认发布结果");
        updateTask(task, { state: "COMMITTED", error: "", nextAttemptAt: 0 });
        await emit({ type: "committed", task, material: result.material });
        removeTask(task);
        void materialCache.store(task.filePath, result.material).catch(() => {})
          .then(() => unlinkFile(task.filePath).catch(() => {}));
      } catch (error) {
        if (error?.code === "TRAINING_UPLOAD_CANCELLED" || isCancelled(task)) continue;
        const message = uploadFailure(error, task);
        const retryIndex = Math.min(task.attemptCount - 1, RETRY_DELAYS_MS.length - 1);
        const status = Number(error?.statusCode || 0);
        const terminal = transferRejected(status) || status === 409
          || ["FORBIDDEN", "UNAUTHENTICATED", "UNASSIGNED_IDENTITY", "BAD_REQUEST", "IDEMPOTENCY_CONFLICT",
            "TRAINING_MATERIAL_SIZE_MISMATCH", "TRAINING_MATERIAL_TYPE_INVALID", "TRAINING_MATERIAL_FORMAT_INVALID", "TRAINING_MATERIAL_DELETED"].includes(clean(error?.code).toUpperCase());
        const canRetry = !terminal && error?.code !== "TRAINING_UPLOAD_OWNER_CHANGED"
          && task.attemptCount <= RETRY_DELAYS_MS.length;
        const nextAttemptAt = canRetry ? Date.now() + RETRY_DELAYS_MS[retryIndex] : 0;
        updateTask(task, { state: "FAILED", error: message, nextAttemptAt,
          attemptCount: terminal ? RETRY_DELAYS_MS.length + 1 : task.attemptCount });
        await emit({ type: "failed", task, error: message });
        if (canRetry) scheduleWake(RETRY_DELAYS_MS[retryIndex]);
        if (error?.code === "TRAINING_UPLOAD_OWNER_CHANGED") break;
      } finally {
        activeTaskId = "";
        operation.drained = true;
        finishOperation(task, operation);
      }
    }
    return true;
  } catch (error) {
    if (error?.code === "TRAINING_UPLOAD_OWNER_CHANGED") return false;
    throw error;
  } finally {
    processing = false;
    if (rerunRequested) { rerunRequested = false; void resume(); }
  }
}

function enqueue(input) {
  const task = normalizeTask({ ...input, id: input.clientRequestId, state: "QUEUED", createdAt: Date.now() });
  if (!validTask(task)) throw new Error("培训 PDF 后台上传任务无效");
  assertOwner(task);
  const tasks = readTasks(true);
  if (tasks.some((item) => item.id === task.id)) throw new Error("上传任务已存在，请勿重复提交");
  tasks.push(task);
  if (!writeTasks(tasks)) throw new Error("无法保存上传任务，请检查微信存储空间后重试");
  void emit({ type: "queued", task });
  void resume();
  return snapshot(task);
}

function subscribe(listener) {
  if (typeof listener !== "function") return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function allTasks() { return readTasks().filter((task) => task.state !== "CANCELLED").map(snapshot); }

async function cancel(taskId) {
  const task = readTasks().find((item) => item.id === clean(taskId));
  if (!task || currentOwnerStaffId() !== task.ownerStaffId || task.state === "COMMITTED") return false;
  if (task.state === "CANCELLED") return true;
  const operation = activeOperations.get(task.id);
  const uncertainPut = !task.publicationStarted && (operation?.abort || task.phase === "TRANSFERRING");
  updateTask(task, { state: "CANCELLED", nextAttemptAt: 0, error: "",
    cancelReconcileAt: uncertainPut ? Date.now() + CANCEL_RECONCILE_DELAY_MS : 0 });
  if (!readTasks().some((item) => item.id === task.id && item.state === "CANCELLED")) {
    throw new Error("取消未保存，请重试；暂未停止原任务");
  }
  if (operation) operation.task.state = "CANCELLED";
  operation?.cancel();
  await emit({ type: "cancelled", task });
  if (!operation) void cleanupCancelledTask(task);
  void resume();
  return true;
}
function retry(taskId) {
  const task = readTasks().find((item) => item.id === clean(taskId));
  if (!task) return false;
  if (currentOwnerStaffId() !== task.ownerStaffId) return false;
  if (task.state !== "FAILED" || activeTaskId === task.id) return false;
  updateTask(task, { state: "QUEUED", error: "", attemptCount: 0, nextAttemptAt: 0 });
  void resume();
  return true;
}

async function dismissFailed(taskId) {
  const task = readTasks().find((item) => item.id === clean(taskId));
  if (!task || task.state !== "FAILED" || activeTaskId === task.id
      || currentOwnerStaffId() !== task.ownerStaffId) return false;
  removeTask(task); // Stop retries before asynchronous cleanup starts.
  await emit({ type: "removed", task });
  if (task.reference && !task.publicationStarted && currentOwnerStaffId() === task.ownerStaffId) {
    await discardUnfinished(task);
  }
  await boundedStep(unlinkFile(task.filePath), "清理本地 PDF 超时").catch(() => {});
  return true;
}

module.exports = { STORAGE_KEY, enqueue, resume, retry, cancel, dismissFailed, subscribe, allTasks, pdfCover };
