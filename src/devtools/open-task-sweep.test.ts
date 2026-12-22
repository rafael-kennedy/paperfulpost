// pnpm admin's opening of the production task sweep, against a fake
// Cloudflare API. Breaks when the marker goes to another namespace or key,
// or is sent as JSON, which the sweep would read as no marker and leave
// the task unsent.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createCloudflareAPI, type Fetcher } from '@scripts/production-apis';
import { openTaskSweep } from '@scripts/open-task-sweep';
import { readOutboxMarker } from '@/events/events-contract';

describe('openTaskSweep', () => {
  it('writes the time as plain text to outbox:last_write in pfp-outbox-state', async () => {
    const puts: { path: string; body: string; type: string | null }[] = [];
    const fetcher: Fetcher = async (url, init) => {
      const path = new URL(url).pathname.replace(/^\/client\/v4\/accounts\/acct-test/u, '');
      if (init.method === 'GET') {
        return Response.json({ success: true, errors: [], result: [{ id: 'ns-deadlines', title: 'pfp-deadlines' }, { id: 'ns-outbox', title: 'pfp-outbox-state' }] });
      }
      puts.push({ path, body: z.string().parse(init.body), type: new Headers(init.headers).get('content-type') });
      return Response.json({ success: true, errors: [], result: null });
    };
    const now = new Date('2026-12-22T10:00:00.000Z');
    await openTaskSweep(createCloudflareAPI({ accountID: 'acct-test', token: 'token-test', fetcher }), now);
    expect(puts).toEqual([{ path: '/storage/kv/namespaces/ns-outbox/values/outbox%3Alast_write', body: now.toISOString(), type: 'text/plain' }]);
    expect(await readOutboxMarker({ get: async () => puts[0]?.body ?? null, put: async () => undefined })).toEqual(now);
  });
});
