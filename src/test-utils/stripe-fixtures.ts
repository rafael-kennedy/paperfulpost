// Stripe as tests meet it: api.stripe.com answered through the fake
// fetcher, and webhook events signed with the test app's per-mode secret
// and posted to /webhooks/stripe/{mode}, so every test runs the real
// client and the real signature check.
import type { Mode } from '@/accounts/accounts-shared';
import { topUpsTable } from '@/payments/payments-schema';
import { generateTopUp } from '@/payments/generate-top-up';
import { signStripePayload } from '@/payments/payments-contract';
import { generateOpaqueText } from '@/seed/generate-random-text';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import type { ScenarioContext } from '@/seed/scenarios/scenario-builders';
import { TEST_ORIGINS, TEST_STRIPE_WEBHOOK_SECRETS, type TestApp } from '@/test-utils/setup-app';

const STRIPE_CHECKOUT_URL = 'https://api.stripe.com/v1/checkout/sessions';

export type CheckoutCall = { readonly form: URLSearchParams; readonly headers: Headers };

// Answers Checkout Session creation with a new session per call; the
// returned list collects each call's form and headers.
export function answerStripeCheckout(app: TestApp): CheckoutCall[] {
  const calls: CheckoutCall[] = [];
  app.fetcher.handlers.set(STRIPE_CHECKOUT_URL, async (request) => {
    calls.push({ form: new URLSearchParams(await request.text()), headers: request.headers });
    const id = `cs_fixture_${calls.length}`;
    return Response.json({ id, object: 'checkout.session', url: `https://checkout.stripe.test/c/pay/${id}` });
  });
  return calls;
}

export type StripeEventFixture = { readonly id?: string; readonly type: string; readonly livemode: boolean; readonly object: Readonly<Record<string, unknown>> };

let eventCount = 0;

// Signs and posts one event; the HTTP status. A new event ID unless the
// fixture names one (a redelivery).
export async function postStripeEvent(
  app: TestApp,
  delivery: { readonly mode: Mode; readonly event: StripeEventFixture },
  options: { readonly secret?: string; readonly signedAt?: Date } = {},
): Promise<number> {
  const { mode, event: fixture } = delivery;
  eventCount += 1;
  const payload = JSON.stringify({ id: fixture.id ?? `evt_fixture_${eventCount}`, object: 'event', type: fixture.type, livemode: fixture.livemode, data: { object: fixture.object } });
  const signedAt = options.signedAt ?? app.clock.now();
  const signature = await signStripePayload(options.secret ?? TEST_STRIPE_WEBHOOK_SECRETS[mode], payload, Math.floor(signedAt.getTime() / 1000));
  const response = await app.api.request(`${TEST_ORIGINS.app}/webhooks/stripe/${mode}`, {
    method: 'POST', body: payload, headers: { 'content-type': 'application/json', 'stripe-signature': signature, 'cf-connecting-ip': '198.51.100.40' },
  });
  return response.status;
}

export function checkoutCompletedEvent(session: {
  readonly mode: Mode; readonly topUpID: string; readonly sessionID: string; readonly amountCents: number; readonly currency?: string;
}): StripeEventFixture {
  return {
    type: 'checkout.session.completed', livemode: session.mode === 'live',
    object: {
      id: session.sessionID, object: 'checkout.session', client_reference_id: session.topUpID, amount_total: session.amountCents,
      currency: session.currency ?? 'usd', payment_status: 'paid', payment_intent: `pi_fixture_${session.topUpID}`,
    },
  };
}

export type BalanceTransactionFixture = { readonly id: string; readonly amount: number; readonly fee: number };

export function disputeEvent(type: string, dispute: {
  readonly mode: Mode; readonly disputeID: string; readonly paymentIntentID: string; readonly status: string;
  readonly balanceTransactions?: readonly BalanceTransactionFixture[];
}): StripeEventFixture {
  return {
    type, livemode: dispute.mode === 'live',
    object: {
      id: dispute.disputeID, object: 'dispute', payment_intent: dispute.paymentIntentID, status: dispute.status, currency: 'usd',
      balance_transactions: (dispute.balanceTransactions ?? []).map((entry) => ({ ...entry, object: 'balance_transaction', currency: 'usd' })),
    },
  };
}

export function refundUpdatedEvent(refund: {
  readonly mode: Mode; readonly refundID: string; readonly status: string; readonly amountCents: number; readonly topUpID: string | null;
}): StripeEventFixture {
  return {
    type: 'charge.refund.updated', livemode: refund.mode === 'live',
    object: {
      id: refund.refundID, object: 'refund', status: refund.status, amount: refund.amountCents, currency: 'usd',
      metadata: refund.topUpID === null ? {} : { pfp_top_up_id: refund.topUpID },
    },
  };
}

// A paid top-up credited through ledger_append, as the database owner
// arranges it; its payment intent is what disputes and refunds name.
export async function seedPaidTopUp(
  context: ScenarioContext,
  topUp: { readonly accountID: string; readonly mode: Mode; readonly amountCents: number },
): Promise<{ readonly topUpID: string; readonly paymentIntentID: string }> {
  const row = generateTopUp({
    ...topUp, checkoutSessionID: `cs_${topUp.mode}_${generateOpaqueText(context.rng, 40)}`, paymentIntentID: `pi_${generateOpaqueText(context.rng, 24)}`,
    createdAt: context.now, paidAt: context.now,
  }, context.rng);
  await insertGeneratedRow(context.sql, topUpsTable, row);
  await context.sql(`select ledger_append($1, $2, 'top_up', $3, null, $4, $5, null)`, [topUp.accountID, topUp.mode, topUp.amountCents, row.id, row.checkoutSessionID]);
  return { topUpID: row.id, paymentIntentID: row.paymentIntentID ?? '' };
}
