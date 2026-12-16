// The pdf Worker's routes, reached only through a service binding (its
// Wrangler config has no route and workers_dev off). Each route is one
// PDFWorkerClient method in pdf-worker-contract.ts. A refusal answers with
// its code and param; the API puts its own param for the PDF. Unit 3's
// stamping is the third route: it inspects the caller's original again
// through the same bounded loader, reads its text and resolves its fields
// as /fields does, and draws the stamped PDF, in the same isolation
// (Deviations).
import { Hono, type Context } from 'hono';
import { AppError, createAppError, createParamError } from '@/errors/app-error';
import { inspectPDF } from '@/pdf-worker/inspect-pdf';
import {
  PDF_FIELDS_HEADER, PDF_PARAM, PDF_SCAN_HEADER, PDF_STAMP_HEADER, PDF_WORKER_PATHS, readRequestedFieldsHeader, readScanHeader, readStampHeader,
} from '@/pdf-worker/pdf-worker-contract';
import { readPDFLayout } from '@/pdf-worker/read-pdf-layout';
import { resolveSignatureFields } from '@/pdf-worker/resolve-signature-fields';
import { stampPDF } from '@/pdf-worker/stamp-pdf';
import { buildScanResult, type ScanSource } from '@/pdf-worker/build-scan-result';
import { loadScanPDF } from '@/pdf-worker/inspect-pdf';
import { respondToError } from '@/server/http-security';
import { MAX_SCAN_BYTES } from '@/files/files-shared';

async function readPDFBody(c: Context): Promise<Uint8Array> {
  if (c.req.raw.body === null) throw createAppError('ERR_INVALID_REQUEST');
  return new Uint8Array(await c.req.arrayBuffer());
}

// A returned scan's files, read no further than the upload cap allows
// (verify-20, V20-3): a longer body is refused before it is all held.
async function readScanBody(c: Context): Promise<Uint8Array> {
  if (c.req.raw.body === null) throw createAppError('ERR_INVALID_REQUEST');
  if (Number(c.req.header('content-length') ?? 0) > MAX_SCAN_BYTES) throw createParamError('ERR_FILE_TOO_LARGE', PDF_PARAM);
  const reader = c.req.raw.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    length += next.value.length;
    if (length > MAX_SCAN_BYTES) {
      await reader.cancel();
      throw createParamError('ERR_FILE_TOO_LARGE', PDF_PARAM);
    }
    chunks.push(next.value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

// A refusal keeps its param, which names the field it is about; anything
// else is a failure, logged by code.
function respondToPDFError(error: unknown, c: Context): Response {
  if (error instanceof AppError && error.status < 500) return c.json({ error: error.code, param: error.param ?? PDF_PARAM }, 400);
  return respondToError(error, c);
}

async function readCheckedLayout(bytes: Uint8Array) {
  const checked = await inspectPDF(bytes, PDF_PARAM);
  const layout = await readPDFLayout(checked.analysisCopy, PDF_PARAM);
  // pdf-lib counted the pages that are priced; pdfjs must see the same.
  if (layout.pages.length !== checked.inspected.pageCount) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  return { checked, layout };
}

export function createPDFApp() {
  const app = new Hono();
  app.onError((error, c) => respondToPDFError(error, c));
  app.notFound((c) => c.json({ error: 'ERR_NOT_FOUND' }, 404));

  app.post(PDF_WORKER_PATHS.inspect, async (c) => c.json({ inspected: (await inspectPDF(await readPDFBody(c), PDF_PARAM)).inspected }));

  app.post(PDF_WORKER_PATHS.fields, async (c) => {
    const requested = readRequestedFieldsHeader(c.req.header(PDF_FIELDS_HEADER));
    const { checked, layout } = await readCheckedLayout(await readPDFBody(c));
    return c.json({ inspected: checked.inspected, fields: resolveSignatureFields(layout, requested) });
  });

  app.post(PDF_WORKER_PATHS.stamp, async (c) => {
    const instructions = readStampHeader(c.req.header(PDF_STAMP_HEADER));
    const { checked, layout } = await readCheckedLayout(await readPDFBody(c));
    const fields = resolveSignatureFields(layout, instructions.requested);
    let stamped: Uint8Array;
    try {
      stamped = await stampPDF({ checked, layout, fields, instructions });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
    }
    return new Response(new Uint8Array(stamped), { status: 200, headers: { 'content-type': 'application/pdf' } });
  });

  // A returned scan (unit 5p): its page count, then its result file.
  app.post(PDF_WORKER_PATHS.scanInspect, async (c) => c.json({ pageCount: (await loadScanPDF(await readPDFBody(c), PDF_PARAM)).getPageCount() }));

  app.post(PDF_WORKER_PATHS.scanResult, async (c) => {
    const instructions = readScanHeader(c.req.header(PDF_SCAN_HEADER));
    const body = await readScanBody(c);
    if (body.length !== instructions.sources.reduce((sum, source) => sum + source.length, 0)) throw createAppError('ERR_INVALID_REQUEST');
    let offset = 0;
    const sources: ScanSource[] = instructions.sources.map((source) => {
      const bytes = body.subarray(offset, offset + source.length);
      offset += source.length;
      return { kind: source.kind, bytes };
    });
    let result: Uint8Array;
    try {
      result = await buildScanResult(sources, instructions.pages);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
    }
    return new Response(new Uint8Array(result), { status: 200, headers: { 'content-type': 'application/pdf' } });
  });

  return app;
}
