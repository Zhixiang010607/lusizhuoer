'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
test('the four reviewed profile boundaries remain repaired using real page and service code',()=>{
 const output=fs.mkdtempSync(path.join(os.tmpdir(),'profile-boundaries-'));
 try{
  const result=cp.spawnSync(process.execPath,['scripts/review-profile-save-boundaries.cjs',output],{cwd:path.join(__dirname,'..'),encoding:'utf8',timeout:45000});
  assert.equal(result.status,0,result.stderr+'\n'+result.stdout);
  const data=JSON.parse(fs.readFileSync(path.join(output,'boundary-validation.json'),'utf8'));
  assert.equal(data.productionWrites,0);assert.equal(data.results.length,4);
  assert(data.results.every(x=>x.passed===true));
 }finally{fs.rmSync(output,{recursive:true,force:true});}
});
