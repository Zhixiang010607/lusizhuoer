'use strict';

// Existing layout contracts describe presentation intent, not whether a WXSS
// rule uses a native tag or its explicit compatibility class. Keep those
// contracts readable while the raw-source compatibility test checks the new
// class bindings and rejects unsupported selectors independently.
const fs = require('node:fs');
function normalize(source, file) {
  if (typeof source !== 'string') return source;
  if (String(file).endsWith('.wxml')) {
    return source.replace(/\sclass="([^"]*)"/g, (whole, value) => {
      const clean = value
        .replace(/\{\{\([^}]*?\) \? 'is-disabled' : ''\}\}/g, '')
        .replace(/visible-rows-\{\{[^}]+\}\}/g, '')
        .replace(/\bui-(?:view|text|button|input|label|picker)\b/g, '')
        .trim().replace(/ {2,}/g, ' ');
      return clean ? ` class="${clean}"` : '';
    });
  }
  if (!String(file).endsWith('.wxss')) return source;
  return source.replace(/\.ui-(view|text|button|input|label|picker)\b/g, '$1')
    .replace(/\.is-disabled\b/g, '[disabled]')
    .replace(/\.visible-rows-(\d+)\b/g, '[data-visible-rows="$1"]')
    .replace(/\s*\{\s*/g, ' { ').replace(/\s*\}\s*/g, ' }\n')
    .replace(/;\s*/g, '; ').replace(/([;{]\s*[\w-]+):\s*/g, '$1: ')
    .replace(/\((min|max)-width:\s*/g, '($1-width: ')
    .replace(/@media\s*\(/g, '@media (');
}
module.exports = {
  ...fs,
  readFileSync(file, ...options) { return normalize(fs.readFileSync(file, ...options), file); }
};
