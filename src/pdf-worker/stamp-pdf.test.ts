// Plan 0002 Tests, PDFs (unit 3): the stamped document. Each case calls
// the pdf Worker's /stamp route in process through its contract client,
// as the API does.
import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { getDocumentProxy } from 'unpdf';
import { createPageCode } from '@/crypto/crypto-contract';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient, type StampInstructions } from '@/pdf-worker/pdf-worker-contract';
import { formatReference } from '@/pdf-worker/stamp-sheets';
import { COLLIDING_NAMES, HOSTILE_STRINGS, makeCollidingNamesPDF, makeCornerPDF, makeHostilePDF, makePDF, makePlainPDF } from '@/test-utils/make-documents';
import { countDarkPixels } from '@/test-utils/count-dark-pixels';
import { makeRawPDF } from '@/test-utils/make-font-pdf';
import { decodePageQRCodes, hasWatermark, readPageContents, readPageForms } from '@/test-utils/read-stamped-pdf';

const pdfApp = createPDFApp();
const client = createPDFWorkerClient(async (request) => pdfApp.fetch(request));

function codes(count: number): string[] {
  return Array.from({ length: count }, () => createPageCode());
}

async function stamp(bytes: Uint8Array, instructions: Partial<StampInstructions> & { readonly codes: string[] }): Promise<PDFDocument> {
  const stamped = await client.stampPDF(bytes, { instructions: { mode: 'test', branding: 'standard', requested: [], reference: null, ...instructions }, param: 'file' });
  return PDFDocument.load(stamped);
}

const latin1 = new TextDecoder('latin1');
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
    const stamped = await client.stampPDF(bytes, { instructions: { mode: 'test', branding: 'standard', requested: [], reference: null, codes: codes(4) }, param: 'file' });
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
    // Q pop the states saved outside the page's form (verify-24).
    const painted = await Promise.all([2, 3, 4].map(async (number) => (await countDarkPixels(stamped, number, { x: 462, y: 0, width: 150, height: 80 })) > 300));
    expect(painted).toEqual([true, true, true]);
  });

  // verify-25, V25-2 and V25-4: the full rewrite pushes the states pdf.js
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
    const stamped = await client.stampPDF(formRepeated, { instructions: { mode: 'test', branding: 'standard', requested: [], reference: null, codes: codes(2) }, param: 'file' });
    expect(await countDarkPixels(stamped, 2, { x: 462, y: 0, width: 150, height: 80 })).toBeGreaterThan(300);
    const refused = [page(`${'Q '.repeat(30)}${shrink}`), page(`ID % EI (\nQ Q Q \\(x)\n${shrink}`), page(`q /Fm1 Do Q${shrink}`, '1 0 0 1 0 0 cm BI /W 1 /H 1 /CS /G /BPC 8 ID x')];
    const codesOf = await Promise.all(refused.map(async (bytes) => client.inspectPDF(bytes, 'file').then(() => 'accepted', (error: unknown) => (error as { code?: string }).code)));
    expect(codesOf).toEqual(['ERR_PDF_UNPROCESSABLE', 'ERR_PDF_UNPROCESSABLE', 'ERR_PDF_UNPROCESSABLE']);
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
