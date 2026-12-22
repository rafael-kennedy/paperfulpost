// Rule 9: every error code is a constant whose value equals its name. Codes
// raised by database functions use the same names.
export const ERR_INVALID_REQUEST = 'ERR_INVALID_REQUEST';
export const ERR_PARAMETER_MISSING = 'ERR_PARAMETER_MISSING';
export const ERR_CSRF_REJECTED = 'ERR_CSRF_REJECTED';
// A signer page download link with a bad signature or past its expiry.
export const ERR_FILE_LINK_INVALID = 'ERR_FILE_LINK_INVALID';
export const ERR_RATE_LIMITED = 'ERR_RATE_LIMITED';
export const ERR_CONFIG_INVALID = 'ERR_CONFIG_INVALID';
export const ERR_INTERNAL = 'ERR_INTERNAL';
export const ERR_NOT_FOUND = 'ERR_NOT_FOUND';
export const ERR_ROUTE_NOT_FOUND = 'ERR_ROUTE_NOT_FOUND';
export const ERR_UNSUPPORTED_MEDIA_TYPE = 'ERR_UNSUPPORTED_MEDIA_TYPE';
// Live keys and live dashboard sessions while live mode is switched off
// for the platform (platform_settings.live_mode_enabled).
export const ERR_LIVE_MODE_UNAVAILABLE = 'ERR_LIVE_MODE_UNAVAILABLE';
export const ERR_API_KEY_MISSING = 'ERR_API_KEY_MISSING';
export const ERR_API_KEY_INVALID = 'ERR_API_KEY_INVALID';
export const ERR_API_VERSION_INVALID = 'ERR_API_VERSION_INVALID';
export const ERR_IDEMPOTENCY_KEY_REUSED = 'ERR_IDEMPOTENCY_KEY_REUSED';
export const ERR_IDEMPOTENCY_KEY_IN_USE = 'ERR_IDEMPOTENCY_KEY_IN_USE';
// extend_original and release_original on a request whose paper is not in
// a sleeve: not filed yet, not a closed request, shredded or released.
export const ERR_ORIGINAL_NOT_HELD = 'ERR_ORIGINAL_NOT_HELD';
// extend_original once held_until has passed.
export const ERR_HOLD_ENDED = 'ERR_HOLD_ENDED';
// release_original when a release was already confirmed or mailed.
export const ERR_ORIGINAL_RELEASE_EXISTS = 'ERR_ORIGINAL_RELEASE_EXISTS';
export const ERR_FEATURE_UNAVAILABLE = 'ERR_FEATURE_UNAVAILABLE';
export const ERR_TEST_MODE_DAILY_LIMIT = 'ERR_TEST_MODE_DAILY_LIMIT';
// A live charge larger than the account's available balance.
export const ERR_INSUFFICIENT_BALANCE = 'ERR_INSUFFICIENT_BALANCE';
export const ERR_ENDPOINT_LIMIT_REACHED = 'ERR_ENDPOINT_LIMIT_REACHED';
export const ERR_EMBED_ORIGIN_LIMIT_REACHED = 'ERR_EMBED_ORIGIN_LIMIT_REACHED';
export const ERR_SETTING_INVALID = 'ERR_SETTING_INVALID';
export const ERR_ADDRESS_UNDELIVERABLE = 'ERR_ADDRESS_UNDELIVERABLE';
// mail_with_return_envelope with more sheets than its envelope holds.
export const ERR_PAGE_LIMIT_FOR_RETURN_ENVELOPE = 'ERR_PAGE_LIMIT_FOR_RETURN_ENVELOPE';
// The month's live letters or address verifications, the account's share or
// the platform's cap, are used up.
export const ERR_OUTBOUND_CAPACITY = 'ERR_OUTBOUND_CAPACITY';
export const ERR_REQUEST_OPEN = 'ERR_REQUEST_OPEN';
export const ERR_LEGAL_HOLD = 'ERR_LEGAL_HOLD';
export const ERR_REQUEST_NOT_CANCELABLE = 'ERR_REQUEST_NOT_CANCELABLE';
// A test helper advance to a status the request cannot reach from its
// current one.
export const ERR_TRANSITION_INVALID = 'ERR_TRANSITION_INVALID';
export const ERR_REQUEST_DATA_DELETED = 'ERR_REQUEST_DATA_DELETED';
export const ERR_LINKS_UNAVAILABLE = 'ERR_LINKS_UNAVAILABLE';
export const ERR_FILE_NOT_PDF = 'ERR_FILE_NOT_PDF';
export const ERR_FILE_TOO_LARGE = 'ERR_FILE_TOO_LARGE';
export const ERR_FILE_ALREADY_USED = 'ERR_FILE_ALREADY_USED';
export const ERR_PDF_ENCRYPTED = 'ERR_PDF_ENCRYPTED';
export const ERR_PDF_TOO_MANY_PAGES = 'ERR_PDF_TOO_MANY_PAGES';
export const ERR_PDF_UNPROCESSABLE = 'ERR_PDF_UNPROCESSABLE';
// A PDF over 15 MB that only the full rewrite can stamp.
export const ERR_PDF_REWRITE_TOO_LARGE = 'ERR_PDF_REWRITE_TOO_LARGE';
// A text tag or an anchor that cannot be placed on a page.
export const ERR_SIGNATURE_FIELD_NOT_FOUND = 'ERR_SIGNATURE_FIELD_NOT_FOUND';
export const ERR_URL_REFUSED = 'ERR_URL_REFUSED';
export const ERR_URL_FETCH_FAILED = 'ERR_URL_FETCH_FAILED';
export const ERR_CUSTODY_BODY_INVALID = 'ERR_CUSTODY_BODY_INVALID';
// A webhook delivery paired an event with another account's or mode's
// endpoint: a bug, never a caller error.
export const ERR_DELIVERY_ACCOUNT_MISMATCH = 'ERR_DELIVERY_ACCOUNT_MISMATCH';
// A sealed value failed authentication: tampered, truncated, reordered, or
// opened under another account, mode or request.
export const ERR_VAULT_OPEN_FAILED = 'ERR_VAULT_OPEN_FAILED';
// The staff host: no valid Cloudflare Access login, or a verified login
// with no usable staff row.
export const ERR_STAFF_ACCESS_REFUSED = 'ERR_STAFF_ACCESS_REFUSED';
// A staff action by someone without an unrevoked grant of the role it
// needs, or by a disabled staff member.
export const ERR_STAFF_ROLE_REQUIRED = 'ERR_STAFF_ROLE_REQUIRED';
// An intake claim refused: the caller lacks the role for the intake's next
// step, another staff member holds it, or the caller already holds one.
export const ERR_STAFF_CLAIM_REFUSED = 'ERR_STAFF_CLAIM_REFUSED';
// A step on an intake the caller does not hold an open claim on.
export const ERR_STAFF_CLAIM_REQUIRED = 'ERR_STAFF_CLAIM_REQUIRED';
// An outcome asked for before every page of the return has its content
// check and every field on them its field check.
export const ERR_CHECKS_INCOMPLETE = 'ERR_CHECKS_INCOMPLETE';
// Dashboard sign-in (the auth Worker). A wrong password and an unknown
// email share one code, so the answer never tells which emails exist.
export const ERR_NOT_SIGNED_IN = 'ERR_NOT_SIGNED_IN';
export const ERR_SIGN_IN_FAILED = 'ERR_SIGN_IN_FAILED';
export const ERR_SECOND_FACTOR_INVALID = 'ERR_SECOND_FACTOR_INVALID';
export const ERR_LINK_INVALID = 'ERR_LINK_INVALID';
export const ERR_BOT_CHECK_FAILED = 'ERR_BOT_CHECK_FAILED';
// A sensitive change needs a password (or a TOTP code with MFA on)
// entered on this session within the last 10 minutes.
export const ERR_STEP_UP_REQUIRED = 'ERR_STEP_UP_REQUIRED';
// Sign up stays shut until a terms, DPA and AUP version is in effect.
export const ERR_TERMS_UNAVAILABLE = 'ERR_TERMS_UNAVAILABLE';
export const ERR_MFA_STATE_INVALID = 'ERR_MFA_STATE_INVALID';
// A new live request, key or webhook endpoint, or a live charge, for an
// account that has not finished the go-live checklist (current terms, DPA
// and AUP accepted, business profile, one paid live top-up).
export const ERR_LIVE_NOT_READY = 'ERR_LIVE_NOT_READY';
// New requests, charges, keys and top-ups for an account held by a
// dispute or a staff suspension, in both modes.
export const ERR_ACCOUNT_FROZEN = 'ERR_ACCOUNT_FROZEN';
// A new request for an account that is closing or closed: its keys and
// sessions were revoked by the close.
export const ERR_ACCOUNT_CLOSED = 'ERR_ACCOUNT_CLOSED';
// An account export past its size cap, and one that failed twice; close
// goes ahead either way.
export const ERR_EXPORT_TOO_LARGE = 'ERR_EXPORT_TOO_LARGE';
export const ERR_EXPORT_FAILED = 'ERR_EXPORT_FAILED';
// A receipt payload whose livemode disagrees with the mode of the key asked
// to sign it: a bug, never a caller error.
export const ERR_RECEIPT_MODE_MISMATCH = 'ERR_RECEIPT_MODE_MISMATCH';

// The public error types (api.md, Errors), plus rate_limit_error
// for test_mode_daily_limit and rate_limited.
export const PUBLIC_ERROR_TYPES = ['invalid_request_error', 'authentication_error', 'balance_error', 'rate_limit_error', 'api_error'] as const;

// The public contract's one recorded exception to rule 9: each internal ERR_
// code maps to its public snake_case code, its type, its HTTP status and a
// message that says what to change. One entry per line, so
// scripts/check-codes.mjs can check that every ERR_ is mapped, every public
// code is unique and has a docs anchor in docs/api/errors.md, and every
// public code is in the emitted spec. Messages hold no request values.
export const PUBLIC_ERROR_CODES = {
  ERR_INVALID_REQUEST: { status: 400, type: 'invalid_request_error', code: 'parameter_invalid', message: 'A parameter is invalid. Check the value named in param against the API reference.' },
  ERR_PARAMETER_MISSING: { status: 400, type: 'invalid_request_error', code: 'parameter_missing', message: 'A required parameter is missing. Add the parameter named in param.' },
  ERR_NOT_FOUND: { status: 404, type: 'invalid_request_error', code: 'resource_missing', message: 'No such object for this API key. Check the ID, and that the key is for the same account and mode.' },
  ERR_ROUTE_NOT_FOUND: { status: 404, type: 'invalid_request_error', code: 'route_not_found', message: 'No such route. Check the method and path against the API reference.' },
  ERR_UNSUPPORTED_MEDIA_TYPE: { status: 415, type: 'invalid_request_error', code: 'unsupported_media_type', message: 'Send the body as application/json, or as multipart/form-data where the route accepts a file.' },
  ERR_API_VERSION_INVALID: { status: 400, type: 'invalid_request_error', code: 'api_version_invalid', message: 'Paperful-Version must be a released version. The current version is 2027-01-15.' },
  ERR_IDEMPOTENCY_KEY_REUSED: { status: 409, type: 'invalid_request_error', code: 'idempotency_key_reused', message: 'This Idempotency-Key was used with a different request. Use a new key for a new request.' },
  ERR_IDEMPOTENCY_KEY_IN_USE: { status: 409, type: 'invalid_request_error', code: 'idempotency_key_in_use', message: 'A request with this Idempotency-Key is still running. Retry after it finishes.' },
  ERR_ORIGINAL_NOT_HELD: { status: 409, type: 'invalid_request_error', code: 'original_not_held', message: 'The original is not held in a sleeve: the request is not done yet, has no hold, or its paper was shredded or released. Retrieve the request and check result.original.' },
  ERR_HOLD_ENDED: { status: 409, type: 'invalid_request_error', code: 'hold_ended', message: 'The hold has ended, so it can no longer be extended. Extend a hold before result.original.held_until.' },
  ERR_ORIGINAL_RELEASE_EXISTS: { status: 409, type: 'invalid_request_error', code: 'original_release_exists', message: 'A release of this original was already confirmed. Retrieve the request and check result.original.release.' },
  ERR_FEATURE_UNAVAILABLE: { status: 400, type: 'invalid_request_error', code: 'feature_unavailable', message: 'This option needs a feature your account does not have. Choose another option or contact support.' },
  ERR_ENDPOINT_LIMIT_REACHED: { status: 400, type: 'invalid_request_error', code: 'endpoint_limit_reached', message: 'This account has 16 webhook endpoints in this mode. Delete one before adding another.' },
  ERR_EMBED_ORIGIN_LIMIT_REACHED: { status: 400, type: 'invalid_request_error', code: 'embed_origin_limit_reached', message: 'This account has 10 embed origins in this mode. Remove one before adding another.' },
  ERR_SETTING_INVALID: { status: 400, type: 'invalid_request_error', code: 'setting_invalid', message: 'This setting value is not allowed. Embed origins are https origins with no path; support contacts are mailto: or https: links.' },
  ERR_ADDRESS_UNDELIVERABLE: { status: 400, type: 'invalid_request_error', code: 'address_undeliverable', message: 'USPS cannot deliver to signer.address. Check line1 and postal_code.' },
  ERR_PAGE_LIMIT_FOR_RETURN_ENVELOPE: { status: 400, type: 'invalid_request_error', code: 'page_limit_for_return_envelope', message: 'The return envelope holds at most 4 pages, counting a signature page we add and the unbranded return sheet. Use delivery mail, or send fewer pages.' },
  ERR_REQUEST_OPEN: { status: 409, type: 'invalid_request_error', code: 'request_open', message: 'The signature request is still open. Cancel it, or wait until it is completed or expired, before deleting its data.' },
  ERR_LEGAL_HOLD: { status: 409, type: 'invalid_request_error', code: 'legal_hold', message: 'The signature request is under legal hold, so its data cannot be deleted until the hold is released.' },
  ERR_REQUEST_NOT_CANCELABLE: { status: 409, type: 'invalid_request_error', code: 'request_not_cancelable', message: 'Only a request awaiting its signer or needing action can be canceled, and a mailed request only once its letter is accepted by the printer.' },
  ERR_TRANSITION_INVALID: { status: 409, type: 'invalid_request_error', code: 'transition_invalid', message: 'The request cannot move to that status from its current one. Retrieve it and choose a later status.' },
  ERR_REQUEST_DATA_DELETED: { status: 409, type: 'invalid_request_error', code: 'request_data_deleted', message: 'The data of this request was deleted, so it cannot be changed.' },
  ERR_LINKS_UNAVAILABLE: { status: 409, type: 'invalid_request_error', code: 'links_unavailable', message: 'Signer links exist only while a request waits on its signer. This request has moved on.' },
  ERR_FILE_NOT_PDF: { status: 400, type: 'invalid_request_error', code: 'file_not_pdf', message: 'The file is not a PDF. Upload a PDF document.' },
  ERR_FILE_TOO_LARGE: { status: 400, type: 'invalid_request_error', code: 'file_too_large', message: 'The file is larger than 100 MB. Compress it or split it into several requests.' },
  ERR_FILE_ALREADY_USED: { status: 409, type: 'invalid_request_error', code: 'file_already_used', message: 'This file belongs to another signature request. Upload the document again for a new request.' },
  ERR_PDF_ENCRYPTED: { status: 400, type: 'invalid_request_error', code: 'pdf_encrypted', message: 'The PDF is encrypted or password protected. Upload an unencrypted copy.' },
  ERR_PDF_TOO_MANY_PAGES: { status: 400, type: 'invalid_request_error', code: 'pdf_too_many_pages', message: 'The PDF has more than 30 pages. Split it into several requests.' },
  ERR_PDF_UNPROCESSABLE: { status: 400, type: 'invalid_request_error', code: 'pdf_unprocessable', message: 'The PDF could not be read. Save it again from its source application and retry.' },
  ERR_PDF_REWRITE_TOO_LARGE: { status: 400, type: 'invalid_request_error', code: 'pdf_rewrite_too_large', message: 'The PDF has scripts, attachments, a signature or a damaged structure, which we remove only from files up to 15 MB. Save it again without them, or compress it.' },
  ERR_SIGNATURE_FIELD_NOT_FOUND: { status: 400, type: 'invalid_request_error', code: 'signature_field_not_found', message: 'A signature field could not be placed: an anchor is not in the text of the PDF, or a text tag is malformed. Check the value named in param, or give a rectangle.' },
  ERR_URL_REFUSED: { status: 400, type: 'invalid_request_error', code: 'url_refused', message: 'The URL must be https on port 443 with a public host name, not an IP address or one of our own hosts.' },
  ERR_URL_FETCH_FAILED: { status: 400, type: 'invalid_request_error', code: 'url_fetch_failed', message: 'The URL could not be fetched within 10 seconds and 3 redirects. Check that it is public and returns the document.' },
  ERR_CUSTODY_BODY_INVALID: { status: 400, type: 'invalid_request_error', code: 'custody_body_invalid', message: 'A custody record was malformed. Retry; if it persists, contact support with the request ID.' },
  ERR_API_KEY_MISSING: { status: 401, type: 'authentication_error', code: 'api_key_missing', message: 'Send your API key as a bearer token or as the basic auth user name.' },
  ERR_API_KEY_INVALID: { status: 401, type: 'authentication_error', code: 'invalid_api_key', message: 'The API key is not valid. Check that it is current and was copied whole.' },
  ERR_LIVE_MODE_UNAVAILABLE: { status: 401, type: 'authentication_error', code: 'live_mode_unavailable', message: 'Live mode is not available yet. Use a pfp_test_ key.' },
  ERR_FILE_LINK_INVALID: { status: 403, type: 'authentication_error', code: 'file_link_invalid', message: 'This download link is not valid or has expired. Download the document again from the signer page.' },
  ERR_CSRF_REJECTED: { status: 403, type: 'authentication_error', code: 'csrf_rejected', message: 'The request did not come from the signer page. Reload the page and try again.' },
  ERR_LIVE_NOT_READY: { status: 403, type: 'authentication_error', code: 'live_not_ready', message: 'This account has not finished going live. Accept the current terms, DPA and AUP, complete the business profile and top up in live mode from the dashboard.' },
  ERR_ACCOUNT_FROZEN: { status: 403, type: 'authentication_error', code: 'account_frozen', message: 'This account is on hold, so it cannot start new requests, charges, keys or top-ups. Reads, cancel, delete_data, export and close still work. Contact support.' },
  ERR_STAFF_ACCESS_REFUSED: { status: 403, type: 'authentication_error', code: 'staff_access_refused', message: 'The staff console needs a staff sign-in. Sign in again through the staff login page.' },
  ERR_STAFF_ROLE_REQUIRED: { status: 403, type: 'authentication_error', code: 'staff_role_required', message: 'Your staff account does not hold the role this action needs. Ask an admin for the role.' },
  ERR_STAFF_CLAIM_REFUSED: { status: 409, type: 'invalid_request_error', code: 'staff_claim_refused', message: 'This envelope cannot be claimed: its next step needs another role, someone else holds it, or you already hold one. Finish or release yours first.' },
  ERR_STAFF_CLAIM_REQUIRED: { status: 409, type: 'invalid_request_error', code: 'staff_claim_required', message: 'Claim this envelope before working on it. It may have been released or claimed by someone else.' },
  ERR_CHECKS_INCOMPLETE: { status: 409, type: 'invalid_request_error', code: 'checks_incomplete', message: 'Check every page and every signature field of this return before recording its outcome.' },
  ERR_LINK_INVALID: { status: 400, type: 'invalid_request_error', code: 'link_invalid', message: 'This email link is not valid, was already used or has expired. Ask for a new one.' },
  ERR_MFA_STATE_INVALID: { status: 409, type: 'invalid_request_error', code: 'mfa_state_invalid', message: 'Two-step sign-in is already on, or its setup was not started. Reload the settings page and try again.' },
  ERR_NOT_SIGNED_IN: { status: 401, type: 'authentication_error', code: 'not_signed_in', message: 'You are not signed in, or your session ended. Sign in to the dashboard again.' },
  ERR_SIGN_IN_FAILED: { status: 401, type: 'authentication_error', code: 'sign_in_failed', message: 'The email or password is not right. Check both, or reset your password.' },
  ERR_SECOND_FACTOR_INVALID: { status: 401, type: 'authentication_error', code: 'second_factor_invalid', message: 'The authenticator code or recovery code is not right. Enter a current code.' },
  ERR_BOT_CHECK_FAILED: { status: 403, type: 'authentication_error', code: 'bot_check_failed', message: 'The browser check did not pass. Reload the page and try again.' },
  ERR_ACCOUNT_CLOSED: { status: 401, type: 'authentication_error', code: 'account_closed', message: 'This account is closed, so its keys and sessions no longer work.' },
  ERR_STEP_UP_REQUIRED: { status: 403, type: 'authentication_error', code: 'step_up_required', message: 'Confirm your password, or your authenticator code if two-step sign-in is on, then retry within 10 minutes.' },
  ERR_TERMS_UNAVAILABLE: { status: 503, type: 'api_error', code: 'terms_unavailable', message: 'Sign up is not open yet because the terms are not published. Try again later.' },
  ERR_EXPORT_TOO_LARGE: { status: 413, type: 'invalid_request_error', code: 'export_too_large', message: 'The export is larger than 1 GB. Download the ledger and requests separately, or contact support.' },
  ERR_INSUFFICIENT_BALANCE: { status: 402, type: 'balance_error', code: 'insufficient_balance', message: 'The live balance does not cover this request. Top up the balance in the dashboard and retry.' },
  ERR_OUTBOUND_CAPACITY: { status: 429, type: 'rate_limit_error', code: 'outbound_capacity', message: 'The mailing or signer email capacity is used up for now. Nothing was charged. Use delivery link, or try again later.' },
  ERR_TEST_MODE_DAILY_LIMIT: { status: 429, type: 'rate_limit_error', code: 'test_mode_daily_limit', message: 'This account created 50 test signature requests today (UTC). Try again tomorrow.' },
  ERR_RATE_LIMITED: { status: 429, type: 'rate_limit_error', code: 'rate_limited', message: 'Too many requests. Slow down and retry with backoff.' },
  ERR_CONFIG_INVALID: { status: 500, type: 'api_error', code: 'service_misconfigured', message: 'The service is misconfigured. Retry later; we have been alerted.' },
  ERR_INTERNAL: { status: 500, type: 'api_error', code: 'internal_error', message: 'Something went wrong on our side. It is safe to retry.' },
  ERR_EXPORT_FAILED: { status: 503, type: 'api_error', code: 'export_failed', message: 'The export failed twice. You can still close the account; contact support for a copy of your data.' },
  ERR_DELIVERY_ACCOUNT_MISMATCH: { status: 500, type: 'api_error', code: 'delivery_mismatch', message: 'A webhook delivery was refused by an internal check. It is safe to retry.' },
  ERR_RECEIPT_MODE_MISMATCH: { status: 500, type: 'api_error', code: 'receipt_mode_mismatch', message: 'A receipt was refused by an internal check. Contact support with the request ID.' },
  ERR_VAULT_OPEN_FAILED: { status: 500, type: 'api_error', code: 'document_unavailable', message: 'A stored document or field could not be opened. Contact support with the request ID.' },
} as const satisfies Record<string, { status: number; type: (typeof PUBLIC_ERROR_TYPES)[number]; code: string; message: string }>;

export type ErrorCode = keyof typeof PUBLIC_ERROR_CODES;
export type PublicErrorCode = (typeof PUBLIC_ERROR_CODES)[ErrorCode]['code'];

export function isErrorCode(value: string): value is ErrorCode {
  return Object.hasOwn(PUBLIC_ERROR_CODES, value);
}

// Where each public code is documented (api.md: every code has a docs
// anchor). The domain is not final.
export const ERROR_DOCS_URL = 'https://paperfulpost.com/docs/errors';
