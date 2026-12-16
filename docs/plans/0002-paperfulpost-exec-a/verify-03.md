# Verification 03: Plan 0002 paperfulpost core API (execution plan A), unit 2

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `4e4db11..f55592d` (3 commits, `claude/unit-1-schema..claude/unit-2-api`, PR 3) |
| Verifier | Claude Code verifier subagent, Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS (1 blocker, 3 majors, 7 minors) |

Scope: unit 2 only: the plan's Unit 2 section, the unit 2 tests under
Tests (tenant and identity, request logs, test-mode cap, `delete_data`,
metadata filter, idempotency, fetch guard, relay guard, API contract), the
unit 2 entries in Deviations and the dependency table, and the approved
public contract `docs/plans/0001-paperfulpost/api.md`.

Runs on `f55592d`: `pnpm typecheck` clean; `pnpm lint` clean (ESLint,
dependency-cruiser, check-codes with 37 public codes, em-dashes, glossary,
Knip; only Knip configuration hints); `pnpm test` 23 files, 165 tests
passed; `pnpm test:concurrency` against local Postgres 2 files, 2 tests
passed.

Mutations tried (all reverted, tree clean afterwards): storing
`pathname + search` in request logs, saving `signer_url`/`pdf_url` in the
create's idempotent copy, and checking only the first DNS answer in the
relay guard. Each was caught by its test (`request-logs.test.ts`,
`idempotency.test.ts`, `relay-guard.test.ts`). Two throwaway probes (since
deleted) confirmed V3-1 and V3-3 below.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass, with gaps | Cross-account table over every caller route with positive controls, metadata filter, `delete_data` 409 and completeness, daily cap, live key refused, request log path, idempotency (replay, reuse, cross-account), fetch guard (scheme, port, IP forms, single label, reserved, credentials, our domains, redirects, 3 hops, streaming cap), relay guard (private answers, mixed answers, rebind pin, per-hop recheck), endpoint cap and URL checks, OpenAPI emit equality. No pagination test and no `signer_link` replay test (V3-8). |
| 2 | Security and privacy controls implemented | Findings | Prototype pollution across tenants through multipart field names (V3-1); `delete_data` can be undone by a concurrent metadata update (V3-2); orphaned R2 object reported as deleted on retry (V3-4). Auth, RLS scoping, mode refusal, idempotency scoping, request-log redaction, fetch and relay guards and error bodies hold. |
| 3 | Migration, rollback, generator changes | Pass | `0001_api` (nullable `events.snapshot_sealed`, partial unique `requests.file_id`), hand-written down migration, `generateEventWithDeletedSnapshot` in the same commit. |
| 4 | Non-lint conventions | Pass | Fetch guard lives in `fetch-contract.ts` for rule 12, recorded. Error bodies use registry messages only; 5xx logs codes, never causes. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | `@hono/zod-openapi`, `pako`, `@types/pako` recorded; `pdf-lib` already in the plan's table. API Worker has `workers_dev: false` and no route. No policy file touched. `docs/api/errors.md` is product docs. |
| 6 | Deviations listed | Partly | Unit 2 choices are recorded, except `enabled_events` refusing `*` (V3-5) and objects other than `signature_request` lacking `metadata` (V3-6). |
| 7 | `Plan:` trailers present | Pass | All 3 commits. |

## Judgement of the author's deviations

- `enabled_events` refusing `*`: api.md only says "`enabled_events`
  filter", so this is not drift from the text, but it departs from the
  Stripe convention api.md says the webhook section copies, and it is not
  recorded. See V3-5.
- Metadata caps of 50 keys and 40-character keys: a narrowing of the
  approved "any JSON object up to 4 KB" (and Rafael's 5 levels), recorded
  with a reason (bounds the HMACs per call). Sound, but it narrows a
  contract Rafael approved, so it needs his acknowledgement (V3-7).
- `metadata: {}` after delete: fine. api.md requires `metadata` on the
  object; an empty object keeps the type stable for SDKs.
- Events listed oldest first: consistent with api.md, which says
  `GET /v1/events?starting_after=evt_...` "returns every event since the
  last one seen, in order"; Stripe's newest-first order would contradict
  that sentence. Recorded. Accepted. The cursor itself is broken, though
  (V3-3).
- Cancel only from `awaiting_signer` and `requires_action`: api.md is
  silent; plan 0006 says cancel revokes links and refunds unperformed
  lines. Refusing once pages have arrived (`processing`) and on final
  states is a sound reading. Recorded. Accepted.
- Rate limit of 250 per 10 s per key: the plan names no number and Workers
  bindings allow only 10 or 60 s periods; the polling rule (100 per 10 s
  per account on both list routes that poll) matches api.md's 10 per
  second. Accepted.
- OpenAPI emit pulled forward from unit 16: needed so `check-codes.mjs`
  can hold every public code to the spec (R2-15); covered by
  `openapi.test.ts`. Accepted.
- Embed origin strict pattern instead of `new URL()`: stricter than the
  plan and refuses the path, wildcard and `;` cases the plan names; the
  database holds the same rule. Accepted, with one gap noted in V3-11.
- Orphaned R2 objects if a delete fails after commit: recorded, but the
  outcome is a `200 data_deleted: true` on retry while the document
  remains readable. See V3-4.
- File-by-URL cap 10 MB instead of 20 MB: tied to the pending upload cap
  decision (Deviations line 1018). Accepted for plan A.

## Findings

### V3-1: Multipart field names pollute `Object.prototype` for every tenant in the isolate

- Severity: blocker
- Finding: `readUploadBody` turns bracketed multipart names into nested
  objects. The name pattern `[A-Za-z0-9_]` admits `__proto__` (and
  `constructor`), and `setPath` walks into whatever `node[key]` returns on
  a plain `{}`. A field named `__proto__[x]` or `signer[__proto__][x]`
  therefore writes `x` onto `Object.prototype` in the Worker isolate. Zod
  object parsing reads inherited properties, so a polluted key becomes a
  default input for every later request in that isolate, from any account.
- Evidence: `src/server/read-upload-body.ts` `splitBracketPath` and
  `setPath`. A throwaway probe posted a multipart `/v1/quotes` from
  account A with `__proto__[polluted]=yes` and
  `signer[__proto__][webhook_endpoint]=we_attacker00000000` (A got a 400).
  Afterwards `({}).polluted === 'yes'`, and account B's plain JSON create
  with no `webhook_endpoint` failed with `404 resource_missing`,
  `param: webhook_endpoint`. The same route can set `delivery`,
  `branding`, `original` or other option defaults on other tenants'
  creates (changing what they are charged), or deny service.
- Fix: build the field tree with `Object.create(null)` nodes (or a `Map`),
  refuse `__proto__`, `constructor` and `prototype` path segments with
  `parameter_invalid`, and descend only into own properties
  (`Object.hasOwn`). Add a test that posts those names to a multipart
  route, expects 400, and asserts `({}).polluted` is undefined and a second
  account's create is unaffected.

### V3-2: A concurrent metadata update restores metadata after `delete_data`

- Severity: major
- Finding: `updateRequestMetadata` reads the request without a row lock,
  checks `data_deleted_at` once, and then updates by `id` alone and
  re-inserts `metadata_index` rows. `request_delete_data` takes
  `for update`. If the metadata read happens before `delete_data` commits
  and the write after, the UPDATE waits on the lock, re-matches `id`, and
  writes `metadata_sealed` and fresh index HMACs back onto a request that
  now says `data_deleted: true`. The deletion control (R3-2) then fails
  silently.
- Evidence: `src/requests/update-request-metadata.ts` (select via
  `selectRequestRecords` with no `for update`; `update ... where id`);
  `src/requests/requests-functions.sql` (`for update` in
  `request_delete_data`).
- Fix: lock the row on read (`for update`) in the metadata transaction,
  and add `isNull(dataDeletedAt)` to the UPDATE's WHERE (failing with
  `request_data_deleted` when no row is updated). A concurrency test
  (`pnpm test:concurrency`) that interleaves the two is the alarm.

### V3-3: Cursor pagination loses or repeats rows when `created_at` has microseconds

- Severity: major
- Finding: `fetchPage` reads the cursor row's `created_at` into a JS
  `Date` (millisecond precision) and compares
  `(created_at, id) > (cursor_ms, id)`. Postgres stores microseconds, and
  `app_now()` returns `now()` outside tests. In ascending order (events,
  the documented polling path) the cursor row itself compares greater
  than its truncated value, so `starting_after=<last event>` returns that
  event again; a poller with `limit=1` never advances. In descending order
  (requests, endpoints, request logs) rows in the same millisecond but
  older than the cursor are skipped. Tests never see this because the test
  clock sets `pfp.now` with millisecond precision. Any row written with
  SQL `now()`/`app_now()` (unit 4's events, likely) triggers it.
- Evidence: `src/server/fetch-page.ts` `readCursorCondition`. A
  throwaway probe set two events to `...00.123456Z` and `...00.123789Z`;
  `GET /v1/events?limit=1` returned the first, and
  `GET /v1/events?limit=1&starting_after=<first>` returned the first again.
- Fix: compare against the cursor row in SQL, for example
  `(created_at, id) > (select created_at, id from <table> where id = $cursor)`
  (RLS still applies), or carry the timestamp as text with full precision.
  Add a pagination test with microsecond timestamps that pages forward and
  backward over events and requests.

### V3-4: `delete_data` retry reports success while an R2 object remains readable

- Severity: major
- Finding: `request_delete_data` nulls `files.object_key` and sets
  `data_deleted_at` in the transaction, and the route then deletes the
  objects. If an R2 delete fails, the call fails, but a retry finds
  `data_deleted_at` set, returns no keys, and answers
  `200 data_deleted: true`. The object stays in R2, and
  `files.data_key_wrapped` is kept, so it remains decryptable. The code's
  own comment ("delete_data must not report success while a document
  remains") is contradicted. The deviation hands the sweep to plan B's
  purge, but nothing tracks it beyond that sentence.
- Evidence: `src/requests/delete-request-data.ts`,
  `src/requests/requests-functions.sql`, `removeStoredObjects` in
  `src/files/files-contract.ts`; Deviations, "`delete_data` is the
  security definer function".
- Fix: keep `object_key` until the object is gone: have the function
  return keys of the request's files with `deleted_at` set and
  `object_key` not null (also on a repeat call), and clear `object_key`
  per key after a successful remove. Alternatively crypto-shred by nulling
  the file's wrapped data key in the same transaction (column made
  nullable, generator updated). Either way, a test with a failing blob
  remove followed by a retry.

### V3-5: `enabled_events` refuses `*` and `[]` means "all", unrecorded and undocumented

- Severity: minor
- Finding: `enabled_events` is `z.array(z.enum(EVENT_TYPES))`, so Stripe's
  `["*"]` is a 400, while an empty list (including an update to `[]`)
  subscribes to everything. A caller who sets `[]` expecting "none" gets
  every rich payload. Neither choice is in Deviations or the spec's field
  description.
- Evidence: `src/webhooks/webhook-endpoints-routes.ts`
  `endpointBodySchema`, `endpointUpdateSchema`; `outbox_targets` rule in
  Deviations ("empty means all").
- Fix: accept `["*"]` and store it as all (or store `*` explicitly), say
  in the OpenAPI description what `[]` means or refuse an empty list, and
  record the choice in Deviations.

### V3-6: `file`, `webhook_endpoint` and `quote` objects carry no `metadata`

- Severity: minor
- Finding: api.md says every object carries `id`, `object`, `livemode`,
  `created` and `metadata`. The `File`, `WebhookEndpoint` and `Quote`
  schemas have no `metadata`. Unrecorded drift from the approved contract.
- Evidence: `openapi.json` component schemas.
- Fix: add `metadata` (settable at create for files and endpoints), or
  record the drift with a reason for Rafael.

### V3-7: Metadata key caps narrow the approved contract

- Severity: minor
- Finding: the 50-key and 40-character caps are recorded and reasonable,
  but they narrow "any JSON object up to 4 KB" that Rafael approved.
- Evidence: `src/requests/signature-request-schemas.ts`
  `metadataSchema`; Deviations, "Metadata".
- Fix: get Rafael's acknowledgement in the plan, or drop the caps and
  bound the HMAC work another way (only top-level string values are
  indexed, so cap the indexed entries instead).

### V3-8: No tests for pagination or for `signer_link` replays

- Severity: minor
- Finding: no test pages any list with `starting_after` or
  `ending_before` (V3-3 went unnoticed), and the idempotency test covers
  only create, not the `signer_link` replay, which must also drop links.
- Evidence: no test references `starting_after`, `ending_before` or an
  `Idempotency-Key` on `signer_link`.
- Fix: add the pagination test from V3-3 and one `signer_link` replay
  assertion in `idempotency.test.ts`.

### V3-9: Relay guard misses two IPv6 translation ranges

- Severity: minor
- Finding: `::ffff:0:0/96` (IPv4-translated) and `64:ff9b:1::/48`
  (local-use NAT64) are not mapped to their embedded IPv4 address, so
  `::ffff:0:10.0.0.1` is judged public.
- Evidence: `src/fetch/relay-guard.ts` `readEmbeddedIPv4`, `BLOCKED_V6`.
- Fix: map both to the embedded IPv4 (or block them outright) and add
  them to the refusal table in `relay-guard.test.ts`.

### V3-10: A crash between claim and save locks an idempotency key for 24 hours

- Severity: minor
- Finding: the key is claimed in one transaction and the work runs in
  others. If the isolate dies after the claim (or after the work but
  before `save`), the row keeps `response_status` null and every retry
  gets `idempotency_key_in_use` for 24 hours, while the request may exist.
  SDK retries, which api.md relies on, then cannot recover.
- Evidence: `src/idempotency/idempotency-contract.ts` `claimKey`,
  `runIdempotent`.
- Fix: treat a claim older than a short lease (for example 60 s) with no
  response as abandoned and let the retry take it over, or record the
  choice in Deviations.

### V3-11: Embed origins keep a default `:443` and accept out-of-range ports

- Severity: minor
- Finding: `parseEmbedOrigin` stores `https://a.example:443` as written,
  which will not equal the browser's serialized origin
  (`https://a.example`) in unit 3's `postMessage` origin check, and it
  accepts ports above 65535.
- Evidence: `src/accounts/accounts-shared.ts` `ORIGIN_SHAPE`.
- Fix: drop a default port for its scheme and refuse ports outside
  1 to 65535, in the parser and the table check.

## Response

Author's response, 2026-12-16. All eleven findings are addressed; V3-7
keeps the caps and is waiting on Rafael. Runs after the fixes:
`pnpm typecheck` clean, `pnpm lint` clean, `pnpm test` 26 files and
192 tests passed, `pnpm test:concurrency` 3 files and 3 tests passed.

| # | Response |
|---|---|
| V3-1 | Fixed. `read-upload-body.ts` builds the field tree from `Map`s and turns it into plain objects with `Object.fromEntries`, so no field name reaches a prototype. A path segment `__proto__`, `constructor` or `prototype` is refused with 400 `parameter_invalid` (`invalid_request_error`). Audit of the same pattern: the `metadata[key]` query filter (`readMetadataFilters`) now collects into a `Map` and refuses the three names; metadata keys refuse them in `metadataSchema` (a JSON `__proto__` key is already dropped by zod). The metadata merge (`mergeMetadata`, now in `api-schemas.ts`) uses spread and `Object.fromEntries`, which define own properties only; `canonicalJSON` and the vault's field maps only read entries. No other path setter or deep merge exists. Test: `src/server/read-upload-body.test.ts` posts five polluting names to `/v1/quotes`, `/v1/signature_requests` and `/v1/files` from account A, then checks `({}).polluted` is undefined, account B's quote is unaffected, and every attempt got 400. Against the old `read-upload-body.ts` it fails with `expected 'certified_mail' to be undefined`. |
| V3-2 | Fixed. `updateRequestMetadata` locks the row (`select ... for update`) before reading it, and its UPDATE also requires `data_deleted_at is null`, answering `request_data_deleted` when no row matches. New `src/requests/metadata-delete-race.concurrency.test.ts` runs the real API code on parallel `pfp_app_login` connections: it holds the metadata update at its vault call, runs `delete_data`, and releases the update once `delete_data` finished or waits on a lock. Note: on the old code the `requests_deleted_data` check already refused the late write, so the metadata did not come back, but the update failed as a 500 `internal_error`; the test fails on that (`[200, false]`) and on any restored metadata or index row. |
| V3-3 | Fixed. `fetchPage` compares `(created_at, id)` with a subquery that reads the cursor row in SQL (`PageSource.table`), so no timestamp passes through a JS `Date`. New `src/server/fetch-page.test.ts` gives 7 events and 7 requests distinct microseconds within one millisecond, in an order unlike the ID order, then walks `/v1/events` (oldest first) and `/v1/signature_requests` (newest first) forward with `starting_after` (3 pages: 3, 3, 1) and back with `ending_before`. Against the old `fetch-page.ts` it fails with `expected [3, 3, 3, 3, 3, 3, 3] to deeply equal [3, 3, 1]` (the cursor never advances). |
| V3-4 | Fixed, by crypto-shredding plus pending removes. `files.data_key_wrapped` is nullable (migration `0002_api_fixes` with `drizzle/down/0002_api_fixes.down.sql`; `generateFileWithDeletedData` in the same commit). `request_delete_data` drops each file's wrapped key and sealed metadata in its transaction, so the document cannot be opened from the commit on, and keeps `object_key` (and `stamped_object_key`) until the object is gone. It returns every key still stored, also on a repeat call; the route removes each and calls the new `request_object_removed` to forget it. Test in `signature-requests.test.ts`: the first remove fails (500), the file has no key but its object is still listed, and the retry removes it and answers 200. `cross-account-access.test.ts` covers `request_object_removed` across accounts. The stamped document is sealed under the request key, which stays; it relies on the retry path, recorded in Deviations. |
| V3-5 | Fixed. `enabled_events` takes `["*"]` (the default when omitted) or a non-empty list of types; `[]` and `*` mixed with types are 400 `parameter_invalid` at create and update. Stored as `{*}`, with a table check; `outbox_targets` matches `*` or the type; the migration turns stored empty lists into `{*}`. The OpenAPI description says so. Recorded in Deviations. Test in `webhook-endpoints.test.ts`. |
| V3-6 | Fixed. `file` and `webhook_endpoint` carry `metadata`, settable at create (an endpoint also at update, merged), sealed under the object's own key; an endpoint gets a data key when it first has metadata (new nullable columns). Saved idempotent responses holding it are sealed too, and delete_data clears a file's saved responses with its key. `quote` echoes the body's metadata. Tests: `src/files/files-routes.test.ts` (sealed, replayed, gone after delete_data) and `webhook-endpoints.test.ts` (sealed, replayed, merged, listed); the quote echo is asserted in the V3-1 test. Recorded in Deviations. |
| V3-7 | Not changed, as asked: the 50-key and 40-character caps stay, and the Deviations entry now says in bold that they narrow the approved contract and wait for Rafael's acknowledgement. |
| V3-8 | Fixed. The pagination test is V3-3's. `idempotency.test.ts` adds a `signer_link` replay: same body without `signer_url` and `pdf_url`, `Idempotent-Replayed: true`, and the token HMACs unchanged (one rotation). |
| V3-9 | Fixed. `::ffff:0:0:0/96` (IPv4-translated) is read by its IPv4 address; well-known NAT64 is now exactly `64:ff9b::/96`, and `64:ff9b:1::/48` is refused outright, since its IPv4 sits at another offset and it is local by definition. Checked against the IANA IPv6 special-purpose registry: also added `100:0:0:1::/64`, all of `2001::/23` (was only `2001::/32`), `3fff::/20` and `5f00::/16`. The IPv4 list already covered every range that is not globally reachable. `relay-guard.test.ts` adds 12 refusals and 4 public positive controls (IPv4, IPv6, IPv4-mapped and NAT64 forms). |
| V3-10 | Fixed. A claim with no saved response is a 60 second lease: `claimKey` deletes such a row once the lease is over, so a retry takes the key over and runs the work again. Test in `idempotency.test.ts`: a claim left without a response answers `idempotency_key_in_use`, and after 61 seconds the retry succeeds and is then replayed. Recorded in Deviations. |
| V3-11 | Fixed. `parseEmbedOrigin` drops `:443` for https and `:80` for http, and refuses port 0, a leading zero and ports above 65535. The table checks refuse the same, plus the unnormalized default port forms; the migration normalizes stored default ports. Tests in `account-settings.test.ts`. |
