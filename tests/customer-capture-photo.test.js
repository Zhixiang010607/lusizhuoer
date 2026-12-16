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
  const writes = [], reads = [], binaryReads = [];
  const wx = {
    getImageInfo(options) {
      const file = files.get(options.src);
      if (!file) return options.fail(new Error('missing'));
      if (file.metadataError) return options.fail(new Error('temporary image unavailable'));
      options.success(file);
    },
    getFileSystemManager() { return {
      getFileInfo(options) { options.success({ size: files.get(options.filePath)?.size }); },
      readFile(options) {
        const file = files.get(options.filePath);
        if (options.encoding === 'base64') { reads.push(options.filePath); options.success({ data: file?.data }); }
        else { binaryReads.push(options.filePath); options.success({ data: file?.buffer }); }
      }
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
  const context = { wx, module: { exports: {} }, setTimeout, clearTimeout };
  vm.runInNewContext(SOURCE, context);
  return { prepare: context.module.exports.prepareCustomerCapture, wx, files, writes, reads, binaryReads };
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
    await assert.rejects(h.prepare({ originalPath: '/original.jpg' }), /P0[356]/);
    assert.equal(h.writes.length, 3);
    assert.deepEqual(h.reads, []);
  });
}

test('missing capture, unusable metadata and unavailable native compression fail before upload', async () => {
  const h = photoHarness();
  await assert.rejects(h.prepare(null), /现场照片已失效/);
  await assert.rejects(h.prepare({ originalPath: '/missing.jpg' }), /无法读取/);
  delete h.wx.compressImage;
  await assert.rejects(h.prepare({ originalPath: '/original.jpg' }), /更新微信/);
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
      if (name.endsWith('/session')) return { requireSession: () => ({ uid: 'qa-owner', role: 'store', storeId: '1' }) };
      if (name.endsWith('/api')) return { callFace: async (action, data) => {
        calls.push({ action, data });
        if (action === 'registerCustomer') return { customer: { customerCode: 'QA', facePersonId: 'QA', photoFileId: 'QA' } };
        return { accepted: true };
      } };
      throw new Error(name);
    }
  };
  vm.runInNewContext(PAGE, context);
  const page = { ...definition, data: { ...definition.data, session: { uid: 'qa-owner', role: 'store', storeId: '1' }, store: { id: '1' }, name: '测试', birthDate: '2000-01-01', consent: true },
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

function jpegHeader(width, height, progressive = false) {
  const bytes = Buffer.from([255,216, 255,225,0,4,0,0, 255,progressive?194:192,0,17,8,
    height>>8,height&255,width>>8,width&255,3,1,17,0,2,17,0,3,17,0,255,217]);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}
function pngHeader(width, height) {
  const bytes = Buffer.alloc(33);Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);
  bytes.writeUInt32BE(13,8);bytes.write('IHDR',12);bytes.writeUInt32BE(width,16);bytes.writeUInt32BE(height,20);
  return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
}
for (const [type, width, height, buffer] of [
  ['jpeg',4000,3000,jpegHeader(4000,3000)],
  ['jpeg',3000,4000,jpegHeader(3000,4000,true)],
  ['png',1500,2000,pngHeader(1500,2000)]
]) test(`readable ${type} temporary file survives getImageInfo failure without recompression`, async()=>{
  const h=photoHarness({type,width,height,size:MB,metadataError:true,buffer});
  const result=await h.prepare({originalPath:'/original.jpg'});
  assert.deepEqual([result.imageWidth,result.imageHeight],[width,height]);
  assert.equal(h.writes.length,0);assert.deepEqual(h.binaryReads,['/original.jpg']);assert.deepEqual(h.reads,['/original.jpg']);
});

test('native compressed bytes are checked through their JPEG header when image metadata API fails',async()=>{
  const h=photoHarness(undefined,[{type:'jpeg',width:4000,height:3000,size:MB,metadataError:true,buffer:jpegHeader(4000,3000)}]);
  const result=await h.prepare({originalPath:'/original.jpg'});
  assert.equal(result.imageWidth,4000);assert.equal(h.writes.length,1);assert.deepEqual(h.binaryReads,['/output-1.jpg']);
  assert.deepEqual(h.reads,['/output-1.jpg']);
});
for(const buffer of [new Uint8Array([255,216,255,192,255,255]).buffer,pngHeader(0,2000),new Uint8Array([0,0,0,0]).buffer]){
  test('malformed/truncated image headers cannot become accepted photo metadata',async()=>{
    const h=photoHarness({width:4000,height:3000,type:'jpeg',size:MB,metadataError:true,buffer});
    await assert.rejects(h.prepare({originalPath:'/original.jpg'}),/P01/);assert.deepEqual(h.reads,[]);
  });
}
function withCanvas(h, {swap=false, oversizedFirst=false, decodeError=false}={}) {
  const draws=[],exports=[],images=[];
  const canvas={width:1,height:1,createImage(){const image={width:swap?3024:4032,height:swap?4032:3024};
    Object.defineProperty(image,'src',{set(value){images.push(value);queueMicrotask(()=>decodeError?image.onerror():image.onload());}});return image;},
    getContext(){return {fillRect(){},drawImage(...args){draws.push(args);}};}};
  h.wx.canvasToTempFilePath=options=>{exports.push(options);const filePath=`/canvas-${exports.length}.jpg`;
    h.files.set(filePath,{width:options.destWidth,height:options.destHeight,type:'jpeg',size:oversizedFirst&&exports.length===1?4*MB:700000,data:'Y2FudmFz',metadataError:true,buffer:jpegHeader(options.destWidth,options.destHeight)});
    options.success({tempFilePath:filePath});};
  return {getCanvas:async()=>canvas,canvas,draws,exports,images};
}
for(const mode of ['native failed','native ignored resizing','native unavailable']){
  test(`${mode}: dedicated customer canvas produces a complete bounded photo`,async()=>{
    const h=photoHarness();
    if(mode==='native failed')h.wx.compressImage=opts=>{h.writes.push(opts);opts.fail(new Error('host compression failure'));};
    if(mode==='native ignored resizing')h.wx.compressImage=opts=>{h.writes.push(opts);opts.success({tempFilePath:'/original.jpg'});};
    if(mode==='native unavailable')delete h.wx.compressImage;
    const c=withCanvas(h),result=await h.prepare({originalPath:'/original.jpg'},{getCanvas:c.getCanvas});
    assert.equal(result.imageBase64,'data:image/jpeg;base64,Y2FudmFz');assert.equal(result.imageWidth,2000);assert.equal(result.imageHeight,1500);
    assert.equal(c.draws.length,1);assert.equal(c.draws[0].length,5);assert.deepEqual(c.draws[0].slice(1),[0,0,2000,1500]);
    assert.deepEqual(c.images,['/original.jpg']);assert.deepEqual(h.reads,['/canvas-1.jpg']);assert.deepEqual([c.canvas.width,c.canvas.height],[1,1]);
  });
}
test('canvas respects decoded EXIF axes and retries from source when first output exceeds byte cap',async()=>{
  const h=photoHarness();delete h.wx.compressImage;const c=withCanvas(h,{swap:true,oversizedFirst:true});
  const result=await h.prepare({originalPath:'/original.jpg'},{getCanvas:c.getCanvas});
  assert.deepEqual(c.images,['/original.jpg','/original.jpg']);assert.deepEqual(c.exports.map(x=>[x.destWidth,x.destHeight]),[[1500,2000],[1200,1600]]);
  assert.deepEqual([result.imageWidth,result.imageHeight],[1200,1600]);assert.deepEqual(h.reads,['/canvas-2.jpg']);
});
test('a canvas decode failure cannot upload the oversized source and releases the canvas backing store',async()=>{
  const h=photoHarness();delete h.wx.compressImage;const c=withCanvas(h,{decodeError:true});
  await assert.rejects(h.prepare({originalPath:'/original.jpg'},{getCanvas:c.getCanvas}),/P07/);
  assert.equal(c.images.length,2);assert.deepEqual(h.reads,[]);assert.deepEqual([c.canvas.width,c.canvas.height],[1,1]);
});
test('the hidden canvas belongs only to customer creation and never expands the page',()=>{
  const wxml=fs.readFileSync(path.join(ROOT,'miniprogram-app/miniprogram/pages/customer-create/index.wxml'),'utf8');
  const css=fs.readFileSync(path.join(ROOT,'miniprogram-app/miniprogram/pages/customer-create/index.wxss'),'utf8');
  assert.match(wxml,/<canvas type="2d" id="customerPhotoCanvas" class="customer-photo-canvas"/);
  assert.match(css,/\.customer-photo-canvas\s*\{[^}]*position:\s*fixed;[^}]*width:\s*1px;[^}]*height:\s*1px;[^}]*opacity:\s*0;/s);
  assert.match(PAGE,/prepareCustomerCapture\(capture,\s*\{ getCanvas:/);
});
