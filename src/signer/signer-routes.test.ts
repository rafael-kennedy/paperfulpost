// The unauthenticated routes' alarms (plan 0002, Tests, "Unauthenticated
// routes" and "Embedding and settings"): a link serves its own request only
// and stops on the next call after it is revoked, cookie or not; the
// session cookie's attributes; the 5-minute download link; frame-ancestors
// from the request's mode's stored origins only; and no token in a log.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { decodeBase64URL, encodeBase64URL } from '@/crypto/crypto-contract';
import { seedAccount, seedPriceList, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { selectMessageOrigin, signerDataSchema, signerDownloadSchema } from '@/signer/signer-shared';
import { decodePageQRCodes, readPageContents } from '@/test-utils/read-stamped-pdf';
import { startScenario } from '@/test-utils/scenario';
import { TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';

const app = useTestApp();

type Created = { readonly id: string; readonly token: string; readonly pdfPath: string };

async function arrange(seed: number): Promise<{ account: SeededAccount; client: TestClient }> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  return { account, client: createTestClient(app, account.testKey.raw) };
}

function readLinks(body: Record<string, unknown>): Created {
  const signerURL = new URL(String(body['signer_url']));
  const token = new URLSearchParams(signerURL.hash.slice(1)).get('token') ?? '';
  return { id: String(body['id']), token, pdfPath: new URL(String(body['pdf_url'])).pathname };
}

async function create(client: TestClient, pages = 2): Promise<Created> {
  const form = new FormData();
  form.set('file', pdfBlob(makePlainPDF(pages)));
  form.set('signer[name]', 'Test Signer');
  const response = await client.post('/v1/signature_requests', { form });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return readLinks(response.body);
}

async function callSigner(path: string, init: { method?: string; cookie?: string; bearer?: string; json?: unknown; origin?: string } = {}): Promise<Response> {
  const headers = new Headers();
  if (init.cookie !== undefined) headers.set('cookie', init.cookie);
  if (init.bearer !== undefined) headers.set('authorization', `Bearer ${init.bearer}`);
  if (init.json !== undefined) {
    headers.set('content-type', 'application/json');
    headers.set('origin', init.origin ?? TEST_ORIGINS.app);
  }
  return app.api.request(`${TEST_ORIGINS.app}${path}`, { method: init.method ?? 'GET', headers, body: init.json === undefined ? null : JSON.stringify(init.json) });
}

// Posts the token as the page does and returns the Set-Cookie header.
async function openSession(token: string): Promise<string> {
  const response = await callSigner('/signer/session', { method: 'POST', json: { token } });
  expect(response.status).toBe(204);
  return response.headers.get('set-cookie') ?? '';
}

function cookieValue(setCookie: string): string {
  return setCookie.split(';')[0] ?? '';
}

async function fetchFile(path: string): Promise<Response> {
  return app.files.request(`${TEST_ORIGINS.files}${path}`);
}

// Status of every door a signer link opens: the page's data by cookie and
// by bearer token, and pdf_url.
async function readDoors(created: Created, cookie: string): Promise<number[]> {
  return [
    (await callSigner('/signer/data', { cookie })).status,
    (await callSigner('/signer/data', { bearer: created.token })).status,
    (await fetchFile(created.pdfPath)).status,
  ];
}

describe('signer links', () => {
  it('opens a session whose cookie is HttpOnly, Secure, SameSite=Strict, Path=/signer and 30 minutes long', async () => {
    const { client } = await arrange(301);
    const created = await create(client);
    const setCookie = await openSession(created.token);
    expect(setCookie.split('; ').slice(1).sort()).toEqual(['HttpOnly', 'Max-Age=1800', 'Path=/signer', 'SameSite=Strict', 'Secure']);
    const signerData = signerDataSchema.parse(await (await callSigner('/signer/data', { cookie: cookieValue(setCookie) })).json());
    expect([signerData.page_count, signerData.test_mode]).toEqual([2, true]);
    // A cookie whose signature does not match is no session.
    expect((await callSigner('/signer/data', { cookie: `${cookieValue(setCookie)}x` })).status).toBe(404);
    // Thirty minutes later the cookie is refused, though the link is live.
    app.clock.advance(30 * 60 * 1000);
    expect((await callSigner('/signer/data', { cookie: cookieValue(setCookie) })).status).toBe(404);
    expect((await callSigner('/signer/data', { bearer: created.token })).status).toBe(200);
  });

  it('answers 404 for an unknown token, and serves each request\'s own PDF and data only', async () => {
    const { client } = await arrange(302);
    const first = await create(client, 2);
    const second = await create(client, 3);
    expect((await callSigner('/signer/session', { method: 'POST', json: { token: 'x'.repeat(43) } })).status).toBe(404);
    expect((await callSigner('/signer/data', { bearer: 'x'.repeat(43) })).status).toBe(404);
    expect((await fetchFile(`/p/${'x'.repeat(43)}.pdf`)).status).toBe(404);
    // The signer token is not a PDF token, nor the reverse.
    expect((await fetchFile(`/p/${first.token}.pdf`)).status).toBe(404);
    for (const [created, pages] of [[first, 2], [second, 3]] as const) {
      const signerData = signerDataSchema.parse(await (await callSigner('/signer/data', { bearer: created.token })).json());
      expect(signerData.page_count).toBe(pages);
      // The QR codes on the served PDF are this request's page codes.
      const document = await PDFDocument.load(new Uint8Array(await (await fetchFile(created.pdfPath)).arrayBuffer()));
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
      expect(await readDoors(fresh, cookieValue(await openSession(fresh.token)))).toEqual([200, 200, 200]);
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
    // Unit 4's advance helper reaches completed through the API.
    ['completion', async (_client, created) => {
      await app.sql(`update requests set status = 'completed', status_detail = null, outcome = 'signed' where id = $1`, [created.id]);
    }],
  ];

  it.each(revocations)('stops every old door after %s, on the next call', async (_name, revoke) => {
    const { client } = await arrange(303);
    const created = await create(client);
    // A fresh cookie each call, so the 30-minute cookie life is not what
    // ends it after the 24-hour step.
    const cookie = cookieValue(await openSession(created.token));
    expect(await readDoors(created, cookie)).toEqual([200, 200, 200]);
    await revoke(client, created);
    expect(await readDoors(created, cookie)).toEqual([404, 404, 404]);
    expect((await callSigner('/signer/session', { method: 'POST', json: { token: created.token } })).status).toBe(404);
  });

  it('refuses a session or download posted from another origin or not as JSON', async () => {
    const { client } = await arrange(304);
    const created = await create(client);
    expect((await callSigner('/signer/session', { method: 'POST', json: { token: created.token }, origin: 'https://elsewhere.caller-fixture.net' })).status).toBe(403);
    expect((await callSigner('/signer/download', { method: 'POST', bearer: created.token, json: {}, origin: 'https://elsewhere.caller-fixture.net' })).status).toBe(403);
  });
});

describe('download links', () => {
  async function createLink(client: TestClient): Promise<{ created: Created; path: string }> {
    const created = await create(client);
    const response = await callSigner('/signer/download', { method: 'POST', bearer: created.token, json: {} });
    const url = new URL(signerDownloadSchema.parse(await response.json()).url);
    expect(url.origin).toBe(TEST_ORIGINS.files);
    return { created, path: url.pathname };
  }

  it('serves the stamped PDF as an attachment', async () => {
    const { path } = await createLink((await arrange(311)).client);
    const response = await fetchFile(path);
    expect([response.status, response.headers.get('content-type'), response.headers.get('content-disposition')])
      .toEqual([200, 'application/pdf', 'attachment; filename="document.pdf"']);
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

  async function readFrameAncestors(id: string): Promise<string> {
    const response = await callSigner(`/signer/${id}`);
    expect(response.status).toBe(200);
    return /frame-ancestors ([^;]+)/u.exec(response.headers.get('content-security-policy') ?? '')?.[1] ?? '';
  }

  it('builds frame-ancestors from exactly the request\'s mode\'s stored origins, and \'none\' without any or once revoked', async () => {
    const { account, client } = await arrange(321);
    const created = await create(client);
    expect(await readFrameAncestors(created.id)).toBe('\'none\'');
    await addOrigin(account.accountID, 'test', 'https://b.caller-fixture.net');
    await addOrigin(account.accountID, 'test', 'http://localhost:5173');
    await addOrigin(account.accountID, 'live', 'https://live.caller-fixture.net');
    expect(await readFrameAncestors(created.id)).toBe('http://localhost:5173 https://b.caller-fixture.net');
    // Another account's origins never reach this request's page.
    const other = await seedAccount(startScenario(app, 322));
    await addOrigin(other.accountID, 'test', 'https://other.caller-fixture.net');
    expect(await readFrameAncestors(created.id)).toBe('http://localhost:5173 https://b.caller-fixture.net');
    expect((await client.post(`/v1/signature_requests/${created.id}/cancel`)).status).toBe(200);
    expect(await readFrameAncestors(created.id)).toBe('\'none\'');
    expect(await readFrameAncestors('sr_unknown0000000000')).toBe('\'none\'');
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
    const signerData = signerDataSchema.parse(await (await callSigner('/signer/data', { bearer: created.token })).json());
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
    await openSession(created.token);
    await callSigner('/signer/data', { bearer: created.token });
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
