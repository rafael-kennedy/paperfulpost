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

export type AlertCode = typeof ALERT_LETTER_BUDGET | typeof ALERT_VERIFICATION_BUDGET | typeof ALERT_AUTH_EMAIL_BUDGET | typeof ALERT_SIGNER_EMAIL_BUDGET | typeof ALERT_STAFF_ADMIN_BOUND
  | typeof ALERT_STRIPE_REFUND_FAILED | typeof ALERT_STRIPE_REFUND_UNKNOWN | typeof ALERT_LOB_CREDENTIALS | typeof ALERT_LETTER_DEAD_LETTER
  | typeof ALERT_CLOSE_REFUND_OWED | typeof ALERT_CLOSE_DEAD_LETTER | typeof ALERT_SIGNER_EMAIL_FAILED;
