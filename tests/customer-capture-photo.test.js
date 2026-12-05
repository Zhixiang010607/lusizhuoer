const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'miniprogram-app/miniprogram/services/customer-capture-photo.js'), 'utf8');
const PAGE = fs.readFileSync(path.join(ROOT, 'miniprogram-app/miniprogram/pages/customer-create/index.js'), 'utf8');
const MB = 1024 * 1024;

function photoHarness(source = { width: 4032, height: 3024, size: MB, type: 'jpeg' }, outputs = []) {
  const files = new Map([['/original.jpg', { ...source, data: 'b3JpZ2luYWw=' }]]);
  const writes = [], reads = [];
  const wx = {
    getImageInfo(options) {
      const file = files.get(options.src);
      if (!file) return options.fail(new Error('missing'));
      options.success(file);
    },
    getFileSystemManager() { return {
      getFileInfo(options) { options.success({ size: files.get(options.filePath)?.size }); },
      readFile(options) { reads.push(options.filePath); options.success({ data: files.get(options.filePath)?.data }); }
    }; },
    compressImage(options) {
      writes.push(options);
      const output = outputs[writes.length - 1] || outputs[outputs.length - 1];
      if (output?.error) return options.fail(new Error('native failure'));
      const outputPath = `/output-${writes.length}.jpg`;
      files.set(outputPath, { ...output, data: 'bm9ybWFsaXplZA==' });
      options.success({ tempFilePath: outputPath });
    }
  };
  const context = { wx, module: { exports: {} } };
  vm.runInNewContext(SOURCE, context);
  return { prepare: context.module.exports.prepareCustomerCapture, wx, files, writes, reads };
}

test('small-byte 4032px landscape is proportionally reduced before base64 reading', async () => {
  const h = photoHarness(undefined, [{ width: 4000, height: 3000, size: 800000, type: 'jpeg' }]);
  const result = await h.prepare({ originalPath: '/original.jpg', imageBase64: 'old' });
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].compressedWidth, 4000);
  assert.equal('compressedHeight' in h.writes[0], false);
  assert.deepEqual(h.reads, ['/output-1.jpg']);
  assert.equal(result.imageBase64, 'data:image/jpeg;base64,bm9ybWFsaXplZA==');
  assert.deepEqual([result.imageWidth, result.imageHeight, result.originalBytes], [4000, 3000, 800000]);
});

test('portrait only specifies the long height and accepts an EXIF-axis swap', async () => {
  const h = photoHarness({ width: 3024, height: 4032, size: MB, type: 'jpeg' },
    [{ width: 4000, height: 3000, size: MB, type: 'jpeg' }]);
  await h.prepare({ originalPath: '/original.jpg' });
  assert.equal(h.writes[0].compressedHeight, 4000);
  assert.equal('compressedWidth' in h.writes[0], false);
});

test('PNG uses its own 2000px limit and preserves the returned MIME type', async () => {
  const h = photoHarness({ width: 3024, height: 4032, size: MB, type: 'png' },
    [{ width: 1500, height: 2000, size: 700000, type: 'png' }]);
  const result = await h.prepare({ originalPath: '/original.jpg' });
  assert.equal(h.writes[0].compressedHeight, 2000);
  assert.equal(result.imageBase64, 'data:image/png;base64,bm9ybWFsaXplZA==');
});

for (const [type, width, height] of [['jpeg', 4000, 3000], ['jpg', 3000, 4000], ['png', 2000, 1500]]) {
  test(`compliant ${type} ${width}x${height} keeps existing bytes without recompression`, async () => {
    const h = photoHarness({ type, width, height, size: 3 * MB });
    const result = await h.prepare({ originalPath: '/original.jpg' });
    assert.equal(h.writes.length, 0);
    assert.equal(result.originalPath, '/original.jpg');
    assert.equal(result.imageBase64, `data:image/${type === 'jpg' ? 'jpeg' : type};base64,b3JpZ2luYWw=`);
  });
}

test('byte-size retries remain bounded and always re-encode the source', async () => {
  const base = { width: 4000, height: 3000, type: 'jpeg' };
  const h = photoHarness(undefined, [{ ...base, size: 4 * MB }, { ...base, size: 3 * MB + 1 }, { ...base, size: MB }]);
  await h.prepare({ originalPath: '/original.jpg' });
  assert.deepEqual(h.writes.map(x => x.quality), [92, 88, 80]);
  assert.ok(h.writes.every(x => x.src === '/original.jpg'));
  assert.deepEqual(h.reads, ['/output-3.jpg']);
});

for (const [label, output] of [
  ['native API ignores the requested pixel bound', { width: 4032, height: 3024, size: MB, type: 'jpeg' }],
  ['native API returns a cropped aspect ratio', { width: 4000, height: 2000, size: MB, type: 'jpeg' }],
  ['output still exceeds 3MiB', { width: 4000, height: 3000, size: 4 * MB, type: 'jpeg' }],
  ['unexpected non-JPEG output exceeds its own limit', { width: 4000, height: 3000, size: MB, type: 'png' }]
]) {
  test(`${label}: never fall back to the rejected original`, async () => {
    const h = photoHarness(undefined, [output]);
    await assert.rejects(h.prepare({ originalPath: '/original.jpg' }), /尺寸处理未完成/);
    assert.equal(h.writes.length, 3);
    assert.deepEqual(h.reads, []);
  });
}

test('missing capture, unusable metadata and unavailable native compression fail before upload', async () => {
  const h = photoHarness();
  await assert.rejects(h.prepare(null), /现场照片已失效/);
  await assert.rejects(h.prepare({ originalPath: '/missing.jpg' }), /无法读取/);
  delete h.wx.compressImage;
  await assert.rejects(h.prepare({ originalPath: '/original.jpg' }), /请更新微信/);
  assert.deepEqual(h.reads, []);
});

function pageHarness(prepare) {
  let definition;
  const calls = [], routes = [];
  const component = { getCapture: () => ({ originalPath: '/original.jpg', imageBase64: 'oversized' }), reset() {} };
  const context = {
    Page(value) { definition = value; },
    wx: { redirectTo: value => routes.push(value.url) },
    require(name) {
      if (name.endsWith('/customer-capture-photo')) return { prepareCustomerCapture: prepare };
      if (name.endsWith('/query-tools')) return { businessToday: () => '2026-12-05' };
      if (name.endsWith('/session')) return {};
      if (name.endsWith('/api')) return { callFace: async (action, data) => {
        calls.push({ action, data });
        if (action === 'registerCustomer') return { customer: { customerCode: 'QA', facePersonId: 'QA', photoFileId: 'QA' } };
        return { accepted: true };
      } };
      throw new Error(name);
    }
  };
  vm.runInNewContext(PAGE, context);
  const page = { ...definition, data: { ...definition.data, store: { id: '1' }, name: '测试', birthDate: '2000-01-01', consent: true },
    setData(value) { Object.assign(this.data, value); }, selectComponent() { return component; } };
  return { page, calls, routes };
}

test('enrolment validates and registers the same prepared image with a stable request ID', async () => {
  let release;
  const h = pageHarness(() => new Promise(resolve => { release = resolve; }));
  h.page._requestId = 'fixed_request_123';
  const submitting = h.page.submit();
  assert.equal(h.page.data.busy, true);
  await h.page.submit();
  assert.equal(h.calls.length, 0);
  h.page._requestId = ''; // A camera event during asynchronous image preparation.
  release({ imageBase64: 'prepared' });
  await submitting;
  assert.deepEqual(h.calls.map(x => x.action), ['validateCapture', 'registerCustomer']);
  assert.ok(h.calls.every(x => x.data.imageBase64 === 'prepared'));
  assert.equal(h.calls[1].data.clientRequestId, 'fixed_request_123');
  assert.equal(h.page.data.busy, false);
  assert.equal(h.routes.length, 1);
});

test('preprocessing failure neither validates nor creates a customer and releases the busy state', async () => {
  const h = pageHarness(async () => { throw new Error('照片尺寸处理未完成'); });
  await h.page.submit();
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.routes, []);
  assert.equal(h.page.data.error, true);
  assert.equal(h.page.data.busy, false);
  assert.match(h.page.data.message, /照片尺寸处理未完成/);
});
