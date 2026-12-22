// Audit actions (rule 9). The database writes them (app_audit, from
// triggers and admin functions); check-codes fails if SQL names an action
// not listed here.
export const AUDIT_API_KEY_CREATED = 'AUDIT_API_KEY_CREATED';
export const AUDIT_API_KEY_REVOKED = 'AUDIT_API_KEY_REVOKED';
export const AUDIT_WEBHOOK_ENDPOINT_CREATED = 'AUDIT_WEBHOOK_ENDPOINT_CREATED';
export const AUDIT_WEBHOOK_ENDPOINT_UPDATED = 'AUDIT_WEBHOOK_ENDPOINT_UPDATED';
export const AUDIT_WEBHOOK_ENDPOINT_DELETED = 'AUDIT_WEBHOOK_ENDPOINT_DELETED';
export const AUDIT_WEBHOOK_SECRET_ISSUED = 'AUDIT_WEBHOOK_SECRET_ISSUED';
export const AUDIT_REQUEST_DATA_DELETED = 'AUDIT_REQUEST_DATA_DELETED';
export const AUDIT_SIGNER_LINK_ROTATED = 'AUDIT_SIGNER_LINK_ROTATED';
export const AUDIT_ACCOUNT_SETTING_CHANGED = 'AUDIT_ACCOUNT_SETTING_CHANGED';

// Staff identity: an Access subject bound to its granted staff row, one
// event per Access login, and a verified login with no usable staff row.
export const AUDIT_STAFF_SUBJECT_BOUND = 'AUDIT_STAFF_SUBJECT_BOUND';
export const AUDIT_STAFF_SIGNED_IN = 'AUDIT_STAFF_SIGNED_IN';
export const AUDIT_STAFF_ACCESS_REFUSED = 'AUDIT_STAFF_ACCESS_REFUSED';

// The staff intake (src/intake/intake-functions.sql): a pickup logged, an
// envelope opened, a claim taken or released, a scan with no match sent
// to the unmatched list, an intake split, and every document view.
export const AUDIT_STAFF_PICKUP_LOGGED = 'AUDIT_STAFF_PICKUP_LOGGED';
export const AUDIT_STAFF_INTAKE_OPENED = 'AUDIT_STAFF_INTAKE_OPENED';
export const AUDIT_STAFF_INTAKE_CLAIMED = 'AUDIT_STAFF_INTAKE_CLAIMED';
export const AUDIT_STAFF_INTAKE_RELEASED = 'AUDIT_STAFF_INTAKE_RELEASED';
export const AUDIT_STAFF_INTAKE_UNMATCHED = 'AUDIT_STAFF_INTAKE_UNMATCHED';
export const AUDIT_STAFF_INTAKE_SPLIT = 'AUDIT_STAFF_INTAKE_SPLIT';
export const AUDIT_STAFF_DOCUMENT_VIEWED = 'AUDIT_STAFF_DOCUMENT_VIEWED';
// An admin re-opening a split intake for a verifier's correction
// (src/intake/intake-check-functions.sql).
export const AUDIT_STAFF_INTAKE_REOPENED = 'AUDIT_STAFF_INTAKE_REOPENED';
// The custodian's work (src/originals/originals-functions.sql): an intake
// closed once its paper is filed or shredded (or an unmatched one
// shredded), and a release address read for its label.
export const AUDIT_STAFF_INTAKE_CLOSED = 'AUDIT_STAFF_INTAKE_CLOSED';
export const AUDIT_STAFF_RELEASE_ADDRESS_VIEWED = 'AUDIT_STAFF_RELEASE_ADDRESS_VIEWED';
export const AUDIT_RELEASE_ADDRESS_VIEWED = 'AUDIT_RELEASE_ADDRESS_VIEWED';

// Dashboard sign-in (src/auth/auth-functions.sql). Rows name the account
// user, never the email.
export const AUDIT_SIGN_UP_COMPLETED = 'AUDIT_SIGN_UP_COMPLETED';
export const AUDIT_SIGN_UP_EXISTING_EMAIL = 'AUDIT_SIGN_UP_EXISTING_EMAIL';
export const AUDIT_SIGNED_IN = 'AUDIT_SIGNED_IN';
export const AUDIT_SIGNED_OUT = 'AUDIT_SIGNED_OUT';
export const AUDIT_SECOND_FACTOR_PASSED = 'AUDIT_SECOND_FACTOR_PASSED';
export const AUDIT_SECOND_FACTOR_FAILED = 'AUDIT_SECOND_FACTOR_FAILED';
export const AUDIT_RECOVERY_CODE_USED = 'AUDIT_RECOVERY_CODE_USED';
export const AUDIT_STEP_UP = 'AUDIT_STEP_UP';
export const AUDIT_PASSWORD_RESET = 'AUDIT_PASSWORD_RESET';
export const AUDIT_PASSWORD_CHANGED = 'AUDIT_PASSWORD_CHANGED';
export const AUDIT_EMAIL_CHANGE_STARTED = 'AUDIT_EMAIL_CHANGE_STARTED';
export const AUDIT_EMAIL_CHANGED = 'AUDIT_EMAIL_CHANGED';
export const AUDIT_MFA_ENABLED = 'AUDIT_MFA_ENABLED';
export const AUDIT_MFA_REMOVED = 'AUDIT_MFA_REMOVED';
export const AUDIT_RECOVERY_CODES_REGENERATED = 'AUDIT_RECOVERY_CODES_REGENERATED';

// The go-live gate and account holds (src/legal/legal-functions.sql,
// src/accounts/accounts-functions.sql).
export const AUDIT_LEGAL_ACCEPTED = 'AUDIT_LEGAL_ACCEPTED';
export const AUDIT_ACCOUNT_FROZEN = 'AUDIT_ACCOUNT_FROZEN';
export const AUDIT_ACCOUNT_FREEZE_LOST = 'AUDIT_ACCOUNT_FREEZE_LOST';
export const AUDIT_ACCOUNT_UNFROZEN = 'AUDIT_ACCOUNT_UNFROZEN';

// Top-ups and the Stripe webhook (src/payments/payments-functions.sql).
export const AUDIT_TOP_UP_CREATED = 'AUDIT_TOP_UP_CREATED';
export const AUDIT_TOP_UP_PAID = 'AUDIT_TOP_UP_PAID';
export const AUDIT_TOP_UP_DISPUTE = 'AUDIT_TOP_UP_DISPUTE';
export const AUDIT_REFUND_FAILED = 'AUDIT_REFUND_FAILED';

// Admin work (src/admin/admin-functions.sql): staff roles, suspension, a
// request bound to an admin's transaction (cancel, legal hold), legal
// holds, the unmatched-mail search, test accounts made in the console,
// and the production admin command's ledger adjustments and task
// re-drives.
export const AUDIT_STAFF_ROLE_GRANTED = 'AUDIT_STAFF_ROLE_GRANTED';
export const AUDIT_STAFF_ROLE_REVOKED = 'AUDIT_STAFF_ROLE_REVOKED';
export const AUDIT_STAFF_SUBJECT_CLEARED = 'AUDIT_STAFF_SUBJECT_CLEARED';
export const AUDIT_STAFF_ACCOUNT_SUSPENDED = 'AUDIT_STAFF_ACCOUNT_SUSPENDED';
export const AUDIT_STAFF_ACCOUNT_UNSUSPENDED = 'AUDIT_STAFF_ACCOUNT_UNSUSPENDED';
export const AUDIT_STAFF_REQUEST_BOUND = 'AUDIT_STAFF_REQUEST_BOUND';
export const AUDIT_STAFF_LEGAL_HOLD_SET = 'AUDIT_STAFF_LEGAL_HOLD_SET';
export const AUDIT_STAFF_LEGAL_HOLD_RELEASED = 'AUDIT_STAFF_LEGAL_HOLD_RELEASED';
export const AUDIT_STAFF_UNMATCHED_SEARCHED = 'AUDIT_STAFF_UNMATCHED_SEARCHED';
export const AUDIT_STAFF_UNMATCHED_REOPENED = 'AUDIT_STAFF_UNMATCHED_REOPENED';
export const AUDIT_STAFF_TEST_ACCOUNT_CREATED = 'AUDIT_STAFF_TEST_ACCOUNT_CREATED';
export const AUDIT_LEDGER_ADJUSTED = 'AUDIT_LEDGER_ADJUSTED';
export const AUDIT_TASK_REDRIVEN = 'AUDIT_TASK_REDRIVEN';

// Retention (src/deadlines/retention-functions.sql): a closed account's
// users and profile deleted 30 days after the close, and its own row 7
// years after it.
export const AUDIT_ACCOUNT_DATA_DELETED = 'AUDIT_ACCOUNT_DATA_DELETED';

// Account close and export (src/account-close/account-close-functions.sql).
export const AUDIT_ACCOUNT_CLOSE_STARTED = 'AUDIT_ACCOUNT_CLOSE_STARTED';
export const AUDIT_ACCOUNT_CLOSED = 'AUDIT_ACCOUNT_CLOSED';
export const AUDIT_REFUND_TO_CARD = 'AUDIT_REFUND_TO_CARD';
export const AUDIT_REFUND_REFUSED = 'AUDIT_REFUND_REFUSED';
export const AUDIT_REFUND_OWED = 'AUDIT_REFUND_OWED';
export const AUDIT_ACCOUNT_EXPORTED = 'AUDIT_ACCOUNT_EXPORTED';
export const AUDIT_ACCOUNT_EXPORT_FAILED = 'AUDIT_ACCOUNT_EXPORT_FAILED';
