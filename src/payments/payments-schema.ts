import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';

const timestamps = { withTimezone: true } as const;

// One Stripe Checkout top-up. The row is written before the Checkout
// Session (its ID is the session's client_reference_id), so the session
// ID is null until Stripe answers. Refunds and disputes are tied back
// through the payment intent; nothing about the payer is saved at Stripe.
export const topUpsTable = pgTable('top_ups', {
  id: text('id').primaryKey(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  amountCents: integer('amount_cents').notNull(),
  checkoutSessionID: text('checkout_session_id'),
  paymentIntentID: text('payment_intent_id'),
  status: text('status').notNull().default('pending'),
  disputeStatus: text('dispute_status'),
  refundedCents: integer('refunded_cents').notNull().default(0),
  // A refund to card that account close has chosen and not yet recorded:
  // its amount and the Stripe fee taken with it. Set before Stripe is
  // called, so a retried close sends the same amount under the same
  // idempotency key, and cleared when Stripe's answer is recorded.
  closeRefundCents: integer('close_refund_cents'),
  closeFeeCents: integer('close_fee_cents'),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  paidAt: timestamp('paid_at', timestamps),
}, (t) => [
  uniqueIndex('top_ups_checkout_session_unique').on(t.checkoutSessionID),
  index('top_ups_account_idx').on(t.accountID, t.mode, t.createdAt),
  index('top_ups_payment_intent_idx').on(t.paymentIntentID),
  check('top_ups_id_prefix', sql`${t.id} like 'tu\\_%'`),
  check('top_ups_mode', sql`${t.mode} in ('test', 'live')`),
  check('top_ups_status', sql`${t.status} in ('pending', 'paid', 'expired')`),
  check('top_ups_paid', sql`(${t.status} = 'paid') = (${t.paidAt} is not null) and (${t.status} <> 'paid' or ${t.paymentIntentID} is not null)`),
  check('top_ups_dispute_status', sql`${t.disputeStatus} is null or (${t.status} = 'paid' and ${t.disputeStatus} in ('open', 'won', 'warning_closed', 'lost'))`),
  check('top_ups_amounts', sql`${t.amountCents} > 0 and ${t.refundedCents} >= 0 and ${t.refundedCents} <= ${t.amountCents}`),
  check('top_ups_close_refund', sql`(${t.closeRefundCents} is null) = (${t.closeFeeCents} is null)
    and (${t.closeRefundCents} is null or (${t.status} = 'paid' and ${t.closeRefundCents} > 0 and ${t.closeFeeCents} >= 0
      and ${t.refundedCents} + ${t.closeRefundCents} <= ${t.amountCents}))`),
]);

export const topUpsClassified = classifyTable(topUpsTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  amountCents: { classification: 'confidential' },
  checkoutSessionID: { classification: 'internal' },
  paymentIntentID: { classification: 'internal' },
  status: { classification: 'confidential' },
  disputeStatus: { classification: 'confidential' },
  refundedCents: { classification: 'confidential' },
  closeRefundCents: { classification: 'confidential' },
  closeFeeCents: { classification: 'confidential' },
  createdAt: { classification: 'internal' },
  paidAt: { classification: 'internal' },
});

// Stripe and Lob webhook event IDs already handled, so a redelivered event
// changes nothing. Kept 90 days, then deleted by the deadlines Worker.
export const providerEventsTable = pgTable('provider_events', {
  provider: text('provider').notNull(),
  eventID: text('event_id').notNull(),
  type: text('type').notNull(),
  receivedAt: timestamp('received_at', timestamps).notNull().defaultNow(),
}, (t) => [
  primaryKey({ name: 'provider_events_pkey', columns: [t.provider, t.eventID] }),
  check('provider_events_provider', sql`${t.provider} in ('stripe', 'lob')`),
]);

export const providerEventsClassified = classifyTable(providerEventsTable, {
  provider: { classification: 'internal' },
  eventID: { classification: 'internal' },
  type: { classification: 'internal' },
  receivedAt: { classification: 'internal' },
});
