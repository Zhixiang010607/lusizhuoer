"use strict";
// Loopback only. Apply the console migration and execute the actual staffAccount
// queries against synthetic records. Storage is isolated from all live buckets.
const fs = require("node:fs"), vm = require("node:vm"), assert = require("node:assert/strict");
const { Pool } = require(process.env.PG_MODULE || "pg");
const config = { host: "127.0.0.1", user: "audit", password: "local-audit-only",
  port: Number(process.env.PG_FIXTURE_PORT || 55621), max: 16, statement_timeout: 10000 };
const read = file => fs.readFileSync(file, "utf8");
const migration = read("database/cloudbase-console/126-01-training-settings.sql");
assert.equal(migration, read("database/migrations/126_training_settings.sql"));
async function run() {
  const admin = new Pool({ ...config, database: "postgres" });
  const database = "training_fixture_" + Date.now();
  for (const role of ["anon", "authenticated"]) {
    if (!(await admin.query("SELECT 1 FROM pg_roles WHERE rolname=$1", [role])).rowCount) await admin.query("CREATE ROLE " + role);
  }
  await admin.query("CREATE DATABASE " + database);
  const db = new Pool({ ...config, database });
  const query = async sql => (await db.query(sql)).rows;
  try {
    const base = read("database/migrations/086_training_materials.sql").match(/CREATE TABLE IF NOT EXISTS public.training_materials [\s\S]*?\n\);/)[0];
    await db.query(`CREATE SCHEMA storage;
      CREATE TABLE storage.buckets (id text, public boolean);
      INSERT INTO storage.buckets VALUES ('training-materials',false), ('training-videos',false);
      CREATE TABLE public.staff_accounts (id bigint PRIMARY KEY, staff_name text);
      INSERT INTO public.staff_accounts VALUES (9, 'QA');
      ${base}
      ALTER TABLE public.training_materials ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.training_materials ADD cover_jpeg bytea, ADD cover_claimed_at timestamptz;
      INSERT INTO public.training_materials(title,file_reference,original_file_name,file_bytes,client_request_id,created_by_staff_account_id,cover_jpeg)
      SELECT 'test'||n, CASE WHEN n=2 THEN 'pg://training-videos/training-videos/9/fixture_000000000001.mp4'
        ELSE 'pg://training-materials/training-materials/2026/test'||n||'.pdf' END, 'file', 1024, 'request-'||n,9,'fixture'
      FROM generate_series(1,205)n;`);
    const before = await query("SELECT * FROM public.training_materials ORDER BY id");
    await db.query(migration);
    assert.equal((await query("SELECT * FROM public.training_materials WHERE teacher_visible AND NOT partner_visible AND watermark_enabled AND settings_version=1")).length,205);
    const original = await query("SELECT * FROM public.training_materials ORDER BY id");
    assert.deepEqual(original.map(({teacher_visible,partner_visible,watermark_enabled,settings_version,...r}) => r), before);
    const source = read("cloudfunctions/staffAccount/index.js");
    function section(a,b) { const start=source.indexOf(a), end=source.indexOf(b,start); assert(start>=0 && end>start); return source.slice(start,end); }
    const ctx = { trainingMaterialSchemaReady:null, executeSql:query, numericId:Number, sqlText:s=>"'"+s.replaceAll("'","''")+"'",
      fail(message,code){throw Object.assign(Error(message),{code});},asDatabaseError(e){throw e;},
      trainingMaterialStorageSettings:()=>({bucketId:"training-materials",envId:"qa"}),
      manager:()=>({storage:{signObject:async input=>({input})}}) };
    vm.runInNewContext(section("function requireHq(","function teacherTeamService(")+
      section("function databaseBoolean(","async function getStoreBindingLayout(")+
      section("function requireTrainingReader(","function reviewSmsSenderService("),ctx);
    ctx.validatedTrainingMaterialSignedUrl = o => "https://fixture.invalid/"+o.input.bucketId;
    const users = ["hq","teacher","store","store","distributor"].map((role,i)=>({profile:{
      role, staffId:String(9+i), teacherStatus:"ACTIVE", storeId:"8", accountStatus:"ACTIVE",canManageStoreSubaccounts:i===2
    }}));
    const [hq,teacher,store] = users;
    let checks=0;
    for (const materialId of [1,2]) {
      const kind = materialId===1?"PDF":"VIDEO";
      const event = {materialId, authorizeOnly:true, kind, keyword:"", role:"hq", materialIds:[materialId]};
      for (let mask=0;mask<8;mask++) {
        const settings={teacherVisible:!!(mask&1),partnerVisible:!!(mask&2),watermarkEnabled:!!(mask&4)};
        const result=await ctx.updateTrainingSettings(hq,{materialId,settings,settingsVersion:mask+1});
        assert.equal(result.settingsVersion,mask+2);
        for (const user of users) {
          const allowed=user===hq||(user===teacher?settings.teacherVisible:settings.partnerVisible);
          const list=await ctx.listTrainingMaterials(user,{...event,keyword:"test"+materialId});
          const item=list.materials.find(r=>r.id===String(materialId));
          assert.equal(!!item,allowed);
          assert.equal((await ctx.getTrainingMaterialCovers(user,event)).length,Number(allowed));
          if (allowed) {
            const readback=await ctx.getTrainingMaterialAccess(user,event);
            assert.equal(readback.material.watermarkEnabled,settings.watermarkEnabled);
            assert.equal(item.watermarkEnabled,settings.watermarkEnabled);
            assert.equal(!!item.settings,user===hq);
            assert.equal(item.createdByName,user===hq?"QA":"");
            if (kind==="PDF") assert.equal(readback.cacheAuthorized,true);
            else assert.match(readback.url,/training-videos/);
          } else await assert.rejects(ctx.getTrainingMaterialAccess(user,event),{code:"NOT_FOUND"});
          checks++;
        }
      }
    }
    assert.deepEqual((await ctx.listTrainingMaterials(store,{})).materials.map(r=>Number(r.id)).join(","),"1");
    const settings={teacherVisible:false,partnerVisible:false,watermarkEnabled:false};
    const edit={materialId:1,settingsVersion:9,settings};
    for (const user of users.slice(1)) await assert.rejects(ctx.updateTrainingSettings(user,edit),{code:"FORBIDDEN"});
    for (const s of [null,{}, {...settings,partnerVisible:"false"}]) await assert.rejects(ctx.updateTrainingSettings(hq,{...edit,settings:s}),{code:"BAD_REQUEST"});
    for (const version of [0,null,"9",1.2,2147483647]) await assert.rejects(ctx.updateTrainingSettings(hq,{...edit,settingsVersion:version}),{code:"BAD_REQUEST"});
    const race = await Promise.allSettled([false,true].map(partnerVisible=>ctx.updateTrainingSettings(hq,{...edit,settings:{...settings,partnerVisible}})));
    assert.equal(race.filter(r=>r.status==="fulfilled").length,1);
    assert.equal(race.find(r=>r.status==="rejected").reason.code,"TRAINING_SETTINGS_CONFLICT");
    const replay = await Promise.allSettled(Array.from({length:16},()=>ctx.updateTrainingSettings(hq,{...edit,settingsVersion:10})));
    assert(replay.some(r=>r.status==="fulfilled"));
    assert.equal((await query("SELECT settings_version FROM public.training_materials WHERE id=1"))[0].settings_version,11);
    await assert.rejects(ctx.updateTrainingSettings(hq,edit),{code:"TRAINING_SETTINGS_CONFLICT"});
    await db.query("UPDATE public.training_materials SET material_status='ARCHIVED' WHERE id=1");
    await assert.rejects(ctx.updateTrainingSettings(hq,{...edit,settingsVersion:11}),{code:"TRAINING_SETTINGS_CONFLICT"});
    for(const user of users) await assert.rejects(ctx.getTrainingMaterialAccess(user,{materialId:1}),{code:"NOT_FOUND"});
    assert.deepEqual(await query("SELECT * FROM public.training_materials WHERE id>2 ORDER BY id"),original.slice(2));
    console.log("PASS SQL 126, 205 legacy rows preserved, "+checks+" permission/watermark cases, ACL before LIMIT, covers, cached PDF, video, 2 conflicting + 16 replayed changes, archive and isolation");
  } finally {
    await db.end(); await admin.query("DROP DATABASE "+database); await admin.end();
  }
}
run().catch(e=>{ console.error(e);process.exitCode=1; });
