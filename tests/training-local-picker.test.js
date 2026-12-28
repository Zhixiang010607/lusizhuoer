"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const base = "miniprogram-app/hosting/training-picker/";
const html = fs.readFileSync(base + "select.html", "utf8");
const script = fs.readFileSync(base + "select.js", "utf8");
const request = "training-qa-123456789";
const url = "https://qa.api.tcloudbasegateway.com/v1/storages/object/upload/sign/training-materials/training-materials/2026/local-9-" + request + ".pdf?token=fixture";
const settings = { teacherVisible: true, partnerVisible: true, watermarkEnabled: true };

function picker(options = {}) {
  const elements = {};
  for (const [, id] of html.matchAll(/id="(\w+)"/g)) {
    elements[id] = { parentNode: { classList: { toggle() {} } }, removeAttribute() {}, textContent: "" };
  }
  const submission = { title: "", url, clientRequestId: request, settings, ...options.form };
  const location = { pathname: "/training-picker/select.html", hash: "#" + encodeURIComponent(JSON.stringify(submission)) };
  const puts = [], messages = [], calls = [];
  const bridge = {
    getEnv: done => done({ miniprogram: true }),
    postMessage(opts) {
      messages.push(opts.data);
      if (options.postFails) opts.fail();
      else opts.success();
    },
    navigateBack: () => calls.push("back")
  };
  const document = {
    getElementById: id => elements[id], createElement: () => ({}),
    head: { appendChild(sdk) {
      assert.equal(location.hash, "");
      if (options.offline) sdk.onerror();
      else sdk.onload();
    } }
  };
  class XMLHttpRequest {
    constructor() { this.upload = {}; }
    open(method, destination) { assert.equal(method, "PUT"); assert.equal(destination, url); }
    setRequestHeader(key, value) { assert.deepEqual([key, value], ["Content-Type", "application/pdf"]); }
    send(file) { puts.push({ xhr: this, file }); }
  }
  const history = { replaceState(a, b, path) { assert.equal(path, location.pathname); location.hash = ""; } };
  elements.input.showPicker = () => { calls.push("picker"); throw Error("User gesture required"); };
  vm.runInNewContext(script, {
    document, location, history, URL, XMLHttpRequest, window: { wx: { miniProgram: bridge } },
    setTimeout: () => 1, clearTimeout() {}
  });
  async function choose(name, size = 9000, prefix = "%PDF-") {
    elements.input.files = name ? [{ name, size, slice(start, end) {
      assert.deepEqual([start, end], [0, 5]);
      return { text: async () => prefix };
    } }] : [];
    await elements.input.onchange();
  }
  return { ...elements, choose, puts, messages, calls };
}

test("picking or cancelling never transfers a PDF; only a submit sends bytes and final settings once", async () => {
  for (let mask = 0; mask < 8; mask++) {
    const h = picker();
    assert.deepEqual(h.calls, ["picker"]);
    assert.equal(h.input.disabled, false);
    await h.choose();
    await h.choose("入门.PDF");
    assert.equal(h.title.value, "入门");
    await h.choose("教案.pdf", 104857600);
    assert.equal(h.title.value, "教案");
    assert.equal(h.form.hidden, false);
    h.title.value = " 自定义标题 "; h.title.oninput();
    await h.choose("选定.pdf");
    assert.equal(h.title.value, " 自定义标题 ");
    h.teacher.checked = !!(mask & 1);
    h.partner.checked = !!(mask & 2);
    h.watermark.checked = !!(mask & 4);
    h.watermark.onchange();
    assert.equal(h.state.textContent, h.watermark.checked ? "已开启" : "已关闭");
    assert.equal(h.publish.disabled, false);
    assert.equal(h.puts.length + h.messages.length, 0);
    h.publish.onclick(); h.publish.onclick();
    assert.equal(h.puts.length, 1);
    const { xhr, file } = h.puts[0];
    assert.equal(file.name, "选定.pdf");
    assert.equal(xhr.timeout, 180000);
    xhr.upload.onprogress({ lengthComputable: true, loaded: 1, total: 4 });
    assert.equal(h.bar.value, 25);
    assert.equal(h.messages.length, 0);
    xhr.status = 201;
    xhr.onloadend();
    assert.deepEqual(JSON.parse(JSON.stringify(h.messages)), [{
      type: "trainingPdfSubmitted", clientRequestId: request, title: "自定义标题",
      settings: { teacherVisible: h.teacher.checked, partnerVisible: h.partner.checked, watermarkEnabled: h.watermark.checked }
    }]);
    assert.deepEqual(h.calls, ["picker", "back"]);
  }
});

test("failed bridge, invalid selection and stale file checks cannot enable transfer", async () => {
  const h = picker({ form: { title: "原有标题", settings: { ...settings, teacherVisible: false } } });
  assert.equal(h.teacher.checked, false);
  await h.choose("原稿.pdf");
  assert.equal(h.title.value, "原有标题");
  h.title.value = "  "; h.title.oninput(); h.publish.onclick();
  assert.equal(h.publish.disabled, true);
  for (const args of [["超限.pdf", 104857601], ["无效.pdf", 9, "other"], ["视频.mp4"], ["太小.pdf", 7]]) {
    await h.choose(...args);
    h.publish.onclick();
    assert.equal(h.publish.disabled, true);
  }
  await Promise.all([h.choose("晚到.pdf"), h.choose("最终.pdf")]);
  assert.equal(h.title.value, "最终");
  assert.equal(h.puts.length, 0);
  const offline = picker({ offline: true });
  await offline.choose("无网络.pdf");
  offline.publish.onclick();
  assert.equal(offline.puts.length, 0);
  assert.match(offline.status.textContent, /微信连接失败/);
  for (const form of [{ url: "https://invalid.example/" }, { clientRequestId: "wrong" }, { settings: {} }]) {
    assert.equal(picker({ form }).input.onchange, undefined);
  }
});

test("retries only return the receipt after a lost response; an expired upload cannot trigger publication", async () => {
  const options = { postFails: true };
  const h = picker(options);
  await h.choose("资料.pdf");
  h.publish.onclick();
  h.puts[0].xhr.status = 0;
  h.puts[0].xhr.onloadend();
  assert.equal(h.publish.textContent, "返回小程序");
  options.postFails = false;
  h.publish.onclick();
  assert.equal(h.puts.length, 1);
  assert.deepEqual(h.messages[0], h.messages[1]);
  assert.equal(h.calls.at(-1), "back");
  const expired = picker();
  await expired.choose("资料.pdf");
  expired.publish.onclick();
  expired.puts[0].xhr.status = 403;
  expired.puts[0].xhr.onloadend();
  assert.equal(expired.messages.length, 0);
  assert.equal(expired.status.className, "error");
});
