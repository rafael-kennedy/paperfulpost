// request_logs keeps the path only: a query string can carry metadata
// filter values, which are the caller's data.
import { describe, expect, it } from 'vitest';
import { seedAccount } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient } from '@/test-utils/test-client';

const app = useTestApp();

describe('request logs', () => {
  it('stores the path without the query string', async () => {
    const account = await seedAccount(startScenario(app, 71));
    const client = createTestClient(app, account.testKey.raw);
    await client.get('/v1/signature_requests?metadata[employee_ref]=E-1234&limit=5');
    expect(await app.sql('select method, path, status from request_logs')).toEqual([{ method: 'GET', path: '/v1/signature_requests', status: 200 }]);
    const listed = await client.get('/v1/request_logs');
    expect(JSON.stringify(listed.body)).not.toContain('E-1234');
  });
});
