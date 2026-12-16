// What unit 2 learns from a caller's PDF before storing or charging for
// it: that it is a PDF, within the size and page caps, not encrypted,
// parseable, and with page content that pdfjs can read in bounded time,
// with the analysis copy pdfjs reads in its place. Unit 0's spike found that pdfjs and pdf-lib both inflate
// every compressed stream they touch with no cap, so a 1 MB Flate bomb
// becomes gigabytes; the bounded inflate below runs first and refuses any
// file whose streams would inflate past the caps. Stamping (unit 3) copies
// pages into a fresh document, which drops scripts, actions and attachments.
import { constants, Inflate } from 'pako';
import { EncryptedPDFError, PDFDocument } from 'pdf-lib';
import { computeSHA256Hex } from '@/crypto/crypto-contract';
import { createParamError } from '@/errors/app-error';
import { MAX_PDF_BYTES, MAX_PDF_PAGES } from '@/files/files-shared';
import { buildAnalysisCopy, type AnalysisCopy } from '@/files/build-analysis-copy';

// From the spike: 64 MB a stream and 200 MB in all cut a bomb off in about
// 300 ms while leaving room for large scanned pages.
const MAX_INFLATED_STREAM_BYTES = 64 * 1024 * 1024;
const MAX_INFLATED_TOTAL_BYTES = 200 * 1024 * 1024;
const INFLATE_INPUT_SLICE = 16 * 1024;

export type InspectedPDF = { readonly pageCount: number; readonly sha256: string; readonly byteSize: number };

export type CheckedPDF = { readonly inspected: InspectedPDF; readonly analysisCopy: AnalysisCopy };

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d];

function hasPDFHeader(bytes: Uint8Array): boolean {
  // The header may follow up to 1024 bytes of junk (ISO 32000-1, 7.5.2).
  const limit = Math.min(bytes.length - PDF_MAGIC.length, 1024);
  for (let start = 0; start <= limit; start += 1) {
    if (PDF_MAGIC.every((byte, offset) => bytes[start + offset] === byte)) return true;
  }
  return false;
}

function indexOfASCII(bytes: Uint8Array, text: string, from: number): number {
  const first = text.charCodeAt(0);
  for (let index = bytes.indexOf(first, from); index !== -1; index = bytes.indexOf(first, index + 1)) {
    let matched = true;
    for (let offset = 1; offset < text.length && matched; offset += 1) matched = bytes[index + offset] === text.charCodeAt(offset);
    if (matched) return index;
  }
  return -1;
}

// Each stream body between "stream" and "endstream". A stream that is not
// zlib data fails to inflate and is skipped; the parser decides about it.
function* listStreamBodies(bytes: Uint8Array): Generator<Uint8Array> {
  for (let start = indexOfASCII(bytes, 'stream', 0); start !== -1; start = indexOfASCII(bytes, 'stream', start + 6)) {
    const isEnd = start >= 3 && bytes[start - 3] === 0x65 && bytes[start - 2] === 0x6e && bytes[start - 1] === 0x64;
    if (isEnd) continue;
    let bodyStart = start + 6;
    if (bytes[bodyStart] === 0x0d) bodyStart += 1;
    if (bytes[bodyStart] !== 0x0a) continue;
    const end = indexOfASCII(bytes, 'endstream', bodyStart + 1);
    if (end === -1) return;
    yield bytes.subarray(bodyStart + 1, end);
    start = end;
  }
}

const OVER_CAP = Symbol('over-cap');

// Inflated bytes of one stream, counted and dropped; throws OVER_CAP once
// the stream or the running total passes its cap.
function countInflated(body: Uint8Array, alreadyInflated: number): number {
  let inflated = 0;
  const inflator = new Inflate();
  inflator.onData = (chunk: Uint8Array) => {
    inflated += chunk.length;
    if (inflated > MAX_INFLATED_STREAM_BYTES || alreadyInflated + inflated > MAX_INFLATED_TOTAL_BYTES) {
      // pako calls onData synchronously, so this ends the push at once.
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by checkInflatedSize below
      throw OVER_CAP;
    }
  };
  for (let offset = 0; offset < body.length && inflator.err === constants.Z_OK; offset += INFLATE_INPUT_SLICE) {
    inflator.push(body.subarray(offset, offset + INFLATE_INPUT_SLICE), offset + INFLATE_INPUT_SLICE >= body.length);
  }
  return inflated;
}

function checkInflatedSize(bytes: Uint8Array, param: string): void {
  let total = 0;
  try {
    for (const body of listStreamBodies(bytes)) total += countInflated(body, total);
  } catch (error) {
    if (error === OVER_CAP) throw createParamError('ERR_PDF_UNPROCESSABLE', param);
    throw error;
  }
}

async function loadDocument(bytes: Uint8Array, param: string): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  } catch (error) {
    if (error instanceof EncryptedPDFError) throw createParamError('ERR_PDF_ENCRYPTED', param);
    throw createParamError('ERR_PDF_UNPROCESSABLE', param);
  }
}

// param names the request field the PDF came from, for the error.
export async function inspectPDF(bytes: Uint8Array, param: string): Promise<CheckedPDF> {
  if (bytes.length > MAX_PDF_BYTES) throw createParamError('ERR_FILE_TOO_LARGE', param);
  if (!hasPDFHeader(bytes)) throw createParamError('ERR_FILE_NOT_PDF', param);
  checkInflatedSize(bytes, param);
  const document = await loadDocument(bytes, param);
  const pageCount = document.getPageCount();
  if (pageCount < 1) throw createParamError('ERR_PDF_UNPROCESSABLE', param);
  if (pageCount > MAX_PDF_PAGES) throw createParamError('ERR_PDF_TOO_MANY_PAGES', param);
  const analysisCopy = await buildAnalysisCopy(document, param);
  return { inspected: { pageCount, sha256: await computeSHA256Hex(bytes), byteSize: bytes.length }, analysisCopy };
}
