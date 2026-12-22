// POST /webhooks/stripe/{test|live}: one Stripe webhook endpoint per mode,
// each checked with that mode's signing secret before any database call,
// after a rate limit by connection. The event's livemode must match the
// path. No API key: the signature is the caller's proof.
import { Hono } from 'hono';
import { MODES, type Mode } from '@/accounts/accounts-shared';
import { createAppError } from '@/errors/app-error';
import { logEvent, METRIC_STRIPE_EVENT_REFUSED } from '@/logging/logging-contract';
import { ALERT_STRIPE_SIGNATURE_FAILED } from '@/ops-alerts/ops-alerts-shared';
import { parseStripeEvent, verifyStripeSignature } from '@/payments/payments-contract';
import { applyStripeEvent, type StripeEventDeps } from '@/payments/apply-stripe-event';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import type { APIDeps, APIHonoEnv } from '@/api-kit/api-context';

// Stripe events are a few kilobytes; a dispute with its balance
// transactions stays well under this.
const MAX_STRIPE_EVENT_BYTES = 256 * 1024;

function parseWebhookMode(raw: string | undefined): Mode {
  const mode = MODES.find((candidate) => candidate === raw);
  if (mode === undefined) throw createAppError('ERR_ROUTE_NOT_FOUND');
  return mode;
}

// The signature, then the mode, then the event. Shared with the fake
// checkout page, which signs its events itself.
export async function receiveStripeWebhook(
  deps: Pick<APIDeps, 'payments'> & StripeEventDeps,
  delivery: { readonly mode: Mode; readonly payload: string; readonly signature: string | null },
): Promise<void> {
  const secret = deps.payments.webhookSecrets[delivery.mode];
  if (secret === null) throw createAppError('ERR_CONFIG_INVALID');
  if (!await verifyStripeSignature({ secret, payload: delivery.payload, header: delivery.signature, now: deps.clock.now() })) {
    logEvent({ level: 'info', metric: METRIC_STRIPE_EVENT_REFUSED, reason: 'signature' });
    await deps.alertOperator(ALERT_STRIPE_SIGNATURE_FAILED, { mode: delivery.mode });
    throw createAppError('ERR_INVALID_REQUEST');
  }
  const event = parseStripeEvent(delivery.payload);
  if (event.livemode !== (delivery.mode === 'live')) {
    logEvent({ level: 'info', metric: METRIC_STRIPE_EVENT_REFUSED, reason: 'mode' });
    throw createAppError('ERR_INVALID_REQUEST');
  }
  await applyStripeEvent(deps, delivery.mode, event);
}

export function createStripeWebhookRoutes() {
  const app = new Hono<APIHonoEnv>();
  app.post('/webhooks/stripe/:mode', async (c) => {
    const deps = c.var.deps;
    await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_PROVIDER_WEBHOOK, c.req.header('cf-connecting-ip') ?? 'unknown');
    const mode = parseWebhookMode(c.req.param('mode'));
    if (Number(c.req.header('content-length') ?? 0) > MAX_STRIPE_EVENT_BYTES) throw createAppError('ERR_INVALID_REQUEST');
    const payload = await c.req.text();
    if (payload.length > MAX_STRIPE_EVENT_BYTES) throw createAppError('ERR_INVALID_REQUEST');
    await receiveStripeWebhook(deps, { mode, payload, signature: c.req.header('stripe-signature') ?? null });
    return c.json({ received: true }, 200);
  });
  return app;
}
