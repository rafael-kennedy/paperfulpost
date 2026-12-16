// Plan 0002, Revision: streaming upload and incremental stamping. The
// survey's verdict through the pdf Worker's contract client: a clean file
// is stamped incrementally; anything a viewer could run, fetch, or read
// differently from us goes to the full rewrite with its reason.
import { describe, expect, it } from 'vitest';
import { deflate } from 'pako';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient, type SurveyAnswer } from '@/pdf-worker/pdf-worker-contract';
import { makeOneFontPDF, makeRawPDF } from '@/test-utils/make-font-pdf';

const pdfApp = createPDFApp();
const client = createPDFWorkerClient(async (request) => pdfApp.fetch(request));

const HELVETICA = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
const TEXT = 'BT /F1 12 Tf 72 720 Td (Synthetic text) Tj ET';
const latin1 = new TextDecoder('latin1');
const encodeLatin1 = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0) & 0xff);

// In small chunks, as an upload arrives.
async function survey(bytes: Uint8Array, chunk = 777): Promise<SurveyAnswer> {
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      if (at >= bytes.length) controller.close();
      else controller.enqueue(bytes.slice(at, (at += chunk)));
    },
  });
  return client.surveyPDF(body, 'file');
}

async function verdictOf(bytes: Uint8Array, chunk?: number): Promise<string> {
  const answer = await survey(bytes, chunk);
  return answer.verdict === 'rewrite' ? answer.reason : `incremental ${String(answer.inspected.pageCount)}`;
}

type Numbered = readonly [number, string | { readonly dictionary: string; readonly data: Uint8Array }];

// Objects under the numbers given, then an xref table of one subsection
// from first, written by row (20 bytes each by default).
function writeNumberedPDF(objects: readonly Numbered[], at: { readonly first: number; readonly row?: (offset: number) => string }): Uint8Array {
  const row = at.row ?? ((offset: number) => `${String(offset).padStart(10, '0')} 00000 n \n`);
  let text = '%PDF-1.4\n';
  const offsets = new Map<number, number>();
  for (const [num, body] of objects) {
    offsets.set(num, text.length);
    text += typeof body === 'string' ? `${String(num)} 0 obj\n${body}\nendobj\n` : `${String(num)} 0 obj\n<< ${body.dictionary} /Length ${String(body.data.length)} >>\nstream\n${latin1.decode(body.data)}\nendstream\nendobj\n`;
  }
  const last = Math.max(...offsets.keys());
  const rows = Array.from({ length: last - at.first + 1 }, (_, index) => {
    const offset = offsets.get(at.first + index);
    return offset === undefined ? '0000000000 65535 f \n' : row(offset);
  });
  const xrefAt = text.length;
  text += `xref\n${String(at.first)} ${String(rows.length)}\n${rows.join('')}trailer\n<< /Size ${String(last + 1)} /Root ${String(objects[0]?.[0] ?? 1)} 0 R >>\nstartxref\n${String(xrefAt)}\n%%EOF\n`;
  return encodeLatin1(text);
}

// Catalog, pages, one page drawing content with a Helvetica /F1, from
// object number base.
function onePage(base: number, content: string | { readonly dictionary: string; readonly data: Uint8Array } = { dictionary: '', data: encodeLatin1(TEXT) }): Numbered[] {
  const ref = (offset: number) => `${String(base + offset)} 0 R`;
  return [
    [base, `<< /Type /Catalog /Pages ${ref(1)} >>`], [base + 1, `<< /Type /Pages /Kids [${ref(2)}] /Count 1 >>`],
    [base + 2, `<< /Type /Page /Parent ${ref(1)} /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${ref(4)} >> >> /Contents ${ref(3)} >>`],
    [base + 3, content], [base + 4, HELVETICA],
  ];
}

// A file whose last section is an xref stream (/W [1 4 2], no filter):
// catalog 1, pages 2, page 3, content 4, object stream 5 holding the
// font under the number given, and the font row 6 naming stream 5.
function writeObjectStreamPDF(heldNumber: number): Uint8Array {
  const held = `${String(heldNumber)} 0 `;
  const objects: Numbered[] = [
    ...onePage(1).slice(0, 4),
    [5, { dictionary: `/Type /ObjStm /N 1 /First ${String(held.length)}`, data: encodeLatin1(`${held}${HELVETICA}`) }],
  ];
  const plain = latin1.decode(writeNumberedPDF(objects, { first: 0 }));
  const body = plain.slice(0, plain.indexOf('xref\n'));
  const offsets = [...body.matchAll(/(\d+) 0 obj\n/gu)].map((match) => [Number(match[1]), match.index] as const);
  const xrefAt = body.length;
  const rows: number[][] = [[0, 0, 0xffff]];
  for (let num = 1; num <= 7; num += 1) {
    const offset = offsets.find(([found]) => found === num)?.[1];
    if (num === 6) rows.push([2, 5, 0]);
    else if (num === 7) rows.push([1, xrefAt, 0]);
    else rows.push([1, offset ?? 0, 0]);
  }
  const rowBytes = Uint8Array.from(rows.flatMap(([type = 0, second = 0, third = 0]) => [type, second >>> 24, (second >>> 16) & 255, (second >>> 8) & 255, second & 255, third >>> 8, third & 255]));
  const head = `7 0 obj\n<< /Type /XRef /W [1 4 2] /Size 8 /Root 1 0 R /Length ${String(rowBytes.length)} >>\nstream\n`;
  return encodeLatin1(`${body}${head}${latin1.decode(rowBytes)}\nendstream\nendobj\nstartxref\n${String(xrefAt)}\n%%EOF\n`);
}

// The same text with its offsets kept: a change of the same length.
function swap(bytes: Uint8Array, from: string, to: string): Uint8Array {
  if (from.length !== to.length) throw new TypeError('same length only');
  const text = latin1.decode(bytes);
  if (!text.includes(from)) throw new TypeError(`missing ${from}`);
  return encodeLatin1(text.replace(from, to));
}

// A change in the trailer, after every offset the xref names.
function inTrailer(bytes: Uint8Array, entry: string): Uint8Array {
  return encodeLatin1(latin1.decode(bytes).replace('trailer\n<< ', `trailer\n<< ${entry} `));
}

const clean = (extra: Parameters<typeof makeOneFontPDF>[2] = []) => makeOneFontPDF(HELVETICA, TEXT, extra);

describe('the survey', () => {
  it('stamps a clean file, a pdf-lib file with object streams and a file with a second revision incrementally', async () => {
    const saved = await PDFDocument.create();
    const font = await saved.embedFont(StandardFonts.Helvetica);
    for (let page = 0; page < 3; page += 1) saved.addPage([612, 792]).drawText('Synthetic page', { x: 72, y: 700, font, size: 12 });
    const withStreams = await saved.save({ useObjectStreams: true });
    const original = clean();
    const text = latin1.decode(original);
    const startxref = Number(/startxref\n(\d+)/u.exec(text)?.[1]);
    // Object 4 (the content) redefined in a second revision with its own xref.
    const update = `4 0 obj\n<< /Length 5 >>\nstream\nBT ET\nendstream\nendobj\n`;
    const revised = `${text}${update}xref\n4 1\n${String(original.length).padStart(10, '0')} 00000 n \ntrailer\n<< /Size 6 /Root 1 0 R /Prev ${String(startxref)} >>\nstartxref\n${String(original.length + update.length)}\n%%EOF\n`;
    expect(await Promise.all([clean(), withStreams, encodeLatin1(revised)].map(async (bytes) => verdictOf(bytes)))).toEqual(['incremental 1', 'incremental 3', 'incremental 1']);
  });

  it('sends active content anywhere, escaped or in an object stream, to the rewrite', async () => {
    const files = [
      makeRawPDF(['<< /Type /Catalog /Pages 2 0 R /OpenAction 6 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
        { dictionary: '', data: encodeLatin1(TEXT) }, HELVETICA, '<< /S /JavaScript /JS (synthetic) >>']),
      // Unreachable, and spelled with #xx escapes.
      clean(['<< /S /Java#53cript /J#53 (synthetic) >>']),
      clean([{ dictionary: '/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode', data: deflate('7 0 << /S /Launch /F (synthetic.exe) >>') }]),
    ];
    expect(await Promise.all(files.map(async (bytes) => verdictOf(bytes)))).toEqual(['active_content', 'active_content', 'active_content']);
  });

  it('sends external data, a signature, a hybrid file, an open text object and a damaged structure to the rewrite, and reports encryption first', async () => {
    const base = clean([{ dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 1 1]', data: encodeLatin1('0 0 m') }]);
    const text = latin1.decode(base);
    const xrefAt = text.indexOf('xref\n');
    const files: Readonly<Record<string, Uint8Array>> = {
      external: swap(base, '/BBox [0 0 1 1]', '/F (xxxxxxxxx) '),
      signature: clean(['<< /Type /Sig /ByteRange [0 1 2 3] >>']),
      hybrid: inTrailer(base, '/XRefStm 0'),
      openText: makeOneFontPDF(HELVETICA, 'BT /F1 12 Tf 72 720 Td (x) Tj'),
      // The first object's offset moved by one byte.
      offset: swap(base, '0000000009 00000 n', '0000000010 00000 n'),
      // Text between two objects that is not a comment.
      junk: encodeLatin1(`${text.slice(0, xrefAt)}junk\n${text.slice(xrefAt).replace(/startxref\n\d+/u, `startxref\n${String(xrefAt + 5)}`)}`),
      // An indirect /Length that disagrees with endstream.
      length: makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>', `<< /Length 5 0 R >>\nstream\n0 0 m\nendstream`, '99']),
      encrypted: inTrailer(base, '/Encrypt 9 0 R'),
    };
    const verdicts = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, bytes]) => [name, await verdictOf(bytes)] as const)));
    expect(verdicts).toEqual({
      external: 'external_data', signature: 'signature', hybrid: 'hybrid_xref', openText: 'content_unbalanced',
      offset: 'broken_structure', junk: 'broken_structure', length: 'broken_structure', encrypted: 'encrypted',
    });
  });

  // verify-21, V21-1: viewers draw whatever /Contents names, whatever its
  // own /Subtype says, so a stream's role comes from its reference.
  it('sends a page whose content stream says it is an image, or an image also used as content, to the rewrite', async () => {
    const imageKeys = '/Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8';
    const asImage = writeNumberedPDF(onePage(1, { dictionary: imageKeys, data: encodeLatin1(`Q Q Q 1 0 0 1 4000 4000 cm ${TEXT}`) }), { first: 0 });
    const both = writeNumberedPDF([
      [1, '<< /Type /Catalog /Pages 2 0 R >>'], [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
      [3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 4 0 R >> >> /Contents [5 0 R 4 0 R] >>'],
      [4, { dictionary: imageKeys, data: Uint8Array.of(0x80) }], [5, { dictionary: '', data: encodeLatin1('q 10 0 0 10 0 0 cm /Im1 Do Q') }],
    ], { first: 0 });
    expect(await Promise.all([asImage, both].map(async (bytes) => verdictOf(bytes)))).toEqual(['too_complex', 'too_complex']);
  });

  // verify-21, V21-2, V21-6 (M6, M9, M10, M12): each file reads one way
  // here and another way in some viewer, or hides an object from the view.
  it('sends xref tables viewers repair, shadowed, misnumbered and misplaced objects to the rewrite', async () => {
    const base = clean();
    const text = latin1.decode(base);
    const xrefAt = text.indexOf('xref\n');
    const shadow = '4 0 obj\n<< /Length 5 >>\nstream\nBT ET\nendstream\nendobj\n';
    const files: Readonly<Record<string, Uint8Array>> = {
      controlFromTwo: writeNumberedPDF(onePage(2), { first: 2 }),
      controlObjectStream: writeObjectStreamPDF(6),
      // pdf.js and poppler renumber this table from 0.
      fromOneFreeFirst: writeNumberedPDF(onePage(2), { first: 1 }),
      freeForm: writeNumberedPDF(onePage(1), { first: 0, row: (offset) => `${String(offset)} 0 n\n` }),
      // Object 5 listed twice in one table.
      duplicate: encodeLatin1(text.replace('trailer\n', `5 1\n${text.slice(xrefAt).split('\n')[7] ?? ''}\ntrailer\n`)),
      shadow: encodeLatin1(`${text.slice(0, xrefAt)}${shadow}${text.slice(xrefAt).replace(/startxref\n\d+/u, `startxref\n${String(xrefAt + shadow.length)}`)}`),
      farStartxref: encodeLatin1(`${text}%${'x'.repeat(2000)}\n`),
      wrongGeneration: swap(base, '4 0 obj', '4 1 obj'),
      wrongContainer: writeObjectStreamPDF(7),
    };
    const verdicts = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, bytes]) => [name, await verdictOf(bytes)] as const)));
    expect(verdicts).toEqual({
      controlFromTwo: 'incremental 1', controlObjectStream: 'incremental 1', fromOneFreeFirst: 'broken_structure', freeForm: 'broken_structure',
      duplicate: 'broken_structure', shadow: 'broken_structure', farStartxref: 'broken_structure', wrongGeneration: 'broken_structure', wrongContainer: 'broken_structure',
    });
  });

  // verify-21, V21-3, V21-4, V21-8: small files that cost seconds and
  // gigabytes, or threw, before the caps.
  it('surveys degenerate xref streams, a long digit run and an 8 MiB kept stream in 512-byte chunks quickly and in little memory', async () => {
    const xrefStream = (dictionary: string, rowBytes: Uint8Array) => {
      const head = `%PDF-1.5\n1 0 obj\n<< /Type /XRef ${dictionary} /Root 1 0 R /Length ${String(rowBytes.length)} >>\nstream\n`;
      return encodeLatin1(`${head}${latin1.decode(rowBytes)}\nendstream\nendobj\nstartxref\n9\n%%EOF\n`);
    };
    const zeros = deflate(new Uint8Array(16 * 1024 * 1024));
    const probes = [
      xrefStream('/W [0 0 0] /Index [0 50000000] /Size 50000000', new Uint8Array(0)),
      xrefStream('/W [1 0 0] /Size 16777216 /Filter /FlateDecode', zeros),
      xrefStream('/W [1 1 0] /Size 8388608 /Filter /FlateDecode', zeros),
      clean([`<< /Synthetic ${'7'.repeat(300_000)} >>`]),
    ];
    const kept = clean([{ dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 1 1]', data: new Uint8Array(8 * 1024 * 1024 - 1024).fill(0x20) }]);
    const rss = process.memoryUsage().rss;
    const started = performance.now();
    const verdicts = await Promise.all(probes.map(async (bytes) => verdictOf(bytes)));
    const keptVerdict = await verdictOf(kept, 512);
    const elapsed = performance.now() - started;
    expect([...verdicts, keptVerdict]).toEqual(['broken_structure', 'broken_structure', 'too_complex', 'broken_structure', 'incremental 1']);
    expect(probes[0]?.length).toBeLessThan(250);
    expect(elapsed).toBeLessThan(2000);
    expect(process.memoryUsage().rss - rss).toBeLessThan(256 * 1024 * 1024);
  });

  it('refuses a file that is not a PDF, and one of 31 pages', async () => {
    const pages = Array.from({ length: 31 }, (_, index) => `${String(4 + index)} 0 R`).join(' ');
    const many = makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages}] /Count 31 >>`, '<< >>',
      ...Array.from({ length: 31 }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>')]);
    const codes = await Promise.all([encodeLatin1('<html>synthetic</html>'), many].map(async (bytes) => survey(bytes).then(() => 'accepted', (error: unknown) => (error as { code?: string }).code)));
    expect(codes).toEqual(['ERR_FILE_NOT_PDF', 'ERR_PDF_TOO_MANY_PAGES']);
  });
});
