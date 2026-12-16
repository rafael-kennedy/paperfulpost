// The pdf Worker: no route, workers_dev off, reached only by service
// binding (workers/pdf/wrangler.jsonc). It holds no secrets and no
// bindings; it only reads the PDFs it is sent, and its fetch is disabled
// before anything else loads (disable-egress.ts).
import '@/pdf-worker/disable-egress';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';

const pdfApp = createPDFApp();

// Rule 5 waiver: Workers require a default export.
export default {
  fetch: async (request: Request): Promise<Response> => pdfApp.fetch(request),
};
