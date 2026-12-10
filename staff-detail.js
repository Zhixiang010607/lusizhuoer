(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const role = params.get("role");
  // Accept the current staff-detail deep link as well as the former
  // teacher-detail links.  A teacher code is useful here because older query
  // and detail pages used it rather than the internal numeric master id.
  const personId = params.get("id") || params.get("teacherId") || params.get("teacherCode");
  const labels = { teacher: "老师", hq: "总部人员" };
  const pages = { teacher: "teacher-management.html", hq: "hq-management.html" };
  if (pages[role]) {
    $("backToManagement").href = pages[role];
    $("backToManagement").textContent = `返回${role === "teacher" ? "老师管理" : "总部管理"}`;
  }
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>\"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
  const truthy = (value) => [true, "true", "t", 1, "1"].includes(value);
  let staff = null;
  let hasHonoredExperienceHash = false;
  const experience = { rows: [], totals: [], history: [], activeProducts: [], loading: false, savingConfig: false, savingRecharge: false, rechargeRequestId: "", historyExpanded: false, deletingProductId: "", productCatalogError: "" };
  const work = { section:"basic", mode:"attendance", month:"", serverToday:"", employmentStartDate:"", attendance:[], reports:[], selectedDate:"", loadedMonth:"", loading:false };

  function shanghaiMonth() {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone:"Asia/Shanghai", year:"numeric", month:"2-digit" }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}`;
  }
  work.month = shanghaiMonth();

  function shiftMonth(value, delta) {
    const [year, month] = String(value).split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1 + Number(delta || 0), 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  }

  function formatDateTime(value) {
    return window.AppDateTime?.format?.(value, "未记录") || String(value || "未记录");
  }

  function setButtonPending(button, pending, pendingLabel = "处理中…") {
    if (!button) return;
    if (pending) {
      button.dataset.pendingIdleLabel ||= button.textContent;
      button.dataset.pendingLabel = pendingLabel;
      button.textContent = pendingLabel;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      return;
    }
    if (button.textContent === button.dataset.pendingLabel) {
      button.textContent = button.dataset.pendingIdleLabel || button.textContent;
    }
    button.removeAttribute("aria-busy");
    delete button.dataset.pendingIdleLabel;
    delete button.dataset.pendingLabel;
  }

  function formatTime(value) {
    if (!value) return "未记录";
    return window.AppDateTime?.formatDate?.(value, "未记录") || String(value);
  }

  function numberValue(row, names, fallback = 0) {
    for (const name of names) {
      const value = Number(row?.[name]);
      if (Number.isFinite(value)) return value;
    }
    return fallback;
  }

  function optionalNumberValue(row, names) {
    for (const name of names) {
      const raw = row?.[name];
      if (raw === null || raw === undefined || raw === "") continue;
      const value = Number(raw);
      if (Number.isFinite(value)) return value;
    }
    return null;
  }

  function stringValue(row, names, fallback = "") {
    for (const name of names) {
      const value = String(row?.[name] ?? "").trim();
      if (value) return value;
    }
    return fallback;
  }

  function credentialStatus() {
    return truthy(staff.password_change_required) ? "临时密码待本人修改" : "密码已由本人确认";
  }

  function isStaffArchived() {
    const normalized = (value) => String(value || "").toUpperCase();
    const authoritative = [staff?.account_status, staff?.teacher_status]
      .map(normalized)
      .filter((value) => ["ACTIVE", "ARCHIVED"].includes(value));
    if (authoritative.length) return authoritative.includes("ARCHIVED");
    return [staff?.status, staff?.profile_status].map(normalized).includes("ARCHIVED");
  }

  function setStaffStatusFeedback(message, tone = "") {
    const target = $("staffStatusHint");
    if (!target) return;
    target.textContent = message;
    target.dataset.tone = tone;
  }

  function actionableStaffStatusError(error, action, refreshed, actualArchived) {
    const signature = `${error?.code || ""} ${error?.message || ""}`.toUpperCase();
    if (signature.includes("AUTH_CREDENTIAL_MISSING") || signature.includes("AUTH_ACCOUNT_MISSING")) {
      return "该记录没有可恢复的 CloudBase 登录凭据，属于压力测试或历史占位账号，只保留查询数据。激活未生效，账号已安全保持封存；如需登录，请通过“新增老师”创建正式账号。";
    }
    if (signature.includes("TEACHER_PROFILE_MISSING")) {
      return `老师主档同步尚未完成，${action}未生效。本页已重新读取当前状态；请先执行最新的老师资料修复迁移，再刷新后重试。`;
    }
    if (!refreshed) return `${action}结果暂时无法确认，且重新读取状态失败。请刷新页面确认后再操作，避免重复提交。`;
    return `${action}未确认生效。重新读取数据库后当前仍为“${actualArchived ? "封存" : "活跃"}”；请刷新后重试，如持续失败请检查老师主档与账号绑定。`;
  }

  function staffDisplayName() {
    return stringValue(staff, ["staff_name", "teacher_name"], labels[role] || "该人员");
  }

  function hasPhoneAuthMethod(method) {
    return typeof window.CloudBasePhoneAuth?.[method] === "function";
  }

  // Configuration, recharge and deletion are business actions.  The controls
  // are normally disabled for an archived teacher, but this guard also covers
  // stale pages and an archive that happens while the detail view is open.
  function canManageTeacherExperience(method, messageId, actionName) {
    if (!staff || !teacherId()) {
      setExperienceMessage(messageId, "老师资料缺少可用编号，无法办理体验额度操作。", "error");
      return false;
    }
    if (isStaffArchived()) {
      setExperienceMessage(messageId, "老师已封存，体验额度和历史仍可查询，但不能配置、删除或充值。", "error");
      return false;
    }
    if (!hasPhoneAuthMethod(method)) {
      setExperienceMessage(messageId, `${actionName}服务尚未加载，请部署最新后台后刷新本页。`, "error");
      return false;
    }
    return true;
  }

  function teacherId() {
    return stringValue(staff, ["teacher_id", "teacherId"]);
  }

  function setStaffSection(section) {
    if (role !== "teacher" || !["basic", "configuration", "work","personnel"].includes(section)) return;
    if(section === "personnel" && !window.TeacherTeamManagement?.isLeader())return;
    work.section = section;
    $("staffBasicSection").hidden = section !== "basic";
    $("staffConfigurationSection").hidden = section !== "configuration";
    $("staffWorkSection").hidden = section !== "work";
    $("staffPersonnelSection").hidden = section !== "personnel";
    document.querySelectorAll("[data-staff-section]").forEach((button) => {
      const selected = button.dataset.staffSection === section;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-selected", selected ? "true" : "false");
    });
    if (section === "work" && work.loadedMonth !== work.month) void loadTeacherWorkMonth();
  }

  function setWorkMode(mode) {
    if (!["attendance", "report"].includes(mode)) return;
    work.mode = mode;
    document.querySelectorAll("[data-work-mode]").forEach((button) => {
      const selected = button.dataset.workMode === mode;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-selected", selected ? "true" : "false");
    });
    $("staffWorkCalendarTitle").textContent = mode === "attendance" ? "考勤月历" : "日报月历";
    renderTeacherWorkCalendar();
  }

  function populateWorkMonthSelectors() {
    const maximum = (work.serverToday || `${work.month}-01`).slice(0, 7);
    const maxYear = Number(maximum.slice(0, 4));
    const currentYear = Number(work.month.slice(0, 4));
    $("staffWorkYear").innerHTML = Array.from({ length:Math.max(1, maxYear - 2019) }, (_, index) => 2020 + index)
      .map((year) => `<option value="${year}">${year}年</option>`).join("");
    $("staffWorkMonth").innerHTML = Array.from({ length:12 }, (_, index) => `<option value="${String(index + 1).padStart(2, "0")}">${index + 1}月</option>`).join("");
    $("staffWorkYear").value = String(Math.max(2020, currentYear));
    $("staffWorkMonth").value = work.month.slice(5, 7);
    document.querySelectorAll("[data-work-shift]").forEach((button) => {
      const target = shiftMonth(work.month, Number(button.dataset.workShift));
      button.disabled = work.loading || target > maximum;
    });
  }

  function attendanceForDate(date) {
    const rows = work.attendance.filter((row) => String(row.attendanceDate || "").slice(0, 10) === date);
    return {
      clockIn: rows.find((row) => row.attendanceType === "CLOCK_IN") || null,
      clockOut: rows.find((row) => row.attendanceType === "CLOCK_OUT") || null
    };
  }

  function reportForDate(date) {
    return work.reports.find((row) => String(row.reportDate || "").slice(0, 10) === date) || null;
  }

  function renderTeacherWorkDay() {
    const date = work.selectedDate;
    if (!date) {
      $("staffWorkDayTitle").textContent = "请选择日期";
      $("staffWorkDayState").textContent = "—";
      $("staffWorkDayContent").innerHTML = '<p class="staff-work-empty">选择月历中的日期查看详情</p>';
      return;
    }
    $("staffWorkDayTitle").textContent = `${date} ${work.mode === "attendance" ? "考勤详情" : "日报"}`;
    if (work.employmentStartDate && date < work.employmentStartDate) {
      $("staffWorkDayState").textContent = "未入职";
      $("staffWorkDayContent").innerHTML = '<p class="staff-work-empty">该日期老师尚未入职</p>';
      return;
    }
    if (work.mode === "report") {
      const report = reportForDate(date);
      $("staffWorkDayState").textContent = report ? "已填写" : "未填写";
      $("staffWorkDayContent").innerHTML = report
        ? `<article class="staff-report-detail"><strong>今日完成事项</strong><p>${escapeHtml(report.completedWork || "")}</p></article>`
        : '<p class="staff-work-empty">当天没有日报</p>';
      return;
    }
    const day = attendanceForDate(date);
    const attendanceCard = (title, row) => {
      if (!row) return `<article class="staff-attendance-detail"><strong>${title}</strong><p class="staff-work-empty">未打卡</p></article>`;
      const coordinates = Number.isFinite(Number(row.latitude)) && Number.isFinite(Number(row.longitude));
      const map = coordinates ? `https://uri.amap.com/marker?position=${encodeURIComponent(`${row.longitude},${row.latitude}`)}&name=${encodeURIComponent(row.placeName || title)}` : "";
      return `<article class="staff-attendance-detail"><strong>${title}</strong><b>${escapeHtml(formatDateTime(row.checkedInAt))}</b><div data-attendance-photo="${escapeHtml(row.id)}"></div><span>${escapeHtml(row.placeName || "未解析附近地点")}</span><span>${escapeHtml(row.formattedAddress || "暂无文字地址")}</span><span>精度约 ${escapeHtml(row.accuracy || "—")} 米</span>${map ? `<a class="button-link secondary-button" target="_blank" rel="noopener noreferrer" href="${map}">在地图中打开</a>` : ""}</article>`;
    };
    $("staffWorkDayState").textContent = day.clockIn && day.clockOut ? "完整打卡" : day.clockIn || day.clockOut ? "部分打卡" : "未打卡";
    $("staffWorkDayContent").innerHTML = attendanceCard("上班打卡", day.clockIn) + attendanceCard("下班打卡", day.clockOut);
  }

  function renderTeacherWorkCalendar() {
    populateWorkMonthSelectors();
    const [year, month] = work.month.split("-").map(Number);
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const blanks = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
    const cells = Array.from({ length:blanks }, () => '<span class="staff-work-day blank" aria-hidden="true"></span>');
    for (let day = 1; day <= days; day += 1) {
      const date = `${work.month}-${String(day).padStart(2, "0")}`;
      const notEmployed = Boolean(work.employmentStartDate && date < work.employmentStartDate);
      const future = Boolean(work.serverToday && date > work.serverToday);
      const attendance = attendanceForDate(date);
      const report = reportForDate(date);
      const done = work.mode === "attendance" ? Boolean(attendance.clockIn || attendance.clockOut) : Boolean(report);
      const selected = date === work.selectedDate;
      cells.push(`<button type="button" class="staff-work-day${selected ? " selected" : ""}${notEmployed ? " not-employed" : ""}" data-work-date="${date}" role="gridcell" ${future ? "disabled" : ""}><span>${day}</span>${notEmployed ? '<small>未入职</small>' : `<i class="${done ? "done" : future ? "future" : "missing"}"></i>`}</button>`);
    }
    $("staffWorkCalendar").innerHTML = cells.join("");
    $("staffWorkLegend").innerHTML = work.mode === "attendance"
      ? '<span><i class="done"></i>有打卡</span><span><i class="missing"></i>未打卡</span><span><i class="not-employed"></i>未入职</span>'
      : '<span><i class="done"></i>已写日报</span><span><i class="missing"></i>未写日报</span><span><i class="not-employed"></i>未入职</span>';
    $("staffWorkCalendar").querySelectorAll("[data-work-date]").forEach((button) => button.addEventListener("click", () => {
      work.selectedDate = button.dataset.workDate;
      renderTeacherWorkCalendar();
      renderTeacherWorkDay();
    }));
    renderTeacherWorkDay();
  }

  async function loadTeacherWorkMonth() {
    if (!teacherId() || work.loading || typeof window.CloudBasePhoneAuth?.getHqTeacherWorkMonth !== "function") return;
    work.loading = true;
    $("staffWorkState").textContent = "正在读取";
    renderTeacherWorkCalendar();
    try {
      const data = await window.CloudBasePhoneAuth.getHqTeacherWorkMonth({ teacherId:teacherId(), month:work.month });
      work.serverToday = String(data.serverToday || "").slice(0, 10);
      work.employmentStartDate = String(data.teacher?.employmentStartDate || "").slice(0, 10);
      work.attendance = Array.isArray(data.attendance) ? data.attendance : [];
      work.reports = Array.isArray(data.reports) ? data.reports : [];
      work.loadedMonth = work.month;
      const todayInMonth = work.serverToday.startsWith(`${work.month}-`) ? work.serverToday : "";
      work.selectedDate = todayInMonth || `${work.month}-01`;
      $("staffWorkState").textContent = `${work.month.slice(0, 4)}年${Number(work.month.slice(5, 7))}月`;
    } catch (error) {
      work.attendance = [];
      work.reports = [];
      $("staffWorkState").textContent = "读取失败";
      $("staffWorkDayContent").innerHTML = `<p class="staff-work-empty error">${escapeHtml(error?.message || "考勤日报月历读取失败")}</p>`;
    } finally {
      work.loading = false;
      renderTeacherWorkCalendar();
    }
  }

  function setExperienceMessage(id, message = "", tone = "") {
    const target = $(id);
    if (!target) return;
    target.textContent = message;
    target.dataset.tone = tone;
  }

  function normalizeExperienceRow(row = {}) {
    return {
      id: stringValue(row, ["id", "entitlementId", "entitlement_id"]),
      productId: stringValue(row, ["productId", "product_id"]),
      productCode: stringValue(row, ["productCode", "product_code"]),
      productName: stringValue(row, ["productName", "product_name"], "未命名产品"),
      productStatus: stringValue(row, ["productStatus", "product_status"], "ACTIVE").toUpperCase(),
      monthlyAllowance: numberValue(row, ["monthlyAllowance", "monthly_allowance"]),
      usedCount: numberValue(row, ["usedCount", "used_count"]),
      monthlyExperienceCount: numberValue(row, ["monthlyExperienceCount", "monthly_experience_count", "usedCount", "used_count"]),
      monthlyRechargeCount: numberValue(row, ["monthlyRechargeCount", "monthly_recharge_count"]),
      manualRechargeCount: numberValue(row, ["manualRechargeCount", "manual_recharge_count"]),
      availableCount: numberValue(row, ["availableCount", "available_count"]),
      totalExperienceCount: optionalNumberValue(row, ["totalExperienceCount", "total_experience_count", "totalUsedCount", "total_used_count", "lifetimeUsedCount", "lifetime_used_count"]),
      quotaMonth: stringValue(row, ["quotaMonth", "quota_month"]),
      monthlyResetAt: stringValue(row, ["monthlyResetAt", "monthly_reset_at"])
    };
  }

  function normalizeExperienceTotal(row = {}) {
    return {
      productId: stringValue(row, ["productId", "product_id"]),
      productCode: stringValue(row, ["productCode", "product_code"]),
      productName: stringValue(row, ["productName", "product_name"], "未命名产品"),
      productStatus: stringValue(row, ["productStatus", "product_status"], "ARCHIVED").toUpperCase(),
      totalExperienceCount: numberValue(row, ["totalExperienceCount", "total_experience_count", "totalUsedCount", "total_used_count"])
    };
  }

  function rowProductLabel(row) {
    return row.productName;
  }

  function normalizeExperienceHistory(row = {}) {
    return {
      at: stringValue(row, ["createdAt", "created_at", "occurredAt", "occurred_at", "eventAt", "event_at"]),
      type: stringValue(row, ["eventType", "event_type", "type", "recordType", "record_type"], "体验额度变更"),
      productName: stringValue(row, ["productName", "product_name"], "未命名产品"),
      productCode: stringValue(row, ["productCode", "product_code"]),
      count: numberValue(row, ["unitCount", "unit_count", "deltaCount", "delta_count", "count", "amount"]),
      note: stringValue(row, ["note", "message", "reason"]),
      actorName: stringValue(row, ["actorName", "actor_name", "createdByName", "created_by_name", "operatorName", "operator_name"], "系统／总部")
    };
  }

  function renderExperienceProductSelect() {
    const select = $("teacherExperienceProduct");
    if (!select) return;
    const configured = new Set(experience.rows.map((row) => row.productId).filter(Boolean));
    const eligible = experience.activeProducts.filter((product) => !configured.has(product.id));
    const disabled = experience.loading || experience.savingConfig || isStaffArchived() || !eligible.length;
    const unavailableMessage = experience.productCatalogError
      ? "活跃产品目录暂不可用"
      : isStaffArchived()
        ? "老师已封存，不能新增配置"
        : "没有可新增的活跃产品";
    select.innerHTML = eligible.length
      ? `<option value="">请选择尚未配置的活跃产品</option>${eligible.map((product) => `<option value="${escapeHtml(product.id)}">${escapeHtml(product.name)}</option>`).join("")}`
      : `<option value="">${unavailableMessage}</option>`;
    select.disabled = disabled;
    $("teacherExperienceMonthlyCount").disabled = disabled;
    $("saveTeacherExperienceConfig").disabled = disabled;
  }

  function activeRechargeRows() {
    return experience.rows.filter((row) => row.productStatus === "ACTIVE");
  }

  function setRechargeTarget(row = null) {
    const target = $("teacherExperienceRechargeTarget");
    if (!target) return;
    if (isStaffArchived()) {
      target.textContent = "老师已封存，仅可查询。";
      return;
    }
    if (!row) {
      target.textContent = activeRechargeRows().length ? "" : "请先配置体验项目。";
      return;
    }
    target.textContent = `为 ${rowProductLabel(row)} 充值`;
  }

  function renderExperienceRechargeProductSelect() {
    const select = $("teacherExperienceRechargeProduct");
    if (!select) return;
    const rows = activeRechargeRows();
    const previous = select.value;
    const disabled = experience.loading || experience.savingRecharge || isStaffArchived() || !rows.length;
    select.innerHTML = rows.length
      ? `<option value="">请选择已配置的活跃产品</option>${rows.map((row) => `<option value="${escapeHtml(row.productId)}">${escapeHtml(rowProductLabel(row))}</option>`).join("")}`
      : `<option value="">${isStaffArchived() ? "老师已封存，不能充值" : "尚无可充值的活跃产品"}</option>`;
    select.value = rows.some((row) => row.productId === previous) ? previous : "";
    select.disabled = disabled;
    setRechargeTarget(rows.find((row) => row.productId === select.value) || null);
  }

  function syncExperienceRechargeControls() {
    const disabled = experience.loading || experience.savingRecharge || isStaffArchived() || !activeRechargeRows().length;
    ["teacherExperienceRechargeProduct", "teacherExperienceRechargeCount", "teacherExperienceRechargeNote", "saveTeacherExperienceRecharge"]
      .map($)
      .filter(Boolean)
      .forEach((element) => { element.disabled = disabled; });
  }

  function renderExperienceRows() {
    const target = $("teacherExperienceRows");
    if (!target) return;
    if (!experience.rows.length) {
      target.innerHTML = '<div class="teacher-experience-empty"><strong>尚未配置体验项目</strong></div>';
      return;
    }
    target.innerHTML = experience.rows.map((row) => {
      const archived = row.productStatus === "ARCHIVED";
      const unavailable = archived || isStaffArchived();
      const action = unavailable
        ? `<span class="teacher-experience-status archived">${archived ? "产品已封存" : "老师已封存"}</span>`
        : `<div class="teacher-experience-card-actions">
            <button type="button" class="teacher-experience-recharge-button" data-experience-product-id="${escapeHtml(row.productId)}" aria-label="为${escapeHtml(row.productName)}充值体验次数">充值</button>
            <button type="button" class="teacher-experience-delete-button" data-experience-delete-product-id="${escapeHtml(row.productId)}" aria-label="删除${escapeHtml(row.productName)}的体验额度配置"${experience.deletingProductId === row.productId ? ' disabled aria-busy="true"' : ""}>${experience.deletingProductId === row.productId ? "正在删除" : "删除配置"}</button>
          </div>`;
      return `<article class="teacher-experience-quota-card${unavailable ? " is-readonly" : ""}">
        <header>
          <div><h4>${escapeHtml(row.productName)}</h4></div>
          ${action}
        </header>
        <div class="teacher-experience-balance"><span>当前可用</span><strong>${row.availableCount}<small>次</small></strong></div>
        <dl class="teacher-experience-quota-facts">
          <div><dt>每月基础</dt><dd>${row.monthlyAllowance} 次</dd></div>
          <div><dt>本月已体验</dt><dd>${row.monthlyExperienceCount} 次</dd></div>
        </dl>
      </article>`;
    }).join("");
    target.querySelectorAll("[data-experience-product-id]").forEach((button) => {
      button.addEventListener("click", () => openRecharge(button.dataset.experienceProductId));
    });
    target.querySelectorAll("[data-experience-delete-product-id]").forEach((button) => {
      button.addEventListener("click", () => void deleteExperienceConfiguration(button.dataset.experienceDeleteProductId));
    });
  }

  function totalExperienceFor(row) {
    return row.totalExperienceCount === null ? row.usedCount : row.totalExperienceCount;
  }

  function experienceSummaryRows() {
    const byProductId = new Map(experience.rows.map((row) => [row.productId, { ...row }]));
    experience.totals.forEach((total) => {
      if (!total.productId) return;
      const existing = byProductId.get(total.productId);
      if (existing) {
        existing.totalExperienceCount = total.totalExperienceCount;
        return;
      }
      byProductId.set(total.productId, {
        ...total,
        usedCount: 0,
        monthlyExperienceCount: 0,
        monthlyRechargeCount: 0,
        monthlyAllowance: 0,
        manualRechargeCount: 0,
        availableCount: 0,
        quotaMonth: "",
        monthlyResetAt: ""
      });
    });
    return [...byProductId.values()].sort((left, right) => left.productName.localeCompare(right.productName, "zh-CN"));
  }

  function renderExperienceSummary() {
    const target = $("teacherExperienceSummaryRows");
    if (!target) return;
    const rows = experienceSummaryRows();
    if (!rows.length) {
      target.innerHTML = '<div class="teacher-experience-empty"><strong>暂无项目体验数据</strong></div>';
      return;
    }
    target.innerHTML = rows.map((row) => {
      return `<article class="teacher-experience-summary-item${row.productStatus === "ARCHIVED" ? " is-archived" : ""}">
        <div><strong>${escapeHtml(row.productName)}</strong></div>
        <b>${totalExperienceFor(row)}<small>次</small></b>
      </article>`;
    }).join("");
  }

  function experienceEventKind(type) {
    const value = String(type || "").toUpperCase();
    if (value.includes("TOP_UP")) return "top-up";
    if (value.includes("CONSUMED")) return "consumed";
    if (value.includes("RESET")) return "reset";
    return "configuration";
  }

  function renderExperienceHistory() {
    const target = $("teacherExperienceHistoryRows");
    if (!target) return;
    const visibleHistory = experience.history.slice(0, experience.historyExpanded ? experience.history.length : 10);
    target.innerHTML = experience.history.length
      ? `${visibleHistory.map((row) => {
        const kind = experienceEventKind(row.type);
        const sign = row.count > 0 ? "+" : "";
        return `<article class="teacher-experience-history-item ${kind}">
          <span class="teacher-experience-history-dot" aria-hidden="true"></span>
          <div class="teacher-experience-history-main">
            <strong>${escapeHtml(row.type)}</strong>
            <span>${escapeHtml(row.productName)}</span>
            ${row.note ? `<small>${escapeHtml(row.note)}</small>` : ""}
          </div>
          <div class="teacher-experience-history-meta"><strong>${sign}${row.count} 次</strong><span>${escapeHtml(formatTime(row.at))}</span><small>${escapeHtml(row.actorName)}</small></div>
        </article>`;
      }).join("")}${experience.history.length > 10 ? `<button type="button" class="teacher-experience-history-toggle" data-experience-history-toggle="true">${experience.historyExpanded ? "收起记录" : `查看全部 ${experience.history.length} 条记录`}</button>` : ""}`
      : '<div class="teacher-experience-empty"><strong>暂无额度变更记录</strong></div>';
    target.querySelector("[data-experience-history-toggle]")?.addEventListener("click", () => {
      experience.historyExpanded = !experience.historyExpanded;
      renderExperienceHistory();
    });
  }

  function renderExperienceOverview(data = {}) {
    const activeConfigured = experience.rows.filter((row) => row.productStatus === "ACTIVE").length;
    const overview = $("teacherExperienceOverview");
    $("teacherExperienceState").textContent = isStaffArchived() ? "老师已封存 · 仅可查询" : `${activeConfigured} 个配置项目`;
    overview.setAttribute("aria-busy", "false");
    overview.innerHTML = experience.rows.length
      ? experience.rows.map((row) => `<article class="teacher-experience-monthly-item">
          <header><div><strong>${escapeHtml(row.productName)}</strong></div></header>
          <dl>
            <div><dt>基础额度</dt><dd>${row.monthlyAllowance}<small>次</small></dd></div>
            <div><dt>单独充值</dt><dd>${row.monthlyRechargeCount}<small>次</small></dd></div>
            <div><dt>已体验</dt><dd>${row.monthlyExperienceCount}<small>次</small></dd></div>
            <div class="available"><dt>当前可用</dt><dd>${row.availableCount}<small>次</small></dd></div>
          </dl>
        </article>`).join("")
      : '<div class="teacher-experience-empty"><strong>尚未配置体验项目</strong></div>';
  }

  function renderExperience(data = {}) {
    renderExperienceOverview(data);
    renderExperienceSummary();
    renderExperienceRows();
    renderExperienceHistory();
    renderExperienceProductSelect();
    renderExperienceRechargeProductSelect();
    syncExperienceRechargeControls();
  }

  function renderExperienceProblem(title, detail) {
    const message = escapeHtml(detail || "请稍后重试。");
    const overview = $("teacherExperienceOverview");
    overview.setAttribute("aria-busy", "false");
    overview.innerHTML = `<article class="teacher-experience-problem"><strong>${escapeHtml(title)}</strong><p>${message}</p></article>`;
    $("teacherExperienceRows").innerHTML = `<div class="teacher-experience-empty is-error"><strong>${escapeHtml(title)}</strong><span>${message}</span></div>`;
    $("teacherExperienceSummaryRows").innerHTML = '<div class="teacher-experience-empty"><strong>暂无可汇总的体验数据</strong></div>';
    $("teacherExperienceHistoryRows").innerHTML = '<div class="teacher-experience-empty"><strong>暂无可显示的额度记录</strong></div>';
    experience.rows = [];
    experience.totals = [];
    experience.history = [];
    experience.activeProducts = [];
    experience.productCatalogError = "";
    renderExperienceProductSelect();
    renderExperienceRechargeProductSelect();
    syncExperienceRechargeControls();
  }

  async function loadTeacherExperience({ preserveMessage = false } = {}) {
    if (role !== "teacher" || !staff) return;
    const panel = $("teacherExperiencePanel");
    panel.hidden = false;
    if (!hasHonoredExperienceHash && location.hash === "#teacherExperiencePanel") {
      hasHonoredExperienceHash = true;
      requestAnimationFrame(() => panel.scrollIntoView({ block: "start" }));
    }
    const id = teacherId();
    if (!id) {
      $("teacherExperienceState").textContent = "资料不完整";
      renderExperienceProblem("无法读取体验额度", "老师资料缺少数据库编号，请完善老师档案后重试。");
      setExperienceMessage("teacherExperienceConfigMessage", "老师资料缺少数据库编号，无法读取体验额度。", "error");
      return;
    }
    if (!window.CloudBasePhoneAuth?.getTeacherExperienceEntitlements) {
      $("teacherExperienceState").textContent = "服务未部署";
      renderExperienceProblem("体验额度服务尚未加载", "请部署最新后台服务后刷新本页；在服务可用前无法配置或充值。");
      setExperienceMessage("teacherExperienceConfigMessage", "体验额度服务尚未加载，请部署最新后台后重试。", "error");
      return;
    }
    experience.loading = true;
    $("teacherExperienceState").textContent = "正在读取";
    $("teacherExperienceOverview").setAttribute("aria-busy", "true");
    renderExperienceProductSelect();
    renderExperienceRechargeProductSelect();
    syncExperienceRechargeControls();
    try {
      const [entitlementResult, productResult] = await Promise.allSettled([
        window.CloudBasePhoneAuth.getTeacherExperienceEntitlements({ teacherId: id }),
        window.CloudBasePhoneAuth.listProducts()
      ]);
      if (entitlementResult.status !== "fulfilled") throw entitlementResult.reason;
      const data = entitlementResult.value;
      const products = productResult.status === "fulfilled" ? productResult.value : [];
      experience.rows = (Array.isArray(data?.entitlements) ? data.entitlements : []).map(normalizeExperienceRow).filter((row) => row.productId);
      experience.totals = (Array.isArray(data?.experienceTotals) ? data.experienceTotals : []).map(normalizeExperienceTotal).filter((row) => row.productId);
      const history = [data?.history, data?.ledger, data?.events, data?.records].find(Array.isArray) || [];
      experience.history = history.map(normalizeExperienceHistory);
      experience.productCatalogError = productResult.status === "rejected"
        ? String(productResult.reason?.message || "活跃产品目录读取失败")
        : "";
      experience.activeProducts = (Array.isArray(products) ? products : []).map((product) => ({
        id: stringValue(product, ["id", "product_id"]),
        code: stringValue(product, ["product_code", "productCode"]),
        name: stringValue(product, ["product_name", "productName"]),
        status: stringValue(product, ["product_status", "productStatus"], "ACTIVE").toUpperCase()
      })).filter((product) => product.id && product.name && product.status === "ACTIVE");
      renderExperience(data);
      if (experience.productCatalogError) {
        setExperienceMessage("teacherExperienceConfigMessage", "体验额度与历史已读取，但活跃产品目录暂不可用；已有产品仍可单独充值。请稍后刷新或部署最新后台。", "error");
      } else if (isStaffArchived()) setExperienceMessage("teacherExperienceConfigMessage", "老师已封存，体验额度与历史仍可查询，但不能新增配置或充值。", "");
      else if (!preserveMessage) setExperienceMessage("teacherExperienceConfigMessage", "");
    } catch (error) {
      $("teacherExperienceState").textContent = "读取失败";
      renderExperienceProblem("体验额度读取失败", error?.message || "请刷新页面后重试。");
      setExperienceMessage("teacherExperienceConfigMessage", error?.message || "体验额度读取失败，请稍后重试。", "error");
    } finally {
      experience.loading = false;
      renderExperienceProductSelect();
      renderExperienceRechargeProductSelect();
      syncExperienceRechargeControls();
    }
  }

  function requestId(prefix) {
    const token = window.crypto?.randomUUID?.().replace(/-/g, "") || `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    return `${prefix}_${token}`.slice(0, 64);
  }

  function openRecharge(productId) {
    const row = experience.rows.find((item) => item.productId === String(productId));
    if (!row) {
      setExperienceMessage("teacherExperienceRechargeMessage", "未找到该产品的体验额度配置，请刷新页面后重试。", "error");
      return;
    }
    if (row.productStatus === "ARCHIVED") {
      setExperienceMessage("teacherExperienceRechargeMessage", "该产品已封存，不能再充值体验次数。", "error");
      return;
    }
    if (!canManageTeacherExperience("rechargeTeacherExperienceEntitlement", "teacherExperienceRechargeMessage", "体验次数充值")) return;
    const select = $("teacherExperienceRechargeProduct");
    select.value = row.productId;
    $("teacherExperienceRechargeCount").value = "";
    $("teacherExperienceRechargeNote").value = "";
    experience.rechargeRequestId = "";
    setExperienceMessage("teacherExperienceRechargeMessage", "");
    setRechargeTarget(row);
    const panel = $("teacherExperienceRechargePanel");
    requestAnimationFrame(() => {
      panel.scrollIntoView({ behavior: "smooth", block: "center" });
      $("teacherExperienceRechargeCount").focus({ preventScroll: true });
    });
  }

  function closeRecharge() {
    $("teacherExperienceRechargeProduct").value = "";
    $("teacherExperienceRechargeCount").value = "";
    $("teacherExperienceRechargeNote").value = "";
    experience.rechargeRequestId = "";
    setExperienceMessage("teacherExperienceRechargeMessage", "");
    setRechargeTarget();
  }

  async function deleteExperienceConfiguration(productId) {
    const row = experience.rows.find((item) => item.productId === String(productId));
    if (!row) {
      setExperienceMessage("teacherExperienceConfigMessage", "未找到该产品的体验额度配置，请刷新页面后重试。", "error");
      return;
    }
    if (row.productStatus !== "ACTIVE") {
      setExperienceMessage("teacherExperienceConfigMessage", "该产品已封存，当前配置仅保留作历史查询。", "error");
      return;
    }
    if (experience.deletingProductId) return;
    if (!canManageTeacherExperience("deleteTeacherExperienceEntitlement", "teacherExperienceConfigMessage", "体验额度删除")) return;
    if (!window.confirm(`确认删除“${rowProductLabel(row)}”的体验额度配置？\n\n将停止该产品的后续体验和月初更新；此前的体验、充值和变更历史会完整保留。删除后可重新配置。`)) return;
    if (!window.CloudBasePhoneAuth?.deleteTeacherExperienceEntitlement) {
      setExperienceMessage("teacherExperienceConfigMessage", "删除体验额度服务尚未加载，请部署最新后台后重试。", "error");
      return;
    }
    experience.deletingProductId = row.productId;
    renderExperienceRows();
    setExperienceMessage("teacherExperienceConfigMessage", `正在删除“${rowProductLabel(row)}”的体验额度配置…`);
    try {
      await window.CloudBasePhoneAuth.deleteTeacherExperienceEntitlement({ teacherId: teacherId(), productId: row.productId });
      if ($("teacherExperienceRechargeProduct").value === row.productId) closeRecharge();
      setExperienceMessage("teacherExperienceConfigMessage", `已删除“${rowProductLabel(row)}”的体验额度配置；现在可重新配置该产品。历史体验和充值记录仍会保留。`, "success");
      await loadTeacherExperience({ preserveMessage: true });
    } catch (error) {
      setExperienceMessage("teacherExperienceConfigMessage", error?.message || "体验额度配置删除失败。", "error");
    } finally {
      experience.deletingProductId = "";
      renderExperienceRows();
    }
  }

  function renderError(message) {
    $("staffDetailContent").innerHTML = `<div class="staff-profile-error"><strong>无法打开人员主页</strong><span>${escapeHtml(message)}</span></div>`;
    $("staffStatusHint").textContent = "未读取到可操作的账号。";
    document.querySelector(".staff-status-panel")?.setAttribute("hidden", "");
    document.querySelector(".staff-global-panel")?.setAttribute("hidden", "");
  }

  function render() {
    document.querySelector(".staff-status-panel")?.removeAttribute("hidden");
    const status = isStaffArchived() ? "封存" : "活跃";
    const isTeacher = role === "teacher";
    const staffName = stringValue(staff, ["staff_name", "teacher_name"], labels[role]);
    const initials = Array.from(staffName.trim() || labels[role]).slice(0, 1).join("");
    $("staffDetailEyebrow").textContent = isTeacher ? "老师主页" : "人员主页";
    $("staffDetailEyebrow").hidden = isTeacher;
    $("staffDetailTitle").textContent = isTeacher ? "老师主页" : `${staffName} · ${labels[role]}主页`;
    $("staffDetailSubtitle").textContent = isTeacher
      ? ""
      : "总部查看该账号自身范围的数据与账号安全。";
    $("staffDetailSubtitle").hidden = isTeacher;
    $("backToManagement").href = pages[role];
    $("backToManagement").textContent = `返回${isTeacher ? "老师管理" : "总部管理"}`;
    document.title = isTeacher ? "老师主页" : `${labels[role]}主页`;
    document.querySelector(".staff-profile-workspace")?.setAttribute("aria-label", `${labels[role]}档案与账号管理`);
    $("staffSectionTabs").hidden = !isTeacher;
    if (isTeacher) setStaffSection(work.section);
    $("staffSecurityTitle").textContent = `${labels[role]}账号管理`;
    $("staffDetailContent").innerHTML = isTeacher
      ? `<section class="teacher-profile-hero">
          <div class="teacher-profile-avatar" aria-hidden="true">${escapeHtml(initials)}</div>
          <div class="teacher-profile-copy">
            <p class="teacher-profile-kicker">老师档案</p>
            <div class="teacher-profile-name-row"><h2>${escapeHtml(staffName)}</h2><span class="teacher-profile-status ${status === "活跃" ? "active" : "archived"}">${status}</span></div>
            <dl class="teacher-profile-meta">
              <div><dt>联系电话</dt><dd>${escapeHtml(staff.phone || "未填写")}</dd></div>
            </dl>
          </div>
        </section>`
      : `<section class="teacher-profile-hero staff-profile-generic">
          <div class="teacher-profile-avatar" aria-hidden="true">${escapeHtml(initials)}</div>
          <div class="teacher-profile-copy">
            <p class="teacher-profile-kicker">${escapeHtml(labels[role])}账号</p>
            <div class="teacher-profile-name-row"><h2>${escapeHtml(staffName)}</h2><span class="teacher-profile-status ${status === "活跃" ? "active" : "archived"}">${status}</span></div>
            <dl class="teacher-profile-meta">
              <div><dt>业务编号</dt><dd>${escapeHtml(stringValue(staff, ["person_code"], "未分配"))}</dd></div>
              <div><dt>联系电话</dt><dd>${escapeHtml(staff.phone || "未填写")}</dd></div>
              <div><dt>密码状态</dt><dd>${escapeHtml(credentialStatus())}</dd></div>
              <div><dt>账号编号</dt><dd>${escapeHtml(staff.auth_uid || "未记录")}</dd></div>
            </dl>
          </div>
        </section>`;
    const statusAction = $("staffStatusAction");
    statusAction.hidden = false;
    statusAction.textContent = status === "活跃" ? `封存${labels[role]}` : `激活${labels[role]}`;
    statusAction.classList.toggle("danger-button", status === "活跃");
    statusAction.classList.toggle("secondary-button", status !== "活跃");
    statusAction.disabled = false;
    statusAction.title = "";
    const baseStatusHint = status === "活跃"
      ? "封存后该人员无法登录，历史业务记录和体验额度记录都会保留。" + (isTeacher ? "老师将退出小组；组长同时取消资格并释放全部成员，恢复不自动归组。" : "")
      : "激活后该人员可再次登录；历史业务记录保持不变。";
    delete $("staffStatusHint").dataset.tone;
    $("staffStatusHint").textContent = staff.auth_uid
      ? baseStatusHint
      : `${baseStatusHint} 该历史老师尚未关联登录账号，因此暂不能重置密码。`;
    const credentialAction = $("staffCredentialAction");
    credentialAction.hidden = !staff.auth_uid;
    credentialAction.textContent = "重置临时密码";
    if(isTeacher)window.TeacherTeamManagement?.mount({teacherId:teacherId(),archived:isStaffArchived(),onRevoked:()=>setStaffSection("basic")});
  }

  let faceViewEpoch = 0;
  async function loadTeacherFace() {
    if (role !== "teacher" || !staff || !$("teacherFacePanel")) return;
    const epoch = ++faceViewEpoch, id = teacherId(), image = $("teacherProfileFace");
    $("teacherFacePanel").hidden = false;
    image.hidden = true; image.removeAttribute("src");
    $("teacherFaceState").textContent = "正在读取人脸档案…";
    $("refreshTeacherFace").disabled = true;
    try {
      const result = await window.CloudBasePhoneAuth.getTeacherFaceProfile(id);
      if (epoch !== faceViewEpoch || id !== teacherId()) return;
      if (result.photoUrl) { image.src = result.photoUrl; image.hidden = false; }
      $("teacherFaceState").textContent = result.enrolled ? `更新时间：${formatDateTime(result.updatedAt)}` : "尚未录入人脸，老师可登录小程序后自行录入。";
    } catch (e) { if (epoch === faceViewEpoch) $("teacherFaceState").textContent = e.message || "人脸档案读取失败，请重试。"; }
    finally { if (epoch === faceViewEpoch) $("refreshTeacherFace").disabled = false; }
  }
  $("refreshTeacherFace")?.addEventListener("click", loadTeacherFace);
  $("teacherProfileFace")?.addEventListener("error", () => {
    $("teacherProfileFace").hidden = true; $("teacherProfileFace").removeAttribute("src");
    $("teacherFaceState").textContent = "照片链接已失效，请刷新照片。";
  });
  window.addEventListener("pagehide", () => { ++faceViewEpoch; $("teacherProfileFace")?.removeAttribute("src"); });
  async function load() {
    if (!labels[role] || !personId) {
      renderError("缺少人员身份或编号。");
      return false;
    }
    try {
      const records = await window.CloudBasePhoneAuth.listStaff(role);
      staff = records.find((item) => [item.auth_uid, item.id, item.staff_id, item.teacher_id, item.teacher_code, item.person_code]
        .map((value) => String(value || "").trim())
        .includes(personId));
      if (!staff) {
        renderError("未找到该人员，可能已被删除或无权查看。");
        return false;
      }
      render();
      if (role === "teacher") { void loadTeacherFace(); await loadTeacherExperience(); }
      return true;
    } catch (error) {
      console.warn("人员资料读取失败", error);
      renderError("人员资料读取失败，请刷新页面后重试；如刚执行过状态操作，请先确认数据库当前状态，避免重复提交。");
      return false;
    }
  }

  let passwordSaving = false;
  function closePasswordForm() {
    $("staffPasswordForm").hidden = true;
    $("staffNewPassword").value = "";
    $("staffNewPassword").type = "password";
    $("toggleStaffPassword").textContent = "显示";
    $("staffCredentialAction").setAttribute("aria-expanded", "false");
  }
  $("staffCredentialAction").addEventListener("click", () => {
    if (passwordSaving) return;
    $("staffPasswordMessage").textContent = "";
    const open = $("staffPasswordForm").hidden;
    closePasswordForm();
    if (open) {
      $("staffPasswordForm").hidden = false;
      $("staffCredentialAction").setAttribute("aria-expanded", "true");
      $("staffNewPassword").focus();
    }
  });
  $("cancelStaffPassword").addEventListener("click", () => { if (!passwordSaving) closePasswordForm(); });
  $("toggleStaffPassword").addEventListener("click", () => {
    const visible = $("staffNewPassword").type === "text";
    $("staffNewPassword").type = visible ? "password" : "text";
    $("toggleStaffPassword").textContent = visible ? "显示" : "隐藏";
  });
  $("staffPasswordForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (passwordSaving) return;
    if (!staff?.auth_uid) return;
    if (!hasPhoneAuthMethod("resetStaffPassword")) {
      $("staffPasswordMessage").textContent = "密码重置服务尚未加载，请刷新本页。";
      return;
    }
    const newPassword = $("staffNewPassword").value;
    const groups = [/[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z\d]/].filter((rule) => rule.test(newPassword)).length;
    if (newPassword.length < 8 || newPassword.length > 32 || groups < 3) {
      $("staffPasswordMessage").textContent = "密码需为 8–32 位，且至少包含三类字符。";
      return;
    }
    const button = $("saveStaffPassword");
    passwordSaving = true;
    $("staffNewPassword").disabled = true;
    $("cancelStaffPassword").disabled = true;
    setButtonPending(button, true, "正在重置…");
    try {
      await window.CloudBasePhoneAuth.resetStaffPassword({ uid: staff.auth_uid, newPassword });
      staff.password_change_required = true;
      staff.password_changed_at = new Date().toISOString();
      render();
      closePasswordForm();
      $("staffPasswordMessage").textContent = "临时密码已保存，请通过安全渠道告知本人。";
    } catch (error) {
      $("staffPasswordMessage").textContent = error?.message || "密码重置失败，请稍后重试。";
    } finally {
      passwordSaving = false;
      $("staffNewPassword").disabled = false;
      $("cancelStaffPassword").disabled = false;
      setButtonPending(button, false);
      button.disabled = false;
    }
  });

  $("staffStatusAction").addEventListener("click", async () => {
    if (!staff) return;
    const masterId = role === "teacher" ? teacherId() : "";
    const canUpdateByAccount = Boolean(staff.auth_uid && hasPhoneAuthMethod("setStaffStatus"));
    const canUpdateByMaster = Boolean(masterId && hasPhoneAuthMethod("setMasterStatus"));
    if (!canUpdateByAccount && !canUpdateByMaster) {
      window.alert("账号状态服务尚未加载，或该老师缺少可用编号。请部署最新后台后刷新本页。");
      return;
    }
    const archived = isStaffArchived();
    const next = archived ? "ACTIVE" : "ARCHIVED";
    const text = archived ? "激活" : "封存";
    if (!window.confirm(`确认${text}${labels[role]}“${staffDisplayName()}”？`)) return;
    const button = $("staffStatusAction");
    setButtonPending(button, true, `${text}中…`);
    setStaffStatusFeedback(`正在${text}${labels[role]}“${staffDisplayName()}”…`, "pending");
    let requestError = null;
    try {
      // A login-bound teacher is updated through the dedicated account path,
      // which mirrors the teacher master status and CloudBase credential.
      if (canUpdateByAccount) {
        await window.CloudBasePhoneAuth.setStaffStatus({ uid: staff.auth_uid, phone: staff.phone, status: next });
      } else if (canUpdateByMaster) {
        await window.CloudBasePhoneAuth.setMasterStatus({ teacherId: masterId, status: next });
      } else {
        throw new Error("老师状态服务未加载，请刷新页面后重试。");
      }
    } catch (error) {
      requestError = error;
      console.warn(`${text}${labels[role]}请求未确认`, error);
    }
    const refreshed = await load();
    const actualArchived = staff ? isStaffArchived() : archived;
    const expectedArchived = next === "ARCHIVED";
    if (refreshed && actualArchived === expectedArchived) {
      closeRecharge();
      // The database refresh above is authoritative. Keep transport failures in
      // the console for diagnostics, but show users only the confirmed result.
      setStaffStatusFeedback(`${labels[role]}已${expectedArchived ? "封存" : "激活"}。`, "success");
    } else {
      setStaffStatusFeedback(actionableStaffStatusError(requestError, text, refreshed, actualArchived), "error");
    }
    setButtonPending(button, false);
    button.disabled = false;
  });

  $("teacherExperienceConfigForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!canManageTeacherExperience("upsertTeacherExperienceEntitlement", "teacherExperienceConfigMessage", "体验额度配置")) return;
    const productId = $("teacherExperienceProduct").value;
    const monthlyAllowance = Number($("teacherExperienceMonthlyCount").value);
    if (!productId || !Number.isInteger(monthlyAllowance) || monthlyAllowance < 0 || monthlyAllowance > 99999) {
      return setExperienceMessage("teacherExperienceConfigMessage", "请选择产品，并填写 0 至 99,999 的整数体验次数。", "error");
    }
    const button = $("saveTeacherExperienceConfig");
    experience.savingConfig = true;
    setButtonPending(button, true, "正在保存…");
    renderExperienceProductSelect();
    setExperienceMessage("teacherExperienceConfigMessage", "正在保存体验额度配置…");
    try {
      await window.CloudBasePhoneAuth.upsertTeacherExperienceEntitlement({ teacherId: teacherId(), productId, monthlyAllowance });
      $("teacherExperienceMonthlyCount").value = "";
      setExperienceMessage("teacherExperienceConfigMessage", `体验额度已保存并立即生效：该产品当前可用次数现为 ${monthlyAllowance} 次；之后会在每月 1 日 00:00 按此基础额度更新。`, "success");
      await loadTeacherExperience({ preserveMessage: true });
    } catch (error) {
      setExperienceMessage("teacherExperienceConfigMessage", error?.message || "体验额度配置保存失败。", "error");
    } finally {
      experience.savingConfig = false;
      setButtonPending(button, false);
      renderExperienceProductSelect();
    }
  });

  $("teacherExperienceRechargeForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!canManageTeacherExperience("rechargeTeacherExperienceEntitlement", "teacherExperienceRechargeMessage", "体验次数充值")) return;
    const productId = $("teacherExperienceRechargeProduct").value;
    const unitCount = Number($("teacherExperienceRechargeCount").value);
    const note = $("teacherExperienceRechargeNote").value.trim();
    if (!productId || !Number.isInteger(unitCount) || unitCount < 1 || unitCount > 99999) {
      return setExperienceMessage("teacherExperienceRechargeMessage", "请填写 1 至 99,999 的整数充值次数。", "error");
    }
    const button = $("saveTeacherExperienceRecharge");
    experience.savingRecharge = true;
    setButtonPending(button, true, "正在充值…");
    renderExperienceRechargeProductSelect();
    syncExperienceRechargeControls();
    setExperienceMessage("teacherExperienceRechargeMessage", "正在为老师充值体验次数…");
    try {
      await window.CloudBasePhoneAuth.rechargeTeacherExperienceEntitlement({
        teacherId: teacherId(), productId, unitCount, note,
        clientRequestId: experience.rechargeRequestId || (experience.rechargeRequestId = requestId("teacher_experience_recharge"))
      });
      closeRecharge();
      setExperienceMessage("teacherExperienceConfigMessage", "老师体验次数已单独充值；客户余额未发生变化。", "success");
      await loadTeacherExperience({ preserveMessage: true });
    } catch (error) {
      setExperienceMessage("teacherExperienceRechargeMessage", error?.message || "体验次数充值失败。", "error");
    } finally {
      experience.savingRecharge = false;
      setButtonPending(button, false);
      renderExperienceRechargeProductSelect();
      syncExperienceRechargeControls();
    }
  });

  $("cancelTeacherExperienceRecharge")?.addEventListener("click", closeRecharge);
  ["teacherExperienceRechargeProduct", "teacherExperienceRechargeCount", "teacherExperienceRechargeNote"].forEach((id) => {
    $(id)?.addEventListener("input", () => { experience.rechargeRequestId = ""; });
  });
  $("teacherExperienceRechargeProduct")?.addEventListener("change", () => {
    experience.rechargeRequestId = "";
    const row = activeRechargeRows().find((item) => item.productId === $("teacherExperienceRechargeProduct").value) || null;
    setRechargeTarget(row);
  });
  document.querySelectorAll("[data-staff-section]").forEach((button) => button.addEventListener("click", () => setStaffSection(button.dataset.staffSection)));
  document.querySelectorAll("[data-work-mode]").forEach((button) => button.addEventListener("click", () => setWorkMode(button.dataset.workMode)));
  document.querySelectorAll("[data-work-shift]").forEach((button) => button.addEventListener("click", () => {
    const target = shiftMonth(work.month, Number(button.dataset.workShift));
    const maximum = (work.serverToday || shanghaiMonth()).slice(0, 7);
    if (target > maximum || target < "2020-01") return;
    work.month = target;
    work.selectedDate = "";
    void loadTeacherWorkMonth();
  }));
  ["staffWorkYear", "staffWorkMonth"].forEach((id) => $(id)?.addEventListener("change", () => {
    const target = `${$("staffWorkYear").value}-${$("staffWorkMonth").value}`;
    const maximum = (work.serverToday || shanghaiMonth()).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(target) || target > maximum) return populateWorkMonthSelectors();
    work.month = target;
    work.selectedDate = "";
    void loadTeacherWorkMonth();
  }));
  void load();
})();
