// The static IP relay (plan 0002, unit 4, R1-25; api.md, Static IPs): a
// small Node server with a fixed egress address, started only once the
// first account buys the add-on (its host is a processor decision for plan
// C). The webhooks Worker sends it one signed delivery at a time; the
// relay checks the endpoint's address itself (relay-guard.ts), connects
// to the checked address only, reads at most 256 KB of the answer and
// returns its status. Requests to the relay are authenticated with an
// HMAC of the body under a shared secret, so nothing else can make it
// send.
import { z } from 'zod';
import { computeHMAC, decodeBase64URL, encodeBase64URL, verifyHMAC } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';

export const RELAY_SIGNATURE_HEADER = 'x-relay-signature';
export const RELAY_PATH = '/deliver';

export const relayDeliverySchema = z.object({
  url: z.string().max(2048),
  headers: z.record(z.string(), z.string().max(4096)),
  body: z.string().max(400 * 1024),
});
export type RelayDelivery = z.infer<typeof relayDeliverySchema>;

const relayAnswerSchema = z.object({ status: z.number().int().min(100).max(599) });

export type RelayClient = {
  readonly send: (delivery: { readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly body: Uint8Array }) => Promise<{ readonly status: number }>;
};

// The relay's own deadline is 10 seconds (relay-guard.ts); the Worker
// gives up a little later, so an attempt always ends well inside the
// 2-minute claim window and a redelivered message never sends a duplicate
// while it is still running (verify-17 V17-3).
export const RELAY_CLIENT_TIMEOUT_MS = 15_000;

// The Worker's side. fetcher is the Worker's own fetch; the relay URL is
// configuration, never caller input.
export function createRelayClient(options: {
  readonly relayURL: string;
  readonly sharedSecret: string;
  readonly fetcher: (request: Request) => Promise<Response>;
  readonly timeoutMs?: number;
}): RelayClient {
  return {
    send: async (delivery) => {
      const text = JSON.stringify({ url: delivery.url, headers: delivery.headers, body: encodeBase64URL(delivery.body) } satisfies RelayDelivery);
      const response = await options.fetcher(new Request(`${options.relayURL}${RELAY_PATH}`, {
        method: 'POST', headers: { 'content-type': 'application/json', [RELAY_SIGNATURE_HEADER]: await computeHMAC(options.sharedSecret, text) }, body: text,
        signal: AbortSignal.timeout(options.timeoutMs ?? RELAY_CLIENT_TIMEOUT_MS),
      }));
      if (!response.ok) throw createAppError('ERR_URL_FETCH_FAILED');
      return relayAnswerSchema.parse(await response.json());
    },
  };
}

// The relay's side: the delivery, when its signature holds.
export async function readRelayDelivery(sharedSecret: string, text: string, signature: string | null): Promise<{ readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly body: Uint8Array } | null> {
  if (signature === null || !(await verifyHMAC(sharedSecret, text, signature))) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = relayDeliverySchema.safeParse(raw);
  if (!parsed.success) return null;
  return { url: parsed.data.url, headers: parsed.data.headers, body: decodeBase64URL(parsed.data.body) };
}
