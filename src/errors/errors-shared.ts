// Rule 9: every error code is a constant whose value equals its name. Codes
// raised by database functions use the same names: the generic codes the
// shared server code uses, then paperfulpost's own codes from unit 1 on.
export const ERR_INVALID_REQUEST = 'ERR_INVALID_REQUEST';
export const ERR_CSRF_REJECTED = 'ERR_CSRF_REJECTED';
export const ERR_RATE_LIMITED = 'ERR_RATE_LIMITED';
export const ERR_CONFIG_INVALID = 'ERR_CONFIG_INVALID';
export const ERR_INTERNAL = 'ERR_INTERNAL';
export const ERR_NOT_FOUND = 'ERR_NOT_FOUND';
// Live keys and live requests are refused until plan C.
export const ERR_LIVE_MODE_UNAVAILABLE = 'ERR_LIVE_MODE_UNAVAILABLE';
export const ERR_CUSTODY_BODY_INVALID = 'ERR_CUSTODY_BODY_INVALID';
// A webhook delivery paired an event with another account's or mode's
// endpoint (R2-6): a bug, never a caller error.
export const ERR_DELIVERY_ACCOUNT_MISMATCH = 'ERR_DELIVERY_ACCOUNT_MISMATCH';
// A sealed value failed authentication: tampered, truncated, reordered, or
// opened under another account, mode or request.
export const ERR_VAULT_OPEN_FAILED = 'ERR_VAULT_OPEN_FAILED';

export const ERROR_HTTP_STATUS = {
  ERR_INVALID_REQUEST: 400,
  ERR_CSRF_REJECTED: 403,
  ERR_RATE_LIMITED: 429,
  ERR_CONFIG_INVALID: 500,
  ERR_INTERNAL: 500,
  ERR_NOT_FOUND: 404,
  ERR_LIVE_MODE_UNAVAILABLE: 401,
  ERR_CUSTODY_BODY_INVALID: 400,
  ERR_DELIVERY_ACCOUNT_MISMATCH: 500,
  ERR_VAULT_OPEN_FAILED: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_HTTP_STATUS;

export function isErrorCode(value: string): value is ErrorCode {
  return Object.hasOwn(ERROR_HTTP_STATUS, value);
}
