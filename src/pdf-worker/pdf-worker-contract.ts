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
// pdf_unprocessable, before anything is stored or charged.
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

const inspectedPDFSchema = z.object({ pageCount: z.number().int().min(1).max(MAX_PDF_PAGES), sha256: z.string().regex(/^[0-9a-f]{64}$/u), byteSize: z.number().int().min(1) });
export type InspectedPDF = z.infer<typeof inspectedPDFSchema>;

// A field as the API validated it from signature_fields (defaults
// applied): a rectangle on a displayed page, or anchor text to find.
const requestedFieldSchema = z.union([
  z.object({ page: z.number().int(), x: z.number(), y: z.number(), width: z.number(), height: z.number(), kind: z.enum(SIGNATURE_FIELD_KINDS), label: z.string().max(100).optional() }),
  z.object({ anchor: z.string().max(200), offset_x: z.number(), offset_y: z.number(), kind: z.enum(SIGNATURE_FIELD_KINDS), label: z.string().max(100).optional() }),
]);
const requestedFieldsSchema = z.array(requestedFieldSchema).max(20);
export type RequestedField = z.infer<typeof requestedFieldSchema>;

const rectSchema = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });
const resolvedFieldSchema = rectSchema.extend({
  source: z.enum(SIGNATURE_FIELD_SOURCES),
  kind: z.enum(SIGNATURE_FIELD_KINDS),
  label: z.string().nullable(),
  anchorText: z.string().nullable(),
  page: z.number().int().min(1),
  // The displayed boxes of the tag text itself, one per line it spans,
  // which unit 3 whites out.
  tagBoxes: z.array(rectSchema).max(200),
});
export type ResolvedField = z.infer<typeof resolvedFieldSchema>;

const inspectAnswerSchema = z.object({ inspected: inspectedPDFSchema });
const fieldsAnswerSchema = z.object({ inspected: inspectedPDFSchema, fields: z.array(resolvedFieldSchema).min(1).max(100) });
export type PDFFieldsAnswer = z.infer<typeof fieldsAnswerSchema>;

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
  // The pdf Worker failed rather than refused: its own logs say why. The
  // caller sees the file as unprocessable, which it is, for us.
  logEvent({ level: 'error', code: 'ERR_PDF_UNPROCESSABLE', path: call.path });
  throw createParamError('ERR_PDF_UNPROCESSABLE', call.param);
}

// The fetcher is the service binding's fetch in a Worker, or the pdf app's
// own fetch in tests. The host is never resolved.
export function createPDFWorkerClient(fetcher: (request: Request) => Promise<Response>): PDFWorkerClient {
  return {
    inspectPDF: async (bytes, param) => (await callPDFWorker(fetcher, { path: PDF_WORKER_PATHS.inspect, bytes, headers: {}, param }, inspectAnswerSchema)).inspected,
    resolvePDFFields: async (bytes, { requested, param }) => callPDFWorker(fetcher, {
      path: PDF_WORKER_PATHS.fields, bytes, headers: { [PDF_FIELDS_HEADER]: JSON.stringify(requested) }, param,
    }, fieldsAnswerSchema),
  };
}
