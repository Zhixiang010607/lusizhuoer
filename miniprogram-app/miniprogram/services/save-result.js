// Read only the original receipt. A first miss can race the original submission.
async function readSaveResult(read, current, done = r => r.completed === true || r.failed === true || r.needsPassword === true, acceptMissing = true) {
  let misses = 0;
  for (const delay of [0, 800, 2200]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (!current()) return null;
    let result;
    try { result = await read(); } catch (_) { continue; }
    if (!current()) return null;
    if (!result) continue;
    if (done(result)) return result;
    if (acceptMissing && (result.notFound === true || result.requestCompleted === false)) {
      if (++misses === 3) return result;
    } else misses = 0;
  }
  return null;
}

module.exports = { readSaveResult };
