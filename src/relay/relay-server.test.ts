// The relay sends only what the webhooks Worker signed (unit 4, R1-25):
// anything else gets 401, and a signed delivery still passes the relay's
// own address guard.
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeHMAC, encodeBase64URL } from '@/crypto/crypto-contract';
import { RELAY_PATH, RELAY_SIGNATURE_HEADER } from '@/relay/relay-contract';
import type { RelayConnector } from '@/relay/relay-guard';
import { createRelayServer } from '@/relay/relay-server';

const SECRET = `test-relay-secret-${'0'.repeat(16)}`;
const PUBLIC = '93.184.216.34';
// Every connection the redirect server's connector is asked for.
const connections: string[] = [];
const redirecting: RelayConnector = async ({ request }) => {
  connections.push(request.url);
  return new Response(null, { status: 307, headers: { location: 'https://other-host.caller-fixture.net/elsewhere' } });
};
const servers = {
  guarded: createRelayServer({ sharedSecret: SECRET, ownHosts: ['app.paperfulpost.test'] }),
  redirect: createRelayServer({ sharedSecret: SECRET, ownHosts: ['app.paperfulpost.test'], resolve: async () => [PUBLIC], connect: redirecting }),
};
const origins = { guarded: '', redirect: '' };

beforeAll(async () => {
  for (const name of ['guarded', 'redirect'] as const) {
    const server = servers[name];
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origins[name] = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  }
});

afterAll(async () => {
  for (const server of Object.values(servers)) await new Promise((resolve) => server.close(resolve));
});

// The test blocks global fetch; the relay is reached with Node's http.
async function post(body: string, signature: string | null, origin = origins.guarded): Promise<{ status: number; text: string }> {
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

// Sends the head and part of a body, then hangs up.
async function hangUpMidBody(): Promise<void> {
  await new Promise<void>((resolve) => {
    const outgoing = request(`${origins.guarded}${RELAY_PATH}`, { method: 'POST', agent: false, headers: { 'content-length': '1000' } });
    outgoing.on('error', () => { resolve(); });
    outgoing.write('{"url":', () => { setTimeout(() => { outgoing.destroy(); resolve(); }, 50); });
  });
}

// An over-size body gets its 413, though the server may reset the
// connection right after, while the client is still sending.
async function postOversize(): Promise<number> {
  return new Promise((resolve) => {
    const outgoing = request(`${origins.guarded}${RELAY_PATH}`, { method: 'POST', agent: false }, (response) => { resolve(response.statusCode ?? 0); response.resume(); });
    outgoing.on('error', () => { resolve(-1); });
    outgoing.end('x'.repeat(600 * 1024));
  });
}

describe('relay server', () => {
  it('keeps serving after a client hangs up mid-body, and answers 413 to an over-size body', async () => {
    await hangUpMidBody();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await postOversize()).toBe(413);
    expect((await post('{}', null)).status).toBe(401);
  });

  it('refuses an unsigned or wrongly signed delivery, and guards a signed one', async () => {
    const body = JSON.stringify({ url: 'https://10.0.0.1/hook', headers: {}, body: encodeBase64URL(new TextEncoder().encode('{}')) });
    expect((await post(body, null)).status).toBe(401);
    expect((await post(body, await computeHMAC('another-secret-of-enough-length', body))).status).toBe(401);
    const signed = await post(body, await computeHMAC(SECRET, body));
    expect([signed.status, signed.text]).toEqual([502, JSON.stringify({ error: 'ERR_URL_REFUSED' })]);
  });

  // V17-2: the signed body never follows a redirect to a host the account
  // did not register.
  it('returns a 307 as the answer, with one connection made', async () => {
    const body = JSON.stringify({ url: 'https://hooks.caller-fixture.net/hook', headers: { 'webhook-signature': 'v1,fixture' }, body: encodeBase64URL(new TextEncoder().encode('{}')) });
    const answered = await post(body, await computeHMAC(SECRET, body), origins.redirect);
    expect([answered.status, answered.text]).toEqual([200, JSON.stringify({ status: 307 })]);
    expect(connections).toEqual(['https://hooks.caller-fixture.net/hook']);
  });
});
