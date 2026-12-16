// What unit 2 learns from a caller's PDF before storing or charging for
// it: that it is a PDF, within the size and page caps, not encrypted,
// parseable, and with page content that pdfjs can read in bounded time,
// with the analysis copy pdfjs reads in its place. Unit 0's spike found that pdfjs and pdf-lib both inflate
// every compressed stream they touch with no cap, so a 1 MB Flate bomb
// becomes gigabytes; the bounded inflate below runs first and refuses any
// file whose streams would inflate past the caps. Stamping (unit 3) copies
// pages into a fresh document, which drops scripts, actions and attachments.
// It runs only in the pdf Worker (pdf-worker-contract.ts), so what the
// caps still miss ends that Worker's call, not an API request.
import { Inflate } from 'pako';
import {
  EncryptedPDFError, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObjectStreamParser, PDFParser, PDFRawStream, type PDFContext, type PDFObject, type PDFStream,
} from 'pdf-lib';
import { createParamError } from '@/errors/app-error';
import { MAX_PDF_PAGES, MAX_REWRITE_PDF_BYTES, MAX_SCAN_BYTES, MAX_SCAN_PAGES } from '@/files/files-shared';
import { buildAnalysisCopy, type AnalysisCopy } from '@/pdf-worker/build-analysis-copy';
import type { InspectedPDF } from '@/pdf-worker/pdf-worker-contract';
import { decodeStreamBounded, isRefusedInflate, STREAM_REFUSED } from '@/pdf-worker/decode-stream-bounded';

// From the spike: 64 MB a stream and 200 MB in all cut a bomb off in about
// 300 ms while leaving room for large scanned pages.
const MAX_INFLATED_STREAM_BYTES = 64 * 1024 * 1024;
const MAX_INFLATED_TOTAL_BYTES = 200 * 1024 * 1024;
// Input is pushed in small slices, since up to one slice past a stream's
// end is read and counted against the input budget.
const INFLATE_INPUT_SLICE = 1024;
const MAX_INFLATE_SLACK_BYTES = 16 * 1024 * 1024;

// document is the caller's PDF as the bounded loader parsed it, which
// stamping (unit 3) draws its pages from, so pdf-lib never loads the
// caller's bytes any other way.
export type CheckedPDF = { readonly inspected: InspectedPDF; readonly analysisCopy: AnalysisCopy; readonly document: PDFDocument };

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

const SPACE = 0x20;
const CARRIAGE_RETURN = 0x0d;
const LINE_FEED = 0x0a;

// Where pdf-lib starts a body after the keyword "stream": past " " CR LF,
// CR LF, a lone CR or LF, or at once (verify-09, V9-3: a lone CR was
// missed, so its stream was never inflated here).
function readBodyStart(bytes: Uint8Array, keywordEnd: number): number {
  let index = keywordEnd;
  if (bytes[index] === SPACE && bytes[index + 1] === CARRIAGE_RETURN && bytes[index + 2] === LINE_FEED) return index + 3;
  if (bytes[index] === CARRIAGE_RETURN) index += 1;
  if (bytes[index] === LINE_FEED) index += 1;
  return index;
}

const PRESET_DICTIONARY = 0x20;

// A zlib header (RFC 1950) as pdf-lib's inflater checks it: deflate, a
// valid check value and no preset dictionary. pdf-lib inflates nothing
// else; it ignores the window size, which pako checks.
function hasZlibHeader(bytes: Uint8Array, start: number): boolean {
  const method = bytes[start] ?? 0;
  const flags = bytes[start + 1] ?? 0;
  return (method & 0x0f) === 8 && (method * 256 + flags) % 31 === 0 && (flags & PRESET_DICTIONARY) === 0;
}

// Where each stream body may start. pdf-lib ends a body at /Length or,
// failing that, at an "endstream" with nesting, and pdfjs differently
// again, so we do not look for the end: a body is inflated from its start
// until the zlib data ends or breaks, which yields at least what any
// reader's end would. A body that breaks before its end is refused, since
// pdf-lib's inflater reads on where pako stops. A stream that is not zlib
// data is skipped; the parser decides about it.
function* listStreamStarts(bytes: Uint8Array): Generator<number> {
  for (let start = indexOfASCII(bytes, 'stream', 0); start !== -1; start = indexOfASCII(bytes, 'stream', start + 6)) {
    const isEnd = start >= 3 && bytes[start - 3] === 0x65 && bytes[start - 2] === 0x6e && bytes[start - 1] === 0x64;
    const bodyStart = readBodyStart(bytes, start + 6);
    if (!isEnd && hasZlibHeader(bytes, bodyStart)) yield bodyStart;
  }
}

const OVER_CAP = Symbol('over-cap');

type InflateBudget = { inflated: number; consumed: number; readonly maxConsumed: number };

// Inflates from start, counting and dropping the output; throws OVER_CAP
// once the stream or the running total passes its cap, once the input
// read from all starts passes its budget, or when pako reports broken
// data before the end (decode-stream-bounded.ts). A start inside another
// stream's data is inflated again from there, so nested starts could
// otherwise cost the file size each.
function countInflated(bytes: Uint8Array, start: number, budget: InflateBudget): void {
  let inflated = 0;
  const inflator = new Inflate();
  inflator.onData = (chunk: Uint8Array) => {
    inflated += chunk.length;
    budget.inflated += chunk.length;
    if (inflated > MAX_INFLATED_STREAM_BYTES || budget.inflated > MAX_INFLATED_TOTAL_BYTES) {
      // pako calls onData synchronously, so this ends the push at once.
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by checkInflatedSize below
      throw OVER_CAP;
    }
  };
  // pako 2 reports the end of the zlib data as err Z_OK, the same as
  // "more input needed", so the end is told by its onEnd call. Pushing on
  // after it read the rest of the file into the budget for nothing, and a
  // file of a few hundred compressed streams (matplotlib's Type3 output)
  // passed the budget and was refused.
  const state = { ended: false };
  const onEnd = inflator.onEnd.bind(inflator);
  inflator.onEnd = (status: number) => {
    state.ended = true;
    onEnd(status);
  };
  for (let offset = start; offset < bytes.length && !state.ended; offset += INFLATE_INPUT_SLICE) {
    const slice = bytes.subarray(offset, offset + INFLATE_INPUT_SLICE);
    budget.consumed += slice.length;
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by checkInflatedSize below
    if (budget.consumed > budget.maxConsumed) throw OVER_CAP;
    inflator.push(slice, offset + INFLATE_INPUT_SLICE >= bytes.length);
  }
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by checkInflatedSize below
  if (isRefusedInflate(inflator)) throw OVER_CAP;
}

function checkInflatedSize(bytes: Uint8Array, param: string): void {
  // Each real stream is read once, plus at most a slice past its end.
  const budget: InflateBudget = { inflated: 0, consumed: 0, maxConsumed: 2 * bytes.length + MAX_INFLATE_SLACK_BYTES };
  try {
    for (const start of listStreamStarts(bytes)) countInflated(bytes, start, budget);
  } catch (error) {
    if (error === OVER_CAP) throw createParamError('ERR_PDF_UNPROCESSABLE', param);
    throw error;
  }
}

// Object and cross-reference streams pdf-lib parses (verify-09,
// Follow-up). The largest we found in a real file is 0.28 MB: a fully
// embedded Unifont's /W array, re-saved with object streams. The decoded
// stream is held while pdf-lib parses it, so the guard's 64 MiB let one
// stream of padding peak 123 MB above baseline.
const MAX_PARSED_STREAM_BYTES = 4 * 1024 * 1024;
// All of them in one file (verify-10, V10-3): each is inflated by the
// guard, twice by decodeStreamBounded and walked once more, so the guard's
// 200 MiB let 49 object streams of 4 MiB cost 3.6 s. About 60 times the
// largest real stream.
const MAX_PARSED_TOTAL_BYTES = 16 * 1024 * 1024;
// pdf-lib holds every object it parses, about 57 bytes a number in an
// array, so 10 MB of "0 " (4.9 million numbers) peaked 280 MB above
// baseline, and 8 MB of them in an object stream 215 MB. Counted are the
// objects pdf-lib's parser reads from the file, and in each object stream
// every object number and offset pair and every object pdf-lib builds
// from it (verify-10, V10-1). The most we found in a real file is 57,296,
// the same Unifont file; 250 to 12,803 is usual.
const MAX_PARSED_OBJECTS = 500_000;
const FILTER_KEYS = ['Filter', 'DecodeParms'].map((key) => PDFName.of(key));
const OBJECT_STREAM = PDFName.of('ObjStm');
const DECODED_WHILE_PARSING: ReadonlySet<PDFName> = new Set([OBJECT_STREAM, PDFName.of('XRef')]);

type ObjectCounter = (more: number) => void;

// An object stream walked as pdf-lib's PDFObjectStreamParser will parse it
// (verify-10, V10-1): it reads N "object number, offset" pairs, then for
// each moves to First + offset and parses one object there. Offsets may
// repeat or overlap, so counting the stream's tokens missed objects that
// pdf-lib built many times over (100 offsets onto one array of 200,000
// numbers: 1 GB). Each pair and each object parsed is counted, nested
// ones included, through the same counter as the file's other objects,
// which throws past the cap, so the walk costs at most the cap. The
// objects built here are dropped as soon as each is counted. Where
// pdf-lib's parse would throw, the walk stops: pdf-lib keeps what it
// parsed before and goes on with the file.
// Rule 19 waiver, as for BoundedPDFParser below: pdf-lib's object parser
// is a class, and parseObject is the one point every object passes.
// eslint-disable-next-line no-restricted-syntax -- rule 19 waiver, see above
class CountingObjectStreamParser extends PDFObjectStreamParser {
  private readonly count: ObjectCounter;

  constructor(stream: PDFRawStream, count: ObjectCounter) {
    super(stream);
    this.count = count;
  }

  override parseObject(): PDFObject {
    this.count(1);
    return super.parseObject();
  }

  // First and N as pdf-lib's constructor read them (it throws, and so did
  // super above, when either is missing or not a number).
  walk(stream: PDFRawStream): void {
    const first = stream.dict.lookup(PDFName.of('First'), PDFNumber).asNumber();
    const pairs = stream.dict.lookup(PDFName.of('N'), PDFNumber).asNumber();
    const offsets: number[] = [];
    if (!this.attempt(() => {
      for (let index = 0; index < pairs; index += 1) offsets.push(this.readPair());
    })) return;
    for (const offset of offsets) {
      this.bytes.moveTo(first + offset);
      if (!this.attempt(() => this.parseObject())) return;
    }
  }

  private readPair(): number {
    this.skipWhitespaceAndComments();
    this.parseRawInt();
    this.skipWhitespaceAndComments();
    const offset = this.parseRawInt();
    this.count(1);
    return offset;
  }

  // false where pdf-lib's parse would have thrown; the cap's own throw
  // passes through.
  private attempt(step: () => unknown): boolean {
    try {
      step();
      return true;
    } catch (error) {
      if (error === OVER_CAP) throw error;
      return false;
    }
  }
}

// pdf-lib decodes object and cross-reference streams while it parses,
// with its own inflater and no cap, and the guard above sees only bodies
// that are zlib data as they stand: a body behind another filter (an
// ASCIIHex-wrapped Flate object stream, say) reached pdf-lib's inflater
// unmeasured. This parser decodes those streams first with the bounded
// decoder, under the caps above, and gives pdf-lib the decoded bytes
// without filters, so pdf-lib's inflater never runs on the upload. pdf-lib
// reads the stream's /Type right after this returns, so the /Type read
// here is the one it acts on. pdf-lib catches a parse error and moves on,
// so a refusal is recorded here and acted on once the parse ends.
// Rule 19 waiver: pdf-lib offers its parser only as a class, and
// parseDictOrStream is the one point that sees each stream before pdf-lib
// decodes it.
// eslint-disable-next-line no-restricted-syntax -- rule 19 waiver, see above
class BoundedPDFParser extends PDFParser {
  refused = false;
  private decodedBytes = 0;
  private objects = 0;

  override parseObject(): PDFObject {
    this.countObjects(1);
    return super.parseObject();
  }

  private countObjects(more: number): void {
    this.objects += more;
    if (this.objects <= MAX_PARSED_OBJECTS) return;
    this.refused = true;
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel; refused is what loadDocument acts on
    throw OVER_CAP;
  }

  protected override parseDictOrStream(): PDFDict | PDFStream {
    const parsed = super.parseDictOrStream();
    if (!(parsed instanceof PDFRawStream)) return parsed;
    const type = parsed.dict.lookup(PDFName.of('Type'));
    if (!(type instanceof PDFName) || !DECODED_WHILE_PARSING.has(type)) return parsed;
    try {
      const decoded = decodeStreamBounded(parsed, Math.min(MAX_PARSED_STREAM_BYTES, MAX_PARSED_TOTAL_BYTES - this.decodedBytes));
      this.decodedBytes += decoded.length;
      const dict = parsed.dict.clone();
      for (const key of FILTER_KEYS) dict.delete(key);
      const stream = PDFRawStream.of(dict, decoded);
      if (type === OBJECT_STREAM) this.countObjectStream(stream);
      return stream;
    } catch (error) {
      if (error === STREAM_REFUSED) this.refused = true;
      throw error;
    }
  }

  private countObjectStream(stream: PDFRawStream): void {
    let parser: CountingObjectStreamParser;
    try {
      parser = new CountingObjectStreamParser(stream, (more) => this.countObjects(more));
    } catch {
      // pdf-lib's own parser fails the same way, before parsing anything.
      return;
    }
    parser.walk(stream);
  }
}

// PDFDocument.load is pdf-lib's parser followed by this constructor, which
// its types mark private (rule 20 waiver: no validator can produce it).
// eslint-disable-next-line no-restricted-syntax -- rule 20 waiver, see above
const PDFDocumentOfContext = PDFDocument as unknown as new (context: PDFContext, ignoreEncryption: boolean, updateMetadata: boolean) => PDFDocument;
// pdf-lib's default parse speed (ParseSpeeds.Slow): objects per tick.
const OBJECTS_PER_TICK = 100;

async function loadDocument(bytes: Uint8Array, param: string): Promise<PDFDocument> {
  try {
    const parser = new BoundedPDFParser(bytes, OBJECTS_PER_TICK, false, false);
    const context = await parser.parseDocument();
    if (parser.refused) throw createParamError('ERR_PDF_UNPROCESSABLE', param);
    return new PDFDocumentOfContext(context, false, false);
  } catch (error) {
    if (error instanceof EncryptedPDFError) throw createParamError('ERR_PDF_ENCRYPTED', param);
    throw createParamError('ERR_PDF_UNPROCESSABLE', param);
  }
}

// A returned scan (unit 5p's intake): the same guard and bounded parse,
// for up to MAX_SCAN_PAGES pages and MAX_SCAN_BYTES. Nothing reads its
// text, so no analysis copy is built.
export async function loadScanPDF(bytes: Uint8Array, param: string): Promise<PDFDocument> {
  if (bytes.length > MAX_SCAN_BYTES) throw createParamError('ERR_FILE_TOO_LARGE', param);
  if (!hasPDFHeader(bytes)) throw createParamError('ERR_FILE_NOT_PDF', param);
  checkInflatedSize(bytes, param);
  const document = await loadDocument(bytes, param);
  const pageCount = document.getPageCount();
  if (pageCount < 1) throw createParamError('ERR_PDF_UNPROCESSABLE', param);
  if (pageCount > MAX_SCAN_PAGES) throw createParamError('ERR_PDF_TOO_MANY_PAGES', param);
  return document;
}

// param names the request field the PDF came from, for the error.
export async function inspectPDF(bytes: Uint8Array, param: string): Promise<CheckedPDF> {
  if (bytes.length > MAX_REWRITE_PDF_BYTES) throw createParamError('ERR_FILE_TOO_LARGE', param);
  if (!hasPDFHeader(bytes)) throw createParamError('ERR_FILE_NOT_PDF', param);
  checkInflatedSize(bytes, param);
  const document = await loadDocument(bytes, param);
  const pageCount = document.getPageCount();
  if (pageCount < 1) throw createParamError('ERR_PDF_UNPROCESSABLE', param);
  if (pageCount > MAX_PDF_PAGES) throw createParamError('ERR_PDF_TOO_MANY_PAGES', param);
  const analysisCopy = await buildAnalysisCopy(document, param);
  return { inspected: { pageCount }, analysisCopy, document };
}
