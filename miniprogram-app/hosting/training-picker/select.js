"use strict";
(() => {
  let fragment = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  const get = id => document.getElementById(id);
  const input = get("input"), title = get("title"), publish = get("publish"), bar = get("bar");
  const teacher = get("teacher"), partner = get("partner"), mark = get("watermark");
  function say(text, error = false) {
    get("status").textContent = text;
    get("status").className = error ? "error" : "";
  }
  let target, request;
  try {
    const form = JSON.parse(decodeURIComponent(fragment));
    fragment = "";
    const url = new URL(form.url);
    const path = /^\/v1\/storages\/object\/upload\/sign\/training-materials\/training-materials\/\d{4}\/local-[1-9]\d*-([\w-]{16,64})\.pdf$/.exec(url.pathname);
    if (!/^https:\/\/[a-z0-9-]+\.api\.tcloudbasegateway\.com$/.test(url.origin) ||
        !path || path[1] !== form.clientRequestId || url.username || url.password || !url.searchParams.get("token") ||
        typeof form.title !== "string" ||
        !["teacherVisible", "partnerVisible", "watermarkEnabled"].every(key => typeof form.settings?.[key] === "boolean")) throw new Error();
    target = form.url;
    request = form.clientRequestId;
    title.value = form.title;
    teacher.checked = form.settings.teacherVisible;
    partner.checked = form.settings.partnerVisible;
    mark.checked = form.settings.watermarkEnabled;
  } catch (_) {
    get("choose").hidden = get("prompt").hidden = true;
    say("请从小程序总部的文件学习进入。", true);
    return;
  }

  let file, bridge, receipt, validating = false, sending = false, returning = false;
  let autoTitle = !title.value.trim();
  function refresh() {
    teacher.parentNode.classList.toggle("checked", teacher.checked);
    partner.parentNode.classList.toggle("checked", partner.checked);
    get("scope").textContent = teacher.checked || partner.checked ? "门店含主账号和子账号" : "仅总部可见";
    get("state").textContent = mark.checked ? "已开启" : "已关闭";
    publish.disabled = !file || !bridge || sending || validating || !title.value.trim();
  }
  teacher.onchange = partner.onchange = mark.onchange = refresh;
  title.oninput = () => { autoTitle = !title.value.trim(); refresh(); };
  refresh();

  // The browser owns the file. Do not read its contents beyond the PDF
  // signature or send any bytes until the user presses the publish button.
  input.disabled = false;
  input.onchange = async () => {
    const chosen = input.files[0];
    if (!chosen || sending) return;
    file = null;
    validating = true;
    refresh();
    get("form").hidden = true;
    get("prompt").hidden = false;
    get("heading").textContent = "本地文件";
    get("change").textContent = "打开文件夹";
    say("");
    try {
      if (!/\.pdf$/i.test(chosen.name) || chosen.size < 8 || chosen.size > 104857600 ||
          await chosen.slice(0, 5).text() !== "%PDF-") throw new Error();
      if (input.files[0] !== chosen) return;
      file = chosen;
      if (autoTitle) title.value = Array.from(chosen.name.replace(/\.pdf$/i, "").trim()).slice(0, 160).join("");
      get("name").textContent = file.name;
      get("size").textContent = file.size < 1048576 ? Math.ceil(file.size / 1024) + " KB" : (file.size / 1048576).toFixed(1) + " MB";
      get("heading").textContent = "发布资料";
      get("change").textContent = "重新选择 PDF";
      get("prompt").hidden = true;
      get("form").hidden = false;
      if (!bridge) say(bridgeError || "正在连接微信…", !!bridgeError);
    } catch (_) {
      if (input.files[0] === chosen) say("请选择不超过 100 MB 的有效 PDF。", true);
    } finally {
      if (input.files[0] === chosen) {
        validating = false;
        refresh();
      }
    }
  };

  // postMessage is delivered when the web-view closes. The mini program
  // already holds its own reference and never takes a URL from this message.
  function returnReceipt() {
    if (returning) return;
    returning = true;
    publish.disabled = true;
    const retryReturn = () => {
      returning = false;
      publish.textContent = "返回小程序";
      publish.disabled = false;
      say("未能自动返回，请重试返回。无需重新上传。", true);
    };
    const timer = setTimeout(retryReturn, 8000);
    try {
      bridge.postMessage({
        data: receipt,
        success() {
          clearTimeout(timer);
          say("正在返回小程序确认发布。若未自动返回，请点左上角返回。");
          bridge.navigateBack({ delta: 1, fail: retryReturn });
        },
        fail() { clearTimeout(timer); retryReturn(); }
      });
    } catch (_) { clearTimeout(timer); retryReturn(); }
  }

  publish.onclick = () => {
    if (receipt) return returnReceipt();
    if (!file || !bridge || validating || sending || !title.value.trim()) return;
    const submission = {
      type: "trainingPdfSubmitted", clientRequestId: request, title: title.value.trim(),
      settings: { teacherVisible: teacher.checked, partnerVisible: partner.checked, watermarkEnabled: mark.checked }
    };
    sending = true;
    for (const field of [input, title, teacher, partner, mark, publish]) field.disabled = true;
    publish.textContent = "正在上传…";
    bar.removeAttribute("value");
    bar.hidden = false;
    say("请保持本页打开。");
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", target);
    xhr.timeout = 180000;
    xhr.setRequestHeader("Content-Type", "application/pdf");
    xhr.upload.onprogress = e => {
      if (!e.lengthComputable || !e.total) return;
      bar.value = Math.floor(100 * e.loaded / e.total);
      publish.textContent = bar.value === 100 ? "正在确认…" : "已上传 " + bar.value + "%";
    };
    const failure = () => {
      bar.hidden = true;
      publish.textContent = "上传失败";
      say("文件未上传，请返回后重新选择。", true);
    };
    xhr.onloadend = () => {
      // A lost response can follow a successful PUT. Verify the same object
      // on the server instead of transferring it twice.
      if (xhr.status >= 400 && xhr.status < 500 && xhr.status !== 409) return failure();
      target = "";
      receipt = submission;
      if (xhr.status >= 200 && xhr.status < 300) bar.value = 100;
      else bar.removeAttribute("value");
      publish.textContent = "正在确认…";
      returnReceipt();
    };
    try { xhr.send(file); } catch (_) { failure(); }
  };

  // Never load the bridge while the signed fragment is still in the address.
  let bridgeError = "";
  function unavailable() {
    bridgeError = "微信连接失败，请返回后重试或从微信聊天选择。";
    say(bridgeError, true);
  }
  const sdk = document.createElement("script");
  sdk.integrity = "sha384-bhnoAf0QbZ3a4P9JqPJNMlBxDP0bxxqnuRLFdwyTOUOUqCcvFKk6Jv4M+x9r+P+d";
  sdk.crossOrigin = "anonymous";
  sdk.src = "https://res.wx.qq.com/open/js/jweixin-1.6.0.js";
  const connectionTimer = setTimeout(() => { if (!bridge) unavailable(); }, 12000);
  sdk.onerror = unavailable;
  sdk.onload = () => {
    const mini = window.wx?.miniProgram;
    if (!mini?.getEnv || !mini.postMessage || !mini.navigateBack) return unavailable();
    mini.getEnv(env => {
      if (!env.miniprogram) return unavailable();
      clearTimeout(connectionTimer);
      bridge = mini;
      if (file || bridgeError) say("");
      refresh();
    });
  };
  document.head.appendChild(sdk);
  // Some hosts preserve a user gesture on navigation. Otherwise the file
  // input itself covers the entire button, so the next tap opens Files.
  try { input.showPicker?.(); } catch (_) { /* Direct tap required. */ }
})();
