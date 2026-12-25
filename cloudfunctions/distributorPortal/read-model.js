"use strict";
// Isolated distributor read model. Original three-role writers and BLE files are not imported.
// Business read projections originate from the 0.3.88 baseline; scopes below are distributor-only.
function createReadModel({executeSql,sqlText,fail,caller,storeScope}) {
const OPERATIONAL_EXPORT_MAX_ROWS=1000,RATING_ANALYSIS_EXPORT_MAX_ROWS=1000;
const HQ_DASHBOARD_MAX_PAGE_SIZE=500,HQ_DASHBOARD_DEFAULT_PAGE_SIZE=100,HQ_DASHBOARD_MAX_PAGE_NUMBER=10000;
const STORE_ANALYTICS_METRICS=Object.freeze(["recharge","verification","experience","refund"]);
const EFFECTIVE_RATING_SCORE_SQL=`CASE WHEN r.rating_status='SUBMITTED' AND r.submitted_at IS NOT NULL THEN LEAST(r.store_environment_score,r.overall_experience_score,COALESCE(r.teacher_service_score,5)) ELSE 0 END`;
function asDatabaseError(error){throw error;}
function getStoreBindingLayout(){return Promise.resolve('stores');}
function requireRetailProductPurchaseSchema(){return Promise.resolve();}
function hasRechargeProductGiftSchema(){return Promise.resolve(true);}
function requireReviewer(value){if(value?.profile?.role!=='distributor'||String(value.uid)!==caller.uid)fail('仅经销商只读查询','FORBIDDEN');}
async function currentStaff(){return {...caller,role_code:'distributor',distributorStoreScope:storeScope('vr.store_id')};}
function requireRatingAnalysisStaff(staff){if(staff.role_code!=='distributor')fail('无权查询','FORBIDDEN');}
function teamRatingStaff(){fail('经销商没有小组权限','FORBIDDEN');}
async function activeCustomerProfileCaller(){return caller;}
async function activeScopedQueryCaller(event={}){
 const ref=String(event.storeId||'').trim();
 if(!ref||ref==='ALL')return {...caller,scopeMode:'DISTRIBUTOR',storeId:null,storeName:'名下全部门店',storeCode:'',storeStatus:''};
 const id=positiveDatabaseId(ref,'门店');
 const rows=await executeSql(`SELECT id,store_code,store_name,store_status FROM public.stores s WHERE s.id=${id} AND ${storeScope('s.id')}`);
 if(rows.length!==1)fail('所选门店不在当前经销商名下','FORBIDDEN');
 return {...caller,storeId:String(id),storeCode:rows[0].store_code,storeName:rows[0].store_name,storeStatus:rows[0].store_status,scopeMode:'STORE'};
}
function scopedStoreClause(c,column){return `(${storeScope(column)} AND ${c.storeId?`${column}=${positiveDatabaseId(c.storeId,'门店')}`:'TRUE'})`;}
function customerLookupReadScope(c,event,alias='c'){return `AND ${storeScope(alias+'.created_store_id')}`;}
function customerProfileScope(c,alias='c'){return `AND ${storeScope(alias+'.created_store_id')}`;}
async function customerMessageCustomer(c,code){const r=await executeSql(`SELECT id FROM public.customers c WHERE c.customer_code=${sqlText(code)} AND ${storeScope('c.created_store_id')}`);if(r.length!==1)fail('无权查看客户','FORBIDDEN');return r[0];}
async function executeCustomerMessageSql(sql){return executeSql(sql);}

function databaseBoolean(value) {
  return [true, "true", "t", 1, "1"].includes(value);
}

function positiveDatabaseId(value, label) {
  const text = String(value ?? "").trim();
  if (!/^[1-9]\d{0,18}$/.test(text)) fail(`必须选择有效的${label}。`, "BAD_REQUEST");
  return text;
}

function customerStatusSql(status) {
  if (status !== "ACTIVE" && status !== "ARCHIVED") {
    fail("客户状态不受支持。", "INVALID_CUSTOMER_STATUS");
  }
  return sqlText(status);
}

function temporalNumber(value) {
  let current = value;
  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current === "number") return Number.isFinite(current) ? current : NaN;
    if (typeof current === "string") {
      const parsed = Number(current.trim());
      return Number.isFinite(parsed) ? parsed : NaN;
    }
    if (!current || typeof current !== "object") return NaN;
    const key = ["$numberLong", "$numberInt", "$numberDouble", "value"].find((name) => current[name] !== undefined);
    if (!key) return NaN;
    current = current[key];
  }
  return NaN;
}

function sqlTemporalText(value, columnName = "") {
  const column = String(columnName || "").toLowerCase();
  if (!/(?:_at|_time|_date)$/.test(column) || value === null || value === undefined || value === "") return value;
  let current = value;
  for (let depth = 0; depth < 8; depth += 1) {
    if (current instanceof Date) return Number.isNaN(current.getTime()) ? value : current.toISOString();
    if (typeof current === "number") {
      const millis = Math.abs(current) < 100000000000 ? current * 1000 : current;
      const parsed = new Date(millis);
      return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
    }
    if (typeof current === "string") {
      const text = current.trim();
      if (!text) return value;
      if (/^-?\d+(?:\.\d+)?$/.test(text)) { current = Number(text); continue; }
      if (text[0] === "{" || text[0] === "[") {
        try { current = JSON.parse(text); continue; } catch (error) { /* keep database text */ }
      }
      if (/_date$/.test(column) && /^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
      const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)
        ? `${text.replace(" ", "T")}Z`
        : text.replace(/([+-]\d{2})$/, "$1:00");
      const parsed = new Date(normalized);
      return Number.isNaN(parsed.getTime()) ? text : parsed.toISOString();
    }
    if (!current || typeof current !== "object") return value;
    if (typeof current.toDate === "function") {
      try { current = current.toDate(); continue; } catch (error) { /* inspect stored fields */ }
    }
    if (typeof current.toISOString === "function") {
      try {
        const text = current.toISOString();
        if (text) { current = text; continue; }
      } catch (error) { /* inspect stored fields */ }
    }
    const seconds = temporalNumber(current.seconds ?? current._seconds);
    if (Number.isFinite(seconds)) {
      const nanos = temporalNumber(current.nanoseconds ?? current._nanoseconds);
      const parsed = new Date((seconds * 1000) + (Number.isFinite(nanos) ? Math.trunc(nanos / 1000000) : 0));
      return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
    }
    const wrapperKey = ["$date", "$numberLong", "$numberInt", "$numberDouble", "date", "timestamp", "time", "iso", "isoString", "value"].find((name) => current[name] !== undefined);
    if (wrapperKey) { current = current[wrapperKey]; continue; }
    const printable = String(current);
    if (printable && printable !== "[object Object]") { current = printable; continue; }
    return value;
  }
  return value;
}

function parseSqlRows(result) {
  const columns = result?.Columns || [];
  return (result?.Rows || []).map((raw) => {
    const values = Array.isArray(raw) ? raw : JSON.parse(raw);
    return Object.fromEntries(columns.map((column, index) => [column, sqlTemporalText(values[index], column)]));
  });
}

function teacherBusinessAttributionSourceCondition(alias, recordFamily) {
  const storeCategory = recordFamily === "RECHARGE"
    ? `${alias}.recharge_type IN ('NEW', 'REFUND')`
    : `${alias}.verification_type IN ('NORMAL', 'SUPPLEMENT')`;
  const teacherCategory = recordFamily === "RECHARGE"
    ? `${alias}.recharge_type IN ('NEW', 'REFUND')`
    : `${alias}.verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE')`;
  if (!["RECHARGE", "VERIFICATION"].includes(recordFamily)) {
    throw new Error("Business teacher attribution requires a record family.");
  }
  return `EXISTS (
    SELECT 1
      FROM public.staff_accounts attribution_submitter
 LEFT JOIN public.teachers attribution_submitter_teacher
        ON attribution_submitter_teacher.staff_account_id = attribution_submitter.id
     WHERE attribution_submitter.id = ${alias}.submitted_by_account_id
       AND (
         (
           attribution_submitter.role_code = 'store'
           AND ${storeCategory}
         )
         OR (
           attribution_submitter.role_code = 'teacher'
           AND attribution_submitter_teacher.id = ${alias}.teacher_id
           AND ${teacherCategory}
         )
       )
  )`;
}

function trustedBusinessTeacherIdSql(alias, recordFamily) {
  return `CASE
    WHEN ${teacherBusinessAttributionSourceCondition(alias, recordFamily)} THEN ${alias}.teacher_id
    ELSE NULL::bigint
  END`;
}

function scopedQueryCursorTimestamp(value, label) {
  const text = String(value || "").trim();
  if (!text) return "";
  const match = text.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/);
  if (text.length > 100 || !match) fail(`${label}格式无效。`, "BAD_REQUEST");
  optionalBusinessQueryDate(match[1], label);
  if (Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4]) > 59) {
    fail(`${label}格式无效。`, "BAD_REQUEST");
  }
  return text;
}

function businessQueryDatabaseId(value, label) {
  const id = positiveDatabaseId(value, label);
  if (BigInt(id) > 9223372036854775807n) fail(`${label}超出数据库编号范围。`, "BAD_REQUEST");
  return id;
}

function optionalBusinessQueryDate(value, label) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) fail(`${label}格式无效。`, "BAD_REQUEST");
  const parsed = new Date(`${text}T00:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== text) {
    fail(`${label}不是有效日期。`, "BAD_REQUEST");
  }
  return text;
}

function customerStatusCode(event) {
  const customerCodeValue = String(event.customerCode || "").trim();
  if (!customerCodeValue || customerCodeValue.length > 96) fail("必须提供有效客户编号。", "CUSTOMER_REQUIRED");
  return customerCodeValue;
}

function customerHistoryOptions(event = {}) {
  const numberedPage = event.historyPage !== undefined || event.historyPageSize !== undefined;
  const pageNumber = Number(event.historyPage === undefined ? 1 : event.historyPage);
  if (numberedPage && (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 100000)) {
    fail("客户业务记录页码必须是 1 至 100000 的整数。", "BAD_REQUEST");
  }
  if (numberedPage && event.historyPageSize !== undefined && Number(event.historyPageSize) !== 10) {
    fail("客户业务记录每页固定为 10 条。", "BAD_REQUEST");
  }
  const requestedLimit = Number(event.historyLimit);
  const limit = numberedPage ? 10 : Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100)
    : 50;
  const type = String(event.historyType || "").trim().toUpperCase();
  if (type && !["RECHARGE", "REFUND", "VERIFICATION", "EXPERIENCE", "PRODUCT_PURCHASE"].includes(type)) fail("客户历史类型无效。", "BAD_REQUEST");
  const cursorSubmittedAt = scopedQueryCursorTimestamp(event.cursorSubmittedAt, "客户历史游标时间");
  const cursorId = String(event.cursorId || "").trim();
  if ((cursorSubmittedAt || cursorId) && !type) fail("客户历史游标必须指定记录类型。", "BAD_REQUEST");
  if (Boolean(cursorSubmittedAt) !== Boolean(cursorId)) fail("客户历史游标不完整。", "BAD_REQUEST");
  if (numberedPage && cursorSubmittedAt) fail("客户业务记录页码不能同时提交游标。", "BAD_REQUEST");
  return {
    limit,
    numberedPage,
    pageNumber,
    type,
    cursorSubmittedAt,
    cursorId: cursorId ? businessQueryDatabaseId(cursorId, "客户历史游标编号") : ""
  };
}

function customerHistorySql(sql, options, table, customerId, category) {
  if (!options.numberedPage) return sql;
  const select = sql.replace(/\n\s*LIMIT \d+\s*$/, "");
  return `WITH history_count AS (
    SELECT COUNT(*)::bigint AS history_total
      FROM public.${table}
     WHERE customer_id = ${sqlText(customerId)}::bigint AND ${category}
  ), history_meta AS (
    SELECT history_total,
           GREATEST(1, CEIL(history_total::numeric / 10))::integer AS history_total_pages,
           LEAST(${options.pageNumber}, GREATEST(1, CEIL(history_total::numeric / 10)))::integer AS history_page
      FROM history_count
  ), history_rows AS (
    ${select}
    LIMIT 10 OFFSET (SELECT (history_page - 1) * 10 FROM history_meta)
  )
  SELECT history_rows.*, history_meta.*
    FROM history_meta LEFT JOIN history_rows ON TRUE
   ORDER BY history_rows.submitted_at DESC, history_rows.id DESC`;
}

function customerHistoryPage(rows, limit, options = {}) {
  if (options.numberedPage) {
    const meta = rows[0] || {};
    const pageNumber = Number(meta.history_page || 1);
    const totalPages = Number(meta.history_total_pages || 1);
    return {
      rows: rows.filter((row) => row.id !== null && row.id !== undefined),
      page: { pageNumber, pageSize: 10, total: Number(meta.history_total || 0), totalPages,
        hasMore: pageNumber < totalPages, nextCursor: null }
    };
  }
  const hasMore = rows.length > limit;
  const visibleRows = rows.slice(0, limit);
  const last = visibleRows[visibleRows.length - 1];
  return {
    rows: visibleRows,
    page: {
      hasMore,
      nextCursor: hasMore && last
        ? { submittedAt: last.cursor_submitted_at, id: String(last.id) }
        : null
    }
  };
}

function mapCustomerRecharges(rows) {
  return rows.map((row) => ({
    id: String(row.id), rechargeCode: row.recharge_code, rechargeType: row.recharge_type,
    unitCount: Number(row.unit_count || 0), recordStatus: row.record_status,
    ...(row.order_items ? { orderItems: row.order_items } : {}),
    balanceBeforeCount: row.balance_before_count === null || row.balance_before_count === undefined ? null : Number(row.balance_before_count),
    balanceAfterCount: row.balance_after_count === null || row.balance_after_count === undefined ? null : Number(row.balance_after_count),
    voidRequestStatus: row.void_request_status, submittedAt: row.submitted_at, reviewedAt: row.reviewed_at,
    productId: String(row.product_id), productCode: row.product_code, productName: row.product_name,
    teacherId: row.teacher_id ? String(row.teacher_id) : "", teacherCode: row.teacher_code || "", teacherName: row.teacher_name || ""
  }));
}

function mapCustomerVerifications(rows) {
  return rows.map((row) => ({
    id: String(row.id), verificationCode: row.verification_code, verificationType: row.verification_type,
    unitCount: Number(row.unit_count || 1), recordStatus: row.record_status,
    voidRequestStatus: row.void_request_status, submittedAt: row.submitted_at, reviewedAt: row.reviewed_at,
    productId: String(row.product_id), productCode: row.product_code, productName: row.product_name,
    teacherId: row.teacher_id ? String(row.teacher_id) : "", teacherCode: row.teacher_code || "", teacherName: row.teacher_name || ""
  }));
}

function mapCustomerProductPurchases(rows) {
  return rows.map((row) => ({
    id: String(row.id), purchaseCode: row.purchase_code,
    unitCount: Number(row.unit_count || 0), recordStatus: row.record_status,
    submittedAt: row.submitted_at, reviewedAt: row.reviewed_at,
    retailProductId: String(row.retail_product_id), productName: row.product_name_snapshot,
    teacherId: row.teacher_id ? String(row.teacher_id) : "", teacherCode: row.teacher_code || "", teacherName: row.teacher_name || ""
  }));
}

async function queryStoreCustomers(event = {}) {
  const caller = await activeScopedQueryCaller(event);
  const mode = String(event.mode || "browse").trim().toLowerCase();
  if (!["browse", "manual"].includes(mode)) fail("客户查询方式无效。", "BAD_REQUEST");
  const process = String(event.processStatus || "all").trim().toUpperCase();
  const status = String(event.customerStatus || "all").trim().toUpperCase();
  const allowedProcesses = new Set(["ALL", "INFORMATION_ONLY", "RECHARGED_NO_CONSUMPTION", "RECHARGED_WITH_CONSUMPTION"]);
  if (!allowedProcesses.has(process)) fail("业务阶段筛选无效。", "BAD_REQUEST");
  if (!["ALL", "ACTIVE", "ARCHIVED"].includes(status)) fail("客户状态筛选无效。", "BAD_REQUEST");
  const name = String(event.name || "").trim();
  const birthDate = optionalBusinessQueryDate(event.birthDate, "生日");
  const startDate = optionalBusinessQueryDate(event.startDate, "开始日期");
  const endDate = optionalBusinessQueryDate(event.endDate, "结束日期");
  if (name.length > 100) fail("客户姓名查询不能超过 100 个字符。", "BAD_REQUEST");
  if (startDate && endDate && startDate > endDate) fail("开始日期不能晚于结束日期。", "BAD_REQUEST");

  const exportAll = event.exportAll === true;
  const requestedLimit = Number(event.limit);
  const limit = exportAll ? 1000 : Math.min(Math.max(Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 100, 1), 100);
  const cursorCreatedAt = scopedQueryCursorTimestamp(exportAll ? "" : event.cursorCreatedAt, "分页时间游标");
  const cursorIdText = exportAll ? "" : String(event.cursorId || "").trim();
  if (Boolean(cursorCreatedAt) !== Boolean(cursorIdText)) fail("分页游标不完整。", "BAD_REQUEST");
  const cursorId = cursorIdText ? businessQueryDatabaseId(cursorIdText, "分页客户") : "";

  // The creator stays with the customer after a transfer. Scope always follows
  // the current store, including when loading the picker without a date range.
  const scope = scopedStoreClause(caller, "c.created_store_id");
  const creatorJoin = `LEFT JOIN public.staff_accounts creator
          ON creator.id = c.created_by_account_id AND creator.role_code = 'teacher'
     LEFT JOIN public.teachers creator_teacher ON creator_teacher.staff_account_id = creator.id`;
  if (event.creatorTeachersOnly === true) {
    const rows = await executeSql(`SELECT DISTINCT creator_teacher.id, creator_teacher.teacher_name
         FROM public.customers c
         ${creatorJoin}
        WHERE ${scope} AND creator_teacher.id IS NOT NULL
        ORDER BY creator_teacher.teacher_name, creator_teacher.id`);
    return { ok: true, creatorTeachers: rows.map(row => ({
      id: String(row.id), name: String(row.teacher_name || "").trim()
    })) };
  }
  const baseClauses = [scope];
  const teacher = mode === "browse" ? String(event.creatorTeacherId ?? "ALL").trim() : "ALL";
  if (teacher === "UNASSIGNED") baseClauses.push("creator_teacher.id IS NULL");
  else if (teacher !== "ALL") {
    baseClauses.push(`creator_teacher.id = ${businessQueryDatabaseId(teacher, "建档老师")}::bigint`);
  }
  if (mode === "manual") {
    if (name) baseClauses.push(`c.customer_name ILIKE '%' || ${sqlText(name)} || '%'`);
    if (birthDate) baseClauses.push(`c.birth_date = ${sqlText(birthDate)}::date`);
  } else {
    if (status !== "ALL") baseClauses.push(`c.customer_status = ${sqlText(status)}`);
    if (startDate) baseClauses.push(`c.created_at >= (${sqlText(startDate)}::date::timestamp AT TIME ZONE 'Asia/Shanghai')`);
    if (endDate) baseClauses.push(`c.created_at < ((${sqlText(endDate)}::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')`);
  }

  const listClauses = [...baseClauses];
  if (mode === "browse" && process !== "ALL") {
    listClauses.push(`c.customer_process_status = ${sqlText(process)}`);
  }
  if (cursorCreatedAt) {
    listClauses.push(`(c.created_at, c.id) < (${sqlText(cursorCreatedAt)}::timestamptz, ${cursorId}::bigint)`);
  }

  const selectedProcessClause = mode === "browse" && process !== "ALL"
    ? `c.customer_process_status = ${sqlText(process)}`
    : "TRUE";
  const summarySql = `SELECT COUNT(*) AS total,
                             COUNT(*) FILTER (WHERE c.customer_status = 'ACTIVE' AND ${selectedProcessClause}) AS active,
                             COUNT(*) FILTER (WHERE c.customer_status = 'ARCHIVED' AND ${selectedProcessClause}) AS archived,
                             COUNT(*) FILTER (WHERE c.customer_process_status = 'INFORMATION_ONLY') AS information_only,
                             COUNT(*) FILTER (WHERE c.customer_process_status = 'RECHARGED_NO_CONSUMPTION') AS recharged_no_consumption,
                             COUNT(*) FILTER (WHERE c.customer_process_status = 'RECHARGED_WITH_CONSUMPTION') AS recharged_with_consumption
                        FROM public.customers c
                        ${teacher === "ALL" ? "" : creatorJoin}
                       WHERE ${baseClauses.join(" AND ")}`;
  const listSql = `SELECT c.id, c.customer_code, c.customer_name, c.birth_date, c.customer_status,
            c.customer_process_status, creator_teacher.teacher_name AS creator_teacher_name,
            (SELECT COALESCE(SUM(recharge.unit_count), 0)::bigint
               FROM public.recharge_records recharge
              WHERE recharge.customer_id = c.id
                AND ${storeScope('recharge.store_id')} AND recharge.recharge_type = 'NEW'
                AND recharge.record_status = 'APPROVED') AS total_recharge_count,
            (SELECT COALESCE(SUM(v.unit_count), 0)::bigint
               FROM public.verification_records v
              WHERE v.customer_id = c.id
                AND ${storeScope('v.store_id')} AND v.record_status = 'APPROVED'
                AND v.verification_type IN ('NORMAL', 'SUPPLEMENT')) AS normal_verification_count,
            c.created_at, c.created_store_id AS store_id, s.store_name, s.store_code,
            TO_CHAR(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_created_at
       FROM public.customers c
       JOIN public.stores s ON s.id = c.created_store_id
       ${creatorJoin}
      WHERE ${listClauses.join(" AND ")}
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT ${limit + 1}`;
  // Export is one bounded statement/snapshot, never a loop across display pages.
  const [rawCustomers, summaryRows] = exportAll
    ? [await executeSql(listSql), []]
    : await Promise.all([executeSql(listSql), executeSql(summarySql)]);
  if (exportAll && rawCustomers.length > 1000) fail("匹配结果超过1000条，请缩小查询范围后导出。", "EXPORT_LIMIT_EXCEEDED");
  const hasMore = rawCustomers.length > limit;
  const pageRows = rawCustomers.slice(0, limit);
  const last = pageRows[pageRows.length - 1];
  const summary = summaryRows[0] || {};
  const processCounts = {
    INFORMATION_ONLY: Number(summary.information_only || 0),
    RECHARGED_NO_CONSUMPTION: Number(summary.recharged_no_consumption || 0),
    RECHARGED_WITH_CONSUMPTION: Number(summary.recharged_with_consumption || 0)
  };
  const selectedTotal = mode === "browse" && process !== "ALL"
    ? processCounts[process]
    : Number(summary.total || 0);
  return {
    ok: true,
    scopeMode: caller.scopeMode,
    storeId: caller.storeId ? String(caller.storeId) : "",
    storeCode: caller.storeCode,
    storeName: caller.storeName,
    storeStatus: caller.storeStatus || "",
    summary: {
      total: Number(summary.total || 0),
      selectedTotal,
      active: Number(summary.active || 0),
      archived: Number(summary.archived || 0),
      informationOnly: processCounts.INFORMATION_ONLY,
      rechargedNoConsumption: processCounts.RECHARGED_NO_CONSUMPTION,
      rechargedWithConsumption: processCounts.RECHARGED_WITH_CONSUMPTION
    },
    customers: pageRows.map((customer) => ({
      customerCode: customer.customer_code, customerName: customer.customer_name,
      birthDate: customer.birth_date, customerStatus: customer.customer_status,
      customerProcessStatus: customer.customer_process_status,
      creatorTeacherName: String(customer.creator_teacher_name || "").trim(),
      totalRechargeCount: Number(customer.total_recharge_count || 0),
      totalVerificationCount: Number(customer.normal_verification_count || 0),
      createdAt: customer.created_at, storeId: String(customer.store_id),
      storeName: customer.store_name, storeCode: customer.store_code
    })),
    ...(exportAll ? { exportAll: true, total: pageRows.length } : {}),
    hasMore,
    nextCursor: hasMore && last ? { createdAt: last.cursor_created_at, id: String(last.id) } : null
  };
}

function inactiveVerificationCursor(event = {}) {
  const baselineAt = scopedQueryCursorTimestamp(event.cursorBaselineAt, "未核销客户分页时间游标");
  const customerIdText = String(event.cursorCustomerId || "").trim();
  if (Boolean(baselineAt) !== Boolean(customerIdText)) fail("未核销客户分页游标不完整。", "BAD_REQUEST");
  return {
    baselineAt,
    customerId: customerIdText ? businessQueryDatabaseId(customerIdText, "未核销客户分页编号") : ""
  };
}

function operationalBalanceCategory(event = {}) {
  const value = String(event.balanceCategory || "ALL").trim().toUpperCase();
  if (!["ALL", "ZERO", "NONZERO", "BOTH"].includes(value)) {
    fail("预警分类无效。", "BAD_REQUEST");
  }
  return value;
}

async function queryInactiveVerificationCustomers(event = {}, teamCaller = null) {
  const caller = teamCaller || await activeScopedQueryCaller(event);
  const balanceCategory = operationalBalanceCategory(event);
  const minimumDaysText = String(event.minimumDays ?? "").trim();
  const minimumDays = Number(minimumDaysText);
  if (!/^\d+$/.test(minimumDaysText) || !Number.isInteger(minimumDays) || minimumDays < 1 || minimumDays > 3650) {
    fail("未核销天数必须是 1 至 3650 的整数。", "BAD_REQUEST");
  }
  const exportAll = event.exportAll === true;
  const requestedLimit = Number(event.limit);
  const limit = exportAll
    ? OPERATIONAL_EXPORT_MAX_ROWS
    : Math.min(Math.max(Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 20, 1), 100);
  const cursor = inactiveVerificationCursor(event);
  if (exportAll && balanceCategory !== "BOTH") {
    fail("完整导出必须同时读取两个预警分类。", "BAD_REQUEST");
  }
  if (balanceCategory === "BOTH" && cursor.baselineAt) {
    fail("双分类首页查询不能携带单分类分页游标。", "BAD_REQUEST");
  }
  const eligibleSql = `WITH eligible_customers AS (
    SELECT c.id, c.customer_code, c.customer_name, c.birth_date, c.customer_status,
           c.created_at, c.created_store_id AS store_id,
           s.store_name, s.store_code,
           latest.id AS last_verification_id,
           latest.verification_code AS last_verification_code,
           latest.verification_type AS last_verification_type,
           latest.product_name AS last_product_name,
           COALESCE(latest.submitted_at, c.created_at) AS baseline_at,
           CASE WHEN latest.id IS NULL THEN 'CUSTOMER_CREATED'
                WHEN latest.verification_type = 'SUPPLEMENT' THEN 'NORMAL'
                ELSE latest.verification_type END AS baseline_source,
           CASE WHEN EXISTS (
             SELECT 1
               FROM public.customer_product_balances balance
              WHERE balance.customer_id = c.id
                AND balance.remaining_count <> 0
           ) THEN 'NONZERO' ELSE 'ZERO' END AS balance_category,
           ((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date
             - (COALESCE(latest.submitted_at, c.created_at) AT TIME ZONE 'Asia/Shanghai')::date)::integer AS days_since
      FROM public.customers c
      JOIN public.stores s ON s.id = c.created_store_id
 LEFT JOIN LATERAL (
        SELECT v.id, v.verification_code, v.verification_type, v.submitted_at,
               p.product_name
          FROM public.verification_records v
          JOIN public.products p ON p.id = v.product_id
         WHERE v.customer_id = c.id
           AND ${storeScope('v.store_id')}
           AND v.record_status = 'APPROVED'
           AND v.verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE')
         ORDER BY CASE WHEN v.verification_type IN ('NORMAL', 'SUPPLEMENT') THEN 0 ELSE 1 END ASC,
                  v.submitted_at DESC, v.id DESC
         LIMIT 1
      ) latest ON TRUE
     WHERE ${scopedStoreClause(caller, "c.created_store_id")}
       AND c.customer_status = 'ACTIVE'
       AND ((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date
             - (COALESCE(latest.submitted_at, c.created_at) AT TIME ZONE 'Asia/Shanghai')::date) >= ${minimumDays}
  )`;
  const cursorClause = cursor.baselineAt
    ? `(inactive.baseline_at, inactive.id) > (${sqlText(cursor.baselineAt)}::timestamptz, ${cursor.customerId}::bigint)`
    : "TRUE";
  const categoryClause = balanceCategory === "ZERO"
    ? "inactive.balance_category = 'ZERO'"
    : balanceCategory === "NONZERO"
      ? "inactive.balance_category = 'NONZERO'"
      : "TRUE";
  const summaryCategoryClause = balanceCategory === "ZERO"
    ? "balance_category = 'ZERO'"
    : balanceCategory === "NONZERO"
      ? "balance_category = 'NONZERO'"
      : "TRUE";
  const pageSql = exportAll
    ? `SELECT inactive.*
         FROM eligible_customers inactive
        ORDER BY CASE inactive.balance_category WHEN 'ZERO' THEN 0 ELSE 1 END,
                 inactive.baseline_at ASC, inactive.id ASC
        LIMIT ${OPERATIONAL_EXPORT_MAX_ROWS + 1}`
    : balanceCategory === "BOTH"
    ? `SELECT ranked.*
         FROM (
           SELECT inactive.*,
                  ROW_NUMBER() OVER (
                    PARTITION BY inactive.balance_category
                    ORDER BY inactive.baseline_at ASC, inactive.id ASC
                  ) AS category_row_number
             FROM eligible_customers inactive
         ) ranked
        WHERE ranked.category_row_number <= ${limit + 1}`
    : `SELECT inactive.*
         FROM eligible_customers inactive
        WHERE ${categoryClause}
          AND ${cursorClause}
        ORDER BY inactive.baseline_at ASC, inactive.id ASC
        LIMIT ${limit + 1}`;
  // The summary and visible rows intentionally share one SQL statement. The
  // BOTH mode gives the mini-program both first sections from the same MVCC
  // snapshot, so a concurrent recharge cannot put one customer in both cards.
  const queryRows = await executeSql(`${eligibleSql},
    summary AS (
      SELECT COUNT(*) AS selected_total,
             COUNT(*) FILTER (WHERE ${summaryCategoryClause}) AS category_total,
             COUNT(*) FILTER (WHERE balance_category = 'ZERO') AS zero_balance_customers,
             COUNT(*) FILTER (WHERE balance_category = 'NONZERO') AS nonzero_balance_customers,
             COUNT(*) FILTER (WHERE baseline_source = 'NORMAL') AS normal_baseline,
             COUNT(*) FILTER (WHERE baseline_source = 'EXPERIENCE') AS experience_baseline,
             COUNT(*) FILTER (WHERE baseline_source = 'CUSTOMER_CREATED') AS never_verified
        FROM eligible_customers
    ),
    page_rows AS (
      ${pageSql}
    )
    SELECT page_rows.*,
           TO_CHAR(page_rows.baseline_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_baseline_at,
           summary.*
      FROM summary
      LEFT JOIN page_rows ON TRUE
     ORDER BY CASE page_rows.balance_category WHEN 'ZERO' THEN 0 WHEN 'NONZERO' THEN 1 ELSE 2 END,
              page_rows.baseline_at ASC NULLS LAST, page_rows.id ASC NULLS LAST`);
  const summary = queryRows[0] || {};
  const resultRows = queryRows.filter((row) => row.id !== null && row.id !== undefined && row.id !== "");
  const summaryView = {
    selectedTotal: Number(summary.selected_total || 0),
    categoryTotal: Number(summary.category_total || 0),
    zeroBalanceCustomers: Number(summary.zero_balance_customers || 0),
    nonzeroBalanceCustomers: Number(summary.nonzero_balance_customers || 0),
    normalBaseline: Number(summary.normal_baseline || 0),
    experienceBaseline: Number(summary.experience_baseline || 0),
    neverVerified: Number(summary.never_verified || 0)
  };
  const mapCustomer = (customer) => ({
    customerCode: customer.customer_code,
    customerName: customer.customer_name,
    birthDate: customer.birth_date,
    customerStatus: customer.customer_status,
    storeId: String(customer.store_id),
    storeName: customer.store_name,
    storeCode: customer.store_code,
    baselineAt: customer.baseline_at,
    baselineSource: customer.baseline_source,
    balanceCategory: customer.balance_category,
    daysSince: Number(customer.days_since || 0),
    lastVerificationId: customer.last_verification_id ? String(customer.last_verification_id) : "",
    lastVerificationCode: customer.last_verification_code || "",
    lastVerificationType: customer.last_verification_type === "SUPPLEMENT" ? "NORMAL" : customer.last_verification_type || "",
    lastProductName: customer.last_product_name || ""
  });
  const categoryPage = (category) => {
    const categoryRows = resultRows.filter((row) => !category || row.balance_category === category);
    const hasMore = categoryRows.length > limit;
    const pageRows = categoryRows.slice(0, limit);
    const last = pageRows[pageRows.length - 1];
    return {
      categoryTotal: category === "ZERO"
        ? summaryView.zeroBalanceCustomers
        : category === "NONZERO" ? summaryView.nonzeroBalanceCustomers : summaryView.selectedTotal,
      customers: pageRows.map(mapCustomer),
      hasMore,
      nextCursor: hasMore && last
        ? { baselineAt: last.cursor_baseline_at, customerId: String(last.id) }
        : null
    };
  };
  const baseResult = {
    ok: true,
    scopeMode: caller.scopeMode,
    storeId: caller.storeId ? String(caller.storeId) : "",
    storeCode: caller.storeCode || "",
    storeName: caller.storeName || "",
    minimumDays,
    balanceCategory,
    summary: summaryView
  };
  if (exportAll) {
    if (summaryView.selectedTotal > OPERATIONAL_EXPORT_MAX_ROWS || resultRows.length > OPERATIONAL_EXPORT_MAX_ROWS) {
      fail(`当前结果有 ${summaryView.selectedTotal} 位，单次最多导出 ${OPERATIONAL_EXPORT_MAX_ROWS} 位，请缩小查询范围。`, "EXPORT_TOO_LARGE");
    }
    return { ...baseResult, exportCustomers: resultRows.map(mapCustomer) };
  }
  if (balanceCategory === "BOTH") {
    return {
      ...baseResult,
      sections: {
        ZERO: categoryPage("ZERO"),
        NONZERO: categoryPage("NONZERO")
      }
    };
  }
  return { ...baseResult, ...categoryPage(balanceCategory === "ALL" ? "" : balanceCategory) };
}

function lowBalanceCursor(event = {}) {
  const remainingText = String(event.cursorRemainingCount ?? "").trim();
  const customerIdText = String(event.cursorCustomerId || "").trim();
  const productIdText = String(event.cursorProductId || "").trim();
  const supplied = [remainingText, customerIdText, productIdText].filter(Boolean).length;
  if (supplied !== 0 && supplied !== 3) fail("低余次客户分页游标不完整。", "BAD_REQUEST");
  if (!supplied) return { remainingCount: "", customerId: "", productId: "" };
  const remainingCount = Number(remainingText);
  if (!/^\d+$/.test(remainingText) || !Number.isSafeInteger(remainingCount)) {
    fail("低余次客户分页余次无效。", "BAD_REQUEST");
  }
  return {
    remainingCount,
    customerId: businessQueryDatabaseId(customerIdText, "低余次客户分页客户"),
    productId: businessQueryDatabaseId(productIdText, "低余次客户分页项目")
  };
}

async function queryLowBalanceCustomers(event = {}, teamCaller = null) {
  const caller = teamCaller || await activeScopedQueryCaller(event);
  const balanceCategory = operationalBalanceCategory(event);
  const remainingBelowText = String(event.remainingBelow ?? "").trim();
  const remainingBelow = Number(remainingBelowText);
  if (!/^\d+$/.test(remainingBelowText) || !Number.isInteger(remainingBelow)
      || remainingBelow < 1 || remainingBelow > 999999) {
    fail("剩余次数阈值必须是 1 至 999999 的整数。", "BAD_REQUEST");
  }
  const productIdText = String(event.productId || "").trim();
  const productId = productIdText && productIdText.toUpperCase() !== "ALL"
    ? businessQueryDatabaseId(productIdText, "项目")
    : "";
  const exportAll = event.exportAll === true;
  const requestedLimit = Number(event.limit);
  const limit = exportAll
    ? OPERATIONAL_EXPORT_MAX_ROWS
    : Math.min(Math.max(Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 20, 1), 100);
  const cursor = lowBalanceCursor(event);
  if (exportAll && balanceCategory !== "BOTH") {
    fail("完整导出必须同时读取两个预警分类。", "BAD_REQUEST");
  }
  if (balanceCategory === "BOTH" && cursor.customerId) {
    fail("双分类首页查询不能携带单分类分页游标。", "BAD_REQUEST");
  }
  const baseClauses = [
    scopedStoreClause(caller, "c.created_store_id"),
    "c.customer_status = 'ACTIVE'",
    "p.product_status = 'ACTIVE'",
    "b.total_recharge_count > 0",
    `b.remaining_count < ${remainingBelow}`
  ];
  if (productId) baseClauses.push(`b.product_id = ${productId}::bigint`);
  const categoryClause = balanceCategory === "ZERO"
    ? "balance.remaining_count = 0"
    : balanceCategory === "NONZERO"
      ? "balance.remaining_count <> 0"
      : "TRUE";
  const cursorClause = cursor.customerId
    ? `(balance.remaining_count, balance.customer_id, balance.product_id) > (${cursor.remainingCount}::integer, ${cursor.customerId}::bigint, ${cursor.productId}::bigint)`
    : "TRUE";
  const fromSql = `FROM public.customer_product_balances b
       JOIN public.customers c ON c.id = b.customer_id
       JOIN public.products p ON p.id = b.product_id
       JOIN public.stores s ON s.id = c.created_store_id
      WHERE ${baseClauses.join("\n        AND ")}`;
  const eligibleSql = `WITH eligible_balances AS (
      SELECT c.id AS customer_id, c.customer_code, c.customer_name, c.birth_date,
              c.created_store_id AS store_id, s.store_code, s.store_name,
              p.id AS product_id, p.product_code, p.product_name,
              (SELECT COALESCE(SUM(recharge.unit_count),0) FROM public.recharge_records recharge WHERE recharge.customer_id=c.id AND recharge.product_id=p.id AND recharge.recharge_type='NEW' AND recharge.record_status='APPROVED' AND ${storeScope('recharge.store_id')}) AS total_recharge_count,
              (SELECT COALESCE(SUM(verification.unit_count),0) FROM public.verification_records verification WHERE verification.customer_id=c.id AND verification.product_id=p.id AND verification.verification_type IN ('NORMAL','SUPPLEMENT') AND verification.record_status='APPROVED' AND ${storeScope('verification.store_id')}) AS total_verification_count,
              b.remaining_count, b.updated_at,
              CASE WHEN b.remaining_count = 0 THEN 'ZERO' ELSE 'NONZERO' END AS balance_category
         ${fromSql}
  )`;
  const pageSql = exportAll
    ? `SELECT balance.*
         FROM eligible_balances balance
        ORDER BY CASE balance.balance_category WHEN 'ZERO' THEN 0 ELSE 1 END,
                 balance.remaining_count ASC, balance.customer_id ASC, balance.product_id ASC
        LIMIT ${OPERATIONAL_EXPORT_MAX_ROWS + 1}`
    : balanceCategory === "BOTH"
    ? `SELECT ranked.*
         FROM (
           SELECT balance.*,
                  ROW_NUMBER() OVER (
                    PARTITION BY balance.balance_category
                    ORDER BY balance.remaining_count ASC, balance.customer_id ASC, balance.product_id ASC
                  ) AS category_row_number
             FROM eligible_balances balance
         ) ranked
        WHERE ranked.category_row_number <= ${limit + 1}`
    : `SELECT balance.*
         FROM eligible_balances balance
        WHERE ${categoryClause}
          AND ${cursorClause}
        ORDER BY balance.remaining_count ASC, balance.customer_id ASC, balance.product_id ASC
        LIMIT ${limit + 1}`;
  const queryRows = await executeSql(`${eligibleSql},
    summary AS (
      SELECT COUNT(*) AS selected_total,
             COUNT(*) FILTER (WHERE ${categoryClause}) AS category_total,
             COUNT(DISTINCT customer_id) AS customer_total,
             COUNT(DISTINCT product_id) AS product_total,
             COUNT(*) FILTER (WHERE remaining_count = 0) AS zero_balance,
             COUNT(*) FILTER (WHERE remaining_count <> 0) AS nonzero_below_threshold
        FROM eligible_balances balance
    ),
    page_rows AS (
      ${pageSql}
    )
    SELECT page_rows.*, summary.*
      FROM summary
      LEFT JOIN page_rows ON TRUE
     ORDER BY CASE page_rows.balance_category WHEN 'ZERO' THEN 0 WHEN 'NONZERO' THEN 1 ELSE 2 END,
              page_rows.remaining_count ASC NULLS LAST,
              page_rows.customer_id ASC NULLS LAST, page_rows.product_id ASC NULLS LAST`);
  const summary = queryRows[0] || {};
  const resultRows = queryRows.filter((row) => row.customer_id !== null && row.customer_id !== undefined && row.customer_id !== "");
  const summaryView = {
    selectedTotal: Number(summary.selected_total || 0),
    categoryTotal: Number(summary.category_total || 0),
    customerTotal: Number(summary.customer_total || 0),
    productTotal: Number(summary.product_total || 0),
    zeroBalance: Number(summary.zero_balance || 0),
    nonzeroBelowThreshold: Number(summary.nonzero_below_threshold || 0)
  };
  const mapBalance = (row) => ({
    customerCode: row.customer_code,
    customerName: row.customer_name,
    birthDate: row.birth_date,
    storeId: String(row.store_id),
    storeCode: row.store_code,
    storeName: row.store_name,
    productId: String(row.product_id),
    productCode: row.product_code,
    productName: row.product_name,
    purchasedCount: Number(row.total_recharge_count || 0),
    consumedCount: Number(row.total_verification_count || 0),
    remainingCount: Number(row.remaining_count || 0),
    balanceCategory: row.balance_category,
    updatedAt: row.updated_at
  });
  const categoryPage = (category) => {
    const categoryRows = resultRows.filter((row) => !category || row.balance_category === category);
    const hasMore = categoryRows.length > limit;
    const pageRows = categoryRows.slice(0, limit);
    const last = pageRows[pageRows.length - 1];
    return {
      categoryTotal: category === "ZERO"
        ? summaryView.zeroBalance
        : category === "NONZERO" ? summaryView.nonzeroBelowThreshold : summaryView.selectedTotal,
      balances: pageRows.map(mapBalance),
      hasMore,
      nextCursor: hasMore && last ? {
        remainingCount: Number(last.remaining_count || 0),
        customerId: String(last.customer_id),
        productId: String(last.product_id)
      } : null
    };
  };
  const baseResult = {
    ok: true,
    scopeMode: caller.scopeMode,
    storeId: caller.storeId ? String(caller.storeId) : "",
    storeCode: caller.storeCode || "",
    storeName: caller.storeName || "",
    remainingBelow,
    productId: productId || "",
    balanceCategory,
    summary: summaryView
  };
  if (exportAll) {
    if (summaryView.selectedTotal > OPERATIONAL_EXPORT_MAX_ROWS || resultRows.length > OPERATIONAL_EXPORT_MAX_ROWS) {
      fail(`当前结果有 ${summaryView.selectedTotal} 个卡项，单次最多导出 ${OPERATIONAL_EXPORT_MAX_ROWS} 个卡项，请缩小查询范围。`, "EXPORT_TOO_LARGE");
    }
    return { ...baseResult, exportBalances: resultRows.map(mapBalance) };
  }
  if (balanceCategory === "BOTH") {
    return {
      ...baseResult,
      sections: {
        ZERO: categoryPage("ZERO"),
        NONZERO: categoryPage("NONZERO")
      }
    };
  }
  return { ...baseResult, ...categoryPage(balanceCategory === "ALL" ? "" : balanceCategory) };
}

async function queryStoreBusinessRecords(event = {}) {
  const caller = await activeScopedQueryCaller(event);
  const recordType = String(event.recordType || "").trim().toUpperCase();
  if (!["RECHARGE", "VERIFICATION"].includes(recordType)) fail("工单类型无效。", "BAD_REQUEST");

  const mode = String(event.mode || "browse").trim().toLowerCase();
  if (!["browse", "manual"].includes(mode)) fail("工单查询方式无效。", "BAD_REQUEST");
  const statusCategory = String(event.statusCategory || "ALL").trim().toUpperCase();
  if (!["ALL", "PENDING", "APPROVED", "REJECTED"].includes(statusCategory)) {
    fail("工单状态筛选无效。", "BAD_REQUEST");
  }
  const verificationType = String(event.verificationType || "ALL").trim().toUpperCase();
  if (!["ALL", "NORMAL", "EXPERIENCE"].includes(verificationType)) {
    fail("核销类型筛选无效。", "BAD_REQUEST");
  }
  const rechargeType = String(event.rechargeType || "ALL").trim().toUpperCase();
  if (!["ALL", "NEW", "REFUND"].includes(rechargeType)) {
    fail("充值类型筛选无效。", "BAD_REQUEST");
  }

  const customerName = String(event.customerName || "").trim();
  if (customerName.length > 100) fail("客户姓名查询不能超过 100 个字符。", "BAD_REQUEST");
  const birthDate = optionalBusinessQueryDate(event.birthDate, "生日");
  const startDate = optionalBusinessQueryDate(event.startDate, "开始日期");
  const endDate = optionalBusinessQueryDate(event.endDate, "结束日期");
  if (startDate && endDate && startDate > endDate) fail("开始日期不能晚于结束日期。", "BAD_REQUEST");

  const productIdText = String(event.productId || "").trim();
  const productId = productIdText && productIdText.toUpperCase() !== "ALL"
    ? businessQueryDatabaseId(productIdText, "项目")
    : "";
  const exportAll = event.exportAll === true;
  const requestedLimit = Number(event.limit);
  const limit = Math.min(Math.max(Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 100, 1), 100);
  const numberedPage = Object.prototype.hasOwnProperty.call(event, "page")
    || Object.prototype.hasOwnProperty.call(event, "pageSize");
  const requestedPage = Number(event.page || 1);
  const requestedPageSize = Number(event.pageSize || 10);
  if (numberedPage && (!Number.isInteger(requestedPage) || requestedPage < 1)) fail("业务明细页码必须是正整数。", "BAD_REQUEST");
  if (numberedPage && (!Number.isInteger(requestedPageSize) || requestedPageSize < 1 || requestedPageSize > 100)) {
    fail("业务明细每页数量必须是 1 至 100。", "BAD_REQUEST");
  }
  const page = numberedPage ? requestedPage : 1;
  const pageSize = numberedPage ? requestedPageSize : limit;
  const cursorSubmittedAt = scopedQueryCursorTimestamp(exportAll ? "" : event.cursorSubmittedAt, "分页时间游标");
  const cursorIdText = exportAll ? "" : String(event.cursorId || "").trim();
  if (Boolean(cursorSubmittedAt) !== Boolean(cursorIdText)) fail("分页游标不完整。", "BAD_REQUEST");
  if (numberedPage && cursorSubmittedAt) fail("页码分页不能同时提交游标。", "BAD_REQUEST");
  const cursorId = cursorIdText ? businessQueryDatabaseId(cursorIdText, "分页工单") : "";

  const alias = recordType === "RECHARGE" ? "r" : "v";
  const table = recordType === "RECHARGE" ? "recharge_records" : "verification_records";
  // The record table is the source of truth for scope, type, status and time.
  // Only exact customer search needs the customer table during filtering.  In
  // particular, never join every display dimension before LIMIT/OFFSET: the
  // ten-year stress dataset makes that plan needlessly expensive and can make
  // the refund page time out before PostgreSQL returns its first row.
  const filterCustomerJoin = mode === "manual"
    ? `JOIN public.customers customer_filter ON customer_filter.id = ${alias}.customer_id`
    : "";
  const baseClauses = [scopedStoreClause(caller, `${alias}.store_id`)];
  if (recordType === "RECHARGE") baseClauses.push("r.parent_recharge_id IS NULL");
  if (recordType === "RECHARGE" && rechargeType !== "ALL") {
    baseClauses.push(`r.recharge_type = ${sqlText(rechargeType)}`);
  }
  if (mode === "manual") {
    if (customerName) baseClauses.push(`customer_filter.customer_name ILIKE '%' || ${sqlText(customerName)} || '%'`);
    if (birthDate) baseClauses.push(`customer_filter.birth_date = ${sqlText(birthDate)}::date`);
  } else {
    if (productId) baseClauses.push(recordType === "RECHARGE"
      ? `(r.product_id = ${productId} OR r.order_items @> jsonb_build_array(jsonb_build_object('productId',${sqlText(String(productId))}::text)))`
      : `${alias}.product_id = ${productId}`);
    if (recordType === "VERIFICATION" && verificationType !== "ALL") {
      baseClauses.push(verificationType === "NORMAL"
        ? "v.verification_type IN ('NORMAL', 'SUPPLEMENT')"
        : `v.verification_type = ${sqlText(verificationType)}`);
    }
    if (startDate) baseClauses.push(`${alias}.submitted_at >= (${sqlText(startDate)}::date::timestamp AT TIME ZONE 'Asia/Shanghai')`);
    if (endDate) baseClauses.push(`${alias}.submitted_at < ((${sqlText(endDate)}::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')`);
  }

  const listClauses = [...baseClauses];
  if (statusCategory === "PENDING") listClauses.push(`${alias}.record_status = 'PENDING'`);
  else if (statusCategory === "APPROVED") listClauses.push(`${alias}.record_status = 'APPROVED'`);
  else if (statusCategory === "REJECTED") listClauses.push(`${alias}.record_status IN ('REJECTED', 'VOIDED')`);
  if (cursorSubmittedAt) {
    listClauses.push(`(${alias}.submitted_at, ${alias}.id) < (${sqlText(cursorSubmittedAt)}::timestamptz, ${cursorId}::bigint)`);
  }

  const recordSelect = recordType === "RECHARGE"
    ? `r.id, r.recharge_code AS record_code, r.recharge_type AS original_type,
       COALESCE(r.order_units,r.unit_count) AS unit_count, r.order_items, r.balance_before_count, r.balance_after_count,
       r.record_status, r.void_request_status, r.submitted_at, r.reviewed_at,
       TO_CHAR(r.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_submitted_at,
       FALSE AS has_face_request`
    : `v.id, v.verification_code AS record_code, v.verification_type AS original_type,
       v.unit_count, v.record_status, v.void_request_status, v.submitted_at, v.reviewed_at,
       TO_CHAR(v.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_submitted_at,
       (NULLIF(BTRIM(v.face_request_id), '') IS NOT NULL) AS has_face_request`;
  const teacherJoin = `LEFT JOIN public.teachers t
                         ON t.id = ${alias}.teacher_id
                        AND ${teacherBusinessAttributionSourceCondition(alias, recordType)}`;
  const baseJoin = `JOIN public.customers c
                      ON c.id = ${alias}.customer_id
                    JOIN public.stores s ON s.id = ${alias}.store_id
                    JOIN public.products p ON p.id = ${alias}.product_id
                    ${teacherJoin}`;
  const summarySql = `SELECT COUNT(*) AS total,
                             COUNT(*) FILTER (WHERE ${alias}.record_status = 'PENDING') AS pending,
                             COUNT(*) FILTER (WHERE ${alias}.record_status = 'APPROVED') AS approved,
                             COUNT(*) FILTER (WHERE ${alias}.record_status IN ('REJECTED', 'VOIDED')) AS rejected
                        FROM public.${table} ${alias}
                        ${filterCustomerJoin}
                       WHERE ${baseClauses.join(" AND ")}`;
  const buildListSql = (effectivePage) => `WITH page_records AS (
                    SELECT ${alias}.*
                      FROM public.${table} ${alias}
                      ${filterCustomerJoin}
                     WHERE ${listClauses.join(" AND ")}
                     ORDER BY ${alias}.submitted_at DESC, ${alias}.id DESC
                     LIMIT ${exportAll ? 1001 : numberedPage ? pageSize : limit + 1}
                     ${!exportAll && numberedPage ? `OFFSET ${(effectivePage - 1) * pageSize}` : ""}
                   )
                   SELECT ${recordSelect},
                          c.customer_code, c.customer_name, c.birth_date,
                          s.id AS store_id, s.store_code, s.store_name,
                          s.province AS store_province, s.city AS store_city,
                          s.district AS store_district, s.address_detail AS store_address_detail,
                          p.id AS product_id, p.product_code, ${recordType === "RECHARGE" ? "COALESCE(r.order_summary,p.product_name)" : "p.product_name"} AS product_name,
                          t.id AS teacher_id, t.teacher_code, t.teacher_name
                     FROM page_records ${alias}
                    ${baseJoin}
                   ORDER BY ${alias}.submitted_at DESC, ${alias}.id DESC
                   `;
  const productsSql = `SELECT p.id AS product_id, p.product_code, p.product_name, p.product_status
                          FROM public.products p
                         WHERE p.product_status = 'ACTIVE'
                            OR EXISTS (
                              SELECT 1
                                FROM public.${table} product_record
                               WHERE product_record.product_id = p.id
                                 AND ${scopedStoreClause(caller, "product_record.store_id")}
                            )
                         ORDER BY CASE WHEN p.product_status = 'ACTIVE' THEN 0 ELSE 1 END,
                                  p.product_name, p.product_code`;

  // Count first, then clamp the requested page before loading display joins.
  // A rapid filter change can otherwise leave the client briefly requesting a
  // page that existed for the previous filter, producing an avoidable error or
  // an empty result under the stress dataset.
  const [summaryRows, productRows] = exportAll ? [[], []] : await Promise.all([
    executeSql(summarySql),
    executeSql(productsSql)
  ]);
  const summary = summaryRows[0] || {};
  const filteredTotal = Number(
    statusCategory === "PENDING" ? summary.pending
      : statusCategory === "APPROVED" ? summary.approved
        : statusCategory === "REJECTED" ? summary.rejected
          : summary.total
    || 0
  );
  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
  const effectivePage = numberedPage ? Math.min(page, totalPages) : 1;
  const rawRecords = await executeSql(buildListSql(effectivePage));
  if (exportAll && rawRecords.length > 1000) fail("匹配结果超过1000条，请缩小查询范围后导出。", "EXPORT_LIMIT_EXCEEDED");
  const hasMore = exportAll ? false : numberedPage ? effectivePage < totalPages : rawRecords.length > limit;
  const pageRows = exportAll || numberedPage ? rawRecords : rawRecords.slice(0, limit);
  const last = pageRows[pageRows.length - 1];
  return {
    ok: true,
    scopeMode: caller.scopeMode,
    storeId: caller.storeId ? String(caller.storeId) : "",
    storeCode: caller.storeCode,
    storeName: caller.storeName,
    storeStatus: caller.storeStatus || "",
    recordType,
    summary: {
      total: Number(summary.total || 0),
      pending: Number(summary.pending || 0),
      approved: Number(summary.approved || 0),
      rejected: Number(summary.rejected || 0)
    },
    products: productRows.map((product) => ({
      productId: String(product.product_id),
      productCode: product.product_code,
      productName: product.product_name,
      productStatus: product.product_status
    })),
    records: pageRows.map((record) => ({
      id: String(record.id),
      recordCode: record.record_code,
      originalType: record.original_type,
      unitCount: Number(record.unit_count || 0),
      ...(record.order_items ? { orderItems: record.order_items } : {}),
      balanceBeforeCount: record.balance_before_count === null || record.balance_before_count === undefined ? null : Number(record.balance_before_count),
      balanceAfterCount: record.balance_after_count === null || record.balance_after_count === undefined ? null : Number(record.balance_after_count),
      recordStatus: record.record_status,
      voidRequestStatus: record.void_request_status,
      submittedAt: record.submitted_at,
      reviewedAt: record.reviewed_at,
      customerCode: record.customer_code,
      customerName: record.customer_name,
      birthDate: record.birth_date,
      storeId: String(record.store_id),
      storeCode: record.store_code,
      storeName: record.store_name,
      storeProvince: record.store_province,
      storeCity: record.store_city,
      storeDistrict: record.store_district,
      storeAddressDetail: record.store_address_detail,
      productId: String(record.product_id),
      productCode: record.product_code,
      productName: record.product_name,
      teacherId: record.teacher_id === null || record.teacher_id === undefined ? "" : String(record.teacher_id),
      teacherCode: record.teacher_code || "",
      teacherName: record.teacher_name || "",
      hasFaceRequest: databaseBoolean(record.has_face_request)
    })),
    total: exportAll ? pageRows.length : filteredTotal,
    ...(exportAll ? { exportAll: true } : {}),
    page: effectivePage,
    pageSize,
    totalPages,
    hasMore,
    nextCursor: !numberedPage && hasMore && last ? { submittedAt: last.cursor_submitted_at, id: String(last.id) } : null
  };
}

function customerListPageSize(event = {}) {
  const size = event.customerPageSize === undefined ? 20 : Number(event.customerPageSize);
  if (!Number.isInteger(size) || size < 1 || size > 100) fail("客户列表每页数量必须是 1 至 100。", "BAD_REQUEST");
  return size;
}

async function getStoreDashboard(event = {}) {
  const caller = await activeScopedQueryCaller(event);
  if (!caller.storeId) fail("总部查看门店主页时必须选择具体门店。", "STORE_REQUIRED");
  const storeId = businessQueryDatabaseId(caller.storeId, "门店");
  const dashboardCustomerPage = (value, label) => {
    const requested = Number(value || 1);
    if (!Number.isInteger(requested) || requested < 1) fail(`${label}分页必须是正整数。`, "BAD_REQUEST");
    return Math.min(requested, 100000);
  };
  const customerPage = dashboardCustomerPage(event.activeCustomerPage || event.customerPage, "活跃客户");
  const archivedCustomerPage = dashboardCustomerPage(event.archivedCustomerPage, "封存客户");
  const customerPageSize = customerListPageSize(event);
  const customerOffset = (customerPage - 1) * customerPageSize;
  const archivedCustomerOffset = (archivedCustomerPage - 1) * customerPageSize;
  const dashboardCustomersSql = (status, offset) =>
    `SELECT c.id AS customer_id, c.customer_code, c.customer_name, c.birth_date,
            c.customer_status,
            (SELECT COALESCE(SUM(recharge.unit_count), 0)::bigint
               FROM public.recharge_records recharge
              WHERE recharge.customer_id = c.id
                AND recharge.recharge_type = 'NEW'
                AND recharge.record_status = 'APPROVED') AS total_recharge_count,
            (SELECT COALESCE(SUM(v.unit_count), 0)::bigint
               FROM public.verification_records v
              WHERE v.customer_id = c.id
                AND v.record_status = 'APPROVED'
                AND v.verification_type IN ('NORMAL', 'SUPPLEMENT')) AS total_verification_count,
            COALESCE(COUNT(b.product_id) FILTER (
              WHERE b.total_recharge_count > 0 OR b.total_verification_count > 0
            ), 0) AS product_count,
            COALESCE(SUM(b.remaining_count), 0) AS remaining_count,
            GREATEST(c.latest_recharge_at, c.latest_verification_at) AS last_business_at
       FROM public.customers c
       LEFT JOIN public.customer_product_balances b ON b.customer_id = c.id
      WHERE ${storeScope('c.created_store_id')} AND c.created_store_id = ${storeId}::bigint
        AND c.customer_status = ${customerStatusSql(status)}
      GROUP BY c.id, c.customer_code, c.customer_name, c.birth_date,
               c.customer_status, c.total_recharge_count,
               c.latest_recharge_at, c.latest_verification_at
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT ${customerPageSize} OFFSET ${offset}`;
  const layout = await getStoreBindingLayout();
  const accountJoin = layout === "stores"
    ? "LEFT JOIN public.staff_accounts account ON account.id = s.store_account_id"
    : `LEFT JOIN public.staff_store_assignments assignment
         ON assignment.store_id = s.id AND assignment.assignment_status = 'ACTIVE'
       LEFT JOIN public.staff_accounts account ON account.id = assignment.staff_account_id`;
  // Project totals are derived only from approved orders handled by this
  // store. Customer status and customer.created_store_id must not remove
  // historical business. Only NORMAL and EXPERIENCE remain in the current
  // verification model; legacy VOID reduces remaining units but is not reported as a refund. Remaining
  // is floored per customer/product ledger before the project-level sum, and
  // EXPERIENCE never consumes purchased units.
  //
  // A project-wide subtraction is deliberately not used for the displayed
  // balance: one customer's negative raw balance must never cancel another
  // customer's available units. The response therefore also returns the raw
  // aggregate and its customer-level zero-floor adjustment. Refunds are
  // reported along two independent axes: whether a paid verification had
  // already taken effect when the refund took effect, and how much of the
  // final customer-by-product balance the refund actually consumes.
  const [storeRows, projects, customerCountRows, customers, archivedCustomerCountRows, archivedCustomers] = await Promise.all([
    executeSql(
    `SELECT s.id, s.store_code, s.store_name, s.province, s.city, s.district,
            s.address_detail, s.store_status,
            contact.contact_name, contact.contact_phone, NULL::text AS auth_uid
       FROM public.stores s
       ${accountJoin}
       LEFT JOIN LATERAL (
         SELECT sc.contact_name, sc.contact_phone
           FROM public.store_contacts sc
          WHERE sc.store_id = s.id
            AND sc.contact_status = 'ACTIVE'
          ORDER BY sc.is_primary DESC, sc.id ASC
          LIMIT 1
       ) contact ON TRUE
      WHERE s.id = ${storeId}::bigint
      LIMIT 1`
    ),
    executeSql(
    `WITH store_business_events AS (
       SELECT r.customer_id, r.product_id,
              COALESCE(r.reviewed_at, r.submitted_at) AS effective_at,
              CASE WHEN r.recharge_type = 'NEW' THEN r.unit_count ELSE 0 END::bigint AS recharge_count,
              CASE WHEN r.recharge_type = 'REFUND' THEN r.unit_count ELSE 0 END::bigint AS refund_count,
              CASE WHEN r.recharge_type = 'VOID' THEN r.unit_count ELSE 0 END::bigint AS legacy_void_count,
              0::bigint AS verification_count,
              0::bigint AS experience_count
         FROM public.recharge_records r
        WHERE r.store_id = ${storeId}::bigint
          AND r.record_status = 'APPROVED'
          AND r.recharge_type IN ('NEW', 'REFUND', 'VOID')
       UNION ALL
       SELECT v.customer_id, v.product_id,
              COALESCE(v.reviewed_at, v.submitted_at) AS effective_at,
              0::bigint AS recharge_count,
              0::bigint AS refund_count,
              0::bigint AS legacy_void_count,
              CASE WHEN v.verification_type IN ('NORMAL', 'SUPPLEMENT') THEN v.unit_count ELSE 0 END::bigint AS verification_count,
              CASE WHEN v.verification_type = 'EXPERIENCE' THEN v.unit_count ELSE 0 END::bigint AS experience_count
         FROM public.verification_records v
        WHERE v.store_id = ${storeId}::bigint
          AND v.record_status = 'APPROVED'
          AND v.verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE')
     ), customer_product_totals AS (
       SELECT event.customer_id, event.product_id,
              SUM(event.recharge_count) AS total_recharge_count,
              SUM(event.verification_count) AS total_verification_count,
              SUM(event.experience_count) AS total_experience_count,
              SUM(event.refund_count) AS total_refund_count,
              SUM(event.legacy_void_count) AS total_legacy_void_count,
              GREATEST(
                SUM(event.recharge_count)
                  - SUM(event.legacy_void_count)
                  - SUM(event.verification_count),
                0
              ) AS balance_before_refund_count,
              LEAST(
                SUM(event.refund_count),
                GREATEST(
                  SUM(event.recharge_count)
                    - SUM(event.legacy_void_count)
                    - SUM(event.verification_count),
                  0
                )
              ) AS refund_from_remaining_count,
              GREATEST(
                SUM(event.refund_count)
                  - GREATEST(
                    SUM(event.recharge_count)
                      - SUM(event.legacy_void_count)
                      - SUM(event.verification_count),
                    0
                  ),
                0
              ) AS refund_excess_over_remaining_count,
              SUM(event.recharge_count)
                - SUM(event.refund_count)
                - SUM(event.legacy_void_count)
                - SUM(event.verification_count) AS raw_remaining_count,
              GREATEST(
                SUM(event.recharge_count)
                  - SUM(event.refund_count)
                  - SUM(event.legacy_void_count)
                  - SUM(event.verification_count),
                0
              ) AS remaining_count,
              GREATEST(
                SUM(event.recharge_count)
                  - SUM(event.refund_count)
                  - SUM(event.legacy_void_count)
                  - SUM(event.verification_count),
                0
              ) - (
                SUM(event.recharge_count)
                  - SUM(event.refund_count)
                  - SUM(event.legacy_void_count)
                  - SUM(event.verification_count)
              ) AS balance_floor_adjustment
         FROM store_business_events event
        GROUP BY event.customer_id, event.product_id
     ), first_paid_verification AS (
       SELECT event.customer_id, event.product_id,
              MIN(event.effective_at) AS first_paid_verification_at
         FROM store_business_events event
        WHERE event.verification_count > 0
        GROUP BY event.customer_id, event.product_id
     ), project_balance_totals AS (
       SELECT customer_product.product_id,
              SUM(customer_product.total_recharge_count) AS total_recharge_count,
              SUM(customer_product.total_verification_count) AS total_verification_count,
              SUM(customer_product.total_experience_count) AS total_experience_count,
              SUM(customer_product.total_refund_count) AS total_refund_count,
              SUM(customer_product.total_legacy_void_count) AS total_legacy_void_count,
              SUM(customer_product.refund_from_remaining_count) AS refund_from_remaining_count,
              SUM(customer_product.refund_excess_over_remaining_count) AS refund_excess_over_remaining_count,
              SUM(customer_product.raw_remaining_count) AS raw_remaining_count,
              SUM(customer_product.balance_floor_adjustment) AS balance_floor_adjustment,
              SUM(customer_product.remaining_count) AS remaining_count
         FROM customer_product_totals customer_product
        GROUP BY customer_product.product_id
     ), project_refund_relationships AS (
       SELECT event.product_id,
              SUM(CASE
                WHEN paid.first_paid_verification_at IS NULL
                  OR paid.first_paid_verification_at > event.effective_at
                THEN event.refund_count ELSE 0 END) AS refund_before_consumption_count,
              SUM(CASE
                WHEN paid.first_paid_verification_at IS NOT NULL
                  AND paid.first_paid_verification_at <= event.effective_at
                THEN event.refund_count ELSE 0 END) AS refund_after_consumption_count,
              COUNT(DISTINCT CASE
                WHEN paid.first_paid_verification_at IS NULL
                  OR paid.first_paid_verification_at > event.effective_at
                THEN event.customer_id END) AS refund_before_consumption_customer_count,
              COUNT(DISTINCT CASE
                WHEN paid.first_paid_verification_at IS NOT NULL
                  AND paid.first_paid_verification_at <= event.effective_at
                THEN event.customer_id END) AS refund_after_consumption_customer_count
         FROM store_business_events event
         LEFT JOIN first_paid_verification paid
           ON paid.customer_id = event.customer_id
          AND paid.product_id = event.product_id
        WHERE event.refund_count > 0
        GROUP BY event.product_id
     ), project_members AS (
       SELECT p.id AS product_id
         FROM public.products p
        WHERE p.product_status = 'ACTIVE'
       UNION
       SELECT event.product_id
         FROM store_business_events event
     )
     SELECT p.id AS product_id, p.product_code, p.product_name, p.product_status,
            COALESCE(totals.total_recharge_count, 0) AS total_recharge_count,
            COALESCE(totals.total_verification_count, 0) AS total_verification_count,
            COALESCE(totals.total_experience_count, 0) AS total_experience_count,
            COALESCE(totals.total_refund_count, 0) AS total_refund_count,
            COALESCE(totals.total_legacy_void_count, 0) AS total_legacy_void_count,
            COALESCE(totals.refund_from_remaining_count, 0) AS refund_from_remaining_count,
            COALESCE(totals.refund_excess_over_remaining_count, 0) AS refund_after_consumption_balance_count,
            COALESCE(relationships.refund_before_consumption_count, 0) AS refund_before_consumption_count,
            COALESCE(relationships.refund_after_consumption_count, 0) AS refund_after_consumption_count,
            COALESCE(relationships.refund_before_consumption_customer_count, 0) AS refund_before_consumption_customer_count,
            COALESCE(relationships.refund_after_consumption_customer_count, 0) AS refund_after_consumption_customer_count,
            0::bigint AS refund_breakdown_unknown_count,
            COALESCE(totals.raw_remaining_count, 0) AS raw_remaining_count,
            COALESCE(totals.balance_floor_adjustment, 0) AS balance_floor_adjustment,
            COALESCE(totals.remaining_count, 0) AS remaining_count
       FROM project_members member
       JOIN public.products p ON p.id = member.product_id
       LEFT JOIN project_balance_totals totals ON totals.product_id = p.id
       LEFT JOIN project_refund_relationships relationships ON relationships.product_id = p.id
      ORDER BY p.product_name, p.product_code`
    ),
    executeSql(
      `SELECT COUNT(*) AS customer_total
         FROM public.customers
        WHERE created_store_id = ${storeId}::bigint
          AND customer_status = 'ACTIVE'`
    ),
    executeSql(dashboardCustomersSql("ACTIVE", customerOffset)),
    executeSql(
      `SELECT COUNT(*) AS customer_total
         FROM public.customers
        WHERE created_store_id = ${storeId}::bigint
          AND customer_status = 'ARCHIVED'`
    ),
    executeSql(dashboardCustomersSql("ARCHIVED", archivedCustomerOffset))
  ]);
  const store = storeRows[0];
  if (!store) fail("未找到当前登录账号绑定的门店。", "STORE_NOT_FOUND");
  const customerTotal = Number(customerCountRows?.[0]?.customer_total || 0);
  const customerPages = Math.max(1, Math.ceil(customerTotal / customerPageSize));
  const effectiveCustomerPage = Math.min(customerPage, customerPages);
  const archivedCustomerTotal = Number(archivedCustomerCountRows?.[0]?.customer_total || 0);
  const archivedCustomerPages = Math.max(1, Math.ceil(archivedCustomerTotal / customerPageSize));
  const effectiveArchivedCustomerPage = Math.min(archivedCustomerPage, archivedCustomerPages);
  if (effectiveCustomerPage !== customerPage) {
    customers.splice(0, customers.length, ...(await executeSql(
      dashboardCustomersSql("ACTIVE", (effectiveCustomerPage - 1) * customerPageSize)
    )));
  }
  if (effectiveArchivedCustomerPage !== archivedCustomerPage) {
    archivedCustomers.splice(0, archivedCustomers.length, ...(await executeSql(
      dashboardCustomersSql("ARCHIVED", (effectiveArchivedCustomerPage - 1) * customerPageSize)
    )));
  }

  return {
    ok: true,
    store: {
      ...store,
      auth_uid: String(store.auth_uid || ""),
      projects,
      teachers: [],
      customers,
      customer_total: customerTotal,
      customer_page: effectiveCustomerPage,
      customer_page_size: customerPageSize,
      archived_customers: archivedCustomers,
      archived_customer_total: archivedCustomerTotal,
      archived_customer_page: effectiveArchivedCustomerPage,
      archived_customer_page_size: customerPageSize
    }
  };
}

function storeAnalyticsRange(event = {}) {
  const startDate = optionalBusinessQueryDate(event.startDate, "开始日期");
  const endDate = optionalBusinessQueryDate(event.endDate, "结束日期");
  if (Boolean(startDate) !== Boolean(endDate)) fail("开始日期和结束日期必须同时提供。", "BAD_REQUEST");
  if (startDate && startDate > endDate) fail("开始日期不能晚于结束日期。", "BAD_REQUEST");
  const allTime = event.allTime === true && !startDate && !endDate;
  if (startDate) {
    const days = Math.floor((Date.parse(`${endDate}T00:00:00.000Z`) - Date.parse(`${startDate}T00:00:00.000Z`)) / 86400000) + 1;
    if (days > 366) fail("单次统计范围不能超过 366 天。", "BAD_REQUEST");
  }
  return {
    startSql: startDate ? `${sqlText(startDate)}::date` : allTime ? "'2000-01-01'::date" : "(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date",
    endSql: endDate ? `${sqlText(endDate)}::date` : "(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date"
  };
}

function storeAnalyticsEventCte(storeId, range) {
  return `date_bounds AS (
      SELECT ${range.startSql} AS start_date, ${range.endSql} AS end_date
    ), time_bounds AS (
      SELECT start_date, end_date,
             start_date::timestamp AT TIME ZONE 'Asia/Shanghai' AS start_at,
             (end_date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai' AS end_at
        FROM date_bounds
    ), business_events AS (
      SELECT CASE WHEN r.recharge_type = 'REFUND' THEN 'refund' ELSE 'recharge' END AS metric,
             r.store_id, r.product_id, ${trustedBusinessTeacherIdSql("r", "RECHARGE")} AS teacher_id,
             r.unit_count::bigint AS amount
        FROM public.recharge_records r
        CROSS JOIN time_bounds bounds
       WHERE r.store_id = ${storeId}::bigint
         AND r.record_status = 'APPROVED'
         AND r.recharge_type IN ('NEW', 'REFUND')
         AND r.submitted_at >= bounds.start_at
         AND r.submitted_at < bounds.end_at
      UNION ALL
      SELECT CASE WHEN v.verification_type = 'EXPERIENCE' THEN 'experience' ELSE 'verification' END AS metric,
             v.store_id, v.product_id, ${trustedBusinessTeacherIdSql("v", "VERIFICATION")} AS teacher_id,
             v.unit_count::bigint AS amount
        FROM public.verification_records v
        CROSS JOIN time_bounds bounds
       WHERE v.store_id = ${storeId}::bigint
         AND v.record_status = 'APPROVED'
         AND v.verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE')
         AND v.submitted_at >= bounds.start_at
         AND v.submitted_at < bounds.end_at
    )`;
}

function storeAnalyticsCounts(row) {
  return {
    recharge: Number(row.recharge_count || 0),
    verification: Number(row.verification_count || 0),
    experience: Number(row.experience_count || 0),
    refund: Number(row.refund_count || 0)
  };
}

function storeAnalyticsDateText(value) {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) return value.toISOString().slice(0, 10);
  const text = String(value || "");
  return text.match(/\d{4}-\d{2}-\d{2}/)?.[0] || text;
}

function storeAnalyticsMetricColumns(alias = "event") {
  return STORE_ANALYTICS_METRICS.map((metric) =>
    `COALESCE(SUM(${alias}.amount) FILTER (WHERE ${alias}.metric = '${metric}'), 0) AS ${metric}_count`
  ).join(",\n             ");
}

async function getStoreBusinessAnalytics(event = {}) {
  const caller = await activeScopedQueryCaller(event);
  if (!caller.storeId) fail("门店全局视图必须选择具体门店。", "STORE_REQUIRED");
  const storeId = businessQueryDatabaseId(caller.storeId, "门店");
  const range = storeAnalyticsRange(event);
  const eventCte = storeAnalyticsEventCte(storeId, range);
  const metricColumns = storeAnalyticsMetricColumns();

  const [storeRows, productRows, teacherRows] = await Promise.all([
    executeSql(
      `WITH ${eventCte}
       SELECT s.id AS store_id, s.store_code, s.store_name, s.store_status,
              COALESCE(contact.contact_phone, '') AS phone,
              bounds.start_date, bounds.end_date,
              ${metricColumns}
         FROM public.stores s
         CROSS JOIN date_bounds bounds
         LEFT JOIN business_events event ON event.store_id = s.id
         LEFT JOIN LATERAL (
           SELECT sc.contact_phone
             FROM public.store_contacts sc
            WHERE sc.store_id = s.id
              AND sc.contact_status = 'ACTIVE'
            ORDER BY sc.is_primary DESC, sc.id ASC
            LIMIT 1
         ) contact ON TRUE
        WHERE s.id = ${storeId}::bigint
        GROUP BY s.id, s.store_code, s.store_name, s.store_status,
                 contact.contact_phone, bounds.start_date, bounds.end_date`
    ),
    executeSql(
      `WITH ${eventCte}, product_members AS (
         SELECT p.id AS product_id
           FROM public.products p
          WHERE p.product_status = 'ACTIVE'
         UNION
         SELECT event.product_id
           FROM business_events event
       )
       SELECT p.id AS product_id, p.product_code, p.product_name, p.product_status,
              ${metricColumns}
         FROM product_members member
         JOIN public.products p ON p.id = member.product_id
         LEFT JOIN business_events event ON event.product_id = p.id
        GROUP BY p.id, p.product_code, p.product_name, p.product_status`
    ),
    executeSql(
      `WITH ${eventCte}, teacher_members AS (
         SELECT t.id AS teacher_id
           FROM public.teachers t
           JOIN public.staff_accounts account ON account.id = t.staff_account_id
          WHERE t.teacher_status = 'ACTIVE'
            AND account.account_status = 'ACTIVE'
         UNION
         SELECT event.teacher_id
           FROM business_events event
          WHERE event.teacher_id IS NOT NULL
       ), teacher_counts AS (
         SELECT t.id AS teacher_id, t.teacher_code, t.teacher_name, t.teacher_status,
                COALESCE(account.phone, '') AS phone,
                ${metricColumns}
           FROM teacher_members member
           JOIN public.teachers t ON t.id = member.teacher_id
           LEFT JOIN public.staff_accounts account ON account.id = t.staff_account_id
           LEFT JOIN business_events event ON event.teacher_id = t.id
          GROUP BY t.id, t.teacher_code, t.teacher_name, t.teacher_status, account.phone
       ), unassigned_counts AS (
         SELECT NULL::bigint AS teacher_id, ''::text AS teacher_code,
                '未指定老师'::text AS teacher_name, 'HISTORICAL'::text AS teacher_status,
                ''::text AS phone,
                ${metricColumns}
           FROM business_events event
          WHERE event.teacher_id IS NULL
         HAVING COALESCE(SUM(event.amount), 0) > 0
       )
       SELECT * FROM teacher_counts
       UNION ALL
       SELECT * FROM unassigned_counts`
    )
  ]);

  const store = storeRows[0];
  if (!store) fail("未找到门店统计资料。", "STORE_NOT_FOUND");
  const products = productRows.map((row) => ({
    productId: String(row.product_id),
    productCode: String(row.product_code || ""),
    productName: String(row.product_name || ""),
    status: String(row.product_status || ""),
    ...storeAnalyticsCounts(row)
  }));
  const teachers = teacherRows.map((row) => ({
    teacherId: row.teacher_id === null || row.teacher_id === undefined ? "" : String(row.teacher_id),
    teacherCode: String(row.teacher_code || ""),
    teacherName: String(row.teacher_name || ""),
    phone: String(row.phone || ""),
    status: String(row.teacher_status || ""),
    ...storeAnalyticsCounts(row)
  }));
  const storeSummary = {
    storeId: String(store.store_id),
    storeCode: String(store.store_code || ""),
    storeName: String(store.store_name || ""),
    phone: String(store.phone || ""),
    status: String(store.store_status || ""),
    ...storeAnalyticsCounts(store)
  };
  const dimensions = {};
  STORE_ANALYTICS_METRICS.forEach((metric) => {
    const descending = (a, b) => Number(b.value || 0) - Number(a.value || 0) || String(a.name || "").localeCompare(String(b.name || ""), "zh-CN");
    dimensions[metric] = {
      stores: [{ id: storeSummary.storeId, name: storeSummary.storeName, phone: storeSummary.phone, value: storeSummary[metric] }],
      teachers: teachers.map((teacher) => ({ id: teacher.teacherId, name: teacher.teacherName, phone: teacher.phone, value: teacher[metric] })).sort(descending),
      products: products.map((product) => ({ id: product.productId, name: product.productName, phone: "", value: product[metric] })).sort(descending)
    };
  });
  return {
    ok: true,
    range: { startDate: storeAnalyticsDateText(store.start_date), endDate: storeAnalyticsDateText(store.end_date) },
    store: storeSummary,
    products: products.sort((a, b) => {
      const aTotal = STORE_ANALYTICS_METRICS.reduce((sum, metric) => sum + a[metric], 0);
      const bTotal = STORE_ANALYTICS_METRICS.reduce((sum, metric) => sum + b[metric], 0);
      return bTotal - aTotal || a.productName.localeCompare(b.productName, "zh-CN");
    }),
    totals: storeAnalyticsCounts(store),
    dimensions
  };
}

async function getCustomerProfile(event) {
  const caller = await activeCustomerProfileCaller();
  const customerCodeValue = customerStatusCode(event);
  const profileScope = customerLookupReadScope(caller, event, "c");
  const customerRows = await executeSql(
    `SELECT c.id, c.customer_code, c.customer_name, c.birth_date, c.notes, c.care_plan, c.operation_steps,
            FALSE AS can_edit_customer,
            c.customer_status, c.customer_process_status, c.profile_photo_file_id,
            COALESCE((
              SELECT SUM(recharge.unit_count)
                FROM public.recharge_records recharge
               WHERE ${storeScope('recharge.store_id')} AND recharge.customer_id = c.id
                 AND recharge.recharge_type = 'NEW'
                 AND recharge.record_status = 'APPROVED'
            ), 0)::bigint AS gross_recharge_count,
            COALESCE((
              SELECT SUM(refund.unit_count)
                FROM public.recharge_records refund
               WHERE ${storeScope('refund.store_id')} AND refund.customer_id = c.id
                 AND refund.recharge_type = 'REFUND'
                 AND refund.record_status = 'APPROVED'
            ), 0)::bigint AS total_refund_count,
            COALESCE((
              SELECT SUM(verification.unit_count)
                FROM public.verification_records verification
               WHERE ${storeScope('verification.store_id')} AND verification.customer_id = c.id
                 AND verification.record_status = 'APPROVED'
                 AND verification.verification_type IN ('NORMAL', 'SUPPLEMENT')
            ), 0)::bigint AS normal_verification_count,
            (SELECT COALESCE(SUM(ev.unit_count),0) FROM public.verification_records ev WHERE ev.customer_id=c.id AND ev.verification_type='EXPERIENCE' AND ev.record_status='APPROVED' AND ${storeScope('ev.store_id')}) AS total_experience_count,
            (SELECT MAX(recent.submitted_at) FROM public.recharge_records recent WHERE recent.customer_id=c.id AND recent.recharge_type='NEW' AND recent.record_status='APPROVED' AND ${storeScope('recent.store_id')}) AS latest_recharge_at,
            (SELECT MAX(recent.submitted_at) FROM public.verification_records recent WHERE recent.customer_id=c.id AND recent.verification_type IN ('NORMAL','SUPPLEMENT') AND recent.record_status='APPROVED' AND ${storeScope('recent.store_id')}) AS latest_verification_at,c.created_at,c.updated_at,
            c.created_store_id, s.store_code, s.store_name
      FROM public.customers c
      JOIN public.stores s ON s.id = c.created_store_id
      WHERE c.customer_code = ${sqlText(customerCodeValue)}
        ${profileScope}
      LIMIT 1`
  );
  const customer = customerRows[0];
  if (!customer) fail("未找到当前账号有权查看的客户档案。", "CUSTOMER_NOT_FOUND");
  const customerId = String(customer.id);
  const historyOptions = customerHistoryOptions(event);
  const cursorSql = historyOptions.cursorSubmittedAt
    ? (alias) => `AND (${alias}.submitted_at, ${alias}.id) < (${sqlText(historyOptions.cursorSubmittedAt)}::timestamptz, ${historyOptions.cursorId}::bigint)`
    : () => "";
  const rechargeSql = (refundOnly = false) => `SELECT r.id, r.recharge_code, r.recharge_type, COALESCE(r.order_units,r.unit_count) AS unit_count, r.order_items,
               r.balance_before_count, r.balance_after_count,
               r.record_status, r.void_request_status, r.submitted_at, r.reviewed_at,
               TO_CHAR(r.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_submitted_at,
               p.id AS product_id, p.product_code, COALESCE(r.order_summary,p.product_name) AS product_name,
               business_teacher.id AS teacher_id,
               business_teacher.teacher_code,
               business_teacher.teacher_name
          FROM public.recharge_records r
          JOIN public.products p ON p.id = r.product_id
     LEFT JOIN public.teachers business_teacher
            ON business_teacher.id = r.teacher_id
           AND ${teacherBusinessAttributionSourceCondition("r", "RECHARGE")}
         WHERE ${storeScope('r.store_id')} AND r.customer_id = ${sqlText(customerId)}::bigint
           AND r.parent_recharge_id IS NULL AND r.recharge_type = '${refundOnly ? "REFUND" : "NEW"}'
           ${historyOptions.type === (refundOnly ? "REFUND" : "RECHARGE") ? cursorSql("r") : ""}
         ORDER BY r.submitted_at DESC, r.id DESC
         LIMIT ${historyOptions.limit + 1}`;
  const verificationSql = (experienceOnly = false) => `SELECT v.id, v.verification_code, v.verification_type, v.unit_count,
               v.record_status, v.void_request_status, v.submitted_at, v.reviewed_at,
               TO_CHAR(v.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_submitted_at,
               p.id AS product_id, p.product_code, p.product_name,
               business_teacher.id AS teacher_id,
               business_teacher.teacher_code,
               business_teacher.teacher_name
          FROM public.verification_records v
          JOIN public.products p ON p.id = v.product_id
     LEFT JOIN public.teachers business_teacher
            ON business_teacher.id = v.teacher_id
           AND ${teacherBusinessAttributionSourceCondition("v", "VERIFICATION")}
         WHERE ${storeScope('v.store_id')} AND v.customer_id = ${sqlText(customerId)}::bigint
           AND v.verification_type ${experienceOnly ? "=" : "<>"} 'EXPERIENCE'
           ${historyOptions.type === (experienceOnly ? "EXPERIENCE" : "VERIFICATION") ? cursorSql("v") : ""}
         ORDER BY v.submitted_at DESC, v.id DESC
         LIMIT ${historyOptions.limit + 1}`;
  const productPurchaseSql = `SELECT purchase.id, purchase.purchase_code, purchase.unit_count,
               purchase.record_status, purchase.submitted_at, purchase.reviewed_at,
               TO_CHAR(purchase.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_submitted_at,
               purchase.retail_product_id, purchase.product_name_snapshot,
               business_teacher.id AS teacher_id,
               business_teacher.teacher_code,
               business_teacher.teacher_name
          FROM public.retail_product_purchase_records purchase
     LEFT JOIN public.teachers business_teacher
            ON business_teacher.id = purchase.teacher_id
         WHERE ${storeScope('purchase.store_id')} AND purchase.customer_id = ${sqlText(customerId)}::bigint
           ${historyOptions.type === "PRODUCT_PURCHASE" ? cursorSql("purchase") : ""}
         ORDER BY purchase.submitted_at DESC, purchase.id DESC
         LIMIT ${historyOptions.limit + 1}`;

  const historySql = (type) => {
    const config = {
      RECHARGE: [rechargeSql(false), "recharge_records", "recharge_type = 'NEW' AND parent_recharge_id IS NULL"],
      REFUND: [rechargeSql(true), "recharge_records", "recharge_type = 'REFUND' AND parent_recharge_id IS NULL"],
      VERIFICATION: [verificationSql(false), "verification_records", "verification_type <> 'EXPERIENCE'"],
      EXPERIENCE: [verificationSql(true), "verification_records", "verification_type = 'EXPERIENCE'"],
      PRODUCT_PURCHASE: [productPurchaseSql, "retail_product_purchase_records", "TRUE"]
    }[type];
    return customerHistorySql(config[0], historyOptions, config[1], customerId, `(${config[2]}) AND ${storeScope('store_id')}`);
  };

  if (historyOptions.type) {
    if (historyOptions.type === "PRODUCT_PURCHASE") {
      await requireRetailProductPurchaseSchema();
      const historyRows = await executeSql(historySql(historyOptions.type));
      const historyPage = customerHistoryPage(historyRows, historyOptions.limit, historyOptions);
      return {
        ok: true,
        productPurchases: mapCustomerProductPurchases(historyPage.rows),
        history: { productPurchases: historyPage.page }
      };
    }
    const rechargeHistory = ["RECHARGE", "REFUND"].includes(historyOptions.type);
    const historyRows = await executeSql(historySql(historyOptions.type));
    const historyPage = customerHistoryPage(historyRows, historyOptions.limit, historyOptions);
    if (rechargeHistory) {
      const field = historyOptions.type === "REFUND" ? "refunds" : "recharges";
      return { ok: true, [field]: mapCustomerRecharges(historyPage.rows), history: { [field]: historyPage.page } };
    }
    const field = historyOptions.type === "EXPERIENCE" ? "experiences" : "verifications";
    return { ok: true, [field]: mapCustomerVerifications(historyPage.rows), history: { [field]: historyPage.page } };
  }

  await requireRetailProductPurchaseSchema();
  const [balances, rechargeRows, refundRows, verificationRows, experienceRows, productPurchaseRows, retailProductRows] = await Promise.all([
    executeSql(
      `WITH recharge_history AS (
         SELECT recharge.product_id,
                COALESCE(SUM(recharge.unit_count) FILTER (WHERE recharge.recharge_type = 'NEW'), 0)::bigint AS gross_recharge_count,
                COALESCE(SUM(recharge.unit_count) FILTER (WHERE recharge.recharge_type = 'REFUND'), 0)::bigint AS total_refund_count
           FROM public.recharge_records recharge
          WHERE ${storeScope('recharge.store_id')} AND recharge.customer_id = ${sqlText(customerId)}::bigint
            AND recharge.record_status = 'APPROVED'
          GROUP BY recharge.product_id
       ), verification_history AS (
         SELECT verification.product_id,SUM(verification.unit_count)::bigint AS total_verification_count
         FROM public.verification_records verification WHERE verification.customer_id=${sqlText(customerId)}::bigint
         AND verification.record_status='APPROVED' AND verification.verification_type IN ('NORMAL','SUPPLEMENT')
         AND ${storeScope('verification.store_id')} GROUP BY verification.product_id
       ), product_ids AS (
         SELECT product_id
           FROM public.customer_product_balances
          WHERE customer_id = ${sqlText(customerId)}::bigint
         UNION
         SELECT product_id FROM recharge_history
       )
       SELECT p.id AS product_id, p.product_code, p.product_name, p.product_status,
              COALESCE(history.gross_recharge_count, 0)::bigint AS total_recharge_count,
              COALESCE(history.total_refund_count, 0)::bigint AS total_refund_count,
              COALESCE(verification_history.total_verification_count, 0)::bigint AS total_verification_count,
              COALESCE(balance.remaining_count, 0)::bigint AS remaining_count,
              (SELECT COALESCE(SUM(hold.unit_count),0) FROM public.recharge_records hold
                WHERE hold.customer_id=balance.customer_id AND hold.product_id=ids.product_id
                  AND hold.recharge_type='REFUND' AND hold.record_status='PENDING' AND ${storeScope('hold.store_id')}) AS frozen_count,
              balance.updated_at
         FROM product_ids ids
         JOIN public.products p ON p.id = ids.product_id
    LEFT JOIN public.customer_product_balances balance
           ON balance.customer_id = ${sqlText(customerId)}::bigint
          AND balance.product_id = ids.product_id
    LEFT JOIN recharge_history history ON history.product_id = ids.product_id
    LEFT JOIN verification_history ON verification_history.product_id=ids.product_id
        ORDER BY p.product_name, p.product_code`
    ),
    executeSql(historySql("RECHARGE")),
    executeSql(historySql("REFUND")),
    executeSql(historySql("VERIFICATION")),
    executeSql(historySql("EXPERIENCE")),
    executeSql(historySql("PRODUCT_PURCHASE")),
    executeSql(
      `WITH purchased AS (
         SELECT retail_product_id, SUM(unit_count)::bigint AS purchased_count
           FROM public.retail_product_purchase_records
          WHERE ${storeScope('store_id')} AND customer_id = ${sqlText(customerId)}::bigint
            AND record_status = 'APPROVED'
          GROUP BY retail_product_id
       ), gifted AS (
         SELECT gift.retail_product_id, SUM(gift.unit_count)::bigint AS gifted_count
           FROM public.recharge_product_gifts gift
           JOIN public.recharge_records recharge ON recharge.id = gift.recharge_id
          WHERE ${storeScope('gift.store_id')} AND gift.customer_id = ${sqlText(customerId)}::bigint
            AND recharge.recharge_type = 'NEW'
            AND recharge.record_status = 'APPROVED'
          GROUP BY gift.retail_product_id
       ), product_ids AS (
         SELECT retail_product_id FROM purchased
         UNION
         SELECT retail_product_id FROM gifted
       )
       SELECT product.id AS retail_product_id, product.product_name,
              COALESCE(purchased.purchased_count, 0)::bigint AS purchased_count,
              COALESCE(gifted.gifted_count, 0)::bigint AS gifted_count
         FROM product_ids ids
         JOIN public.retail_products product ON product.id = ids.retail_product_id
         LEFT JOIN purchased ON purchased.retail_product_id = ids.retail_product_id
         LEFT JOIN gifted ON gifted.retail_product_id = ids.retail_product_id
        ORDER BY product.product_name, product.product_code, product.id`
    )
  ]);
  const rechargePage = customerHistoryPage(rechargeRows, historyOptions.limit, historyOptions);
  const refundPage = customerHistoryPage(refundRows, historyOptions.limit, historyOptions);
  const verificationPage = customerHistoryPage(verificationRows, historyOptions.limit, historyOptions);
  const experiencePage = customerHistoryPage(experienceRows, historyOptions.limit, historyOptions);
  const productPurchasePage = customerHistoryPage(productPurchaseRows, historyOptions.limit, historyOptions);
  return {
    ok: true,
    permissions: { canUpdatePhoto: databaseBoolean(customer.can_edit_customer), canEditNotes: databaseBoolean(customer.can_edit_customer), canSendMessages: databaseBoolean(customer.can_edit_customer) },
    customer: {
      customerCode: customer.customer_code, customerName: customer.customer_name,
      hasProfilePhoto: Boolean(customer.profile_photo_file_id),
      birthDate: customer.birth_date, notes: customer.notes || "",
      carePlan: customer.care_plan || "", operationSteps: customer.operation_steps || "",
      customerStatus: customer.customer_status,
      customerProcessStatus: customer.customer_process_status,
      totalRechargeCount: Number(customer.gross_recharge_count || 0),
      totalRefundCount: Number(customer.total_refund_count || 0),
      totalVerificationCount: Number(customer.normal_verification_count || 0),
      totalExperienceCount: Number(customer.total_experience_count || 0),
      latestRechargeAt: customer.latest_recharge_at,
      latestVerificationAt: customer.latest_verification_at,
      createdAt: customer.created_at, updatedAt: customer.updated_at,
      storeId: String(customer.created_store_id), storeCode: customer.store_code, storeName: customer.store_name
    },
    balances: balances.map((row) => ({
      productId: String(row.product_id), productCode: row.product_code, productName: row.product_name,
      productStatus: row.product_status,
      totalRechargeCount: Number(row.total_recharge_count || 0),
      totalRefundCount: Number(row.total_refund_count || 0),
      totalVerificationCount: Number(row.total_verification_count || 0),
      frozenCount: Number(row.frozen_count || 0),
      usableCount: Math.max(0, Number(row.remaining_count || 0) - Number(row.frozen_count || 0)),
      remainingCount: Number(row.remaining_count || 0), updatedAt: row.updated_at
    })),
    retailProductSummary: retailProductRows.map((row) => ({
      productId: String(row.retail_product_id), productName: String(row.product_name || ""),
      purchasedCount: Number(row.purchased_count || 0), giftedCount: Number(row.gifted_count || 0)
    })),
    recharges: mapCustomerRecharges(rechargePage.rows),
    refunds: mapCustomerRecharges(refundPage.rows),
    verifications: mapCustomerVerifications(verificationPage.rows),
    experiences: mapCustomerVerifications(experiencePage.rows),
    productPurchases: mapCustomerProductPurchases(productPurchasePage.rows),
    history: {
      recharges: rechargePage.page, refunds: refundPage.page,
      verifications: verificationPage.page, experiences: experiencePage.page,
      productPurchases: productPurchasePage.page
    }
  };
}

function customerMessageOptions(event = {}) {
  const requestedLimit = Number(event.messageLimit);
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 50)
    : 20;
  const cursorCreatedAt = scopedQueryCursorTimestamp(event.cursorCreatedAt, "客户留言游标时间");
  const cursorId = String(event.cursorMessageId || "").trim();
  if (Boolean(cursorCreatedAt) !== Boolean(cursorId)) fail("客户留言游标不完整。", "BAD_REQUEST");
  return {
    limit,
    cursorCreatedAt,
    cursorId: cursorId ? businessQueryDatabaseId(cursorId, "客户留言游标编号") : ""
  };
}

function mapCustomerMessage(row) {
  return {
    id: String(row.id),
    authorName: String(row.author_name_snapshot || ""),
    authorRole: String(row.author_role || ""),
    content: String(row.message_content || ""),
    createdAt: row.created_at
  };
}

async function listCustomerMessages(event) {
  const caller = await activeCustomerProfileCaller();
  const customerCodeValue = customerStatusCode(event);
  const customers = await executeCustomerMessageSql(`SELECT c.id FROM public.customers c
    WHERE c.customer_code = ${sqlText(customerCodeValue)} ${customerLookupReadScope(caller, event)} LIMIT 1`);
  const customer = customers[0];
  if (!customer) fail("未找到有权查看的客户留言。", "CUSTOMER_NOT_FOUND");
  const options = customerMessageOptions(event);
  const cursor = options.cursorCreatedAt
    ? `AND (cm.created_at, cm.id) < (${sqlText(options.cursorCreatedAt)}::timestamptz, ${options.cursorId}::bigint)`
    : "";
  const rows = await executeCustomerMessageSql(
    `SELECT cm.id, cm.author_role, cm.author_name_snapshot,
            cm.message_content, cm.created_at,
            TO_CHAR(cm.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_created_at,
            (SELECT COUNT(*) FROM public.customer_messages total
              WHERE total.customer_id = cm.customer_id) AS total_count
       FROM public.customer_messages cm
      WHERE cm.customer_id = ${sqlText(String(customer.id))}::bigint
        ${cursor}
      ORDER BY cm.created_at DESC, cm.id DESC
      LIMIT ${options.limit + 1}`
  );
  const hasMore = rows.length > options.limit;
  const visibleRows = rows.slice(0, options.limit);
  const last = visibleRows[visibleRows.length - 1];
  return {
    ok: true,
    messages: visibleRows.map(mapCustomerMessage),
    totalCount: Number(rows[0]?.total_count || 0),
    page: {
      hasMore,
      nextCursor: hasMore && last
        ? { createdAt: last.cursor_created_at, id: String(last.id) }
        : null
    }
  };
}

function numericId(value, label) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) fail(`${label}无效`, "BAD_REQUEST");
  return id;
}

function strictDashboardDate(value, label) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) fail(`${label}必须使用 YYYY-MM-DD 格式`, "BAD_REQUEST");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(`${text}T00:00:00.000Z`);
  if (
    year < 1 ||
    !Number.isFinite(parsed.valueOf()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  ) {
    fail(`${label}不是有效日期`, "BAD_REQUEST");
  }
  return text;
}

function dashboardDateRange(event) {
  const rawStart = event.startDate === undefined || event.startDate === null
    ? ""
    : String(event.startDate).trim();
  const rawEnd = event.endDate === undefined || event.endDate === null
    ? ""
    : String(event.endDate).trim();
  const allTime = event.allTime === true;
  if (allTime && (rawStart || rawEnd)) fail("全部时间不能同时指定开始或结束日期", "BAD_REQUEST");
  if (allTime) return { allTime: true };
  if (Boolean(rawStart) !== Boolean(rawEnd)) {
    fail("开始日期和结束日期必须同时提供", "BAD_REQUEST");
  }
  if (!rawStart) return null;

  const startDate = strictDashboardDate(rawStart, "开始日期");
  const endDate = strictDashboardDate(rawEnd, "结束日期");
  const startTime = Date.parse(`${startDate}T00:00:00.000Z`);
  const endTime = Date.parse(`${endDate}T00:00:00.000Z`);
  if (startTime > endTime) fail("开始日期不能晚于结束日期", "BAD_REQUEST");
  const days = Math.floor((endTime - startTime) / 86400000) + 1;
  if (days > 366) fail("统计日期范围最多为 366 天", "BAD_REQUEST");
  return { startDate, endDate, days };
}

function dashboardReadMode(event = {}) {
  const mode = String(event.mode || "overview").trim().toLowerCase();
  if (mode === "overview" || mode === "ranking" || mode === "product-summary") return mode;
  fail("总部看板读取类型无效", "BAD_REQUEST");
}

function strictDashboardPositiveInteger(value, label, fallback, maximum) {
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) fail(`${label}必须是正整数`, "BAD_REQUEST");
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    fail(`${label}必须在 1 到 ${maximum} 之间`, "BAD_REQUEST");
  }
  return parsed;
}

function dashboardRankingRequest(event = {}) {
  const dimension = String(event.dimension || "store").trim().toLowerCase();
  if (!new Set(["store", "teacher"]).has(dimension)) {
    fail("总部看板排名维度无效", "BAD_REQUEST");
  }
  const rankingMetric = String(event.rankingMetric || "recharge").trim().toLowerCase();
  if (!new Set(["recharge", "verification", "experience", "refund"]).has(rankingMetric)) {
    fail("总部看板排名业务类型无效", "BAD_REQUEST");
  }
  const productIdText = String(event.productId || "").trim();
  return {
    dimension,
    rankingMetric,
    productId: productIdText ? numericId(productIdText, "排名项目") : null,
    pageNumber: strictDashboardPositiveInteger(
      event.pageNumber,
      "排名页码",
      1,
      HQ_DASHBOARD_MAX_PAGE_NUMBER
    ),
    pageSize: strictDashboardPositiveInteger(
      event.pageSize,
      "每页数量",
      HQ_DASHBOARD_DEFAULT_PAGE_SIZE,
      HQ_DASHBOARD_MAX_PAGE_SIZE
    )
  };
}

function hqDashboardRankingRequest(event = {}) {
  if (!Object.prototype.hasOwnProperty.call(event, "productIds")) {
    const request = dashboardRankingRequest(event);
    return { ...request, productIds: request.productId ? [String(request.productId)] : [] };
  }
  if (!Array.isArray(event.productIds) || event.productIds.length > 500) {
    fail("排名项目须为最多 500 项的列表", "BAD_REQUEST");
  }
  const productIds = [...new Set(event.productIds.map((value) => {
    if (!["string", "number"].includes(typeof value) || !/^[1-9]\d*$/.test(String(value))) {
      fail("排名项目无效", "BAD_REQUEST");
    }
    return String(numericId(value, "排名项目"));
  }))].sort((a, b) => Number(a) - Number(b));
  const legacyId = String(event.productId || "").trim();
  if (legacyId && (productIds.length !== 1 || String(numericId(legacyId, "排名项目")) !== productIds[0])) {
    fail("排名项目范围不一致", "BAD_REQUEST");
  }
  return {
    ...dashboardRankingRequest({ ...event, productId: productIds.length === 1 ? productIds[0] : "" }),
    productIds
  };
}

function dashboardProductSummaryRequest(event = {}) {
  return {
    pageNumber: strictDashboardPositiveInteger(
      event.pageNumber,
      "项目汇总页码",
      1,
      HQ_DASHBOARD_MAX_PAGE_NUMBER
    ),
    pageSize: strictDashboardPositiveInteger(
      event.pageSize,
      "项目汇总每页条数",
      10,
      HQ_DASHBOARD_MAX_PAGE_SIZE
    )
  };
}

function hqDashboardDateSql(requestedRange) {
  if (requestedRange?.allTime === true) {
    return {
      startDateSql: `(COALESCE(
        (SELECT MIN(source.first_date)
           FROM (
             SELECT MIN((submitted_at AT TIME ZONE 'Asia/Shanghai')::date) AS first_date
               FROM public.recharge_records
              WHERE ${storeScope('store_id')} AND record_status = 'APPROVED' AND recharge_type IN ('NEW', 'REFUND')
             UNION ALL
             SELECT MIN((submitted_at AT TIME ZONE 'Asia/Shanghai')::date) AS first_date
               FROM public.verification_records
              WHERE ${storeScope('store_id')} AND record_status = 'APPROVED' AND verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE')
           ) source),
        (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date))`,
      endDateSql: "(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date"
    };
  }
  return {
    startDateSql: requestedRange
      ? `${sqlText(requestedRange.startDate)}::date`
      : "(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date",
    endDateSql: requestedRange
      ? `${sqlText(requestedRange.endDate)}::date`
      : "(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date"
  };
}

function hqBusinessEventsCte(startDateSql, endDateSql, productId = null, productIds = []) {
  const productIdSql = productId ? `${productId}::bigint` : "NULL::bigint";
  const productSetSql = productIds.length ? productIds.map((id) => `${numericId(id, "排名项目")}::bigint`).join(", ") : "";
  return `WITH date_bounds AS (
    SELECT ${startDateSql} AS start_date,
           ${endDateSql} AS end_date
  ), bounds AS (
    SELECT start_date,
           end_date,
           start_date::timestamp AT TIME ZONE 'Asia/Shanghai' AS start_at,
           (end_date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai' AS end_at
      FROM date_bounds
  ), business_events AS (
    SELECT r.store_id,
           r.product_id,
           CASE
             WHEN submitter.role_code = 'store'
              AND r.recharge_type IN ('NEW', 'REFUND') THEN r.teacher_id
             WHEN submitter.role_code = 'teacher'
              AND submitting_teacher.id = r.teacher_id
              AND r.recharge_type IN ('NEW', 'REFUND') THEN r.teacher_id
             ELSE NULL::bigint
           END AS teacher_id,
           CASE WHEN r.recharge_type = 'NEW' THEN r.unit_count::bigint ELSE 0::bigint END AS recharge_count,
           0::bigint AS verification_count,
           0::bigint AS experience_count,
           CASE WHEN r.recharge_type = 'REFUND' THEN r.unit_count::bigint ELSE 0::bigint END AS refund_count
      FROM public.recharge_records r
     CROSS JOIN bounds b
      LEFT JOIN public.staff_accounts submitter
        ON submitter.id = r.submitted_by_account_id
      LEFT JOIN public.teachers submitting_teacher
        ON submitting_teacher.staff_account_id = submitter.id
     WHERE ${storeScope('r.store_id')} AND r.record_status = 'APPROVED'
       AND r.recharge_type IN ('NEW', 'REFUND')
       AND ${productSetSql ? `r.product_id IN (${productSetSql})` : `(${productIdSql} IS NULL OR r.product_id = ${productIdSql})`}
       AND r.submitted_at >= b.start_at
       AND r.submitted_at < b.end_at
    UNION ALL
    SELECT v.store_id,
           v.product_id,
           CASE
             WHEN submitter.role_code = 'store'
              AND v.verification_type IN ('NORMAL', 'SUPPLEMENT') THEN v.teacher_id
             WHEN submitter.role_code = 'teacher'
              AND submitting_teacher.id = v.teacher_id
              AND v.verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE') THEN v.teacher_id
             ELSE NULL::bigint
           END AS teacher_id,
           0::bigint AS recharge_count,
           CASE WHEN v.verification_type IN ('NORMAL', 'SUPPLEMENT') THEN v.unit_count::bigint ELSE 0::bigint END AS verification_count,
           CASE WHEN v.verification_type = 'EXPERIENCE' THEN v.unit_count::bigint ELSE 0::bigint END AS experience_count,
           0::bigint AS refund_count
      FROM public.verification_records v
     CROSS JOIN bounds b
      LEFT JOIN public.staff_accounts submitter
        ON submitter.id = v.submitted_by_account_id
      LEFT JOIN public.teachers submitting_teacher
        ON submitting_teacher.staff_account_id = submitter.id
     WHERE ${storeScope('v.store_id')} AND v.record_status = 'APPROVED'
       AND v.verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE')
       AND ${productSetSql ? `v.product_id IN (${productSetSql})` : `(${productIdSql} IS NULL OR v.product_id = ${productIdSql})`}
       AND v.submitted_at >= b.start_at
       AND v.submitted_at < b.end_at
  )`;
}

function hqDashboardRankingProjection(dimension) {
  if (dimension === "store") {
    return `SELECT s.id AS entity_id,
                   COALESCE(s.store_code::text, '') AS entity_code,
                   COALESCE(s.store_name::text, '') AS entity_name,
                   COALESCE(SUM(event.recharge_count), 0)::bigint AS recharge_count,
                   COALESCE(SUM(event.verification_count), 0)::bigint AS verification_count,
                   COALESCE(SUM(event.experience_count), 0)::bigint AS experience_count,
                   COALESCE(SUM(event.refund_count), 0)::bigint AS refund_count
              FROM public.stores s
         LEFT JOIN business_events event ON event.store_id = s.id
            WHERE ${storeScope('s.id')} AND (s.store_status = 'ACTIVE' OR event.store_id IS NOT NULL)
             GROUP BY s.id, s.store_code, s.store_name`;
  }
  if (dimension === "project") {
    return `SELECT event.product_id AS entity_id,
                   COALESCE(product.product_code::text, '') AS entity_code,
                   COALESCE(product.product_name::text, '') AS entity_name,
                   COALESCE(SUM(event.recharge_count), 0)::bigint AS recharge_count,
                   COALESCE(SUM(event.verification_count), 0)::bigint AS verification_count,
                   COALESCE(SUM(event.experience_count), 0)::bigint AS experience_count,
                   COALESCE(SUM(event.refund_count), 0)::bigint AS refund_count
              FROM business_events event
         LEFT JOIN public.products product ON product.id = event.product_id
             GROUP BY event.product_id, product.product_code, product.product_name`;
  }
  if (dimension === "teacher") {
    return `SELECT teacher.id AS entity_id,
                   COALESCE(teacher.teacher_code::text, '') AS entity_code,
                   COALESCE(teacher.teacher_name::text, '') AS entity_name,
                   COALESCE(SUM(event.recharge_count), 0)::bigint AS recharge_count,
                   COALESCE(SUM(event.verification_count), 0)::bigint AS verification_count,
                   COALESCE(SUM(event.experience_count), 0)::bigint AS experience_count,
                   COALESCE(SUM(event.refund_count), 0)::bigint AS refund_count
              FROM public.teachers teacher
         LEFT JOIN business_events event ON event.teacher_id = teacher.id
             WHERE event.teacher_id IS NOT NULL
             GROUP BY teacher.id, teacher.teacher_code, teacher.teacher_name
             UNION ALL
            SELECT 0::bigint AS entity_id,
                   'UNASSIGNED'::text AS entity_code,
                   '未指定老师'::text AS entity_name,
                   COALESCE(SUM(event.recharge_count), 0)::bigint AS recharge_count,
                   COALESCE(SUM(event.verification_count), 0)::bigint AS verification_count,
                   COALESCE(SUM(event.experience_count), 0)::bigint AS experience_count,
                   COALESCE(SUM(event.refund_count), 0)::bigint AS refund_count
              FROM business_events event
             WHERE event.teacher_id IS NULL
            HAVING COALESCE(SUM(
                     event.recharge_count
                   + event.verification_count
                   + event.experience_count
                   + event.refund_count
                   ), 0) > 0`;
  }
  fail("总部看板排名维度无效", "BAD_REQUEST");
}

function hqDashboardRow(row) {
  return {
    entityId: row.entity_id === null || row.entity_id === undefined ? "" : String(row.entity_id),
    entityCode: String(row.entity_code || ""),
    entityName: String(row.entity_name || ""),
    recharge: Number(row.recharge_count || 0),
    verification: Number(row.verification_count || 0),
    experience: Number(row.experience_count || 0),
    refund: Number(row.refund_count || 0)
  };
}

function hqDashboardRangeFromTotal(totalRow) {
  return {
    startDate: String(totalRow.start_date),
    endDate: String(totalRow.end_date),
    days: Number(totalRow.range_days),
    timeZone: "Asia/Shanghai"
  };
}

function hqDashboardRankingMetricColumn(metric) {
  return {
    recharge: "recharge_count",
    verification: "verification_count",
    experience: "experience_count",
    refund: "refund_count"
  }[metric] || "recharge_count";
}

function reviewOrderTeacherAttributionCondition(alias, recordType) {
  const recharge = recordType === "RECHARGE";
  const storeTypeCondition = recharge
    ? `${alias}.recharge_type IN ('NEW', 'REFUND')`
    : `${alias}.verification_type IN ('NORMAL', 'SUPPLEMENT')`;
  const teacherTypeCondition = recharge
    ? `${alias}.recharge_type IN ('NEW', 'REFUND')`
    : `${alias}.verification_type IN ('NORMAL', 'SUPPLEMENT', 'EXPERIENCE')`;
  return `EXISTS (
    SELECT 1
      FROM public.staff_accounts attribution_submitter
 LEFT JOIN public.teachers attribution_submitter_teacher
        ON attribution_submitter_teacher.staff_account_id = attribution_submitter.id
     WHERE attribution_submitter.id = ${alias}.submitted_by_account_id
       AND (
         (attribution_submitter.role_code = 'store' AND ${storeTypeCondition})
         OR (
           attribution_submitter.role_code = 'teacher'
           AND attribution_submitter_teacher.id = ${alias}.teacher_id
           AND ${teacherTypeCondition}
         )
       )
  )`;
}

function reviewFilterSql(event, alias, recordCodeExpression, statusExpression, typeExpression) {
  const clauses = [storeScope(`${alias}.store_id`)];
  const recordId = String(event.recordId || "").trim();
  const recordCode = String(event.recordCode || "").trim().toUpperCase();
  const storeId = String(event.storeId || "").trim();
  const status = String(event.status || "").trim().toUpperCase();
  const applicationType = String(event.applicationType || "").trim().toUpperCase();
  if (recordId) clauses.push(`${alias}.id = ${numericId(recordId, "工单编号")}`);
  if (recordCode) {
    if (!/^[A-Z0-9_-]{2,40}$/.test(recordCode)) fail("工单编号格式不正确", "BAD_REQUEST");
    clauses.push(`UPPER(${recordCodeExpression}) = ${sqlText(recordCode)}`);
  }
  if (storeId) clauses.push(`${alias}.store_id = ${numericId(storeId, "门店编号")}`);
  if (["PENDING", "APPROVED", "REJECTED"].includes(status)) clauses.push(`${statusExpression} = ${sqlText(status)}`);
  if (applicationType) clauses.push(`${typeExpression} = ${sqlText(applicationType)}`);
  return clauses.length ? `AND ${clauses.join(" AND ")}` : "";
}

async function listReviewOrders(caller, event) {
  const exactLookup = Boolean(String(event.recordId || "").trim() || String(event.recordCode || "").trim());
  const storeReader = caller.profile?.role === "store";
  if (storeReader) {
    requireStore(caller);
    if (!exactLookup) fail("门店只能按精确工单编号读取本门店工单", "FORBIDDEN");
  } else {
    requireReviewer(caller);
  }
  const recordType = String(event.recordType || "").trim().toUpperCase();
  if (!["RECHARGE", "VERIFICATION"].includes(recordType)) fail("不支持的审核工单类型", "BAD_REQUEST");
  const scopedEvent = storeReader ? { ...event, storeId: caller.profile.storeId } : event;
  const reviewListEvent = scopedEvent;
  const paged = event.paged === true && !exactLookup && !storeReader;
  const requestedLimit = Number(event.limit);
  const limit = storeReader ? 1 : paged
    ? Math.min(Math.max(Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 20, 1), 100)
    : Math.min(Math.max(Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 200, 1), 500);

  // Cursor pagination remains available to existing callers. The review
  // workbenches use pageNumber so an HQ reviewer can jump to any valid page
  // without first loading every prior page in the browser.
  const pageNumberValue = event.pageNumber;
  const hasPageNumber = pageNumberValue !== undefined && pageNumberValue !== null && String(pageNumberValue).trim() !== "";
  let requestedPageNumber = 1;
  if (hasPageNumber) {
    requestedPageNumber = Number(pageNumberValue);
    if (!Number.isSafeInteger(requestedPageNumber) || requestedPageNumber < 1 || requestedPageNumber > 10000) {
      fail("审核列表页码必须是 1 到 10000 之间的整数", "BAD_REQUEST");
    }
    if (!paged) fail("只有按条件读取的总部审核列表可以使用页码", "BAD_REQUEST");
  }

  const cursorApplicationTime = String(event.cursorApplicationTime || "").trim();
  const cursorIdValue = String(event.cursorId || "").trim();
  const hasCursor = Boolean(cursorApplicationTime || cursorIdValue || event.cursorPending !== undefined);
  if (hasCursor && hasPageNumber) fail("审核列表不能同时使用页码与游标", "BAD_REQUEST");
  if (hasCursor && (!paged || !cursorApplicationTime || !cursorIdValue || typeof event.cursorPending !== "boolean")) {
    fail("审核列表游标不完整", "BAD_REQUEST");
  }
  if (cursorApplicationTime && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(cursorApplicationTime)) {
    fail("审核列表游标时间无效", "BAD_REQUEST");
  }
  if (cursorApplicationTime) {
    const parsedCursorTime = new Date(cursorApplicationTime);
    if (Number.isNaN(parsedCursorTime.getTime())
      || parsedCursorTime.toISOString().slice(0, 19) !== cursorApplicationTime.slice(0, 19)) {
      fail("审核列表游标时间无效", "BAD_REQUEST");
    }
  }
  const cursorId = cursorIdValue ? numericId(cursorIdValue, "审核列表游标编号") : "";
  const pageOffsetPagination = paged && hasPageNumber;
  const sqlLimit = paged && !pageOffsetPagination ? limit + 1 : limit;
  const rechargeProductGiftSelect = recordType === "RECHARGE" && exactLookup && await hasRechargeProductGiftSchema()
    ? `(SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT(
           'id', gift.id,
           'retailProductId', gift.retail_product_id,
           'productCode', gift.product_code_snapshot,
           'productName', gift.product_name_snapshot,
           'unitCount', gift.unit_count,
           'displayOrder', gift.display_order
         ) ORDER BY gift.display_order, gift.id), '[]'::jsonb)
          FROM public.recharge_product_gifts gift
         WHERE gift.recharge_id = r.id)`
    : `'[]'::jsonb`;
  let sql;
  let pageSql = "";
  let countSql = "";
  if (recordType === "RECHARGE") {
    const statusExpression = exactLookup ? "CASE WHEN r.void_request_status <> 'NONE' THEN r.void_request_status ELSE r.record_status END" : "r.record_status";
    const typeExpression = exactLookup ? "CASE WHEN r.void_request_status <> 'NONE' THEN 'VOID' ELSE r.recharge_type END" : "r.recharge_type";
    const timeExpression = exactLookup ? "CASE WHEN r.void_request_status <> 'NONE' THEN r.void_requested_at ELSE r.submitted_at END" : "r.submitted_at";
    const cursorClause = hasCursor
      ? `AND ((${statusExpression} = 'PENDING')::int, ${timeExpression}, r.id) < (${event.cursorPending ? 1 : 0}, ${sqlText(cursorApplicationTime)}::timestamptz, ${cursorId}::bigint)`
      : "";
    const fromSql = `FROM public.recharge_records r
             JOIN public.stores s ON s.id = r.store_id
             JOIN public.customers c ON c.id = r.customer_id
             JOIN public.products p ON p.id = r.product_id
        LEFT JOIN public.teachers t
               ON t.id = r.teacher_id
              AND ${reviewOrderTeacherAttributionCondition("r", "RECHARGE")}`;
    const whereSql = `WHERE r.parent_recharge_id IS NULL AND ${exactLookup ? "TRUE" : "r.recharge_type IN ('NEW', 'REFUND')"}
              ${reviewFilterSql(reviewListEvent, "r", "r.recharge_code", statusExpression, typeExpression)}
              ${cursorClause}`;
    sql = `SELECT r.id, r.recharge_code AS record_code, 'RECHARGE'::text AS record_type,
                  ${typeExpression} AS application_type,
                  ${statusExpression} AS application_status,
                  ${timeExpression} AS application_time,
                  TO_CHAR(${timeExpression} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_application_time,
                  r.record_status AS original_status, r.recharge_type AS original_type,
                  COALESCE(r.order_units,r.unit_count) AS unit_count, r.order_items, r.balance_before_count, r.balance_after_count,
                  r.message AS initial_store_note, r.review_note AS initial_review_note,
                  r.submitted_at AS original_submitted_at, r.reviewed_at AS original_reviewed_at,
                  r.void_request_status, r.void_request_note, r.void_requested_at,
                  r.void_review_note, r.void_reviewed_at,
                  s.id AS store_id, s.store_code, s.store_name,
                  s.province AS store_province, s.city AS store_city,
                  s.district AS store_district, s.address_detail AS store_address_detail,
                  c.id AS customer_id, c.customer_code, c.customer_name,
                  p.id AS product_id, p.product_code, COALESCE(r.order_summary,p.product_name) AS product_name,
                  t.id AS teacher_id, t.teacher_code, t.teacher_name,
                  ${rechargeProductGiftSelect} AS product_gifts
             ${fromSql}
             ${whereSql}
         ORDER BY (${statusExpression} = 'PENDING') DESC, ${timeExpression} DESC, r.id DESC`;
    countSql = `SELECT COUNT(*) AS total FROM public.recharge_records r ${whereSql}`;
    pageSql = `WITH page_records AS (
      SELECT r.id
        FROM public.recharge_records r
        ${whereSql}
       ORDER BY (${statusExpression} = 'PENDING') DESC, ${timeExpression} DESC, r.id DESC
       LIMIT ${limit} OFFSET __PAGE_OFFSET__
    )
    ${sql.replace(
      "FROM public.recharge_records r",
      "FROM page_records page_record JOIN public.recharge_records r ON r.id = page_record.id"
    )}`;
  } else {
    const statusExpression = "v.record_status";
    const typeExpression = "v.verification_type";
    const timeExpression = "v.submitted_at";
    const cursorClause = hasCursor
      ? `AND ((${statusExpression} = 'PENDING')::int, ${timeExpression}, v.id) < (${event.cursorPending ? 1 : 0}, ${sqlText(cursorApplicationTime)}::timestamptz, ${cursorId}::bigint)`
      : "";
    const fromSql = `FROM public.verification_records v
             JOIN public.stores s ON s.id = v.store_id
             JOIN public.customers c ON c.id = v.customer_id
             JOIN public.products p ON p.id = v.product_id
        LEFT JOIN public.teachers t
               ON t.id = v.teacher_id
              AND ${reviewOrderTeacherAttributionCondition("v", "VERIFICATION")}`;
    const whereSql = `WHERE ${exactLookup && event.detailRead === true ? "TRUE" : "v.verification_type = 'SUPPLEMENT' AND v.void_request_status = 'NONE'"}
              ${reviewFilterSql(scopedEvent, "v", "v.verification_code", statusExpression, typeExpression)}
              ${cursorClause}`;
    sql = `SELECT v.id, v.verification_code AS record_code, 'VERIFICATION'::text AS record_type,
                  ${typeExpression} AS application_type,
                  ${statusExpression} AS application_status,
                  ${timeExpression} AS application_time,
                  TO_CHAR(${timeExpression} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_application_time,
                  v.record_status AS original_status, v.verification_type AS original_type,
                  v.unit_count, v.message AS initial_store_note, v.review_note AS initial_review_note,
                  v.supplement_note, v.submitted_at AS original_submitted_at,
                  v.reviewed_at AS original_reviewed_at,
                  v.void_request_status, v.void_request_note, v.void_requested_at,
                  v.void_review_note, v.void_reviewed_at,
                  s.id AS store_id, s.store_code, s.store_name,
                  s.province AS store_province, s.city AS store_city,
                  s.district AS store_district, s.address_detail AS store_address_detail,
                  c.id AS customer_id, c.customer_code, c.customer_name,
                  p.id AS product_id, p.product_code, p.product_name,
                  t.id AS teacher_id, t.teacher_code, t.teacher_name
             ${fromSql}
             ${whereSql}
         ORDER BY (${statusExpression} = 'PENDING') DESC, ${timeExpression} DESC, v.id DESC`;
    countSql = `SELECT COUNT(*) AS total FROM public.verification_records v ${whereSql}`;
    pageSql = `WITH page_records AS (
      SELECT v.id
        FROM public.verification_records v
        ${whereSql}
       ORDER BY (${statusExpression} = 'PENDING') DESC, ${timeExpression} DESC, v.id DESC
       LIMIT ${limit} OFFSET __PAGE_OFFSET__
    )
    ${sql.replace(
      "FROM public.verification_records v",
      "FROM page_records page_record JOIN public.verification_records v ON v.id = page_record.id"
    )}`;
  }
  try {
    if (pageOffsetPagination) {
      const countRows = await executeSql(countSql);
      const total = Number(countRows?.[0]?.total || 0);
      if (!Number.isSafeInteger(total) || total < 0) fail("审核列表总数读取失败", "DATABASE_ERROR");
      const totalPages = Math.max(1, Math.ceil(total / limit));
      // The data can change between a page jump and this count. Clamp a stale
      // page number to the final page instead of rendering an empty workbench.
      const pageNumber = Math.min(requestedPageNumber, totalPages);
      const pageOffset = (pageNumber - 1) * limit;
      const orders = await executeSql(pageSql.replace("__PAGE_OFFSET__", String(pageOffset)));
      const stores = pageNumber === 1
        ? await executeSql(`SELECT id AS store_id, store_code, store_name FROM public.stores WHERE ${storeScope("id")} ORDER BY store_name, store_code, id`)
        : [];
      return {
        orders,
        total,
        pageNumber,
        pageSize: limit,
        totalPages,
        hasMore: pageNumber < totalPages,
        nextCursor: null,
        stores
      };
    }

    const rows = await executeSql(`${sql} LIMIT ${sqlLimit}`);
    if (!paged) return rows;
    const hasMore = rows.length > limit;
    const orders = rows.slice(0, limit);
    const last = orders[orders.length - 1];
    const stores = !hasCursor
      ? await executeSql(`SELECT id AS store_id, store_code, store_name FROM public.stores WHERE ${storeScope("id")} ORDER BY store_name, store_code, id`)
      : [];
    return {
      orders,
      hasMore,
      nextCursor: hasMore && last ? {
        pending: String(last.application_status || "").toUpperCase() === "PENDING",
        applicationTime: last.cursor_application_time,
        id: String(last.id)
      } : null,
      stores
    };
  } catch (error) {
    asDatabaseError(error, "读取审核工单");
  }
}

async function listRetailProductPurchaseReviews(caller, event = {}, ownStoreQuery = false) {
  // The store-only route is selected internally, never from event flags.
  const storeReader = ownStoreQuery === true;
  if (storeReader) {
    if (caller.profile?.role !== "store" || !caller.profile?.storeId) fail("仅已绑定门店的门店账号可以查询本店产品", "FORBIDDEN");
    const requestedStore = String(event.storeId || "").trim();
    if (requestedStore && numericId(requestedStore, "门店编号") !== numericId(caller.profile.storeId, "门店编号")) fail("只能查询本门店产品记录", "FORBIDDEN");
  } else requireReviewer(caller);
  await requireRetailProductPurchaseSchema();
  if (!await hasRechargeProductGiftSchema()) {
    fail("充值产品赠送数据库尚未启用，请先执行迁移 061。", "DATABASE_SCHEMA_MISSING");
  }
  const requestedSourceType = String(event.sourceType || "").trim().toUpperCase();
  if (requestedSourceType && !["PURCHASE", "GIFT"].includes(requestedSourceType)) fail("产品来源无效", "BAD_REQUEST");
  const purchaseCode = String(event.purchaseCode || "").trim().toUpperCase();
  if (purchaseCode && !/^PP\d{14}$/.test(purchaseCode)) fail("请输入完整产品购买单号", "BAD_REQUEST");
  const recordCode = String(event.recordCode || purchaseCode || "").trim().toUpperCase();
  if (recordCode && !/^(?:PP\d{14}|RC\d{12})$/.test(recordCode)) fail("请输入完整产品工单号", "BAD_REQUEST");
  const exactLookup = Boolean(recordCode);
  const hasStatusFilter = Object.prototype.hasOwnProperty.call(event, "status");
  const status = String(hasStatusFilter ? event.status : exactLookup ? "" : "PENDING").trim().toUpperCase();
  if (status && !["PENDING", "APPROVED", "REJECTED"].includes(status)) fail("审核状态无效", "BAD_REQUEST");
  const sourceType = purchaseCode ? "PURCHASE"
    : recordCode.startsWith("PP") ? "PURCHASE"
      : recordCode.startsWith("RC") ? "GIFT"
        : requestedSourceType;
  const storeText = String(event.storeId || "").trim();
  const storeId = storeReader ? numericId(caller.profile.storeId, "门店编号") : storeText ? numericId(storeText, "门店编号") : "";
  const productText = String(event.retailProductId || event.productId || "").trim();
  const retailProductId = productText ? numericId(productText, "产品编号") : "";
  const customerName = String(event.customerName || "").trim();
  if (customerName.length > 100) fail("客户姓名查询不能超过 100 个字符", "BAD_REQUEST");
  const birthDateText = String(event.birthDate || "").trim();
  const birthDate = birthDateText ? strictDashboardDate(birthDateText, "客户生日") : "";
  const startText = String(event.startDate || "").trim();
  const endText = String(event.endDate || "").trim();
  if (Boolean(startText) !== Boolean(endText)) fail("开始日期和结束日期必须同时提供", "BAD_REQUEST");
  const startDate = startText ? strictDashboardDate(startText, "开始日期") : "";
  const endDate = endText ? strictDashboardDate(endText, "结束日期") : "";
  if (startDate && startDate > endDate) fail("开始日期不能晚于结束日期", "BAD_REQUEST");
  const requestedLimit = Number(event.limit);
  const limit = Math.min(Math.max(Number.isFinite(requestedLimit) ? Math.trunc(requestedLimit) : 20, 1), 100);
  const requestedPage = Number(event.pageNumber);
  const pageNumber = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const buildBranchWhere = (branch, includeStatus) => {
    const isPurchase = branch === "PURCHASE";
    const recordAlias = isPurchase ? "purchase" : "recharge";
    const lineAlias = isPurchase ? "purchase" : "gift";
    const codeColumn = isPurchase ? "purchase_code" : "recharge_code";
    const clauses = [storeScope(`${lineAlias}.store_id`)];
    if (!isPurchase) clauses.push("recharge.recharge_type = 'NEW'");
    if (includeStatus && status) clauses.push(`${recordAlias}.record_status = ${sqlText(status)}`);
    if (recordCode) clauses.push(`${recordAlias}.${codeColumn} = ${sqlText(recordCode)}`);
    if (storeId) clauses.push(`${lineAlias}.store_id = ${storeId}`);
    if (retailProductId) clauses.push(`${lineAlias}.retail_product_id = ${retailProductId}`);
    if (customerName || birthDate) {
      const customerClauses = [`filtered_customer.id = ${lineAlias}.customer_id`];
      if (customerName) customerClauses.push(`filtered_customer.customer_name ILIKE '%' || ${sqlText(customerName)} || '%'`);
      if (birthDate) customerClauses.push(`filtered_customer.birth_date = ${sqlText(birthDate)}::date`);
      clauses.push(`EXISTS (
        SELECT 1
          FROM public.customers filtered_customer
         WHERE ${customerClauses.join(" AND ")}
      )`);
    }
    if (startDate) {
      clauses.push(`${recordAlias}.submitted_at >= (${sqlText(startDate)}::date::timestamp AT TIME ZONE 'Asia/Shanghai')`);
      clauses.push(`${recordAlias}.submitted_at < ((${sqlText(endDate)}::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')`);
    }
    return clauses.join(" AND ");
  };
  const buildSourceSql = (includeStatus = true) => {
    const branches = [];
    if (!sourceType || sourceType === "PURCHASE") {
      branches.push(`SELECT purchase.id AS source_line_id, purchase.id AS record_id,
             purchase.purchase_code AS record_code, 'PURCHASE'::text AS source_type,
             purchase.unit_count, purchase.record_status, purchase.message, purchase.review_note,
             purchase.submitted_at, purchase.reviewed_at,
             purchase.store_id, purchase.customer_id, purchase.retail_product_id, purchase.teacher_id,
             purchase.product_code_snapshot, purchase.product_name_snapshot,
             purchase.submitted_by_account_id, purchase.reviewed_by_account_id
        FROM public.retail_product_purchase_records purchase
       WHERE ${buildBranchWhere("PURCHASE", includeStatus)}`);
    }
    if (!sourceType || sourceType === "GIFT") {
      branches.push(`SELECT gift.id AS source_line_id, recharge.id AS record_id,
             recharge.recharge_code AS record_code, 'GIFT'::text AS source_type,
             gift.unit_count, recharge.record_status, recharge.message, recharge.review_note,
             recharge.submitted_at, recharge.reviewed_at,
             gift.store_id, gift.customer_id, gift.retail_product_id, gift.teacher_id,
             gift.product_code_snapshot, gift.product_name_snapshot,
             recharge.submitted_by_account_id, recharge.reviewed_by_account_id
        FROM public.recharge_product_gifts gift
        JOIN public.recharge_records recharge ON recharge.id = gift.recharge_id
       WHERE ${buildBranchWhere("GIFT", includeStatus)}`);
    }
    return `WITH product_entries AS (${branches.join("\n    UNION ALL\n    ")})`;
  };
  const sourceSql = buildSourceSql(true);
  if (event.exportAll === true) {
    const orders = await executeSql(`${sourceSql}, bounded_entries AS (
      SELECT * FROM product_entries ORDER BY (record_status = 'PENDING') DESC,
        submitted_at DESC, source_type, source_line_id DESC LIMIT 1001
    ) SELECT entry.record_id AS id, entry.source_line_id, entry.source_type,
        entry.record_code, entry.unit_count, entry.record_status, entry.submitted_at,
        store.store_name, customer.customer_name, customer.birth_date,
        entry.product_name_snapshot, teacher.teacher_name
      FROM bounded_entries entry
      JOIN public.stores store ON store.id = entry.store_id
      JOIN public.customers customer ON customer.id = entry.customer_id
      LEFT JOIN public.teachers teacher ON teacher.id = entry.teacher_id
      ORDER BY (entry.record_status = 'PENDING') DESC, entry.submitted_at DESC,
        entry.source_type, entry.source_line_id DESC`);
    if (orders.length > 1000) fail("匹配结果超过1000条，请缩小查询范围后导出。", "EXPORT_LIMIT_EXCEEDED");
    return { exportAll: true, total: orders.length, orders };
  }
  const countRows = await executeSql(
    `${sourceSql}
     SELECT COUNT(*)::bigint AS total
       FROM product_entries`
  );
  const total = Number(countRows?.[0]?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.min(pageNumber, totalPages);
  const rows = await executeSql(
    `${sourceSql},
     page_entries AS (
       SELECT entry.*
         FROM product_entries entry
        ORDER BY (entry.record_status = 'PENDING') DESC, entry.submitted_at DESC,
                 entry.source_type, entry.source_line_id DESC
        LIMIT ${limit} OFFSET ${(currentPage - 1) * limit}
     )
     SELECT entry.record_id AS id, entry.source_line_id, entry.record_id, entry.record_code,
            CASE WHEN entry.source_type = 'PURCHASE' THEN entry.record_code ELSE '' END AS purchase_code,
            entry.source_type, entry.unit_count,
            entry.record_status, entry.message, entry.review_note,
            entry.submitted_at, entry.reviewed_at,
            store.id AS store_id, store.store_code, store.store_name,
            customer.customer_code, customer.customer_name, customer.birth_date,
            entry.retail_product_id, entry.product_code_snapshot, entry.product_name_snapshot,
            teacher.id AS teacher_id, teacher.teacher_code, teacher.teacher_name,
            submitter.staff_name AS submitted_by_name,
            reviewer.staff_name AS reviewed_by_name
       FROM page_entries entry
       JOIN public.stores store ON store.id = entry.store_id
       JOIN public.customers customer ON customer.id = entry.customer_id
       LEFT JOIN public.teachers teacher ON teacher.id = entry.teacher_id
       JOIN public.staff_accounts submitter ON submitter.id = entry.submitted_by_account_id
       LEFT JOIN public.staff_accounts reviewer ON reviewer.id = entry.reviewed_by_account_id
      ORDER BY (entry.record_status = 'PENDING') DESC, entry.submitted_at DESC,
               entry.source_type, entry.source_line_id DESC`
  );
  const summarySourceSql = buildSourceSql(false);
  const [stores, products, summaryRows] = await Promise.all([
    executeSql(`SELECT id AS store_id, store_code, store_name FROM public.stores WHERE ${storeScope('id')} ORDER BY store_name, store_code, id`),
    executeSql(
      `SELECT id AS product_id, product_code, product_name, product_status
         FROM public.retail_products
        ORDER BY (product_status = 'ACTIVE') DESC, product_name, product_code, id`
    ),
    executeSql(
      `${summarySourceSql}
       SELECT COUNT(*)::bigint AS total,
              COUNT(*) FILTER (WHERE entry.source_type = 'PURCHASE')::bigint AS purchase,
              COUNT(*) FILTER (WHERE entry.source_type = 'GIFT')::bigint AS gift,
              COUNT(*) FILTER (WHERE entry.record_status = 'PENDING')::bigint AS pending,
              COUNT(*) FILTER (WHERE entry.record_status = 'APPROVED')::bigint AS approved,
              COUNT(*) FILTER (WHERE entry.record_status = 'REJECTED')::bigint AS rejected
         FROM product_entries entry`
    )
  ]);
  const summary = summaryRows?.[0] || {};
  return {
    orders: rows, total, pageNumber: currentPage, pageSize: limit, totalPages, stores,
    products: (products || []).map((product) => ({
      productId: String(product.product_id || ""),
      productCode: String(product.product_code || ""),
      productName: String(product.product_name || ""),
      productStatus: String(product.product_status || "")
    })),
    summary: {
      total: Number(summary.total || 0), pending: Number(summary.pending || 0),
      approved: Number(summary.approved || 0), rejected: Number(summary.rejected || 0),
      purchase: Number(summary.purchase || 0), gift: Number(summary.gift || 0)
    }
  };
}

function sqlId(value, label = "记录") {
  const text = String(value ?? "").trim();
  if (!/^\d+$/.test(text) || text === "0") fail(`${label}编号无效。`, "INVALID_ID");
  return text;
}

function numberScore(value, label) {
  const score = Number(value);
  if (!Number.isInteger(score) || score < 1 || score > 5) {
    fail(`${label}必须选择 1 至 5 星。`, "INVALID_SCORE");
  }
  return score;
}

function pageNumber(value, fallback = 1) {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500000) {
    fail("页码无效。", "INVALID_PAGE");
  }
  return parsed;
}

function pageSize(value, fallback = 20) {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
    fail("每页数量必须在 1 至 100 之间。", "INVALID_PAGE_SIZE");
  }
  return parsed;
}

function dateOnly(value, label) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) fail(`${label}格式无效。`, "INVALID_DATE");
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    fail(`${label}无效。`, "INVALID_DATE");
  }
  return text;
}

function ratingDateRange(event) {
  const startRaw = String(event.startDate || "").trim();
  const endRaw = String(event.endDate || "").trim();
  if (!startRaw && !endRaw) return null;
  if (!startRaw || !endRaw) fail("开始日期和结束日期必须同时填写。", "INVALID_DATE_RANGE");
  const startDate = dateOnly(startRaw, "开始日期");
  const endDate = dateOnly(endRaw, "结束日期");
  if (startDate > endDate) fail("开始日期不能晚于结束日期。", "INVALID_DATE_RANGE");
  const days = Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000);
  if (days > 366) fail("自定义时间范围不能超过 366 天。", "DATE_RANGE_TOO_LARGE");
  return { startDate, endDate };
}

function ratingScores(value) {
  if (value === undefined || value === null || value === "") return [0, 1, 2, 3, 4, 5];
  const source = Array.isArray(value) ? value : String(value ?? "").split(",");
  const scores = [...new Set(source.map((item) => Number(item)))].sort((left, right) => left - right);
  if (!scores.length || scores.some((score) => !Number.isInteger(score) || score < 0 || score > 5)) {
    fail("评分必须从 0 至 5 分中至少选择一项。", "INVALID_RATING_SCORES");
  }
  return scores;
}

function ratingAnalysisBaseConditions(staff, event) {
  requireRatingAnalysisStaff(staff);
  const conditions = [
    "vr.record_status = 'APPROVED'",
    "vr.verification_type IN ('NORMAL', 'EXPERIENCE')"
  ];
  if (staff.distributorStoreScope) conditions.push(staff.distributorStoreScope);
  if (staff.role_code === "store") {
    conditions.push(`vr.store_id = ${sqlId(staff.store_id, "门店")}`);
  } else if (event.storeId && String(event.storeId).toUpperCase() !== "ALL") {
    conditions.push(`vr.store_id = ${sqlId(event.storeId, "门店")}`);
  }
  if (event.productId && String(event.productId).toUpperCase() !== "ALL") {
    conditions.push(`vr.product_id = ${sqlId(event.productId, "项目")}`);
  }
  const teacher = String(event.teacherId || "").trim();
  if (teacher.toUpperCase() === "NONE") conditions.push("vr.teacher_id IS NULL");
  else if (teacher && teacher.toUpperCase() !== "ALL") {
    conditions.push(`vr.teacher_id = ${sqlId(teacher, "老师")}`);
  }
  const range = ratingDateRange(event);
  if (range) {
    conditions.push(`vr.submitted_at >= (${sqlText(range.startDate)}::date::timestamp AT TIME ZONE 'Asia/Shanghai')`);
    conditions.push(`vr.submitted_at < (((${sqlText(range.endDate)}::date + 1)::timestamp) AT TIME ZONE 'Asia/Shanghai')`);
  }
  return conditions;
}

function ratingAnalysisCte(conditions) {
  return `WITH scoped_ratings AS (
    SELECT vr.id, vr.verification_code, vr.verification_type, vr.submitted_at,
           vr.store_id, vr.product_id, vr.teacher_id,
           c.customer_code, c.customer_name,
           s.store_name, p.product_name, t.teacher_name,
           r.rating_status, r.store_environment_score, r.teacher_service_score,
           r.overall_experience_score,
           ${EFFECTIVE_RATING_SCORE_SQL} AS effective_score
      FROM public.verification_records vr
      JOIN public.customers c ON c.id = vr.customer_id
      JOIN public.stores s ON s.id = vr.store_id
      JOIN public.products p ON p.id = vr.product_id
      LEFT JOIN public.teachers t ON t.id = vr.teacher_id
      LEFT JOIN public.verification_customer_ratings r ON r.verification_id = vr.id
     WHERE ${conditions.join("\n       AND ")}
  )`;
}

async function getRatingAnalysisOptions(teamStaff = null) {
  const staff = teamStaff || await currentStaff();
  requireRatingAnalysisStaff(staff);
  const scope = staff.role_code === "store"
    ? `AND vr.store_id = ${sqlId(staff.store_id, "门店")}`
    : staff.distributorStoreScope ? `AND ${staff.distributorStoreScope}` : "";
  const rows = await executeSql(
    `WITH accessible AS (
       SELECT vr.store_id, vr.product_id, vr.teacher_id
         FROM public.verification_records vr
         JOIN public.customers c ON c.id = vr.customer_id
        WHERE vr.record_status = 'APPROVED'
          AND vr.verification_type IN ('NORMAL', 'EXPERIENCE')
          ${scope}
     )
     SELECT DISTINCT 'STORE' AS option_type, s.id::TEXT AS option_id,
            s.store_name AS option_name, s.store_status AS option_status
       FROM accessible a JOIN public.stores s ON s.id = a.store_id
     UNION ALL
     SELECT DISTINCT 'PRODUCT', p.id::TEXT, p.product_name, p.product_status
       FROM accessible a JOIN public.products p ON p.id = a.product_id
     UNION ALL
     SELECT DISTINCT 'TEACHER', t.id::TEXT, t.teacher_name, t.teacher_status
       FROM accessible a JOIN public.teachers t ON t.id = a.teacher_id
     ORDER BY option_type, option_name, option_id`
  );
  const options = (type) => rows.filter((row) => row.option_type === type).map((row) => ({
    id: String(row.option_id || ""),
    name: String(row.option_name || ""),
    status: String(row.option_status || "").toUpperCase()
  }));
  return {
    stores: options("STORE"),
    products: options("PRODUCT"),
    teachers: options("TEACHER"),
    allowsUnassignedTeacher: true
  };
}

async function queryRatingAnalysis(event, teamStaff = null) {
  const staff = teamStaff || await currentStaff();
  if (teamStaff && event.exportAll === true) fail("小组评价仅支持页面查看。", "FORBIDDEN");
  const conditions = ratingAnalysisBaseConditions(staff, event);
  const scores = ratingScores(event.scores);
  const exportAll = event.exportAll === true;
  const requestedPage = exportAll ? 1 : pageNumber(event.pageNumber, 1);
  const limit = teamStaff ? 10 : exportAll ? RATING_ANALYSIS_EXPORT_MAX_ROWS + 1 : pageSize(event.pageSize, 20);
  const cte = ratingAnalysisCte(conditions);
  const scoreList = scores.join(", ");
  // Counts, chart totals and the visible page must come from one PostgreSQL
  // statement. Separate executePGSql calls can observe different commits and
  // make the chart disagree with the work orders returned beside it.
  const analysisRows = await executeSql(
    `${cte},
     summary AS (
       SELECT COUNT(*)::BIGINT AS total_count,
              COUNT(*) FILTER (WHERE effective_score > 0)::BIGINT AS rated_count,
              COUNT(*) FILTER (WHERE effective_score = 0)::BIGINT AS score_0_count,
              COUNT(*) FILTER (WHERE effective_score = 1)::BIGINT AS score_1_count,
              COUNT(*) FILTER (WHERE effective_score = 2)::BIGINT AS score_2_count,
              COUNT(*) FILTER (WHERE effective_score = 3)::BIGINT AS score_3_count,
              COUNT(*) FILTER (WHERE effective_score = 4)::BIGINT AS score_4_count,
              COUNT(*) FILTER (WHERE effective_score = 5)::BIGINT AS score_5_count,
              COUNT(*) FILTER (WHERE effective_score IN (${scoreList}))::BIGINT AS selected_count
         FROM scoped_ratings
     ),
     paged AS (
       SELECT id, verification_code AS record_code, verification_type, submitted_at,
              customer_code, customer_name, store_id, store_name,
              product_id, product_name, teacher_id, teacher_name,
              TO_CHAR(submitted_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI') AS service_time,
              effective_score, store_environment_score, teacher_service_score,
              overall_experience_score
         FROM scoped_ratings
        WHERE effective_score IN (${scoreList})
        ORDER BY submitted_at DESC, id DESC
        LIMIT ${limit}
       OFFSET ${exportAll ? 0 : (requestedPage - 1) * limit}
     )
     SELECT summary.*, paged.*
       FROM summary
       LEFT JOIN paged ON TRUE
      ORDER BY paged.submitted_at DESC NULLS LAST, paged.id DESC NULLS LAST`
  );
  const summaryRow = analysisRows[0] || {};
  const resultRows = analysisRows.filter((row) => row.id !== null && row.id !== undefined && row.id !== "");
  const total = Number(summaryRow.total_count || 0);
  const rated = Number(summaryRow.rated_count || 0);
  const selectedTotal = Number(summaryRow.selected_count || 0);
  if (exportAll && selectedTotal > RATING_ANALYSIS_EXPORT_MAX_ROWS) {
    fail(`当前结果有 ${selectedTotal} 单，单次最多导出 ${RATING_ANALYSIS_EXPORT_MAX_ROWS} 单，请缩小查询范围。`, "EXPORT_TOO_LARGE");
  }
  const totalPages = Math.max(1, Math.ceil(selectedTotal / limit));
  const actualPage = Math.min(requestedPage, totalPages);
  if (actualPage !== requestedPage && selectedTotal > 0) {
    return queryRatingAnalysis({ ...event, pageNumber: actualPage }, teamStaff ? await teamRatingStaff() : null);
  }
  return {
    pageNumber: actualPage,
    pageSize: exportAll ? RATING_ANALYSIS_EXPORT_MAX_ROWS : limit,
    total: selectedTotal,
    totalPages,
    selectedScores: scores,
    summary: {
      total,
      rated,
      unrated: Math.max(0, total - rated),
      scoreCounts: [0, 1, 2, 3, 4, 5].map((score) => Number(summaryRow[`score_${score}_count`] || 0))
    },
    orders: resultRows.map((row) => ({
      id: String(row.id || ""),
      recordCode: String(row.record_code || ""),
      verificationType: row.verification_type === "EXPERIENCE" ? "EXPERIENCE" : "NORMAL",
      customerCode: String(row.customer_code || ""),
      customerName: String(row.customer_name || ""),
      storeId: String(row.store_id || ""),
      storeName: String(row.store_name || ""),
      productId: String(row.product_id || ""),
      productName: String(row.product_name || ""),
      teacherId: row.teacher_id ? String(row.teacher_id) : "",
      teacherName: String(row.teacher_name || ""),
      serviceTime: String(row.service_time || ""),
      effectiveScore: Number(row.effective_score || 0),
      storeEnvironmentScore: Number(row.store_environment_score || 0),
      teacherServiceScore: Number(row.teacher_service_score || 0),
      overallExperienceScore: Number(row.overall_experience_score || 0)
    }))
  };
}

function publicRating(row) {
  const submitted = row?.rating_status === "SUBMITTED" && Boolean(row?.rating_submitted_at);
  return {
    ratingStatus: submitted ? "SUBMITTED" : "OPEN",
    submitted,
    storeName: row?.store_name || "",
    teacherName: row?.teacher_name || "",
    hasAssignedTeacher: Boolean(row?.teacher_id),
    projectName: row?.product_name || "",
    serviceTime: row?.service_time || "",
    requiresTeacherScore: true,
    verificationType: row?.verification_type === "EXPERIENCE" ? "EXPERIENCE" : "NORMAL",
    storeEnvironmentScore: submitted ? Number(row?.store_environment_score || 0) : 0,
    teacherServiceScore: submitted ? Number(row?.teacher_service_score || 0) : 0,
    overallExperienceScore: submitted ? Number(row?.overall_experience_score || 0) : 0,
    customerComment: submitted ? String(row?.customer_comment || "") : "",
    submittedAt: submitted ? row?.rating_submitted_at : null
  };
}

async function ratingForVerification(verificationId) {
  const rows = await executeSql(
    `SELECT r.id, r.verification_id, r.store_id, r.teacher_id, r.token_version,
            r.token_hash, r.rating_status, r.store_environment_score, r.teacher_service_score,
            r.overall_experience_score, r.customer_comment,
            r.submitted_at AS rating_submitted_at,
            vr.verification_type, vr.record_status,
            vr.submitted_at AS order_submitted_at,
            s.store_name, t.teacher_name, p.product_name,
            TO_CHAR(vr.submitted_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI') AS service_time
       FROM public.verification_customer_ratings r
       JOIN public.verification_records vr ON vr.id = r.verification_id
       JOIN public.stores s ON s.id = r.store_id
       JOIN public.products p ON p.id = vr.product_id
       LEFT JOIN public.teachers t ON t.id = r.teacher_id
      WHERE r.verification_id = ${verificationId} AND ${storeScope('vr.store_id')} AND r.store_id=vr.store_id
      LIMIT 1`
  );
  return rows[0] || null;
}


return {numericId,positiveDatabaseId,sqlTemporalText,parseSqlRows,activeScopedQueryCaller,queryStoreCustomers,queryInactiveVerificationCustomers,queryLowBalanceCustomers,
 queryStoreBusinessRecords,getStoreDashboard,getStoreBusinessAnalytics,getCustomerProfile,listCustomerMessages,listReviewOrders,listRetailProductPurchaseReviews,
 dashboardDateRange,dashboardReadMode,hqDashboardRankingRequest,dashboardProductSummaryRequest,hqDashboardDateSql,hqBusinessEventsCte,hqDashboardRankingProjection,hqDashboardRankingMetricColumn,hqDashboardRow,
 getRatingAnalysisOptions,queryRatingAnalysis,publicRating,ratingForVerification};
}
module.exports={createReadModel};
