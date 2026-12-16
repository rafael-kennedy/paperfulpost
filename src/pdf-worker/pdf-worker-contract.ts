// The one door to the pdf Worker (plan 0002, Deviations, "PDF analysis in
// its own Worker"). Every read of a caller's PDF (the inflate guard, the
// bounded parse, the analysis copy, pdfjs's text and the signature fields
// placed on it) runs there, in an isolate no API request shares, reached
// only through a service binding: it has no route and no workers.dev URL.
// Five review rounds each found another input that made pdf-lib or pdfjs
// cost more than we had modelled; the caps stay, and this is the backstop
// for what they still miss. If the pdf Worker refuses the file or a field,
// the caller gets that code; if it throws, passes its CPU or memory limit,
// dies or answers with anything unexpected, the caller gets
// pdf_unprocessable, before anything is stored or charged. The API trusts
// the answer only as far as it must (verify-11): the page count of a new
// file, which only parsing finds, and the places of fields, each checked
// against the pages and the request; it hashes and measures the bytes it
// stores itself.
import { z } from 'zod';
import { createAppError, createParamError } from '@/errors/app-error';
import { MAX_PDF_PAGES } from '@/files/files-shared';
import { SIGNATURE_FIELD_KINDS, SIGNATURE_FIELD_SOURCES } from '@/requests/requests-shared';
import { logEvent } from '@/server/log-event';

export const PDF_WORKER_PATHS = { inspect: '/inspect', fields: '/fields' } as const;
// The signature fields asked for travel as JSON in one header, beside the
// PDF as the body.
export const PDF_FIELDS_HEADER = 'x-pdf-fields';
// The param the pdf Worker names for an error about the PDF itself; the
// caller puts its own in its place.
export const PDF_PARAM = 'file';

// The codes the pdf Worker refuses with. Field errors name their own
// signature_fields param.
const PDF_REFUSAL_CODES = [
  'ERR_FILE_TOO_LARGE', 'ERR_FILE_NOT_PDF', 'ERR_PDF_ENCRYPTED', 'ERR_PDF_TOO_MANY_PAGES', 'ERR_PDF_UNPROCESSABLE', 'ERR_INVALID_REQUEST', 'ERR_SIGNATURE_FIELD_NOT_FOUND',
] as const;
const refusalSchema = z.object({ error: z.enum(PDF_REFUSAL_CODES), param: z.string().regex(/^(?:file|signature_fields(?:\.\d{1,2}(?:\.[a-z_]{1,16})?)?)$/u) });

// An answer is a few kilobytes: at most 100 fields.
const MAX_ANSWER_BYTES = 1024 * 1024;
// Wall time the API waits. The pdf Worker's own CPU limit ends a costly
// parse sooner; this ends a call that hangs for any other reason.
const PDF_WORKER_TIMEOUT_MS = 60_000;

// Only what parsing finds. The API computes the hash and size of the
// bytes it stores itself (verify-11, V11-1).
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
  // which unit 3 whites out.
  tagBoxes: z.array(rectSchema).max(200),
});
export type ResolvedField = z.infer<typeof resolvedFieldSchema>;

const inspectAnswerSchema = z.object({ inspected: inspectedPDFSchema });
const fieldsAnswerSchema = z.object({ inspected: inspectedPDFSchema, fields: z.array(resolvedFieldSchema).min(1).max(100) });
export type PDFFieldsAnswer = z.infer<typeof fieldsAnswerSchema>;

// The appended signature page's one field (unit 2b), on US Letter. It is
// here so the API can require exactly this rectangle and kind (verify-12,
// V12-1).
export const APPENDED_FIELD = { x: 72, y: 576, width: 288, height: 72, kind: 'sign' } as const;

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

export type PDFWorkerClient = {
  // The checks before a PDF is stored or charged: a PDF, within the caps,
  // not encrypted, and readable by the analysis in bounded time.
  readonly inspectPDF: (bytes: Uint8Array, param: string) => Promise<InspectedPDF>;
  // The same, then the signature fields: the text tags found and the
  // fields asked for, placed on the pages pdfjs read from the analysis
  // copy, or the appended page's field when there are none.
  readonly resolvePDFFields: (bytes: Uint8Array, call: { readonly requested: readonly RequestedField[]; readonly param: string }) => Promise<PDFFieldsAnswer>;
};

const TOO_LARGE = Symbol('too-large');

// The body, refused past the cap without reading on.
async function readBounded(response: Response): Promise<string> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let length = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    length += next.value.length;
    if (length > MAX_ANSWER_BYTES) {
      await reader.cancel();
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by fetchAnswer
      throw TOO_LARGE;
    }
    text += decoder.decode(next.value, { stream: true });
  }
  return text + decoder.decode();
}

type Call = { readonly path: string; readonly bytes: Uint8Array; readonly headers: Readonly<Record<string, string>>; readonly param: string };
type Answer = { readonly status: number; readonly body: unknown };

// null when the call failed in any way: thrown, aborted, cut off, too
// large or not JSON.
async function fetchAnswer(fetcher: (request: Request) => Promise<Response>, call: Call): Promise<Answer | null> {
  try {
    const response = await fetcher(new Request(`https://pdf.internal${call.path}`, {
      method: 'POST', headers: { 'content-type': 'application/pdf', ...call.headers }, body: new Uint8Array(call.bytes), signal: AbortSignal.timeout(PDF_WORKER_TIMEOUT_MS),
    }));
    const body: unknown = JSON.parse(await readBounded(response));
    return { status: response.status, body };
  } catch {
    return null;
  }
}

async function callPDFWorker<T>(fetcher: (request: Request) => Promise<Response>, call: Call, schema: z.ZodType<T>): Promise<T> {
  const answer = await fetchAnswer(fetcher, call);
  if (answer !== null && answer.status === 200) {
    const parsed = schema.safeParse(answer.body);
    if (parsed.success) return parsed.data;
  }
  if (answer !== null && answer.status >= 400 && answer.status < 500) {
    const refusal = refusalSchema.safeParse(answer.body);
    if (refusal.success) throw createParamError(refusal.data.error, refusal.data.param === PDF_PARAM ? call.param : refusal.data.param);
  }
  return failPDFWorker(call);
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

// Every requested anchor is found at least once (verify-12, V12-2): the
// pdf Worker refuses one it cannot find, so an answer without it is not
// its answer.
function findsEveryAnchor(fields: readonly ResolvedField[], anchors: readonly RequestedAnchor[]): boolean {
  return anchors.every((anchor) => fields.some((field) => field.source === 'anchor' && field.kind === anchor.kind && hasText(field, { label: anchor.label ?? null, anchorText: anchor.anchor })));
}

// The fields as the API can check them without parsing (verify-11, V11-2):
// on the document's pages; each requested rectangle once, in order, as
// asked; anchors and their kind and label as asked, each requested anchor
// at least once; tag boxes only on tags; and the appended page's field
// only alone, with nothing requested, exactly where the pdf Worker puts it.
function checkFieldsAnswer(answer: PDFFieldsAnswer, requested: readonly RequestedField[]): boolean {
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
  };
}
