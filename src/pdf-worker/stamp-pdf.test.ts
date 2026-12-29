// The stamped document. Each case calls
// the pdf Worker's /stamp route in process through its contract client,
// as the API does.
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { getDocumentProxy } from 'unpdf';
import { createPageCode } from '@/crypto/crypto-contract';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient, type StampInstructions } from '@/pdf-worker/pdf-worker-contract';
import { formatReference } from '@/pdf-worker/stamp-sheets';
import { encodeImb } from '@/postal/encode-imb';
import { COLLIDING_NAMES, HOSTILE_STRINGS, makeCollidingNamesPDF, makeCornerPDF, makeHostilePDF, makePDF, makePlainPDF } from '@/test-utils/make-documents';
import { countDarkPixels } from '@/test-utils/count-dark-pixels';
import { makeRawPDF } from '@/test-utils/make-font-pdf';
import { decodePageQRCodes, hasWatermark, readPageContents, readPageForms } from '@/test-utils/read-stamped-pdf';

const pdfApp = createPDFApp();
const client = createPDFWorkerClient(async (request) => pdfApp.fetch(request));

// The cover sheet's return address, as the API sends it.
const TEST_RETURN_LINES = ['Synthetic Returns', 'PO Box 1', 'Testville, KY 40403'];

function codes(count: number): string[] {
  return Array.from({ length: count }, () => createPageCode());
}

// As the API stamps: /fields first, whose pushes go to /stamp.
async function stampBytes(bytes: Uint8Array, instructions: Partial<StampInstructions> & { readonly codes: string[] }): Promise<Uint8Array> {
  const full: StampInstructions = { mode: 'test', branding: 'standard', requested: [], reference: null, returnAddress: TEST_RETURN_LINES, ...instructions };
  const { pushes } = await client.resolvePDFFields(bytes, { requested: full.requested, param: 'file' });
  return (await client.stampPDF(bytes, { instructions: full, pushes, param: 'file' })).bytes;
}

async function stamp(bytes: Uint8Array, instructions: Partial<StampInstructions> & { readonly codes: string[] }): Promise<PDFDocument> {
  return PDFDocument.load(await stampBytes(bytes, instructions));
}

const latin1 = new TextDecoder('latin1');
const codeOf = async (answer: Promise<unknown>) => answer.then(() => 'accepted', (error: unknown) => (error as { code?: string }).code);
const encodeLatin1 = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0) & 0xff);

describe('the stamped PDF', () => {
  it('leaves behind the JavaScript, actions, annotations, attachments, form fields and external references of a hostile file, page resources included, and each page QR code decodes to its page code', async () => {
    const pageCodes = codes(2);
    // The hostile page has no field, so a signature page is appended: two
    // pages to stamp.
    const stamped = await stamp(await makeHostilePDF(), { codes: pageCodes, mode: 'live' });
    const text = latin1.decode(await stamped.save({ useObjectStreams: false }));
    // pdf-lib gives every new page an empty /Annots array; no annotation
    // object is carried.
    const parts = ['/JavaScript', '/JS', '/OpenAction', '/Annot\n', '/Link', '/Widget', '/AA', '/EmbeddedFiles', '/AcroForm', '/URI', 'attachment.txt', 'synthetic.field',
      '/Launch', '/GoToR', '/Ref', '/FS', '/URL', '/OPI', '/Alternates', '/FFilter', '/FDecodeParms', '/Usage', '/Extra', '/Launcher', '/Remote', '/Next', '/Metadata', '/Filespec',
      ...HOSTILE_STRINGS];
    for (const part of parts) expect(text, part).not.toContain(part);
    // No external data key (/F followed by a string or a dict) anywhere.
    expect(text).not.toMatch(/\/F\s*[(<]/u);
    // The page's drawing resources themselves are kept: the hostile form,
    // font, graphics state, color space and properties are still named.
    const [form] = readPageForms(stamped, stamped.getPage(1));
    const resources = form?.dict.lookup(PDFName.of('Resources'), PDFDict);
    expect(['XObject', 'Font', 'ExtGState', 'ColorSpace', 'Properties'].map((category) => resources?.lookup(PDFName.of(category), PDFDict).keys().map(String).sort())).toEqual([
      ['/Ha', '/Hb', '/Hd', '/Hj', '/Ht', '/Hu', '/Hx'], expect.arrayContaining(['/Hf']), ['/Hg'], ['/Hc'], ['/Hp'],
    ]);
    const [, ...signerPages] = stamped.getPages();
    expect(signerPages).toHaveLength(2);
    for (const [index, page] of signerPages.entries()) {
      const { texts } = await decodePageQRCodes(readPageContents(stamped, page));
      expect(texts).toEqual([`PL${pageCodes[index] ?? ''}`]);
    }
  });

  it('keeps fonts, XObjects, Type 3 glyphs and color spaces whose names are the keys of an action or a file specification', async () => {
    const stamped = await stamp(await makeCollidingNamesPDF(), { codes: codes(2) });
    const [form] = readPageForms(stamped, stamped.getPage(1));
    const resources = form?.dict.lookup(PDFName.of('Resources'), PDFDict);
    const fonts = resources?.lookup(PDFName.of('Font'), PDFDict);
    expect(fonts?.keys().map(String)).toEqual(expect.arrayContaining([...COLLIDING_NAMES, 'T3'].map((name) => `/${name}`)));
    for (const name of COLLIDING_NAMES) expect(fonts?.lookup(PDFName.of(name), PDFDict).get(PDFName.of('BaseFont')), name).toBe(PDFName.of('Helvetica'));
    const glyphs = fonts?.lookup(PDFName.of('T3'), PDFDict).lookup(PDFName.of('CharProcs'), PDFDict);
    expect(glyphs?.keys().map(String).sort()).toEqual(['/F', '/S']);
    for (const name of ['F', 'S']) expect(glyphs?.lookup(PDFName.of(name))).toBeInstanceOf(PDFRawStream);
    const xobjects = resources?.lookup(PDFName.of('XObject'), PDFDict);
    expect(xobjects?.keys().map(String).sort()).toEqual(['/F', '/S']);
    for (const name of ['F', 'S']) expect(xobjects?.lookup(PDFName.of(name))).toBeInstanceOf(PDFRawStream);
    const colorSpaces = resources?.lookup(PDFName.of('ColorSpace'), PDFDict);
    expect([colorSpaces?.get(PDFName.of('F')), colorSpaces?.get(PDFName.of('S'))]).toEqual([PDFName.of('DeviceRGB'), PDFName.of('Pattern')]);
    for (const name of ['JS', 'URI']) expect(colorSpaces?.lookup(PDFName.of(name), PDFArray).get(0), name).toBe(PDFName.of('Separation'));
  });

  it('puts the stamp in the first free corner, and shrinks a page whose four corners are all taken to 96%', async () => {
    const corner = (x: number, y: number) => ({ text: 'Synthetic corner text', x, y });
    const bytes = await makeCornerPDF([
      { texts: [corner(470, 40), corner(30, 40), corner(470, 740), corner(30, 740)] },
      { fills: [[480, 0, 132, 90]] },
      { texts: [{ text: 'Synthetic body text', x: 72, y: 400 }] },
    ]);
    // No field is placed, so a signature page is appended: four codes.
    const stamped = await stamp(bytes, { codes: codes(4) });
    const [, full, drawn, plain] = stamped.getPages();
    if (full === undefined || drawn === undefined || plain === undefined) throw new TypeError('missing pages');
    const draws = [full, drawn, plain].map((page) => readPageContents(stamped, page).find((content) => content.includes(' Do Q')) ?? '');
    expect(draws[0]).toMatch(/^q 0\.96 0 0 0\.96 0 31\.68 cm/u);
    expect(draws[1]).toMatch(/^q 1 0 0 1 0 0 cm/u);
    const boxes = await Promise.all([full, drawn, plain].map(async (page) => (await decodePageQRCodes(readPageContents(stamped, page))).box?.x));
    // Bottom right on the shrunk and the plain page; bottom left where a
    // drawing fills the bottom right.
    expect(boxes.map((x) => Math.round(x ?? -1))).toEqual([552, 30, 552]);
  });

  it('draws the stamp in the same place on a page whose content leaves q or Q unbalanced', async () => {
    // Each caller page ends scaled and moved, inside a q it never closes,
    // or after Q operators that pop more states than it pushed. A viewer
    // that let that state reach the stamp would draw the stamp scaled and
    // moved too.
    const skew = '0.5 0 0 0.5 100 100 cm ';
    const text = (label: string) => [{ text: `Synthetic ${label} page`, x: 72, y: 700 }];
    const bytes = makePDF([
      { texts: text('balanced') },
      { texts: text('unclosed'), rawOperators: `q q ${skew}` },
      { texts: text('surplus'), rawOperators: `Q Q Q ${skew}` },
    ]);
    const stamped = await stampBytes(bytes, { codes: codes(4) });
    const viewer = await getDocumentProxy(stamped.slice(), { verbosity: 0 });
    // The hint's page counter, such as "2/4", where pdfjs draws it.
    const counters: string[] = [];
    for (const number of [2, 3, 4]) {
      const items = (await (await viewer.getPage(number)).getTextContent()).items;
      const counter = items.find((run) => 'str' in run && /^\d\/4$/u.test(run.str));
      counters.push(counter !== undefined && 'str' in counter ? counter.transform.map((value: number) => Math.round(value)).join(' ') : 'missing');
    }
    await viewer.loadingTask.destroy();
    expect(counters[0]).toMatch(/^6 0 0 6 5\d\d [23]\d$/u);
    expect(counters).toEqual([counters[0], counters[0], counters[0]]);
    // pdf.js's text layer keeps its own state; its canvas let the surplus
    // Q pop the states saved outside the page's form.
    const painted = await Promise.all([2, 3, 4].map(async (number) => (await countDarkPixels(stamped, number, { x: 462, y: 0, width: 150, height: 80 })) > 300));
    expect(painted).toEqual([true, true, true]);
  });

  // The full rewrite pushes the states pdf.js
  // pops past the caller's form, counted from pdf.js's own operator list,
  // and refuses at upload a page no number of pushes within the limit
  // makes safe, or whose content pdf.js's canvas throws on.
  it('paints the stamp after a form pdf.js pops through, and refuses at upload a page it would not paint the stamp after', async () => {
    const page = (content: string, form = '') => makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Fm1 5 0 R >> >> /Contents 4 0 R >>',
      { dictionary: '', data: encodeLatin1(`0 g 100 400 100 100 re f\n${content}`) },
      { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792]', data: encodeLatin1(form) }]);
    const shrink = ' 0.25 0 0 0.25 0 0 cm';
    const formRepeated = page(`/Fm1 Do /Fm1 Do /Fm1 Do /Fm1 Do${shrink}`, 'Q');
    const stamped = await stampBytes(formRepeated, { codes: codes(2) });
    expect(await countDarkPixels(stamped, 2, { x: 462, y: 0, width: 150, height: 80 })).toBeGreaterThan(300);
    const refused = [page(`${'Q '.repeat(30)}${shrink}`), page(`ID % EI (\nQ Q Q \\(x)\n${shrink}`), page(`q /Fm1 Do Q${shrink}`, '1 0 0 1 0 0 cm BI /W 1 /H 1 /CS /G /BPC 8 ID x')];
    const codesOf = await Promise.all(refused.map(async (bytes) => codeOf(client.inspectPDF(bytes, 'file'))));
    expect(codesOf).toEqual(['ERR_PDF_UNPROCESSABLE', 'ERR_PDF_UNPROCESSABLE', 'ERR_PDF_UNPROCESSABLE']);
    // /fields, whose pushes /stamp draws with, refuses
    // what /inspect refuses.
    expect(await codeOf(client.resolvePDFFields(refused[0] ?? new Uint8Array(0), { requested: [], param: 'file' }))).toBe('ERR_PDF_UNPROCESSABLE');
  });

  // A form named like a font's data is a form
  // in the probe too, so its pops are pushed for; a Type 3 font so named,
  // or set by a graphics state, has its glyphs checked.
  it('paints the stamp after forms named like font data, and refuses at upload Type 3 glyphs popping past themselves however the font is named or set', async () => {
    const raw = (content: string, resources: string, extra: readonly (string | { readonly dictionary: string; readonly data: Uint8Array })[]) => makeRawPDF([
      '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << ${resources} >> /Contents 4 0 R >>`,
      { dictionary: '', data: encodeLatin1(`0 g 100 400 100 100 re f\n${content}`) }, ...extra]);
    const popping = encodeLatin1('Q Q Q Q 0 0 1 1 re W n');
    const forms = ['ToUnicode', 'FontFile', 'FontFile2', 'FontFile3', 'CIDToGIDMap', 'Encoding'].map((name) => raw(`/${name} Do`, `/XObject << /${name} 5 0 R >>`, [
      { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792]', data: popping }]));
    const painted = await Promise.all(forms.map(async (bytes) => countDarkPixels(await stampBytes(bytes, { codes: codes(2), mode: 'live' }), 2, { x: 462, y: 0, width: 150, height: 80 })));
    expect(painted.map((count) => count > 300)).toEqual(forms.map(() => true));
    const type3 = '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1] /FontMatrix [0.001 0 0 0.001 0 0] /Resources << >> /CharProcs << /a 6 0 R >> '
      + '/Encoding << /Type /Encoding /Differences [97 /a] >> /FirstChar 97 /LastChar 97 /Widths [1000] >>';
    const glyph = { dictionary: '', data: encodeLatin1('0 0 d0 Q Q Q Q 0 0 1 1 re W n') };
    const fonts = [raw('BT /FontFile 12 Tf 10 10 Td (a) Tj ET', '/Font << /FontFile 5 0 R >>', [type3, glyph]), raw('BT /G1 gs 10 10 Td (a) Tj ET', '/ExtGState << /G1 << /Font [5 0 R 12] >> >>', [type3, glyph])];
    expect(await Promise.all(fonts.map(async (bytes) => codeOf(client.inspectPDF(bytes, 'file'))))).toEqual(['ERR_PDF_UNPROCESSABLE', 'ERR_PDF_UNPROCESSABLE']);
  });

  // A tiling cell selected through a named
  // colour space is checked however pdf.js selects it, and a Type 3 font
  // without resources whose glyph names a resource, shared by two
  // contexts, is refused: pdf.js builds its glyphs with whichever page a
  // reader opens first. One whose glyphs name nothing is stamped.
  it('refuses at upload a cell selected through a named colour space and a Type 3 font whose glyphs depend on the page loaded first', async () => {
    const square = '0 g 100 400 100 100 re f\n';
    const cell = (content: string) => ({ dictionary: '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << >>', data: encodeLatin1(content) });
    const named = (content: string) => makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /ColorSpace << /CSP /Pattern >> /Pattern << /P1 5 0 R >> >> /Contents 4 0 R >>',
      { dictionary: '', data: encodeLatin1(`${square}/CSP cs /P1 scn 0 0 612 792 re f`) }, cell(content)]);
    const font = '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << /a 6 0 R >> '
      + '/Encoding << /Type /Encoding /Differences [97 /a] >> /FirstChar 97 /LastChar 97 /Widths [1000] >>';
    const shared = (glyph: string, second: string) => {
      const text = { dictionary: '', data: encodeLatin1(`${square}BT /F1 12 Tf 10 10 Td (a) Tj ET`) };
      const page = (form: number, contents: number) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> /XObject << /X0 ${String(form)} 0 R >> >> /Contents ${String(contents)} 0 R >>`;
      const form = (content: string) => ({ dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792]', data: encodeLatin1(content) });
      return makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 9 0 R] /Count 2 >>', page(7, 4), text, font,
        { dictionary: '', data: encodeLatin1(glyph) }, form('0 0 1 1 re f'), form(second), page(8, 10), text]);
    };
    const refused = [named('0 0 1 1 re f ID'), named('Q Q Q Q 0 0 1 1 re W n'), shared('1000 0 d0 /X0 Do', 'Q Q Q Q 0 0 1 1 re W n')];
    expect(await Promise.all(refused.map(async (bytes) => codeOf(client.inspectPDF(bytes, 'file'))))).toEqual(refused.map(() => 'ERR_PDF_UNPROCESSABLE'));
    const plain = await stampBytes(shared('1000 0 d0 0 0 1 1 re f', '0 0 1 1 re f'), { codes: codes(3) });
    expect(await countDarkPixels(plain, 3, { x: 462, y: 0, width: 150, height: 80 })).toBeGreaterThan(300);
  });

  // A Type 3 font without resources shown on page 1,
  // and on page 2 only inside a soft mask group whose own resources draw
  // a form popping past the glyph: pdf.js builds the glyph with the
  // group's resources when a reader opens page 2 first.
  it('refuses at upload a Type 3 font whose glyphs a soft mask group builds with resources of its own', async () => {
    const form = (content: string, more = '') => ({ dictionary: `/Type /XObject /Subtype /Form /BBox [0 0 612 792]${more}`, data: encodeLatin1(content) });
    const text = 'BT /F1 12 Tf 10 10 Td (a) Tj ET';
    const font = '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << /a 6 0 R >> '
      + '/Encoding << /Type /Encoding /Differences [97 /a] >> /FirstChar 97 /LastChar 97 /Widths [1000] >>';
    const bytes = makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 9 0 R] /Count 2 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> /XObject << /X0 7 0 R >> >> /Contents 4 0 R >>',
      { dictionary: '', data: encodeLatin1(`0 g 100 400 100 100 re f\n${text}`) }, font, { dictionary: '', data: encodeLatin1('1000 0 d0 /X0 Do') },
      form('0 0 1 1 re f'), form('Q Q Q Q 0 0 1 1 re W n'),
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /ExtGState << /GS0 << /SMask << /S /Luminosity /G 11 0 R >> >> >> >> /Contents 10 0 R >>',
      { dictionary: '', data: encodeLatin1('0 g 100 400 100 100 re f\nq /GS0 gs 0 0 1 1 re f Q') },
      form(text, ' /Group << /S /Transparency /CS /DeviceGray >> /Resources << /Font << /F1 5 0 R >> /XObject << /X0 8 0 R >> >>')]);
    expect(await codeOf(client.inspectPDF(bytes, 'file'))).toBe('ERR_PDF_UNPROCESSABLE');
  });

  it('carries the test watermark on every page in test mode, and none in live mode', async () => {
    const test = await stamp(makePlainPDF(2), { codes: codes(3) });
    expect(test.getPages().map((page) => hasWatermark(readPageContents(test, page)))).toEqual([true, true, true, true]);
    const live = await stamp(makePlainPDF(2), { codes: codes(3), mode: 'live' });
    expect(live.getPages().map((page) => hasWatermark(readPageContents(live, page)))).toEqual([false, false, false, false]);
  });

  it('keeps each unbranded page as sent, its form content byte for byte, with no stamp, and appends a return sheet with the reference', async () => {
    const original = makePDF([
      { texts: [{ text: 'Synthetic first page {{sign}}', x: 72, y: 700 }] },
      { texts: [{ text: 'Synthetic second page', x: 72, y: 700 }] },
    ], { compress: true });
    const reference = createPageCode();
    const stamped = await stamp(original, { branding: 'unbranded', codes: [], reference, mode: 'live' });
    const source = await PDFDocument.load(original);
    const pages = stamped.getPages();
    // Cover sheet, two pages, return sheet.
    expect(pages).toHaveLength(4);
    source.getPages().forEach((sourcePage, index) => {
      const sourceContent = source.context.lookup(sourcePage.node.get(PDFName.of('Contents')));
      const page = pages[index + 1];
      if (!(sourceContent instanceof PDFRawStream) || page === undefined) throw new TypeError('missing content');
      const [form] = readPageForms(stamped, page);
      expect(form?.getContents()).toEqual(sourceContent.getContents());
      expect(form?.dict.get(PDFName.of('Filter'))).toBe(sourceContent.dict.get(PDFName.of('Filter')));
      expect(readPageContents(stamped, page).some((content) => content.startsWith('q 0 g\n'))).toBe(false);
    });
    const sheet = readPageContents(stamped, stamped.getPage(3)).join('\n').toUpperCase();
    const hex = Array.from(formatReference(reference), (character) => character.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();
    expect(sheet).toContain(hex);
  });
});

// Each black rectangle no wider than a barcode bar on the cover sheet, left
// to right.
function readThinBars(contents: readonly string[]): { x: number; y: number; height: number }[] {
  const bar = /1 0 0 1 ([\d.]+) ([\d.]+) cm\n(?:1 0 0 1 0 0 cm\n)*0 0 m\n0 ([\d.]+) l\n([\d.]+) [\d.]+ l/gu;
  return contents.flatMap((content) => [...content.matchAll(bar)])
    .filter((match) => Number(match[4]) < 2)
    .map((match) => ({ x: Number(match[1]), y: Number(match[2]), height: Number(match[3]) }))
    .sort((a, b) => a.x - b.x);
}

describe('the cover sheet barcode', () => {
  it('draws each bar with its own reach above and below the tracker', async () => {
    const bars = encodeImb({ trackingCode: '00040123456000000001', routingCode: '40403' });
    const stamped = await stamp(makePlainPDF(1), { codes: codes(2), mode: 'live', imbBars: bars });
    const drawn = readThinBars(readPageContents(stamped, stamped.getPage(0)));
    const bottom = Math.min(...drawn.map((rect) => rect.y));
    const top = Math.max(...drawn.map((rect) => rect.y + rect.height));
    const shapes = drawn.map((rect) => {
      const descends = rect.y - bottom < 0.01;
      const ascends = top - (rect.y + rect.height) < 0.01;
      if (descends) return ascends ? 'F' : 'D';
      return ascends ? 'A' : 'T';
    });
    expect(shapes.join('')).toBe(bars);
    // USPS-B-3200: a full bar is 0.125 to 0.165 inch.
    expect((top - bottom) / 72).toBeGreaterThan(0.125);
    expect((top - bottom) / 72).toBeLessThan(0.165);
  });
});
