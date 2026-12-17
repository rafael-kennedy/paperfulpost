// Plan 0002, Revision: streaming upload and incremental stamping. The
// survey's verdict and the incremental stamp, through the pdf Worker's
// contract client as the API calls them: the stamped file is the
// caller's original, unchanged, with the tail appended.
import { describe, expect, it } from 'vitest';
import { PDFDict, PDFDocument, PDFName, PDFRef, StandardFonts } from 'pdf-lib';
import { deflate } from 'pako';
import { getDocumentProxy } from 'unpdf';
import { createPageCode } from '@/crypto/crypto-contract';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient, type StampInstructions, type SurveyAnswer } from '@/pdf-worker/pdf-worker-contract';
import { makeHostilePDF, makePDF, makePlainPDF } from '@/test-utils/make-documents';
import { makeRawPDF } from '@/test-utils/make-font-pdf';
import { countDarkPixels } from '@/test-utils/count-dark-pixels';

const latin1 = new TextDecoder('latin1');
const encodeLatin1 = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0) & 0xff);

const pdfApp = createPDFApp();
const client = createPDFWorkerClient(async (request) => pdfApp.fetch(request));

function codes(count: number): string[] {
  return Array.from({ length: count }, () => createPageCode());
}

function streamOf(bytes: Uint8Array, chunk = 1000): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(at, at + chunk));
      at += chunk;
    },
  });
}

async function survey(bytes: Uint8Array): Promise<SurveyAnswer> {
  return client.surveyPDF(streamOf(bytes), 'file');
}

async function stampAppended(bytes: Uint8Array, instructions: Partial<StampInstructions> & { readonly codes: string[] }): Promise<Uint8Array> {
  const answer = await survey(bytes);
  if (answer.verdict !== 'incremental') throw new TypeError(`expected an incremental verdict, got ${answer.reason}`);
  const tail = await client.stampSkeleton(answer.bundle, { instructions: { mode: 'test', branding: 'standard', requested: [], reference: null, ...instructions }, param: 'file' });
  const whole = new Uint8Array(bytes.length + tail.length);
  whole.set(bytes);
  whole.set(tail, bytes.length);
  return whole;
}

// The hint's page counter, such as "2/4", where pdfjs draws it.
async function readCounters(bytes: Uint8Array, pages: readonly number[]): Promise<string[]> {
  const viewer = await getDocumentProxy(bytes.slice(), { verbosity: 0 });
  const counters: string[] = [];
  for (const number of pages) {
    const items = (await (await viewer.getPage(number)).getTextContent()).items;
    const counter = items.find((run) => 'str' in run && /^\d\/\d$/u.test(run.str));
    counters.push(counter !== undefined && 'str' in counter ? counter.transform.map((value: number) => Math.round(value)).join(' ') : 'missing');
  }
  await viewer.loadingTask.destroy();
  return counters;
}

// The verifier's probes (verify-24): a page that draws a 100 pt square at
// (100, 400), then content that leaves something open at its end.
const HELVETICA = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
const SQUARE = '0 g 100 400 100 100 re f\n';
const SHRINK = ' 0.25 0 0 0.25 0 0 cm';
const latin1Bytes = (...parts: (string | Uint8Array)[]): Uint8Array => {
  const bytes = parts.map((part) => (typeof part === 'string' ? encodeLatin1(part) : part));
  const joined = new Uint8Array(bytes.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of bytes) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
};
function probePDF(content: Uint8Array, extra: { readonly optional?: string; readonly form?: string } = {}): Uint8Array {
  const properties = extra.optional === undefined ? '' : ' /Properties << /oc1 7 0 R >>';
  const forms = extra.form === undefined ? '' : ' /XObject << /Fm1 8 0 R >>';
  return makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >>${properties}${forms} >> /Contents 4 0 R >>`,
    { dictionary: '', data: latin1Bytes(SQUARE, content) }, HELVETICA, '<< /Type /OCG /Name (Synthetic) >>', extra.optional ?? '<< >>',
    { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792]', data: encodeLatin1(extra.form ?? '') }]);
}
const BINARY = Uint8Array.from({ length: 10 }, (_, index) => 0xf0 + index);
const HIGH_BYTES = Uint8Array.from({ length: 16 }, (_, index) => 0x80 + index);
// A page whose resources name a Type 3 font /T3 (object 5) with one glyph
// /a (object 6), or a soft mask group (object 5) by /GS1.
function rawProbePDF(content: string, resources: string, extra: readonly (string | { readonly dictionary: string; readonly data: Uint8Array })[]): Uint8Array {
  return makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << ${resources} >> /Contents 4 0 R >>`,
    { dictionary: '', data: latin1Bytes(SQUARE, content) }, ...extra]);
}
const TYPE3_FONT = '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1] /FontMatrix [0.001 0 0 0.001 0 0] /Resources << >> /CharProcs << /a 6 0 R >> '
  + '/Encoding << /Type /Encoding /Differences [97 /a] >> /FirstChar 97 /LastChar 97 /Widths [1000] >>';
const SOFT_MASK_STATES = '/ExtGState << /GS1 << /SMask << /S /Luminosity /G 5 0 R >> >> /GS0 << /SMask /None >> >>';
const MASK_GROUP = { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Group << /S /Transparency /CS /DeviceGray >>', data: encodeLatin1('Q 1 g 0 0 612 792 re f') };
// verify-26: a form or Type 3 glyph that pops past itself and clips what
// is left to 1 pt, which hid the stamp in pdf.js.
const POPPING_FORM = { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792]', data: encodeLatin1('Q Q Q Q 0 0 1 1 re W n') };
const POPPING_GLYPH = { dictionary: '', data: encodeLatin1('0 0 d0 Q Q Q Q 0 0 1 1 re W n') };
// Keys of a font's data, which the probe leaves out of fonts alone.
const FONT_DATA_NAMES = ['ToUnicode', 'FontFile', 'FontFile2', 'FontFile3', 'CIDToGIDMap', 'Encoding'] as const;
const TILING_CELL = (cell: string) => ({ dictionary: '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << >>', data: encodeLatin1(cell) });
// verify-27, V27-2: two caller pages sharing a Type 3 font without
// resources, whose glyph draws /X0; page 1's /X0 is harmless, page 2's
// pops past it. pdf.js builds the glyph with the page it loads first.
const TYPE3_WITHOUT_RESOURCES = TYPE3_FONT.replace('/Resources << >> ', '');
// cell: a tiling cell (object 11) both pages draw, with resources of its
// own, so pdf.js builds it with a merged set. setBy: whether the pages
// set the font by Tf or by a graphics state's /Font.
function sharedType3PDF(glyph: string, forms: readonly string[], cell?: string, setBy: 'tf' | 'state' = 'tf'): Uint8Array {
  const hatch = cell === undefined ? '' : '/Pattern cs /P1 scn 0 0 10 10 re f ';
  const text = { dictionary: '', data: latin1Bytes(SQUARE, `${hatch}BT ${setBy === 'tf' ? '/F1 12 Tf' : '/GS1 gs'} 10 10 Td (a) Tj ET`) };
  const patterns = cell === undefined ? '' : ' /Pattern << /P1 11 0 R >>';
  const fonts = setBy === 'tf' ? '/Font << /F1 5 0 R >>' : '/ExtGState << /GS1 << /Font [5 0 R 12] >> >>';
  const page = (form: number, contents: number) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << ${fonts} /XObject << /X0 ${String(form)} 0 R >>${patterns} >> /Contents ${String(contents)} 0 R >>`;
  const cells = cell === undefined ? [] : [{ dictionary: '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << /ProcSet [/PDF] >>', data: encodeLatin1(cell) }];
  return makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 9 0 R] /Count 2 >>', page(7, 4), text, TYPE3_WITHOUT_RESOURCES,
    { dictionary: '', data: encodeLatin1(glyph) }, ...forms.map((form) => ({ dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792]', data: encodeLatin1(form) })), page(8, 10), text, ...cells]);
}
// verify-27, V27-1: a tiling cell selected through a named colour space,
// which the skeleton does not keep: pdf.js's canvas throws on its bare ID.
const NAMED_PATTERN_SPACE = '/ColorSpace << /CSP /Pattern >> /Pattern << /P1 5 0 R >>';
// verify-28, V28-1: a Type 3 font without resources, shown on page 1
// with a harmless /X0 and on page 2 only inside a soft mask group whose
// own resources name a popping /X0. A viewer that opens page 2 first
// builds the glyph with the group's.
const softMaskType3PDF = makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 9 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> /XObject << /X0 7 0 R >> >> /Contents 4 0 R >>',
  { dictionary: '', data: latin1Bytes(SQUARE, 'BT /F1 12 Tf 10 10 Td (a) Tj ET') }, TYPE3_WITHOUT_RESOURCES, { dictionary: '', data: encodeLatin1('1000 0 d0 /X0 Do') },
  { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792]', data: encodeLatin1('0 0 1 1 re f') }, POPPING_FORM,
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /ExtGState << /GS0 << /SMask << /S /Luminosity /G 11 0 R >> >> >> >> /Contents 10 0 R >>',
  { dictionary: '', data: latin1Bytes(SQUARE, 'q /GS0 gs 0 0 1 1 re f Q') },
  { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Group << /S /Transparency /CS /DeviceGray >> /Resources << /Font << /F1 5 0 R >> /XObject << /X0 8 0 R >> >>', data: encodeLatin1('BT /F1 12 Tf 10 10 Td (a) Tj ET') }]);
// verify-28, V28-5: a tiling cell whose content pdf.js's canvas throws
// on, selected through a named colour space (which the probe does not
// keep), and named only in the resources of a form, a soft mask group,
// a Type 3 font, or (NESTED_CELL_PDF) a cell's resources merged over its
// selector's. Each is found only through that kind of edge of the
// execution graph.
const BARE_ID_CELL = TILING_CELL('0 0 1 1 re f ID');
const NAMED_CELL_RESOURCES = '/Resources << /ColorSpace << /CSP /Pattern >> /Pattern << /P1 6 0 R >> >>';
const SELECT_NAMED_CELL = '/CSP cs /P1 scn 0 0 612 792 re f';
const NESTED_CELL_PDF = rawProbePDF(SELECT_NAMED_CELL, '/ColorSpace << /CSP /Pattern >> /Pattern << /P1 5 0 R /P2 6 0 R >> /XObject << /X 7 0 R >>', [
  { ...TILING_CELL('/CSP cs /P2 scn 0 0 10 10 re f'), dictionary: '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << /XObject << /X 8 0 R >> >>' },
  TILING_CELL('/X Do'),
  { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792]', data: encodeLatin1('0 0 1 1 re f') },
  { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792]', data: encodeLatin1('0 0 1 1 re f ID') },
]);
// Content pdf.js reads to its end and after which it draws the stamp.
const DRAWN_PROBES: Readonly<Record<string, Uint8Array>> = {
  control: probePDF(latin1Bytes('')),
  // pdf.js rejects the first EI, followed by binary, and reads on.
  inlineImageEndThenBinary: probePDF(latin1Bytes('q .25 0 0 .25 0 0 cm q BI /W 1 /H 1 /CS /G /BPC 8 ID X EI Q Q ', BINARY, ' EI')),
  // pdf.js ends this image at the first EI, with no separator before it,
  // and then reads the restores; we read them as image data.
  inlineImageEarlyEnd: probePDF(latin1Bytes(`BI /W 4 /H 1 /CS /G /BPC 8 ID xxxEI Q Q Q${SHRINK}\nEI`)),
  // pdf.js rejects the first EI and reads the pushes as image data.
  inlineImageLateEnd: probePDF(latin1Bytes('BI /W 1 /H 1 /CS /G /BPC 8 ID x EI ', BINARY, BINARY, ` q q q EI Q Q Q${SHRINK}`)),
  // verify-25, V25-1 (a): the old count read a string or a comment where
  // pdf.js reads the restores.
  inlineImageEarlyEndThenComment: probePDF(latin1Bytes(`BI /W 4 /H 1 /CS /G /BPC 8 ID xxxEI % EI (\nQ Q Q \\(x)\n${SHRINK}`)),
  inlineImageLateEndThenString: probePDF(latin1Bytes('BI /W 1 /H 1 /CS /G /BPC 8 ID x EI ', HIGH_BYTES, ` ( EI Q Q Q \\(x)${SHRINK}`)),
  optionalNotOn: probePDF(latin1Bytes('/OC /oc1 BDC'), { optional: '<< /Type /OCMD /OCGs [6 0 R] /VE [/Not 6 0 R] >>' }),
  optionalAllOff: probePDF(latin1Bytes('/OC /oc1 BDC'), { optional: '<< /Type /OCMD /OCGs [6 0 R] /P /AllOff >>' }),
  // pdf.js sends a surplus Q to its canvas, past the form's own save.
  surplusRestores: probePDF(latin1Bytes(`Q Q Q${SHRINK}`)),
  gluedRestores: probePDF(latin1Bytes(`QQQ${SHRINK}`)),
  restoresAfterArray: probePDF(latin1Bytes(`[ q q q ] pop Q Q Q${SHRINK}`)),
  // As many surplus restores as the tail may push.
  surplusAtLimit: probePDF(latin1Bytes(`${'Q '.repeat(24)}${SHRINK}`)),
};
// Content after which pdf.js would not draw the stamp where we do, or
// which pdf.js cannot be shown to read to its end: the full rewrite's.
const ROUTED_PROBES: Readonly<Record<string, Uint8Array>> = {
  // Open at the end: the probe's end mark is read as part of it.
  literalString: probePDF(latin1Bytes('(abc')),
  hexString: probePDF(latin1Bytes('<41')),
  inlineImageWithoutEnd: probePDF(latin1Bytes('BI /W 1 /H 1 /CS /G /BPC 8 ID x')),
  // verify-25, V25-1 (b): a form, glyph or soft mask group popping past
  // itself, run once or four times.
  restoresInForm: probePDF(latin1Bytes('q /Fm1 Do Q'), { form: `Q Q Q Q Q${SHRINK}` }),
  formRepeated: probePDF(latin1Bytes(`/Fm1 Do /Fm1 Do /Fm1 Do /Fm1 Do${SHRINK}`), { form: 'Q' }),
  type3GlyphRepeated: rawProbePDF(`BT /T3 12 Tf 10 10 Td (aaaa) Tj ET${SHRINK}`, '/Font << /T3 5 0 R >>', [TYPE3_FONT, { dictionary: '', data: encodeLatin1('0 0 d0 Q') }]),
  softMaskRepeated: rawProbePDF(`${'/GS1 gs 0 0 1 1 re f '.repeat(4)}/GS0 gs${SHRINK}`, SOFT_MASK_STATES, [MASK_GROUP]),
  // verify-25, V25-4: pdf.js's canvas throws on an ID without BI.
  bareImageData: probePDF(latin1Bytes(`ID % EI (\nQ Q Q \\(x)\n${SHRINK}`)),
  // One more than the tail may push.
  surplusPastLimit: probePDF(latin1Bytes(`${'Q '.repeat(25)}${SHRINK}`)),
  // verify-26, V26-1: resources named like a font's data are what they
  // are, a form or a Type 3 font, in the probe as in the signer's file.
  ...Object.fromEntries(FONT_DATA_NAMES.map((name) => [`formNamed${name}`, rawProbePDF(`/${name} Do`, `/XObject << /${name} 5 0 R >>`, [POPPING_FORM])])),
  type3NamedFontFile: rawProbePDF('BT /FontFile 12 Tf 10 10 Td (a) Tj ET', '/Font << /FontFile 5 0 R >>', [TYPE3_FONT, POPPING_GLYPH]),
  // verify-26, V26-2: a Type 3 font set by a graphics state's /Font.
  type3ByGraphicsState: rawProbePDF('BT /G1 gs 10 10 Td (a) Tj ET', '/ExtGState << /G1 << /Font [5 0 R 12] >> >>', [TYPE3_FONT, POPPING_GLYPH]),
  // verify-26, V26-4: a glyph pdf.js does not read to its end (an open
  // string takes the rest in), and a tiling pattern cell popping past
  // itself.
  type3GlyphUnended: rawProbePDF(`BT /T3 12 Tf 10 10 Td (a) Tj ET${SHRINK}`, '/Font << /T3 5 0 R >>', [TYPE3_FONT, { dictionary: '', data: encodeLatin1('0 0 d0 (a') }]),
  // Two Type 3 fonts alike but for their Unicode maps and resources:
  // pdf.js loads each on its own, so the probe must not let one stand in
  // for the other.
  type3NotAliased: rawProbePDF('BT /A 12 Tf 10 10 Td (a) Tj /B 12 Tf (a) Tj ET', '/Font << /A 5 0 R /B 6 0 R >>', [
    TYPE3_FONT.replace('/Resources << >> /CharProcs << /a 6 0 R >>', '/Resources << /XObject << /X 9 0 R >> >> /CharProcs << /a 7 0 R >> /ToUnicode 11 0 R /FontDescriptor 8 0 R'),
    TYPE3_FONT.replace('/Resources << >> /CharProcs << /a 6 0 R >>', '/Resources << /XObject << /X 10 0 R >> >> /CharProcs << /a 7 0 R >> /ToUnicode 12 0 R /FontDescriptor 8 0 R'),
    { dictionary: '', data: encodeLatin1('0 0 d0 /X Do') },
    '<< /Type /FontDescriptor /FontName /Synthetic /Flags 32 /FontBBox [0 0 1 1] /ItalicAngle 0 /Ascent 1 /Descent 0 /CapHeight 1 /StemV 1 >>',
    { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792]', data: encodeLatin1('0 0 m') }, POPPING_FORM,
    { dictionary: '', data: encodeLatin1('/CIDInit /ProcSet findresource begin 12 dict begin begincmap endcmap end end % A') },
    { dictionary: '', data: encodeLatin1('/CIDInit /ProcSet findresource begin 12 dict begin begincmap endcmap end end % B') },
  ]),
  tilingCellPopping: rawProbePDF('/Pattern cs /P1 scn 0 0 612 792 re f', '/Pattern << /P1 5 0 R >>', [TILING_CELL('Q Q Q Q 0 0 1 1 re W n')]),
  tilingCellByNamedSpace: rawProbePDF('/CSP cs /P1 scn 0 0 612 792 re f', NAMED_PATTERN_SPACE, [TILING_CELL('0 0 1 1 re f ID')]),
  tilingCellPoppingByNamedSpace: rawProbePDF(`/CSP cs /P1 scn 0 0 612 792 re f${SHRINK}`, NAMED_PATTERN_SPACE, [TILING_CELL('Q Q Q Q 0 0 1 1 re W n')]),
  type3SharedByPages: sharedType3PDF('1000 0 d0 /X0 Do', ['0 0 1 1 re f', 'Q Q Q Q 0 0 1 1 re W n']),
  // The same font, on one page and in a cell drawn there: the cell's
  // merged resources are a second set.
  type3InPageAndCell: sharedType3PDF('1000 0 d0 /X0 Do', ['0 0 1 1 re f', '0 0 1 1 re f'], 'BT /F1 12 Tf (a) Tj ET'),
  type3InSoftMaskGroup: softMaskType3PDF,
  cellInFormResources: rawProbePDF('/Fm Do', '/XObject << /Fm 5 0 R >>', [
    { dictionary: `/Type /XObject /Subtype /Form /BBox [0 0 612 792] ${NAMED_CELL_RESOURCES}`, data: encodeLatin1(SELECT_NAMED_CELL) }, BARE_ID_CELL]),
  cellInSoftMaskGroupResources: rawProbePDF('q /GS1 gs 0 0 1 1 re f Q', '/ExtGState << /GS1 << /SMask << /S /Luminosity /G 5 0 R >> >> >>', [
    { dictionary: `/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Group << /S /Transparency /CS /DeviceGray >> ${NAMED_CELL_RESOURCES}`, data: encodeLatin1(SELECT_NAMED_CELL) }, BARE_ID_CELL]),
  cellInType3FontResources: rawProbePDF('BT /T3 12 Tf 10 10 Td (a) Tj ET', '/Font << /T3 5 0 R >>', [
    TYPE3_FONT.replace('/Resources << >> /CharProcs << /a 6 0 R >>', '/Resources << /ColorSpace << /CSP /Pattern >> /Pattern << /P1 7 0 R >> >> /CharProcs << /a 6 0 R >>'),
    { dictionary: '', data: encodeLatin1('1000 0 d0 /CSP cs /P1 scn 0 0 1 1 re f') }, BARE_ID_CELL]),
  cellInMergedCellResources: NESTED_CELL_PDF,
  // verify-29, V29-4 (a): the font of V27-2 set by a graphics state's
  // /Font on both pages, not by Tf: a viewer that opens page 2 first
  // builds its glyph with the popping /X0.
  type3SharedByStateFont: sharedType3PDF('1000 0 d0 /X0 Do', ['0 0 1 1 re f', 'Q Q Q Q 0 0 1 1 re W n'], undefined, 'state'),
};
// Where the stamp is drawn on a letter page with a free bottom right.
const STAMP_BOX = { x: 462, y: 0, width: 150, height: 80 };

// The hint's page counter as pdfjs reads it, and how many marked-content
// sections it is inside.
async function readCounterNesting(bytes: Uint8Array): Promise<{ readonly at: string; readonly depth: number }> {
  const viewer = await getDocumentProxy(bytes.slice(), { verbosity: 0 });
  const items = (await (await viewer.getPage(2)).getTextContent({ includeMarkedContent: true })).items;
  await viewer.loadingTask.destroy();
  let depth = 0;
  for (const run of items) {
    if ('type' in run) depth += run.type === 'endMarkedContent' ? -1 : 1;
    else if (/^\d\/\d$/u.test(run.str)) return { at: run.transform.map((value: number) => Math.round(value)).join(' '), depth };
  }
  return { at: 'missing', depth };
}

describe('the incremental stamp', () => {
  it('appends a tail that pdf-lib and pdfjs read as cover sheet, caller pages and signature page, the original bytes unchanged before it', async () => {
    const original = makePlainPDF(2);
    const whole = await stampAppended(original, { codes: codes(3) });
    expect(whole.subarray(0, original.length)).toEqual(original);
    expect((await PDFDocument.load(whole)).getPageCount()).toBe(4);
    const viewer = await getDocumentProxy(whole.slice(), { verbosity: 0 });
    expect(viewer.numPages).toBe(4);
    const text = (await (await viewer.getPage(2)).getTextContent()).items.map((run) => ('str' in run ? run.str : '')).join(' ');
    await viewer.loadingTask.destroy();
    expect(text).toContain('Synthetic test page 1');
  });

  it('ends a file whose last section is an xref stream with an xref stream that pdf-lib and pdfjs follow', async () => {
    const saved = await PDFDocument.create();
    const font = await saved.embedFont(StandardFonts.Helvetica);
    for (let page = 0; page < 2; page += 1) saved.addPage([612, 792]).drawText(`Synthetic page ${String(page + 1)}`, { x: 72, y: 700, font, size: 12 });
    const original = await saved.save({ useObjectStreams: true });
    const whole = await stampAppended(original, { codes: codes(3) });
    expect(new TextDecoder('latin1').decode(whole.subarray(original.length))).toMatch(/\/Type \/XRef /u);
    expect((await PDFDocument.load(whole)).getPageCount()).toBe(4);
    const viewer = await getDocumentProxy(whole.slice(), { verbosity: 0 });
    const text = (await (await viewer.getPage(3)).getTextContent()).items.map((run) => ('str' in run ? run.str : '')).join(' ');
    await viewer.loadingTask.destroy();
    expect(text).toContain('Synthetic page 2');
  });

  it('draws the stamp in the same place on a page whose content leaves q or Q unbalanced', async () => {
    const skew = '0.5 0 0 0.5 100 100 cm ';
    const text = (label: string) => [{ text: `Synthetic ${label} page`, x: 72, y: 700 }];
    const bytes = makePDF([
      { texts: text('balanced') },
      { texts: text('unclosed'), rawOperators: `q q ${skew}` },
      { texts: text('surplus'), rawOperators: `Q Q Q ${skew}` },
      // A transform between two pushes: one Q alone leaves it in force
      // (verify-21, V21-6, M4).
      { texts: text('reopened'), rawOperators: `q ${skew}q ` },
    ]);
    const counters = await readCounters(await stampAppended(bytes, { codes: codes(5) }), [2, 3, 4, 5]);
    expect(counters[0]).toMatch(/^6 0 0 6 5\d\d [23]\d$/u);
    expect(counters).toEqual([counters[0], counters[0], counters[0], counters[0]]);
  });

  // verify-24, V24-1 and V24-2: the caller's content runs in a form, so a
  // string, inline image or optional content it leaves open ends with
  // the form, and the stamp after it is painted (pdf.js canvas), at its
  // place and outside any marked content (PDFium hid it in an open /OC).
  // verify-25: pdf.js's own operator list decides (check-stamp-order.ts).
  it('paints the stamp after content that ends inside an inline image, optional content or after surplus restores pdf.js reads', async () => {
    const results = Object.fromEntries(await Promise.all(Object.entries(DRAWN_PROBES).map(async ([name, bytes]) => {
      const whole = await stampAppended(bytes, { codes: codes(2) });
      const counter = await readCounterNesting(whole);
      return [name, { stamp: (await countDarkPixels(whole, 2, STAMP_BOX)) > 300, ...counter }] as const;
    })));
    const control = results.control;
    expect(control?.at).toMatch(/^6 0 0 6 5\d\d [23]\d$/u);
    for (const [name, result] of Object.entries(results)) expect(result, name).toEqual({ stamp: true, at: control?.at, depth: 0 });
  });

  it('sends to the rewrite a page after which pdf.js would not draw the stamp where we draw it', async () => {
    const verdicts = Object.fromEntries(await Promise.all(Object.entries(ROUTED_PROBES).map(async ([name, bytes]) => {
      const answer = await survey(bytes);
      return [name, answer.verdict === 'rewrite' ? answer.reason : answer.verdict] as const;
    })));
    expect(verdicts).toEqual(Object.fromEntries(Object.keys(ROUTED_PROBES).map((name) => [name, 'content_unbalanced'])));
  });

  // verify-27, V27-2: what the font rule leaves incremental, as
  // matplotlib writes it: a Type 3 font without resources whose glyphs
  // name nothing, on two pages, beside a hatch cell.
  it('keeps incremental a Type 3 font without resources whose glyphs name nothing, shared by pages that draw a tiling cell', async () => {
    const answers = await Promise.all([undefined, '0 0 5 5 re f BT /F1 12 Tf (a) Tj ET'].map(async (cell) => survey(sharedType3PDF('1000 0 d0 0 0 1 1 re f', ['0 0 1 1 re f', '0 0 1 1 re f'], cell))));
    expect(answers.map((answer) => answer.verdict)).toEqual(['incremental', 'incremental']);
  });

  // verify-28, V28-4: a cell that names no resource runs the same under
  // every page's resources, so it is selected once, not once a page: a
  // 30-page file whose pages each fill with one 40 KiB pattern was
  // refused when every use went on one probe page.
  // verify-29, V29-4 (b): thirty distinct 40 KiB cells, 1.2 MiB in all,
  // are more than one cell page holds, so the probe packs them on pages
  // under its 1 MiB page cap.
  it('keeps incremental 30 pages that each fill with one 40 KiB tiling pattern, shared or each its own', async () => {
    const kids = Array.from({ length: 30 }, (_, index) => `${String(5 + 2 * index)} 0 R`).join(' ');
    const cell = (index: number) => ({
      dictionary: '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << >> /Filter /FlateDecode',
      data: deflate(`${String(index)} 0 m\n${'1 2 m 3 4 l S\n'.repeat(Math.floor(40 * 1024 / 14))}`),
    });
    const fills = (shared: boolean) => {
      const pages = Array.from({ length: 30 }, (_, index) => [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Pattern << /P1 ${shared ? '3' : String(65 + index)} 0 R >> >> /Contents ${String(6 + 2 * index)} 0 R >>`,
        { dictionary: '', data: latin1Bytes(SQUARE, 'q /Pattern cs /P1 scn 0 0 612 100 re f Q') }] as const).flat();
      return makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count 30 >>`, cell(0), '<< >>', ...pages, ...(shared ? [] : Array.from({ length: 30 }, (_, index) => cell(index + 1)))]);
    };
    const answers = await Promise.all([true, false].map(async (shared) => survey(fills(shared))));
    expect(answers.map((answer) => answer.verdict)).toEqual(['incremental', 'incremental']);
  });

  // verify-29, V29-3: LibreOffice writes one resources dict for every
  // page and form, and wraps each semi-transparent image in a
  // transparency group form whose content draws the image by name. Each
  // Do names an image, so no form runs another: two such forms are no
  // cycle (before: too_complex at upload, and refused on the rewrite).
  // The same holds for two soft masks whose groups each set a plain
  // graphics state by name.
  it('stamps a LibreOffice letter whose pages share one resources dict with two transparency groups that each draw an image', async () => {
    const group = (image: string) => ({ dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources 3 0 R /Group << /S /Transparency /CS /DeviceRGB /K true >>', data: encodeLatin1(`/Figure << /MCID 0 >> BDC q 85 0 0 56 56 728 cm /${image} Do Q EMC`) });
    const content = (page: number) => ({ dictionary: '', data: latin1Bytes(SQUARE, `q /EGS${String(page)} gs /Tr${String(page)} Do Q BT /F1 12 Tf 72 700 Td (Synthetic letter) Tj ET`) });
    const page = (contents: number) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources 3 0 R /Contents ${String(contents)} 0 R >>`;
    const bytes = makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>',
      '<< /Font << /F1 8 0 R >> /XObject << /Im1 9 0 R /Tr1 10 0 R /Tr2 11 0 R >> /ExtGState << /EGS1 12 0 R /EGS2 12 0 R >> >>',
      page(5), content(1), page(7), content(2), HELVETICA,
      { dictionary: '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8', data: Uint8Array.of(0) },
      group('Im1'), group('Im#31'), '<< /CA 0.3 /ca 0.3 >>']);
    const mask = (group: number) => `<< /SMask << /S /Luminosity /G ${String(group)} 0 R >> >>`;
    const maskGroup = { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Group << /S /Transparency /CS /DeviceGray >>', data: encodeLatin1('q /EGS0 gs 1 g 0 0 612 792 re f Q') };
    const masked = makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>',
      '<< /XObject << /Im1 8 0 R >> /ExtGState << /EGS0 9 0 R /EGS1 10 0 R /EGS2 11 0 R >> >>',
      page(5), { dictionary: '', data: latin1Bytes(SQUARE, 'q /EGS1 gs /Im1 Do Q') }, page(7), { dictionary: '', data: latin1Bytes(SQUARE, 'q /EGS2 gs /Im1 Do Q') },
      { dictionary: '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8', data: Uint8Array.of(0) },
      '<< /CA 0.5 /ca 0.5 >>', mask(12), mask(13), maskGroup, maskGroup]);
    const results = await Promise.all([bytes, masked].map(async (file) => {
      const stamped = await stampAppended(file, { codes: codes(3) });
      const drawn = await Promise.all([2, 3].map(async (number) => (await countDarkPixels(stamped, number, STAMP_BOX)) > 300));
      return { drawn, pushes: (await client.resolvePDFFields(file, { requested: [], param: 'file' })).pushes };
    }));
    expect(results).toEqual([{ drawn: [true, true], pushes: [0, 0] }, { drawn: [true, true], pushes: [0, 0] }]);
  });

  // verify-30, V30-2: Chrome's "Save as PDF" and LibreOffice write a
  // colour emoji as a Type 3 glyph that draws an image (RGB with a soft
  // mask) from the font's own resources. pdf.js builds glyphs with errors
  // not ignored, so the probe's image size limit emptied the glyph and the
  // letter was refused on both paths. Image masks and plain images in a
  // glyph go the same way. Each is stamped in pdf.js's canvas: Chrome's
  // and the plain shapes in the tail, LibreOffice's (with /OpenAction)
  // through the rewrite.
  it('stamps a letter whose Type 3 colour emoji glyphs draw images, as Chrome and LibreOffice write them', async () => {
    const gray = (bytes: number) => Uint8Array.from({ length: bytes }, (_, index) => (index * 53) & 0xff);
    const softMasked = (mask: number) => ({ dictionary: `/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask ${String(mask)} 0 R`, data: gray(12) });
    const softMask = { dictionary: '/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8', data: gray(4) };
    const stencil = { dictionary: '/Type /XObject /Subtype /Image /Width 8 /Height 2 /ImageMask true /BitsPerComponent 1', data: Uint8Array.of(0x5a, 0xa5) };
    // Objects 1 to 5: catalog, pages, page, content, Helvetica; 6: the
    // Type 3 font, 7 and 8 its glyphs, 9 on: what the font draws.
    const letter = (at: { readonly catalog?: string; readonly font: string; readonly glyphs: readonly string[]; readonly content: string; readonly rest: readonly (string | { readonly dictionary: string; readonly data: Uint8Array })[] }) => makeRawPDF([
      `<< /Type /Catalog /Pages 2 0 R${at.catalog ?? ''} >>`, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F4 5 0 R /F5 6 0 R >> >> /Contents 4 0 R >>',
      { dictionary: '', data: latin1Bytes(SQUARE, at.content) }, HELVETICA, at.font, ...at.glyphs.map((glyph) => ({ dictionary: '', data: encodeLatin1(glyph) })), ...at.rest]);
    // Chrome (Skia): a flipped font matrix, a descriptor and Unicode map,
    // codes from 0, an empty d1 glyph beside the emoji's d0 glyph.
    const chrome = (image: string) => letter({
      font: '<< /Type /Font /Subtype /Type3 /FontMatrix [0.00048828125 0 0 -0.00048828125 0 0] /Resources << /XObject << /Xg17D 9 0 R >> >> /FirstChar 0 /LastChar 1 '
        + '/FontBBox [0 508 2556 -1898] /CIDToGIDMap /Identity /ToUnicode 11 0 R /FontDescriptor 12 0 R /Widths [2550 2555] /Encoding << /Type /Encoding /Differences [0 /g0 /g17D] >> '
        + '/CharProcs << /g0 7 0 R /g17D 8 0 R >> >>',
      glyphs: ['2550 0 0 0 0 0 d1\n', `2555.3027 0 d0\n2560 0 0 -2432 0 512 cm\n/Xg17D Do\n`],
      content: '.24 0 0 -.24 0 792 cm q 3.125 0 0 3.125 0 0 cm BT /F4 16 Tf 1 0 0 -1 8 23 Tm (Synthetic letter) Tj ET BT /F5 16 Tf 1 0 0 -1 8 23 Tm 120 0 Td <01> Tj ET Q',
      rest: [image === 'stencil' ? stencil : softMasked(10), softMask, { dictionary: '', data: encodeLatin1('/CIDInit /ProcSet findresource begin 12 dict begin begincmap endcmap end end') },
        '<< /Type /FontDescriptor /FontName /BAAAAA+Synthetic /Flags 4 /FontBBox [0 508 2556 -1898] /ItalicAngle 0 /Ascent 0 /Descent 0 /CapHeight 0 /StemV 0 >>'],
    });
    // LibreOffice: the image drawn between q and Q, codes from 1, and
    // /OpenAction in the catalog (the rewrite) or not (the tail).
    const libreOffice = (catalog: string) => letter({
      catalog,
      font: '<< /Type /Font /Subtype /Type3 /Name /Synthetic /FontBBox [0 -244 1245 928] /FontMatrix [0.001 0 0 0.001 0 0] /Encoding << /Type /Encoding /Differences [1 /gid381 /gid569] >> '
        + '/FirstChar 0 /LastChar 2 /Widths [0 1245.11719 1245.11719] /Resources << /XObject << /Im19 9 0 R /Im20 9 0 R >> /ProcSet [/PDF /ImageC] >> /CharProcs << /gid381 7 0 R /gid569 8 0 R >> >>',
      glyphs: ['1245.1171875 0 d0\nq 1247.55859375 0 0 1174.31640625 0 -247.55859375 cm /Im19 Do Q', '1245.1171875 0 d0\nq 1247.55859375 0 0 1174.31640625 0 -247.55859375 cm /Im20 Do Q'],
      content: 'BT /F4 12 Tf 72 700 Td (Synthetic letter) Tj /F5 12 Tf <0102> Tj ET',
      rest: [softMasked(10), softMask],
    });
    const stamped = async (bytes: Uint8Array) => (await countDarkPixels(bytes, 2, STAMP_BOX)) > 300;
    const tail = await Promise.all([chrome('softMasked'), chrome('stencil'), libreOffice('')].map(async (bytes) => stamped(await stampAppended(bytes, { codes: codes(2) }))));
    const withAction = libreOffice(' /OpenAction << /S /JavaScript /JS (app.alert\\(1\\)) >>');
    const answer = await survey(withAction);
    const instructions: StampInstructions = { mode: 'test', branding: 'standard', requested: [], reference: null, codes: codes(2) };
    const { pushes } = await client.resolvePDFFields(withAction, { requested: [], param: 'file' });
    const rewritten = await stamped(await client.stampPDF(withAction, { instructions, pushes, param: 'file' }));
    expect({ tail, rewrite: answer.verdict === 'rewrite' ? answer.reason : answer.verdict, pushes, rewritten }).toEqual({ tail: [true, true, true], rewrite: 'active_content', pushes: [0], rewritten: true });
  });

  // verify-25, V25-7: the tail restores every state it pushed, so the
  // stamp on a shrunk page whose content pops past its pushes is drawn
  // outside the shrink, as on a shrunk page that pops nothing.
  it('draws the stamp in the same place on shrunk pages whatever their content pops', async () => {
    const corner = (x: number, y: number) => ({ text: 'Synthetic corner text', x, y });
    const full = [corner(470, 40), corner(30, 40), corner(470, 740), corner(30, 740)];
    const whole = await stampAppended(makePDF([{ texts: full }, { texts: full, rawOperators: 'Q Q Q ' }]), { codes: codes(3) });
    const counters = await readCounters(whole, [2, 3]);
    expect(counters[0]).toMatch(/^6 0 0 6 5\d\d [23]\d$/u);
    expect(counters[1]).toBe(counters[0]);
  });

  // verify-24, V24-4: content pdf.js cannot read to its end is refused at
  // upload, not at create.
  it('refuses at upload a page whose content ends inside an array or a dictionary', async () => {
    const refusals = await Promise.all(['[ 1 2', '<< /A 1'].map(async (content) => survey(probePDF(latin1Bytes(content))).then(
      (answer) => answer.verdict,
      (error: unknown) => (error as { code?: string }).code,
    )));
    expect(refusals).toEqual(['ERR_PDF_UNPROCESSABLE', 'ERR_PDF_UNPROCESSABLE']);
  });

  it('carries a page split over several content streams, and one compressed stream byte for byte', async () => {
    const page = (contents: string, streams: { readonly dictionary: string; readonly data: Uint8Array }[]) => makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents ${contents} >>`,
      streams[0] ?? '<< >>', HELVETICA, ...streams.slice(1)]);
    const second = deflate('BT /F1 12 Tf 72 700 Td (Synthetic second) Tj ET');
    const split = page('[4 0 R 6 0 R]', [{ dictionary: '', data: encodeLatin1('BT /F1 12 Tf 72 720 Td (Synthetic first) Tj ET') }, { dictionary: '/Filter /FlateDecode', data: second }]);
    const single = page('4 0 R', [{ dictionary: '/Filter /FlateDecode', data: second }]);
    const stamped = await Promise.all([split, single].map(async (bytes) => stampAppended(bytes, { codes: codes(2) })));
    const texts = await Promise.all(stamped.map(async (whole) => {
      const viewer = await getDocumentProxy(whole.slice(), { verbosity: 0 });
      const text = (await (await viewer.getPage(2)).getTextContent()).items.map((run) => ('str' in run ? run.str : '')).join(' ');
      await viewer.loadingTask.destroy();
      return text;
    }));
    expect(texts[0]).toMatch(/Synthetic first.*Synthetic second/u);
    expect(texts[1]).toContain('Synthetic second');
    const tail = latin1.decode((stamped[1] ?? new Uint8Array(0)).subarray(single.length));
    expect(tail).toContain(`/Filter /FlateDecode /Length ${String(second.length)}>>\nstream\n${latin1.decode(second)}\nendstream`);
  });

  it('keeps the 96% shrink on a full page whose content pops more states than it pushed', async () => {
    const corner = (x: number, y: number) => ({ text: 'Synthetic corner text', x, y });
    const full = [corner(470, 40), corner(30, 40), corner(470, 740), corner(30, 740)];
    const whole = await stampAppended(makePDF([{ texts: full, rawOperators: 'Q Q ' }]), { codes: codes(2) });
    const viewer = await getDocumentProxy(whole.slice(), { verbosity: 0 });
    const items = (await (await viewer.getPage(2)).getTextContent()).items;
    await viewer.loadingTask.destroy();
    const first = items.find((run) => 'str' in run && run.str === 'Synthetic corner text');
    // The caller's text at (470, 40) is drawn at 96% of the page.
    expect(first !== undefined && 'transform' in first ? first.transform.map((value: number) => Math.round(value * 100) / 100) : null).toEqual([11.52, 0, 0, 11.52, 451.2, 70.08]);
  });

  // verify-21, V21-6 (M5): a viewer that rebuilds the file, or pdf-lib,
  // which reads every object in order, finds our catalog under each root.
  it('writes the catalog under every root a trailer names', async () => {
    const original = makePlainPDF(1);
    const text = latin1.decode(original);
    const startxref = /startxref\n(\d+)/u.exec(text)?.[1] ?? '0';
    const size = Number(/\/Size (\d+)/u.exec(text)?.[1]);
    const catalog = `${String(size)} 0 obj\n<< /Type /Catalog /Pages ${/\/Pages (\d+ \d+ R)/u.exec(text)?.[1] ?? ''} >>\nendobj\n`;
    const row = `${String(original.length).padStart(10, '0')} 00000 n \n`;
    const revised = encodeLatin1(`${text}${catalog}xref\n${String(size)} 1\n${row}trailer\n<< /Size ${String(size + 1)} /Root ${String(size)} 0 R /Prev ${startxref} >>\nstartxref\n${String(original.length + catalog.length)}\n%%EOF\n`);
    const firstRoot = Number(/\/Root (\d+) 0 R/u.exec(text)?.[1]);
    const loaded = await PDFDocument.load(await stampAppended(revised, { codes: codes(2) }));
    const pagesOf = (num: number) => {
      const found = loaded.context.lookup(PDFRef.of(num));
      return found instanceof PDFDict ? String(found.get(PDFName.of('Pages'))) : 'missing';
    };
    expect(pagesOf(firstRoot)).toBe(String(loaded.catalog.get(PDFName.of('Pages'))));
    expect(pagesOf(size)).toBe(pagesOf(firstRoot));
    expect(loaded.getPageCount()).toBe(3);
  });

  // verify-21, V21-7: PDFium turns /Rotate 135 by a quarter, pdf.js and
  // poppler do not; multiples of 90 are written back as viewers read them.
  it('sends a page rotated by other than a multiple of 90 to the rewrite and writes others as 0 to 270', async () => {
    const rotated = (rotate: string) => makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate ${rotate} /Contents 4 0 R >>`, { dictionary: '', data: encodeLatin1('0 0 m') }]);
    expect(await survey(rotated('135'))).toMatchObject({ verdict: 'rewrite', reason: 'broken_structure' });
    const original = rotated('-450');
    const tail = latin1.decode((await stampAppended(original, { codes: codes(2) })).subarray(original.length));
    expect(tail.match(/\/Rotate -?\d+/gu)).toEqual(['/Rotate 270']);
  });

  it('sends a file with scripts and actions to the full rewrite', async () => {
    const answer = await survey(await makeHostilePDF());
    expect(answer).toMatchObject({ verdict: 'rewrite', reason: 'active_content' });
  });
});
