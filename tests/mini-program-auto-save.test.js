"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "../miniprogram-app/miniprogram");
const { readSaveResult } = require(path.join(root, "services/save-result"));
const view = page => fs.readFileSync(path.join(root, "pages", page, "index.wxml"), "utf8");

test("profile and account screens do not expose receipt handling as a user operation", () => {
  for (const page of ["customer-face", "teacher-face", "teacher-detail", "distributors", "teacher-create",
    "store-subaccounts", "store-edit", "store-subaccount-edit", "teacher-edit"]) {
    const wxml = view(page);
    assert.doesNotMatch(wxml, /核对保存结果|重新核对|核对后重新选图|重试保存|bindtap="(recover|retryRecovery|restartAfterReview)"/, page);
    if (["store-edit", "store-subaccount-edit", "teacher-edit"].includes(page)) {
      const actions = wxml.match(/<view class="edit-actions">([\s\S]*?)<\/view>/)[1];
      assert.equal(actions.match(/<button\b/g)?.length, 1, page);
      assert.match(actions, /bindtap="save"[^>]*disabled="[^"]*pending[^"]*">保存资料<\/button>/, page);
    }
  }
});

test("an old page cannot consume a delayed receipt or schedule a lookup for a new owner", async () => {
  let live = true, reads = 0;
  const read = async () => { reads++; live = false; return { completed: true }; };
  assert.equal(await readSaveResult(read, () => live), null);
  assert.equal(await readSaveResult(read, () => live), null);
  assert.equal(reads, 1);
});

test("an explicit failure or a password request never triggers another attempt", async () => {
  for (const status of [{ failed: true }, { needsPassword: true }]) {
    let reads = 0;
    const result = await readSaveResult(async () => { reads++; return status; }, () => true);
    assert.equal(result, status);
    assert.equal(reads, 1);
  }
});
