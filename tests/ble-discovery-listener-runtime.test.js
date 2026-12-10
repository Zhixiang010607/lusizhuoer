"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../miniprogram-app/miniprogram/services/ble-verification.js"),"utf8");
function fixture({early=[],fail=false,cancelOnStart=false}={}) {
 const listeners=new Set(),timers=new Map(),calls=[];let id=0,session;
 const emit=devices=>{for(const h of [...listeners])h({devices});};
 const wx={
  onBluetoothDeviceFound(h){listeners.add(h);calls.push("listen");},
  offBluetoothDeviceFound(h){listeners.delete(h);},
  startBluetoothDevicesDiscovery(o){calls.push("start");assert.ok(listeners.size>0,"listen before discovery starts");emit(early);if(cancelOnStart)session.cancelled=true;fail?o.fail({errCode:10001,errMsg:"fixture start failed"}):o.success({});},
  stopBluetoothDevicesDiscovery(o){calls.push("stop");o.complete?.();}
 };
 const s={module:{exports:{}},exports:{},wx,Buffer,Uint8Array,ArrayBuffer,TextEncoder,TextDecoder,
  setTimeout(fn,delay){const key=++id;timers.set(key,{fn,delay});return key;},clearTimeout(key){timers.delete(key);},
  require(n){if(n==="./api")return{callFace(){throw Error("Discovery must not authorize or write business data");}};if(n==="./session")return{readSession:()=>null};throw Error(n);}
 };
 vm.runInNewContext(source,s);
 session=new s.module.exports.BleVerificationSession({qualification:{expectedDeviceType:"LASER-BLE",uses:20},onState(){}});
 return{session,listeners,timers,calls,emit,async flush(){await Promise.resolve();await Promise.resolve();},expire(){for(const [key,t] of [...timers]){assert.equal(t.delay,15000);timers.delete(key);t.fn();}}};
}
const qr={sn:"LA123456ABCDEF"},device={deviceId:"synthetic-device",name:"LA-ABCDEF"};
test("a matching broadcast before discovery success is retained and found",async()=>{
 const h=fixture({early:[device]});const found=await h.session.discover(qr);assert.equal(found.deviceId,device.deviceId);assert.equal(h.calls[0],"listen");assert.equal(h.listeners.size,0);assert.equal(h.timers.size,0);assert.equal(h.calls.filter(x=>x==="stop").length,1);
});
test("ordinary later broadcasts still find only the exact QR-derived name",async()=>{
 const h=fixture({early:[{...device,name:"LA-OTHER"}]});const pending=h.session.discover(qr);await h.flush();assert.equal(h.calls.filter(x=>x==="stop").length,0);h.emit([device]);assert.equal((await pending).name,device.name);assert.equal(h.listeners.size,0);assert.equal(h.timers.size,0);
});
test("no matching broadcast keeps the fifteen-second timeout and removes listeners",async()=>{
 const h=fixture({early:[{...device,name:"LA-OTHER"}]});const pending=h.session.discover(qr);await h.flush();const rejected=assert.rejects(pending,{code:"BLE_DEVICE_NOT_FOUND"});h.expire();await rejected;assert.equal(h.listeners.size,0);assert.equal(h.timers.size,0);
});
test("discovery start failure removes the temporary first-broadcast listener",async()=>{
 const h=fixture({fail:true});await assert.rejects(h.session.discover(qr),/fixture start failed/);assert.equal(h.listeners.size,0);assert.equal(h.timers.size,0);
});
test("cancellation wins over an already received first broadcast",async()=>{
 const h=fixture({early:[device],cancelOnStart:true});await assert.rejects(h.session.discover(qr),{code:"BLE_WINDOW_CLOSED"});assert.equal(h.listeners.size,0);assert.equal(h.timers.size,0);
});
test("subsequent scans do not retain the previous scan's listener or first match",async()=>{
 const h=fixture();let pending=h.session.discover(qr);await h.flush();h.emit([device]);await pending;assert.equal(h.listeners.size,0);
 pending=h.session.discover(qr);await h.flush();assert.equal(h.calls.filter(x=>x==="stop").length,1);const rejected=assert.rejects(pending,{code:"BLE_DEVICE_NOT_FOUND"});h.expire();await rejected;assert.equal(h.listeners.size,0);
});
