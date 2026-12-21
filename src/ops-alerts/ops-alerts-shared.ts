// Operator alert codes. Each is sent at most once an hour.
export const ALERT_AUTH_EMAIL_BUDGET = 'ALERT_AUTH_EMAIL_BUDGET';
export const ALERT_SIGNER_EMAIL_BUDGET = 'ALERT_SIGNER_EMAIL_BUDGET';
export const ALERT_STAFF_ADMIN_BOUND = 'ALERT_STAFF_ADMIN_BOUND';

export type AlertCode = typeof ALERT_AUTH_EMAIL_BUDGET | typeof ALERT_SIGNER_EMAIL_BUDGET | typeof ALERT_STAFF_ADMIN_BOUND;
