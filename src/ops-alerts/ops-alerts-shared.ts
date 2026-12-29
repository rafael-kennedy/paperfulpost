// Operator alert codes. Each is sent at most once an hour.
export const ALERT_AUTH_EMAIL_BUDGET = 'ALERT_AUTH_EMAIL_BUDGET';
export const ALERT_SIGNER_EMAIL_BUDGET = 'ALERT_SIGNER_EMAIL_BUDGET';
// Live mode only: the month's letters or address verifications reached the
// alert point.
export const ALERT_LETTER_BUDGET = 'ALERT_LETTER_BUDGET';
export const ALERT_VERIFICATION_BUDGET = 'ALERT_VERIFICATION_BUDGET';
export const ALERT_STAFF_ADMIN_BOUND = 'ALERT_STAFF_ADMIN_BOUND';
// Live mode only: a refund to card that Stripe reported failed (owed back
// by hand), and a refund not made by close (made from the Stripe
// dashboard, which the runbook bars).
export const ALERT_STRIPE_REFUND_FAILED = 'ALERT_STRIPE_REFUND_FAILED';
export const ALERT_STRIPE_REFUND_UNKNOWN = 'ALERT_STRIPE_REFUND_UNKNOWN';
// Lob refused our API key (401 or 403): every letter waits until it is
// fixed. A letter task that used its last retry: its request stays at
// printing, unrefunded, until the runbook re-drives it.
export const ALERT_LOB_CREDENTIALS = 'ALERT_LOB_CREDENTIALS';
export const ALERT_LETTER_DEAD_LETTER = 'ALERT_LETTER_DEAD_LETTER';
// Account close: live money it could not refund to card (owed by hand),
// and a close_account task out of retries, waiting in pfp-tasks-dlq.
export const ALERT_CLOSE_REFUND_OWED = 'ALERT_CLOSE_REFUND_OWED';
export const ALERT_CLOSE_DEAD_LETTER = 'ALERT_CLOSE_DEAD_LETTER';
// A committed delivery: "email" request whose signer email the provider
// refused: the signer got nothing and the caller does not know.
export const ALERT_SIGNER_EMAIL_FAILED = 'ALERT_SIGNER_EMAIL_FAILED';

// A webhook message used every retry and reached pfp-webhooks-dlq.
export const ALERT_WEBHOOK_DEAD_LETTER = 'ALERT_WEBHOOK_DEAD_LETTER';
// The hourly deadlines pass failed, or some of what was due could not be
// expired or deleted and waits for the next pass.
export const ALERT_DEADLINES_PASS_FAILED = 'ALERT_DEADLINES_PASS_FAILED';
// An event has waited over a minute behind an open transaction, so no
// account's event list can pass it.
export const ALERT_EVENTS_HORIZON_HELD = 'ALERT_EVENTS_HORIZON_HELD';
// Some returned envelopes could not be looked up in IV-MTR tonight; they are
// asked again tomorrow night.
export const ALERT_IMB_PULL_FAILED = 'ALERT_IMB_PULL_FAILED';
// A Lob or Stripe webhook delivery whose signature did not verify: a
// rotated secret we have not put, or someone probing the endpoint.
export const ALERT_LOB_SIGNATURE_FAILED = 'ALERT_LOB_SIGNATURE_FAILED';
export const ALERT_STRIPE_SIGNATURE_FAILED = 'ALERT_STRIPE_SIGNATURE_FAILED';

export type AlertCode = typeof ALERT_LETTER_BUDGET | typeof ALERT_VERIFICATION_BUDGET | typeof ALERT_AUTH_EMAIL_BUDGET | typeof ALERT_SIGNER_EMAIL_BUDGET | typeof ALERT_STAFF_ADMIN_BOUND
  | typeof ALERT_STRIPE_REFUND_FAILED | typeof ALERT_STRIPE_REFUND_UNKNOWN | typeof ALERT_LOB_CREDENTIALS | typeof ALERT_LETTER_DEAD_LETTER
  | typeof ALERT_CLOSE_REFUND_OWED | typeof ALERT_CLOSE_DEAD_LETTER | typeof ALERT_SIGNER_EMAIL_FAILED
  | typeof ALERT_WEBHOOK_DEAD_LETTER | typeof ALERT_DEADLINES_PASS_FAILED | typeof ALERT_EVENTS_HORIZON_HELD
  | typeof ALERT_IMB_PULL_FAILED | typeof ALERT_LOB_SIGNATURE_FAILED | typeof ALERT_STRIPE_SIGNATURE_FAILED;
