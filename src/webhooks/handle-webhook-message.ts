// One message from the webhooks queue (plan 0002, unit 4): an outbox row
// to fan out, or one delivery attempt. A body that is not one of the two
// shapes is logged and dropped; anything thrown is retried by the Worker.
import { logEvent } from '@/logging/logging-contract';
import { deliverWebhook } from '@/webhooks/deliver-webhook';
import { dispatchOutbox } from '@/webhooks/dispatch-outbox';
import { WEBHOOK_QUEUE_NAME, webhookMessageSchema } from '@/webhooks/webhooks-contract';
import type { WebhookDeps } from '@/webhooks/webhook-deps';

export async function handleWebhookMessage(deps: WebhookDeps, body: unknown): Promise<void> {
  const parsed = webhookMessageSchema.safeParse(body);
  if (!parsed.success) {
    logEvent({ level: 'error', code: 'ERR_INVALID_REQUEST', queue: WEBHOOK_QUEUE_NAME });
    return;
  }
  const message = parsed.data;
  switch (message.kind) {
    case 'outbox':
      await dispatchOutbox(deps, message.outboxID);
      return;
    case 'delivery':
      await deliverWebhook(deps, { deliveryID: message.deliveryID, attempt: message.attempt });
      return;
  }
}
