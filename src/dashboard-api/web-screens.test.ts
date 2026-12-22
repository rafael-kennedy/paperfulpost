// Breakage alarms for the dashboard screens against the real API: every
// answer they read parses with their schema, and the returned scan's link
// opens only the caller's own scan, until its data is deleted.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { apiKeyViewSchema } from '@/accounts/accounts-shared';
import { eventViewSchema } from '@/events/events-shared';
import { custodyTimelineViewSchema } from '@/receipts/receipts-shared';
import { requestViewSchema, scanLinkSchema } from '@/requests/requests-shared';
import { seedPriceList } from '@/seed/scenarios/scenario-builders';
import { callDashboard, seedSignedInAccount } from '@/test-utils/dashboard-client';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { startScenario } from '@/test-utils/scenario';
import { TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';
import { createTestClient } from '@/test-utils/test-client';
import { webhookDeliveryViewSchema, webhookEndpointViewSchema, webhookSecretRotatedSchema } from '@/webhooks/webhooks-shared';
import { dashboardAPI, type APICall } from '@/web/api-client';

const app = useTestApp();

afterEach(() => {
  vi.unstubAllGlobals();
});

function openBrowser(token: string): void {
  vi.stubGlobal('window', { location: { assign: vi.fn() } });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set('cookie', `__Host-pfp_session=${token}`);
    if (init.method === 'POST') headers.set('origin', TEST_ORIGINS.app);
    return app.api.request(`${TEST_ORIGINS.app}${url}`, { ...init, headers });
  });
}

function unwrap<T>(answer: APICall<T>): T {
  if (answer.kind === 'error') throw new TypeError(`dashboard answered ${answer.code}`);
  return answer.value;
}

function listOf<T>(entry: z.ZodType<T>) {
  return z.object({ data: z.array(entry) });
}

const test = { mode: 'test' } as const;

async function openScan(url: string): Promise<Response> {
  return app.files.request(url);
}

describe('dashboard screens', () => {
  it('parses every answer the screens read, and links a returned scan until its data is deleted', async () => {
    const context = startScenario(app, 1410);
    await seedPriceList(context);
    const signed = await seedSignedInAccount(app, context);
    const other = await seedSignedInAccount(app, context);
    openBrowser(signed.token);

    const made = unwrap(await dashboardAPI.post({ ...test, path: '/api_keys', body: { name: 'Screen key' } }, apiKeyViewSchema));
    expect(made.key).not.toBeNull();
    expect(unwrap(await dashboardAPI.get({ ...test, path: '/api_keys?limit=25' }, listOf(apiKeyViewSchema))).data.length).toBeGreaterThan(0);

    const endpoint = unwrap(await dashboardAPI.post({ ...test, path: '/v1/webhook_endpoints', body: { url: 'https://hooks.caller-fixture.net/pfp', enabled_events: ['*'] } }, webhookEndpointViewSchema));
    expect(endpoint.secret).not.toBeNull();
    unwrap(await dashboardAPI.post({ ...test, path: `/v1/webhook_endpoints/${endpoint.id}`, body: { url: endpoint.url, enabled_events: ['signature_request.completed', 'signature_request.created'] } }, webhookEndpointViewSchema));
    unwrap(await dashboardAPI.get({ ...test, path: '/v1/webhook_endpoints?limit=25' }, listOf(webhookEndpointViewSchema)));
    unwrap(await dashboardAPI.post({ ...test, path: `/webhook_endpoints/${endpoint.id}/rotate_secret` }, webhookSecretRotatedSchema));

    const client = createTestClient(app, made.key ?? '');
    const upload = new FormData();
    upload.set('file', pdfBlob(makePlainPDF(1)), 'offer.pdf');
    upload.set('signer[name]', 'Test Signer');
    const created = await client.post('/v1/signature_requests', { form: upload });
    const requestID = String(created.body['id']);
    expect((await client.post(`/v1/test_helpers/signature_requests/${requestID}/advance`, { json: { status: 'completed' } })).status).toBe(200);

    unwrap(await dashboardAPI.get({ ...test, path: '/v1/signature_requests?limit=25&status=completed' }, listOf(requestViewSchema)));
    expect(unwrap(await dashboardAPI.get({ ...test, path: `/v1/signature_requests/${requestID}` }, requestViewSchema)).result?.scan).not.toBeNull();
    expect(unwrap(await dashboardAPI.get({ ...test, path: `/v1/signature_requests/${requestID}/custody_events` }, custodyTimelineViewSchema)).events.length).toBeGreaterThan(0);
    const events = unwrap(await dashboardAPI.get({ ...test, path: '/v1/events?limit=25' }, listOf(eventViewSchema))).data;
    unwrap(await dashboardAPI.post({ ...test, path: `/v1/events/${events[0]?.id ?? ''}/resend` }, eventViewSchema));
    unwrap(await dashboardAPI.get({ ...test, path: `/webhook_endpoints/${endpoint.id}/deliveries?limit=25` }, listOf(webhookDeliveryViewSchema)));

    const linkPath = `/test/v1/signature_requests/${requestID}/scan_link`;
    expect((await callDashboard(app, { method: 'GET', path: linkPath }, { token: other.token })).status).toBe(404);
    const { url } = unwrap(await dashboardAPI.get({ ...test, path: `/v1/signature_requests/${requestID}/scan_link` }, scanLinkSchema));
    const download = await openScan(url);
    expect([download.status, download.headers.get('content-type')]).toEqual([200, 'application/pdf']);
    expect(new TextDecoder().decode((await download.arrayBuffer()).slice(0, 5))).toBe('%PDF-');
    expect((await openScan(`${url.slice(0, -2)}xx`)).status).toBe(403);

    expect((await client.post(`/v1/signature_requests/${requestID}/delete_data`)).status).toBe(200);
    expect((await openScan(url)).status).toBe(404);
  });
});
