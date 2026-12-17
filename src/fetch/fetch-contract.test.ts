// The fetch guard, through file-by-URL on the API: refused URLs are never
// fetched, every redirect hop is checked again, and a body past the cap is
// cut off mid-stream instead of buffered. Webhook URLs use the same check
// at create (webhook-endpoints.test.ts).
import { describe, expect, it } from 'vitest';
import { MAX_PDF_BYTES } from '@/files/files-shared';
import { seedAccount } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode } from '@/test-utils/test-client';
import { makePlainPDF } from '@/test-utils/make-documents';

const app = useTestApp();

const START = 'https://docs.caller-fixture.net/start.pdf';
const REFUSED = [
  ['an http: scheme', 'http://docs.caller-fixture.net/a.pdf'],
  ['a port other than 443', 'https://docs.caller-fixture.net:8443/a.pdf'],
  ['http on port 443', 'http://docs.caller-fixture.net:443/a.pdf'],
  ['an IPv4 literal', 'https://10.0.0.1/a.pdf'],
  ['a short IPv4 spelling', 'https://0x7f.1/a.pdf'],
  ['an IPv6 literal', 'https://[::ffff:10.0.0.1]/a.pdf'],
  ['a single-label host', 'https://fileserver/a.pdf'],
  ['a reserved suffix', 'https://printer.local/a.pdf'],
  ['credentials', 'https://user:secret@docs.caller-fixture.net/a.pdf'],
  ['our own domain', 'https://paperfulpost.com/a.pdf'],
  ['a subdomain of our own domain', 'https://api.paperfulpost.com/a.pdf'],
  ['a configured origin host', 'https://files.paperfulpost.test/a.pdf'],
] as const;

async function postFileURL(url: string) {
  const account = await seedAccount(startScenario(app, 91));
  return createTestClient(app, account.testKey.raw).post('/v1/files', { json: { file: url } });
}

describe('fetch guard', () => {
  it.each(REFUSED)('refuses %s at create, without fetching', async (_name, url) => {
    const response = await postFileURL(url);
    expect([response.status, errorCode(response)]).toEqual([400, 'url_refused']);
    expect(app.fetcher.requests).toEqual([]);
  });

  it.each(REFUSED)('refuses a redirect to %s, without following it', async (_name, url) => {
    app.fetcher.handlers.set(START, () => new Response(null, { status: 302, headers: { location: url } }));
    const response = await postFileURL(START);
    expect([response.status, errorCode(response)]).toEqual([400, 'url_refused']);
    expect(app.fetcher.requests.map((request) => request.url)).toEqual([START]);
  });

  it('follows a redirect to a public https host, with manual redirects', async () => {
    const pdf = makePlainPDF(1);
    app.fetcher.handlers.set(START, () => new Response(null, { status: 301, headers: { location: '/moved.pdf' } }));
    app.fetcher.handlers.set('https://docs.caller-fixture.net/moved.pdf', () => new Response(new Uint8Array(pdf)));
    const response = await postFileURL(START);
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(app.fetcher.requests.map((request) => request.redirect)).toEqual(['manual', 'manual']);
  });

  it('stops after 3 redirects', async () => {
    for (let hop = 0; hop < 4; hop += 1) {
      const from = hop === 0 ? START : `https://docs.caller-fixture.net/${String(hop)}.pdf`;
      app.fetcher.handlers.set(from, () => new Response(null, { status: 302, headers: { location: `/${String(hop + 1)}.pdf` } }));
    }
    const response = await postFileURL(START);
    expect([response.status, errorCode(response)]).toEqual([400, 'url_fetch_failed']);
    expect(app.fetcher.requests).toHaveLength(4);
  });

  it('cuts off a body streaming past the cap without reading the rest', async () => {
    const chunk = new Uint8Array(64 * 1024);
    let pulled = 0;
    let cancelled = false;
    // No Content-Length, and a body that never ends. It starts as a PDF,
    // so the pdf Worker's survey reads on as the bytes stream through.
    const header = new TextEncoder().encode('%PDF-1.7\n');
    app.fetcher.handlers.set(START, () => new Response(new ReadableStream<Uint8Array>({
      pull: (controller) => {
        pulled += 1;
        controller.enqueue(pulled === 1 ? header : chunk);
      },
      cancel: () => {
        cancelled = true;
      },
    })));
    const response = await postFileURL(START);
    expect([response.status, errorCode(response)]).toEqual([400, 'file_too_large']);
    expect(cancelled).toBe(true);
    // Read ahead: one chunk each in the pipeline's stages, and one the
    // upload's regrouping into 64 KB chunks holds (verify-23, V23-4).
    expect(pulled * chunk.length).toBeLessThan(MAX_PDF_BYTES + 5 * chunk.length);
  });
});
