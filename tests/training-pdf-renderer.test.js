"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), zlib = require("node:zlib");
const root = path.resolve(__dirname, "../miniprogram-app/miniprogram");
const engine = require(path.join(root, "pages/training-materials/pdf-engine"));
function fixture() {
  const page = n => `<< /Type /Page /Parent 2 0 R /Resources <<>> /MediaBox [0 0 150 200] /Contents ${n} 0 R >>`;
  const paint = rgb => {
    const data = rgb + " rg 0 0 150 200 re f\n";
    return `<< /Length ${data.length} >>\nstream\n${data}endstream`;
  };
  let file = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f "];
  for (const obj of ["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    page(5),page(6),paint("1 0 0"),paint("0 1 0")]) {
    const i = offsets.length;
    offsets.push(String(file.length).padStart(10,"0")+" 00000 n ");
    file += `${i} 0 obj\n${obj}\nendobj\n`;
  }
  return Buffer.from(file + `xref\n0 7\n${offsets.join("\n")}\ntrailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF\n`);
}
test("shipped compressed PDFium reads two pages with correct dimensions and RGBA, rejects truncation and stale reads",async t=>{
  const file = fixture();
  global.WXWebAssembly = { instantiate: (resource,imports) => WebAssembly.instantiate(
    zlib.brotliDecompressSync(fs.readFileSync(path.join(root, resource))),imports) };
  global.wx = {getFileSystemManager:()=>({readFile({position,length,success}) {
    const data = file.subarray(position,position+length);
    success({data:data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength)});
  }})};
  t.after(()=>{delete global.wx;delete global.WXWebAssembly;});
  const doc = await engine.open("local", file.length, ()=>{});
  assert.equal(doc.count,2);
  assert.equal(doc.ratio(0),4/3);
  const pixels = [];
  const canvas = {getContext:()=>({
    createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
    putImageData:img=>pixels.push(Array.from(img.data.slice(0,4)))
  })};
  doc.paint(0,canvas,390,2);
  assert.equal(canvas.width,780);assert.equal(canvas.height,1040);
  doc.paint(1,canvas,2200,3);
  assert.ok(canvas.width*canvas.height<=3001000);
  assert.deepEqual(pixels,[[255,0,0,255],[0,255,0,255]]);
  assert.throws(()=>doc.ratio(2));
  doc.close();
  assert.throws(()=>doc.ratio(0));
  await assert.rejects(engine.open("local",file.length+1,()=>{}),/PDF_INVALID/);
  let checks = 0;
  await assert.rejects(engine.open("local",file.length,()=>{if (++checks>1) throw Error("account changed");}),/account changed/);
  await assert.rejects(engine.open("local",100*1024*1024+1,()=>{}),/PDF_INVALID/);
});

test("the PDF parser and license are included even when the packager drops unused files",()=>{
  const project = JSON.parse(fs.readFileSync(path.join(root, "../project.config.json")));
  for(const name of ["pdfium-LICENSE.txt","pdfium.wasm.br"]){
    const resource = "pages/training-materials/" + name;
    assert.ok(project.packOptions.include.some(rule=>rule.type==="file" && rule.value===resource));
    assert.ok(fs.statSync(path.join(root,resource)).size > 0);
  }
});
