// Rule 9: every error code is a constant whose value equals its name. Codes
// raised by database functions use the same names. Only the generic codes the
// shared server code uses live here; unit 1 adds paperfulpost's own codes.
export const ERR_INVALID_REQUEST = 'ERR_INVALID_REQUEST';
export const ERR_CSRF_REJECTED = 'ERR_CSRF_REJECTED';
export const ERR_RATE_LIMITED = 'ERR_RATE_LIMITED';
export const ERR_CONFIG_INVALID = 'ERR_CONFIG_INVALID';
export const ERR_INTERNAL = 'ERR_INTERNAL';

export const ERROR_HTTP_STATUS = {
  ERR_INVALID_REQUEST: 400,
  ERR_CSRF_REJECTED: 403,
  ERR_RATE_LIMITED: 429,
  ERR_CONFIG_INVALID: 500,
  ERR_INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_HTTP_STATUS;

export function isErrorCode(value: string): value is ErrorCode {
  return Object.hasOwn(ERROR_HTTP_STATUS, value);
}
