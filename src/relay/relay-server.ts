// The static IP relay's server (plan 0002, unit 4, R1-25), run with Node in
// containers/relay/Dockerfile. Not deployed in plan A: its host is a
// processor decision for plan C, and it starts only once an account buys
// the add-on. One route, POST /deliver, signed by the webhooks Worker
// (relay-contract.ts). Every hop is resolved and checked by relay-guard.ts
// and connected to the checked address only (connect-pinned.ts). No
// redirect is followed: a 3xx is returned as the endpoint's answer, so the
// signed body never reaches a host the account did not register, the same
// as the Worker path (verify-17 V17-2).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { lookup } from 'node:dns/promises';
import { relayFetch, type RelayConnector, type RelayResolver } from '@/relay/relay-guard';
import { createPinnedConnector } from '@/relay/connect-pinned';
import { readRelayDelivery, RELAY_PATH, RELAY_SIGNATURE_HEADER } from '@/relay/relay-contract';
import { readRequiredSecret } from '@/env/env-contract';
import { AppError } from '@/errors/app-error';

const MAX_REQUEST_BYTES = 512 * 1024;

async function readBody(incoming: IncomingMessage): Promise<string | null> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const part of incoming) {
    const chunk: unknown = part;
    if (!(chunk instanceof Uint8Array)) return null;
    total += chunk.length;
    if (total > MAX_REQUEST_BYTES) return null;
    parts.push(chunk);
  }
  return new TextDecoder().decode(await new Blob(parts.map((chunk) => new Uint8Array(chunk))).arrayBuffer());
}

function answer(outgoing: ServerResponse, status: number, body: unknown): void {
  outgoing.writeHead(status, { 'content-type': 'application/json' });
  outgoing.end(JSON.stringify(body));
}

// resolve and connect default to DNS and the pinned connector; tests
// replace them.
export function createRelayServer(options: {
  readonly sharedSecret: string;
  readonly ownHosts: readonly string[];
  readonly resolve?: RelayResolver;
  readonly connect?: RelayConnector;
}) {
  const connect = options.connect ?? createPinnedConnector();
  const resolve = options.resolve ?? (async (hostname: string) => (await lookup(hostname, { all: true })).map((entry) => entry.address));
  return createServer((incoming, outgoing) => {
    void (async () => {
      if (incoming.method !== 'POST' || incoming.url !== RELAY_PATH) {
        answer(outgoing, 404, { error: 'not_found' });
        return;
      }
      const text = await readBody(incoming);
      const signature = incoming.headers[RELAY_SIGNATURE_HEADER];
      const delivery = text === null ? null : await readRelayDelivery(options.sharedSecret, text, typeof signature === 'string' ? signature : null);
      if (delivery === null) {
        answer(outgoing, 401, { error: 'unauthorized' });
        return;
      }
      try {
        const response = await relayFetch(delivery.url, { method: 'POST', headers: delivery.headers, body: delivery.body }, {
          ownHosts: options.ownHosts, resolve, connect, redirects: 'refuse',
        });
        answer(outgoing, 200, { status: response.status });
      } catch (error) {
        answer(outgoing, 502, { error: error instanceof AppError ? error.code : 'ERR_URL_FETCH_FAILED' });
      }
    })();
  });
}

// Run directly: node --experimental-strip-types --import ./scripts/register-alias.mjs src/relay/relay-server.ts
if (import.meta.main) {
  const sharedSecret = readRequiredSecret(process.env['STATIC_IP_RELAY_SECRET']);
  createRelayServer({ sharedSecret, ownHosts: ['paperfulpost.com'] }).listen(Number(process.env['PORT'] ?? '8080'));
}
