// A completed request's result file (plan 0002, unit 5p, Intake sequence
// step 6): a new PDF regenerated from the matched scan pages, never the
// upload passed through. A PDF page is drawn as a form XObject by the same
// allowlisting copier stamping uses (embed-original-page.ts), so nothing
// but drawing reaches the caller. A photo becomes a page of its own: a PNG
// is walked chunk by chunk and rebuilt from an allowlist (V22-1), then
// decoded and encoded again by pdf-lib's embedPng, which drops every
// chunk but the pixels; pdf-lib's embedJpg copies a JPEG's bytes as they
// are, so the JPEG is first rewritten keeping only the segments decoding
// needs, which drops EXIF (GPS included), XMP, ICC and comments, and ends
// at its first EOI after a scan, which drops whatever a phone appended
// (verify-20, V20-1). The EXIF orientation is read first and kept as the
// page's turn. A photo's size is checked from its header first (V20-3).
import { degrees, PDFDocument, type PDFPage } from 'pdf-lib';
import { createParamError } from '@/errors/app-error';
import { createPageCopier, embedOriginalPage } from '@/pdf-worker/embed-original-page';
import { loadScanPDF } from '@/pdf-worker/inspect-pdf';
import { formatNumber } from '@/pdf-worker/stamp-corner';
import { readPageFrame } from '@/pdf-worker/page-frame';
import { PDF_PARAM, type ScanKind } from '@/pdf-worker/pdf-worker-contract';

export type ScanSource = { readonly kind: ScanKind; readonly bytes: Uint8Array };
export type ScanPageRef = { readonly source: number; readonly page: number };

// US Letter, the page a photo is fitted to (turned to landscape for a wide
// photo).
const LETTER = { width: 612, height: 792 } as const;

const SOI = 0xd8;
const SOS = 0xda;
const EOI = 0xd9;
const APP0 = 0xe0;
const APP1 = 0xe1;
const APP14 = 0xee;
const COM = 0xfe;

function readUint16(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function startsWithText(bytes: Uint8Array, offset: number, text: string): boolean {
  return Array.from(text).every((character, index) => bytes[offset + index] === character.charCodeAt(0));
}

// Markers with no length: TEM and RST0 to RST7.
function isStandalone(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
}

// APP0 JFIF and APP14 Adobe (its color transform flag) are kept; every
// other APPn and COM is metadata.
function isKeptSegment(marker: number, bytes: Uint8Array, dataStart: number): boolean {
  if (marker === COM) return false;
  if (marker === APP0) return startsWithText(bytes, dataStart, 'JFIF');
  if (marker === APP14) return startsWithText(bytes, dataStart, 'Adobe');
  return marker < APP0 || marker > 0xef;
}

type JPEGSegment = { readonly marker: number; readonly start: number; readonly end: number };

// Where a scan's entropy-coded data ends: the next marker that is not
// stuffing (FF00), a restart (FFD0 to FFD7) or fill (FFFF). Null when the
// file ends first.
function findScanDataEnd(bytes: Uint8Array, start: number): number | null {
  for (let offset = start; offset + 1 < bytes.length; offset += 1) {
    if (bytes[offset] !== 0xff) continue;
    const next = bytes[offset + 1] ?? 0;
    if (next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) return offset;
  }
  return null;
}

// The segment at offset. An SOS segment includes its entropy-coded data;
// a progressive JPEG has several, with tables between them.
function readSegmentAt(bytes: Uint8Array, offset: number): JPEGSegment {
  if (bytes[offset] !== 0xff) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  const marker = bytes[offset + 1] ?? 0;
  if (isStandalone(marker) || marker === EOI) return { marker, start: offset, end: offset + 2 };
  const length = readUint16(bytes, offset + 2);
  const headerEnd = offset + 2 + length;
  if (length < 2 || headerEnd > bytes.length) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  if (marker !== SOS) return { marker, start: offset, end: headerEnd };
  const end = findScanDataEnd(bytes, headerEnd);
  if (end === null) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  return { marker, start: offset, end };
}

// The segments from SOI to the first EOI after a scan, EOI included.
// Anything after that EOI (a phone's MPF secondary image or gain map, a
// motion photo's video, a vendor trailer, each of which may carry its own
// EXIF and location) is never read or kept (verify-20, V20-1). A file with
// no scan or no EOI is refused.
function listJPEGSegments(bytes: Uint8Array): JPEGSegment[] {
  if (bytes[0] !== 0xff || bytes[1] !== SOI) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  const segments: JPEGSegment[] = [];
  let scanned = false;
  for (let offset = 2; offset + 1 < bytes.length;) {
    if (bytes[offset] === 0xff && bytes[offset + 1] === 0xff) {
      offset += 1;
      continue;
    }
    const segment = readSegmentAt(bytes, offset);
    segments.push(segment);
    if (segment.marker === EOI) {
      if (scanned) return segments;
      throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
    }
    scanned ||= segment.marker === SOS;
    offset = segment.end;
  }
  throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
}

// A photo's pixel budget, checked from its header before anything
// decodes it (verify-20, V20-3). pdf-lib's embedPng inflates the whole
// image and holds several copies of its pixels (about 10 bytes a pixel),
// so a PNG is held to 6 megapixels (a Letter page at 240 dpi), which
// stays well inside a Worker's 128 MB. embedJpg copies a JPEG's bytes
// without decoding them, so a JPEG is held only to a size a viewer can
// open: 50 megapixels. No side may pass 10,000 pixels.
const MAX_PHOTO_SIDE = 10_000;
const MAX_PNG_PIXELS = 6_000_000;
const MAX_JPEG_PIXELS = 50_000_000;
// The start-of-frame markers, which carry the image's size: SOF0 to SOF15
// but DHT (C4), JPG (C8) and DAC (CC).
const SOF_MARKERS: ReadonlySet<number> = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

type PhotoSize = { readonly width: number; readonly height: number };

function checkPhotoSize(size: PhotoSize, maxPixels: number): void {
  if (size.width < 1 || size.height < 1) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  if (size.width > MAX_PHOTO_SIDE || size.height > MAX_PHOTO_SIDE || size.width * size.height > maxPixels) throw createParamError('ERR_FILE_TOO_LARGE', PDF_PARAM);
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return readUint16(bytes, offset) * 65536 + readUint16(bytes, offset + 2);
}

// A PNG's IHDR, which must be its first chunk.
function readPNGSize(bytes: Uint8Array): PhotoSize {
  if (!startsWithText(bytes, 12, 'IHDR')) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  return { width: readUint32(bytes, 16), height: readUint32(bytes, 20) };
}

const PNG_SIGNATURE_LENGTH = 8;
// The chunks a still image needs, and the colour chunks pdf-lib reads.
// pdf-lib's decoder (@pdf-lib/upng) takes its size from every IHDR it
// meets, the last one winning, and inflates every APNG frame at its own
// fcTL size, with no limit (verify-22, V22-1). So a PNG is walked whole
// before it is embedded: IHDR first and only once, no other critical
// chunk (an animation's acTL, fcTL or fdAT included), and only these
// chunks kept.
const KEPT_PNG_CHUNKS: ReadonlySet<string> = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'sRGB', 'cHRM', 'pHYs']);
const ANIMATION_PNG_CHUNKS: ReadonlySet<string> = new Set(['acTL', 'fcTL', 'fdAT']);

function readChunkType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

// The PNG rebuilt from its kept chunks, up to and including IEND; anything
// after IEND is never read. A second IHDR, an animation chunk or any other
// critical chunk outside the list is refused as an unsupported media type;
// a chunk that runs past the file, or a file with no IEND, as
// unprocessable. Called after readPNGSize has checked the first IHDR.
function keepPNGChunks(bytes: Uint8Array): Uint8Array {
  const kept: Uint8Array[] = [bytes.subarray(0, PNG_SIGNATURE_LENGTH)];
  for (let offset = PNG_SIGNATURE_LENGTH; offset + 8 <= bytes.length;) {
    const end = offset + 12 + readUint32(bytes, offset);
    if (end > bytes.length) break;
    const type = readChunkType(bytes, offset + 4);
    const isCritical = type.charCodeAt(0) < 0x61;
    if ((type === 'IHDR') !== (offset === PNG_SIGNATURE_LENGTH) || ANIMATION_PNG_CHUNKS.has(type) || (isCritical && !KEPT_PNG_CHUNKS.has(type))) {
      throw createParamError('ERR_UNSUPPORTED_MEDIA_TYPE', PDF_PARAM);
    }
    if (KEPT_PNG_CHUNKS.has(type)) kept.push(bytes.subarray(offset, end));
    if (type === 'IEND') {
      const output = new Uint8Array(kept.reduce((sum, chunk) => sum + chunk.length, 0));
      let at = 0;
      for (const chunk of kept) {
        output.set(chunk, at);
        at += chunk.length;
      }
      return output;
    }
    offset = end;
  }
  throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
}

function readJPEGSize(bytes: Uint8Array, segments: readonly JPEGSegment[]): PhotoSize {
  const frame = segments.find((segment) => SOF_MARKERS.has(segment.marker));
  if (frame === undefined || frame.end - frame.start < 10) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  return { width: readUint16(bytes, frame.start + 7), height: readUint16(bytes, frame.start + 5) };
}

// EXIF orientation values that are a plain turn, and the turn.
const EXIF_TURNS: ReadonlyMap<number, number> = new Map([[3, 180], [6, 90], [8, 270]]);

// The EXIF orientation (tag 0x0112) as a clockwise turn, or 0.
function readEXIFTurn(bytes: Uint8Array, segment: JPEGSegment): number {
  const tiff = segment.start + 10;
  if (!startsWithText(bytes, segment.start + 4, 'Exif')) return 0;
  const little = bytes[tiff] === 0x49;
  const read16 = (at: number): number => (little ? (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) : readUint16(bytes, at));
  const read32 = (at: number): number => (little ? read16(at) + read16(at + 2) * 65536 : read16(at) * 65536 + read16(at + 2));
  const ifd = tiff + read32(tiff + 4);
  const count = read16(ifd);
  for (let index = 0; index < count && index < 512; index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > segment.end) return 0;
    if (read16(entry) === 0x0112) return EXIF_TURNS.get(read16(entry + 8)) ?? 0;
  }
  return 0;
}

export function stripJPEGMetadata(bytes: Uint8Array): { readonly bytes: Uint8Array; readonly turn: number } {
  const segments = listJPEGSegments(bytes);
  checkPhotoSize(readJPEGSize(bytes, segments), MAX_JPEG_PIXELS);
  const exif = segments.find((segment) => segment.marker === APP1);
  const turn = exif === undefined ? 0 : readEXIFTurn(bytes, exif);
  const kept = segments.filter((segment) => isKeptSegment(segment.marker, bytes, segment.start + 4));
  const length = 2 + kept.reduce((sum, segment) => sum + segment.end - segment.start, 0);
  const output = new Uint8Array(length);
  output.set([0xff, SOI], 0);
  let offset = 2;
  for (const segment of kept) {
    output.set(bytes.subarray(segment.start, segment.end), offset);
    offset += segment.end - segment.start;
  }
  return { bytes: output, turn };
}

// The photo fitted to a Letter page, centred, turned as its EXIF said.
async function addPhotoPage(document: PDFDocument, source: ScanSource): Promise<void> {
  if (source.kind === 'png') checkPhotoSize(readPNGSize(source.bytes), MAX_PNG_PIXELS);
  const stripped = source.kind === 'jpeg' ? stripJPEGMetadata(source.bytes) : { bytes: keepPNGChunks(source.bytes), turn: 0 };
  let image;
  try {
    image = source.kind === 'jpeg' ? await document.embedJpg(stripped.bytes) : await document.embedPng(stripped.bytes);
  } catch {
    throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  }
  const wide = image.width > image.height;
  const size = wide ? { width: LETTER.height, height: LETTER.width } : LETTER;
  const scale = Math.min(size.width / image.width, size.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  const page = document.addPage([size.width, size.height]);
  page.drawImage(image, { x: (size.width - width) / 2, y: (size.height - height) / 2, width, height });
  if (stripped.turn !== 0) page.setRotation(degrees(stripped.turn));
}

function addScannedPage(document: PDFDocument, copier: ReturnType<typeof createPageCopier>, sourcePage: PDFPage): void {
  const frame = readPageFrame(sourcePage);
  const page = document.addPage([frame.width, frame.height]);
  const name = page.node.newXObject('PfpScan', embedOriginalPage(copier, sourcePage, frame));
  const content = `q ${frame.matrix.map(formatNumber).join(' ')} cm ${name.toString()} Do Q\n`;
  page.node.addContentStream(document.context.register(document.context.flateStream(content)));
}

// The pages asked for, in that order. A source's page is 1-based; a photo
// has one page.
export async function buildScanResult(sources: readonly ScanSource[], pages: readonly ScanPageRef[]): Promise<Uint8Array> {
  const document = await PDFDocument.create({ updateMetadata: false });
  const loaded = new Map<number, { readonly pdf: PDFDocument; readonly copier: ReturnType<typeof createPageCopier> }>();
  for (const ref of pages) {
    const source = sources[ref.source];
    if (source === undefined) throw createParamError('ERR_INVALID_REQUEST', PDF_PARAM);
    if (source.kind !== 'pdf') {
      if (ref.page !== 1) throw createParamError('ERR_INVALID_REQUEST', PDF_PARAM);
      await addPhotoPage(document, source);
      continue;
    }
    let scan = loaded.get(ref.source);
    if (scan === undefined) {
      const pdf = await loadScanPDF(source.bytes, PDF_PARAM);
      scan = { pdf, copier: createPageCopier(pdf, document) };
      loaded.set(ref.source, scan);
    }
    const sourcePage = scan.pdf.getPages()[ref.page - 1];
    if (sourcePage === undefined) throw createParamError('ERR_INVALID_REQUEST', PDF_PARAM);
    addScannedPage(document, scan.copier, sourcePage);
  }
  return document.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
}
