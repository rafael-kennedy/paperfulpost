// Stripe by fetch, with no SDK: Checkout Sessions for top-ups, refunds to
// card (for close), and the webhook's signature scheme and event shapes.
// Every Stripe answer and event is validated here, at the boundary.
// Local runs and CI use the fake provider, whose checkout page signs its
// completed event with the same scheme, so they run the real check.
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { generateRandomToken } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';

const STRIPE_API_ORIGIN = 'https://api.stripe.com';

type CheckoutRequest = {
  readonly topUpID: string;
  readonly accountID: string;
  readonly mode: Mode;
  readonly amountCents: number;
  readonly successURL: string;
  readonly cancelURL: string;
};

type CheckoutSession = { readonly sessionID: string; readonly checkoutURL: string };

type RefundRequest = {
  readonly topUpID: string;
  readonly paymentIntentID: string;
  readonly amountCents: number;
  readonly idempotencyKey: string;
};

// accepted: Stripe made (or, for a repeated idempotency key, returns) the
// refund. refused: Stripe answered with a 4xx that retrying cannot change,
// such as a charge past the refund window. A 408, 409, 429, 5xx or a
// network failure throws, so the caller's task retries.
type RefundOutcome =
  | { readonly kind: 'accepted'; readonly refundID: string; readonly status: string }
  | { readonly kind: 'refused'; readonly httpStatus: number };

export type PaymentProvider = {
  readonly createCheckout: (request: CheckoutRequest) => Promise<CheckoutSession>;
  readonly createRefund: (request: RefundRequest) => Promise<RefundOutcome>;
  // Stripe's processing fee on a top-up's charge, which a refund does not
  // return, in cents. Throws when it cannot be read, so the caller retries.
  readonly readPaymentFee: (paymentIntentID: string) => Promise<number>;
};

// Each mode's provider (Stripe's test or live keys, or the fake) and its
// webhook endpoint's signing secret; null where not configured, which
// refuses top-ups and webhooks of that mode.
export type PaymentsConfig = {
  readonly providers: Readonly<Record<Mode, PaymentProvider | null>>;
  readonly webhookSecrets: Readonly<Record<Mode, string | null>>;
};

// The metadata key that marks a refund as ours (made by close through
// createRefund), naming its top-up.
const REFUND_TOP_UP_METADATA = 'pfp_top_up_id';
const TOP_UP_PRODUCT_NAME = 'paperfulpost balance top-up';

const sessionAnswerSchema = z.object({ id: z.string().min(1), url: z.url() });
const refundAnswerSchema = z.object({ id: z.string().min(1), status: z.string() });
const RETRYABLE_STATUSES = new Set([408, 409, 429]);
const PAYMENT_INTENT_ID = /^pi_[A-Za-z0-9_-]+$/u;
const paymentFeeAnswerSchema = z.object({
  latest_charge: z.object({ balance_transaction: z.object({ fee: z.number().int().nonnegative(), currency: z.literal('usd') }) }),
});

function encodeCheckoutForm(request: CheckoutRequest): string {
  return new URLSearchParams({
    mode: 'payment',
    'payment_method_types[0]': 'card',
    client_reference_id: request.topUpID,
    success_url: request.successURL,
    cancel_url: request.cancelURL,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(request.amountCents),
    'line_items[0][price_data][product_data][name]': TOP_UP_PRODUCT_NAME,
    'metadata[top_up_id]': request.topUpID,
    'metadata[account_id]': request.accountID,
    'metadata[mode]': request.mode,
    'payment_intent_data[metadata][top_up_id]': request.topUpID,
  }).toString();
}

// Stripe over fetch with one mode's secret key. Each call carries an
// idempotency key, so a retried call returns the first answer.
export function createStripePaymentProvider(secretKey: string, fetcher: (request: Request) => Promise<Response>): PaymentProvider {
  const post = async (path: string, body: string, idempotencyKey: string): Promise<Response> => fetcher(new Request(`${STRIPE_API_ORIGIN}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secretKey}`, 'content-type': 'application/x-www-form-urlencoded', 'idempotency-key': idempotencyKey },
    body,
  }));
  return {
    readPaymentFee: async (paymentIntentID) => {
      if (!PAYMENT_INTENT_ID.test(paymentIntentID)) throw createAppError('ERR_INTERNAL');
      const query = new URLSearchParams({ 'expand[]': 'latest_charge.balance_transaction' });
      const response = await fetcher(new Request(`${STRIPE_API_ORIGIN}/v1/payment_intents/${paymentIntentID}?${query.toString()}`, {
        headers: { authorization: `Bearer ${secretKey}` },
      }));
      if (!response.ok) throw createAppError('ERR_INTERNAL');
      return paymentFeeAnswerSchema.parse(await response.json()).latest_charge.balance_transaction.fee;
    },
    createCheckout: async (request) => {
      const response = await post('/v1/checkout/sessions', encodeCheckoutForm(request), `checkout:${request.topUpID}`);
      if (!response.ok) throw createAppError('ERR_INTERNAL');
      const session = sessionAnswerSchema.parse(await response.json());
      return { sessionID: session.id, checkoutURL: session.url };
    },
    createRefund: async (request) => {
      const form = new URLSearchParams({
        payment_intent: request.paymentIntentID,
        amount: String(request.amountCents),
        [`metadata[${REFUND_TOP_UP_METADATA}]`]: request.topUpID,
      });
      const response = await post('/v1/refunds', form.toString(), request.idempotencyKey);
      if (response.ok) {
        const refund = refundAnswerSchema.parse(await response.json());
        return { kind: 'accepted', refundID: refund.id, status: refund.status };
      }
      if (response.status >= 500 || RETRYABLE_STATUSES.has(response.status)) throw createAppError('ERR_INTERNAL');
      return { kind: 'refused', httpStatus: response.status };
    },
  };
}

// Local runs and CI: Checkout is the fake page at /dev/fake_checkout on
// the app origin (src/payments/fake-checkout-routes.ts), which posts a
// signed checkout.session.completed to the webhook of the session ID's
// mode. Refunds are accepted at once, and no fee is kept.
export function createFakePaymentProvider(appOrigin: string, mode: Mode = 'test'): PaymentProvider {
  return {
    readPaymentFee: async () => 0,
    createCheckout: async (request) => {
      const sessionID = `cs_${mode}_local_${generateRandomToken(12)}`;
      const query = new URLSearchParams({ session: sessionID, top_up: request.topUpID, amount: String(request.amountCents) });
      return { sessionID, checkoutURL: `${appOrigin}/dev/fake_checkout?${query.toString()}` };
    },
    createRefund: async () => ({ kind: 'accepted', refundID: `re_local_${generateRandomToken(12)}`, status: 'succeeded' }),
  };
}

// Stripe-Signature: "t=<unix seconds>,v1=<hex HMAC-SHA256 of `${t}.${body}`>",
// possibly with several v1 entries (a rolled secret) and other entries
// (v0, debugging metadata) that must be ignored.
const SIGNATURE_TOLERANCE_SECONDS = 300;
const encoder = new TextEncoder();

async function importStripeKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function decodeHex(text: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/u.test(text)) return null;
  return Uint8Array.from(text.match(/../gu) ?? [], (pair) => Number.parseInt(pair, 16));
}

export async function signStripePayload(secret: string, payload: string, timestamp: number): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', await importStripeKey(secret), encoder.encode(`${timestamp}.${payload}`));
  const hex = Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `t=${timestamp},v1=${hex}`;
}

function readSignatureHeader(header: string): { readonly timestamp: number; readonly signatures: readonly Uint8Array[] } | null {
  let timestamp = Number.NaN;
  const signatures: Uint8Array[] = [];
  for (const entry of header.split(',')) {
    const separator = entry.indexOf('=');
    const name = entry.slice(0, separator).trim();
    const value = entry.slice(separator + 1).trim();
    if (name === 't' && /^\d{1,12}$/u.test(value)) timestamp = Number(value);
    const bytes = name === 'v1' ? decodeHex(value) : null;
    if (bytes !== null) signatures.push(bytes);
  }
  return Number.isFinite(timestamp) && signatures.length > 0 ? { timestamp, signatures } : null;
}

// True when one v1 signature is the secret's HMAC of the exact body (each
// compared in constant time by WebCrypto) and the timestamp is within 5
// minutes of now either way.
export async function verifyStripeSignature(check: { readonly secret: string; readonly payload: string; readonly header: string | null; readonly now: Date }): Promise<boolean> {
  if (check.header === null) return false;
  const parsed = readSignatureHeader(check.header);
  if (parsed === null) return false;
  if (Math.abs(check.now.getTime() / 1000 - parsed.timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const key = await importStripeKey(check.secret);
  const message = encoder.encode(`${parsed.timestamp}.${check.payload}`);
  for (const signature of parsed.signatures) {
    if (await crypto.subtle.verify('HMAC', key, new Uint8Array(signature), message)) return true;
  }
  return false;
}

const envelopeSchema = z.object({ id: z.string().min(1), type: z.string(), livemode: z.boolean(), data: z.object({ object: z.unknown() }) });

const checkoutSessionSchema = z.object({
  id: z.string().min(1),
  client_reference_id: z.string().nullable(),
  amount_total: z.number().int().nullable(),
  currency: z.string().nullable(),
  payment_status: z.string(),
  payment_intent: z.string().nullable(),
});

const disputeSchema = z.object({
  id: z.string().min(1),
  payment_intent: z.string().nullable(),
  status: z.string(),
  balance_transactions: z.array(z.object({ id: z.string().min(1), amount: z.number().int(), fee: z.number().int(), currency: z.string() })),
});

const refundSchema = z.object({
  id: z.string().min(1),
  status: z.string().nullable(),
  amount: z.number().int(),
  currency: z.string(),
  metadata: z.record(z.string(), z.string()).nullable().optional(),
});

export type BalanceTransaction = { readonly id: string; readonly amountCents: number; readonly feeCents: number; readonly currency: string };

// The Stripe events the webhook acts on. Every other type is 'ignored'.
export type StripeEvent = { readonly eventID: string; readonly type: string; readonly livemode: boolean } & (
  | { readonly kind: 'checkout_completed'; readonly topUpID: string | null; readonly sessionID: string; readonly paid: boolean;
      readonly paymentIntentID: string | null; readonly amountCents: number | null; readonly currency: string | null }
  | { readonly kind: 'checkout_expired'; readonly topUpID: string | null; readonly sessionID: string }
  | { readonly kind: 'dispute_created' | 'dispute_funds' | 'dispute_closed'; readonly disputeID: string; readonly paymentIntentID: string | null;
      readonly status: string; readonly balanceTransactions: readonly BalanceTransaction[] }
  | { readonly kind: 'refund_updated'; readonly refundID: string; readonly status: string | null; readonly amountCents: number;
      readonly currency: string; readonly ours: boolean }
  | { readonly kind: 'ignored' }
);

type EventBody = StripeEvent extends infer E ? (E extends unknown ? Omit<E, 'eventID' | 'type' | 'livemode'> : never) : never;

function readCheckoutEvent(type: string, object: unknown): EventBody {
  const session = checkoutSessionSchema.parse(object);
  if (type === 'checkout.session.expired') return { kind: 'checkout_expired', topUpID: session.client_reference_id, sessionID: session.id };
  return {
    kind: 'checkout_completed', topUpID: session.client_reference_id, sessionID: session.id, paid: session.payment_status === 'paid',
    paymentIntentID: session.payment_intent, amountCents: session.amount_total, currency: session.currency,
  };
}

const DISPUTE_KINDS = {
  'charge.dispute.created': 'dispute_created',
  'charge.dispute.funds_withdrawn': 'dispute_funds',
  'charge.dispute.funds_reinstated': 'dispute_funds',
  'charge.dispute.closed': 'dispute_closed',
} as const;

function readDisputeEvent(kind: 'dispute_created' | 'dispute_funds' | 'dispute_closed', object: unknown): EventBody {
  const dispute = disputeSchema.parse(object);
  return {
    kind, disputeID: dispute.id, paymentIntentID: dispute.payment_intent, status: dispute.status,
    balanceTransactions: dispute.balance_transactions.map((entry) => ({ id: entry.id, amountCents: entry.amount, feeCents: entry.fee, currency: entry.currency })),
  };
}

function readEventBody(type: string, object: unknown): EventBody {
  if (type === 'checkout.session.completed' || type === 'checkout.session.expired') return readCheckoutEvent(type, object);
  if (type === 'charge.dispute.created' || type === 'charge.dispute.funds_withdrawn' || type === 'charge.dispute.funds_reinstated' || type === 'charge.dispute.closed') {
    return readDisputeEvent(DISPUTE_KINDS[type], object);
  }
  if (type === 'charge.refund.updated') {
    const refund = refundSchema.parse(object);
    return {
      kind: 'refund_updated', refundID: refund.id, status: refund.status, amountCents: refund.amount, currency: refund.currency,
      ours: refund.metadata?.[REFUND_TOP_UP_METADATA] !== undefined,
    };
  }
  return { kind: 'ignored' };
}

// A verified webhook body as one of our events. A body that is not JSON or
// does not have the shape of its type is ERR_INVALID_REQUEST.
export function parseStripeEvent(payload: string): StripeEvent {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch (error) {
    throw createAppError('ERR_INVALID_REQUEST', error);
  }
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) throw createAppError('ERR_INVALID_REQUEST');
  const { id, type, livemode, data } = envelope.data;
  try {
    return { eventID: id, type, livemode, ...readEventBody(type, data.object) };
  } catch (error) {
    throw createAppError('ERR_INVALID_REQUEST', error);
  }
}
