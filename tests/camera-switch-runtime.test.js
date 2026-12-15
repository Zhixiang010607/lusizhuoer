const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const mini = path.resolve(__dirname, "../miniprogram-app/miniprogram");
function camera(allowSwitch, kind = "camera-capture") {
  let spec; const calls = [], events = [];
  vm.runInNewContext(fs.readFileSync(path.join(mini, `components/${kind}/index.js`), "utf8"), {
    Component: value => spec = value,
    require: () => ({ prepareVerificationCapture: async () => { throw Error("unexpected processing after cancelled capture"); } }),
    wx: { chooseMedia(options) { calls.push(options); options.fail({ errMsg: "cancel" }); } }
  });
  const component = Object.assign({ properties: { allowSwitch }, data: JSON.parse(JSON.stringify(spec.data)),
    setData(patch) { Object.assign(this.data, patch); }, triggerEvent(name, detail) { events.push({ name, detail }); }
  }, spec.methods);
  return { component, calls, events };
}
test("switching clears the old capture and passes the selected camera only at the next live photo", async () => {
  const { component: c, calls, events } = camera(true);
  c._capture = { imageBase64: "old" }; c.data.captureReady = true;
  c.switchCamera(); assert.equal(c.data.cameraPosition, "back"); assert.equal(c.getCapture(), null);
  assert.equal(c.data.captureReady, false); assert.equal(events.at(-1).detail.ready, false);
  await c.takePhoto(); assert.equal(calls[0].camera, "back"); assert.deepEqual(Array.from(calls[0].sourceType), ["camera"]);
  c.switchCamera(); await c.takePhoto(); assert.equal(calls[1].camera, "front");
});
test("unapproved entries always request front and cannot switch, and active captures cannot switch", async () => {
  const { component: c, calls } = camera(false); c.switchCamera(); assert.equal(c.data.cameraPosition, "front");
  c.data.cameraPosition = "back"; await c.takePhoto(); assert.equal(calls[0].camera, "front");
  c.properties.allowSwitch = true; c.data.busy = true; c.switchCamera(); assert.equal(c.data.cameraPosition, "back");
});
test("only customer creation and normal verification use the original switch, customer photos use the dedicated profile picker", () => {
  const enabled = [];
  for (const name of fs.readdirSync(path.join(mini, "pages"))) {
    const file = path.join(mini, "pages", name, "index.wxml"); if (!fs.existsSync(file)) continue;
    const source = fs.readFileSync(file, "utf8"); if (source.includes("allow-switch=")) enabled.push(name);
  }
  assert.deepEqual(enabled.sort(), ["customer-create", "verification"]);
  assert.match(fs.readFileSync(path.join(mini, "pages/customer-face/index.wxml"), "utf8"), /<profile-photo-picker /);
  assert.match(fs.readFileSync(path.join(mini, "pages/verification/index.wxml"), "utf8"), /allow-switch="\{\{!experience && !supplement\}\}"/);
});

test("the normal-verification camera uses the same switch without changing photo processing", async () => {
  const { component: c, calls } = camera(true, "verification-camera-capture");
  c.switchCamera(); await c.takePhoto(); assert.equal(calls[0].camera, "back");
  assert.equal(c.getCapture(), null); assert.equal(c.data.busy, false);
});
