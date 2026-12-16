// Spike API Worker: every library inside workerd under wrangler dev.
import { PDFDocument, PDFName, PDFRawStream, PDFDict, PDFArray, PDFString } from 'pdf-lib';
import { Inflate } from 'pako';
import QRCode from 'qrcode/lib/server.js';
import { getDocumentProxy, extractText, getResolvedPDFJS } from 'unpdf';
import { readBarcodesFromImageData, prepareZXingModule } from 'zxing-wasm/reader';
import zxingWasm from 'zxing-wasm/reader/zxing_reader.wasm';

const json = (value, status = 200) => new Response(JSON.stringify(value, null, 1), { status, headers: { 'content-type': 'application/json' } });
const t0 = () => Date.now();

let zxingReady = false;
async function ensureZXing() {
  if (zxingReady) return;
  await prepareZXingModule({
    overrides: { instantiateWasm(imports, done) { WebAssembly.instantiate(zxingWasm, imports).then((instance) => done(instance)); return {}; } },
    fireImmediately: true,
  });
  zxingReady = true;
}

async function item(name, fn) {
  const start = t0();
  try { return { name, pass: true, ms: t0() - start, detail: await fn() }; } catch (error) {
    return { name, pass: false, ms: t0() - start, error: `${error?.name}: ${error?.message}`.slice(0, 300) };
  }
}

// QR as a 300 dpi greyscale crop: modules scaled to a 1.2 inch square, with
// deterministic noise so it is not a perfect render.
function qrCrop(text) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size; const px = 360; const scale = Math.floor(px / (n + 8)); const off = Math.floor((px - n * scale) / 2);
  const rgba = new Uint8ClampedArray(px * px * 4).fill(255);
  let seed = 12345;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
  for (let y = 0; y < px; y += 1) for (let x = 0; x < px; x += 1) {
    const mx = Math.floor((x - off) / scale); const my = Math.floor((y - off) / scale);
    const dark = mx >= 0 && my >= 0 && mx < n && my < n && qr.modules.get(my, mx);
    const v = Math.max(0, Math.min(255, (dark ? 25 : 235) + (rnd() - 0.5) * 60));
    const i = (y * px + x) * 4; rgba[i] = rgba[i + 1] = rgba[i + 2] = v; rgba[i + 3] = 255;
  }
  return { data: rgba, width: px, height: px, colorSpace: 'srgb' };
}

async function libs() {
  const results = [];
  const pdfjs = await getResolvedPDFJS();
  results.push({ name: 'unpdf bundled pdfjs version', pass: true, detail: pdfjs.version });
  let png;
  results.push(await item('qrcode toBuffer PNG', async () => { png = await QRCode.toBuffer('pfp:test-page-code-0001', { type: 'png', width: 200 }); return { bytes: png.length, pngMagic: [...png.slice(1, 4)].map((c) => String.fromCharCode(c)).join('') }; }));
  if (!png) results.push(await item('qrcode create (matrix only, fallback)', async () => QRCode.create('x').modules.size));
  results.push(await item('pdf-lib embedPdf + drawImage (needs PNG)', async () => {
    const src = await PDFDocument.create(); src.addPage([300, 300]).drawText('src');
    const srcBytes = await src.save();
    const doc = await PDFDocument.create();
    const [embedded] = await doc.embedPdf(await PDFDocument.load(srcBytes), [0]);
    const page = doc.addPage([612, 792]); page.drawPage(embedded, { x: 10, y: 10, width: 150, height: 150 });
    const img = await doc.embedPng(png); page.drawImage(img, { x: 300, y: 300, width: 90, height: 90 });
    return { outBytes: (await doc.save()).length };
  }));
  results.push(await item('zxing-wasm decode 300 dpi crop', async () => {
    await ensureZXing(); const out = await readBarcodesFromImageData(qrCrop('pfp:test-page-code-0001'), { formats: ['QRCode'], tryHarder: true });
    if (out.length !== 1 || out[0].text !== 'pfp:test-page-code-0001') throw new Error(`decoded ${JSON.stringify(out.map((o) => o.text))}`);
    return { text: out[0].text, isValid: out[0].isValid };
  }));
  const src = await PDFDocument.create(); const p = src.addPage([612, 792]); p.drawText('Sign here {{sign}} and date {{date}}', { x: 72, y: 600, size: 12 });
  const bytes = new Uint8Array(await src.save());
  results.push(await item('unpdf extractText + isEvalSupported false', async () => {
    const doc = await getDocumentProxy(bytes.slice(), { isEvalSupported: false });
    const { text } = await extractText(doc, { mergePages: true });
    return { text: text.slice(0, 60) };
  }));
  results.push(await item('unpdf text positions + operator list', async () => {
    const doc = await getDocumentProxy(bytes.slice(), { isEvalSupported: false });
    const page = await doc.getPage(1);
    const content = await page.getTextContent();
    const tag = content.items.find((i) => i.str.includes('{{sign}}')) ?? content.items[0];
    const ops = await page.getOperatorList();
    return { tagStr: tag.str, transform: tag.transform, width: tag.width, ops: ops.fnArray.length };
  }));
  return results;
}

// Guard used by every hostile and big-file path.
const CAP_STREAM = 64 * 1024 * 1024; const CAP_TOTAL = 200 * 1024 * 1024;
// Bounded inflate with pako (already a dependency of pdf-lib): input goes in
// 4 KB at a time and the output is counted, never kept, so memory stays flat
// whatever the ratio. workerd's DecompressionStream does not push back: a
// 1 GiB bomb was fully inflated in memory before the cap could stop it.
async function inflatedSize(bytes, cap) {
  let total = 0;
  const inflator = new Inflate();
  inflator.onData = (chunk) => { total += chunk.length; };
  for (let i = 0; i < bytes.length; i += 4096) {
    inflator.push(bytes.subarray(i, Math.min(i + 4096, bytes.length)), false);
    if (inflator.err) return -2;
    if (total > cap) return -1;
  }
  return total;
}

function structuralFindings(doc) {
  const found = new Set(); const ctx = doc.context;
  const root = doc.catalog;
  for (const key of ['OpenAction', 'AA', 'JavaScript', 'AcroForm', 'Launch']) if (root.has(PDFName.of(key))) found.add(`catalog:${key}`);
  const names = root.lookupMaybe(PDFName.of('Names'), PDFDict);
  if (names) for (const key of ['JavaScript', 'EmbeddedFiles']) if (names.has(PDFName.of(key))) found.add(`names:${key}`);
  let objects = 0; let maxDepth = 0;
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    objects += 1;
    const dict = obj instanceof PDFDict ? obj : obj.dict;
    if (dict instanceof PDFDict) {
      if (dict.has(PDFName.of('JS'))) found.add('object:JS');
      if (dict.has(PDFName.of('EF'))) found.add('object:EF');
      const s = dict.get(PDFName.of('S'));
      if (s && ['JavaScript', 'Launch', 'URI', 'SubmitForm', 'ImportData'].includes(s.decodeText?.() ?? s.asString?.() ?? String(s).slice(1))) found.add(`action:${String(s).slice(1)}`);
    }
    if (obj instanceof PDFArray) maxDepth = Math.max(maxDepth, 1);
  }
  return { findings: [...found], objects };
}

async function guardedLoad(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  const verdict = structuralFindings(doc);
  let total = 0; let streams = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    streams += 1;
    const filter = obj.dict.get(PDFName.of('Filter'));
    if (filter && String(filter).includes('FlateDecode')) {
      const size = await inflatedSize(obj.contents, Math.min(CAP_STREAM, CAP_TOTAL - total));
      if (size < 0) return { reject: 'inflate_cap', streams, ...verdict };
      total += size;
    }
  }
  return { reject: verdict.findings.length > 0 ? 'structure' : null, streams, inflated: total, ...verdict, doc };
}

async function hostile(name, bytes) {
  const out = { name, inputBytes: bytes.length };
  const start = t0();
  try {
    const verdict = await guardedLoad(bytes);
    out.guard = { reject: verdict.reject, findings: verdict.findings, objects: verdict.objects, streams: verdict.streams, inflated: verdict.inflated };
    if (verdict.doc && verdict.reject === 'structure') {
      // Sanitize alternative: copy pages into a fresh document, which drops catalog level actions and attachments.
      const clean = await PDFDocument.create(); const pages = await clean.copyPages(verdict.doc, verdict.doc.getPageIndices());
      pages.forEach((p) => clean.addPage(p)); const cleanBytes = await clean.save();
      const re = await PDFDocument.load(cleanBytes); out.sanitized = { bytes: cleanBytes.length, residual: structuralFindings(re).findings };
    }
    out.outcome = verdict.reject ? `rejected:${verdict.reject}` : 'accepted';
  } catch (error) { out.outcome = `rejected:parse_error`; out.error = `${error?.name}: ${error?.message}`.slice(0, 160); }
  out.guardMs = t0() - start;
  return out;
}

// Unguarded pdfjs on the same bytes, to show why the guard exists.
async function unguarded(bytes) {
  const start = t0();
  try { const doc = await getDocumentProxy(bytes.slice(), { isEvalSupported: false }); const page = await doc.getPage(1); await page.getTextContent(); await page.getOperatorList(); return { outcome: 'completed', ms: t0() - start }; } catch (error) { return { outcome: 'threw', error: `${error?.name}: ${error?.message}`.slice(0, 160), ms: t0() - start }; }
}

async function aesKey(label) { return crypto.subtle.importKey('raw', new Uint8Array(32).fill(label), 'AES-GCM', false, ['encrypt', 'decrypt']); }
async function seal(bytes, key) { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)); const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out; }

// The full create path: parse, find tags and bounds, stamp, encrypt twice.
async function fullPath(bytes) {
  const timings = {}; const lap = (k, s) => { timings[k] = t0() - s; };
  let s = t0();
  const guarded = await guardedLoad(bytes); lap('guard', s);
  if (guarded.reject) return { reject: guarded.reject };
  s = t0();
  const pdf = await getDocumentProxy(bytes.slice(), { isEvalSupported: false }); lap('unpdf_open', s);
  s = t0();
  const tags = []; let opCount = 0;
  for (let i = 1; i <= pdf.numPages; i += 1) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    for (const it of content.items) if (it.str.includes('{{sign}}')) tags.push({ page: i, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height });
    opCount += (await page.getOperatorList()).fnArray.length;
    page.cleanup();
  }
  lap('tags_and_bounds', s);
  s = t0();
  const doc = guarded.doc; const png = await QRCode.toBuffer('pfp:full-path-0001', { type: 'png', width: 120 }); const qr = await doc.embedPng(png);
  for (const page of doc.getPages()) page.drawImage(qr, { x: page.getWidth() - 72, y: 24, width: 48, height: 48 });
  const stamped = await doc.save({ useObjectStreams: false }); lap('stamp_and_save', s);
  s = t0();
  const once = await seal(stamped, await aesKey(1)); const twice = await seal(once, await aesKey(2)); lap('encrypt_twice', s);
  return { pages: pdf.numPages, tags: tags.length, opCount, stampedBytes: stamped.length, encryptedBytes: twice.length, timings };
}


// Lean variant: one copy of the input, stages run in sequence and drop their
// references, no IV concatenation.
async function sealLean(bytes, key) { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes); return { iv, ct }; }
async function fullPathLean(buffer) {
  const timings = {}; const lap = (k, s) => { timings[k] = t0() - s; };
  let bytes = new Uint8Array(buffer);
  let s = t0();
  // 1. Tags and bounds on the original bytes (pdfjs reads from the buffer in place), then destroy.
  // pdfjs detaches (transfers) its input, so it gets its own copy, which is dropped at destroy().
  const pdf = await getDocumentProxy(bytes.slice(), { isEvalSupported: false });
  const tags = []; let opCount = 0; const pages = pdf.numPages;
  for (let i = 1; i <= pages; i += 1) {
    const page = await pdf.getPage(i);
    for (const it of (await page.getTextContent()).items) if (it.str.includes('{{sign}}')) tags.push({ page: i, x: it.transform[4], y: it.transform[5] });
    opCount += (await page.getOperatorList()).fnArray.length; page.cleanup();
  }
  await pdf.loadingTask.destroy(); lap('unpdf_tags_and_bounds', s);
  // 2. Guard and stamp with pdf-lib; the original buffer is released after load.
  s = t0();
  let guarded = await guardedLoad(bytes); bytes = null;
  if (guarded.reject) return { reject: guarded.reject };
  const doc = guarded.doc; guarded = null;
  const qr = await doc.embedPng(await QRCode.toBuffer('pfp:full-path-0001', { type: 'png', width: 120 }));
  for (const page of doc.getPages()) page.drawImage(qr, { x: page.getWidth() - 72, y: 24, width: 48, height: 48 });
  let stamped = await doc.save({ useObjectStreams: false }); lap('guard_stamp_save', s);
  // 3. Encrypt twice (under the request key, then the account key), dropping each input.
  s = t0();
  const stampedLength = stamped.length;
  const first = await sealLean(stamped, await aesKey(1)); stamped = null;
  const second = await sealLean(first.ct, await aesKey(2)); first.ct = null; lap('encrypt_twice', s);
  return { pages, tags: tags.length, opCount, stampedBytes: stampedLength, encryptedBytes: second.ct.byteLength, timings };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/mem') { try { return json(process.memoryUsage()); } catch (e) { return json({ err: String(e) }); } }
    if (url.pathname === '/libs') return json(await libs());
    if (url.pathname === '/fullpath') return json(await fullPath(new Uint8Array(await request.arrayBuffer())));
    if (url.pathname === '/fullpath-lean') return json(await fullPathLean(await request.arrayBuffer()));
    if (url.pathname === '/dbg-load') { const b = new Uint8Array(await request.arrayBuffer()); const d = await PDFDocument.load(b, { updateMetadata: false }); return json({ pages: d.getPageCount() }); }
    if (url.pathname === '/dbg-inflate') { const b = new Uint8Array(await request.arrayBuffer()); const d = await PDFDocument.load(b, { updateMetadata: false }); const out = []; for (const [, o] of d.context.enumerateIndirectObjects()) if (o instanceof PDFRawStream && String(o.dict.get(PDFName.of('Filter'))).includes('Flate')) out.push(await inflatedSize(o.contents, CAP_STREAM)); return json(out); }
    if (url.pathname === '/floor') return json({ n: (await request.arrayBuffer()).byteLength });
    if (url.pathname === '/hostile') return json(await hostile(url.searchParams.get('name'), new Uint8Array(await request.arrayBuffer())));
    if (url.pathname === '/unguarded') return json(await unguarded(new Uint8Array(await request.arrayBuffer())));
    if (url.pathname === '/vault') {
      const bytes = new Uint8Array(await request.arrayBuffer());
      const s = t0();
      const sealed = await env.VAULT.fetch('https://vault/seal', { method: 'POST', body: bytes });
      const sealedBytes = new Uint8Array(await sealed.arrayBuffer()); const t1 = t0();
      const opened = await env.VAULT.fetch('https://vault/open', { method: 'POST', body: sealedBytes });
      const openedBytes = new Uint8Array(await opened.arrayBuffer());
      const same = openedBytes.length === bytes.length && (await crypto.subtle.digest('SHA-256', openedBytes)).byteLength === 32 && [...new Uint8Array(await crypto.subtle.digest('SHA-256', openedBytes))].join() === [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].join();
      return json({ sealedBytes: sealedBytes.length, sealMs: t1 - s, openMs: t0() - t1, roundTripEqual: same });
    }
    return new Response('spike api', { status: 200 });
  },
};
