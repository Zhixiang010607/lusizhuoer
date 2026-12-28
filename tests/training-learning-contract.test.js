"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const cloud = fs.readFileSync("cloudfunctions/staffAccount/index.js", "utf8");
const id = "training-1234567890-test";
const hq = { profile: { role: "hq", staffId: "9" } };
const teacher = { profile: { role: "teacher", teacherStatus: "ACTIVE" } };
const blocked = [{ role: "store" }, { role: "store", subaccount: true }, { role: "distributor" },
  { role: "teacher", teacherStatus: "ARCHIVED" }].map(profile => ({ profile }));
const video = { title: "测试", clientRequestId: id, bytes: 524288000, mimeType: "video/mp4" };
function fixture() {
  const logs = [], opts = { brand: "isom", type: "video/mp4", bytes: video.bytes, tombstone: false };
  let row;
  const gateway = "https://qa.api.tcloudbasegateway.com";
  const storage = {
    async signUploadObject(input) {
      assert.equal(input.upsert, false);
      return { token: "fixture" };
    },
    async downloadAuthenticatedObject(input) {
      if (!input.range && opts.download) return opts.download(input);
      const pdf = input.range === "bytes=0-7";
      const body = pdf ? Buffer.from("%PDF-1.4") : Buffer.alloc(16);
      if (!pdf) { body.writeUInt32BE(24); body.write("ftyp" + opts.brand, 4); }
      return { status: 206, body, headers: { "content-type": opts.type, "content-range": "bytes 0-" + (body.length-1) + "/" + opts.bytes } };
    },
    async signObject(input) {
      return { signedURL: gateway + "/v1/storages/object/sign/" + input.bucketId + "/" + input.objectName + "?token=sample" };
    },
    async deleteObject(input) { logs.push(input.bucketId); }
  };
  const sandbox = {
    require: name => {
      assert.equal(name, "./training-cover");
      return { renderCover: (kind, data) => opts.render(kind, data) };
    },
    Buffer, URL, trainingMaterialSchemaReady: null, TRAINING_MATERIAL_MAX_BYTES: 104857600,
    manager: () => ({ storage, database: { executePGSql: ({ Sql }) => opts.claim(Sql) } }),
    trainingMaterialStorageSettings: () => ({ bucketId: "training-materials", envId: "qa", accessToken: "not-for-clients" }),
    numericId: id => Number(id), sqlText: value => "'" + value + "'", databaseBoolean: Boolean,
    fail(message, code) { throw Object.assign(new Error(message), { code }); },
    asDatabaseError(e) { throw e; },
    async executeSql(sql) {
      logs.push(sql);
      if (opts.lookup) return opts.lookup(sql);
      if (sql.includes("encode(cover_jpeg")) return opts.covers || [];
      if (sql.includes("SET cover_jpeg")) {
        if (opts.previewFailure) throw new Error("unavailable");
        return [{ id: 7 }];
      }
      if (sql.includes("information_schema.columns")) return [{ column_count: 16 }];
      if (sql.includes("to_regprocedure")) return [{ ready: true }];
      if (sql.includes("finalize_training_material_deletion")) { row = null; opts.tombstone = true; return []; }
      if (sql.includes("training_material_deleted_requests")) return opts.tombstone ? [{ client_request_id: id }] : [];
      if (sql.includes("UPDATE public.training_materials")) { row.material_status = "ARCHIVED"; return []; }
      if (sql.includes("INSERT INTO public.training_materials")) {
        const pdf = opts.type === "application/pdf";
        row = { id: "7", material_status: "PUBLISHED", file_bytes: opts.bytes, file_reference: opts.reference, title: video.title,
          original_file_name: pdf ? "本地资料.pdf" : "培训视频.mp4" };
        assert(sql.includes(String(opts.bytes)));
        return [];
      }
      return row ? [row] : [];
    }
  };
  function section(start, end) {
    const pos = cloud.indexOf(start), finish = cloud.indexOf(end, pos);
    assert(pos >= 0 && finish > pos);
    return cloud.slice(pos, finish);
  }
  vm.runInNewContext([
    section("function nestedString(", "function parseProductLogoReference("),
    section("async function productLogoResponseBuffer(", "function productLogoSignedToken("),
    section("function validatedProductLogoSignedUrl(", "async function signProductLogoUncached("),
    section("function requireHq(", "function teacherTeamService("),
    section("function requireTrainingReader(", "function reviewSmsSenderService("),
    'async function invoke(caller, action, event) {',
    section('if (action === "listTrainingMaterials")', 'if (action === "getOwnDailyReportMonth")'), '}'
  ].join("\n"), sandbox);
  return { call: sandbox.invoke, opts, logs };
}
test("migration 122 is standalone, private, and raises the limit only for video references", () => {
  const sql = fs.readFileSync("database/migrations/122_training_videos.sql", "utf8");
  assert.equal(sql, fs.readFileSync("database/cloudbase-console/122-01-training-videos.sql", "utf8"));
  assert.match(sql, /public IS FALSE/);
  assert.match(sql, /CASE WHEN file_reference LIKE 'pg:\/\/training-videos\/%'[\s\S]*524288000[\s\S]*ELSE file_bytes BETWEEN 8 AND 104857600/);
  assert.doesNotMatch(sql, /ALTER TABLE (?!public\.training_materials)|GRANT /);
});
test("unbound store, inactive partner and archived teacher cannot list, access or publish training materials", async () => {
  const h = fixture();
  for (const actor of blocked) {
    for (const action of ["listTrainingMaterials","getTrainingMaterialAccess","getTrainingMaterialCovers"]) {
      await assert.rejects(h.call(actor, action, { kind: "VIDEO", materialId: 7 }), { code: "FORBIDDEN" });
    }
  }
  for (const actor of [...blocked,teacher]) {
    for (const action of ["prepareTrainingPdfCover","beginTrainingVideoUpload","confirmTrainingVideoUpload","beginTrainingLocalPdfUpload","confirmTrainingLocalPdfUpload","setTrainingMaterialStatus"]) {
      await assert.rejects(h.call(actor, action, video), { code: "FORBIDDEN" });
    }
  }
  assert.deepEqual(h.logs, []);
});
test("legacy lists exclude video before LIMIT and only headquarters sees pending cleanup", async () => {
  const h = fixture();
  await h.call(hq, "listTrainingMaterials", {});
  assert.match(h.logs.at(-1), /ARCHIVED[\s\S]+NOT LIKE 'pg:\/\/training-videos\/%'[\s\S]+LIMIT 200/);
  await h.call(teacher, "listTrainingMaterials", { kind: "VIDEO", keyword: "培训" });
  assert.match(h.logs.at(-1), /material_status = 'PUBLISHED' AND material.teacher_visible IS TRUE AND material.file_reference LIKE 'pg:\/\/training-videos\/%' AND material.title ILIKE/);
});
test("500 MiB video: exact owner/request, empty RETURNING recovery, replay, signing and deletion", async () => {
  const { call, logs, opts } = fixture();
  const signed = await call(hq, "beginTrainingVideoUpload", video);
  assert.equal(signed.token, "fixture");
  assert.doesNotMatch(JSON.stringify(signed), /not-for-clients/);
  opts.reference = signed.reference;
  const payload = { ...video, reference: signed.reference };
  for (const account of [{ profile: { role: "hq", staffId: 8 } },teacher]) {
    await assert.rejects(call(account, "confirmTrainingVideoUpload", payload), { code: "FORBIDDEN" });
  }
  await assert.rejects(call(hq,"confirmTrainingVideoUpload",{...payload,clientRequestId:id+"x"}),{code:"FORBIDDEN"});
  for (let i=0; i<2; i++) {
    const result = await call(hq, "confirmTrainingVideoUpload", payload);
    assert.equal(result.material.kind,"VIDEO");
    assert(!result.material.file_reference);
  }
  assert.equal(logs.filter(x=>x.includes("INSERT INTO public.training_materials")).length,1);
  const res=await call(teacher,"getTrainingMaterialAccess",{materialId:7});
  assert.match(res.access.url,/\/sign\/training-videos\//);
  assert.equal(res.access.expiresIn,1800);
  await assert.rejects(call(hq,"setTrainingMaterialStatus",{materialId:7,status:"ARCHIVED"}),{code:"TRAINING_MATERIAL_DELETE_CONFIRMATION_REQUIRED"});
  await call(hq,"setTrainingMaterialStatus",{materialId:7,status:"ARCHIVED",confirmDeletion:true});
  assert(logs.includes("training-videos"));
  await assert.rejects(call(teacher,"getTrainingMaterialAccess",{materialId:7}),{code:"NOT_FOUND"});
  await assert.rejects(call(hq,"confirmTrainingVideoUpload",payload),{code:"TRAINING_MATERIAL_DELETED"});
});
test("reject wrong content, size, MIME and object kind, never discard a video through PDF API", async () => {
  const { call, opts, logs } = fixture();
  await assert.rejects(call(hq,"beginTrainingVideoUpload",{...video,bytes:video.bytes+1}),{code:"TRAINING_MATERIAL_TOO_LARGE"});
  const {reference} = await call(hq,"beginTrainingVideoUpload",video);
  for (const [key,value] of [["brand","heic"],["bytes",500],["type","application/pdf"]]) {
    const before=opts[key]; opts[key]=value;
    await assert.rejects(call(hq,"confirmTrainingVideoUpload",{...video,reference}),/视频|MP4/);
    opts[key]=before;
  }
  await assert.rejects(call(hq,"discardTrainingMaterialUpload",{reference}),{code:"TRAINING_MATERIAL_BUCKET_MISMATCH"});
  assert(!logs.includes("training-videos"));
});
test("folder PDF publication measures its own bytes, never trusts web-view messages", async () => {
  const { call,opts }=fixture();
  const result=await call(hq,"beginTrainingLocalPdfUpload",{clientRequestId:id});
  assert.match(result.url,/training-materials\/\d{4}\/local-9-training-.*\.pdf\?token=fixture$/);
  opts.reference=result.reference; opts.type="application/pdf";
  const input={title:video.title,clientRequestId:id,reference:result.reference,bytes:9};
  await assert.rejects(call(hq,"confirmTrainingLocalPdfUpload",input),{code:"TRAINING_MATERIAL_SIZE_MISMATCH"});
  opts.bytes=104857600;
  const row=await call(hq,"confirmTrainingLocalPdfUpload",input);
  assert.equal(row.material.kind,"PDF");
  assert.equal(row.material.bytes,opts.bytes);
  await assert.rejects(call(hq,"confirmTrainingMaterialUpload",input),{code:"TRAINING_MATERIAL_REFERENCE_INVALID"});
});

test("123 keeps bounded previews on the private training row, without new grants or changing publication", () => {
  const sql = fs.readFileSync("database/migrations/123_training_covers.sql", "utf8");
  assert.equal(sql, fs.readFileSync("database/cloudbase-console/123-01-training-covers.sql","utf8"));
  assert.match(sql,/cover_jpeg bytea/);
  assert.match(sql,/octet_length\(cover_jpeg\) BETWEEN 32 AND 24576/);
  assert.match(sql,/relrowsecurity/);
  assert.doesNotMatch(sql,/GRANT |DELETE FROM |UPDATE public\.|INSERT INTO |ALTER TABLE (?!public\.training_materials)/);
});
test("cover batch accepts only bounded numeric ids, only published rows and no private paths",async()=>{
  const h=fixture();
  for (const materialIds of [null,[],[0],["1.0"],["x"],Array(9).fill(2)]) {
    await assert.rejects(h.call(hq,"getTrainingMaterialCovers",{materialIds}),{code:"BAD_REQUEST"});
  }
  assert.equal(h.logs.length,0);
  h.opts.covers = [{id:7,jpeg:"/9j/\nx",can_prepare:false,file_reference:"private"},
    {id:8,jpeg:null,can_prepare:true,file_reference:"private"}];
  for (const role of [hq,teacher]) {
    const {covers}=await h.call(role,"getTrainingMaterialCovers",{materialIds:["7",7,8]});
    assert.match(h.logs.at(-1), role === hq ? /WHERE material_status = 'PUBLISHED' AND TRUE AND id IN \(7,8\)/ : /WHERE material_status = 'PUBLISHED' AND teacher_visible IS TRUE AND id IN \(7,8\)/);
    assert.equal(covers[0].jpeg,"/9j/x");
    assert.equal(covers[1].canPrepare,role===hq);
    assert.doesNotMatch(JSON.stringify(covers),/private|file_reference|https:|token/);
  }
});
test("video preview storage is conditional on original publication, status and reference and remains best effort",async()=>{
  const {logs,opts,call}=fixture();
  opts.reference=(await call(hq,"beginTrainingVideoUpload",video)).reference;
  const payload={...video,reference:opts.reference,coverJpeg:"/9j/AAAA"};
  opts.render=(kind,bytes)=>{assert.equal(kind,"VIDEO");assert(Buffer.isBuffer(bytes));return "/9j/output"};
  opts.previewFailure=true;
  const result=await call(hq,"confirmTrainingVideoUpload",payload);
  assert.equal(result.material.status,"PUBLISHED");
  assert.match(logs.at(-1),/id = 7 AND file_reference = 'pg:\/\/training-videos\/[\s\S]+material_status = 'PUBLISHED' AND cover_jpeg IS NULL/);
  assert(!JSON.stringify(result).includes("/9j/"));
  for(const coverJpeg of [null,"data:foobar","/9j/"+"x".repeat(88000),{}]){
    await call(hq,"confirmTrainingVideoUpload",{...payload,coverJpeg});
  }
  assert.equal(logs.filter(sql=>sql.includes("SET cover_jpeg")).length,1);
});

test("a committed PDF claim and save without RETURNING rows still produce one verified first page", async () => {
  const h = fixture();
  const input = { materialId: "7" };
  const ref = "pg://training-materials/training-materials/2026/test.pdf";
  let claims = 0, downloads = 0, saves = 0, reads = 0;
  h.opts.claim = sql => {
    assert.match(sql, /UPDATE public\.training_materials SET cover_claimed_at = NOW\(\)/);
    assert.match(sql, /id = 7 AND material_status = 'PUBLISHED' AND cover_jpeg IS NULL/);
    assert.match(sql, /cover_claimed_at < NOW\(\) - INTERVAL '10 minutes'/);
    assert.doesNotMatch(sql, /RETURNING/);
    return { AffectedRows: ++claims === 1 ? 1 : 0, Rows: null, Columns: null };
  };
  h.opts.lookup = sql => {
    if (sql.startsWith("SELECT file_reference")) {
      assert.match(sql, /cover_claimed_at >= NOW/);
      return [{ file_reference: ref, file_bytes: "8" }];
    }
    assert(sql.includes("id = 7 AND file_reference = '" + ref + "'"));
    assert(sql.includes("material_status = 'PUBLISHED'"));
    if (sql.startsWith("UPDATE")) { saves++; return []; }
    assert.match(sql, /SELECT encode\(cover_jpeg/);
    reads++;
    return [{ jpeg: "/9j/\nfixture" }];
  };
  h.opts.download = input => {
    downloads++;
    assert.equal(input.objectName, "training-materials/2026/test.pdf");
    return { status: 200, body: Buffer.from("%PDF-1.4") };
  };
  h.opts.render = (kind, bytes) => kind === "PDF" && bytes.length === 8 && "/9j/fixture";
  const results = await Promise.all(Array.from({ length: 16 }, () => h.call(hq, "prepareTrainingPdfCover", input)));
  assert.deepEqual(results.map(row => row.jpeg).filter(Boolean), ["/9j/fixture"]);
  assert.deepEqual([claims, downloads, saves, reads], [16, 1, 1, 1]);
});

test("a lost claim, archived source or missing saved PDF never exposes an unverified thumbnail", async () => {
  const h = fixture();
  const prepare = () => h.call(hq, "prepareTrainingPdfCover", { materialId: "7" });
  let downloads = 0;
  h.opts.download = () => { downloads++; return { status: 200, body: Buffer.from("%PDF-1.4") }; };
  for (const count of [0, undefined, 2]) {
    h.opts.claim = () => ({ AffectedRows: count });
    assert.equal((await prepare()).jpeg, "");
  }
  assert.equal(h.logs.length, 0);
  h.opts.claim = () => ({ AffectedRows: 1 });
  h.opts.lookup = () => [];
  assert.equal((await prepare()).jpeg, "");
  assert.equal(downloads, 0);
  h.opts.lookup = sql => sql.startsWith("SELECT file_reference")
    ? [{ file_reference: "pg://training-materials/training-materials/2026/a.pdf", file_bytes: 8 }] : [];
  h.opts.render = () => "/9j/do-not-send";
  assert.equal((await prepare()).jpeg, "");
  assert.equal(downloads, 1);
  assert.match(h.logs.at(-1), /cover_jpeg IS NOT NULL/);
});
