// Generates every spike fixture with code; no real documents (AGENTS.md rule 8).
import { pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject, PDFDocument, StandardFonts, PDFName, PDFString, PDFDict, PDFArray, PDFNumber } from 'pdf-lib';
import { deflateSync, createDeflate } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, createWriteStream } from 'node:fs';
import { once } from 'node:events';

mkdirSync('fixtures', { recursive: true });
const MB = Number(process.env.TARGET_MB ?? 20); const SIDE = Math.round(Math.sqrt((MB * 1e6) / 30 / 3)); const W = SIDE, H = SIDE;

// 30 pages, one RGB image XObject of random bytes per page (worst case for
// Flate), plus a {{sign}} text tag on every 3rd page. About 20 MB.
async function bigScanLike() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 30; i += 1) {
    const page = doc.addPage([612, 792]);
    const data = deflateSync(randomBytes(W * H * 3), { level: 1 });
    const stream = doc.context.stream(data, { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode' });
    const ref = doc.context.register(stream);
    page.node.setXObject(PDFName.of('Im0'), ref);
    page.drawText(`Synthetic page ${i + 1}`, { x: 50, y: 750, size: 12, font });
    if (i % 3 === 0) page.drawText('Signed by: {{sign}}', { x: 72, y: 120 + i, size: 11, font });
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(468, 0, 0, 468, 72, 180), drawObject('Im0'), popGraphicsState());
  }
  const bytes = await doc.save({ useObjectStreams: false });
  writeFileSync(MB === 20 ? 'fixtures/big-30p.pdf' : `fixtures/big-30p-${MB}mb.pdf`, bytes);
  console.log('big-30p.pdf', bytes.length);
}

async function base(text) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText(text, { x: 72, y: 700, size: 12, font });
  return doc;
}

async function hostile() {
  let d = await base('hostile: javascript {{sign}}');
  const js = d.context.obj({ S: 'JavaScript', JS: PDFString.of('app.alert(1)') });
  d.catalog.set(PDFName.of('OpenAction'), d.context.register(js));
  writeFileSync('fixtures/hostile-javascript.pdf', await d.save());

  d = await base('hostile: open action {{sign}}');
  d.catalog.set(PDFName.of('OpenAction'), d.context.obj({ S: 'URI', URI: PDFString.of('https://example.invalid/') }));
  d.catalog.set(PDFName.of('AA'), d.context.obj({ O: d.context.obj({ S: 'Launch', F: PDFString.of('x.exe') }) }));
  writeFileSync('fixtures/hostile-open-action.pdf', await d.save());

  d = await base('hostile: embedded file {{sign}}');
  const ef = d.context.stream('synthetic attachment bytes', { Type: 'EmbeddedFile' });
  const spec = d.context.obj({ Type: 'Filespec', F: PDFString.of('a.txt'), EF: d.context.obj({ F: d.context.register(ef) }) });
  const names = d.context.obj({ EmbeddedFiles: d.context.obj({ Names: [PDFString.of('a.txt'), d.context.register(spec)] }) });
  d.catalog.set(PDFName.of('Names'), names);
  writeFileSync('fixtures/hostile-embedded-file.pdf', await d.save());

  d = await base('hostile: many objects {{sign}}');
  const refs = [];
  for (let i = 0; i < 10000; i += 1) refs.push(d.context.register(d.context.obj({ I: i })));
  d.catalog.set(PDFName.of('Junk'), d.context.obj(refs));
  writeFileSync('fixtures/hostile-10000-objects.pdf', await d.save({ useObjectStreams: false }));

  // Flate bomb: 1 GiB of zeros as a page content stream, about 1 MB deflated.
  d = await base('hostile: flate bomb {{sign}}');
  const chunk = Buffer.alloc(1 << 20);
  const parts = [];
  const z = createDeflate({ level: 9 });
  z.on('data', (c) => parts.push(c));
  for (let i = 0; i < 1024; i += 1) { if (!z.write(chunk)) await once(z, 'drain'); }
  z.end(); await once(z, 'end');
  const bomb = d.context.stream(Buffer.concat(parts), { Filter: 'FlateDecode' });
  const page = d.getPage(0);
  const existing = page.node.Contents();
  page.node.set(PDFName.of('Contents'), d.context.obj([existing, d.context.register(bomb)]));
  writeFileSync('fixtures/hostile-flate-bomb.pdf', await d.save());
  // A smaller, 256 MiB bomb to see unguarded behavior without risking the host.
  console.log('bomb deflated bytes', Buffer.concat(parts).length);

  // 500-deep nested arrays in one object (pdf-lib objects built by hand as text).
  d = await base('hostile: deep nesting {{sign}}');
  const depth = 500;
  const bytes = await d.save({ useObjectStreams: false });
  const text = Buffer.from(bytes).toString('latin1');
  const nested = '['.repeat(depth) + ']'.repeat(depth);
  // Append an incremental-update style object by rewriting: simplest is a raw
  // PDF assembled by hand with a correct xref.
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R /Deep 4 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
    nested,
  ];
  let out = '%PDF-1.7\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync('fixtures/hostile-deep-500.pdf', out, 'latin1');
  void text;
}

await bigScanLike();
if (!process.env.TARGET_MB) await hostile();
