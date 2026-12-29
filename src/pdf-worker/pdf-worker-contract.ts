// The one door to the pdf Worker. Every read of a caller's PDF (the inflate guard, the
// bounded parse, the analysis copy, pdfjs's text and the signature fields
// placed on it) runs there, in an isolate no API request shares, reached
// only through a service binding: it has no route and no workers.dev URL.
// Five review rounds each found another input that made pdf-lib or pdfjs
// cost more than we had modelled; the caps stay, and this is the backstop
// for what they still miss. If the pdf Worker refuses the file or a field,
// the caller gets that code; if it throws, passes its CPU or memory limit,
// dies or answers with anything unexpected, the caller gets
// pdf_unprocessable, before anything is stored or charged. The API trusts
// the answer only as far as it must: the page count of a new
// file, which only parsing finds, and the places of fields, each checked
// against the pages and the request; it hashes and measures the bytes it
// stores itself.
import { z } from 'zod';
import { createAppError, createParamError } from '@/errors/app-error';
import { MAX_PDF_PAGES, MAX_REWRITE_PDF_BYTES, MAX_SCAN_BYTES, MAX_SCAN_PAGES } from '@/files/files-shared';
import { MODES } from '@/accounts/accounts-shared';
import { BRANDING_STYLES, SIGNATURE_FIELD_KINDS, SIGNATURE_FIELD_SOURCES } from '@/requests/requests-shared';
import { logEvent } from '@/logging/logging-contract';
import { concatBytes } from '@/bytes/bytes-contract';

export const PDF_WORKER_PATHS = {
  inspect: '/inspect', fields: '/fields', stamp: '/stamp', survey: '/survey', skeletonFields: '/skeleton/fields', skeletonStamp: '/skeleton/stamp',
  scanInspect: '/scan/inspect', scanResult: '/scan/result',
} as const;
// A returned scan's files and the pages to build its result from:
// the files travel as one body, in order, and this header says how
// long each is and what it is.
export const PDF_SCAN_HEADER = 'x-pdf-scan';
export const SCAN_KINDS = ['pdf', 'jpeg', 'png'] as const;
export type ScanKind = (typeof SCAN_KINDS)[number];
const scanInstructionsSchema = z.object({
  sources: z.array(z.object({ kind: z.enum(SCAN_KINDS), length: z.number().int().min(1).max(MAX_SCAN_BYTES) })).min(1).max(MAX_SCAN_PAGES),
  pages: z.array(z.object({ source: z.number().int().min(0).max(MAX_SCAN_PAGES - 1), page: z.number().int().min(1).max(MAX_SCAN_PAGES) })).min(1).max(MAX_SCAN_PAGES),
});
export type ScanInstructions = z.infer<typeof scanInstructionsSchema>;

export function readScanHeader(text: string | undefined): ScanInstructions {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? '');
  } catch {
    throw createAppError('ERR_INVALID_REQUEST');
  }
  const parsed = scanInstructionsSchema.safeParse(raw);
  if (!parsed.success) throw createAppError('ERR_INVALID_REQUEST');
  // The files together are held to the upload cap.
  if (parsed.data.sources.reduce((sum, source) => sum + source.length, 0) > MAX_SCAN_BYTES) throw createParamError('ERR_FILE_TOO_LARGE', PDF_PARAM);
  return parsed.data;
}
// The signature fields asked for travel as JSON in one header, beside the
// PDF as the body; so do the stamp's instructions.
export const PDF_FIELDS_HEADER = 'x-pdf-fields';
export const PDF_STAMP_HEADER = 'x-pdf-stamp';
// The full rewrite's pushes, as /fields answered them, back to /stamp.
export const PDF_PUSHES_HEADER = 'x-pdf-pushes';
// A stamp answer's transform of each of the caller's pages, beside the
// stamped bytes.
export const PDF_MATRICES_HEADER = 'x-pdf-matrices';
// The param the pdf Worker names for an error about the PDF itself; the
// caller puts its own in its place.
export const PDF_PARAM = 'file';

// The codes the pdf Worker refuses with. Field errors name their own
// signature_fields param.
const PDF_REFUSAL_CODES = [
  'ERR_FILE_TOO_LARGE', 'ERR_FILE_NOT_PDF', 'ERR_PDF_ENCRYPTED', 'ERR_PDF_TOO_MANY_PAGES', 'ERR_PDF_UNPROCESSABLE', 'ERR_UNSUPPORTED_MEDIA_TYPE', 'ERR_INVALID_REQUEST', 'ERR_SIGNATURE_FIELD_NOT_FOUND',
] as const;
const refusalSchema = z.object({ error: z.enum(PDF_REFUSAL_CODES), param: z.string().regex(/^(?:file|signature_fields(?:\.\d{1,2}(?:\.[a-z_]{1,16})?)?)$/u) });

// An answer is a few kilobytes: at most 100 fields.
const MAX_ANSWER_BYTES = 1024 * 1024;
// The stamped PDF: the caller's pages as they are, plus the
// stamp, cover sheet and any appended page or return sheet, which add
// well under a megabyte. Twice the upload cap leaves room for a page
// split over several streams, which is joined and compressed again.
const MAX_STAMPED_BYTES = 2 * MAX_REWRITE_PDF_BYTES;
// A result file holds at most the scan's pages again.
const MAX_SCAN_RESULT_BYTES = 2 * MAX_SCAN_BYTES;
// Wall time the API waits. The pdf Worker's own CPU limit ends a costly
// parse sooner; this ends a call that hangs for any other reason.
const PDF_WORKER_TIMEOUT_MS = 60_000;
// The survey reads the upload as the caller sends it, so its wall time
// includes the caller's transfer of up to 100 MB.
const PDF_SURVEY_TIMEOUT_MS = 300_000;

// Only what parsing finds. The API computes the hash and size of the
// bytes it stores itself.
const scanAnswerSchema = z.object({ pageCount: z.number().int().min(1).max(MAX_SCAN_PAGES) });

const inspectedPDFSchema = z.object({ pageCount: z.number().int().min(1).max(MAX_PDF_PAGES) });
export type InspectedPDF = z.infer<typeof inspectedPDFSchema>;

// A field as the API validated it from signature_fields (defaults
// applied): a rectangle on a displayed page, or anchor text to find.
const requestedFieldSchema = z.union([
  z.object({ page: z.number().int(), x: z.number(), y: z.number(), width: z.number(), height: z.number(), kind: z.enum(SIGNATURE_FIELD_KINDS), label: z.string().max(100).optional() }),
  z.object({ anchor: z.string().max(200), offset_x: z.number(), offset_y: z.number(), kind: z.enum(SIGNATURE_FIELD_KINDS), label: z.string().max(100).optional() }),
]);
const requestedFieldsSchema = z.array(requestedFieldSchema).max(20);
export type RequestedField = z.infer<typeof requestedFieldSchema>;

// The largest page side ISO 32000-1 Annex C allows, in points. Every
// rectangle the pdf Worker returns lies on a page, so within it.
const MAX_COORDINATE = 14_400;
const coordinateSchema = z.number().min(0).max(MAX_COORDINATE);
const sizeSchema = z.number().gt(0).max(MAX_COORDINATE);
const rectSchema = z.object({ x: coordinateSchema, y: coordinateSchema, width: sizeSchema, height: sizeSchema });
const resolvedFieldSchema = rectSchema.extend({
  source: z.enum(SIGNATURE_FIELD_SOURCES),
  kind: z.enum(SIGNATURE_FIELD_KINDS),
  label: z.string().max(100).nullable(),
  // Equal to a requested anchor, so never longer than one.
  anchorText: z.string().max(200).nullable(),
  page: z.number().int().min(1),
  // The displayed boxes of the tag text itself, one per line it spans,
  // which the stamp whites out.
  tagBoxes: z.array(rectSchema).max(200),
});
export type ResolvedField = z.infer<typeof resolvedFieldSchema>;

// The most graphics states a page's content may pop beyond its own pushes
// in pdf.js (check-stamp-order.ts) before the states the tail pushes for
// it go past Acrobat's nesting limit of 28.
export const MAX_SURPLUS_RESTORES = 24;
// The states the full rewrite pushes before each page's form, read from
// pdf.js's own operator list at /fields and passed back to /stamp by the
// API, so the check runs once at create. Only where
// pdf.js draws the stamp depends on them; the API checks there is one
// per page and each is within the limit.
const pushesSchema = z.array(z.number().int().min(0).max(MAX_SURPLUS_RESTORES)).max(MAX_PDF_PAGES);

const inspectAnswerSchema = z.object({ inspected: inspectedPDFSchema });
const fieldsAnswerSchema = z.object({ inspected: inspectedPDFSchema, fields: z.array(resolvedFieldSchema).min(1).max(100), pushes: pushesSchema });
type PDFFieldsAnswer = z.infer<typeof fieldsAnswerSchema>;

// The appended signature page's one field, on US Letter. It is
// here so the API can require exactly this rectangle and kind.
export const APPENDED_FIELD = { x: 72, y: 576, width: 288, height: 72, kind: 'sign' } as const;

// A page code: 128 random bits as 26 Crockford
// base32 characters, which fit QR alphanumeric mode.
const PAGE_CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/u;

// What the stamp needs besides the PDF. The fields are resolved
// again in the pdf Worker from the same request, so the tag white-out
// comes from the pdf Worker's own reading, not from the API. codes holds
// one page code per page the signer gets back (the document's pages, then
// any appended signature page); an unbranded request has none and a
// reference for its return sheet instead.
const stampInstructionsSchema = z.object({
  mode: z.enum(MODES),
  branding: z.enum(BRANDING_STYLES),
  requested: requestedFieldsSchema,
  codes: z.array(z.string().regex(PAGE_CODE_PATTERN)).max(MAX_PDF_PAGES + 1),
  reference: z.string().regex(PAGE_CODE_PATTERN).nullable(),
  // Our return address on the cover sheet, one line per row.
  returnAddress: z.array(z.string().min(1).max(80)).min(3).max(4),
  // The cover sheet's Intelligent Mail barcode, bar by bar; absent without one.
  imbBars: z.string().regex(/^[FADT]{65}$/u).optional(),
});
export type StampInstructions = z.infer<typeof stampInstructionsSchema>;

// ---- The streaming path ----

// Why the survey sent a file to the full rewrite; logged, never shown.
const REWRITE_REASONS = [
  'active_content', 'external_data', 'signature', 'encrypted', 'broken_structure', 'hybrid_xref', 'unsupported_filter', 'content_unbalanced', 'too_complex', 'user_unit',
] as const;
export type RewriteReason = (typeof REWRITE_REASONS)[number];

const objectRefSchema = z.tuple([z.number().int().min(1).max(10_000_000), z.number().int().min(0).max(65_535)]);
const boxSchema = z.array(z.number()).length(4);
// One caller page as the tail writer overrides it: its own objects by
// reference, written back as the survey read them.
const skeletonPageSchema = z.object({
  ref: objectRefSchema,
  mediaBox: boxSchema,
  cropBox: boxSchema.nullable(),
  rotate: z.number(),
  group: z.string().max(64 * 1024).nullable(),
  resources: z.string().max(256 * 1024),
  xobjects: z.string().max(256 * 1024),
  stampName: z.string().regex(/^PfpStamp\d{0,4}$/u),
  contents: z.array(objectRefSchema).max(4096),
  surplus: z.number().int().min(0).max(MAX_SURPLUS_RESTORES),
});
export type SkeletonPage = z.infer<typeof skeletonPageSchema>;
const skeletonPageMapSchema = z.object({
  size: z.number().int().min(1),
  startxref: z.number().int().min(0),
  lastKind: z.enum(['table', 'stream']),
  nextObject: z.number().int().min(1).max(10_000_000),
  roots: z.array(objectRefSchema).min(1).max(32),
  id: z.string().max(1024).nullable(),
  pages: z.array(skeletonPageSchema).min(1).max(MAX_PDF_PAGES),
});
export type SkeletonPageMap = z.infer<typeof skeletonPageMapSchema>;

const FRAME_HEADER_BYTES = 4;

// [4-byte big-endian length][JSON][bytes]: one JSON value beside bytes.
function encodeFrame(json: unknown, bytes: Uint8Array): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify(json));
  const framed = new Uint8Array(FRAME_HEADER_BYTES + head.length + bytes.length);
  new DataView(framed.buffer).setUint32(0, head.length);
  framed.set(head, FRAME_HEADER_BYTES);
  framed.set(bytes, FRAME_HEADER_BYTES + head.length);
  return framed;
}

function decodeFrame(framed: Uint8Array): { readonly json: unknown; readonly bytes: Uint8Array } | null {
  if (framed.length < FRAME_HEADER_BYTES) return null;
  const length = new DataView(framed.buffer, framed.byteOffset, framed.length).getUint32(0);
  if (FRAME_HEADER_BYTES + length > framed.length) return null;
  try {
    return { json: JSON.parse(new TextDecoder().decode(framed.subarray(FRAME_HEADER_BYTES, FRAME_HEADER_BYTES + length))), bytes: framed.subarray(FRAME_HEADER_BYTES + length) };
  } catch {
    return null;
  }
}

// The skeleton bundle: the page map and the skeleton PDF, stored sealed
// beside an incremental file (kind skeleton) and sent back to the pdf
// Worker at create. The pdf Worker reads it as untrusted input.
export function encodeSkeletonBundle(pageMap: SkeletonPageMap, skeleton: Uint8Array): Uint8Array {
  return encodeFrame(pageMap, skeleton);
}

export function decodeSkeletonBundle(bundle: Uint8Array): { readonly pageMap: SkeletonPageMap; readonly skeleton: Uint8Array } {
  const frame = decodeFrame(bundle);
  const parsed = skeletonPageMapSchema.safeParse(frame?.json);
  if (frame === null || !parsed.success) throw createAppError('ERR_INVALID_REQUEST');
  return { pageMap: parsed.data, skeleton: frame.bytes };
}

export function readPushesHeader(text: string | undefined): readonly number[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? '');
  } catch {
    throw createAppError('ERR_INVALID_REQUEST');
  }
  const parsed = pushesSchema.safeParse(raw);
  if (!parsed.success) throw createAppError('ERR_INVALID_REQUEST');
  return parsed.data;
}

export function readStampHeader(text: string | undefined): StampInstructions {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? '');
  } catch {
    throw createAppError('ERR_INVALID_REQUEST');
  }
  const parsed = stampInstructionsSchema.safeParse(raw);
  if (!parsed.success) throw createAppError('ERR_INVALID_REQUEST');
  return parsed.data;
}

// The fields header, read in the pdf Worker.
export function readRequestedFieldsHeader(text: string | undefined): RequestedField[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? '[]');
  } catch {
    throw createAppError('ERR_INVALID_REQUEST');
  }
  const parsed = requestedFieldsSchema.safeParse(raw);
  if (!parsed.success) throw createAppError('ERR_INVALID_REQUEST');
  return parsed.data;
}

const surveyVerdictSchema = z.union([
  z.object({ verdict: z.literal('incremental'), inspected: inspectedPDFSchema }),
  z.object({ verdict: z.literal('rewrite'), reason: z.enum(REWRITE_REASONS) }),
]);
export type SurveyVerdict = z.infer<typeof surveyVerdictSchema>;
export type SurveyAnswer = Extract<SurveyVerdict, { verdict: 'rewrite' }> | (Extract<SurveyVerdict, { verdict: 'incremental' }> & { readonly bundle: Uint8Array });

// The survey's answer: its verdict, and for an incremental file the
// skeleton bundle the API stores.
export function encodeSurveyAnswer(verdict: SurveyVerdict, bundle: Uint8Array): Uint8Array {
  return encodeFrame(verdict, bundle);
}

// A survey answer holds the skeleton (at most the rewrite cap) and the
// page map.
const MAX_SURVEY_ANSWER_BYTES = MAX_REWRITE_PDF_BYTES + 2 * 1024 * 1024;
// The caller's content the tail carries in its wrapper forms, in all (a
// larger file goes to the rewrite). Real content is far smaller: 2 to 520
// KB in the files the survey was tried on.
export const MAX_TAIL_CONTENT_BYTES = 12 * 1024 * 1024;
// The tail: that content, new objects, page overrides and one xref
// section; a QR code, logo and watermark a page, three sheets, and the
// fonts.
export const MAX_TAIL_BYTES = MAX_TAIL_CONTENT_BYTES + 4 * 1024 * 1024;
export const SURVEY_ANSWER_TYPE = 'application/x-pfp-survey';
export const TAIL_TYPE = 'application/x-pfp-tail';

// [a b c d e f] from a field's coordinates on the caller's page to the
// stamped page.
export type StampMatrix = readonly [number, number, number, number, number, number];

// The stamped bytes, and the transform the pdf Worker drew each of the
// caller's pages with, in page order: the identity, or a uniform shrink
// (96%) anchored at the left edge and moved up to keep the top.
type StampedDocument = { readonly bytes: Uint8Array; readonly matrices: readonly StampMatrix[] };

const stampMatrixSchema = z.tuple([z.number().gt(0).max(1), z.literal(0), z.literal(0), z.number().gt(0).max(1), z.literal(0), z.number().min(0).max(14_400)])
  .refine((matrix) => matrix[0] === matrix[3]);
const stampMatricesSchema = z.array(stampMatrixSchema).max(MAX_PDF_PAGES);

export type PDFWorkerClient = {
  // The checks before a PDF is stored or charged: a PDF, within the caps,
  // not encrypted, and readable by the analysis in bounded time.
  readonly inspectPDF: (bytes: Uint8Array, param: string) => Promise<InspectedPDF>;
  // The same, then the signature fields: the text tags found and the
  // fields asked for, placed on the pages pdfjs read from the analysis
  // copy, or the appended page's field when there are none.
  readonly resolvePDFFields: (bytes: Uint8Array, call: { readonly requested: readonly RequestedField[]; readonly param: string }) => Promise<PDFFieldsAnswer>;
  // The stamped PDF the signer gets, built from the original the
  // pdf Worker inspects again. The API trusts it no further than its size
  // and that it is a PDF: it cannot check what it does not parse.
  // pushes: resolvePDFFields's answer for the same bytes.
  readonly stampPDF: (bytes: Uint8Array, call: { readonly instructions: StampInstructions; readonly pushes: readonly number[]; readonly param: string }) => Promise<StampedDocument>;
  // The streaming survey of an upload: an incremental verdict with the
  // page count, the fields when requested is not null (checked as for
  // resolvePDFFields) and the skeleton bundle, or a rewrite verdict.
  readonly surveyPDF: (body: ReadableStream<Uint8Array>, param: string) => Promise<SurveyAnswer>;
  // resolvePDFFields and stampPDF for a stored incremental file, from its
  // skeleton bundle alone. The stamp is the tail to append to the
  // original, which the API never parses either.
  readonly resolveSkeletonFields: (bundle: Uint8Array, call: { readonly requested: readonly RequestedField[]; readonly param: string }) => Promise<PDFFieldsAnswer>;
  readonly stampSkeleton: (bundle: Uint8Array, call: { readonly instructions: StampInstructions; readonly param: string }) => Promise<StampedDocument>;
  // A scanned PDF's page count, through the same guard and bounded parse
  // (the intake's upload).
  readonly countScanPages: (bytes: Uint8Array, param: string) => Promise<number>;
  // The result file regenerated from the matched scan pages, when an intake completes.
  readonly buildScanResult: (sources: readonly { readonly kind: ScanKind; readonly bytes: Uint8Array }[], pages: ScanInstructions['pages']) => Promise<Uint8Array>;
};

const TOO_LARGE = Symbol('too-large');

// The body, refused past the cap without reading on.
async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    length += next.value.length;
    if (length > maxBytes) {
      await reader.cancel();
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by fetchAnswer
      throw TOO_LARGE;
    }
    chunks.push(next.value);
  }
  return concatBytes(chunks);
}

async function readBounded(response: Response): Promise<string> {
  return new TextDecoder().decode(await readBoundedBytes(response, MAX_ANSWER_BYTES));
}

type Call = {
  readonly path: string; readonly bytes: Uint8Array | ReadableStream<Uint8Array>; readonly headers: Readonly<Record<string, string>>; readonly param: string; readonly timeoutMs?: number;
};
type Answer = { readonly status: number; readonly body: unknown };

async function sendCall(fetcher: (request: Request) => Promise<Response>, call: Call): Promise<Response> {
  // Node's fetch needs duplex for a streamed body; Workers ignore it.
  const init: RequestInit & { duplex: 'half' } = {
    method: 'POST', headers: { 'content-type': 'application/pdf', ...call.headers }, duplex: 'half',
    body: call.bytes instanceof Uint8Array ? new Uint8Array(call.bytes) : call.bytes, signal: AbortSignal.timeout(call.timeoutMs ?? PDF_WORKER_TIMEOUT_MS),
  };
  return fetcher(new Request(`https://pdf.internal${call.path}`, init));
}

// null when the call failed in any way: thrown, aborted, cut off, too
// large or not JSON.
async function fetchAnswer(fetcher: (request: Request) => Promise<Response>, call: Call): Promise<Answer | null> {
  try {
    const response = await sendCall(fetcher, call);
    const body: unknown = JSON.parse(await readBounded(response));
    return { status: response.status, body };
  } catch {
    return null;
  }
}

const PDF_MAGIC = '%PDF-';

// The stamped PDF, or the refusal as for the other calls. Its bytes are
// read under their own cap and must start as a PDF.
type BinaryAnswer = { readonly type: string; readonly maxBytes: number; readonly accept: (bytes: Uint8Array) => boolean };

async function fetchBinary(fetcher: (request: Request) => Promise<Response>, call: Call, expected: BinaryAnswer): Promise<Uint8Array> {
  return (await fetchBinaryAnswer(fetcher, call, expected)).bytes;
}

// A stamp answer: its bytes, and the page transforms its header carries.
async function fetchStamped(fetcher: (request: Request) => Promise<Response>, call: Call, expected: BinaryAnswer): Promise<StampedDocument> {
  const { bytes, headers } = await fetchBinaryAnswer(fetcher, call, expected);
  let raw: unknown;
  try {
    raw = JSON.parse(headers.get(PDF_MATRICES_HEADER) ?? '');
  } catch {
    return failPDFWorker(call);
  }
  const matrices = stampMatricesSchema.safeParse(raw);
  return matrices.success ? { bytes, matrices: matrices.data } : failPDFWorker(call);
}

async function fetchBinaryAnswer(fetcher: (request: Request) => Promise<Response>, call: Call, expected: BinaryAnswer): Promise<{ readonly bytes: Uint8Array; readonly headers: Headers }> {
  let response: Response;
  try {
    response = await sendCall(fetcher, call);
  } catch {
    return failPDFWorker(call);
  }
  if (response.status !== 200 || response.headers.get('content-type') !== expected.type) {
    const answer = await readJSONAnswer(response);
    return answer === null ? failPDFWorker(call) : refuseOrFail(answer, call);
  }
  try {
    const bytes = await readBoundedBytes(response, expected.maxBytes);
    if (expected.accept(bytes)) return { bytes, headers: response.headers };
  } catch {
    // Cut off or too large: a failure, below.
  }
  return failPDFWorker(call);
}

const STAMPED_ANSWER: BinaryAnswer = {
  type: 'application/pdf', maxBytes: MAX_STAMPED_BYTES, accept: (bytes) => new TextDecoder().decode(bytes.subarray(0, PDF_MAGIC.length)) === PDF_MAGIC,
};
const TAIL_END = '%%EOF\n';
// A tail starts a new line after the original and ends the file.
const TAIL_ANSWER: BinaryAnswer = {
  type: TAIL_TYPE, maxBytes: MAX_TAIL_BYTES, accept: (bytes) => bytes[0] === 0x0a && new TextDecoder().decode(bytes.subarray(bytes.length - TAIL_END.length)) === TAIL_END,
};
const SCAN_RESULT_ANSWER: BinaryAnswer = { ...STAMPED_ANSWER, maxBytes: MAX_SCAN_RESULT_BYTES };
const SURVEY_ANSWER: BinaryAnswer = { type: SURVEY_ANSWER_TYPE, maxBytes: MAX_SURVEY_ANSWER_BYTES, accept: () => true };

function readSurveyAnswer(framed: Uint8Array, call: Call): SurveyAnswer {
  const frame = decodeFrame(framed);
  const parsed = surveyVerdictSchema.safeParse(frame?.json);
  if (frame === null || !parsed.success) return failPDFWorker(call);
  const verdict = parsed.data;
  if (verdict.verdict === 'rewrite') return verdict;
  if (frame.bytes.length === 0) return failPDFWorker(call);
  return { ...verdict, bundle: frame.bytes };
}

async function readJSONAnswer(response: Response): Promise<Answer | null> {
  try {
    return { status: response.status, body: JSON.parse(await readBounded(response)) };
  } catch {
    return null;
  }
}

function refuseOrFail(answer: Answer, call: Call): never {
  if (answer.status >= 400 && answer.status < 500) {
    const refusal = refusalSchema.safeParse(answer.body);
    if (refusal.success) throw createParamError(refusal.data.error, refusal.data.param === PDF_PARAM ? call.param : refusal.data.param);
  }
  return failPDFWorker(call);
}

async function callPDFWorker<T>(fetcher: (request: Request) => Promise<Response>, call: Call, schema: z.ZodType<T>): Promise<T> {
  const answer = await fetchAnswer(fetcher, call);
  if (answer !== null && answer.status === 200) {
    const parsed = schema.safeParse(answer.body);
    if (parsed.success) return parsed.data;
  }
  return answer === null ? failPDFWorker(call) : refuseOrFail(answer, call);
}

// The pdf Worker failed rather than refused: its own logs say why. The
// caller sees the file as unprocessable, which it is, for us.
function failPDFWorker(call: Call): never {
  logEvent({ level: 'error', code: 'ERR_PDF_UNPROCESSABLE', path: call.path });
  throw createParamError('ERR_PDF_UNPROCESSABLE', call.param);
}

type RequestedRect = Extract<RequestedField, { page: number }>;
type RequestedAnchor = Extract<RequestedField, { anchor: string }>;

// The pdf Worker fits a requested rectangle to its page, which moves it by
// at most its 0.01 edge tolerance, then rounds to 0.01.
const RECT_TOLERANCE = 0.02;
const RECT_KEYS = ['x', 'y', 'width', 'height'] as const;

function hasText(field: ResolvedField, expected: { readonly label: string | null; readonly anchorText: string | null }): boolean {
  return field.label === expected.label && field.anchorText === expected.anchorText;
}

function matchesRect(field: ResolvedField, rect: RequestedRect | undefined): boolean {
  if (rect === undefined || field.page !== rect.page || field.kind !== rect.kind) return false;
  return hasText(field, { label: rect.label ?? null, anchorText: null }) && RECT_KEYS.every((key) => Math.abs(field[key] - rect[key]) <= RECT_TOLERANCE);
}

function matchesAnchorOrTag(field: ResolvedField, anchors: readonly RequestedAnchor[]): boolean {
  if (field.source === 'tag') return field.anchorText === null;
  return field.source === 'anchor' && anchors.some((anchor) => field.kind === anchor.kind && hasText(field, { label: anchor.label ?? null, anchorText: anchor.anchor }));
}

function isAppendedAlone({ fields: [first, ...others], inspected }: PDFFieldsAnswer, requested: readonly RequestedField[]): boolean {
  if (first === undefined || others.length > 0 || requested.length > 0) return false;
  const exact = first.kind === APPENDED_FIELD.kind && RECT_KEYS.every((key) => first[key] === APPENDED_FIELD[key]);
  return exact && first.page === inspected.pageCount + 1 && hasText(first, { label: null, anchorText: null });
}

// Every requested anchor is found at least once: the
// pdf Worker refuses one it cannot find, so an answer without it is not
// its answer.
function findsEveryAnchor(fields: readonly ResolvedField[], anchors: readonly RequestedAnchor[]): boolean {
  return anchors.every((anchor) => fields.some((field) => field.source === 'anchor' && field.kind === anchor.kind && hasText(field, { label: anchor.label ?? null, anchorText: anchor.anchor })));
}

// The fields as the API can check them without parsing:
// on the document's pages; each requested rectangle once, in order, as
// asked; anchors and their kind and label as asked, each requested anchor
// at least once; tag boxes only on tags; and the appended page's field
// only alone, with nothing requested, exactly where the pdf Worker puts it.
function checkFieldsAnswer(answer: PDFFieldsAnswer, requested: readonly RequestedField[]): boolean {
  return answer.pushes.length === answer.inspected.pageCount && checkFields(answer, requested);
}

function checkFields(answer: PDFFieldsAnswer, requested: readonly RequestedField[]): boolean {
  const { fields, inspected } = answer;
  if (fields.some((field) => field.source !== 'tag' && field.tagBoxes.length > 0)) return false;
  const [first] = fields;
  if (first?.source === 'appended') return isAppendedAlone(answer, requested);
  const rects = requested.filter((field) => 'page' in field);
  const anchors = requested.filter((field) => 'anchor' in field);
  let nextRect = 0;
  for (const field of fields) {
    if (field.page > inspected.pageCount) return false;
    if (field.source !== 'rect') {
      if (!matchesAnchorOrTag(field, anchors)) return false;
      continue;
    }
    if (!matchesRect(field, rects[nextRect])) return false;
    nextRect += 1;
  }
  return nextRect === rects.length && findsEveryAnchor(fields, anchors);
}

// The fetcher is the service binding's fetch in a Worker, or the pdf app's
// own fetch in tests. The host is never resolved.
export function createPDFWorkerClient(fetcher: (request: Request) => Promise<Response>): PDFWorkerClient {
  return {
    inspectPDF: async (bytes, param) => (await callPDFWorker(fetcher, { path: PDF_WORKER_PATHS.inspect, bytes, headers: {}, param }, inspectAnswerSchema)).inspected,
    resolvePDFFields: async (bytes, { requested, param }) => {
      const call = { path: PDF_WORKER_PATHS.fields, bytes, headers: { [PDF_FIELDS_HEADER]: JSON.stringify(requested) }, param };
      const answer = await callPDFWorker(fetcher, call, fieldsAnswerSchema);
      return checkFieldsAnswer(answer, requested) ? answer : failPDFWorker(call);
    },
    stampPDF: async (bytes, { instructions, pushes, param }) => {
      const headers = { [PDF_STAMP_HEADER]: JSON.stringify(instructions), [PDF_PUSHES_HEADER]: JSON.stringify(pushes) };
      return fetchStamped(fetcher, { path: PDF_WORKER_PATHS.stamp, bytes, headers, param }, STAMPED_ANSWER);
    },
    surveyPDF: async (body, param) => {
      const call = { path: PDF_WORKER_PATHS.survey, bytes: body, headers: {}, param, timeoutMs: PDF_SURVEY_TIMEOUT_MS };
      return readSurveyAnswer(await fetchBinary(fetcher, call, SURVEY_ANSWER), call);
    },
    resolveSkeletonFields: async (bundle, { requested, param }) => {
      const call = { path: PDF_WORKER_PATHS.skeletonFields, bytes: bundle, headers: { [PDF_FIELDS_HEADER]: JSON.stringify(requested) }, param };
      const answer = await callPDFWorker(fetcher, call, fieldsAnswerSchema);
      return checkFieldsAnswer(answer, requested) ? answer : failPDFWorker(call);
    },
    stampSkeleton: async (bundle, { instructions, param }) => fetchStamped(fetcher, {
      path: PDF_WORKER_PATHS.skeletonStamp, bytes: bundle, headers: { [PDF_STAMP_HEADER]: JSON.stringify(instructions) }, param,
    }, TAIL_ANSWER),
    countScanPages: async (bytes, param) => (await callPDFWorker(fetcher, { path: PDF_WORKER_PATHS.scanInspect, bytes, headers: {}, param }, scanAnswerSchema)).pageCount,
    buildScanResult: async (sources, pages) => {
      const body = concatBytes(sources.map((source) => source.bytes));
      const instructions: ScanInstructions = { sources: sources.map((source) => ({ kind: source.kind, length: source.bytes.length })), pages: [...pages] };
      return fetchBinary(fetcher, { path: PDF_WORKER_PATHS.scanResult, bytes: body, headers: { [PDF_SCAN_HEADER]: JSON.stringify(instructions) }, param: PDF_PARAM }, SCAN_RESULT_ANSWER);
    },
  };
}
