// What other features need from webhooks: whether a we_ ID names one of
// this key's live (not deleted) endpoints (RLS hides every other account's
// and mode's endpoints), and the queue the event writers and resend send
// to (unit 4).
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { QueueProducer } from '@/queues/queues-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import type { AppTransaction } from '@/database/database-contract';
import { createParamError } from '@/errors/app-error';
import { webhookEndpointsTable } from '@/webhooks/webhooks-schema';

export async function assertEndpointExists(tx: AppTransaction, endpointID: string, param: string): Promise<void> {
  const rows = await tx.select({ id: webhookEndpointsTable.id }).from(webhookEndpointsTable)
    .where(and(eq(webhookEndpointsTable.id, endpointID), isNull(webhookEndpointsTable.deletedAt)));
  if (rows.length === 0) throw createParamError('ERR_NOT_FOUND', param);
}

// The webhooks queue's messages (unit 4): IDs only. An outbox message asks
// the consumer to fan one event out to its endpoints; a delivery message
// asks for one attempt of one delivery. A malformed body is dropped.
export const MAX_DELIVERY_ATTEMPTS = 11;
export const webhookMessageSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('outbox'), outboxID: z.uuid() }),
  z.object({ kind: z.literal('delivery'), deliveryID: z.uuid(), attempt: z.number().int().min(1).max(MAX_DELIVERY_ATTEMPTS) }),
]);
export type WebhookMessage = z.infer<typeof webhookMessageSchema>;
export type WebhookQueue = QueueProducer<WebhookMessage>;

// After the event transaction commits (R1-17): one message per outbox
// row. A failed send is logged, not thrown: the rows are committed, and
// the sweeper sends them within about 5 minutes.
export async function enqueueOutboxRows(queue: WebhookQueue, outboxIDs: readonly string[]): Promise<void> {
  if (outboxIDs.length === 0) return;
  try {
    await queue.sendBatch(outboxIDs.map((outboxID) => ({ body: { kind: 'outbox', outboxID } })));
  } catch (error) {
    logEvent({ level: 'error', code: 'ERR_INTERNAL', queue: WEBHOOK_QUEUE_NAME });
    logDebugCause(error);
  }
}

// First attempts, sent now (resend and the consumer's fan-out).
export async function enqueueFirstAttempts(queue: WebhookQueue, deliveryIDs: readonly string[]): Promise<void> {
  if (deliveryIDs.length === 0) return;
  await queue.sendBatch(deliveryIDs.map((deliveryID) => ({ body: { kind: 'delivery', deliveryID, attempt: 1 } })));
}

export const WEBHOOK_QUEUE_NAME = 'pfp-webhooks';
// Where Queues moves a message that crashed the consumer on its first try
// and every one of WEBHOOK_MAX_CRASH_RETRIES retries (verify-17 V17-4).
// The same Worker consumes it (handle-dead-letter.ts). Both values match
// workers/webhooks/wrangler.jsonc, which a config test checks.
export const WEBHOOK_DEAD_LETTER_QUEUE_NAME = 'pfp-webhooks-dlq';
// Retries after a crash, 150 seconds apart: 5 span the 2-minute claim
// window several times, so a crashed attempt is taken again before the
// message is given up.
export const WEBHOOK_MAX_CRASH_RETRIES = 5;
// Retries for a dead-letter message, also 150 seconds apart: about 4
// hours. The likeliest cause of six crashes is a database outage, and the
// dead-letter handler needs the database too, so a short budget would let
// Queues drop the message and strand the delivery pending (verify-18 V18-1).
export const WEBHOOK_DEAD_LETTER_MAX_RETRIES = 100;
