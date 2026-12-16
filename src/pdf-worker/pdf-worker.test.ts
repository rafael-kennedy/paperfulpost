// The pdf Worker sends nothing out (verify-11, V11-5): loading its entry
// module disables fetch, and it still analyses a PDF without it.
import { describe, expect, it } from 'vitest';
import pdfWorker from '@/pdf-worker/pdf-worker';
import { makePlainPDF } from '@/test-utils/make-documents';

// Read as the module loads, before the test setup replaces fetch with its
// own network block.
const fetchOnLoad = globalThis.fetch;

describe('pdf Worker egress', () => {
  it('has fetch disabled once its entry module loads, and still inspects a PDF', async () => {
    expect(() => fetchOnLoad('https://example.com/collect')).toThrow('The pdf Worker makes no outbound requests.');
    const response = await pdfWorker.fetch(new Request('https://pdf.internal/inspect', { method: 'POST', body: new Uint8Array(makePlainPDF(2)) }));
    expect([response.status, await response.json()]).toEqual([200, { inspected: { pageCount: 2 } }]);
  });
});
