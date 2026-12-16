// The Worker's relay call (unit 4, verify-17 V17-3): a relay that never
// answers ends the attempt at the client's timeout, well inside the
// 2-minute claim window, instead of holding it open.
import { describe, expect, it } from 'vitest';
import { createRelayClient } from '@/relay/relay-contract';

describe('relay client', () => {
  it('gives up when the relay does not answer in time', async () => {
    const seen: AbortSignal[] = [];
    const client = createRelayClient({
      relayURL: 'https://relay.paperfulpost.test', sharedSecret: `test-relay-secret-${'0'.repeat(16)}`, timeoutMs: 100,
      fetcher: async (request) => {
        seen.push(request.signal);
        // Answers only when the request is aborted, as fetch does.
        return new Promise((_resolve, reject) => {
          request.signal.addEventListener('abort', () => {
            reject(new TypeError('aborted'));
          });
        });
      },
    });
    const started = Date.now();
    await expect(client.send({ url: 'https://hooks.caller-fixture.net/in', headers: {}, body: new Uint8Array(0) })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
    expect(seen.map((signal) => signal.aborted)).toEqual([true]);
  });
});
