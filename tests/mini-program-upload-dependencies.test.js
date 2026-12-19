const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

test('development upload preflight rejects missing or empty generated CloudBase dependencies before IDE restart', t => {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-stage-'));
  t.after(() => fs.rmSync(stage, {recursive:true,force:true}));
  const root = path.join(stage,'miniprogram');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(stage,'project.config.json'), JSON.stringify({miniprogramRoot:'miniprogram/'}));
  fs.writeFileSync(path.join(root,'app.json'),'{}');
  const check = () => spawnSync('python3',[path.join(__dirname,'../scripts/wechat_upload_fast.py'),'verify','--project',stage],{encoding:'utf8'});
  for (const name of ['@cloudbase/js-sdk','@cloudbase/adapter-wx_mp']) {
    const entry = path.join(root,'miniprogram_npm',name,'index.js');
    assert.ok(check().stderr.includes(name));
    fs.mkdirSync(path.dirname(entry),{recursive:true});
    fs.writeFileSync(entry,'');
    assert.equal(check().status,1);
    fs.writeFileSync(entry,'module.exports = {};');
  }
  assert.equal(check().status,0);
});

test('HQ asynchronous notification subpackage must include loader and intact signed-off SDK', t => {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-im-stage-'));
  t.after(() => fs.rmSync(stage, {recursive:true,force:true}));
  const write = (name, data) => {
    const target = path.join(stage,name);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,data);
  };
  const check = () => spawnSync('python3',[path.join(__dirname,'../scripts/wechat_upload_fast.py'),'verify','--project',stage],{encoding:'utf8'});
  write('project.config.json','{}');
  write('app.json','{}');
  for (const name of ['@cloudbase/js-sdk','@cloudbase/adapter-wx_mp']) write('miniprogram_npm/'+name+'/index.js','module.exports = {};');
  const bundle = name => write(name, fs.readFileSync(path.join(__dirname,'../miniprogram-app/miniprogram',name)));
  bundle('services/review-notifications.js');
  for (const name of ['review-im.js','lite-chat-basic.js']) {
    assert.ok(check().stderr.includes(name));
    write('pages/reviews/'+name,'');
    assert.equal(check().status,1);
    bundle('pages/reviews/'+name);
  }
  assert.equal(check().status,0);
  write('pages/reviews/lite-chat-basic.js','incomplete');
  assert.match(check().stderr,/Unexpected lite-chat-basic/);
});
