// One verified Stripe event, applied in one transaction as pfp_provider:
// the event ID is claimed (a repeat changes nothing), then the stripe_*
// function for its kind (payments-functions.sql) does the work. After the
// commit, balance.low events go to the webhooks queue and live-mode
// alerts to the operator. A credit to a closed account leaves its
// close_account task row to the task sweep, so the event touches the
// outbox marker that opens the sweep's gate.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { recordBalanceLow } from '@/billing/billing-contract';
import { DAY } from '@/clock/clock-contract';
import { queryRows, runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { touchOutboxMarker, type EventDeps, type MarkerStore } from '@/events/events-contract';
import { logEvent, METRIC_STRIPE_EVENT_REFUSED, type StripeEventRefusal } from '@/logging/logging-contract';
import type { AlertIDs } from '@/ops-alerts/ops-alerts-contract';
import { ALERT_STRIPE_REFUND_FAILED, ALERT_STRIPE_REFUND_UNKNOWN, type AlertCode } from '@/ops-alerts/ops-alerts-shared';
import type { BalanceTransaction, StripeEvent } from '@/payments/payments-contract';
import { enqueueOutboxRows, type WebhookQueue } from '@/webhooks/webhooks-contract';

export type StripeEventDeps = EventDeps & {
  // As pfp_provider.
  readonly providerDatabase: AppDatabase;
  readonly queue: WebhookQueue;
  // The DEADLINES KV namespace.
  readonly deadlines: MarkerStore;
  readonly alertOperator: (code: AlertCode, ids: AlertIDs) => Promise<unknown>;
};

// provider_events rows are deleted 90 days after they arrive.
const PROVIDER_EVENT_RETENTION_DAYS = 90;
// A lost dispute's destroy path runs 30 days after the loss.
const LOST_DISPUTE_DESTROY_DAYS = 30;

type Applied = { readonly outboxIDs: string[]; readonly alerts: { readonly code: AlertCode; readonly ids: AlertIDs }[] };

type Applying = { readonly tx: AppTransaction; readonly deps: StripeEventDeps; readonly mode: Mode; readonly applied: Applied };

function refuse(reason: StripeEventRefusal): void {
  logEvent({ level: 'info', metric: METRIC_STRIPE_EVENT_REFUSED, reason });
}

const outcomeSchema = z.object({ outcome: z.string(), account_id: z.string().nullable() });
const REFUSALS: readonly StripeEventRefusal[] = ['unknown_top_up', 'session_mismatch', 'amount_mismatch', 'currency_mismatch', 'unknown_payment'];

function noteOutcome(outcome: string): void {
  const refusal = REFUSALS.find((reason) => reason === outcome);
  if (refusal !== undefined) refuse(refusal);
}

async function applyCheckoutCompleted(applying: Applying, event: Extract<StripeEvent, { kind: 'checkout_completed' }>): Promise<void> {
  if (!event.paid || event.paymentIntentID === null) { refuse('not_paid'); return; }
  if (event.topUpID === null) { refuse('unknown_top_up'); return; }
  const rows = await queryRows(applying.tx, sql`select outcome, account_id from stripe_checkout_completed(${applying.mode}, ${event.topUpID},
    ${event.sessionID}, ${event.paymentIntentID}, ${event.amountCents}, ${event.currency})`);
  noteOutcome(outcomeSchema.parse(rows[0]).outcome);
}

async function applyCheckoutExpired(applying: Applying, event: Extract<StripeEvent, { kind: 'checkout_expired' }>): Promise<void> {
  if (event.topUpID === null) { refuse('unknown_top_up'); return; }
  await queryRows(applying.tx, sql`select stripe_checkout_expired(${applying.mode}, ${event.topUpID}, ${event.sessionID})`);
}

const fundsRowSchema = z.object({
  outcome: z.string(), account_id: z.string().nullable(), kind: z.string().nullable(),
  available_before: z.number().int().nullable(), available_after: z.number().int().nullable(),
});

// One balance transaction's entries; each debit may cross the account's
// low balance threshold.
async function applyBalanceTransaction(applying: Applying, paymentIntentID: string, entry: BalanceTransaction): Promise<void> {
  const { tx, deps, mode } = applying;
  const rows = await queryRows(tx, sql`select * from stripe_dispute_funds(${mode}, ${paymentIntentID}, ${entry.id},
    ${entry.amountCents}, ${entry.feeCents}, ${entry.currency})`);
  for (const raw of rows) {
    const row = fundsRowSchema.parse(raw);
    noteOutcome(row.outcome);
    if (row.account_id === null || row.available_before === null || row.available_after === null) continue;
    const low = await recordBalanceLow(tx, deps, {
      accountID: row.account_id, mode, outcome: { availableBefore: row.available_before, availableAfter: row.available_after },
    });
    if (low !== null) applying.applied.outboxIDs.push(low.outboxID);
  }
}

const textOutcomeSchema = z.object({ outcome: z.string() });

async function applyDispute(applying: Applying, event: Extract<StripeEvent, { kind: 'dispute_created' | 'dispute_funds' | 'dispute_closed' }>): Promise<void> {
  const { tx, deps, mode } = applying;
  if (event.paymentIntentID === null) { refuse('unknown_payment'); return; }
  if (event.kind === 'dispute_funds') {
    for (const entry of event.balanceTransactions) await applyBalanceTransaction(applying, event.paymentIntentID, entry);
    return undefined;
  }
  if (event.kind === 'dispute_created') {
    const rows = await queryRows(tx, sql`select stripe_dispute_created(${mode}, ${event.paymentIntentID}, ${event.disputeID}) as outcome`);
    noteOutcome(textOutcomeSchema.parse(rows[0]).outcome); return;
  }
  const rows = await queryRows(tx, sql`select stripe_dispute_closed(${mode}, ${event.paymentIntentID}, ${event.disputeID}, ${event.status}) as outcome`);
  const { outcome } = textOutcomeSchema.parse(rows[0]);
  noteOutcome(outcome);
  if (outcome !== 'lost' || mode !== 'live') return undefined;
  const now = deps.clock.now();
  return putDeadlineMarker(deps.deadlines, { dueAt: new Date(now.getTime() + LOST_DISPUTE_DESTROY_DAYS * DAY), granularity: 'hour' }, now);
}

async function applyRefundUpdated(applying: Applying, event: Extract<StripeEvent, { kind: 'refund_updated' }>): Promise<void> {
  const { tx, mode, applied } = applying;
  const rows = await queryRows(tx, sql`select outcome, account_id from stripe_refund_updated(${mode}, ${event.refundID}, ${event.status},
    ${event.amountCents}, ${event.currency}, ${event.ours})`);
  const row = outcomeSchema.parse(rows[0]);
  noteOutcome(row.outcome);
  if (mode !== 'live') return;
  if (row.outcome === 'refund_owed') applied.alerts.push({ code: ALERT_STRIPE_REFUND_FAILED, ids: { refund: event.refundID, ...(row.account_id === null ? {} : { account: row.account_id }) } });
  if (row.outcome === 'not_ours') applied.alerts.push({ code: ALERT_STRIPE_REFUND_UNKNOWN, ids: { refund: event.refundID } });
}

async function applyClaimed(applying: Applying, event: StripeEvent): Promise<void> {
  switch (event.kind) {
    case 'checkout_completed':
      return applyCheckoutCompleted(applying, event);
    case 'checkout_expired':
      return applyCheckoutExpired(applying, event);
    case 'dispute_created':
    case 'dispute_funds':
    case 'dispute_closed':
      return applyDispute(applying, event);
    case 'refund_updated':
      return applyRefundUpdated(applying, event);
    case 'ignored':
      return undefined;
  }
}

const claimSchema = z.object({ claimed: z.boolean() });

export async function applyStripeEvent(deps: StripeEventDeps, mode: Mode, event: StripeEvent): Promise<void> {
  if (event.kind === 'ignored') return;
  const applied: Applied = { outboxIDs: [], alerts: [] };
  await runInTransaction(deps.providerDatabase, { role: 'pfp_provider', apiKeyHMAC: null, clockOverride: deps.clock.override() }, async (tx) => {
    applied.outboxIDs.length = 0;
    applied.alerts.length = 0;
    const rows = await queryRows(tx, sql`select stripe_event_claim(${event.eventID}, ${event.type}) as claimed`);
    if (!claimSchema.parse(rows[0]).claimed) { refuse('duplicate'); return; }
    const now = deps.clock.now();
    await putDeadlineMarker(deps.deadlines, { dueAt: new Date(now.getTime() + PROVIDER_EVENT_RETENTION_DAYS * DAY), granularity: 'day' }, now);
    return applyClaimed({ tx, deps, mode, applied }, event);
  });
  await touchOutboxMarker(deps.outboxMarker, deps.clock.now());
  await enqueueOutboxRows(deps.queue, applied.outboxIDs);
  for (const alert of applied.alerts) await deps.alertOperator(alert.code, alert.ids);
}
