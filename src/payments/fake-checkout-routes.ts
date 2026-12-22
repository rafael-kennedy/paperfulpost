// The fake Checkout page for local runs and CI: where the fake payment
// provider sends the browser. Paying signs a checkout.session.completed
// with the webhook secret of the session's mode and passes it through the
// real webhook check, then returns to the dashboard, as Stripe would.
// Absent in production, and a live session is taken only by a local run.
import { Hono } from 'hono';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { generateRandomToken } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import { signStripePayload } from '@/payments/payments-contract';
import { TOP_UP_RETURN_PATH } from '@/payments/payments-shared';
import { receiveStripeWebhook } from '@/payments/stripe-webhook-routes';
import type { APIContext, APIHonoEnv } from '@/api-kit/api-context';

const FAKE_CHECKOUT_PATH = '/dev/fake_checkout';

const checkoutSchema = z.object({
  session: z.string().regex(/^cs_(test|live)_local_[\w-]{1,40}$/u),
  top_up: z.string().regex(/^tu_[0-9a-f]{1,40}$/u),
  amount: z.coerce.number().int().positive(),
});

const resultSchema = checkoutSchema.extend({ result: z.enum(['pay', 'cancel']) });

function refuseInProduction(c: APIContext): void {
  if (c.var.deps.appEnv === 'production') throw createAppError('ERR_ROUTE_NOT_FOUND');
}

function readSessionMode(c: APIContext, session: string): Mode {
  if (!session.startsWith('cs_live_')) return 'test';
  if (c.var.deps.appEnv !== 'local') throw createAppError('ERR_ROUTE_NOT_FOUND');
  return 'live';
}

function renderCheckoutPage(checkout: z.infer<typeof checkoutSchema>, mode: Mode): string {
  const dollars = (checkout.amount / 100).toFixed(2);
  const hidden = (['session', 'top_up', 'amount'] as const)
    .map((name) => `<input type="hidden" name="${name}" value="${String(checkout[name])}">`).join('');
  return `<!doctype html><meta charset="utf-8"><title>Fake checkout</title>
<h1>Fake checkout (${mode} mode, local only)</h1>
<p>Top-up ${checkout.top_up}: $${dollars}</p>
<form method="post" action="${FAKE_CHECKOUT_PATH}">${hidden}
<button name="result" value="pay">Pay</button> <button name="result" value="cancel">Cancel</button></form>`;
}

function buildCompletedEvent(checkout: z.infer<typeof checkoutSchema>, mode: Mode): string {
  return JSON.stringify({
    id: `evt_local_${generateRandomToken(12)}`,
    object: 'event',
    type: 'checkout.session.completed',
    livemode: mode === 'live',
    data: {
      object: {
        id: checkout.session, object: 'checkout.session', client_reference_id: checkout.top_up, amount_total: checkout.amount,
        currency: 'usd', payment_status: 'paid', payment_intent: `pi_local_${generateRandomToken(12)}`,
      },
    },
  });
}

export function createFakeCheckoutRoutes() {
  const app = new Hono<APIHonoEnv>();
  app.get(FAKE_CHECKOUT_PATH, (c) => {
    refuseInProduction(c);
    const checkout = checkoutSchema.safeParse(c.req.query());
    if (!checkout.success) throw createAppError('ERR_INVALID_REQUEST');
    return c.html(renderCheckoutPage(checkout.data, readSessionMode(c, checkout.data.session)));
  });
  app.post(FAKE_CHECKOUT_PATH, async (c) => {
    refuseInProduction(c);
    const deps = c.var.deps;
    const form = resultSchema.safeParse(Object.fromEntries(await c.req.formData()));
    if (!form.success) throw createAppError('ERR_INVALID_REQUEST');
    const mode = readSessionMode(c, form.data.session);
    if (form.data.result === 'pay') {
      const payload = buildCompletedEvent(form.data, mode);
      const secret = deps.payments.webhookSecrets[mode];
      if (secret === null) throw createAppError('ERR_CONFIG_INVALID');
      const signature = await signStripePayload(secret, payload, Math.floor(deps.clock.now().getTime() / 1000));
      await receiveStripeWebhook(deps, { mode, payload, signature });
    }
    const outcome = form.data.result === 'pay' ? 'success' : 'cancel';
    return c.redirect(`${deps.origins.app}${TOP_UP_RETURN_PATH}?mode=${mode}&top_up=${form.data.top_up}&checkout=${outcome}`, 303);
  });
  return app;
}
