// Webhook endpoints: at most 16 per account and mode, and the URL passes
// the fetch guard at create and update.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedWebhookEndpoint } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode } from '@/test-utils/test-client';

const app = useTestApp();

const body = (url: string) => ({ json: { url, enabled_events: ['signature_request.completed'] } });

describe('webhook endpoints', () => {
  it('refuses the 17th endpoint, and allows one again after a delete', async () => {
    const context = startScenario(app, 81);
    const account = await seedAccount(context);
    const other = await seedAccount(context);
    for (let index = 0; index < 15; index += 1) await seedWebhookEndpoint(context, { accountID: account.accountID, mode: 'test' });
    const client = createTestClient(app, account.testKey.raw);
    const sixteenth = await client.post('/v1/webhook_endpoints', body('https://hooks.caller-fixture.net/16'));
    expect(sixteenth.status).toBe(201);
    expect(sixteenth.body['secret']).toMatch(/^whsec_/u);
    const refused = await client.post('/v1/webhook_endpoints', body('https://hooks.caller-fixture.net/17'));
    expect([refused.status, errorCode(refused)]).toEqual([400, 'endpoint_limit_reached']);
    // Another account's count is its own.
    expect((await createTestClient(app, other.testKey.raw).post('/v1/webhook_endpoints', body('https://hooks.caller-fixture.net/b'))).status).toBe(201);
    expect((await client.delete(`/v1/webhook_endpoints/${String(sixteenth.body['id'])}`)).status).toBe(200);
    expect((await client.post('/v1/webhook_endpoints', body('https://hooks.caller-fixture.net/17'))).status).toBe(201);
  });

  it.each([
    'http://hooks.caller-fixture.net/x', 'https://hooks.caller-fixture.net:8443/x', 'https://10.0.0.1/x', 'https://[::1]/x',
    'https://intranet/x', 'https://api.paperfulpost.com/x', 'https://app.paperfulpost.test/x',
  ])('refuses %s at create', async (url) => {
    const account = await seedAccount(startScenario(app, 82));
    const response = await createTestClient(app, account.testKey.raw).post('/v1/webhook_endpoints', body(url));
    expect([response.status, errorCode(response), (response.body['error'] as { param: string }).param]).toEqual([400, 'url_refused', 'url']);
    expect(await app.sql('select id from webhook_endpoints')).toEqual([]);
  });

  it('refuses a URL change that fails the guard, and keeps the old URL', async () => {
    const context = startScenario(app, 83);
    const account = await seedAccount(context);
    const { endpointID } = await seedWebhookEndpoint(context, { accountID: account.accountID, mode: 'test' });
    const before = await app.sql('select url from webhook_endpoints');
    const response = await createTestClient(app, account.testKey.raw).post(`/v1/webhook_endpoints/${endpointID}`, { json: { url: 'https://169.254.169.254/latest' } });
    expect([response.status, errorCode(response)]).toEqual([400, 'url_refused']);
    expect(await app.sql('select url from webhook_endpoints')).toEqual(before);
  });
});
