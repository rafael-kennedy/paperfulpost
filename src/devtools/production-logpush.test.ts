// The deploy's Logpush check against a fake Cloudflare API. Breaks when a
// deploy can go ahead while request logs are exported to a destination
// nobody approved.
import { describe, expect, it } from 'vitest';
import { createCloudflareAPI } from '@scripts/production-apis';
import { reportLogpush } from '@scripts/production-logpush';

async function checkWith(result: unknown): Promise<boolean> {
  const cloudflare = createCloudflareAPI({ accountID: 'acct-test', token: 'token-test', fetcher: async () => Response.json({ success: true, errors: [], result }) });
  return reportLogpush(cloudflare, () => undefined);
}

describe('reportLogpush', () => {
  it('passes with no job or only other datasets, and fails for Workers trace events, enabled or not', async () => {
    expect(await checkWith(null)).toBe(true);
    expect(await checkWith([{ id: 1, dataset: 'audit_logs', enabled: true }])).toBe(true);
    expect(await checkWith([{ id: 1, dataset: 'audit_logs' }, { id: 2, name: null, dataset: 'workers_trace_events', enabled: false }])).toBe(false);
  });
});
