const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "../miniprogram-app/miniprogram");
const app = JSON.parse(fs.readFileSync(path.join(root, "app.json"), "utf8"));
const owner = (file) => app.subPackages.find((pkg) => file.startsWith(path.join(root, pkg.root) + path.sep));

test("WXSS imports resolve within the current package or its accessible main package", () => {
  function check(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!["node_modules", "miniprogram_npm"].includes(entry.name)) check(file);
        continue;
      }
      if (!entry.name.endsWith(".wxss")) continue;
      const css = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const [, spec] of css.matchAll(/@import\s+["']([^"']+)["']/g)) {
        const target = spec.startsWith("/") ? path.join(root, spec) : path.resolve(dir, spec);
        const label = `${path.relative(root, file)} imports ${spec}`;
        assert.ok(target.startsWith(root + path.sep) && fs.statSync(target, { throwIfNoEntry: false })?.isFile(), label);
        const from = owner(file);
        const to = owner(target);
        assert.ok(from === to || (!to && !from?.independent), label);
      }
    }
  }
  check(root);
});

test("all six account forms include the shared main-package styles before their overrides", () => {
  for (const page of ["teacher-create", "teacher-edit", "store-create", "store-edit", "store-subaccounts", "store-subaccount-edit"]) {
    const css = fs.readFileSync(path.join(root, "pages", page, "index.wxss"), "utf8");
    assert.ok(css.startsWith('@import "../../styles/account-form.wxss";'), page);
  }
});
