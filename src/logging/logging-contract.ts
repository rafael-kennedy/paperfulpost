// The one way Worker code writes a log line. An event is a closed shape of
// error codes, route paths, queue and job names, and counts, so no field can
// carry free text from a request or a database row (Security and privacy:
// the logger accepts only internal and public values, by type).
import { z } from 'zod';
import type { ErrorCode } from '@/errors/errors-shared';
import type { AlertCode } from '@/ops-alerts/ops-alerts-shared';

const DEBUG_FLAG = z.object({ PFP_DEBUG: z.literal(true) });

// Seconds the oldest committed event of a polled account has waited above
// the event list's horizon, logged past a minute.
export const METRIC_EVENTS_HORIZON_HELD = 'METRIC_EVENTS_HORIZON_HELD';
// A staff host request refused before any database call because its
// Access JWT was missing or failed a check, by the check it failed.
export const METRIC_STAFF_JWT_REFUSED = 'METRIC_STAFF_JWT_REFUSED';
// A staff row holding admin was bound to an Access subject.
export const METRIC_STAFF_ADMIN_BOUND = 'METRIC_STAFF_ADMIN_BOUND';

// A caller's email not sent: its connection, account or global budget is
// spent.
export const METRIC_EMAIL_REFUSED = 'METRIC_EMAIL_REFUSED';
// An operator alert, and whether it was sent, was a repeat within the
// hour, or failed.
export const METRIC_OPERATOR_ALERT = 'METRIC_OPERATOR_ALERT';
// A signed Stripe webhook event that changed nothing, by why: its
// signature or mode failed, it repeated, or it named something we do not
// hold or a different amount or currency.
export const METRIC_STRIPE_EVENT_REFUSED = 'METRIC_STRIPE_EVENT_REFUSED';

// A Lob webhook event that changed nothing, by why: its signature failed,
// it repeated, or it named no mailed request of ours (or another letter).
export const METRIC_LOB_EVENT_REFUSED = 'METRIC_LOB_EVENT_REFUSED';

// A create refused because a letter, verification or signer email budget
// is spent.
export const METRIC_OUTBOUND_REFUSED = 'METRIC_OUTBOUND_REFUSED';

// One deadline class in an hourly deadlines pass: how many due items it
// took, how many failed (left due for the next pass), and whether it hit
// the pass bound.
export const METRIC_DEADLINE_CLASS_RUN = 'METRIC_DEADLINE_CLASS_RUN';

export type StripeEventRefusal = 'signature' | 'mode' | 'duplicate' | 'unknown_top_up' | 'session_mismatch' | 'amount_mismatch'
  | 'currency_mismatch' | 'unknown_payment' | 'not_paid';

export type LobEventRefusal = 'signature' | 'duplicate' | 'unknown_request' | 'other_letter';

export type StaffJWTRefusal = 'missing' | 'malformed' | 'algorithm' | 'unknown_key' | 'signature' | 'audience' | 'issuer' | 'expired' | 'not_yet_valid' | 'claims';

export type LogEvent =
  | { readonly level: 'error'; readonly code: ErrorCode; readonly path: string }
  | { readonly level: 'error'; readonly code: ErrorCode; readonly queue: string }
  | { readonly level: 'info'; readonly metric: typeof METRIC_EVENTS_HORIZON_HELD; readonly seconds: number }
  | { readonly level: 'info'; readonly metric: typeof METRIC_STAFF_JWT_REFUSED; readonly reason: StaffJWTRefusal }
  | { readonly level: 'info'; readonly metric: typeof METRIC_STAFF_ADMIN_BOUND }
  | { readonly level: 'info'; readonly metric: typeof METRIC_EMAIL_REFUSED; readonly budget: 'auth' | 'signer'; readonly reason: 'connection_limited' | 'account_limited' | 'budget_exhausted' }
  | { readonly level: 'info'; readonly metric: typeof METRIC_OPERATOR_ALERT; readonly code: AlertCode; readonly outcome: 'sent' | 'repeat' | 'failed' }
  | { readonly level: 'info'; readonly metric: typeof METRIC_OUTBOUND_REFUSED; readonly budget: 'letter' | 'verification' | 'signer_email'; readonly reason: 'account' | 'global' }
  | { readonly level: 'info'; readonly metric: typeof METRIC_STRIPE_EVENT_REFUSED; readonly reason: StripeEventRefusal }
  | { readonly level: 'info'; readonly metric: typeof METRIC_LOB_EVENT_REFUSED; readonly reason: LobEventRefusal }
  | { readonly level: 'info'; readonly metric: typeof METRIC_DEADLINE_CLASS_RUN; readonly deadline: string; readonly processed: number; readonly failed: number; readonly bounded: boolean };

export function logEvent(event: LogEvent): void {
  const line = JSON.stringify(event);
  if (event.level === 'error') console.error(line);
  else console.log(line);
}

// Tests set PFP_DEBUG to see the cause of a 500, which there holds fake data
// only. Nothing in a Worker sets it.
export function logDebugCause(error: unknown): void {
  if (!DEBUG_FLAG.safeParse(globalThis).success) return;
  console.error(error, error instanceof Error ? error.cause : undefined);
}
