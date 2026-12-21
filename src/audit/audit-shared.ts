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
