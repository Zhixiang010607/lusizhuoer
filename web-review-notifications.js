(() => {
  "use strict";
  const KEYS = ["purchase", "recharge", "refund", "verification"];

  function decode(value) {
    const counts = {};
    for (const key of KEYS) {
      const n = Number(value?.counts?.[key]);
      if (!Number.isSafeInteger(n) || n < 0) throw Error("审核数量读取不完整");
      counts[key] = n;
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    if (!Number.isSafeInteger(total) || Number(value.total) !== total || !value.revision) throw Error("审核数量读取不完整");
    return { counts, total, revision: String(value.revision) };
  }
  let loadingSDK, closingSDK = Promise.resolve();
  function loadSDK() {
    if (!loadingSDK) loadingSDK = new Promise((resolve,reject)=>{
      const script = document.createElement("script");
      script.src = "assets/vendor/tencent-lite-chat-basic-4.4.11.js";
      script.onload = () => resolve(window.TencentCloudChat);
      script.onerror = () => { loadingSDK = null; reject(new Error("IM unavailable")); };
      document.head.appendChild(script);
    });
    return loadingSDK;
  }
  function connectWeb(change, unavailable) {
    let chat, stopped=false, online=false;
    const subscriptions=[];
    function stop() {
      if (stopped) return;
      stopped=true;
      if (!chat) return;
      for (const [name,fn] of subscriptions) chat.off(name,fn);
      closingSDK=Promise.resolve().then(()=>chat.destroy()).catch(()=>{});
    }
    function ready() {
      if (!stopped && !online) {online=true;change();}
    }
    function failed() {
      if (!stopped) { stop(); unavailable(); }
    }
    async function connect() {
      const [sdk, ticket]=await Promise.all([loadSDK(),window.CloudBasePhoneAuth.getReviewIMTicket()]);
      await closingSDK;
      if (stopped) return;
      const {SDKAppID,userID,userSig}=ticket;
      chat=sdk.create({SDKAppID});
      chat.setLogLevel(4);
      function listen(name,fn) { chat.on(name,fn); subscriptions.push([name,fn]); }
      listen(sdk.EVENT.SDK_READY,ready);
      listen(sdk.EVENT.SDK_NOT_READY,()=>{online=false;});
      listen(sdk.EVENT.NET_STATE_CHANGE,event=>{
        if (event.data?.state!==sdk.TYPES.NET_STATE_CONNECTED) online=false;
        else if (chat.isReady()) ready();
      });
      listen(sdk.EVENT.MESSAGE_RECEIVED,event=>{
        if (!stopped && Array.isArray(event.data) && event.data.some(m=>m.from==="administrator" &&
            m.to===userID && m.type===sdk.TYPES.MSG_CUSTOM && m.payload?.data==="pending-reviews-changed-v1")) change();
      });
      listen(sdk.EVENT.KICKED_OUT,failed);
      await chat.login({userID,userSig});
      if (!stopped && chat.isReady()) ready();
    }
    connect().catch(failed);
    return stop;
  }
  // Web-native lifecycle; no Mini Program session or platform code is imported.
  function createController({ owner, visible, read, render, connect = connectWeb, setTimer = setTimeout, clearTimer = clearTimeout }) {
    let account = "", generation = 0, running = null, timer = null, forbidden = false, stopped = false;
    const clear = () => { if (timer !== null) clearTimer(timer); timer = null; };
    const valid = () => !stopped && Boolean(account) && owner() === account && visible();
    let release=null, connection=0;
    function disconnect() {
      connection++;
      clear();
      if (release) { release(); release=null; }
    }
    function listen() {
      if (release || !valid() || forbidden) return;
      const token=++connection;
      release=connect(()=>{
        if (token!==connection || !valid() || timer!==null) return;
        timer=setTimer(()=>{
          timer=null;
          if (valid() && token===connection) void refresh(true);
        },200);
      },()=>{
        if (token!==connection) return;
        disconnect();
        if (valid()) render(null, "实时提醒暂不可用，点击重试");
      });
    }
    function refresh(force = false) {
      if (stopped) return Promise.resolve();
      const current = owner();
      if (current !== account) { account = current; generation++; forbidden = false; disconnect(); render(null); }
      if (!valid()) { disconnect(); return Promise.resolve(); }
      if (force) clear();
      listen();
      if (force || !running) generation++;
      if (force) render(null);
      if (running) return running;
      const task = (async () => {
        while (valid()) {
          const requested = generation, expectedOwner = account;
          try {
            const result = decode(await read());
            if (requested !== generation || expectedOwner !== account) continue;
            if (valid()) { forbidden = false; render(result); }
            return;
          } catch (error) {
            if (requested !== generation || expectedOwner !== account) continue;
            if (!valid()) return;
            forbidden = ["ARCHIVED_ACCOUNT", "FORBIDDEN", "UNAUTHENTICATED", "UNASSIGNED_IDENTITY", "ACCOUNT_ARCHIVED", "AUTH_SESSION_CHANGED"].includes(String(error?.code || ""));
            if (forbidden) disconnect();
            render(null, "待审核数量更新失败，点击重试");
            return;
          }
        }
      })();
      running = task;
      task.finally(() => {
        if (running === task) running = null;
      });
      return task;
    }
    function pause() { generation++; disconnect(); render(null); }
    function stop() { stopped = true; pause(); }
    return { refresh, pause, stop };
  }
  function start() {
    if (window.WebReviewNotifications.controller) return;
    function owner() {
      if (document.documentElement.dataset.authRedirecting === "true") return "";
      try { const s = JSON.parse(sessionStorage.getItem("prototypeSession") || "null"); return s?.role === "hq" ? String(s.cloudbaseUserId || s.account || "") : ""; } catch (_) { return ""; }
    }
    const controller = createController({
      owner, visible: () => document.visibilityState === "visible",
      read: () => window.CloudBasePhoneAuth.getPendingReviewCounts(),
      render: (data, error = "") => {
        document.querySelectorAll("[data-review-badge]").forEach((badge) => {
          const count = data ? Number(badge.dataset.reviewBadge === "total" ? data.total : data.counts[badge.dataset.reviewBadge]) : 0;
          badge.hidden = !error && count === 0;
          badge.textContent = error ? "!" : count > 99 ? "99+" : String(count);
          badge.title = error || `${count} 条待审核`;
          badge.setAttribute("aria-label", badge.title);
          badge.dataset.retry = error ? "true" : "false";
        });
      }
    });
    window.WebReviewNotifications.controller = controller;
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" ? controller.refresh(true) : controller.pause());
    window.addEventListener("focus", () => controller.refresh(true));
    window.addEventListener("pageshow", () => controller.refresh(true));
    window.addEventListener("pagehide", () => controller.pause());
    window.addEventListener("workspace-review-completed", () => controller.refresh(true));
    window.addEventListener("storage", (event) => { if (event.key === "lusizhuoerActiveAuth") controller.refresh(true); });
    document.addEventListener("click", (event) => {
      if (event.target.closest?.('[data-review-badge][data-retry="true"]')) void controller.refresh(true);
    });
    void controller.refresh(true);
  }
  window.WebReviewNotifications = { start, createController, decode, connectWeb };
})();
