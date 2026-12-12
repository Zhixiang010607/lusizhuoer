'use strict';

// Explicit local-only companion to node --test tests/*.test.js. All fixtures
// below instantiate PGlite; this runner accepts no database URL or cloud target.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const fixtures = [
  'verify-store-profile-database.cjs',
  'verify-store-subaccounts-database.cjs',
  'customer-photo-experience-sql.check.cjs',
  'store-product-query-sql.check.cjs',
  'verify-business-statistics-db.cjs',
  'verify-business-submission-recovery-db.js',
  'verify-daily-export-db.cjs',
  'verify-retail-product-query-db.js',
  'verify-teacher-team-database.cjs',
  'verify-teacher-photo-attendance-db.js',
  'verify-teacher-team-archive-db.cjs'
];

async function main() {
  const [modulePath, outputPath, ...extra] = process.argv.slice(2);
  if (!modulePath || !outputPath || extra.length) {
    throw Error('Usage: node scripts/run-isolated-sql-acceptance.cjs <local-pglite-path> <log-directory>');
  }
  const pglite = path.resolve(modulePath);
  if (typeof require(pglite).PGlite !== 'function') throw Error('Expected a local PGlite package');
  const output = path.resolve(outputPath);
  fs.mkdirSync(output, { recursive: true });
  const root = path.resolve(__dirname, '..');
  const results = [];
  // Serialize memory-heavy in-process PostgreSQL instances and retain every
  // failure; do not hide a failed fixture behind later successful ones.
  for (const fixture of fixtures) {
    const log = fs.createWriteStream(path.join(output, `${fixture}.log`));
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(root, 'tests', fixture), pglite], {
        cwd: root,
        env: { ...process.env, PGLITE_MODULE: pglite },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      child.stdout.pipe(log, { end: false });
      child.stderr.pipe(log, { end: false });
      child.on('error', error => { log.end(); reject(error); });
      child.on('close', code => { log.end(); resolve(code === null ? 1 : code); });
    });
    results.push({ fixture, exitCode });
    console.log(`${exitCode === 0 ? 'PASS' : 'FAIL'} ${fixture}`);
  }
  const report = {
    engine: 'isolated PGlite',
    fixtures: results.length,
    passed: results.filter(result => result.exitCode === 0).length,
    failed: results.filter(result => result.exitCode !== 0).length,
    productionConnections: 0,
    results
  };
  fs.writeFileSync(path.join(output, 'summary.json'), `${JSON.stringify(report, null, 2)}\n`);
  if (report.failed) process.exitCode = 1;
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
