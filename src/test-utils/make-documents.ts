// Synthetic PDFs for tests, written byte by byte so a test controls every
// box, rotation and text run: text tags, anchors, /Rotate and CropBox.
// Never a real document. Text is ASCII in Helvetica, placed in the page's
// own (unrotated) user space.
import { deflate } from 'pako';
import { PDFDocument, PDFName, PDFString, rgb, StandardFonts } from 'pdf-lib';

// angle turns the text counterclockwise about (x, y), as a generator does
// to keep text upright on a page with /Rotate.
export type SyntheticText = { readonly text: string; readonly x: number; readonly y: number; readonly size?: number; readonly angle?: 0 | 90 | 180 | 270 };

export type SyntheticPage = {
  readonly texts?: readonly SyntheticText[];
  // Text in a form XObject (/Fm0) that the page draws this many times.
  // drawWith is the text written for each draw, for spellings of
  // "/Fm0 Do" a hostile file might use; splitDraws instead writes each
  // name and its Do in two content streams of a /Contents array.
  readonly form?: { readonly texts: readonly SyntheticText[]; readonly draws: number; readonly drawWith?: string; readonly splitDraws?: boolean };
  // [x0 y0 x1 y1] in points; US Letter by default.
  readonly mediaBox?: readonly [number, number, number, number];
  readonly cropBox?: readonly [number, number, number, number];
  readonly rotate?: 0 | 90 | 180 | 270;
};

function escapePDFString(text: string): string {
  if (!/^[\x20-\x7e]*$/u.test(text)) throw new TypeError('makePDF writes printable ASCII only');
  return text.replace(/[()\\]/gu, (character) => `\\${character}`);
}

function formatBox(box: readonly [number, number, number, number]): string {
  return `[${box.join(' ')}]`;
}

function buildPageDictionary(page: SyntheticPage, contents: string, formID: number | null): string {
  const xObjects = formID === null ? '' : ` /XObject << /Fm0 ${String(formID)} 0 R >>`;
  const entries = [
    '/Type /Page /Parent 2 0 R',
    `/MediaBox ${formatBox(page.mediaBox ?? [0, 0, 612, 792])}`,
    page.cropBox === undefined ? '' : `/CropBox ${formatBox(page.cropBox)}`,
    page.rotate === undefined ? '' : `/Rotate ${String(page.rotate)}`,
    `/Resources << /Font << /F1 3 0 R >>${xObjects} >>`,
    `/Contents ${contents}`,
  ];
  return `<< ${entries.filter((entry) => entry !== '').join(' ')} >>`;
}

const TURNS = { 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] } as const;

function buildTextOperators(texts: readonly SyntheticText[]): string {
  return texts.map((run) => {
    const [cos, sin] = TURNS[run.angle ?? 0];
    const matrix = [cos, sin, -sin, cos, run.x, run.y].map(String).join(' ');
    return `BT /F1 ${String(run.size ?? 12)} Tf ${matrix} Tm (${escapePDFString(run.text)}) Tj ET`;
  }).join('\n');
}

// A stream object, Flate-compressed when asked so a large hostile page
// still fits under the upload cap.
function buildStream(dictionary: string, content: string, compress: boolean): string {
  if (!compress) return `<< ${dictionary} /Length ${String(content.length)} >>\nstream\n${content}\nendstream`;
  const packed = Array.from(deflate(content), (byte) => String.fromCharCode(byte)).join('');
  return `<< ${dictionary} /Filter /FlateDecode /Length ${String(packed.length)} >>\nstream\n${packed}\nendstream`;
}

// The page's content streams: its text, then its form draws.
function listContents(page: SyntheticPage): string[] {
  const text = buildTextOperators(page.texts ?? []);
  const draws = page.form?.draws ?? 0;
  if (page.form?.splitDraws !== true) return [`${text}\n${(page.form?.drawWith ?? '/Fm0 Do\n').repeat(draws)}`];
  return [`${text}\n/Fm0`, ...Array.from({ length: draws }, (_, index) => (index === draws - 1 ? ' Do' : ' Do\n/Fm0'))];
}

// compress Flate-encodes every content stream. The body is written as
// Latin-1, one byte a character.
export function makePDF(pages: readonly SyntheticPage[], options: { readonly compress?: boolean } = {}): Uint8Array {
  const compress = options.compress ?? false;
  const objects: string[] = [];
  const pageIDs = pages.map((_, index) => 4 + index);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIDs.map((id) => `${String(id)} 0 R`).join(' ')}] /Count ${String(pages.length)} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  const addObject = (body: string): number => objects.push(body) - 1;
  objects.length = 4 + pages.length;
  pages.forEach((page, index) => {
    const formID = page.form === undefined ? null : addObject(buildStream('/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >>', buildTextOperators(page.form.texts), compress));
    const contentIDs = listContents(page).map((content) => addObject(buildStream('', content, compress)));
    const contents = contentIDs.length === 1 ? `${String(contentIDs[0])} 0 R` : `[${contentIDs.map((id) => `${String(id)} 0 R`).join(' ')}]`;
    objects[pageIDs[index] ?? 0] = buildPageDictionary(page, contents, formID);
  });
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = body.length;
    body += `${String(id)} 0 obj\n${objects[id] ?? 'null'}\nendobj\n`;
  }
  const xrefAt = body.length;
  body += `xref\n0 ${String(objects.length)}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) body += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${String(objects.length)} /Root 1 0 R >>\nstartxref\n${String(xrefAt)}\n%%EOF\n`;
  return Uint8Array.from(body, (character) => character.charCodeAt(0));
}

// Letter pages with one line of placeholder text and no tags.
export function makePlainPDF(pageCount: number): Uint8Array {
  return makePDF(Array.from({ length: pageCount }, (_, index) => ({ texts: [{ text: `Synthetic test page ${String(index + 1)}`, x: 72, y: 720 }] })));
}

export function pdfBlob(bytes: Uint8Array): Blob {
  return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
}

// A PDF with every hostile part the stamped document must leave behind
// (plan 0001, Sanitizing): a JavaScript open action, a link annotation
// with a JavaScript action, a page action, an embedded file and a form
// field. Built with pdf-lib, since hand-writing these parts adds nothing.
export async function makeHostilePDF(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([612, 792]);
  page.drawText('Synthetic hostile page', { x: 72, y: 720, font, size: 12 });
  const context = document.context;
  const script = context.obj({ Type: 'Action', S: 'JavaScript', JS: PDFString.of('app.alert("synthetic")') });
  document.catalog.set(PDFName.of('OpenAction'), context.register(script));
  const annotation = context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [72, 600, 300, 620], A: context.register(context.obj({ S: 'JavaScript', JS: PDFString.of('this.print()') })) });
  page.node.set(PDFName.of('Annots'), context.obj([context.register(annotation)]));
  page.node.set(PDFName.of('AA'), context.obj({ O: context.register(context.obj({ S: 'URI', URI: PDFString.of('https://example.com/tracker') })) }));
  await document.attach(new TextEncoder().encode('synthetic attachment'), 'attachment.txt', { mimeType: 'text/plain' });
  document.getForm().createTextField('synthetic.field').addToPage(page, { x: 72, y: 500, width: 200, height: 20 });
  return document.save();
}

// Letter pages drawn with pdf-lib: text in the given corners, and a filled
// rectangle over the given areas, for the stamp's corner choice.
export async function makeCornerPDF(pages: readonly { readonly texts?: readonly SyntheticText[]; readonly fills?: readonly (readonly [number, number, number, number])[] }[]): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (const spec of pages) {
    const page = document.addPage([612, 792]);
    for (const run of spec.texts ?? []) page.drawText(run.text, { x: run.x, y: run.y, font, size: run.size ?? 12 });
    for (const [x, y, width, height] of spec.fills ?? []) page.drawRectangle({ x, y, width, height, color: rgb(0.2, 0.2, 0.2) });
  }
  return document.save({ useObjectStreams: false });
}
