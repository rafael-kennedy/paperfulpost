// A completed request's result file (plan 0002, unit 5p, Intake sequence
// step 6): a new PDF regenerated from the matched scan pages, never the
// upload passed through. A PDF page is drawn as a form XObject by the same
// allowlisting copier stamping uses (embed-original-page.ts), so nothing
// but drawing reaches the caller. A photo becomes a page of its own: a PNG
// is decoded and encoded again by pdf-lib's embedPng, which drops every
// chunk but the pixels; pdf-lib's embedJpg copies a JPEG's bytes as they
// are, so the JPEG is first rewritten keeping only the segments decoding
// needs, which drops EXIF (GPS included), XMP, ICC and comments. The EXIF
// orientation is read first and kept as the page's turn.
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

type SegmentStep = { readonly segment: JPEGSegment | null; readonly next: number; readonly last: boolean };

// The segment at offset and where the next one starts. SOS runs to the end
// of the file (its entropy-coded data runs to EOI).
function readSegmentAt(bytes: Uint8Array, offset: number): SegmentStep {
  if (bytes[offset] !== 0xff) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  const marker = bytes[offset + 1] ?? 0;
  if (marker === 0xff) return { segment: null, next: offset + 1, last: false };
  if (isStandalone(marker)) return { segment: { marker, start: offset, end: offset + 2 }, next: offset + 2, last: false };
  if (marker === SOS || marker === EOI) return { segment: { marker, start: offset, end: bytes.length }, next: bytes.length, last: true };
  const end = offset + 2 + readUint16(bytes, offset + 2);
  if (end > bytes.length) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  return { segment: { marker, start: offset, end }, next: end, last: false };
}

// The segments up to SOS, then SOS with everything after it as one piece.
// Throws on a malformed file.
function listJPEGSegments(bytes: Uint8Array): JPEGSegment[] {
  if (bytes[0] !== 0xff || bytes[1] !== SOI) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  const segments: JPEGSegment[] = [];
  for (let offset = 2; offset + 4 <= bytes.length;) {
    const step = readSegmentAt(bytes, offset);
    if (step.segment !== null) segments.push(step.segment);
    if (step.last) return segments;
    offset = step.next;
  }
  throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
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
  const stripped = source.kind === 'jpeg' ? stripJPEGMetadata(source.bytes) : { bytes: source.bytes, turn: 0 };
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
