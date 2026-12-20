"use strict";

// Local PDFium, @hyzyla/pdfium 2.1.13 dist/pdfium.wasm compressed with Brotli.
// Only the in-memory document/bitmap API is available. No WASI files or network.
const MAX_BYTES = 100 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;
const PAGE_BYTES = 65536;
const MAX_HEAP = 224 * 1024 * 1024;

async function createEngine() {
  if (typeof WXWebAssembly === "undefined") throw new Error("PDF_ENGINE");
  let lib;
  const stop = () => { throw new Error("PDF_ENGINE"); };
  const unsupported = () => -1;
  const invoke = (index, ...args) => lib.__indirect_function_table.get(index)(...args);
  const env = {
    invoke_viii: invoke, invoke_ii: invoke, invoke_iii: invoke, invoke_iiii: invoke, invoke_iiiii: invoke,
    _abort_js: stop, _emscripten_throw_longjmp: stop, emscripten_date_now: () => Date.now(),
    _tzset_js: unsupported, _localtime_js: unsupported, _gmtime_js: unsupported,
    __syscall_openat: unsupported, __syscall_fcntl64: unsupported, __syscall_ioctl: unsupported,
    __syscall_fstat64: unsupported, __syscall_stat64: unsupported, __syscall_newfstatat: unsupported,
    __syscall_lstat64: unsupported, __syscall_ftruncate64: unsupported, __syscall_getdents64: unsupported,
    __syscall_unlinkat: unsupported, __syscall_rmdir: unsupported,
    emscripten_resize_heap(wanted) {
      if (wanted <= 0 || wanted > MAX_HEAP) return 0;
      const current = lib.memory.buffer.byteLength;
      if (current >= wanted) return 1;
      const target = Math.min(MAX_HEAP, Math.max(current * 1.25, wanted));
      try { lib.memory.grow(Math.ceil((target - current) / PAGE_BYTES)); return 1; }
      catch (_) { return 0; }
    }
  };
  const wasi = {
    fd_close: unsupported, fd_write: unsupported, fd_read: unsupported, fd_sync: unsupported, fd_seek: unsupported,
    environ_sizes_get: unsupported, environ_get: unsupported
  };
  const result = await WXWebAssembly.instantiate("/pages/training-materials/pdfium.wasm.br",
    { env, wasi_snapshot_preview1: wasi });
  lib = result.instance.exports;
  lib.__wasm_call_ctors();
  lib.FPDF_InitLibrary();
  return lib;
}

function ensure(value) {
  if (!value) throw new Error("PDF_INVALID");
  return value;
}

async function open(path, bytes, check) {
  ensure(Number.isSafeInteger(bytes) && bytes >= 8 && bytes <= MAX_BYTES);
  const lib = await createEngine();
  let source = 0, doc = 0;
  function close() {
    if (doc) lib.FPDF_CloseDocument(doc);
    if (source) lib.free(source);
    doc = source = 0;
    lib.FPDF_DestroyLibrary();
  }
  try {
    check();
    source = ensure(lib.malloc(bytes));
    const fs = wx.getFileSystemManager();
    for (let position = 0; position < bytes; position += CHUNK) {
      const length = Math.min(bytes - position, CHUNK);
      const { data } = await new Promise((success, fail) => fs.readFile({ filePath: path, position, length, success, fail }));
      check();
      ensure(data.byteLength === length);
      new Uint8Array(lib.memory.buffer, source + position, length).set(new Uint8Array(data));
    }
    doc = ensure(lib.FPDF_LoadMemDocument(source, bytes, 0));
    const count = lib.FPDF_GetPageCount(doc);
    ensure(count > 0);
    function ratio(index) {
      ensure(doc && index >= 0 && index < count);
      const ptr = ensure(lib.malloc(8));
      try {
        ensure(lib.FPDF_GetPageSizeByIndexF(doc, index, ptr));
        const [w, h] = new Float32Array(lib.memory.buffer, ptr, 2);
        ensure(w > 0 && h > 0 && Number.isFinite(h / w));
        return h / w;
      } finally { lib.free(ptr); }
    }
    function paint(index, canvas, cssWidth, density) {
      const aspect = ratio(index);
      const width = Math.floor(Math.min(cssWidth * density, 2200, 3600 / aspect, Math.sqrt(3000000 / aspect)));
      const height = Math.round(width * aspect);
      ensure(width > 0 && height > 0);
      const page = ensure(lib.FPDF_LoadPage(doc, index));
      let bitmap = 0;
      try {
        bitmap = ensure(lib.FPDFBitmap_Create(width, height, 1));
        lib.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
        // ANNOT | LCD_TEXT | REVERSE_BYTE_ORDER yields RGBA for Canvas 2D.
        lib.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, 0x13);
        const pixels = ensure(lib.FPDFBitmap_GetBuffer(bitmap));
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        const image = ctx.createImageData(width, height);
        image.data.set(new Uint8Array(lib.memory.buffer, pixels, width * height * 4));
        ctx.putImageData(image, 0, 0);
      } finally {
        if (bitmap) lib.FPDFBitmap_Destroy(bitmap);
        lib.FPDF_ClosePage(page);
      }
    }
    return { count, ratio, paint, close };
  } catch (error) { close(); throw error; }
}

module.exports = { open };
