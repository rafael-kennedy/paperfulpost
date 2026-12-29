// What the local webhook receiver (pnpm webhooks:receive) holds for one
// request, and the signature each delivery should carry.
import { createHmac } from 'node:crypto';
import { z } from 'zod';

const RECEIVER = 'http://localhost:8790/received';

const receivedSchema = z.array(z.object({ headers: z.record(z.string(), z.string()), raw: z.string(), body: z.unknown() }));
const eventSchema = z.object({ type: z.string(), data: z.object({ object: z.object({ id: z.string(), status: z.string(), metadata: z.record(z.string(), z.string()) }) }) });

export async function readDeliveries(requestID: string) {
  const all = receivedSchema.parse(await (await fetch(RECEIVER)).json());
  return all.flatMap((delivery) => {
    const parsed = eventSchema.safeParse(delivery.body);
    return parsed.success && parsed.data.data.object.id === requestID ? [{ ...delivery, event: parsed.data }] : [];
  });
}

// The Standard Webhooks signature, as any library checks it.
export function signDelivery(secret: string, delivery: { readonly headers: Record<string, string>; readonly raw: string }): string {
  const key = Uint8Array.from(atob(secret.slice('whsec_'.length)), (character) => character.charCodeAt(0));
  const content = `${delivery.headers['webhook-id'] ?? ''}.${delivery.headers['webhook-timestamp'] ?? ''}.${delivery.raw}`;
  return `v1,${createHmac('sha256', key).update(content).digest('base64')}`;
}
