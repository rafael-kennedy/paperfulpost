// Plan 0002, Revision: streaming upload and incremental stamping. The
// survey's verdict through the pdf Worker's contract client: a clean file
// is stamped incrementally; anything a viewer could run, fetch, or read
// differently from us goes to the full rewrite with its reason.
import { describe, expect, it } from 'vitest';
import { deflate } from 'pako';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient, type SurveyAnswer } from '@/pdf-worker/pdf-worker-contract';
import { cpuBudget, measureCPUSeconds } from '@/test-utils/cpu-budget';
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
// font under the number given, and the font row 6 naming stream 5. The
// page names font 6.
type XrefStreamOptions = { readonly dictionary?: string; readonly extraRows?: (rows: readonly number[][]) => number[][] };

function writeObjectStreamPDF(heldNumber: number, options: XrefStreamOptions = {}): Uint8Array {
  const held = `${String(heldNumber)} 0 `;
  const objects: Numbered[] = [
    ...onePage(1).slice(0, 2),
    [3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>'],
    [4, { dictionary: '', data: encodeLatin1(TEXT) }],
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
  const written = options.extraRows?.(rows) ?? rows;
  const rowBytes = Uint8Array.from(written.flatMap(([type = 0, second = 0, third = 0]) => [type, second >>> 24, (second >>> 16) & 255, (second >>> 8) & 255, second & 255, third >>> 8, third & 255]));
  const head = `7 0 obj\n<< /Type /XRef /W [1 4 2] ${options.dictionary ?? '/Size 8'} /Root 1 0 R /Length ${String(rowBytes.length)} >>\nstream\n`;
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
  it('stamps a clean file, a pdf-lib file with object streams, a file with a second revision and dropped streams of indirect length incrementally', async () => {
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
    // As LibreOffice and matplotlib write them: a font program and an image,
    // whose data the survey drops, with an indirect /Length.
    const dropped = writeNumberedPDF([...onePage(1).map(([num, body]): Numbered => [num, num === 5 ? '<< /Type /Font /Subtype /TrueType /BaseFont /Helvetica /FontDescriptor 6 0 R >>' : body]),
      [6, '<< /Type /FontDescriptor /FontName /Helvetica /Flags 32 /FontFile2 7 0 R >>'], [7, '<< /Length1 3 /Length 8 0 R >>\nstream\nabc\nendstream'], [8, '3'],
      [9, '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 10 0 R >>\nstream\n\x80\nendstream'], [10, '1']], { first: 0 });
    const files = [clean(), withStreams, encodeLatin1(revised), dropped];
    expect(await Promise.all(files.map(async (bytes) => verdictOf(bytes)))).toEqual(['incremental 1', 'incremental 3', 'incremental 1', 'incremental 1']);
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

  it('sends external data, a signature, a hybrid file and a damaged structure to the rewrite, and reports encryption first', async () => {
    const base = clean([{ dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 1 1]', data: encodeLatin1('0 0 m') }]);
    const text = latin1.decode(base);
    const xrefAt = text.indexOf('xref\n');
    const files: Readonly<Record<string, Uint8Array>> = {
      external: swap(base, '/BBox [0 0 1 1]', '/F (xxxxxxxxx) '),
      signature: clean(['<< /Type /Sig /ByteRange [0 1 2 3] >>']),
      hybrid: inTrailer(base, '/XRefStm 0'),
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
      external: 'external_data', signature: 'signature', hybrid: 'hybrid_xref',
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

  // verify-23, V23-1: one role per object. A dict that is both the page's
  // /XObject map and a Type3 font's /CharProcs made its entry an XObject,
  // so a glyph saying /Subtype /Image was stubbed while viewers drew it.
  it('sends an object reached in two roles, or in a shape its role does not take, to the rewrite', async () => {
    const glyphFile = (resources: string) => writeNumberedPDF([
      [1, '<< /Type /Catalog /Pages 2 0 R >>'], [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
      [3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << ${resources} >> /Contents 4 0 R >>`],
      [4, { dictionary: '', data: encodeLatin1('BT /T3 100 Tf 100 400 Td (a) Tj ET') }],
      [5, '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1] /FontMatrix [0.01 0 0 0.01 0 0] /CharProcs 6 0 R /Encoding << /Differences [97 /a] >> /FirstChar 97 /LastChar 97 /Widths [100] >>'],
      [6, '<< /a 7 0 R >>'],
      [7, { dictionary: '/Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8', data: encodeLatin1('100 0 d0 0 0 100 100 re f') }],
    ], { first: 0 });
    const form = '/Type /XObject /BBox [0 0 1 1]';
    const files = [
      glyphFile('/Font << /T3 5 0 R >> /XObject 6 0 R'), glyphFile('/XObject 6 0 R /Font << /T3 5 0 R >>'),
      // A resource of a shape no viewer uses there, and an XObject that is
      // neither a form nor an image.
      swap(clean(), '/Font << /F1 5 0 R >>', '/Font [ /F1 5 0 R   ]'),
      writeNumberedPDF([...onePage(1, { dictionary: '', data: encodeLatin1('/X1 Do') }).map(([num, body]): Numbered => [num, num === 3 && typeof body === 'string' ? body.replace('>> >>', '>> /XObject << /X1 6 0 R >> >>') : body]),
        [6, { dictionary: form, data: encodeLatin1('0 0 m') }]], { first: 0 }),
      // verify-24, V24-6: an XObject that is a dict, not a stream, which
      // only the shape check refuses.
      writeNumberedPDF([...onePage(1, { dictionary: '', data: encodeLatin1('/X1 Do') }).map(([num, body]): Numbered => [num, num === 3 && typeof body === 'string' ? body.replace('>> >>', '>> /XObject << /X1 6 0 R >> >>') : body]),
        [6, `<< ${form} /Subtype /Form >>`]], { first: 0 }),
    ];
    expect(await Promise.all(files.map(async (bytes) => verdictOf(bytes)))).toEqual(['too_complex', 'too_complex', 'broken_structure', 'too_complex', 'broken_structure']);
  });

  // verify-23, V23-2 and V23-5: a cross-reference key some viewer reads
  // another way is refused, never defaulted, and a reference the view
  // does not resolve is never written as null.
  it('sends unusual xref keys and unresolved references to the rewrite', async () => {
    const base = clean();
    const text = latin1.decode(base);
    const xrefAt = text.indexOf('xref\n');
    const table = text.slice(xrefAt, text.indexOf('trailer\n'));
    // A newest section that lists objects 0 to 4; font 5 is only in the
    // older section its /Prev names by reference.
    const newest = `${table.replace('0 6\n', '0 5\n').split('\n').slice(0, 7).join('\n')}\ntrailer\n<< /Size 6 /Root 1 0 R /Prev ${String(xrefAt)} 0 R >>\n`;
    const olderOnly = `${text.slice(0, text.indexOf('startxref'))}${newest}startxref\n${String(text.indexOf('startxref'))}\n%%EOF\n`;
    const files: Readonly<Record<string, Uint8Array>> = {
      control: writeObjectStreamPDF(6, { dictionary: '/Size 8 /Index [0 8]' }),
      negativeIndex: writeObjectStreamPDF(6, { dictionary: '/Size 8 /Index [0 -1 1 6]' }),
      indirectIndex: writeObjectStreamPDF(6, { dictionary: '/Size 8 /Index 9 0 R' }),
      // Row 3 written twice with the same, right offset.
      overlappingIndex: writeObjectStreamPDF(6, { dictionary: '/Size 8 /Index [0 8 3 1]', extraRows: (rows) => [...rows, rows[3] ?? []] }),
      indirectParameters: writeObjectStreamPDF(6, { dictionary: '/Size 8 /DecodeParms 9 0 R' }),
      noSize: swap(base, '/Size 6', '/Sise 6'),
      smallSize: swap(base, '/Size 6', '/Size 2'),
      prevReference: inTrailer(base, `/Prev ${String(xrefAt)} 0 R`),
      prevOlderOnly: encodeLatin1(olderOnly),
      // The font's /Encoding names an object no section lists.
      unlisted: makeOneFontPDF('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding 6 0 R >>', TEXT),
      otherGeneration: swap(base, '/F1 5 0 R', '/F1 5 1 R'),
      // Object 6 is "7 0 R": pdf.js does not follow a second reference.
      referenceToReference: makeOneFontPDF('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding 6 0 R >>', TEXT, ['7 0 R', '/WinAnsiEncoding']),
      // The older trailer of two names its root by a number.
      olderRootNumber: encodeLatin1(`${text.replace('/Root 1 0 R', '/Root 1    ')}xref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 6 /Root 1 0 R /Prev ${String(xrefAt)} >>\nstartxref\n${String(text.length)}\n%%EOF\n`),
    };
    const verdicts = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, bytes]) => [name, await verdictOf(bytes)] as const)));
    expect(verdicts).toEqual({
      control: 'incremental 1', negativeIndex: 'broken_structure', indirectIndex: 'broken_structure', overlappingIndex: 'broken_structure', indirectParameters: 'broken_structure',
      noSize: 'broken_structure', smallSize: 'broken_structure', prevReference: 'broken_structure', prevOlderOnly: 'broken_structure', unlisted: 'broken_structure',
      otherGeneration: 'broken_structure', referenceToReference: 'broken_structure', olderRootNumber: 'broken_structure',
    });
  });

  // verify-23, V23-3: tiling pattern cells and soft mask groups are drawn
  // by viewers, so they are in the skeleton, charged as page content.
  it('takes a small tiling pattern, and sends one past the survey or side-content caps to the rewrite', async () => {
    const withPattern = (cell: Uint8Array, filter = '') => makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Pattern << /P1 5 0 R >> >> /Contents 4 0 R >>',
      { dictionary: '', data: encodeLatin1('/Pattern cs /P1 scn 0 0 612 792 re f') },
      { dictionary: `/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << >>${filter}`, data: cell }]);
    const spaces = (bytes: number) => new Uint8Array(bytes).fill(0x20);
    // verify-24, V24-3: a form drawn only by the pattern's cell, 5 MiB
    // decoded, is side content too.
    const throughCell = makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Pattern << /P1 5 0 R >> >> /Contents 4 0 R >>',
      { dictionary: '', data: encodeLatin1('/Pattern cs /P1 scn 0 0 612 792 re f') },
      { dictionary: '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << /XObject << /Fm1 6 0 R >> >>', data: encodeLatin1('/Fm1 Do') },
      { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 10 10] /Filter /FlateDecode', data: deflate(spaces(5 * 1024 * 1024)) }]);
    const verdicts = [
      await verdictOf(withPattern(encodeLatin1('0 0 5 5 re f'))),
      await verdictOf(withPattern(spaces(20 * 1024 * 1024)), 64 * 1024),
      await verdictOf(withPattern(deflate(spaces(5 * 1024 * 1024)), ' /Filter /FlateDecode')),
      await verdictOf(throughCell),
    ];
    expect(verdicts).toEqual(['incremental 1', 'too_complex', 'too_complex', 'too_complex']);
  });

  // verify-23, V23-5: two tables no startxref names, of 250,001 rows
  // each, pass the 500,000-row cap together, not alone.
  const strayTables = () => {
    const text = latin1.decode(clean());
    const xrefAt = text.indexOf('xref\n');
    const stray = `xref\n0 250001\n0000000000 65535 f \n${'0000000000 00000 n \n'.repeat(250_000)}trailer\n<< /Size 250001 >>\n`;
    const real = text.slice(xrefAt).replace(/startxref\n\d+/u, `startxref\n${String(xrefAt + 2 * stray.length)}`);
    return encodeLatin1(`${text.slice(0, xrefAt)}${stray}${stray}${real}`);
  };

  it('sends a file whose stray xref tables pass the row cap together to the rewrite', async () => {
    expect(await verdictOf(strayTables(), 64 * 1024)).toBe('too_complex');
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
    const { value: verdicts, seconds } = await measureCPUSeconds(async () => [...await Promise.all(probes.map(async (bytes) => verdictOf(bytes))), await verdictOf(kept, 512)]);
    expect(verdicts).toEqual(['broken_structure', 'broken_structure', 'too_complex', 'broken_structure', 'incremental 1']);
    expect(probes[0]?.length).toBeLessThan(250);
    expect(seconds).toBeLessThan(cpuBudget(1.5));
    expect(process.memoryUsage().rss - rss).toBeLessThan(256 * 1024 * 1024);
  });

  // verify-24, V24-5: a dropped stream of indirect /Length is read up to
  // its endstream; data that repeats the marker's start cost about 150 ns
  // a byte (14.9 s for 95 MB) before the search skipped by the marker.
  it('finds endstream after 95 MB of data that keeps almost matching it, in under a few seconds', async () => {
    const withImage = (imageBytes: Uint8Array) => {
      const head = encodeLatin1('%PDF-1.7\n');
      const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>', '<< /Length 5 >>\nstream\n0 0 m\nendstream'];
      const parts: Uint8Array[] = [head];
      const offsets: number[] = [];
      let size = head.length;
      const add = (part: Uint8Array) => {
        parts.push(part);
        size += part.length;
      };
      objects.forEach((body, index) => {
        offsets.push(size);
        add(encodeLatin1(`${String(index + 1)} 0 obj\n${body}\nendobj\n`));
      });
      offsets.push(size);
      add(encodeLatin1('5 0 obj\n<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 6 0 R >>\nstream\n'));
      add(imageBytes);
      add(encodeLatin1('\nendstream\nendobj\n'));
      offsets.push(size);
      add(encodeLatin1(`6 0 obj\n${String(imageBytes.length)}\nendobj\n`));
      const rows = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
      add(encodeLatin1(`xref\n0 7\n0000000000 65535 f \n${rows}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${String(size)}\n%%EOF\n`));
      const whole = new Uint8Array(size);
      let at = 0;
      for (const part of parts) {
        whole.set(part, at);
        at += part.length;
      }
      return whole;
    };
    const length = 95 * 1024 * 1024;
    const almost = encodeLatin1('endstrea');
    const repeated = new Uint8Array(length);
    for (let at = 0; at < length; at += almost.length) repeated.set(almost.subarray(0, Math.min(almost.length, length - at)), at);
    const plain = withImage(new Uint8Array(length).fill(0x65));
    const almostMatching = withImage(repeated);
    const { value: verdicts, seconds } = await measureCPUSeconds(async () => [await verdictOf(plain, 64 * 1024), await verdictOf(almostMatching, 64 * 1024)]);
    expect(verdicts).toEqual(['incremental 1', 'incremental 1']);
    expect(seconds).toBeLessThan(cpuBudget(3));
  });

  // verify-25, V25-3: the old restore count was quadratic in a page's
  // content (150 s for 3.9 MiB). pdf.js's operator list is linear but
  // holds about 540 bytes per operator, so a page past 1 MiB of content
  // goes to the rewrite before pdf.js reads it, and one just under is read
  // in about a second.
  it('surveys one page of path operators, 3.9 MiB and just under 1 MiB, within its time bound', async () => {
    const paths = (bytes: number) => {
      const line = '1 2 m 3 4 l S\n';
      return makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>',
        { dictionary: '/Filter /FlateDecode', data: deflate(line.repeat(Math.floor(bytes / line.length))) }]);
    };
    const [largeFile, smallFile] = [paths(3.9 * 1024 * 1024), paths(1000 * 1024)];
    const large = await measureCPUSeconds(async () => verdictOf(largeFile, 64 * 1024));
    const small = await measureCPUSeconds(async () => verdictOf(smallFile, 64 * 1024));
    expect([large.value, small.value]).toEqual(['too_complex', 'incremental 1']);
    expect(large.seconds).toBeLessThan(cpuBudget(6));
    expect(small.seconds).toBeLessThan(cpuBudget(3));
  });

  // verify-25, V25-5 and V25-7: each wrapper form carries its page's
  // resources inline, so they count against the tail's 12 MiB with the
  // content; 30 pages inheriting 230 KB of resources and 230 KiB of
  // content each fit by content alone and failed at create.
  it('sends to the rewrite a file whose wrapper content and inlined resources pass the tail cap', async () => {
    const states = Array.from({ length: 9000 }, (_, index) => `/Gs${String(index)} << /LW ${String(index % 7)} /LC 0 >>`).join(' ');
    let seed = 7;
    const content = () => {
      const lines: string[] = [];
      for (let size = 0; size < 230 * 1024;) {
        const line = `${Array.from({ length: 4 }, () => String((seed = (seed * 1103515245 + 12345) % 2147483648) % 10_000_000)).join(' ')} re\n`;
        lines.push(line);
        size += line.length;
      }
      return encodeLatin1(`${lines.join('')}n\n`);
    };
    const kids = Array.from({ length: 30 }, (_, index) => `${String(4 + 2 * index)} 0 R`).join(' ');
    const pages = Array.from({ length: 30 }, (_, index) => [`<< /Type /Page /Parent 2 0 R /Contents ${String(5 + 2 * index)} 0 R >>`, { dictionary: '', data: content() }] as const).flat();
    const bytes = makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count 30 /MediaBox [0 0 612 792] /Resources 3 0 R >>`,
      `<< /ExtGState << ${states} >> >>`, ...pages]);
    expect(states.length).toBeGreaterThan(220 * 1024);
    expect(await verdictOf(bytes, 64 * 1024)).toBe('too_complex');
  });

  it('refuses a file that is not a PDF, and one of 31 pages', async () => {
    const pages = Array.from({ length: 31 }, (_, index) => `${String(4 + index)} 0 R`).join(' ');
    const many = makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages}] /Count 31 >>`, '<< >>',
      ...Array.from({ length: 31 }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>')]);
    const codes = await Promise.all([encodeLatin1('<html>synthetic</html>'), many].map(async (bytes) => survey(bytes).then(() => 'accepted', (error: unknown) => (error as { code?: string }).code)));
    expect(codes).toEqual(['ERR_FILE_NOT_PDF', 'ERR_PDF_TOO_MANY_PAGES']);
  });
});
