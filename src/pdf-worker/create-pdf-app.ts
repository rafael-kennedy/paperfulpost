// The pdf Worker's routes, reached only through a service binding (its
// Wrangler config has no route and workers_dev off). Each route is one
// PDFWorkerClient method in pdf-worker-contract.ts. A refusal answers with
// its code and param; the API puts its own param for the PDF. Unit 3's
// stamping joins here as another route, so it loads the caller's original
// through the same bounded loader and runs in the same isolation
// (Deviations).
import { Hono, type Context } from 'hono';
import { AppError, createAppError, createParamError } from '@/errors/app-error';
import { inspectPDF } from '@/pdf-worker/inspect-pdf';
import { PDF_FIELDS_HEADER, PDF_PARAM, PDF_WORKER_PATHS, readRequestedFieldsHeader } from '@/pdf-worker/pdf-worker-contract';
import { readPDFLayout } from '@/pdf-worker/read-pdf-layout';
import { resolveSignatureFields } from '@/pdf-worker/resolve-signature-fields';
import { respondToError } from '@/server/http-security';

async function readPDFBody(c: Context): Promise<Uint8Array> {
  if (c.req.raw.body === null) throw createAppError('ERR_INVALID_REQUEST');
  return new Uint8Array(await c.req.arrayBuffer());
}

// A refusal keeps its param, which names the field it is about; anything
// else is a failure, logged by code.
function respondToPDFError(error: unknown, c: Context): Response {
  if (error instanceof AppError && error.status < 500) return c.json({ error: error.code, param: error.param ?? PDF_PARAM }, 400);
  return respondToError(error, c);
}

export function createPDFApp() {
  const app = new Hono();
  app.onError((error, c) => respondToPDFError(error, c));
  app.notFound((c) => c.json({ error: 'ERR_NOT_FOUND' }, 404));

  app.post(PDF_WORKER_PATHS.inspect, async (c) => c.json({ inspected: (await inspectPDF(await readPDFBody(c), PDF_PARAM)).inspected }));

  app.post(PDF_WORKER_PATHS.fields, async (c) => {
    const requested = readRequestedFieldsHeader(c.req.header(PDF_FIELDS_HEADER));
    const checked = await inspectPDF(await readPDFBody(c), PDF_PARAM);
    const layout = await readPDFLayout(checked.analysisCopy, PDF_PARAM);
    // pdf-lib counted the pages that are priced; pdfjs must see the same.
    if (layout.pages.length !== checked.inspected.pageCount) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
    return c.json({ inspected: checked.inspected, fields: resolveSignatureFields(layout, requested) });
  });

  return app;
}
