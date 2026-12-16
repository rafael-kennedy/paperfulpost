// Synthetic PDFs for tests, written byte by byte so a test controls every
// box, rotation and text run: text tags, anchors, /Rotate and CropBox.
// Never a real document. Text is ASCII in Helvetica, placed in the page's
// own (unrotated) user space.
import { deflate } from 'pako';

// angle turns the text counterclockwise about (x, y), as a generator does
// to keep text upright on a page with /Rotate.
export type SyntheticText = { readonly text: string; readonly x: number; readonly y: number; readonly size?: number; readonly angle?: 0 | 90 | 180 | 270 };

export type SyntheticPage = {
  readonly texts?: readonly SyntheticText[];
  // Text in a form XObject that the page draws this many times.
  readonly form?: { readonly texts: readonly SyntheticText[]; readonly draws: number };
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

function buildPageDictionary(page: SyntheticPage, contentsID: number, formID: number | null): string {
  const xObjects = formID === null ? '' : ` /XObject << /Fm0 ${String(formID)} 0 R >>`;
  const entries = [
    '/Type /Page /Parent 2 0 R',
    `/MediaBox ${formatBox(page.mediaBox ?? [0, 0, 612, 792])}`,
    page.cropBox === undefined ? '' : `/CropBox ${formatBox(page.cropBox)}`,
    page.rotate === undefined ? '' : `/Rotate ${String(page.rotate)}`,
    `/Resources << /Font << /F1 3 0 R >>${xObjects} >>`,
    `/Contents ${String(contentsID)} 0 R`,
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

function buildContentStream(page: SyntheticPage, compress: boolean): string {
  const draws = '/Fm0 Do\n'.repeat(page.form?.draws ?? 0);
  return buildStream('', `${buildTextOperators(page.texts ?? [])}\n${draws}`, compress);
}

// compress Flate-encodes every content stream. The body is written as
// Latin-1, one byte a character.
export function makePDF(pages: readonly SyntheticPage[], options: { readonly compress?: boolean } = {}): Uint8Array {
  const compress = options.compress ?? false;
  const objects: string[] = [];
  const pageIDs = pages.map((_, index) => 4 + index * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIDs.map((id) => `${String(id)} 0 R`).join(' ')}] /Count ${String(pages.length)} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  pages.forEach((page, index) => {
    const pageID = pageIDs[index] ?? 0;
    const formID = page.form === undefined ? null : 4 + pages.length * 2 + index;
    objects[pageID] = buildPageDictionary(page, pageID + 1, formID);
    objects[pageID + 1] = buildContentStream(page, compress);
    if (page.form !== undefined && formID !== null) {
      objects[formID] = buildStream('/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >>', buildTextOperators(page.form.texts), compress);
    }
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
