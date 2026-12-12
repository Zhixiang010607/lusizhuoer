'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
test('changes to original read projections require an explicit distributor parity review',()=>{
 const origins=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/distributor-read-origins.json'),'utf8')),sources=new Map();assert.ok(origins.length>50);
 for(const entry of origins){
  if(!sources.has(entry.source))sources.set(entry.source,fs.readFileSync(path.join(root,entry.source),'utf8'));
  const source=sources.get(entry.source),name=entry.function.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),match=new RegExp('^(?:async )?function '+name+'\\(','m').exec(source);assert.ok(match,entry.source+': '+entry.function);
  const end=source.indexOf('\n}',match.index);assert.ok(end>match.index);const body=source.slice(match.index,end+2)+'\n';
  assert.equal(crypto.createHash('sha256').update(body).digest('hex'),entry.sha256,entry.source+': '+entry.function+' changed; compare distributor statistics, scope, paging and export behavior before updating this reviewed baseline');
 }
});
