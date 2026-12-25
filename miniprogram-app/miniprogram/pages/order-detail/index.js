const { callFace, callPhoto, callStaff, callRating } = require("../../services/api");
const { requireSession } = require("../../services/session");
const query = require("../../services/query-tools");
const submission = require("../../services/submission");
const { saveImageToAlbum, isPermissionFailure } = require("../../services/photo-album");
const photoUploadQueue = require("../../services/verification-photo-upload-queue");
const {
  renderReceiptCanvas,
  exportReceiptJpegs,
  createPdfBytes: jpegPdf,
  safeFilename
} = require("../../services/order-receipt");

const PHOTO_SLOT_COUNT = 5;
const DETAIL_PHOTO_SLOTS = Object.freeze([1, 2, 3, 4]);
const MAX_EXTRA_FAST_PATH_BYTES = 768 * 1024;
const MAX_EXTRA_UPLOAD_PHOTO_BYTES = 512 * 1024;
const MAX_EXTRA_ALBUM_UPLOAD_PHOTO_BYTES = 4608 * 1024;
const MAX_EXTRA_SERVER_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_EXTRA_PHOTO_EDGE = 1024;
const EXTRA_ALBUM_JPEG_NORMALIZE_ATTEMPTS = Object.freeze([
  Object.freeze({ maxEdge: 3200, quality: 0.92 }),
  Object.freeze({ maxEdge: 3000, quality: 0.90 }),
  Object.freeze({ maxEdge: 2800, quality: 0.88 }),
  Object.freeze({ maxEdge: 2560, quality: 0.86 }),
  Object.freeze({ maxEdge: 2400, quality: 0.84 }),
  Object.freeze({ maxEdge: 2200, quality: 0.80 }),
  Object.freeze({ maxEdge: 2000, quality: 0.78 }),
  Object.freeze({ maxEdge: 1800, quality: 0.74 }),
  Object.freeze({ maxEdge: 1600, quality: 0.70 }),
  Object.freeze({ maxEdge: 1400, quality: 0.68 }),
  Object.freeze({ maxEdge: 1280, quality: 0.64 })
]);
const EXTRA_PHOTO_NORMALIZE_ATTEMPTS = Object.freeze([
  Object.freeze({ maxEdge: MAX_EXTRA_PHOTO_EDGE, quality: 0.58 }),
  Object.freeze({ maxEdge: MAX_EXTRA_PHOTO_EDGE, quality: 0.42 }),
  Object.freeze({ maxEdge: MAX_EXTRA_PHOTO_EDGE, quality: 0.32 }),
  Object.freeze({ maxEdge: 896, quality: 0.30 }),
  Object.freeze({ maxEdge: 768, quality: 0.27 }),
  Object.freeze({ maxEdge: 640, quality: 0.24 })
]);
const ORIGINAL_PHOTO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const ORIGINAL_PHOTO_CACHE_STORAGE_KEY = "order-original-photo-cache-v1";
const PHOTO_LABELS = Object.freeze(["客户建档留存照", "客户核销照片", "补充照片 1", "补充照片 2", "补充照片 3"]);

function value(row, snake, camel) { return row?.[snake] ?? row?.[camel] ?? ""; }
function clean(input) { return String(input ?? "").trim(); }
function optionalNumber(input) {
  if (input === null || input === undefined || input === "") return "—";
  const number = Number(input);
  return Number.isFinite(number) ? `${number} 次` : "—";
}
function normalizedInstructions(input) { return clean(input).replace(/\r\n?/g, "\n"); }
function orderItems(source) {
  let items = value(source, "order_items", "orderItems");
  if (typeof items === "string" && items) items = JSON.parse(items);
  return Array.isArray(items) ? items : [];
}
function normalizeProductGifts(input) {
  let rows = input;
  if (typeof rows === "string") {
    try { rows = JSON.parse(rows); } catch (_) { rows = []; }
  }
  return (Array.isArray(rows) ? rows : []).map((item, index) => ({
    id: clean(item?.id || index + 1),
    retailProductId: clean(item?.retailProductId ?? item?.retail_product_id ?? item?.productId ?? item?.product_id),
    productCode: clean(item?.productCode ?? item?.product_code_snapshot ?? item?.product_code),
    productName: clean(item?.productName ?? item?.product_name_snapshot ?? item?.product_name),
    unitCount: Number(item?.unitCount ?? item?.unit_count ?? item?.quantity ?? 0),
    displayOrder: Number(item?.displayOrder ?? item?.display_order ?? index + 1)
  })).filter((item) => item.retailProductId && Number.isInteger(item.unitCount) && item.unitCount > 0)
    .sort((left, right) => left.displayOrder - right.displayOrder);
}

function exactOrderKind(baseType, originalType) {
  const family = clean(baseType).toUpperCase() === "VERIFICATION" ? "VERIFICATION" : "RECHARGE";
  const exact = clean(originalType).toUpperCase();
  if (family === "VERIFICATION") {
    return {
      category: exact === "EXPERIENCE" ? "EXPERIENCE" : "VERIFICATION",
      noun: exact === "EXPERIENCE" ? "体验核销" : "核销",
      typeLabel: query.typeLabel(family, exact)
    };
  }
  return {
    category: exact === "REFUND" ? "REFUND" : "RECHARGE",
    noun: exact === "REFUND" ? "退费" : "充值",
    typeLabel: query.typeLabel(family, exact)
  };
}

function routeOrderExpectation(route = {}) {
  const baseType = clean(route.baseType).toUpperCase();
  const requestedCategory = clean(route.category).toUpperCase();
  const recordId = clean(route.recordId);
  const recordCode = clean(route.recordCode).toUpperCase();
  if (!recordId || !recordCode) throw new Error("工单详情链接缺少完整工单编号");
  if (baseType === "RECHARGE") {
    if (["RECHARGE", "NEW"].includes(requestedCategory)) {
      return { baseType, category: "RECHARGE", originalType: "NEW", recordId, recordCode };
    }
    if (requestedCategory === "REFUND") {
      return { baseType, category: "REFUND", originalType: "REFUND", recordId, recordCode };
    }
    if (requestedCategory === "VOID") {
      return { baseType, category: "VOID", originalType: "", recordId, recordCode, requireVoidRequest: true };
    }
    throw new Error("工单详情链接中的充值业务类型无效");
  }
  if (baseType === "VERIFICATION") {
    if (["VERIFICATION", "NORMAL"].includes(requestedCategory)) {
      return { baseType, category: "VERIFICATION", originalType: "NORMAL", recordId, recordCode };
    }
    if (requestedCategory === "EXPERIENCE") {
      return { baseType, category: "EXPERIENCE", originalType: "EXPERIENCE", recordId, recordCode };
    }
    if (requestedCategory === "SUPPLEMENT") {
      return { baseType, category: "SUPPLEMENT", originalType: "SUPPLEMENT", recordId, recordCode };
    }
    throw new Error("工单详情链接中的核销业务类型无效");
  }
  throw new Error("工单详情链接中的业务大类无效");
}

function assertExactRouteOrder(route, order = {}) {
  const expected = routeOrderExpectation(route);
  const serverBaseType = clean(order.serverBaseType).toUpperCase();
  const serverId = clean(order.id);
  const serverCode = clean(order.recordCode).toUpperCase();
  const serverOriginalType = clean(order.originalType).toUpperCase();
  const serverStatus = clean(order.recordStatus).toUpperCase();
  const voidStatus = clean(order.voidStatus).toUpperCase();
  if (serverId !== expected.recordId) throw new Error("数据库返回的工单与详情链接编号不一致");
  if (serverCode !== expected.recordCode) throw new Error("数据库返回的完整工单号与详情链接不一致");
  if (serverBaseType !== expected.baseType) throw new Error("数据库返回的工单业务大类与详情链接不一致");
  if (expected.requireVoidRequest) {
    if (!voidStatus || voidStatus === "NONE") throw new Error("数据库返回的工单不是详情链接指定的作废业务");
  } else if (
    serverOriginalType !== expected.originalType &&
    !(expected.originalType === "NORMAL" && serverOriginalType === "SUPPLEMENT" && serverStatus === "APPROVED")
  ) {
    throw new Error("数据库返回的工单业务类型与详情链接不一致");
  }
  return expected;
}

function detailStatusLabel(baseType, originalType, status) {
  const family = clean(baseType).toUpperCase();
  const exact = clean(originalType).toUpperCase();
  const state = clean(status).toUpperCase();
  if (family === "VERIFICATION" && ["NORMAL", "SUPPLEMENT", "EXPERIENCE"].includes(exact) && state === "APPROVED") return "已完成";
  return query.statusLabel(state);
}

function receiptDocumentData(order, baseType, template, ratingQrSource = "") {
  const source = order || {};
  const recharge = clean(baseType).toUpperCase() === "RECHARGE";
  const refund = recharge && clean(source.originalType).toUpperCase() === "REFUND";
  const supplement = !recharge && clean(source.originalType).toUpperCase() === "SUPPLEMENT";
  const reviewVisible = recharge || supplement;
  const businessName = refund ? "退费" : recharge ? "充值" : "核销";
  const projects = recharge ? query.rechargeLabel(source).split("\n") : [];
  const customerIdentity = [clean(source.customerName), clean(source.customerCode)].filter(Boolean).join(" · ") || "—";
  const facts = [
    { label: "客户", value: customerIdentity, singleLine: true, span: 2 },
    recharge ? { label: "项目及次数", projects, span: 2 } : { label: "项目", value: source.productName, singleLine: true, span: 2 },
    { label: "门店", value: source.storeName, singleLine: true },
    { label: "业务老师", value: source.teacherName || "未指定", singleLine: true }
  ];
  const details = recharge ? [
    { label: refund ? "退费次数" : "充值次数", value: `${Number(source.unitCount || 0)} 次` },
    { label: "提交时间", value: source.submittedAt || "—" },
    { label: "审核时间", value: source.reviewedAt || "—" }
  ] : [
    { label: "工单类型", value: source.typeLabel || "核销" },
    { label: "次数", value: `${Number(source.unitCount || 0)} 次` },
    { label: "提交时间", value: source.submittedAt || "—", span: 2 }
  ];
  const productGifts = recharge ? normalizeProductGifts(source.productGifts) : [];
  // 客户可下载的 PDF／图片凭证只包含业务事实，任何门店、审核、补录或作废留言都不得进入导出模型。
  const messages = [];
  return {
    filename: `${source.customerName || "客户"}+${projects.length > 1 ? source.recordCode : source.productName || "项目"}+${businessName}`,
    kind: source.typeLabel || businessName,
    title: `${refund ? "退费单" : recharge ? "充值单" : "核销单"} ${source.recordCode || "—"}`,
    subtitle: `门店详细地址：${source.storeAddress || "未填写"}`,
    facts,
    customerFacing: true,
    compactVerification: !recharge,
    detailTitle: refund ? "退费信息" : recharge ? "充值信息" : "核销信息",
    detailSubtitle: refund ? "退费次数与办理时间" : recharge ? "充值次数与办理时间" : "核销次数与办理时间",
    details,
    productGifts,
    messages,
    ratingQr: ratingQrSource ? {
      source: ratingQrSource,
      title: "扫码评价本次服务",
      description: "请选择门店环境、老师服务和整体体验 1–5 星，可填写文字留言。"
    } : null,
    productTemplate: {
      productName: template.productName || source.productName || "产品",
      productType: template.productType || "未分类",
      instructions: recharge ? template.rechargeInstructions : template.verificationInstructions,
      logoRequired: Boolean(template.logo)
    }
  };
}

function stars(score) {
  const value = Math.max(0, Math.min(5, Number(score) || 0));
  return `${"★".repeat(value)}${"☆".repeat(5 - value)}`;
}

function emptyRating() {
  return {
    submitted: false,
    requiresTeacherScore: false,
    storeEnvironmentScore: 0,
    teacherServiceScore: 0,
    overallExperienceScore: 0,
    storeEnvironmentStars: "",
    teacherServiceStars: "",
    overallExperienceStars: "",
    customerComment: "",
    submittedAtLabel: "—"
  };
}

function normalizeCustomerRating(result = {}) {
  const submitted = result.submitted === true || clean(result.ratingStatus).toUpperCase() === "SUBMITTED";
  if (!submitted) return { ...emptyRating(), requiresTeacherScore: result.requiresTeacherScore === true };
  const storeEnvironmentScore = Number(result.storeEnvironmentScore || 0);
  const teacherServiceScore = Number(result.teacherServiceScore || 0);
  const overallExperienceScore = Number(result.overallExperienceScore || 0);
  return {
    submitted: true,
    requiresTeacherScore: result.requiresTeacherScore === true,
    storeEnvironmentScore,
    teacherServiceScore,
    overallExperienceScore,
    storeEnvironmentStars: stars(storeEnvironmentScore),
    teacherServiceStars: stars(teacherServiceScore),
    overallExperienceStars: stars(overallExperienceScore),
    customerComment: clean(result.customerComment),
    submittedAtLabel: query.displayDateTimeAny(result.submittedAt, result.submitted_at)
  };
}

function labelsForManifest(result, noun = "核销") {
  const labels = [...PHOTO_LABELS];
  if (clean(result?.faceSubjectType).toUpperCase() === "TEACHER") {
    labels[0] = "老师登记照";
    labels[1] = "老师核销照片";
  } else {
    labels[1] = `${clean(noun) || "核销"}现场照`;
  }
  return labels;
}

function buildPhotoSlots(state = "empty", labels = PHOTO_LABELS) {
  return Array.from({ length: PHOTO_SLOT_COUNT }, (_, slot) => ({
    slot,
    label: labels[slot] || `照片 ${slot + 1}`,
    visible: DETAIL_PHOTO_SLOTS.includes(slot),
    state,
    declared: false,
    thumbnailState: state === "loading" ? "loading" : "empty",
    thumbnailUrl: "",
    retrying: false,
    retryError: "",
    originalBusy: false,
    originalAction: "",
    uploadState: "",
    uploadError: "",
    pendingTaskId: ""
  }));
}

function normalizePhotoManifest(result, labels = PHOTO_LABELS) {
  if (!result || !Array.isArray(result.photos)) throw new Error("照片清单格式无效");
  if (result.maxPhotos !== undefined && Number(result.maxPhotos) !== PHOTO_SLOT_COUNT) {
    throw new Error("照片清单位置数量与当前页面不一致");
  }
  const rows = new Map();
  result.photos.forEach((photo) => {
    const slot = Number(photo?.slot);
    if (!Number.isInteger(slot) || slot < 0 || slot >= PHOTO_SLOT_COUNT || rows.has(slot)) {
      throw new Error("照片清单包含无效或重复的位置");
    }
    rows.set(slot, photo);
  });
  const slots = buildPhotoSlots("empty", labels).map((slot) => {
    const photo = rows.get(slot.slot);
    if (!photo) return slot;
    const thumbnailUrl = clean(photo.thumbnailUrl);
    return {
      ...slot,
      ...photo,
      slot: slot.slot,
      label: slot.label,
      state: "ready",
      declared: true,
      thumbnailUrl,
      thumbnailState: thumbnailUrl ? "ready" : "error",
      retrying: false,
      retryError: "",
      originalBusy: false,
      originalAction: ""
    };
  });
  return { slots, count: rows.size };
}

function normalizeStaffOrder(row, baseType) {
  const source = row || {};
  const record = query.normalizeRecord(source, baseType);
  const originalStatus = clean(value(source, "original_status", "originalStatus") || record.recordStatus);
  const originalType = clean(value(source, "original_type", "originalType") || record.originalType).toUpperCase();
  const address = [
    value(source, "store_province", "storeProvince"), value(source, "store_city", "storeCity"),
    value(source, "store_district", "storeDistrict"), value(source, "store_address_detail", "storeAddressDetail")
  ].map(clean).filter(Boolean).join("");
  return {
    ...record,
    serverBaseType: clean(value(source, "record_type", "recordType")).toUpperCase(),
    originalType,
    typeLabel: query.typeLabel(baseType, originalType),
    recordStatus: originalStatus,
    statusLabel: detailStatusLabel(baseType, originalType, originalStatus),
    reviewedAt: query.displayDateTimeAny(
      source.reviewedAt, source.reviewed_at, source.originalReviewedAt, source.original_reviewed_at,
      source.approvedAt, source.approved_at, source.reviewTime, source.review_time
    ),
    storeAddress: address || "未填写",
    message: clean(value(source, "initial_store_note", "initialStoreNote")),
    reviewNote: clean(value(source, "initial_review_note", "initialReviewNote")),
    supplementNote: clean(value(source, "supplement_note", "supplementNote")),
    balanceBeforeLabel: optionalNumber(value(source, "balance_before_count", "balanceBeforeCount")),
    balanceAfterLabel: optionalNumber(value(source, "balance_after_count", "balanceAfterCount")),
    voidStatus: clean(value(source, "void_request_status", "voidRequestStatus")),
    voidNote: clean(value(source, "void_request_note", "voidRequestNote")),
    voidReviewNote: clean(value(source, "void_review_note", "voidReviewNote")),
    voidSubmittedAt: query.displayDateTimeAny(source.voidRequestedAt, source.void_requested_at),
    voidReviewedAt: query.displayDateTimeAny(source.voidReviewedAt, source.void_reviewed_at),
    orderItems: orderItems(source),
    productGifts: normalizeProductGifts(value(source, "product_gifts", "productGifts"))
  };
}

function normalizeTeacherOrder(row, baseType) {
  const source = row || {};
  const record = query.normalizeRecord(source, baseType);
  const originalType = clean(source.originalType || source.original_type || record.originalType).toUpperCase();
  const address = [source.storeProvince, source.storeCity, source.storeDistrict, source.storeAddressDetail].map(clean).filter(Boolean).join("");
  return {
    ...record,
    serverBaseType: clean(source.recordType).toUpperCase(),
    originalType,
    typeLabel: query.typeLabel(baseType, originalType),
    reviewedAt: query.displayDateTimeAny(
      source.reviewedAt, source.reviewed_at, source.originalReviewedAt, source.original_reviewed_at,
      source.approvedAt, source.approved_at
    ),
    storeAddress: address || "未填写",
    message: clean(source.message), reviewNote: clean(source.reviewNote), supplementNote: clean(source.supplementNote),
    balanceBeforeLabel: optionalNumber(source.balanceBeforeCount), balanceAfterLabel: optionalNumber(source.balanceAfterCount),
    voidStatus: clean(source.voidRequestStatus), voidNote: "", voidReviewNote: "", voidSubmittedAt: "—", voidReviewedAt: "—",
    orderItems: orderItems(source),
    productGifts: normalizeProductGifts(source.productGifts)
  };
}

function wxCall(invoke) { return new Promise((resolve, reject) => invoke(resolve, reject)); }
function readFile(filePath, encoding) {
  return wxCall((resolve, reject) => wx.getFileSystemManager().readFile({ filePath, ...(encoding ? { encoding } : {}), success: resolve, fail: reject }));
}
function readFileHead(filePath, length = 12) {
  return wxCall((resolve, reject) => wx.getFileSystemManager().readFile({
    filePath, position: 0, length, success: resolve, fail: reject
  }));
}
function writeFile(filePath, data) {
  return wxCall((resolve, reject) => wx.getFileSystemManager().writeFile({ filePath, data, success: resolve, fail: reject }));
}
function copyFile(srcPath, destPath) {
  return wxCall((resolve, reject) => wx.getFileSystemManager().copyFile({ srcPath, destPath, success: resolve, fail: reject }));
}
function unlinkFile(filePath) {
  return wxCall((resolve, reject) => wx.getFileSystemManager().unlink({ filePath, success: resolve, fail: reject }));
}
function fileInfo(filePath) {
  return wxCall((resolve, reject) => wx.getFileSystemManager().getFileInfo({ filePath, success: resolve, fail: reject }));
}
function openPdfDocument(filePath) {
  if (typeof wx.openDocument !== "function") {
    return Promise.reject(new Error("当前微信版本无法打开 PDF，请升级微信后重试"));
  }
  return wxCall((resolve, reject) => wx.openDocument({
    filePath,
    fileType: "pdf",
    showMenu: true,
    success: resolve,
    fail: reject
  }));
}
function imageInfo(src) { return wxCall((resolve, reject) => wx.getImageInfo({ src, success: resolve, fail: reject })); }
function proportionalPhotoSize(width, height, maxEdge) {
  const sourceWidth = Number(width || 0);
  const sourceHeight = Number(height || 0);
  const edge = Number(maxEdge || 0);
  const scale = Math.min(1, edge / Math.max(sourceWidth, sourceHeight));
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale))
  };
}
function photoAspectEnvelope(width, height) {
  const shorter = Math.min(Number(width || 0), Number(height || 0));
  const longer = Math.max(Number(width || 0), Number(height || 0));
  return shorter > 0 && longer > 0 ? longer / shorter : 0;
}
function assertPhotoAspect(sourceWidth, sourceHeight, outputWidth, outputHeight) {
  const sourceAspect = photoAspectEnvelope(sourceWidth, sourceHeight);
  const outputAspect = photoAspectEnvelope(outputWidth, outputHeight);
  if (!sourceAspect || !outputAspect || Math.abs(Math.log(outputAspect / sourceAspect)) > 0.015) {
    throw new Error("照片压缩后的画面比例异常，已阻止上传不完整照片");
  }
}
function imageFormat(bytes) {
  if (!(bytes instanceof Uint8Array)) return "";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 8
      && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "png";
  if (bytes.length >= 12
      && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
      && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "webp";
  return "";
}
function loadCanvasImage(canvas, source) {
  return new Promise((resolve, reject) => {
    const image = canvas.createImage();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("当前微信版本无法读取这张照片，请改选 JPG、PNG 或 WebP 图片"));
    image.src = source;
  });
}
function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  parts.forEach((part) => {
    const bytes = part instanceof Uint8Array ? part : new Uint8Array(part);
    output.set(bytes, offset);
    offset += bytes.byteLength;
  });
  return output;
}

function jpegDataUrl(input, expectedBytes = 0) {
  const source = clean(input);
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/i.exec(source);
  if (!match) throw new Error("照片服务没有返回有效 JPEG 原图");
  let buffer;
  try { buffer = wx.base64ToArrayBuffer(match[1]); } catch (_) { throw new Error("照片原图数据无法解析"); }
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Error("照片原图不是有效 JPEG");
  const recorded = Number(expectedBytes || 0);
  if (recorded > 0 && bytes.byteLength !== recorded) throw new Error("照片原图与数据库记录大小不一致");
  return { source, buffer, bytes: bytes.byteLength };
}

function requestId(slot) {
  const random = Math.random().toString(36).slice(2, 14).padEnd(12, "0");
  return `mini-photo-${Date.now().toString(36)}-${Number(slot)}-${random}`.slice(0, 64);
}

function photoPreviewPath(recordId, slot, token = "") {
  const safeRecord = clean(recordId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48) || "record";
  const safeToken = clean(token).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || "page";
  return `${wx.env.USER_DATA_PATH}/order-photo-preview-${safeRecord}-${Number(slot)}-${safeToken}.jpg`;
}

function originalPhotoCacheKey(recordId, slot) {
  return `${clean(recordId)}:${Number(slot)}`;
}

function shortHash(input) {
  let hash = 2166136261;
  const source = String(input || "");
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function photoManifestIdentity(photo) {
  if (!photo?.declared) return "empty";
  return [
    "declared",
    clean(photo.uploadedAt || photo.uploaded_at || photo.updatedAt || photo.updated_at),
    Number(photo.originalBytes || photo.original_bytes || 0),
    clean(photo.objectKey || photo.object_key || photo.originalObjectRef || photo.original_object_ref),
    clean(photo.etag || photo.sha256)
  ].join("|");
}

function originalPhotoFilePath(recordId, slot, token, sequence) {
  const safeRecord = clean(recordId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48) || "record";
  const safeToken = clean(token).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || "page";
  return `${wx.env.USER_DATA_PATH}/order-photo-${safeRecord}-${Number(slot)}-${safeToken}-${Number(sequence)}.jpg`;
}

function persistentOriginalPhotoFilePath(recordId, slot, identity) {
  const safeRecord = clean(recordId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48) || "record";
  return `${wx.env.USER_DATA_PATH}/order-photo-cache-${safeRecord}-${Number(slot)}-${shortHash(identity)}.jpg`;
}

function pendingUploadPhotoFilePath(recordId, slot, uploadRequestId) {
  const safeRecord = clean(recordId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48) || "record";
  const safeRequest = clean(uploadRequestId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "pending";
  return `${wx.env.USER_DATA_PATH}/order-photo-pending-${safeRecord}-${Number(slot)}-${safeRequest}.jpg`;
}

function readOriginalPhotoCacheIndex() {
  try {
    const stored = typeof wx.getStorageSync === "function" ? wx.getStorageSync(ORIGINAL_PHOTO_CACHE_STORAGE_KEY) : {};
    return stored && typeof stored === "object" && !Array.isArray(stored) ? { ...stored } : {};
  } catch (_) { return {}; }
}

function writeOriginalPhotoCacheIndex(index) {
  try {
    if (typeof wx.setStorageSync === "function") wx.setStorageSync(ORIGINAL_PHOTO_CACHE_STORAGE_KEY, index || {});
  } catch (_) {}
}

function originalDownloadDomainFailure(error) {
  return /domain list|合法域名|not in domain|url not in/i.test(clean(error?.errMsg || error?.message));
}

function originalPhotoErrorMessage(error, fallback = "原图读取失败，请稍后重试") {
  const message = clean(error?.message || error?.errMsg);
  if (/cancel/i.test(message)) return "";
  if (originalDownloadDomainFailure(error)) return "原图下载地址暂不可用，已尝试安全读取；请稍后重试。";
  if (isPermissionFailure(error)) return "没有相册权限，请允许访问照片后重试。";
  if (message && !/^[A-Za-z][\s\S]*$/.test(message) && !/:fail/i.test(message)) return message;
  return fallback;
}

async function mapWithConcurrency(items, limit, mapper) {
  const values = Array.isArray(items) ? items : [];
  const output = new Array(values.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), values.length) }, async () => {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      output[index] = await mapper(values[index], index);
    }
  });
  await Promise.all(workers);
  return output;
}

Page({
  data: {
    session: {}, recordId: "", recordCode: "", submissionClientRequestId: "", submissionRecordType: "", baseType: "RECHARGE", category: "RECHARGE", noun: "充值",
    order: null, facts: [], notes: [], loading: true, isSupplement: false,
    directExperience: false, machineNumber: "", machineLoading: false, machineError: false,
    photos: buildPhotoSlots(), photoCount: 0, visiblePhotoCount: 0, photoLoading: false, photoManifestLoaded: false, photoManifestError: "",
    canEdit: false, isSubmitter: false, editableUntil: "", editableUntilLabel: "—", uploading: false, uploadingSlot: -1,
    exporting: false, exportProgress: "",
    rating: emptyRating(), ratingLoading: false, ratingError: "", ratingRestricted: false,
    message: "", error: false
  },

  onLoad(options) {
    const session = requireSession();
    if (!session) return;
    this._teacherLookup = null;
    if (options.teacherLookup) {
      try { this._teacherLookup = JSON.parse(decodeURIComponent(options.teacherLookup)); }
      catch (_) { this.setData({ loading: false, message: "客户查询参数无效，请重新进入", error: true }); return; }
    }
    const baseType = String(options.type || "recharge").toUpperCase() === "VERIFICATION" ? "VERIFICATION" : "RECHARGE";
    const category = clean(options.category || baseType).toUpperCase();
    const routeKind = exactOrderKind(baseType, category === "EXPERIENCE" || category === "REFUND" ? category : "");
    this.setData({
      session, baseType, category, noun: routeKind.noun,
      recordId: decodeURIComponent(options.recordId || ""), recordCode: decodeURIComponent(options.recordCode || ""),
      submissionClientRequestId: decodeURIComponent(options.submissionClientRequestId || ""),
      submissionRecordType: decodeURIComponent(options.submissionRecordType || "")
    });
    this._photoLoadEpoch = 0;
    this._photoRetrySequence = new Map();
    this._originalPhotoFlights = new Map();
    this._originalPhotoCache = new Map();
    this._originalPhotoGenerations = new Map();
    this._photoManifestIdentities = new Map();
    this._persistentOriginalPhotoIndex = readOriginalPhotoCacheIndex();
    this._ownedPhotoFiles = new Set();
    this._photoPageToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    this._photoFileSequence = 0;
    this._pageAlive = true;
    this._photoQueueUnsubscribe = photoUploadQueue.subscribe((event) => this.onPhotoQueueEvent(event));
    wx.setNavigationBarTitle({ title: "露思卓儿" });
    this.load();
  },

  readPayload(payload) { return this._teacherLookup ? { ...payload, teacherLookup: this._teacherLookup } : payload; },
  onShow() {
    if (this.data.order?.id) this.applyPendingPhotoTasks();
    void photoUploadQueue.resume({ retryFailed: true });
  },

  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },

  onUnload() {
    this._pageAlive = false;
    if (this._photoQueueUnsubscribe) this._photoQueueUnsubscribe();
    this._photoQueueUnsubscribe = null;
    this._photoLoadEpoch = Number(this._photoLoadEpoch || 0) + 1;
    if (this._photoRetrySequence) this._photoRetrySequence.clear();
    if (this._originalPhotoFlights) this._originalPhotoFlights.clear();
    if (this._originalPhotoCache) this._originalPhotoCache.clear();
    if (this._originalPhotoGenerations) this._originalPhotoGenerations.clear();
    if (this._photoManifestIdentities) this._photoManifestIdentities.clear();
    const owned = this._ownedPhotoFiles ? Array.from(this._ownedPhotoFiles) : [];
    if (this._ownedPhotoFiles) this._ownedPhotoFiles.clear();
    owned.forEach((filePath) => unlinkFile(filePath).catch(() => {}));
  },

  async load() {
    if (this.data.loading === "locked") return;
    const request = Object.freeze({
      role: clean(this.data.session.role).toLowerCase(),
      baseType: clean(this.data.baseType).toUpperCase(),
      category: clean(this.data.category).toUpperCase(),
      recordId: clean(this.data.recordId),
      recordCode: clean(this.data.recordCode),
      submissionClientRequestId: clean(this.data.submissionClientRequestId),
      submissionRecordType: clean(this.data.submissionRecordType).toUpperCase()
    });
    const verification = request.baseType === "VERIFICATION";
    this._machineLoadEpoch = Number(this._machineLoadEpoch || 0) + 1;
    this._photoLoadEpoch = Number(this._photoLoadEpoch || 0) + 1;
    this.setData({
      loading: "locked", message: "", error: false,
      directExperience: false, machineNumber: "", machineLoading: false, machineError: false,
      ...(verification ? {
        photos: buildPhotoSlots("loading"), photoCount: 0, visiblePhotoCount: 0, photoManifestLoaded: false, photoManifestError: "",
        canEdit: false, isSubmitter: false, editableUntil: "", editableUntilLabel: "—",
        rating: emptyRating(), ratingLoading: true, ratingError: "", ratingRestricted: false
      } : {})
    });
    // Start the authorized thumbnail manifest while the order-detail function
    // is still reading the same record. The result is not rendered until the
    // exact route identity below has been verified, so this removes a serial
    // network round trip without weakening the order or photo boundary.
    const photoManifestFlight = verification && request.recordId
      ? Promise.resolve().then(() => callPhoto("getVerificationPhotos", this.readPayload({ recordId: request.recordId })))
        .then((result) => ({ ok: true, result }), (error) => ({ ok: false, error }))
      : null;
    try {
      const routeIdentity = routeOrderExpectation(request);
      let order;
      if (request.role === "teacher") {
        // SUPPLEMENT is an exact detail/acknowledgement type, not a workspace tab.
        // Keep that route identity while reading the existing verification family.
        const recordType = routeIdentity.category === "SUPPLEMENT" ? "VERIFICATION" : routeIdentity.category;
        const result = await callFace("getTeacherWorkspace", this.readPayload({ recordType, recordId: request.recordId }));
        order = normalizeTeacherOrder(result.record, request.baseType);
      } else {
        const result = await callStaff("listReviewOrders", {
          recordType: request.baseType, recordId: request.recordId,
          recordCode: request.recordCode, detailRead: true, limit: 1
        });
        order = normalizeStaffOrder((result.orders || [])[0], request.baseType);
      }
      if (!order?.id) throw new Error("数据库中未找到该张工单");
      assertExactRouteOrder(routeIdentity, order);
      const exactKind = exactOrderKind(request.baseType, order.originalType);
      const isSupplement = verification && clean(order.originalType).toUpperCase() === "SUPPLEMENT";
      order.typeLabel = exactKind.typeLabel;
      const projectLines = verification ? [] : query.rechargeLabel(order).split("\n");
      const facts = [
        { label: "门店", value: order.storeName, note: "门店编号 " + (order.storeCode || "—") },
        { label: "客户", value: order.customerName, note: order.customerCode || "—" },
        projectLines.length ? { label: "项目", value: `共 ${projectLines.length} 项` } : { label: "项目", value: order.productName },
        { label: "业务老师", value: order.teacherName || "未指定" }
      ];
      const notes = [
        { label: "提交说明", value: order.message },
        ...((request.baseType === "RECHARGE")
          ? [{ label: "审核说明", value: order.reviewNote }]
          : []),
        ...(!isSupplement ? [{ label: "补录说明", value: order.supplementNote }] : []), { label: "作废说明", value: order.voidNote },
        { label: "作废审核说明", value: order.voidReviewNote }
      ].filter((item) => item.value);
      this.setData({ order, facts, projectLines, notes, category: routeIdentity.category, noun: exactKind.noun, isSupplement, loading: false });
      if (verification && !isSupplement) void this.loadMachineInfo();
      wx.setNavigationBarTitle({ title: "露思卓儿" });
      if (request.submissionClientRequestId) {
        try {
          const acknowledgementType = request.submissionRecordType || request.baseType;
          const acknowledged = submission.acknowledge(acknowledgementType, request.recordId, request.submissionClientRequestId);
          if (!acknowledged) this.setData({ message: "工单详情已读取，但原提交确认信息不一致；防重复提交锁仍保留。", error: true });
        } catch (error) {
          this.setData({ message: error.message || "工单详情已读取，但防重复提交锁尚未清除。", error: true });
        }
      }
      if (verification) {
        if (isSupplement) await this.loadPhotos(photoManifestFlight);
        else await Promise.all([this.loadPhotos(photoManifestFlight), this.loadRating()]);
      }
    } catch (error) {
      this.setData({ order: null, loading: false, message: error.message || "工单详情读取失败", error: true });
    }
  },

  async loadMachineInfo() {
    const order = this.data.order;
    if (this.data.baseType !== "VERIFICATION" || this.data.isSupplement || !order?.id || this.data.machineLoading) return;
    const epoch = this._machineLoadEpoch = Number(this._machineLoadEpoch || 0) + 1;
    const current = () => this._pageAlive !== false && this._machineLoadEpoch === epoch
      && this.data.order?.id === order.id && this.data.order?.recordCode === order.recordCode;
    this.setData({ directExperience: false, machineNumber: "", machineLoading: true, machineError: false });
    try {
      const result = await callFace("getVerificationMachineInfo", this.readPayload({ recordId: order.id, recordCode: order.recordCode }));
      if (!current()) return;
      if (String(result?.recordId || "") !== String(order.id) || result?.recordCode !== order.recordCode) throw new Error("工单查询结果不一致");
      this.setData({ directExperience: result.experienceMode === "DIRECT", machineNumber: clean(result.machineNumber), machineLoading: false, machineError: false });
    } catch (_) {
      if (current()) this.setData({ directExperience: false, machineNumber: "", machineLoading: false, machineError: true });
    }
  },

  retryMachineInfo() { if (this.data.machineError) void this.loadMachineInfo(); },

  applyPhotoManifest(result) {
    const normalized = normalizePhotoManifest(result, labelsForManifest(result, this.data.noun));
    this.ensureOriginalPhotoState();
    const recordId = clean(this.data.order?.id);
    if (recordId) normalized.slots.forEach((photo) => {
      const key = originalPhotoCacheKey(recordId, photo.slot);
      const identity = photoManifestIdentity(photo);
      const previous = this._photoManifestIdentities.get(key);
      if (previous !== undefined && previous !== identity) void this.clearOriginalPhotoCache(photo.slot, recordId);
      this._photoManifestIdentities.set(key, identity);
    });
    this.setData({
      photos: normalized.slots,
      photoCount: normalized.count,
      visiblePhotoCount: normalized.slots.filter((photo) => photo.visible && photo.declared).length,
      photoManifestLoaded: true,
      photoManifestError: "",
      canEdit: result.canEdit === true, isSubmitter: result.isSubmitter === true,
      editableUntil: result.editableUntil || "", editableUntilLabel: query.displayDateTimeAny(result.editableUntil, result.editable_until)
    });
    this.applyPendingPhotoTasks();
    if (recordId) {
      const epoch = Number(this._photoLoadEpoch || 0);
      void this.hydratePhotoThumbnailsFromPersistentCache(recordId, normalized.slots, epoch);
    }
    return normalized;
  },

  async hydratePhotoThumbnailsFromPersistentCache(recordId, slots, epoch) {
    this.ensureOriginalPhotoState();
    const cached = await Promise.all((Array.isArray(slots) ? slots : []).filter((photo) => photo.declared).map(async (photo) => {
      const identity = photoManifestIdentity(photo);
      const filePath = await this.persistentOriginalPhotoPath(
        photo.slot,
        recordId,
        identity,
        Number(photo.originalBytes || photo.original_bytes || 0)
      ).catch(() => "");
      return filePath ? { slot: Number(photo.slot), identity, filePath } : null;
    }));
    if (epoch !== Number(this._photoLoadEpoch || 0) || clean(this.data.order?.id) !== recordId) return false;
    const localBySlot = new Map(cached.filter(Boolean).map((entry) => [entry.slot, entry]));
    if (!localBySlot.size) return false;
    localBySlot.forEach((entry, slot) => {
      const key = originalPhotoCacheKey(recordId, slot);
      const generation = Number(this._originalPhotoGenerations.get(key) || 0);
      this._originalPhotoCache.set(key, {
        generation,
        filePath: entry.filePath,
        persistent: true,
        identity: entry.identity
      });
    });
    this.setData({
      photos: this.data.photos.map((photo) => {
        const local = localBySlot.get(Number(photo.slot));
        if (!local || photoManifestIdentity(photo) !== local.identity) return photo;
        return { ...photo, thumbnailUrl: local.filePath, thumbnailState: "ready" };
      })
    });
    return true;
  },

  async loadPhotos(prefetchedManifest = null) {
    if (this.data.photoLoading || !this.data.order?.id) return false;
    const hadManifest = this.data.photoManifestLoaded;
    this.setData({
      photoLoading: true, photoManifestError: "",
      ...(!hadManifest ? { photos: buildPhotoSlots("loading", labelsForManifest({}, this.data.noun)), photoCount: 0, visiblePhotoCount: 0 } : {})
    });
    try {
      const outcome = prefetchedManifest
        ? await prefetchedManifest
        : { ok: true, result: await callPhoto("getVerificationPhotos", this.readPayload({ recordId: this.data.order.id })) };
      if (!outcome.ok) throw outcome.error;
      const result = outcome.result;
      this.applyPhotoManifest(result);
      return true;
    } catch (error) {
      const message = error.message || "核销照片清单读取失败";
      this.setData({
        photoManifestError: message,
        ...(!hadManifest ? {
          photos: buildPhotoSlots("list-error", labelsForManifest({}, this.data.noun)), photoCount: 0, visiblePhotoCount: 0,
          photoManifestLoaded: false, canEdit: false, isSubmitter: false, editableUntil: "", editableUntilLabel: "—"
        } : {}),
        message, error: true
      });
      return false;
    } finally { this.setData({ photoLoading: false }); }
  },

  retryPhotoList() {
    if (this.data.uploading || this.data.exporting || this.data.photos.some((photo) => photo.retrying)) return false;
    return this.loadPhotos();
  },

  async loadRating() {
    if (this.data.baseType !== "VERIFICATION" || !this.data.order?.id || this.data.ratingLoading === "locked") return false;
    const recordId = clean(this.data.order.id);
    this.setData({ ratingLoading: "locked", ratingError: "", ratingRestricted: false });
    if (!["NORMAL", "EXPERIENCE"].includes(clean(this.data.order.originalType).toUpperCase())) {
      this.setData({ rating: emptyRating(), ratingLoading: false, ratingError: "", ratingRestricted: false });
      return true;
    }
    try {
      const result = await callRating("getForStaff", this.readPayload({ verificationId: recordId }));
      if (clean(this.data.order?.id) !== recordId) return false;
      this.setData({ rating: normalizeCustomerRating(result), ratingLoading: false, ratingError: "", ratingRestricted: false });
      return true;
    } catch (error) {
      if (clean(this.data.order?.id) !== recordId) return false;
      this.setData({
        rating: emptyRating(), ratingLoading: false, ratingRestricted: error.code === "FORBIDDEN",
        ratingError: error.code === "FORBIDDEN" ? "" : (error.message || "客户评价读取失败")
      });
      return false;
    }
  },

  retryRating() {
    if (this.data.ratingLoading || this.data.ratingRestricted || !this.data.order?.id) return false;
    return this.loadRating();
  },

  updatePhotoSlot(slot, changes) {
    const photos = this.data.photos.map((photo) => Number(photo.slot) === Number(slot) ? { ...photo, ...changes } : photo);
    this.setData({
      photos,
      photoCount: photos.filter((item) => item.declared).length,
      visiblePhotoCount: photos.filter((item) => item.visible && item.declared).length
    });
  },

  applyPendingPhotoTasks() {
    const recordId = clean(this.data.order?.id || this.data.recordId);
    if (!recordId || !Array.isArray(this.data.photos)) return false;
    const pendingBySlot = new Map(photoUploadQueue.tasksForRecord(recordId).map((task) => [Number(task.slot), task]));
    if (!pendingBySlot.size) return false;
    const photos = this.data.photos.map((photo) => {
      const task = pendingBySlot.get(Number(photo.slot));
      if (!task) return photo;
      return {
        ...photo,
        state: "pending",
        declared: true,
        thumbnailUrl: task.filePath,
        thumbnailState: "ready",
        retrying: false,
        retryError: "",
        uploadState: task.state,
        uploadError: task.error || "",
        pendingTaskId: task.id
      };
    });
    this.setData({
      photos,
      photoCount: photos.filter((item) => item.declared).length,
      visiblePhotoCount: photos.filter((item) => item.visible && item.declared).length
    });
    return true;
  },

  async onPhotoQueueEvent(event = {}) {
    const task = event.task || {};
    if (!this._pageAlive || clean(task.recordId) !== clean(this.data.order?.id || this.data.recordId)) return;
    if (event.type !== "committed") {
      this.applyPendingPhotoTasks();
      if (event.type === "failed") {
        this.setData({ message: `${PHOTO_LABELS[task.slot] || "照片"}后台上传暂未完成，可点照片下方按钮立即重试。`, error: true });
      }
      return;
    }
    try {
      if (event.committed?.photo) {
        const read = await readFile(task.filePath);
        await this.applyCommittedExtraPhoto(task.slot, event.committed, {
          buffer: read.data,
          bytes: task.bytes,
          previewPath: task.filePath,
          width: task.width,
          height: task.height
        });
      } else {
        await this.loadPhotos();
      }
      if (this._pageAlive) this.setData({ message: `${PHOTO_LABELS[task.slot] || "照片"}已在后台完整上传。`, error: false });
    } catch (_) {
      if (this._pageAlive) await this.loadPhotos();
    }
  },

  retryPendingPhotoUpload(event) {
    const taskId = clean(event.currentTarget.dataset.taskId);
    if (!taskId) return;
    if (photoUploadQueue.retry(taskId)) {
      this.applyPendingPhotoTasks();
      this.setData({ message: "已重新开始后台上传；可以离开当前页面。", error: false });
    }
  },

  photoThumbnailError(event) {
    const slot = Number(event.currentTarget.dataset.slot);
    const photo = this.data.photos.find((item) => item.slot === slot);
    if (photo?.declared) this.updatePhotoSlot(slot, {
      thumbnailState: "error", thumbnailUrl: "", retrying: false,
      retryError: "图片地址已失效，点击此照片重新加载"
    });
  },

  async retryThumbnail(event) {
    const slot = Number(event.currentTarget.dataset.slot);
    const photo = this.data.photos.find((item) => item.slot === slot);
    const orderId = clean(this.data.order?.id);
    if (!photo?.declared || photo.retrying || !orderId) return;
    const epoch = Number(this._photoLoadEpoch || 0);
    const sequence = Number(this._photoRetrySequence?.get(slot) || 0) + 1;
    this._photoRetrySequence.set(slot, sequence);
    this.updatePhotoSlot(slot, { retrying: true, retryError: "" });
    try {
      const result = await callPhoto("getVerificationPhotoThumbnailData", this.readPayload({ recordId: orderId, slot }));
      if (Number(result.slot) !== slot) throw new Error("缩略图位置与请求不一致");
      const image = jpegDataUrl(result.imageBase64, result.bytes);
      this.ensureOriginalPhotoState();
      const localPath = photoPreviewPath(orderId, slot, this._photoPageToken);
      await writeFile(localPath, image.buffer);
      this._ownedPhotoFiles.add(localPath);
      if (epoch !== Number(this._photoLoadEpoch || 0)
        || sequence !== Number(this._photoRetrySequence?.get(slot) || 0)
        || clean(this.data.order?.id) !== orderId) return;
      this.updatePhotoSlot(slot, {
        thumbnailUrl: localPath,
        thumbnailState: "ready",
        retrying: false,
        retryError: ""
      });
    } catch (error) {
      if (epoch !== Number(this._photoLoadEpoch || 0)
        || sequence !== Number(this._photoRetrySequence?.get(slot) || 0)
        || clean(this.data.order?.id) !== orderId) return;
      this.updatePhotoSlot(slot, {
        thumbnailUrl: "",
        thumbnailState: "error",
        retrying: false,
        retryError: error.message || "该照片暂时无法读取，请点击重试"
      });
    }
  },

  ensureOriginalPhotoState() {
    if (!this._originalPhotoFlights) this._originalPhotoFlights = new Map();
    if (!this._originalPhotoCache) this._originalPhotoCache = new Map();
    if (!this._originalPhotoGenerations) this._originalPhotoGenerations = new Map();
    if (!this._photoManifestIdentities) this._photoManifestIdentities = new Map();
    if (!this._persistentOriginalPhotoIndex || typeof this._persistentOriginalPhotoIndex !== "object") {
      this._persistentOriginalPhotoIndex = readOriginalPhotoCacheIndex();
    }
    if (!this._ownedPhotoFiles) this._ownedPhotoFiles = new Set();
    if (!this._photoPageToken) this._photoPageToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    if (!Number.isFinite(this._photoFileSequence)) this._photoFileSequence = 0;
  },

  async clearOriginalPhotoCache(slot, recordId = clean(this.data.order?.id)) {
    this.ensureOriginalPhotoState();
    const key = originalPhotoCacheKey(recordId, slot);
    const generation = Number(this._originalPhotoGenerations.get(key) || 0) + 1;
    this._originalPhotoGenerations.set(key, generation);
    const cached = this._originalPhotoCache.get(key);
    this._originalPhotoCache.delete(key);
    const flight = this._originalPhotoFlights.get(key);
    if (flight && Number(flight.generation) !== generation) this._originalPhotoFlights.delete(key);
    const filePath = typeof cached === "string" ? cached : clean(cached?.filePath);
    if (filePath && this._ownedPhotoFiles.has(filePath)) {
      this._ownedPhotoFiles.delete(filePath);
      await unlinkFile(filePath).catch(() => {});
    }
    const persistent = this._persistentOriginalPhotoIndex[key];
    if (persistent) {
      delete this._persistentOriginalPhotoIndex[key];
      writeOriginalPhotoCacheIndex(this._persistentOriginalPhotoIndex);
      const persistentPath = clean(persistent.filePath);
      if (persistentPath && persistentPath !== filePath) await unlinkFile(persistentPath).catch(() => {});
    }
  },

  async originalPhotoSource(slot, recordId) {
    const photo = this.data.photos.find((item) => Number(item.slot) === Number(slot));
    if (!photo?.declared) throw new Error("该照片位置尚未上传");
    const result = await callPhoto("getVerificationPhotoOriginalUrl", this.readPayload({ recordId, slot }));
    if (result.slot !== undefined && Number(result.slot) !== Number(slot)) throw new Error("原图位置与请求不一致");
    const source = clean(result.photoUrl);
    const expectedBytes = Number(result.originalBytes || photo.originalBytes || 0);
    if (/^https:\/\//i.test(source)) return { source, buffer: null, expectedBytes };
    const image = jpegDataUrl(source, expectedBytes);
    return { source: "", buffer: image.buffer, expectedBytes: image.bytes };
  },

  async originalPhotoInlineSource(slot, recordId) {
    const result = await callPhoto("getVerificationPhotoExportData", this.readPayload({
      recordId,
      slot,
      requestId: requestId(slot)
    }));
    if (result.slot !== undefined && Number(result.slot) !== Number(slot)) throw new Error("原图位置与请求不一致");
    const image = jpegDataUrl(result.imageBase64, result.bytes);
    return { source: "", buffer: image.buffer, expectedBytes: image.bytes };
  },

  async persistentOriginalPhotoPath(slot, recordId, identity, expectedBytes = 0) {
    this.ensureOriginalPhotoState();
    const key = originalPhotoCacheKey(recordId, slot);
    const entry = this._persistentOriginalPhotoIndex[key];
    if (!entry) return "";
    const filePath = clean(entry.filePath);
    const validMetadata = clean(entry.identity) === clean(identity)
      && Number(entry.expiresAt || 0) > Date.now()
      && filePath;
    if (validMetadata) {
      try {
        const info = await fileInfo(filePath);
        const recordedBytes = Number(expectedBytes || entry.bytes || 0);
        if (recordedBytes > 0 && Number(info.size || 0) !== recordedBytes) throw new Error("缓存文件大小不一致");
        return filePath;
      } catch (_) {}
    }
    delete this._persistentOriginalPhotoIndex[key];
    writeOriginalPhotoCacheIndex(this._persistentOriginalPhotoIndex);
    if (filePath) await unlinkFile(filePath).catch(() => {});
    return "";
  },

  async localOriginalPath(slot, recordId, identity, resolved) {
    this.ensureOriginalPhotoState();
    const key = originalPhotoCacheKey(recordId, slot);
    const filePath = persistentOriginalPhotoFilePath(recordId, slot, identity);
    await unlinkFile(filePath).catch(() => {});
    if (clean(resolved.sourcePath)) {
      await copyFile(clean(resolved.sourcePath), filePath);
    } else if (resolved.buffer) {
      await writeFile(filePath, resolved.buffer);
    } else {
      try {
        const downloaded = await wxCall((resolve, reject) => wx.downloadFile({ url: resolved.source, success: resolve, fail: reject }));
        if (Number(downloaded.statusCode) !== 200 || !clean(downloaded.tempFilePath)) throw new Error("原图下载失败");
        await copyFile(clean(downloaded.tempFilePath), filePath);
      } catch (error) {
        if (!originalDownloadDomainFailure(error)) throw error;
        const inline = await this.originalPhotoInlineSource(slot, recordId);
        resolved = inline;
        await writeFile(filePath, inline.buffer);
      }
    }
    try {
      const info = await fileInfo(filePath);
      const actualBytes = Number(info.size || 0);
      if (Number(resolved.expectedBytes || 0) > 0 && actualBytes !== Number(resolved.expectedBytes)) {
        throw new Error("原图与数据库记录大小不一致");
      }
    } catch (error) {
      await unlinkFile(filePath).catch(() => {});
      throw error;
    }
    const cachedAt = Date.now();
    this._persistentOriginalPhotoIndex[key] = {
      filePath,
      identity,
      bytes: Number(resolved.expectedBytes || 0),
      cachedAt,
      expiresAt: cachedAt + ORIGINAL_PHOTO_CACHE_TTL_MS
    };
    writeOriginalPhotoCacheIndex(this._persistentOriginalPhotoIndex);
    return filePath;
  },

  async originalPhotoLocalPath(slot, { refresh = false } = {}) {
    this.ensureOriginalPhotoState();
    const recordId = clean(this.data.order?.id);
    if (!recordId || !Number.isInteger(Number(slot))) throw new Error("工单照片参数无效");
    const photo = this.data.photos.find((item) => Number(item.slot) === Number(slot));
    if (!photo?.declared) throw new Error("该照片位置尚未上传");
    if (photo.pendingTaskId && clean(photo.thumbnailUrl)) {
      await fileInfo(clean(photo.thumbnailUrl));
      return clean(photo.thumbnailUrl);
    }
    const identity = photoManifestIdentity(photo);
    const expectedBytes = Number(photo.originalBytes || photo.original_bytes || 0);
    const key = originalPhotoCacheKey(recordId, slot);
    if (refresh) await this.clearOriginalPhotoCache(slot, recordId);
    let generation = Number(this._originalPhotoGenerations.get(key) || 0);
    const cached = this._originalPhotoCache.get(key);
    if (cached) {
      const cachedPath = typeof cached === "string" ? cached : clean(cached.filePath);
      const cachedGeneration = typeof cached === "string" ? generation : Number(cached.generation);
      if (cachedPath && cachedGeneration === generation) {
        try {
          await fileInfo(cachedPath);
          if (Number(this._originalPhotoGenerations.get(key) || 0) === generation
            && this._originalPhotoCache.get(key) === cached) return cachedPath;
        } catch (_) {
          if (Number(this._originalPhotoGenerations.get(key) || 0) === generation
            && this._originalPhotoCache.get(key) === cached) await this.clearOriginalPhotoCache(slot, recordId);
        }
      }
      if (this._originalPhotoCache.get(key) === cached) this._originalPhotoCache.delete(key);
      if (cachedPath && this._ownedPhotoFiles.has(cachedPath)) {
        this._ownedPhotoFiles.delete(cachedPath);
        await unlinkFile(cachedPath).catch(() => {});
      }
      generation = Number(this._originalPhotoGenerations.get(key) || 0);
    }
    const persistentPath = await this.persistentOriginalPhotoPath(slot, recordId, identity, expectedBytes);
    if (persistentPath) {
      this._originalPhotoCache.set(key, { generation, filePath: persistentPath, persistent: true, identity });
      return persistentPath;
    }
    const existing = this._originalPhotoFlights.get(key);
    if (existing && Number(existing.generation) === generation) return existing.promise;
    const epoch = Number(this._photoLoadEpoch || 0);
    const promise = (async () => {
      const resolved = await this.originalPhotoSource(Number(slot), recordId);
      const filePath = await this.localOriginalPath(Number(slot), recordId, identity, resolved);
      const generationChanged = Number(this._originalPhotoGenerations.get(key) || 0) !== generation;
      if (epoch !== Number(this._photoLoadEpoch || 0) || clean(this.data.order?.id) !== recordId || generationChanged) {
        delete this._persistentOriginalPhotoIndex[key];
        writeOriginalPhotoCacheIndex(this._persistentOriginalPhotoIndex);
        await unlinkFile(filePath).catch(() => {});
        const error = new Error(generationChanged ? "照片已更新，旧原图读取结果已丢弃" : "工单已切换，旧照片读取结果已丢弃");
        error.code = generationChanged ? "STALE_PHOTO_GENERATION" : "STALE_PHOTO_PAGE";
        throw error;
      }
      this._originalPhotoCache.set(key, { generation, filePath, persistent: true, identity });
      return filePath;
    })();
    const flight = { generation, promise };
    this._originalPhotoFlights.set(key, flight);
    try { return await promise; }
    finally {
      if (this._originalPhotoFlights.get(key) === flight) this._originalPhotoFlights.delete(key);
    }
  },

  async runOriginalPhotoAction(slot, action) {
    const filePath = await this.originalPhotoLocalPath(slot);
    await action(filePath);
    return filePath;
  },

  setOriginalPhotoBusy(slot, busy, action = "") {
    this.updatePhotoSlot(slot, { originalBusy: busy, originalAction: busy ? action : "" });
  },

  async previewPhoto(event) {
    const slot = Number(event.currentTarget.dataset.slot);
    const photo = this.data.photos.find((item) => Number(item.slot) === slot);
    if (!Number.isInteger(slot) || !photo?.declared || photo.originalBusy) return;
    this.setOriginalPhotoBusy(slot, true, "preview");
    this.setData({ message: "", error: false });
    try {
      const filePath = await this.originalPhotoLocalPath(slot);
      await wxCall((resolve, reject) => wx.previewImage({
        current: filePath,
        urls: [filePath],
        showmenu: true,
        success: resolve,
        fail: reject
      }));
    } catch (error) {
      const message = originalPhotoErrorMessage(error);
      if (message) this.setData({ message, error: true });
    } finally { this.setOriginalPhotoBusy(slot, false); }
  },

  async savePhoto(event) {
    const slot = Number(event.currentTarget.dataset.slot);
    const photo = this.data.photos.find((item) => Number(item.slot) === slot);
    if (!Number.isInteger(slot) || !photo?.declared || photo.originalBusy) return;
    this.setOriginalPhotoBusy(slot, true, "save");
    this.setData({ message: "", error: false });
    try {
      await this.runOriginalPhotoAction(slot, (filePath) => saveImageToAlbum(filePath));
      this.setData({ message: "原图已保存到系统相册。", error: false });
    } catch (error) {
      const message = originalPhotoErrorMessage(error, "原图保存失败，请检查相册权限后重试");
      if (message) this.setData({ message, error: true });
    } finally { this.setOriginalPhotoBusy(slot, false); }
  },

  async shareImageFile(filePath) {
    if (typeof wx.showShareImageMenu !== "function") throw new Error("当前微信版本暂不支持转发图片，请升级微信后重试");
    return wxCall((resolve, reject) => wx.showShareImageMenu({ path: filePath, success: resolve, fail: reject }));
  },

  async sharePhoto(event) {
    const slot = Number(event.currentTarget.dataset.slot);
    const photo = this.data.photos.find((item) => Number(item.slot) === slot);
    if (!Number.isInteger(slot) || !photo?.declared || photo.originalBusy) return;
    this.setOriginalPhotoBusy(slot, true, "share");
    this.setData({ message: "", error: false });
    try { await this.runOriginalPhotoAction(slot, (filePath) => this.shareImageFile(filePath)); }
    catch (error) {
      const message = originalPhotoErrorMessage(error, "照片转发失败，请稍后重试");
      if (message) this.setData({ message, error: true });
    } finally { this.setOriginalPhotoBusy(slot, false); }
  },

  photoNormalizeCanvasNode() {
    return new Promise((resolve, reject) => this.createSelectorQuery().select("#photoNormalizeCanvas").fields({ node: true, size: true }).exec((items) => {
      if (!items || !items[0] || !items[0].node) reject(new Error("照片处理画布尚未准备完成，请稍后重试"));
      else resolve(items[0].node);
    }));
  },

  canvasPhotoJpeg(canvas, width, height, quality) {
    return wxCall((resolve, reject) => wx.canvasToTempFilePath({
      canvas, x: 0, y: 0, width, height, destWidth: width, destHeight: height,
      fileType: "jpg", quality, success: resolve, fail: reject
    }, this));
  },

  async chooseExtraPhoto() {
    const selection = await wxCall((resolve, reject) => wx.showActionSheet({
      itemList: ["从相册选择", "拍照上传"],
      success: resolve,
      fail: reject
    }));
    const source = Number(selection.tapIndex) === 1 ? "camera" : "album";
    if (source === "album") {
      const chosen = await wxCall((resolve, reject) => wx.chooseImage({
        count: 1,
        sizeType: ["original"],
        sourceType: ["album"],
        success: resolve,
        fail: reject
      }));
      const selected = chosen?.tempFiles?.[0] || {};
      const filePath = clean(chosen?.tempFilePaths?.[0] || selected.path || selected.tempFilePath);
      return filePath ? { source: "album", tempFiles: [{ ...selected, tempFilePath: filePath }] } : { source: "album", tempFiles: [] };
    }
    const captured = await wxCall((resolve, reject) => wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["camera"],
      // Album selection uses the older, focused chooseImage API above because
      // it has the most stable original-file behavior across iPhone and iPad.
      // Camera captures keep WeChat's compressed path for the fastest common case.
      sizeType: ["compressed"],
      success: resolve,
      fail: reject
    }));
    return { ...captured, source: "camera" };
  },

  nativeAlbumPhotoJpeg(filePath, dimensions, attempt) {
    if (typeof wx.compressImage !== "function") {
      return Promise.reject(new Error("当前微信版本不支持完整相册压缩"));
    }
    const target = proportionalPhotoSize(dimensions.width, dimensions.height, attempt.maxEdge);
    const request = {
      src: filePath,
      quality: Math.max(0, Math.min(100, Math.round(Number(attempt.quality) * 100)))
    };
    // 微信官方压缩接口只指定长边，另一边由微信按原图比例自动计算。
    // 不同时指定宽高，也不经过 CanvasImage，避开部分 iPhone 相册图的
    // EXIF／解码尺寸差异导致只绘出局部画面的情况。
    if (Number(dimensions.width) >= Number(dimensions.height)) request.compressedWidth = target.width;
    else request.compressedHeight = target.height;
    return wxCall((resolve, reject) => wx.compressImage({ ...request, success: resolve, fail: reject }));
  },

  async normalizeAlbumJpegNative(filePath, dimensions) {
    let lastError = null;
    for (const attempt of EXTRA_ALBUM_JPEG_NORMALIZE_ATTEMPTS) {
      try {
        const output = await this.nativeAlbumPhotoJpeg(filePath, dimensions, attempt);
        const outputPath = clean(output?.tempFilePath);
        if (!outputPath) throw new Error("微信没有返回压缩后的完整照片");
        const [read, outputInfo] = await Promise.all([readFile(outputPath), imageInfo(outputPath)]);
        const bytes = new Uint8Array(read.data);
        if (imageFormat(bytes) !== "jpeg") throw new Error("微信压缩结果不是 JPEG 照片");
        assertPhotoAspect(dimensions.width, dimensions.height, outputInfo?.width, outputInfo?.height);
        if (bytes.byteLength <= MAX_EXTRA_ALBUM_UPLOAD_PHOTO_BYTES) {
          return {
            buffer: read.data,
            bytes: bytes.byteLength,
            converted: true,
            previewPath: outputPath,
            width: Number(outputInfo.width),
            height: Number(outputInfo.height)
          };
        }
        lastError = new Error("微信压缩结果仍然过大");
      } catch (error) { lastError = error; }
    }
    throw lastError || new Error("微信未能完成完整相册压缩");
  },

  async normalizeExtraPhoto(filePath, sourceBuffer, dimensions, sourceByteLength = 0, sourceType = "") {
    const sourceBytes = new Uint8Array(sourceBuffer);
    const originalBytes = Number(sourceByteLength || sourceBytes.byteLength);
    if (!Number.isInteger(originalBytes) || originalBytes < 12 || sourceBytes.byteLength < 12) {
      throw new Error("补充照片文件无效，请重新选择");
    }
    const format = imageFormat(sourceBytes);
    if (!format) throw new Error("补充照片支持 JPG、JPEG、PNG 或 WebP");
    const sourceWidth = Number(dimensions?.width || 0);
    const sourceHeight = Number(dimensions?.height || 0);
    if (!Number.isInteger(sourceWidth) || !Number.isInteger(sourceHeight)
        || sourceWidth < 1 || sourceHeight < 1 || sourceWidth > 30000 || sourceHeight > 30000) {
      throw new Error("补充照片尺寸无效，请重新选择");
    }
    // Every supplemental JPEG within the server boundary keeps its exact
    // full-frame bytes. This covers both album originals and WeChat camera
    // captures, and avoids a second quality-reducing encode.
    if (format === "jpeg" && originalBytes <= MAX_EXTRA_SERVER_PHOTO_BYTES
        && sourceBytes.byteLength === originalBytes) {
      return {
        buffer: sourceBuffer,
        bytes: originalBytes,
        converted: false,
        previewPath: filePath,
        width: sourceWidth,
        height: sourceHeight
      };
    }

    if (format === "jpeg" && originalBytes <= MAX_EXTRA_SERVER_PHOTO_BYTES) {
      // Large but accepted JPEGs were initially header-read to keep selection
      // responsive. Read their full bytes once now and preserve them exactly.
      const originalRead = sourceBytes.byteLength === originalBytes ? { data: sourceBuffer } : await readFile(filePath);
      const original = new Uint8Array(originalRead.data);
      if (original.byteLength !== originalBytes || imageFormat(original) !== "jpeg") {
        throw new Error("相册原图读取不完整，请重新选择");
      }
      return {
        buffer: originalRead.data,
        bytes: original.byteLength,
        converted: false,
        previewPath: filePath,
        width: sourceWidth,
        height: sourceHeight
      };
    }

    if (format === "jpeg") {
      try {
        return await this.normalizeAlbumJpegNative(filePath, { width: sourceWidth, height: sourceHeight });
      } catch (nativeError) {
        throw nativeError;
      }
    }

    const canvas = await this.photoNormalizeCanvasNode();
    const image = await loadCanvasImage(canvas, filePath);
    // The decoded canvas image is authoritative on iOS/Android because it has
    // already applied EXIF orientation. Using the pre-decode dimensions here
    // can swap portrait width/height on some phones and clip an edge.
    const decodedWidth = Number(image.width || image.naturalWidth || sourceWidth);
    const decodedHeight = Number(image.height || image.naturalHeight || sourceHeight);
    if (!Number.isFinite(decodedWidth) || !Number.isFinite(decodedHeight)
        || decodedWidth < 1 || decodedHeight < 1) {
      throw new Error("照片解码尺寸无效，请重新选择");
    }
    let renderedSize = "";
    for (const attempt of EXTRA_PHOTO_NORMALIZE_ATTEMPTS) {
      const target = proportionalPhotoSize(decodedWidth, decodedHeight, attempt.maxEdge);
      const width = target.width;
      const height = target.height;
      const sizeKey = `${width}x${height}`;
      if (renderedSize !== sizeKey) {
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
        // Draw the complete source frame into the proportional destination.
        // No source rectangle is supplied, so this path never crops any edge.
        context.drawImage(image, 0, 0, width, height);
        renderedSize = sizeKey;
      }
      const output = await this.canvasPhotoJpeg(canvas, width, height, Number(attempt.quality));
      const read = await readFile(output.tempFilePath);
      const bytes = new Uint8Array(read.data);
      if (imageFormat(bytes) === "jpeg" && bytes.byteLength <= MAX_EXTRA_UPLOAD_PHOTO_BYTES) {
        return {
          buffer: read.data,
          bytes: bytes.byteLength,
          converted: true,
          previewPath: output.tempFilePath,
          width,
          height
        };
      }
    }
    throw new Error("当前微信未能完成照片压缩，请重试或重新打开小程序后再上传");
  },

  async persistCommittedExtraPhotoCache(slot, recordId, identity, normalized, generation, epoch) {
    try {
      const localPath = await this.localOriginalPath(slot, recordId, identity, {
        sourcePath: normalized.previewPath,
        buffer: normalized.buffer,
        expectedBytes: normalized.bytes
      });
      const key = originalPhotoCacheKey(recordId, slot);
      const stale = epoch !== Number(this._photoLoadEpoch || 0)
        || clean(this.data.order?.id) !== recordId
        || generation !== Number(this._originalPhotoGenerations.get(key) || 0)
        || clean(this._photoManifestIdentities.get(key)) !== identity;
      if (stale) {
        const indexed = this._persistentOriginalPhotoIndex[key];
        if (clean(indexed?.identity) === identity && clean(indexed?.filePath) === localPath) {
          delete this._persistentOriginalPhotoIndex[key];
          writeOriginalPhotoCacheIndex(this._persistentOriginalPhotoIndex);
        }
        await unlinkFile(localPath).catch(() => {});
        return false;
      }
      this._originalPhotoCache.set(key, { generation, filePath: localPath, persistent: true, identity });
      const current = this.data.photos.find((item) => Number(item.slot) === Number(slot));
      if (photoManifestIdentity(current) === identity) {
        this.updatePhotoSlot(slot, { thumbnailUrl: localPath, thumbnailState: "ready" });
      }
      return true;
    } catch (_) {
      return false;
    }
  },

  async applyCommittedExtraPhoto(slot, committed, normalized) {
    const recordId = clean(this.data.order?.id);
    const photo = committed?.photo;
    if (!recordId || clean(committed?.recordId) !== recordId || Number(photo?.slot) !== Number(slot)) {
      throw new Error("照片服务返回的工单或照片位置不一致");
    }
    const bytes = new Uint8Array(normalized?.buffer || new ArrayBuffer(0));
    const previewPath = clean(normalized?.previewPath);
    if (!bytes.byteLength || Number(normalized?.bytes || 0) !== bytes.byteLength
        || Number(photo.originalBytes || 0) !== bytes.byteLength || !previewPath) {
      throw new Error("照片服务确认的大小与本地照片不一致");
    }
    await this.clearOriginalPhotoCache(slot, recordId);
    this.ensureOriginalPhotoState();
    const committedPhoto = {
      ...photo,
      slot: Number(slot),
      kind: "EXTRA",
      state: "ready",
      declared: true,
      visible: DETAIL_PHOTO_SLOTS.includes(Number(slot)),
      label: PHOTO_LABELS[slot] || `照片 ${Number(slot) + 1}`,
      thumbnailState: "ready",
      retrying: false,
      retryError: "",
      originalBusy: false,
      originalAction: ""
    };
    const identity = photoManifestIdentity(committedPhoto);
    const key = originalPhotoCacheKey(recordId, slot);
    const generation = Number(this._originalPhotoGenerations.get(key) || 0);
    this._photoManifestIdentities.set(key, identity);
    committedPhoto.thumbnailUrl = previewPath;
    const photos = this.data.photos.map((item) => Number(item.slot) === Number(slot) ? committedPhoto : item);
    this.setData({
      photos,
      photoCount: photos.filter((item) => item.declared).length,
      visiblePhotoCount: photos.filter((item) => item.visible && item.declared).length,
      photoManifestLoaded: true,
      photoManifestError: "",
      canEdit: committed.canEdit === true,
      editableUntil: committed.editableUntil || this.data.editableUntil,
      editableUntilLabel: query.displayDateTimeAny(committed.editableUntil || this.data.editableUntil)
    });
    const epoch = Number(this._photoLoadEpoch || 0);
    // The queue deletes its durable pending file only after listeners settle.
    // Finish this native copy first so the newly committed thumbnail/original
    // never points at a file that the queue is about to remove.
    await this.persistCommittedExtraPhotoCache(slot, recordId, identity, normalized, generation, epoch);
  },

  async uploadExtraPhoto(event) {
    const slot = Number(event.currentTarget.dataset.slot);
    const photo = this.data.photos.find((item) => Number(item.slot) === slot);
    if (!this.data.canEdit || this.data.uploading || this.data.photoLoading || photo?.originalBusy || photo?.pendingTaskId
      || !Number.isInteger(slot) || slot < 2 || slot > 4) return;
    let chosen;
    try {
      chosen = await this.chooseExtraPhoto();
    } catch (error) {
      if (!/cancel/i.test(String(error.errMsg || error.message || ""))) this.setData({ message: error.errMsg || "选择照片失败", error: true });
      return;
    }
    const file = chosen.tempFiles && chosen.tempFiles[0];
    const filePath = file && file.tempFilePath;
    if (!filePath) return;
    const uploadRequestId = requestId(slot);
    const previousPhoto = { ...photo };
    // 先把用户刚选中的完整本地文件放到画面上。网络授权、存储上传和
    // 服务端确认全部在后面执行，用户不用盯着空白格等待。
    this.updatePhotoSlot(slot, {
      state: "pending",
      declared: true,
      thumbnailUrl: filePath,
      thumbnailState: "ready",
      uploadState: "PREPARING",
      uploadError: "",
      pendingTaskId: uploadRequestId
    });
    this.setData({
      uploading: true,
      uploadingSlot: slot,
      message: "照片已先完整显示，正在准备后台上传…",
      error: false
    });
    try {
      const selectedWidth = Number(file.width || 0);
      const selectedHeight = Number(file.height || 0);
      const dimensionsFlight = selectedWidth > 0 && selectedHeight > 0
        ? Promise.resolve({ width: selectedWidth, height: selectedHeight })
        : imageInfo(filePath);
      const selectedBytes = Number(file.size || 0);
      const sourceInfo = selectedBytes > 0 ? { size: selectedBytes } : await fileInfo(filePath);
      const sourceBytes = Number(sourceInfo?.size || 0);
      if (!Number.isInteger(sourceBytes) || sourceBytes < 12) throw new Error("补充照片文件无效，请重新选择");
      // Large selected files are never copied wholesale into JavaScript memory
      // before their format is known. Only the magic header is read first;
      // accepted JPEGs are then read exactly once, while oversized JPEGs use
      // native proportional compression and other formats use the full-frame
      // compatibility canvas path.
      const sourceFlight = sourceBytes <= MAX_EXTRA_FAST_PATH_BYTES
        ? readFile(filePath)
        : readFileHead(filePath);
      const [read, dimensions] = await Promise.all([sourceFlight, dimensionsFlight]);
      const normalized = await this.normalizeExtraPhoto(filePath, read.data, dimensions, sourceBytes, chosen.source);
      const buffer = normalized.buffer;
      const bytes = new Uint8Array(buffer);
      const pendingPath = pendingUploadPhotoFilePath(this.data.order.id, slot, uploadRequestId);
      await unlinkFile(pendingPath).catch(() => {});
      await writeFile(pendingPath, buffer);
      const persisted = await fileInfo(pendingPath);
      if (Number(persisted?.size || 0) !== bytes.byteLength) {
        await unlinkFile(pendingPath).catch(() => {});
        throw new Error("照片本地保存不完整，请重新选择");
      }
      const task = photoUploadQueue.enqueue({
        recordId: this.data.order.id,
        slot,
        requestId: uploadRequestId,
        filePath: pendingPath,
        bytes: bytes.byteLength,
        width: normalized.width,
        height: normalized.height
      });
      this.updatePhotoSlot(slot, {
        state: "pending",
        declared: true,
        thumbnailUrl: pendingPath,
        thumbnailState: "ready",
        uploadState: task.state,
        uploadError: "",
        pendingTaskId: task.id
      });
      this.setData({
        message: `${PHOTO_LABELS[slot]}已先完整显示，正在后台上传；离开此页面也会继续。`,
        error: false
      });
    } catch (error) {
      this.updatePhotoSlot(slot, previousPhoto);
      this.setData({ message: error.message || error.errMsg || "补充照片保存失败", error: true });
    } finally { this.setData({ uploading: false, uploadingSlot: -1 }); }
  },

  async getProductLogoData(template, productRef) {
    const expectedReference = clean(template.logo?.reference);
    let response = await callStaff("getProductReceiptLogoData", { productRef, expectedReference });
    let logo = response.logo || {};
    if (logo.chunked && !logo.base64) {
      const bytes = Number(logo.bytes || 0);
      const chunkSize = Number(logo.chunkSize || 0);
      if (!Number.isInteger(bytes) || bytes < 1 || !Number.isInteger(chunkSize) || chunkSize < 1) throw new Error("产品 LOGO 分块信息不完整");
      const chunks = [];
      for (let offset = 0; offset < bytes; offset += chunkSize) {
        const chunkLength = Math.min(chunkSize, bytes - offset);
        response = await callStaff("getProductReceiptLogoData", { productRef, expectedReference, chunkOffset: offset, chunkLength });
        const part = response.logo || {};
        if (Number(part.chunkOffset) !== offset || Number(part.chunkBytes) !== chunkLength || !part.base64) throw new Error("产品 LOGO 分块读取不完整");
        chunks.push(new Uint8Array(wx.base64ToArrayBuffer(part.base64)));
      }
      const merged = concatBytes(chunks);
      if (merged.byteLength !== bytes) throw new Error("产品 LOGO 原图大小不一致");
      logo = { ...logo, base64: wx.arrayBufferToBase64(merged.buffer) };
    }
    const expectedBytes = Number(template.logo?.bytes || 0);
    let logoBytes;
    try { logoBytes = new Uint8Array(wx.base64ToArrayBuffer(logo.base64 || "")); } catch (_) { logoBytes = new Uint8Array(); }
    if (!logo.base64 || !logoBytes.byteLength || (expectedBytes > 0 && logoBytes.byteLength !== expectedBytes)) throw new Error("产品 LOGO 原图读取不完整");
    const mimeType = clean(logo.mimeType || template.logo?.mimeType);
    if (!/^image\/(?:png|jpeg|webp)$/i.test(mimeType)) throw new Error("产品 LOGO 类型无效");
    return `data:${mimeType};base64,${logo.base64}`;
  },

  async loadReceiptTemplate() {
    const productRef = clean(this.data.order.productId || this.data.order.productCode);
    if (!productRef) throw new Error("工单未关联有效项目，请重新进入工单");
    const response = await callStaff("getProductReceiptTemplate", { productRef });
    const template = response.template;
    if (!template || !clean(template.id)) throw new Error("服务器没有返回产品单据模板");
    if (this.data.order.productId && clean(template.id) !== clean(this.data.order.productId)) throw new Error("产品模板与工单项目不一致");
    if (this.data.order.productCode && clean(template.productCode).toUpperCase() !== clean(this.data.order.productCode).toUpperCase()) {
      throw new Error("产品模板与工单项目不一致");
    }
    const logoSource = template.logo ? await this.getProductLogoData(template, productRef) : "";
    return {
      ...template, logoSource,
      verificationInstructions: normalizedInstructions(template.verificationInstructions),
      rechargeInstructions: normalizedInstructions(template.rechargeInstructions)
    };
  },

  canvasNode() {
    return new Promise((resolve, reject) => this.createSelectorQuery().select("#receiptCanvas").fields({ node: true, size: true }).exec((items) => {
      if (!items || !items[0] || !items[0].node) reject(new Error("导出画布尚未准备完成"));
      else resolve(items[0].node);
    }));
  },

  async renderSharedReceipt(template, paginate = false, ratingQrSource = "") {
    const canvas = await this.canvasNode();
    const documentData = receiptDocumentData(this.data.order, this.data.baseType, template, ratingQrSource);
    const receipt = await renderReceiptCanvas({
      canvas,
      documentData,
      photos: [],
      logoSource: template.logoSource || "",
      paginate
    });
    const images = await exportReceiptJpegs(receipt, this);
    return { documentData, images, width: receipt.width, height: receipt.height, pageCount: receipt.pageCount, paginate };
  },

  async readReceiptPdfPages(images) {
    if (!Array.isArray(images) || !images.length) throw new Error("PDF 分页数据无效");
    const pages = [];
    for (const image of images) {
      const source = await readFile(image.path);
      pages.push({ width: image.width, height: image.height, bytes: new Uint8Array(source.data) });
    }
    return pages;
  },

  async exportOrder(format) {
    if (this.data.exporting || !this.data.order) return;
    this.setData({ exporting: true, exportProgress: "正在读取产品单据模板…", message: "", error: false });
    try {
      let ratingQrSource = "";
      const ratingExport = ["store", "hq"].includes(clean(this.data.session?.role).toLowerCase())
        && this.data.baseType === "VERIFICATION"
        && ["NORMAL", "EXPERIENCE"].includes(clean(this.data.order?.originalType).toUpperCase());
      if (ratingExport && !this.data.rating.submitted) {
        this.setData({ exportProgress: "正在生成客户评价二维码…" });
        const issued = await callRating("issueForReceipt", { verificationId: clean(this.data.order.id) });
        if (issued.alreadySubmitted) {
          await this.loadRating();
        } else {
          ratingQrSource = clean(issued.qrDataUrl);
          if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/i.test(ratingQrSource)) {
            throw new Error("评价服务没有返回有效二维码，本次没有生成文件");
          }
        }
      }
      const template = await this.loadReceiptTemplate();
      this.setData({ exportProgress: "正在生成业务凭证…" });
      const receipt = await this.renderSharedReceipt(template, format === "pdf", ratingQrSource);
      const baseName = safeFilename(receipt.documentData.filename);
      if (format === "pdf") {
        this.setData({ exportProgress: `正在写入 ${receipt.pageCount} 页 A4 PDF…` });
        const pages = await this.readReceiptPdfPages(receipt.images);
        const pdf = jpegPdf(pages);
        const filePath = `${wx.env.USER_DATA_PATH}/${baseName}.pdf`;
        await writeFile(filePath, pdf);
        this.setData({ exportProgress: "正在打开 PDF…" });
        await openPdfDocument(filePath);
      } else {
        await saveImageToAlbum(receipt.images[0].path);
      }
      this.setData({
        message: format === "pdf" ? "PDF 凭证已打开，可通过右上角菜单分享或保存。" : "图片凭证已保存到相册。",
        error: false
      });
    } catch (error) {
      if (/cancel/i.test(String(error.errMsg || error.message || ""))) this.setData({ message: "已取消导出。", error: false });
      else this.setData({ message: error.message || error.errMsg || "业务凭证生成失败", error: true });
    } finally { this.setData({ exporting: false, exportProgress: "" }); }
  },

  exportPdf() { return this.exportOrder("pdf"); },
  exportImage() { return this.exportOrder("image"); },

  openCustomer() {
    if (this.data.order?.customerCode) wx.navigateTo({ url: `/pages/customer-detail/index?customerCode=${encodeURIComponent(this.data.order.customerCode)}${this._teacherLookup ? "&teacherLookup=" + encodeURIComponent(JSON.stringify(this._teacherLookup)) : ""}` });
  },
  openFact(event) { if (event.currentTarget.dataset.label === "客户") this.openCustomer(); }
});
