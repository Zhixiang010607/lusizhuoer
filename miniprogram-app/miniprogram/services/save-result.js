// Only explicit terminal results may finish an operation. A missing receipt is inconclusive.
async function readSaveResult(read, current, done = r => r.completed === true || r.failed === true || r.needsPassword === true, rejectError) {
  for (const delay of [0, 800, 2200]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (!current()) return null;
    let result;
    try { result = await read(); }
    catch (error) {
      if (!current()) return null;
      if (rejectError && rejectError(error)) throw error;
      continue;
    }
    if (!current()) return null;
    if (result && done(result)) return result;
  }
  return null;
}

module.exports = { readSaveResult };
