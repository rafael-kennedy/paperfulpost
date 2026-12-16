// The unauthenticated routes' alarms (plan 0002, Tests, "Unauthenticated
// routes" and "Embedding and settings"): a link serves its own request only
// and stops on the next call after it is revoked, cookie, bearer, pdf_url
// or download link; the session cookie's attributes; the 5-minute download
// link; frame-ancestors from the request's mode's stored origins only,
// found by the link ID and never by the request ID; and no token in a log.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { decodeBase64URL, encodeBase64URL } from '@/crypto/crypto-contract';
import { seedAccount, seedPriceList, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { selectMessageOrigin, signerDataSchema, signerDownloadSchema } from '@/signer/signer-shared';
import { decodePageQRCodes, readPageContents } from '@/test-utils/read-stamped-pdf';
import { startScenario } from '@/test-utils/scenario';
import { TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type TestClient } from '@/test-utils/test-client';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';

const app = useTestApp();

// link: the signer URL's path ID.
type Created = { readonly id: string; readonly token: string; readonly link: string; readonly pdfPath: string };

async function arrange(seed: number): Promise<{ account: SeededAccount; client: TestClient }> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  return { account, client: createTestClient(app, account.testKey.raw) };
}

function readLinks(body: Record<string, unknown>): Created {
  const signerURL = new URL(String(body['signer_url']));
  const token = new URLSearchParams(signerURL.hash.slice(1)).get('token') ?? '';
  return { id: String(body['id']), token, link: signerURL.pathname.replace(/^\/signer\//u, ''), pdfPath: new URL(String(body['pdf_url'])).pathname };
}

async function create(client: TestClient, pages = 2): Promise<Created> {
  const form = new FormData();
  form.set('file', pdfBlob(makePlainPDF(pages)));
  form.set('signer[name]', 'Test Signer');
  const response = await client.post('/v1/signature_requests', { form });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return readLinks(response.body);
}

type SignerKeys = Pick<Created, 'token' | 'link'>;

async function callSigner(path: string, init: { method?: string; cookie?: string; bearer?: SignerKeys; json?: unknown; origin?: string } = {}): Promise<Response> {
  const headers = new Headers();
  if (init.cookie !== undefined) headers.set('cookie', init.cookie);
  if (init.bearer !== undefined) {
    headers.set('authorization', `Bearer ${init.bearer.token}`);
    headers.set('paperful-signer-link', init.bearer.link);
  }
  if (init.json !== undefined) {
    headers.set('content-type', 'application/json');
    headers.set('origin', init.origin ?? TEST_ORIGINS.app);
  }
  return app.api.request(`${TEST_ORIGINS.app}${path}`, { method: init.method ?? 'GET', headers, body: init.json === undefined ? null : JSON.stringify(init.json) });
}

// Posts the token and link ID as the page does and returns the Set-Cookie
// header.
async function openSession(keys: SignerKeys): Promise<string> {
  const response = await callSigner('/signer/session', { method: 'POST', json: { token: keys.token, link: keys.link } });
  expect(response.status).toBe(204);
  return response.headers.get('set-cookie') ?? '';
}

function cookieValue(setCookie: string): string {
  return setCookie.split(';')[0] ?? '';
}

async function fetchFile(path: string): Promise<Response> {
  return app.files.request(`${TEST_ORIGINS.files}${path}`);
}

// A 5-minute download link, minted as the page does.
async function mintDownloadPath(keys: SignerKeys): Promise<string> {
  const response = await callSigner('/signer/download', { method: 'POST', bearer: keys, json: {} });
  expect(response.status).toBe(200);
  const url = new URL(signerDownloadSchema.parse(await response.json()).url);
  expect(url.origin).toBe(TEST_ORIGINS.files);
  return url.pathname;
}

// Status of every door a signer link opens: the page's data by cookie and
// by bearer token, pdf_url, and a download link minted under it.
async function readDoors(created: Created, cookie: string, downloadPath: string): Promise<number[]> {
  return [
    (await callSigner('/signer/data', { cookie })).status,
    (await callSigner('/signer/data', { bearer: created })).status,
    (await fetchFile(created.pdfPath)).status,
    (await fetchFile(downloadPath)).status,
  ];
}

describe('signer links', () => {
  it('opens a session whose cookie is HttpOnly, Secure, SameSite=Strict, Path=/signer and 30 minutes long', async () => {
    const { client } = await arrange(301);
    const created = await create(client);
    const setCookie = await openSession(created);
    expect(setCookie.split('; ').slice(1).sort()).toEqual(['HttpOnly', 'Max-Age=1800', 'Path=/signer', 'SameSite=Strict', 'Secure']);
    const signerData = signerDataSchema.parse(await (await callSigner('/signer/data', { cookie: cookieValue(setCookie) })).json());
    expect([signerData.page_count, signerData.test_mode]).toEqual([2, true]);
    // A cookie whose signature does not match is no session.
    expect((await callSigner('/signer/data', { cookie: `${cookieValue(setCookie)}x` })).status).toBe(404);
    // Thirty minutes later the cookie is refused, though the link is live.
    app.clock.advance(30 * 60 * 1000);
    expect((await callSigner('/signer/data', { cookie: cookieValue(setCookie) })).status).toBe(404);
    expect((await callSigner('/signer/data', { bearer: created })).status).toBe(200);
  });

  it('answers 404 for an unknown token, and serves each request\'s own PDF and data only', async () => {
    const { client } = await arrange(302);
    const first = await create(client, 2);
    const second = await create(client, 3);
    expect((await callSigner('/signer/session', { method: 'POST', json: { token: 'x'.repeat(43), link: first.link } })).status).toBe(404);
    expect((await callSigner('/signer/data', { bearer: { token: 'x'.repeat(43), link: first.link } })).status).toBe(404);
    // A token and a link ID of two different requests open neither
    // (verify-13, V13-3), nor does a token without its link ID.
    expect((await callSigner('/signer/session', { method: 'POST', json: { token: first.token, link: second.link } })).status).toBe(404);
    expect((await callSigner('/signer/data', { bearer: { token: first.token, link: second.link } })).status).toBe(404);
    expect((await callSigner('/signer/data', { bearer: { token: first.token, link: '' } })).status).toBe(404);
    expect((await fetchFile(`/p/${'x'.repeat(43)}.pdf`)).status).toBe(404);
    // The signer token is not a PDF token, nor the reverse.
    expect((await fetchFile(`/p/${first.token}.pdf`)).status).toBe(404);
    for (const [created, pages] of [[first, 2], [second, 3]] as const) {
      const signerData = signerDataSchema.parse(await (await callSigner('/signer/data', { bearer: created })).json());
      expect(signerData.page_count).toBe(pages);
      // The served PDF is the caller's original, unchanged, with the tail
      // after it (plan 0002, Revision: streaming upload and incremental
      // stamping); its QR codes are this request's page codes.
      const served = new Uint8Array(await (await fetchFile(created.pdfPath)).arrayBuffer());
      const original = makePlainPDF(pages);
      expect(served.subarray(0, original.length)).toEqual(original);
      const document = await PDFDocument.load(served);
      const codes = await Promise.all(document.getPages().slice(1).map(async (page) => (await decodePageQRCodes(readPageContents(document, page))).texts[0] ?? ''));
      const hmacs = await Promise.all(codes.map(async (text) => app.hashLinkToken(text.slice(2))));
      const rows = await app.sql<{ request_id: string }>('select request_id from page_codes where code_hmac = any($1)', [hmacs]);
      expect(rows.map((row) => row.request_id)).toEqual(hmacs.map(() => created.id));
    }
  });

  const revocations: [string, (client: TestClient, created: Created) => Promise<void>][] = [
    ['signer_link', async (client, created) => {
      const rotated = await client.post(`/v1/signature_requests/${created.id}/signer_link`);
      expect(rotated.status).toBe(200);
      // The new links work; only the old ones stop.
      const fresh = readLinks({ ...rotated.body, id: created.id });
      expect(fresh.link).not.toBe(created.link);
      expect(await readDoors(fresh, cookieValue(await openSession(fresh)), await mintDownloadPath(fresh))).toEqual([200, 200, 200, 200]);
    }],
    ['cancel', async (client, created) => {
      expect((await client.post(`/v1/signature_requests/${created.id}/cancel`)).status).toBe(200);
    }],
    // delete_data needs a closed request, so it follows a cancel here;
    // signer-functions.test.ts checks deleted data alone.
    ['cancel and delete_data', async (client, created) => {
      expect((await client.post(`/v1/signature_requests/${created.id}/cancel`)).status).toBe(200);
      expect((await client.post(`/v1/signature_requests/${created.id}/delete_data`)).status).toBe(200);
    }],
    ['test-mode expiry after 24 hours', async () => {
      app.clock.advance(24 * 60 * 60 * 1000 + 1);
    }],
    // The advance helper reaches completed through the shared transition.
    ['completion', async (client, created) => {
      expect((await client.post(`/v1/test_helpers/signature_requests/${created.id}/advance`, { json: { status: 'completed' } })).status).toBe(200);
    }],
  ];

  it.each(revocations)('stops every old door after %s, on the next call', async (name, revoke) => {
    const { client } = await arrange(303);
    const created = await create(client);
    // A fresh cookie each call, so the 30-minute cookie life is not what
    // ends it after the 24-hour step.
    const cookie = cookieValue(await openSession(created));
    const downloadPath = await mintDownloadPath(created);
    expect(await readDoors(created, cookie, downloadPath)).toEqual([200, 200, 200, 200]);
    await revoke(client, created);
    // The download link is still inside its 5 minutes, except after the
    // 24-hour step, where its expiry makes it 403 before any lookup.
    const download = name.startsWith('test-mode') ? 403 : 404;
    expect(await readDoors(created, cookie, downloadPath)).toEqual([404, 404, 404, download]);
    expect((await callSigner('/signer/session', { method: 'POST', json: { token: created.token, link: created.link } })).status).toBe(404);
  });

  it('keeps test-mode links 24 hours from create, however often they are rotated (decision A4)', async () => {
    const { client } = await arrange(305);
    const created = await create(client);
    app.clock.advance(23 * 60 * 60 * 1000);
    const rotated = await client.post(`/v1/signature_requests/${created.id}/signer_link`);
    expect(rotated.status).toBe(200);
    const fresh = readLinks({ ...rotated.body, id: created.id });
    expect(await readDoors(fresh, cookieValue(await openSession(fresh)), await mintDownloadPath(fresh))).toEqual([200, 200, 200, 200]);
    // One hour after create plus a second, the rotated links are dead too,
    // and a further rotation is refused.
    app.clock.advance(60 * 60 * 1000 + 1000);
    expect((await callSigner('/signer/data', { bearer: fresh })).status).toBe(404);
    expect((await fetchFile(fresh.pdfPath)).status).toBe(404);
    const again = await client.post(`/v1/signature_requests/${created.id}/signer_link`);
    expect([again.status, errorCode(again)]).toEqual([409, 'links_unavailable']);
  });

  it('refuses a session or download posted from another origin or not as JSON', async () => {
    const { client } = await arrange(304);
    const created = await create(client);
    expect((await callSigner('/signer/session', { method: 'POST', json: { token: created.token, link: created.link }, origin: 'https://elsewhere.caller-fixture.net' })).status).toBe(403);
    expect((await callSigner('/signer/download', { method: 'POST', bearer: created, json: {}, origin: 'https://elsewhere.caller-fixture.net' })).status).toBe(403);
  });
});

describe('download links', () => {
  async function createLink(client: TestClient): Promise<{ created: Created; path: string }> {
    const created = await create(client);
    return { created, path: await mintDownloadPath(created) };
  }

  it('serves the stamped PDF as an attachment that only the signer page\'s origin may read', async () => {
    const { path } = await createLink((await arrange(311)).client);
    const response = await fetchFile(path);
    expect([response.status, response.headers.get('content-type'), response.headers.get('content-disposition'), response.headers.get('access-control-allow-origin')])
      .toEqual([200, 'application/pdf', 'attachment; filename="document.pdf"', TEST_ORIGINS.app]);
    expect(new TextDecoder().decode((await response.arrayBuffer()).slice(0, 5))).toBe('%PDF-');
  });

  it('returns 403 for a changed signature, a changed object key or a past expiry, and 404 once the request is canceled', async () => {
    const { client } = await arrange(312);
    const { created, path } = await createLink(client);
    const [payload = '', signature = ''] = path.slice('/d/'.length).split('.');
    // The first character: the last one carries padding bits a decoder ignores.
    const flipped = `${signature.startsWith('A') ? 'B' : 'A'}${signature.slice(1)}`;
    expect((await fetchFile(`/d/${payload}.${flipped}`)).status).toBe(403);
    const fields = JSON.parse(new TextDecoder().decode(decodeBase64URL(payload))) as Record<string, unknown>;
    const otherKey = encodeBase64URL(new TextEncoder().encode(JSON.stringify({ ...fields, k: String(fields['k']).replace(/stamped$/u, 'original') })));
    expect((await fetchFile(`/d/${otherKey}.${signature}`)).status).toBe(403);
    expect((await fetchFile(path)).status).toBe(200);
    // Revocation holds inside the link's 5 minutes.
    expect((await client.post(`/v1/signature_requests/${created.id}/cancel`)).status).toBe(200);
    expect((await fetchFile(path)).status).toBe(404);
    const late = await createLink(client);
    app.clock.advance(5 * 60 * 1000);
    expect((await fetchFile(late.path)).status).toBe(403);
  });
});

describe('embedding', () => {
  async function addOrigin(accountID: string, mode: 'test' | 'live', origin: string): Promise<void> {
    const outcome = await app.callAs({ role: 'pfp_admin_dev_login', commit: true, text: 'select admin_add_embed_origin($1, $2, $3)', params: [accountID, mode, origin] });
    expect(outcome.code).toBeNull();
  }

  async function readFrameAncestors(link: string): Promise<string> {
    const response = await callSigner(`/signer/${link}`);
    expect(response.status).toBe(200);
    return /frame-ancestors ([^;]+)/u.exec(response.headers.get('content-security-policy') ?? '')?.[1] ?? '';
  }

  it('builds frame-ancestors from exactly the request\'s mode\'s stored origins, and \'none\' without any or once revoked', async () => {
    const { account, client } = await arrange(321);
    const created = await create(client);
    expect(await readFrameAncestors(created.link)).toBe('\'none\'');
    await addOrigin(account.accountID, 'test', 'https://b.caller-fixture.net');
    await addOrigin(account.accountID, 'test', 'http://localhost:5173');
    await addOrigin(account.accountID, 'live', 'https://live.caller-fixture.net');
    expect(await readFrameAncestors(created.link)).toBe('http://localhost:5173 https://b.caller-fixture.net');
    // Another account's origins never reach this request's page.
    const other = await seedAccount(startScenario(app, 322));
    await addOrigin(other.accountID, 'test', 'https://other.caller-fixture.net');
    expect(await readFrameAncestors(created.link)).toBe('http://localhost:5173 https://b.caller-fixture.net');
    // The request ID is no signer page (verify-13, V13-3): it answers the
    // same 404 as any other path, with no frame origins.
    const byRequestID = await callSigner(`/signer/${created.id}`);
    expect([byRequestID.status, /frame-ancestors ([^;]+)/u.exec(byRequestID.headers.get('content-security-policy') ?? '')?.[1]]).toEqual([404, '\'none\'']);
    // A rotated link ID shows nothing; the new one shows the origins.
    const rotated = await client.post(`/v1/signature_requests/${created.id}/signer_link`);
    const fresh = readLinks({ ...rotated.body, id: created.id });
    expect(await readFrameAncestors(created.link)).toBe('\'none\'');
    expect(await readFrameAncestors(fresh.link)).toBe('http://localhost:5173 https://b.caller-fixture.net');
    expect((await client.post(`/v1/signature_requests/${created.id}/cancel`)).status).toBe(200);
    expect(await readFrameAncestors(fresh.link)).toBe('\'none\'');
    expect(await readFrameAncestors('A'.repeat(22))).toBe('\'none\'');
  });

  it('lets the signer page fetch from the files origin and nowhere else', async () => {
    const { client } = await arrange(324);
    const created = await create(client);
    const response = await callSigner(`/signer/${created.link}`);
    expect(/connect-src ([^;]+)/u.exec(response.headers.get('content-security-policy') ?? '')?.[1]).toBe(`'self' ${TEST_ORIGINS.files}`);
  });

  it('posts messages only to a claimed origin in the stored set, and only when framed', () => {
    const stored = ['http://localhost:5173', 'https://b.caller-fixture.net'];
    expect(selectMessageOrigin('https://b.caller-fixture.net', stored, true)).toBe('https://b.caller-fixture.net');
    expect(selectMessageOrigin('https://elsewhere.caller-fixture.net', stored, true)).toBeNull();
    expect(selectMessageOrigin('*', stored, true)).toBeNull();
    expect(selectMessageOrigin(null, stored, true)).toBeNull();
    expect(selectMessageOrigin('https://b.caller-fixture.net', stored, false)).toBeNull();
  });

  it('gives the page no support contact that is not mailto: or https:', async () => {
    const { account, client } = await arrange(323);
    const created = await create(client);
    // Written past the admin checks, as a row from before them would be.
    await app.sql('alter table accounts disable trigger all');
    await app.sql('update accounts set support_contact = $2 where id = $1', [account.accountID, 'javascript:alert(1)']);
    await app.sql('alter table accounts enable trigger all');
    const signerData = signerDataSchema.parse(await (await callSigner('/signer/data', { bearer: created })).json());
    expect(signerData.support_contact).toBeNull();
  });
});

describe('logs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never write a signer or PDF token: not in request logs, not in an error line', async () => {
    const { client } = await arrange(331);
    const lines: string[] = [];
    const record = (...parts: unknown[]) => {
      lines.push(parts.map(String).join(' '));
    };
    vi.spyOn(console, 'error').mockImplementation(record);
    vi.spyOn(console, 'log').mockImplementation(record);
    const created = await create(client);
    const pdfToken = created.pdfPath.slice('/p/'.length, -'.pdf'.length);
    await openSession(created);
    await callSigner('/signer/data', { bearer: created });
    app.setVaultInterceptor(async () => {
      throw new TypeError('vault down');
    });
    expect((await fetchFile(created.pdfPath)).status).toBe(500);
    expect(lines.some((line) => line.includes('/p/[redacted]'))).toBe(true);
    const stored = JSON.stringify(await app.sql('select * from request_logs'));
    for (const secret of [created.token, pdfToken]) {
      expect(stored).not.toContain(secret);
      expect(lines.join('\n')).not.toContain(secret);
    }
  });
});
