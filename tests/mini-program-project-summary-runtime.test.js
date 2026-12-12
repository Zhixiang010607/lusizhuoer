'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require("./helpers/presentation-source");
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '../miniprogram-app/miniprogram/components/project-summary');
const repo = path.resolve(root, '../../../..');
function fixture() {
  let definition; const callbacks = [];
  vm.runInNewContext(fs.readFileSync(path.join(root, 'index.js'), 'utf8'), { Component(value) { definition = value; }, wx: { nextTick(callback) { callback(); } } });
  const component = { ...definition.methods, data: { rows: [{productId:'1'}], totals: {}, totalsReady: true, loading: false, error: '', tableHeight: 0 }, _attached: true, setData(value) { Object.assign(this.data, value); }, createSelectorQuery() { const q={select(){return q;},boundingClientRect(callback){callbacks.push(callback);return q;},exec(){}};return q;} };
  return {component,callbacks,definition};
}
test('summary viewport follows actual wrapped table height and ignores older measurements', () => {
  const {component,callbacks}=fixture();
  component.measureTable();
  component.data.rows.push({productId:'2'});component.measureTable();
  callbacks[1]({height:247.4});callbacks[0]({height:110});
  assert.equal(component.data.tableHeight,248);
});
test('summary loading/error and detached states cannot retain a stale table height', () => {
  const {component,callbacks,definition}=fixture();
  component.measureTable();component.data.error='read failed';component.measureTable();callbacks[0]({height:900});
  assert.equal(component.data.tableHeight,0);
  component.data.error='';component.measureTable();definition.lifetimes.detached.call(component);callbacks[1]({height:800});
  assert.equal(component.data.tableHeight,0);
});
test('headquarters, store, and teacher summaries share the centered native component', () => {
  const home = fs.readFileSync(path.join(repo, 'miniprogram-app/miniprogram/pages/home/index.wxml'), 'utf8');
  const store = fs.readFileSync(path.join(repo, 'miniprogram-app/miniprogram/pages/store-detail/index.wxml'), 'utf8');
  const storeConfig = fs.readFileSync(path.join(repo, 'miniprogram-app/miniprogram/pages/store-detail/index.json'), 'utf8');
  const style = fs.readFileSync(path.join(root, 'index.wxss'), 'utf8');
  assert.match(home, /<project-summary id="role-project-summary"/);
  assert.match(home, /<hq-business-dashboard id="hqBusinessDashboard"/);
  assert.match(fs.readFileSync(path.join(repo, 'miniprogram-app/miniprogram/components/hq-business-dashboard/index.wxml'), 'utf8'), /<project-summary id="hq-project-summary"/);
  assert.match(store, /<project-summary id="store-project-summary"/);
  assert.match(storeConfig, /"project-summary":\s*"\.\.\/\.\.\/components\/project-summary\/index"/);
  assert.match(style, /\.summary-row > \.summary-name\s*\{[^}]*text-align:\s*center;/s);
  assert.match(style, /\.summary-name text\s*\{[^}]*margin:\s*0 auto;[^}]*text-align:\s*center;/s,
    'project-name text must sit on the exact center line of the shared header cell');
});
