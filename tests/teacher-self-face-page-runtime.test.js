"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const source=fs.readFileSync(require("node:path").join(__dirname,"../miniprogram-app/miniprogram/pages/teacher-face/index.js"),"utf8");
function fixture(){let definition,session={uid:"fixture-teacher",role:"teacher"},responder=async()=>({ok:true,enrolled:false});const calls=[],storage=new Map();
 vm.runInNewContext(source,{Page:d=>definition=d,Date,Math,wx:{getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),navigateBack(){},showModal(o){o.success({confirm:true});}},require(n){
  if(n.endsWith("/api"))return{callTeacherCreate:async p=>{calls.push(p);return responder(p);}};
  if(n.endsWith("/session"))return{waitForStartupSession:async()=>{},requireSession:roles=>roles.includes(session.role)?session:null};
  return{displayDateTimeAny:v=>v||""};
 }});
 const p={...definition,data:{...definition.data},setData(v){Object.assign(this.data,v);},selectComponent:()=>({getCapture:()=>({imageBase64:"AQ=="}),reset(){}})};
 return {p,calls,storage,respond:f=>responder=f,session:s=>session=s};
}
test("teacher first sees an enrollment entry without a photo or effect on login",async()=>{const h=fixture();await h.p.onLoad();assert.equal(h.p.data.editing,true);assert.equal(h.p.data.photoUrl,"");assert.equal(h.calls[0].action,"getTeacherFaceProfile");});
test("headquarters and stores cannot enter the teacher self-enrollment page",async()=>{for(const role of ["hq","store"]){const h=fixture();h.session({uid:"other",role});await h.p.onLoad();assert.equal(h.calls.length,0);}});
test("self save requires consent and sends no arbitrary teacher id",async()=>{const h=fixture();await h.p.onLoad();await h.p.save();assert.equal(h.calls.length,1);h.p.data.consent=true;h.respond(async p=>p.action==="saveOwnTeacherFace"?{ok:true,attendanceFaceEnrolled:true}:{ok:true,enrolled:true,photoUrl:"fixture-photo",updatedAt:"fixture-time"});await h.p.save();const saved=h.calls.find(x=>x.action==="saveOwnTeacherFace");assert.equal(saved.consent,true);assert.equal(saved.teacherId,undefined);assert.equal(saved.imageBase64,"AQ==");assert.equal(h.storage.size,0);assert.equal(h.p.data.enrolled,true);});
test("late private photo is discarded after the signed-in teacher changes",async()=>{const h=fixture();let resolve;h.respond(()=>new Promise(r=>resolve=r));const loading=h.p.onLoad();await new Promise(r=>setImmediate(r));h.session({uid:"another-teacher",role:"teacher"});resolve({ok:true,enrolled:true,photoUrl:"old-teacher-private-photo"});await loading;assert.equal(h.p.data.photoUrl,"");});
test("uncertain submission stays locked with only its request id persisted",async()=>{const h=fixture();await h.p.onLoad();h.p.data.consent=true;h.respond(async()=>{throw Object.assign(new Error("需要核对"),{code:"FACE_SAVE_RESULT_UNCERTAIN"});});await h.p.save();assert.equal(h.p.data.pending,true);assert.equal(h.storage.size,1);assert.equal(JSON.stringify([...h.storage]).includes("AQ=="),false);const count=h.calls.length;await h.p.save();assert.equal(h.calls.length,count);});
test("hidden page removes its private image and rejects a late read",async()=>{const h=fixture();await h.p.onLoad();let resolve;h.respond(()=>new Promise(r=>resolve=r));const loading=h.p.load();h.p.onHide();resolve({ok:true,enrolled:true,photoUrl:"expired-on-hidden-page"});await loading;assert.equal(h.p.data.photoUrl,"");});

test("profile read failure stays unconfirmed and cannot open first enrollment",async()=>{
 const h=fixture();h.respond(async()=>{throw new Error("synthetic read failure");});await h.p.onLoad();
 assert.equal(h.p.data.profileLoaded,false);assert.equal(h.p.data.editing,false);assert.equal(h.p.data.error,true);
 h.p.edit();assert.equal(h.p.data.editing,false);
 h.respond(async()=>({ok:true,enrolled:false}));await h.p.load();assert.equal(h.p.data.profileLoaded,true);assert.equal(h.p.data.editing,true);
});
test("photo outage keeps enrolled status and allows an explicit update without presenting first enrollment",async()=>{
 const h=fixture();h.respond(async()=>({ok:true,enrolled:true,photoUrl:"",updatedAt:"fixture-time",photoError:"档案已录入，照片暂时无法读取，请重新读取。"}));await h.p.onLoad();
 assert.equal(h.p.data.profileLoaded,true);assert.equal(h.p.data.enrolled,true);assert.equal(h.p.data.editing,false);assert.equal(h.p.data.error,true);assert.match(h.p.data.message,/档案已录入/);
 h.p.edit();assert.equal(h.p.data.editing,true);assert.equal(h.p.data.enrolled,true);assert.equal(h.p.data.consent,false);
});
test("a later profile read failure hides the previously opened enrollment editor",async()=>{
 const h=fixture();await h.p.onLoad();assert.equal(h.p.data.editing,true);
 h.respond(async()=>{throw new Error("synthetic read failure");});await h.p.load();assert.equal(h.p.data.profileLoaded,false);assert.equal(h.p.data.editing,false);
});

test("a teacher may start a fresh capture only after explicitly reviewing the current authoritative profile",async()=>{
 const h=fixture();await h.p.onLoad();h.p._requestId="prior_request";h.storage.set(h.p._key,"prior_request");h.p.data.pending=true;
 h.respond(async()=>({ok:true,enrolled:true,photoUrl:"current-photo",updatedAt:"current-time",requestCompleted:false}));
 await h.p.restartAfterReview();assert.equal(h.calls.at(-1).action,"getTeacherFaceProfile");assert.equal(h.p.data.pending,false);assert.equal(h.p.data.editing,true);assert.equal(h.p.data.consent,false);assert.equal(h.storage.size,0);
});
