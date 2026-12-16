// The relay sends only what the webhooks Worker signed (unit 4, R1-25):
// anything else gets 401, and a signed delivery still passes the relay's
// own address guard.
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeHMAC, encodeBase64URL } from '@/crypto/crypto-contract';
import { RELAY_PATH, RELAY_SIGNATURE_HEADER } from '@/relay/relay-contract';
import { createRelayServer } from '@/relay/relay-server';

const SECRET = `test-relay-secret-${'0'.repeat(16)}`;
const server = createRelayServer({ sharedSecret: SECRET, ownHosts: ['app.paperfulpost.test'] });
let origin = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

// The test blocks global fetch; the relay is reached with Node's http.
async function post(body: string, signature: string | null): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const outgoing = request(`${origin}${RELAY_PATH}`, { method: 'POST', headers: signature === null ? {} : { [RELAY_SIGNATURE_HEADER]: signature } }, (response) => {
      const parts: Uint8Array[] = [];
      response.on('data', (part: Uint8Array) => parts.push(part));
      response.on('end', () => {
        resolve({ status: response.statusCode ?? 0, text: parts.map((part) => new TextDecoder().decode(part)).join('') });
      });
    });
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

describe('relay server', () => {
  it('refuses an unsigned or wrongly signed delivery, and guards a signed one', async () => {
    const body = JSON.stringify({ url: 'https://10.0.0.1/hook', headers: {}, body: encodeBase64URL(new TextEncoder().encode('{}')) });
    expect((await post(body, null)).status).toBe(401);
    expect((await post(body, await computeHMAC('another-secret-of-enough-length', body))).status).toBe(401);
    const signed = await post(body, await computeHMAC(SECRET, body));
    expect([signed.status, signed.text]).toEqual([502, JSON.stringify({ error: 'ERR_URL_REFUSED' })]);
  });
});
