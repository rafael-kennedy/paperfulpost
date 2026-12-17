// Reads a stamped PDF the way the tests check it: each page's content
// streams decoded, the form XObject that holds the caller's page, the
// watermark, and the QR code rasterized from its drawing and decoded with
// zxing-wasm (the decoder plan 5p's intake uses).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { inflate } from 'pako';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, type PDFObject, type PDFPage } from 'pdf-lib';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

const require = createRequire(import.meta.url);
let zxingReady = false;

// The reader's wasm as Node reads it (the intake-dev Worker imports it
// as a compiled module instead).
export function readReaderWasm(): ArrayBuffer {
  const wasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  return wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength);
}

async function prepareZXing(): Promise<void> {
  if (zxingReady) return;
  await prepareZXingModule({ overrides: { wasmBinary: readReaderWasm() }, fireImmediately: true });
  zxingReady = true;
}

export function decodeStream(stream: PDFRawStream): Uint8Array {
  const filter = stream.dict.get(PDFName.of('Filter'));
  const contents = stream.getContents();
  return filter === PDFName.of('FlateDecode') ? inflate(contents) : contents;
}

// An incrementally stamped page (plan 0002, Revision: streaming upload
// and incremental stamping) draws its stamp as one form XObject named
// PfpStamp and a number: its content, and its QR drawing on its own.
function readStampForms(document: PDFDocument, page: PDFPage): string[] {
  const resources = page.node.Resources();
  const xobjects = resources === undefined ? undefined : document.context.lookup(resources.get(PDFName.of('XObject')));
  if (!(xobjects instanceof PDFDict)) return [];
  return xobjects.entries().flatMap(([name, value]) => {
    const stream = document.context.lookup(value);
    if (!name.asString().startsWith('/PfpStamp') || !(stream instanceof PDFRawStream)) return [];
    const content = new TextDecoder('latin1').decode(decodeStream(stream));
    const qr = content.indexOf('q 0 g\n');
    return qr === -1 ? [content] : [content, content.slice(qr, content.indexOf('\nf\nQ\n', qr) + 5)];
  });
}

export function readPageContents(document: PDFDocument, page: PDFPage): string[] {
  const contents = document.context.lookup(page.node.get(PDFName.of('Contents')));
  const refs: PDFObject[] = contents instanceof PDFArray ? contents.asArray() : [page.node.get(PDFName.of('Contents')) ?? PDFName.of('None')];
  return [...refs.flatMap((ref) => {
    const stream = document.context.lookup(ref);
    return stream instanceof PDFRawStream ? [new TextDecoder('latin1').decode(decodeStream(stream))] : [];
  }), ...readStampForms(document, page)];
}

// The form XObjects a page's resources name.
export function readPageForms(document: PDFDocument, page: PDFPage): PDFRawStream[] {
  const resources = page.node.Resources();
  const xobjects = resources === undefined ? undefined : document.context.lookup(resources.get(PDFName.of('XObject')));
  if (!(xobjects instanceof PDFDict)) return [];
  return xobjects.values().flatMap((value) => {
    const stream = document.context.lookup(value);
    return stream instanceof PDFRawStream && stream.dict.get(PDFName.of('Subtype')) === PDFName.of('Form') ? [stream] : [];
  });
}

const WATERMARK_HEX = Array.from('TEST: DO NOT MAIL', (character) => character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')).join('');

export function hasWatermark(contents: readonly string[]): boolean {
  return contents.some((content) => content.toUpperCase().includes(WATERMARK_HEX));
}

const RECT_PATTERN = /(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) re/gu;

// The page's QR code: the stream drawn as "q 0 g" and rectangle fills,
// rasterized at 8 pixels a point with a white quiet zone, then decoded.
// Returns the decoded texts and where the code sits.
export async function decodePageQRCodes(contents: readonly string[]): Promise<{ readonly texts: string[]; readonly box: { x: number; y: number; width: number; height: number } | null }> {
  const qr = contents.find((content) => content.startsWith('q 0 g\n'));
  if (qr === undefined) return { texts: [], box: null };
  const rects = [...qr.matchAll(RECT_PATTERN)].map((match) => match.slice(1, 5).map(Number) as [number, number, number, number]);
  const minX = Math.min(...rects.map((rect) => rect[0]));
  const minY = Math.min(...rects.map((rect) => rect[1]));
  const maxX = Math.max(...rects.map((rect) => rect[0] + rect[2]));
  const maxY = Math.max(...rects.map((rect) => rect[1] + rect[3]));
  const scale = 8;
  const quiet = 40;
  const width = Math.ceil((maxX - minX) * scale) + 2 * quiet;
  const height = Math.ceil((maxY - minY) * scale) + 2 * quiet;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [x, y, w, h] of rects) {
    const left = Math.round((x - minX) * scale) + quiet;
    const right = Math.round((x + w - minX) * scale) + quiet;
    const top = Math.round((maxY - (y + h)) * scale) + quiet;
    const bottom = Math.round((maxY - y) * scale) + quiet;
    for (let row = top; row < bottom; row += 1) {
      for (let column = left; column < right; column += 1) pixels.fill(0, (row * width + column) * 4, (row * width + column) * 4 + 3);
    }
  }
  await prepareZXing();
  // Node has no ImageData class; zxing-wasm reads the same shape.
  const image: ImageData = { data: pixels, width, height, colorSpace: 'srgb' };
  const results = await readBarcodes(image, { formats: ['QRCode'] });
  return { texts: results.map((result) => result.text), box: { x: minX, y: minY, width: maxX - minX, height: maxY - minY } };
}
