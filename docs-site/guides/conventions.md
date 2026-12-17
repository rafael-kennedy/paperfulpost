# Conventions

## Authentication

Send the key as a bearer token (`Authorization: Bearer pfp_test_...`), or as the basic auth user name with an empty password (`curl -u "$PAPERFUL_KEY:"`). Test keys see only test data. Live keys are not available yet and are refused with `live_mode_unavailable`.

## Versions

The path is `/v1`. Behavior is pinned by a dated version, `Paperful-Version: 2027-01-15`, the only version today; the SDKs send it. Additive changes (new fields, new events) need no new date, so clients must ignore unknown fields.

## Idempotency

`Idempotency-Key` is optional on the wire and always set by the SDKs, which generate one per call and reuse it on every retry. Keys last 24 hours and are scoped to account and mode. Replaying a key with a different body returns `409 idempotency_key_reused`; replaying while the first call still runs returns `409 idempotency_key_in_use`, which the SDKs retry. A replay never carries `signer_url` or `pdf_url`, and a replayed endpoint create carries `secret: null`. Once a request's data is deleted, its keys keep only the method and path they were first used on, not a fingerprint of the body: a replay with the same method and path returns the object it created or changed (the request, or the file for `POST /v1/files`) as it is now, whatever the body, and a replay with another method or path returns `409 idempotency_key_reused`.

## Signer address and coordinates

`signer.address` is a US postal address, required for `mail` and `mail_with_return_envelope` delivery. Its city and state are kept with the request until its data is deleted. `signer.coordinates` (`latitude` -90 to 90, `longitude` -180 to 180, in decimal degrees) may be sent beside it or alone. Coordinates never replace the address for mailed delivery: without `signer.address` those deliveries fail with `parameter_missing`. They are checked and not stored, until return boxes near the signer exist. Send coordinates only if you already hold them; never prompt a signer for device location for this field. In multipart, send `signer[coordinates][latitude]` and `signer[coordinates][longitude]`; exponent notation such as `5e-05` is accepted.

## Pagination

Lists take `limit` (1 to 100, default 10), `starting_after` and `ending_before`, and return `{ "object": "list", "data": [...], "has_more": true }`. The SDKs walk every page when you iterate a list. Filters on signature requests: `status`, `created[gte]`, `created[lte]`, `updated[gte]` and `metadata[key]=value`.

## Uploads

`file` on create, quote and file upload takes a `file_` ID, an `https` URL the API fetches once, or (multipart) the PDF itself. A PDF is at most 100 MB and 30 pages. A file with scripts, attachments, a signature or a damaged structure is rewritten, and only up to 15 MB: larger ones fail with `pdf_rewrite_too_large`. The API reads a multipart upload as it arrives, and the SDKs send it the same way, so neither side holds the file whole.

## Errors

Every error has `type`, `code`, `message`, `param`, `doc_url` and `request_id` (also the `Request-Id` header). See [errors](/errors) for every code. Retry `api_error` (5xx) and `rate_limit_error` (429) with backoff; the SDKs do.

## Test mode

- `POST /v1/test_helpers/signature_requests/{id}/advance` reaches every status and outcome. Live keys get 404.
- Signer `postal_code: "00000"` returns `address_undeliverable`; `"00001"` creates normally and goes to `requires_action` / `undeliverable` when advanced.
- Test-mode creates are capped at 50 per account per UTC day (`test_mode_daily_limit`).
