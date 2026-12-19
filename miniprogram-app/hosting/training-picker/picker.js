"use strict";
(() => {
  // The fragment never reaches static hosting. Remove it before any bridge
  // loads. This page has no CloudBase login, list, read or publish authority.
  let target = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  const get = id => document.getElementById(id);
  const input = get("input"), select = get("select"), upload = get("upload"), bar = get("progress");
  const say = (text, error = false) => {
    get("status").className = error ? "error" : "";
    get("status").textContent = text;
  };
  try {
    target = decodeURIComponent(target);
    const url = new URL(target);
    if (!/^https:\/\/[a-z0-9-]+\.api\.tcloudbasegateway\.com$/.test(url.origin) ||
        !/^\/v1\/storages\/object\/upload\/sign\/training-materials\/training-materials\/\d{4}\/local-[1-9]\d*-[\w-]{16,64}\.pdf$/.test(url.pathname) ||
        url.username || url.password || !url.searchParams.get("token")) throw new Error();
  } catch (_) {
    say("请从小程序总部的文件学习进入。", true);
    return;
  }
  let file, sending = false;
  select.disabled = false;
  select.onclick = () => input.click();
  input.onchange = async () => {
    const chosen = input.files[0];
    if (sending || !chosen) return;
    upload.disabled = true;
    file = null;
    get("name").textContent = "";
    if (!/\.pdf$/i.test(chosen.name) || chosen.size < 8 || chosen.size > 104857600) {
      say("请选择不超过 100 MB 的 PDF。", true);
      return;
    }
    try {
      if (await chosen.slice(0, 5).text() !== "%PDF-") throw new Error();
      if (input.files[0] !== chosen) return;
      file = chosen;
      get("name").textContent = file.name + " · " + (file.size / 1048576).toFixed(2) + " MB";
      say("");
      upload.disabled = false;
    } catch (_) { say("无法识别此文件，请重新选择 PDF。", true); }
  };
  function finish(ok) {
    target = "";
    upload.hidden = select.hidden = true;
    say(ok ? "文件已上传，正在返回小程序发布。若未自动返回，请点左上角返回。"
      : "上传结果待确认，请点左上角返回，小程序会自动检查。", !ok);
    if (!ok) return;
    const sdk = document.createElement("script");
    sdk.integrity = "sha384-bhnoAf0QbZ3a4P9JqPJNMlBxDP0bxxqnuRLFdwyTOUOUqCcvFKk6Jv4M+x9r+P+d";
    sdk.crossOrigin = "anonymous";
    sdk.src = "https://res.wx.qq.com/open/js/jweixin-1.6.0.js";
    sdk.onload = () => window.wx?.miniProgram?.navigateBack({ delta: 1 });
    document.head.appendChild(sdk);
  }
  upload.onclick = () => {
    if (!file || sending) return;
    sending = select.disabled = upload.disabled = true;
    bar.hidden = false;
    say("正在上传，请保持本页打开。");
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", target);
    xhr.timeout = 180000;
    xhr.setRequestHeader("Content-Type", "application/pdf");
    xhr.upload.onprogress = e => {
      if (!e.lengthComputable || !e.total) return;
      bar.value = Math.floor(100 * e.loaded / e.total);
      say(bar.value === 100 ? "等待云端确认…" : "正在上传 " + bar.value + "%");
    };
    xhr.onloadend = () => finish(xhr.status >= 200 && xhr.status < 300);
    try { xhr.send(file); } catch (_) { finish(false); }
  };
})();
