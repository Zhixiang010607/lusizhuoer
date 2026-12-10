"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../cloudfunctions/teacherCreate/index.js"), "utf8");
const signing = source.slice(source.indexOf("async function signTeacherPhoto("), source.indexOf("\nconst teacherFace ="));
const origin = "https://fixture-env.api.tcloudbasegateway.com";
const objectName = "attendance-teachers/AT-FIXTURE/1796880000000.jpg";
const pathname = `/v1/storages/object/sign/customer-photos/${objectName}`;
const query = "?token=fixture%2Btoken%2Fvalue&other=keep%20escaping";
function harness(single, batch) {
  const calls = [];
  const storage = { signObject: async args => { calls.push(args); return single; } };
  if (batch) storage.signObjects = async args => { calls.push(args); return batch; };
  const sandbox = { URL, process: { env: {} }, envId: () => "fixture-env", serviceRoleKey: () => "synthetic-key",
    attendancePhotoReference: reference => {
      const m = /^pg:\/\/([^/]+)\/(.+)$/.exec(reference);
      return m ? { bucketId: m[1], objectName: m[2] } : null;
    }, manager: () => ({ storage }), fail: (message, code) => { throw Object.assign(new Error(message), { code }); } };
  vm.runInNewContext(signing, sandbox);
  return { calls, sign: reference => sandbox.signTeacherPhoto(reference || `pg://customer-photos/${objectName}`) };
}
test("real manager SDK root-relative photo response becomes the exact trusted HTTPS URL", async () => {
  const h = harness({ signedURL: pathname + query });
  assert.equal(await h.sign(), origin + pathname + query);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].expiresIn, 120);
  assert.equal(h.calls[0].objectName, objectName);
});
test("complete and wrapped SDK responses retain token escaping and query order", async () => {
  for (const result of [{ signedURL: origin + pathname + query }, { data: [{ signedUrl: pathname + query }] }, { fullSignedURL: origin + pathname + query }]) {
    assert.equal(await harness(result).sign(), origin + pathname + query);
  }
});
test("single response without a trusted URL falls back to the batch response once", async () => {
  const h = harness({ data: {} }, { data: [{ signedURL: pathname + query }] });
  assert.equal(await h.sign(), origin + pathname + query);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(Array.from(h.calls[1].paths), [objectName]);
});
test("photo signing refuses foreign hosts, objects, buckets, tokenless URLs and URL credentials", async () => {
  for (const value of [
    "//evil.invalid" + pathname + query, "http://fixture-env.api.tcloudbasegateway.com" + pathname + query,
    "https://evil.invalid" + pathname + query, pathname.replace("AT-FIXTURE", "AT-OTHER") + query,
    pathname.replace("customer-photos", "other-bucket") + query, pathname, pathname + "?token=",
    origin + ":444" + pathname + query, "https://user@fixture-env.api.tcloudbasegateway.com" + pathname + query,
    origin + pathname + query + "#fragment", "/v1/storages/object/sign/%ZZ?token=fixture"
  ]) await assert.rejects(harness({ signedURL: value }).sign(), { code: "FACE_PHOTO_UNAVAILABLE" });
});
test("invalid teacher photo references cannot reach the storage signer", async () => {
  for (const reference of ["pg://other-bucket/" + objectName, "pg://customer-photos/customers/123/photo.jpg", "pg://customer-photos/attendance-teachers/../123.jpg"]) {
    const h = harness({ signedURL: origin + pathname + query });
    await assert.rejects(h.sign(reference), { code: "FACE_PHOTO_REFERENCE_INVALID" });
    assert.equal(h.calls.length, 0);
  }
});
test("photo service outage preserves authoritative enrollment metadata and request completion", async () => {
  let signed = 0;
  const get = require("../cloudfunctions/teacherCreate/teacher-face")({
    currentUid: () => "synthetic-teacher", sqlText: value => `'${value}'`, requestKey: v => v,
    executeSql: async sql => sql.includes("FROM public.staff_accounts actor")
      ? [{ teacher_id: 1, actor_id: 2, actor_role: "teacher", teacher_status: "ACTIVE", account_status: "ACTIVE", profile_id: 3,
        profile_photo_file_id: "synthetic-reference", updated_at: "fixture-time", replacement_count: 4 }]
      : [{ actor_account_id: 2 }],
    signPhoto: async () => { signed++; throw new Error("synthetic storage outage"); },
    fail: (message, code) => { throw Object.assign(new Error(message), { code }); }
  }).get;
  const result = await get({ clientRequestId: "fixture-request" });
  assert.equal(result.enrolled, true); assert.equal(result.requestCompleted, true);
  assert.equal(result.updatedAt, "fixture-time"); assert.equal(result.replacementCount, 4);
  assert.equal(result.photoUrl, ""); assert.match(result.photoError, /档案已录入/); assert.equal(signed, 1);
});
