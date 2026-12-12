'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const migration=fs.readFileSync(path.join(root,'database/migrations/110_two_letter_ble_device_prefix.sql'),'utf8');
const consoleSql=fs.readFileSync(path.join(root,'database/cloudbase-console/110-01-two-letter-ble-device-prefix.sql'),'utf8');
test('110 changes only the serial constraint and is identical to the standalone console SQL',()=>{
 assert.equal(migration,consoleSql);
 assert.doesNotMatch(migration,/CREATE (?:OR REPLACE )?FUNCTION|UPDATE public\.|DELETE FROM|TRUNCATE|CASCADE/i);
 assert.equal((migration.match(/ALTER TABLE/g)||[]).length,2);
});
