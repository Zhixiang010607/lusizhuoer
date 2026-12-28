'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mini = path.resolve(__dirname, '../miniprogram-app/miniprogram');

function selectors(source) {
  const rules = [];
  source = source.replace(/\/\*[\s\S]*?\*\//g, '');
  let at = 0;
  while (at < source.length) {
    const open = source.indexOf('{', at), semicolon = source.indexOf(';', at);
    if (semicolon >= 0 && (open < 0 || semicolon < open)) { at = semicolon + 1; continue; }
    if (open < 0) break;
    const header = source.slice(at, open).trim();
    let end = open + 1, depth = 1;
    for (; depth && end < source.length; end++) {
      if (source[end] === '{') depth++;
      else if (source[end] === '}') depth--;
    }
    assert.equal(depth, 0, 'balanced stylesheet blocks');
    if (header.startsWith('@')) rules.push(...selectors(source.slice(open + 1, end - 1)));
    else rules.push(header);
    at = end;
  }
  return rules;
}

test('every component stylesheet and recursive import uses component-compatible selectors', () => {
  const seen = new Set();
  function inspect(file) {
    if (seen.has(file)) return;
    seen.add(file);
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/@import\s+["']([^"']+)["']/g)) inspect(path.resolve(path.dirname(file), match[1]));
    for (const selector of selectors(source)) {
      assert.doesNotMatch(selector, /\[|#[\w-]+/, `${file}: ${selector}`);
      const remainder = selector.replace(/\.[\w-]+|::?[\w-]+(?:\([^)]*\))?/g, '');
      assert.doesNotMatch(remainder, /[a-zA-Z_]/, `${file}: type selector ${selector}`);
    }
  }
  for (const entry of fs.readdirSync(path.join(mini, 'components'))) inspect(path.join(mini, 'components', entry, 'index.wxss'));
  inspect(path.join(mini, 'pages/teacher-detail/teacher-workspace.wxss'));
  assert.ok(seen.has(path.join(mini, 'pages/home/index.wxss')), 'imported page styles must also be checked');
});

test('presentation classes mirror the actual disabled and row-count bindings without replacing them', () => {
  const files = ['home', 'store-detail', 'teacher-detail', 'team-dashboard'].map(page => `pages/${page}/index.wxml`);
  for (const component of ['camera-capture', 'profile-photo-picker', 'verification-camera-capture', 'customer-picker', 'hq-rail', 'project-summary', 'punch-tabs', 'store-search', 'query-customer-search']) files.push(`components/${component}/index.wxml`);
  files.push('pages/teacher-detail/teacher-workspace.wxml');
  let disabled = 0, rowCounts = 0;
  for (const file of files) {
    const source = fs.readFileSync(path.join(mini, file), 'utf8');
    assert.doesNotMatch(source, /\/\s+class=/, `${file}: self-closing tag attributes`);
    for (const match of source.matchAll(/<([\w-]+)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/g)) {
      const [, tag, attributes] = match;
      const classes = attributes.match(/\bclass="([^"]*)"/)?.[1] || '';
      if (['view', 'text', 'button', 'input', 'label', 'picker'].includes(tag)) assert.ok(classes.split(' ').includes(`ui-${tag}`), `${file}: ${tag}`);
      const state = attributes.match(/\bdisabled="\{\{([\s\S]*?)\}\}"/);
      if (state) { assert.ok(classes.includes(`{{(${state[1].trim()}) ? 'is-disabled' : ''}}`), `${file}: disabled style drift`); disabled++; }
      const rows = attributes.match(/\bdata-visible-rows="\{\{([\s\S]*?)\}\}"/);
      if (rows) { assert.ok(classes.includes(`visible-rows-{{${rows[1].trim()}}}`), `${file}: row-count drift`); rowCounts++; }
    }
  }
  assert.ok(disabled > 20 && rowCounts > 5);
});
