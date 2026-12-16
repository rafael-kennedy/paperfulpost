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

  it('takes ["*"] for every event type, defaults to it, and refuses an empty or mixed list', async () => {
    const context = startScenario(app, 84);
    const account = await seedAccount(context);
    const client = createTestClient(app, account.testKey.raw);
    const created = await client.post('/v1/webhook_endpoints', { json: { url: 'https://hooks.caller-fixture.net/all' } });
    expect([created.status, created.body['enabled_events']]).toEqual([201, ['*']]);
    for (const enabled of [[], ['*', 'signature_request.completed']]) {
      const refused = await client.post('/v1/webhook_endpoints', { json: { url: 'https://hooks.caller-fixture.net/x', enabled_events: enabled } });
      expect([refused.status, errorCode(refused), (refused.body['error'] as { param: string }).param]).toEqual([400, 'parameter_invalid', 'enabled_events']);
      const update = await client.post(`/v1/webhook_endpoints/${String(created.body['id'])}`, { json: { enabled_events: enabled } });
      expect([update.status, errorCode(update)]).toEqual([400, 'parameter_invalid']);
    }
    expect(await app.sql('select enabled_events from webhook_endpoints')).toEqual([{ enabled_events: ['*'] }]);
  });

  it('keeps metadata sealed, returns it everywhere, merges updates and replays it', async () => {
    const context = startScenario(app, 85);
    const account = await seedAccount(context);
    const client = createTestClient(app, account.testKey.raw);
    const request = { json: { url: 'https://hooks.caller-fixture.net/m', metadata: { team: 'payroll-blue', region: 'east' } }, idempotencyKey: 'endpoint-m' };
    const created = await client.post('/v1/webhook_endpoints', request);
    expect([created.status, created.body['metadata']]).toEqual([201, { team: 'payroll-blue', region: 'east' }]);
    const stored = await app.sql<{ metadata_sealed: string }>('select metadata_sealed from webhook_endpoints');
    expect(stored[0]?.metadata_sealed).not.toContain('payroll-blue');
    const replay = await client.post('/v1/webhook_endpoints', request);
    expect([replay.headers.get('idempotent-replayed'), replay.body]).toEqual(['true', { ...created.body, secret: null }]);
    expect(JSON.stringify(await app.sql('select response_sealed from idempotency_keys'))).not.toContain('payroll-blue');
    const path = `/v1/webhook_endpoints/${String(created.body['id'])}`;
    const updated = await client.post(path, { json: { metadata: { region: null, tier: 'gold' } } });
    expect(updated.body['metadata']).toEqual({ team: 'payroll-blue', tier: 'gold' });
    expect((await client.get(path)).body['metadata']).toEqual({ team: 'payroll-blue', tier: 'gold' });
    expect(((await client.get('/v1/webhook_endpoints')).body['data'] as { metadata: unknown }[]).map((row) => row.metadata)).toEqual([{ team: 'payroll-blue', tier: 'gold' }]);
  });
  it('never lets the API set static_ip, by body or by its own database role (R1-25)', async () => {
    const context = startScenario(app, 86);
    const account = await seedAccount(context);
    const client = createTestClient(app, account.testKey.raw);
    const created = await client.post('/v1/webhook_endpoints', { json: { url: 'https://hooks.caller-fixture.net/ip', static_ip: true } });
    const id = String(created.body['id']);
    await client.post(`/v1/webhook_endpoints/${id}`, { json: { static_ip: true } });
    expect(await app.sql('select static_ip from webhook_endpoints')).toEqual([{ static_ip: false }]);
    const asAPI = { role: 'pfp_app' as const, apiKeyHMAC: account.testKey.hmac, commit: true };
    expect((await app.callAs({ ...asAPI, text: 'update webhook_endpoints set static_ip = true where id = $1', params: [id] })).code).toBe('ERR_INVALID_REQUEST');
    expect(await app.sql('select static_ip from webhook_endpoints')).toEqual([{ static_ip: false }]);
  });
});
