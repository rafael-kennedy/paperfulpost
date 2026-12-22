# API errors

Every error response has the shape in [api.md](../plans/0001-paperfulpost/api.md#errors): `{ "error": { "type", "code", "message", "param", "doc_url", "request_id" } }`, and a `Request-Id` header. `doc_url` links to the anchor for its code below. `scripts/check-codes.mjs` fails if a code in `PUBLIC_ERROR_CODES` (`src/errors/errors-shared.ts`) has no anchor here, or an anchor here is not a code.

Types: `invalid_request_error` (400, 404, 409, 415), `authentication_error` (401, 403), `balance_error` (402), `rate_limit_error` (429), `api_error` (500, safe to retry).

<a id="parameter_invalid"></a>

## parameter_invalid

400, `invalid_request_error`. A parameter is invalid. Check the value named in param against the API reference.

<a id="parameter_missing"></a>

## parameter_missing

400, `invalid_request_error`. A required parameter is missing. Add the parameter named in param.

<a id="resource_missing"></a>

## resource_missing

404, `invalid_request_error`. No such object for this API key. Check the ID, and that the key is for the same account and mode.

<a id="route_not_found"></a>

## route_not_found

404, `invalid_request_error`. No such route. Check the method and path against the API reference.

<a id="unsupported_media_type"></a>

## unsupported_media_type

415, `invalid_request_error`. Send the body as application/json, or as multipart/form-data where the route accepts a file.

<a id="api_version_invalid"></a>

## api_version_invalid

400, `invalid_request_error`. Paperful-Version must be a released version. The current version is 2027-01-15.

<a id="idempotency_key_reused"></a>

## idempotency_key_reused

409, `invalid_request_error`. This Idempotency-Key was used with a different request. Use a new key for a new request.

After a request's data is deleted, its keys no longer hold a fingerprint of the body, only the method and path they were first used on. A key reused with that same method and path returns the object it created or changed (the request, or the file for `POST /v1/files`) as it is now, whatever the body; a key reused with any other method or path still returns this error.

<a id="idempotency_key_in_use"></a>

## idempotency_key_in_use

409, `invalid_request_error`. A request with this Idempotency-Key is still running. Retry after it finishes.

<a id="original_not_held"></a>

## original_not_held

409, `invalid_request_error`. The original is not held in a sleeve: the request is not done yet, has no hold, or its paper was shredded or released. Retrieve the request and check result.original.

<a id="hold_ended"></a>

## hold_ended

409, `invalid_request_error`. The hold has ended, so it can no longer be extended. Extend a hold before result.original.held_until.

<a id="original_release_exists"></a>

## original_release_exists

409, `invalid_request_error`. A release of this original was already confirmed. Retrieve the request and check result.original.release.

<a id="feature_unavailable"></a>

## feature_unavailable

400, `invalid_request_error`. This option needs a feature your account does not have. Choose another option or contact support.

<a id="endpoint_limit_reached"></a>

## endpoint_limit_reached

400, `invalid_request_error`. This account has 16 webhook endpoints in this mode. Delete one before adding another.

<a id="embed_origin_limit_reached"></a>

## embed_origin_limit_reached

400, `invalid_request_error`. This account has 10 embed origins in this mode. Remove one before adding another.

<a id="setting_invalid"></a>

## setting_invalid

400, `invalid_request_error`. This setting value is not allowed. Embed origins are https origins with no path; support contacts are mailto: or https: links.

<a id="address_undeliverable"></a>

## address_undeliverable

400, `invalid_request_error`. USPS cannot deliver to signer.address. Check line1 and postal_code.

<a id="page_limit_for_return_envelope"></a>

## page_limit_for_return_envelope

HTTP 400, `invalid_request_error`. `delivery` is `mail_with_return_envelope` and the letter would not fit its envelope, which holds at most 4 pages single-sided, counting a signature page we add (when you place no signature field) and the return sheet of an unbranded request. Use `mail`, or send fewer pages.

<a id="request_open"></a>

## request_open

409, `invalid_request_error`. The signature request is still open. Cancel it, or wait until it is completed or expired, before deleting its data.

<a id="legal_hold"></a>

## legal_hold

409, `invalid_request_error`. The signature request is under legal hold, so its data cannot be deleted until the hold is released.

<a id="request_not_cancelable"></a>

## request_not_cancelable

409, `invalid_request_error`. Only a request awaiting its signer or needing action can be canceled, and a mailed request only once its letter is accepted by the printer. While the letter is being sent to the printer, retry in a few minutes.

<a id="transition_invalid"></a>

## transition_invalid

409, `invalid_request_error`. The request cannot move to that status from its current one. Retrieve it and choose a later status. Only `POST /v1/test_helpers/signature_requests/{id}/advance` returns it.

<a id="request_data_deleted"></a>

## request_data_deleted

409, `invalid_request_error`. The data of this request was deleted, so it cannot be changed.

<a id="links_unavailable"></a>

## links_unavailable

409, `invalid_request_error`. Signer links exist only while a request waits on its signer. This request has moved on.

<a id="file_not_pdf"></a>

## file_not_pdf

400, `invalid_request_error`. The file is not a PDF. Upload a PDF document.

<a id="file_too_large"></a>

## file_too_large

400, `invalid_request_error`. The file is larger than 100 MB. Compress it or split it into several requests.

<a id="file_already_used"></a>

## file_already_used

409, `invalid_request_error`. This file belongs to another signature request. Upload the document again for a new request.

<a id="pdf_encrypted"></a>

## pdf_encrypted

400, `invalid_request_error`. The PDF is encrypted or password protected. Upload an unencrypted copy.

<a id="pdf_too_many_pages"></a>

## pdf_too_many_pages

400, `invalid_request_error`. The PDF has more than 30 pages. Split it into several requests.

<a id="pdf_unprocessable"></a>

## pdf_unprocessable

400, `invalid_request_error`. The PDF could not be read, or its page content is too large or complex to read in bounded time (more than 4 MB or 60,000 text strings on a page, or 16 MB or 300,000 strings in all, counting a repeated form each time it is drawn), or its fonts map too many character codes (more than 262,144 in all, counting widths and character maps once for each font that uses them). Save it again from its source application, or split it, and retry.

<a id="pdf_rewrite_too_large"></a>

## pdf_rewrite_too_large

400, `invalid_request_error`. The PDF has scripts, attachments, a signature or a damaged structure, which we remove only from files up to 15 MB. Save it again without them, or compress it.

<a id="signature_field_not_found"></a>

## signature_field_not_found

400, `invalid_request_error`. A signature field could not be placed: an anchor is not in the text of the PDF, or the PDF holds text that is nearly a tag. Check the value named in param, or give a rectangle. Text tags are `{{sign}}`, `{{sign:Label}}` (label 1 to 100 characters) and `{{date}}`, in lower case. Spaces and line breaks inside the braces around the word and the label are ignored, so `{{ sign }}` and a tag wrapped onto two lines are found. Text in double braces is refused rather than ignored when its word, in any case and with spaces, digits, `_` and `-` removed, is `sign`, `date`, `signature` or `signhere`, or one letter away from `sign` (added, missing, changed, or two neighbors swapped), or one letter added, missing or swapped with its neighbor from `date`, or when any part after a `:` is `signature`, `sign` or `date` in any case (`{{Sign}}`, `{{si gn}}`, `{{signature}}`, `{{signature1}}`, `{{sign-here}}`, `{{dtae}}`, `{{dates}}`, `{{dte}}`, `{{date:x}}`, `{{sign:}}`, `{{Sig_es_:signer1:signature}}`, or `{{sign}` without its closing braces), so a misspelled tag or another vendor's tag never falls back to an appended signature page. Other double-brace text, such as `{{signer_name}}`, `{{date_of_birth}}`, `{{signed_at}}`, `{{name}}`, or words one changed letter from `date` such as `{{rate}}`, `{{data}}` or `{{Kate}}`, is left alone. Nothing is stored or charged.

<a id="url_refused"></a>

## url_refused

400, `invalid_request_error`. The URL must be https on port 443 with a public host name, not an IP address or one of our own hosts.

<a id="url_fetch_failed"></a>

## url_fetch_failed

400, `invalid_request_error`. The URL could not be fetched within 10 seconds and 3 redirects. Check that it is public and returns the document.

<a id="custody_body_invalid"></a>

## custody_body_invalid

400, `invalid_request_error`. A custody record was malformed. Retry; if it persists, contact support with the request ID.

<a id="api_key_missing"></a>

## api_key_missing

401, `authentication_error`. Send your API key as a bearer token or as the basic auth user name.

<a id="invalid_api_key"></a>

## invalid_api_key

401, `authentication_error`. The API key is not valid. Check that it is current and was copied whole.

<a id="live_mode_unavailable"></a>

## live_mode_unavailable

401, `authentication_error`. Live mode is not available yet. Use a pfp_test_ key.

<a id="csrf_rejected"></a>

## csrf_rejected

403, `authentication_error`. The request did not come from the signer page. Reload the page and try again.

<a id="live_not_ready"></a>

## live_not_ready

403, `authentication_error`. This account has not finished going live. Accept the current terms, DPA and AUP, complete the business profile and top up in live mode from the dashboard. Existing live requests, keys and endpoints keep working: reads, updates, cancel, `delete_data` and revocation are never refused for this reason.

<a id="account_frozen"></a>

## account_frozen

403, `authentication_error`. This account is on hold, so it cannot start new requests, charges, keys or top-ups. Reads, cancel, delete_data, export and close still work. Contact support. A hold follows a card dispute or a staff suspension and applies in both modes.

<a id="account_closed"></a>

## account_closed

401, `authentication_error`. This account is closed, so its keys and sessions no longer work. A request made while the close began is refused.

<a id="staff_access_refused"></a>

## staff_access_refused

403, `authentication_error`. The staff console needs a staff sign-in. Sign in again through the staff login page. Staff console only; API keys never see it.

<a id="staff_role_required"></a>

## staff_role_required

403, `authentication_error`. Your staff account does not hold the role this action needs. Ask an admin for the role. Staff console only; API keys never see it.

<a id="link_invalid"></a>

## link_invalid

400, `invalid_request_error`. This email link is not valid, was already used or has expired. Ask for a new one. Dashboard sign-in only; API keys never see it.

<a id="mfa_state_invalid"></a>

## mfa_state_invalid

409, `invalid_request_error`. Two-step sign-in is already on, or its setup was not started. Reload the settings page and try again. Dashboard sign-in only; API keys never see it.

<a id="not_signed_in"></a>

## not_signed_in

401, `authentication_error`. You are not signed in, or your session ended. Sign in to the dashboard again. Dashboard sign-in only; API keys never see it.

<a id="sign_in_failed"></a>

## sign_in_failed

401, `authentication_error`. The email or password is not right. Check both, or reset your password. The same answer is given for an email with no account. Dashboard sign-in only; API keys never see it.

<a id="second_factor_invalid"></a>

## second_factor_invalid

401, `authentication_error`. The authenticator code or recovery code is not right. Enter a current code. Five wrong codes end the sign-in. Dashboard sign-in only; API keys never see it.

<a id="bot_check_failed"></a>

## bot_check_failed

403, `authentication_error`. The browser check did not pass. Reload the page and try again. Dashboard sign-in only; API keys never see it.

<a id="step_up_required"></a>

## step_up_required

403, `authentication_error`. Confirm your password, or your authenticator code if two-step sign-in is on, then retry within 10 minutes. Dashboard sign-in only; API keys never see it.

<a id="terms_unavailable"></a>

## terms_unavailable

503, `api_error`. Sign up is not open yet because the terms are not published. Try again later. Dashboard sign-in only; API keys never see it.

<a id="staff_claim_refused"></a>

## staff_claim_refused

409, `invalid_request_error`. This envelope cannot be claimed: its next step needs another role, someone else holds it, or you already hold one. Finish or release yours first. Staff console only; API keys never see it.

<a id="staff_claim_required"></a>

## staff_claim_required

409, `invalid_request_error`. Claim this envelope before working on it. It may have been released or claimed by someone else. Staff console only; API keys never see it.

<a id="checks_incomplete"></a>

## checks_incomplete

409, `invalid_request_error`. Check every page and every signature field of this return before recording its outcome. Staff console only; API keys never see it.

<a id="file_link_invalid"></a>

## file_link_invalid

403, `authentication_error`. This download link is not valid or has expired. Download the document again from the signer page.

<a id="export_too_large"></a>

## export_too_large

413, `invalid_request_error`. Dashboard only. The account export is larger than 1 GB. Download the ledger and requests separately, or contact support.

<a id="insufficient_balance"></a>

## insufficient_balance

402, `balance_error`. The live balance does not cover this request. Top up the balance in the dashboard and retry.

<a id="test_mode_daily_limit"></a>

## test_mode_daily_limit

429, `rate_limit_error`. This account created 50 test signature requests today (UTC). Try again tomorrow.

<a id="outbound_capacity"></a>

## outbound_capacity

HTTP 429, `rate_limit_error`. The live letters or address verifications for this calendar month (UTC) are used up, for your account or for the service, or the signer emails of `delivery: "email"` are (your account's share for this calendar month, 500 live and 20 test, or the service's for this UTC day). Nothing was charged. Use `link`, or retry when the period turns over.

<a id="rate_limited"></a>

## rate_limited

429, `rate_limit_error`. Too many requests. Slow down and retry with backoff.

<a id="export_failed"></a>

## export_failed

503, `api_error`. Dashboard only. The account export failed twice. You can still close the account; contact support for a copy of your data.

<a id="service_misconfigured"></a>

## service_misconfigured

500, `api_error`. The service is misconfigured. Retry later; we have been alerted.

<a id="internal_error"></a>

## internal_error

500, `api_error`. Something went wrong on our side. It is safe to retry.

<a id="delivery_mismatch"></a>

## delivery_mismatch

500, `api_error`. A webhook delivery was refused by an internal check. It is safe to retry.

<a id="receipt_mode_mismatch"></a>

## receipt_mode_mismatch

500, `api_error`. A receipt was refused by an internal check. Contact support with the request ID. The signing service refused a receipt whose `livemode` disagreed with the key it was asked to sign with, so no test receipt can carry a live signature.

<a id="document_unavailable"></a>

## document_unavailable

500, `api_error`. A stored document or field could not be opened. Contact support with the request ID.
