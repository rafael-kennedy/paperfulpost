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
  decodeSkeletonBundle, PDF_FIELDS_HEADER, PDF_PARAM, PDF_PUSHES_HEADER, PDF_SCAN_HEADER, PDF_STAMP_HEADER, PDF_WORKER_PATHS, readPushesHeader, readRequestedFieldsHeader,
  readScanHeader, readStampHeader,
  SURVEY_ANSWER_TYPE, TAIL_TYPE,
} from '@/pdf-worker/pdf-worker-contract';
import { readPDFLayout } from '@/pdf-worker/read-pdf-layout';
import { resolveSignatureFields } from '@/pdf-worker/resolve-signature-fields';
import { stampIncremental } from '@/pdf-worker/stamp-incremental';
import { readRewritePushes, stampPDF } from '@/pdf-worker/stamp-pdf';
import { surveyPDF } from '@/pdf-worker/survey-pdf';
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

// A drawing failure that is not a refusal is the file's, for us.
async function drawOrRefuse(draw: () => Promise<Uint8Array>): Promise<Uint8Array> {
  try {
    return await draw();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  }
}

function respondBinary(bytes: Uint8Array, type: string): Response {
  return new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': type } });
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

  // A file admitted here is stamped by the full rewrite, which needs the
  // states pdf.js pops past each page's form (stamp-pdf.ts), and none is
  // stamped that pdf.js would not draw its stamp on: refused here first,
  // at upload (verify-25, V25-2, V25-4), and again at /fields, whose
  // answer carries the pushes /stamp draws with (verify-26, V26-3).
  app.post(PDF_WORKER_PATHS.inspect, async (c) => {
    const checked = await inspectPDF(await readPDFBody(c), PDF_PARAM);
    await readRewritePushes(checked);
    return c.json({ inspected: checked.inspected });
  });

  app.post(PDF_WORKER_PATHS.fields, async (c) => {
    const requested = readRequestedFieldsHeader(c.req.header(PDF_FIELDS_HEADER));
    const { checked, layout } = await readCheckedLayout(await readPDFBody(c));
    const pushes = await readRewritePushes(checked);
    return c.json({ inspected: checked.inspected, fields: resolveSignatureFields(layout, requested), pushes });
  });

  app.post(PDF_WORKER_PATHS.stamp, async (c) => {
    const instructions = readStampHeader(c.req.header(PDF_STAMP_HEADER));
    const pushes = readPushesHeader(c.req.header(PDF_PUSHES_HEADER));
    const { checked, layout } = await readCheckedLayout(await readPDFBody(c));
    const fields = resolveSignatureFields(layout, instructions.requested);
    return respondBinary(await drawOrRefuse(async () => stampPDF({ checked, layout, fields, instructions }, pushes)), 'application/pdf');
  });

  // Plan 0002, Revision: streaming upload and incremental stamping. The
  // survey reads the upload as it streams; the skeleton routes read the
  // bundle the survey made, never the caller's original.
  app.post(PDF_WORKER_PATHS.survey, async (c) => {
    if (c.req.raw.body === null) throw createAppError('ERR_INVALID_REQUEST');
    return respondBinary(await surveyPDF(c.req.raw.body), SURVEY_ANSWER_TYPE);
  });

  app.post(PDF_WORKER_PATHS.skeletonFields, async (c) => {
    const requested = readRequestedFieldsHeader(c.req.header(PDF_FIELDS_HEADER));
    const { pageMap, skeleton } = decodeSkeletonBundle(await readPDFBody(c));
    const { checked, layout } = await readCheckedLayout(skeleton);
    // The tail pushes what the bundle holds; answered as /fields does.
    return c.json({ inspected: checked.inspected, fields: resolveSignatureFields(layout, requested), pushes: pageMap.pages.map((page) => page.surplus) });
  });

  app.post(PDF_WORKER_PATHS.skeletonStamp, async (c) => {
    const instructions = readStampHeader(c.req.header(PDF_STAMP_HEADER));
    const { pageMap, skeleton } = decodeSkeletonBundle(await readPDFBody(c));
    const { checked, layout } = await readCheckedLayout(skeleton);
    const fields = resolveSignatureFields(layout, instructions.requested);
    return respondBinary(await drawOrRefuse(async () => stampIncremental({ checked, layout, fields, instructions, pageMap })), TAIL_TYPE);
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
