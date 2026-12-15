'use strict';
// Reproduce the four review findings on synthetic local data.
// These assertions describe defects in 0.3.101 and are not a release acceptance gate.
// No network connections or production operations are performed.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),{createRequire}=require('node:module');
const root=process.cwd(),out=path.resolve(process.argv[2] || '.codex-private/recent-boundary-audit-1216'),results=[];
fs.mkdirSync(out,{recursive:true});
function fixture(file,name){const absolute=path.join(root,'tests',file),requireAt=createRequire(absolute);const context={require:id=>['node:test','node:test/reporters'].includes(id)?()=>{}:requireAt(id),__dirname:path.dirname(absolute),__filename:absolute,process,structuredClone,console,setTimeout,clearTimeout,Buffer};vm.runInNewContext(fs.readFileSync(absolute,'utf8')+'\nglobalThis.auditFixture='+name,context);return context.auditFixture;}
function record(id, finding, evidence){results.push({id,finding,evidence});console.log(id,JSON.stringify(evidence));}
(async()=>{
 const backend=fixture('customer-face-runtime.test.js','fixture')({conflict:true}),event=backend.event();
 let failure;try{await backend.service.save(event)}catch(e){failure=e.code}
 assert.equal(failure,'FACE_SAVE_RESULT_UNCERTAIN');
 const reads=[];for(let i=0;i<5;i++)reads.push((await backend.service.get(event)).requestCompleted);
 assert(reads.every(x=>x===false));assert.equal(backend.current().face_person_id,'OTHER');
 record('PHOTO-CAS','Concurrent photo loser is reported as uncertain with no receipt that can ever complete',{error:failure,receiptChecks:reads,winnerPreserved:true});
 const h=fixture('store-profile-page-runtime.test.js','fixture')();await h.p.onLoad({storeId:'10'});
 let writes=0;h.respond(async action=>{if(action==='saveStoreProfile'){writes++;throw Object.assign(Error('lost response'),{submissionUncertain:true})}return {...h.read(),notFound:true}});
 await h.p.save();assert.equal(h.p.data.pending,false);assert.equal(h.storage.size,0);await h.p.save();assert.equal(writes,2);
 record('ACCOUNT-MISS','Three absent receipts release pending state and permit a second write while the first result is unknown',{writes,pending:h.p.data.pending});
 const q=fixture('profile-photo-picker.test.js','editor')('customer-face');await q.p.onLoad({customerCode:'fixture-customer'});await q.select();q.consent();
 q.respond(()=>{throw Object.assign(Error('timeout'),{submissionUncertain:true})});q.read(()=>{throw Object.assign(Error('非活跃状态，无法修改'),{code:'CUSTOMER_INACTIVE'})});
 await q.p.save();assert.equal(q.p.data.pending,true);assert.equal(q.p.data.error,false);assert.match(q.p.data.message,/自动查询/);
 record('PHOTO-ARCHIVED','A customer archived while pending is displayed as ongoing auto-query because receipt helper discards the explicit permission error',{pending:q.p.data.pending,error:q.p.data.error,message:q.p.data.message});
 let session={uid:'old-hq',role:'hq'},definition,resolveProfile;const r=path.join(root,'miniprogram-app/miniprogram/pages/distributors/index.js'),requireAt=createRequire(r);
 vm.runInNewContext(fs.readFileSync(r,'utf8'),{Page:d=>definition=d,require:id=>id.endsWith('/session')?{requireSession:roles=>roles.includes(session.role)?session:null}:id.endsWith('/api')?{callStaff:async(action)=>action==='getDistributorAccount'?new Promise(resolve=>resolveProfile=resolve):{rows:[]}}:requireAt(id),wx:{setNavigationBarTitle(){},getStorageSync(){},setStorageSync(){},removeStorageSync(){}},console});
 const p={...definition,data:structuredClone(definition.data),setData(v){Object.assign(this.data,v)}};p.onLoad({view:'detail',staffId:'8'});session={uid:'new-store',role:'store'};resolveProfile({revision:'r1',profile:{staffId:'8',name:'synthetic old-HQ profile',status:'ACTIVE',storeIds:[]}});await new Promise(resolve=>setImmediate(resolve));assert.equal(p.data.profile.name,'synthetic old-HQ profile');
 record('BRAND-LATE-SESSION','An account change without page unload still accepts old HQ profile data',{currentRole:session.role,oldProfileRendered:!!p.data.profile});
 fs.writeFileSync(path.join(out,'boundary-findings.json'),JSON.stringify({sourceCommit:require('child_process').execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),productionWrites:0,results},null,2));
})().catch(e=>{console.error(e.stack);process.exitCode=1});
