// The fake Checkout page for local runs and CI, test mode only: where the
// fake payment provider sends the browser. Paying signs a
// checkout.session.completed with the test webhook secret and passes it
// through the real webhook check, then returns to the dashboard, as
// Stripe would. Absent in production.
import { Hono } from 'hono';
import { z } from 'zod';
import { generateRandomToken } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import { signStripePayload } from '@/payments/payments-contract';
import { TOP_UP_RETURN_PATH } from '@/payments/payments-shared';
import { receiveStripeWebhook } from '@/payments/stripe-webhook-routes';
import type { APIContext, APIHonoEnv } from '@/api-kit/api-context';

const FAKE_CHECKOUT_PATH = '/dev/fake_checkout';

const checkoutSchema = z.object({
  session: z.string().regex(/^cs_test_local_[\w-]{1,40}$/u),
  top_up: z.string().regex(/^tu_[0-9a-f]{1,40}$/u),
  amount: z.coerce.number().int().positive(),
});

const resultSchema = checkoutSchema.extend({ result: z.enum(['pay', 'cancel']) });

function refuseInProduction(c: APIContext): void {
  if (c.var.deps.appEnv === 'production') throw createAppError('ERR_ROUTE_NOT_FOUND');
}

function renderCheckoutPage(checkout: z.infer<typeof checkoutSchema>): string {
  const dollars = (checkout.amount / 100).toFixed(2);
  const hidden = (['session', 'top_up', 'amount'] as const)
    .map((name) => `<input type="hidden" name="${name}" value="${String(checkout[name])}">`).join('');
  return `<!doctype html><meta charset="utf-8"><title>Fake checkout</title>
<h1>Fake checkout (test mode, local only)</h1>
<p>Top-up ${checkout.top_up}: $${dollars}</p>
<form method="post" action="${FAKE_CHECKOUT_PATH}">${hidden}
<button name="result" value="pay">Pay</button> <button name="result" value="cancel">Cancel</button></form>`;
}

function buildCompletedEvent(checkout: z.infer<typeof checkoutSchema>): string {
  return JSON.stringify({
    id: `evt_local_${generateRandomToken(12)}`,
    object: 'event',
    type: 'checkout.session.completed',
    livemode: false,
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
    return c.html(renderCheckoutPage(checkout.data));
  });
  app.post(FAKE_CHECKOUT_PATH, async (c) => {
    refuseInProduction(c);
    const deps = c.var.deps;
    const form = resultSchema.safeParse(Object.fromEntries(await c.req.formData()));
    if (!form.success) throw createAppError('ERR_INVALID_REQUEST');
    if (form.data.result === 'pay') {
      const payload = buildCompletedEvent(form.data);
      const secret = deps.payments.webhookSecrets.test;
      if (secret === null) throw createAppError('ERR_CONFIG_INVALID');
      const signature = await signStripePayload(secret, payload, Math.floor(deps.clock.now().getTime() / 1000));
      await receiveStripeWebhook(deps, { mode: 'test', payload, signature });
    }
    const outcome = form.data.result === 'pay' ? 'success' : 'cancel';
    return c.redirect(`${deps.origins.app}${TOP_UP_RETURN_PATH}?mode=test&top_up=${form.data.top_up}&checkout=${outcome}`, 303);
  });
  return app;
}
