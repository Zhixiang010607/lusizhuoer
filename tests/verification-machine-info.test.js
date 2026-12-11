const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../cloudfunctions/faceRecognition/index.js'), 'utf8');
const start = source.indexOf('async function getVerificationMachineInfo(event)');
const end = source.indexOf('function teacherBusinessAttributionSourceCondition', start);

function endpoint({type = 'NORMAL', rows = [], denied = false} = {}) {
  const queries = [];
  const context = {
    verificationPhotoContext: async (event, options) => {
      assert.equal(options.allowTeacherLookupRead, true);
      if (denied) throw new Error('FORBIDDEN');
      return {verificationId: '42', record: {verification_code: 'VX-EXAMPLE', verification_type: type}};
    },
    executeSql: async sql => { queries.push(sql); return rows; },
    fail: (message, code) => { throw new Error(code); }
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end) + ';globalThis.read = getVerificationMachineInfo;', context);
  return {read: context.read, queries};
}

test('machine info reads only the completed authorization linked to each normal or experience order', async () => {
  for (const type of ['NORMAL', 'EXPERIENCE']) {
    const {read, queries} = endpoint({type, rows: [{device_id: 'LA112233445566'}]});
    const result = await read({recordId: '42', recordCode: 'VX-EXAMPLE', deviceId: 'UNTRUSTED'});
    assert.equal(result.machineNumber, 'LA112233445566');
    assert.equal(result.recordId, '42');
    assert.equal(queries.length, 1);
    assert.match(queries[0], /verification_id = 42::bigint/);
    assert.match(queries[0], /authorization_status = 'FINALIZED'/);
    assert.doesNotMatch(queries[0], /UNTRUSTED|\bUPDATE\b|\bINSERT\b|\bDELETE\b|nonce|signature|authorization_token/i);
  }
});

test('unbound historical orders remain unknown and supplements do not infer a machine', async () => {
  const historical = endpoint();
  assert.equal((await historical.read({recordCode: 'VX-EXAMPLE'})).machineNumber, '');
  const supplement = endpoint({type: 'SUPPLEMENT', rows: [{device_id: 'WRONG'}]});
  assert.equal((await supplement.read({recordCode: 'VX-EXAMPLE'})).machineNumber, '');
  assert.equal(supplement.queries.length, 0);
});

test('authorization denial and exact record-code mismatches never query machine records', async () => {
  for (const denied of [true, false]) {
    const {read, queries} = endpoint({denied});
    await assert.rejects(read({recordCode: 'VX-OTHER'}), denied ? /FORBIDDEN/ : /VERIFICATION_RECORD_MISMATCH/);
    assert.equal(queries.length, 0);
  }
});
