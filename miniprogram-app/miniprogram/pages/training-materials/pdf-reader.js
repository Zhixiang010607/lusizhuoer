"use strict";
const engine = require("./pdf-engine");

// Draw over the rendered pixels. Some WeChat canvas implementations paint
// above sibling views. Never write the identity to the PDF or its private cache.
function paintMark(canvas, sheet, width, viewport, mark) {
  const ctx = canvas.getContext("2d");
  ctx.save();
  try {
    ctx.scale(canvas.width / width, canvas.height / sheet.h);
    const stepX = width / Math.max(1, Math.round(width / viewport));
    const stepY = sheet.h / Math.max(1, Math.round(sheet.h / Math.min(450, viewport)));
    const size = Math.min(viewport >= 700 ? 17 : 14, Math.floor(stepX / 17));
    ctx.font = "bold " + size + "px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const xShift = [0.63, 0.37, 0.36, 0.62][mark.position];
    const yShift = [0.32, 0.65, 0.37, 0.69][mark.position];
    for (let y = yShift * stepY; y < sheet.h; y += stepY) {
      for (let x = xShift * stepX; x < width; x += stepX) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-0.18);
        ctx.fillStyle = "rgba(255,255,255,0.24)";
        ctx.fillRect(-size * 6.1, -size * 1.55, size * 12.2, size * 3.1);
        ctx.fillStyle = "rgba(39,30,20,0.30)";
        ctx.fillText(mark.name + " · " + mark.code, 0, -size * 0.63, size * 11.6);
        ctx.fillText(mark.time, 0, size * 0.63, size * 11.6);
        ctx.restore();
      }
    }
  } finally { ctx.restore(); }
}

// Use a single offscreen surface. Native canvases in a scroll-view can overflow
// the toolbar. Only the visible window of private, watermarked images is kept.
async function open(page, filePath, material, check) {
  const doc = await engine.open(filePath, material.bytes, check);
  let disposed = false, version = 0, drawTimer, pinch, zoom = 1;
  let sheets = [], extent = 0, top = 0, left = 0, range = "";
  const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
  let width = info.windowWidth, height = info.windowHeight;
  const density = Math.min(3, Math.max(1, info.pixelRatio || 2));
  const painted = new Map();
  let drawing = false, redraw = false;
  function discard(src) {
    if (!src) return;
    try { wx.getFileSystemManager().unlink({ filePath: src, fail() {} }); } catch (_) {}
  }
  const current = () => !disposed && page._reader === reader;
  const sheetWidth = () => Math.round(width * zoom);

  function extend() {
    while (sheets.length < doc.count && extent < top + 2.5 * height) {
      const index = sheets.length;
      const h = Math.max(1, Math.round(doc.ratio(index) * sheetWidth()));
      sheets.push({ index, y: extent, h });
      extent += h + 8;
    }
  }

  async function draw(token) {
    if (!current() || token !== version) return;
    if (drawing) { redraw = true; return; }
    drawing = true;
    try {
      const canvas = await new Promise(resolve => {
        page.createSelectorQuery().select(".sheet-canvas").node().exec(res => resolve(res?.[0]?.node));
      });
      if (!current() || token !== version) return;
      if (!canvas) throw new Error("CANVAS_UNAVAILABLE");
      const mark = page.data.mark, slots = page.data.reader.slots;
      for (let i = 0; i < slots.length; i++) {
        check();
        const {index} = slots[i];
        const key = [sheetWidth(), mark?.time].join("/");
        const previous = painted.get(index);
        if (previous?.key === key) continue;
        doc.paint(index, canvas, sheetWidth(), density);
        if (mark) paintMark(canvas, sheets[index], sheetWidth(), width, mark);
        const {width: w, height: h} = canvas;
        const result = await new Promise((success, fail) => wx.canvasToTempFilePath({
          canvas, x: 0, y: 0, width: w, height: h, destWidth: w, destHeight: h,
          fileType: "jpg", quality: 0.96, success, fail
        }));
        const src = result.tempFilePath;
        if (!src) throw new Error("CANVAS_UNAVAILABLE");
        if (!current() || token !== version || mark?.time !== page.data.mark?.time) { discard(src); return; }
        try { check(); } catch (err) { discard(src); throw err; }
        painted.set(index, {key, src});
        page.setData({ ["reader.slots[" + i + "].src"]: src }, () => discard(previous?.src));
      }
    } catch (_) {
      if (current() && token === version) page.pdfFailed();
    } finally {
      drawing = false;
      if (redraw && current()) { redraw = false; draw(version); }
    }
  }
  function display(reset = false) {
    if (!current()) return;
    check();
    extend();
    top = Math.min(top, Math.max(0, extent - height + (width >= 700 ? 60 : 50)));
    left = Math.min(left, Math.max(0, sheetWidth() - width));
    let at = 0;
    while (at + 1 < sheets.length && sheets[at + 1].y <= top + height * 0.35) at++;
    const slots = sheets.filter(s => s.y + s.h >= top - height * 0.25 && s.y < top + height * 1.25);
    const next = [sheetWidth(),slots[0]?.index,slots[slots.length-1]?.index,extent].join("/");
    if (!reset && range === next) {
      if (page.data.reader?.number !== at + 1) page.setData({ "reader.number": at + 1 });
      return;
    }
    range = next;
    const token = ++version;
    // Changing the requested position only on a zoom avoids fighting touch scrolling.
    const visible = slots.map(s => ({ ...s, src: painted.get(s.index)?.src || "" }));
    for (const [index, item] of painted) {
      if (!slots.some(s => s.index === index)) {
        discard(item.src);
        painted.delete(index);
      }
    }
    const readerData = { width: sheetWidth(), extent, slots: visible, number: at + 1, count: doc.count, zoom, percent: Math.round(zoom * 100) };
    const update = { reader: readerData };
    if (reset) Object.assign(update, { pdfTop: top, pdfLeft: left });
    page.setData(update, () => {
      if (!current() || token !== version) return;
      clearTimeout(drawTimer);
      drawTimer = setTimeout(() => draw(token), 0);
    });
  }
  function scale(value, newWidth = width, newHeight = height) {
    const next = Math.min(3, Math.max(1, Math.round(value * 10) / 10));
    if (next === zoom && width === newWidth && height === newHeight) return;
    const factor = newWidth * next / sheetWidth();
    top = Math.max(0, Math.round((top + height / 2) * factor - newHeight / 2));
    left = Math.max(0, Math.round((left + width / 2) * factor - newWidth / 2));
    width = newWidth; height = newHeight; zoom = next;
    sheets = []; extent = 0;
    display(true);
  }
  const distance = touches => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
  const reader = {
    scroll(detail) {
      top = Math.min(extent, Math.max(0, Number(detail.scrollTop) || 0));
      left = Math.max(0, Number(detail.scrollLeft) || 0);
      display();
    },
    refreshMark() { if (current()) draw(version); },
    zoom(step) { scale(zoom + step); },
    resize(size) { if (size?.windowWidth && size.windowHeight) scale(zoom, size.windowWidth, size.windowHeight); },
    touch(touches) {
      if (touches?.length === 2) {
        const d = distance(touches);
        if (!pinch) pinch = { initial: d, zoom };
        pinch.final = d;
      } else if (pinch) {
        const last = pinch;
        pinch = null;
        if (last.initial > 0 && last.final > 0) scale(last.zoom * last.final / last.initial);
      }
    },
    close() {
      if (disposed) return;
      disposed = true;
      clearTimeout(drawTimer);
      for (const item of painted.values()) discard(item.src);
      painted.clear();
      doc.close();
    }
  };
  try {
    check();
    page._reader = reader;
    display(true);
  } catch (error) {
    reader.close();
    if (page._reader === reader) page._reader = null;
    throw error;
  }
}

module.exports = { open };
