// One message from the webhooks dead-letter queue (plan 0002, unit 4,
// verify-17 V17-4): a message that crashed the consumer on every try. A
// delivery attempt fails its delivery and releases the claim
// (delivery_dead_letter), so it is not left pending with a claim nobody
// will take. An outbox row is left undispatched: the sweeper re-enqueues
// it while its window is open, and polling and resend still reach the
// event. A body that is neither shape is logged and dropped.
import { sql } from 'drizzle-orm';
import { runInTransaction } from '@/database/database-contract';
import { logEvent } from '@/server/log-event';
import { WEBHOOK_DEAD_LETTER_QUEUE_NAME, webhookMessageSchema } from '@/webhooks/webhooks-contract';
import type { WebhookDeps } from '@/webhooks/webhook-deps';

export async function handleDeadLetter(deps: WebhookDeps, body: unknown): Promise<void> {
  const parsed = webhookMessageSchema.safeParse(body);
  if (!parsed.success) {
    logEvent({ level: 'error', code: 'ERR_INVALID_REQUEST', queue: WEBHOOK_DEAD_LETTER_QUEUE_NAME });
    return;
  }
  const message = parsed.data;
  logEvent({ level: 'error', code: 'ERR_INTERNAL', queue: WEBHOOK_DEAD_LETTER_QUEUE_NAME });
  if (message.kind === 'outbox') return;
  await runInTransaction(deps.openDatabase(), { role: 'pfp_queue_webhooks', apiKeyHMAC: null, clockOverride: deps.clock.override() }, async (tx) => {
    await tx.execute(sql`select delivery_dead_letter(${message.deliveryID}::uuid, ${message.attempt})`);
  });
}
