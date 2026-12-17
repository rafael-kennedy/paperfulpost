# Verification 01: Plan 0003 Signer coordinates

| Field | Value |
|---|---|
| Plan | `docs/plans/0003-signer-coordinates/plan.md` |
| Commits | `19f08b9..4d2649b` (work: `0521d35`, `4d77b64`, `83c83fb`; approval record: `4d2649b`) |
| Verifier | Claude Code, Opus 5.5 |
| Date | 2026-12-17 |
| Verdict | FINDINGS |

Runs on `4d2649b`: `pnpm typecheck` exit 0; `pnpm lint` exit 0;
`pnpm test` 439 passed, exit 0; `pnpm test:python` 12 passed;
`pnpm test:rust` (tests, clippy `-D warnings`, fmt check) exit 0;
`pnpm check:trailers` clean; `drizzle-kit generate` on a clean export of
the commit reports "No schema changes", so `0009_snapshot.json` matches
the schema.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Fail | All listed tests exist and pass. The R4-6 test (city never in response, retrieve, event or webhook) cannot fail: it runs in test mode, where the columns are null (V1-1). Coordinates test does not open the sealed signer columns (V1-3). |
| 2 | Security and privacy controls implemented | Pass | See trace below. |
| 3 | Migration, rollback, generator changes | Pass | 0009, down/0009, snapshot (prevId chains from 0008), journal entry, rollback added to `apply-database.test.ts`. `generateRequest` draws city and state last, live rows with an address only; deleted-data variant nulls both; `seedRequest` stores the fake address's city and state on live rows; three live variants added to `generator-validity.test.ts`. |
| 4 | Non-lint conventions | Pass | Colocated integration tests, comments cite plan and finding IDs, no em-dashes. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | No new dependency or processor. Cleanup runs inside a keyed claim only, so scale to zero holds. No files under `docs/process/`, `docs/architecture/`, `docs/compliance/`, `AGENTS.md` or `CLAUDE.md` changed. |
| 6 | Deviations listed | Partial | Seven listed. Deviation 5 understates its reach (V1-2). |
| 7 | `Plan:` trailers present | Pass | All nine commits. The approval was committed after the work (V1-4). |

### Trace: coordinates never persisted

- Validation: `coordinatesSchema` in `signerSchema`; nothing reads
  `signer.coordinates` after parsing. `sealSignerAndMetadata` seals
  `signer_name`, the canonical address and metadata only;
  `readSignerPlace` reads `signer.address` only.
- Request row: `insertRequestRows` spreads named columns only.
- Request logs: method, path, status, ref; no body column.
- Log lines: `logEvent` takes a closed union of codes, paths and counts.
- Upload: `readPDFUploadBody` stores the PDF only; quotes store nothing.
- Events and webhooks: snapshots come from `serializeSignatureRequest`,
  which selects the explicit `requestColumns` list (no coordinates, no
  `signer_city`/`signer_state`).
- Idempotency: unkeyed SHA-256 over method, path, body and upload hash
  (coordinates included, as planned), plus the sealed response (no
  coordinates). The fingerprint becomes `'deleted'` on `delete_data` and
  rows go at the next keyed claim after expiry, as the plan states.
- Errors: `parameter_invalid` names the path; the test pins that 90.01 and
  -180.5 are not echoed.

### Trace: city and state

- Set only by `readSignerPlace(input.signer, mode)`: live mode and an
  address, city trimmed, state already `^[A-Z]{2}$`.
- Classified `confidential`; header comment updated.
- Not in `requestColumns`, so not in responses, lists, event snapshots or
  webhook payloads. `pfp_app` and `pfp_intake_dev` column grants are
  rebuilt from `pg_attribute` and now include both columns;
  `pfp_intake_dev` is held to test-mode requests, whose columns are null.
- `request_delete_data` nulls both; `requests_deleted_data` requires both
  null once `data_deleted_at` is set, in schema, migration and snapshot.
  The erasure test fails if either step is removed.

### Other checks

- `numberParam` regex is exactly `^-?\d+(\.\d+)?([eE][-+]?\d+)?$`.
  Overflowing exponents (`1e400`) become `Infinity` and are refused by the
  `.pipe` bounds. `openapi.test.ts` pins the pattern with `5e-05`.
- OpenAPI `SignerCoordinates` carries `minimum`, `maximum` and the
  description per property. TS, Python and Rust outputs match a fresh
  render (`sdk-drift.test.ts`). Rust variants are `Number(f64)` and
  `String`, via the `rewrite()` change in `packages/rust/codegen`.
- MCP: one `signerSchema` serves both `create_quote` and
  `create_signature_request`; the test fails if the field or its bounds are
  dropped.
- Cleanup on claim: selects up to 20 expired ids by account, mode and
  `expires_at` (served by the new `idempotency_keys_expiry_idx`) and
  deletes them in the claim's transaction under RLS. The test fails if the
  cleanup is removed.
- Sentinel test fails if the SQL overwrite or the replay branch is
  removed, and checks one request and unchanged charges.

## Findings

### V1-1: The city leak test cannot fail

- Severity: major
- Finding: The plan's test "With a distinctive fake city, the create
  response, a retrieve, the opened event snapshot and the webhook payload
  do not contain it (R4-6)" runs a test-mode create. In test mode
  `readSignerPlace` stores null, so the city never reaches the columns and
  the assertions hold whatever the serializer does. A change that adds
  `signerCity` to `requestColumns` (and so to responses, lists, event
  snapshots and webhooks) would pass. Deviation 1 explains why no live
  create runs but not that this alarm is therefore empty.
- Evidence: `src/requests/signer-coordinates.test.ts`, test "are not
  stored for a test-mode create, and the city reaches no response, event
  or webhook": it first asserts `signer_city` and `signer_state` are null,
  then searches the outputs for `CITY`, which the address only carries in
  the sealed column.
- Fix: Put the city in the columns on a test-mode request (for example
  `update requests set signer_city = $2, signer_state = 'KY'` after the
  create, or `seedRequest` with overrides), then cause an event (cancel),
  drain webhooks, and assert the city is absent from the cancel response,
  a retrieve, the list, `/v1/events` and the webhook payload.

### V1-2: Deviation 5 reaches across routes, and a reused key can hide a missed create

- Severity: minor
- Finding: Judged for safety as asked. The sentinel branch in `replay`
  never creates a second request and never leaks data, so it is safe
  against duplicates. It can hide a missed action, though: once a
  request's data is deleted, any reuse of one of its keys within 24 hours
  is answered as a successful replay of that request. Because the
  fingerprint also covered method and path, this applies across routes,
  which Deviation 5 does not say:
  - A key first used to create, cancel, rotate links or set metadata on
    request R, reused on `POST /v1/signature_requests` with a different
    body, gets `201`, `Idempotent-Replayed: true` and R's object. No
    request is created. The same key reused to cancel request S returns R
    with `200`, and S is not canceled.
  - A key first used on `POST /v1/files` (file of R) reused on a create
    renders a request by the file's ID and fails with an error, so that
    case is visible.
  The caller can detect the silent cases (the replay header, an ID it did
  not expect, `data_deleted: true`, a final status), but not from the HTTP
  status. Before this plan the same reuse got `409 idempotency_key_reused`.
  The trigger is a caller bug (SDKs make one key per call), so the risk is
  low, but the 409 existed to catch that bug.
  `docs/api/errors.md` still says `idempotency_key_reused` is returned
  when a key "was used with a different request", which is no longer always
  true.
- Evidence: `src/idempotency/idempotency-contract.ts`, `replay`: `if
  (row.requestSHA256 === DELETED_FINGERPRINT && row.requestID !== null)
  return (await scope.renderCurrent(row.requestID)).savedBody;`;
  `fingerprintRequest` hashes `{ method, path, body, uploadSHA256 }`;
  `requests-functions.sql` sets the sentinel on rows whose `request_id` is
  the request, its file or its scan file.
- Fix: Keep a route marker in the sentinel, which holds no personal data:
  for example `'deleted:' || <sha256 of method and path>` written by the
  app (or a separate `request_route_sha256` column), and in `replay` return
  `idempotency_key_reused` when the marker does not match the current
  route. Then widen Deviation 5 to name the remaining same-route case, and
  add one sentence to the `idempotency_key_reused` entry in
  `docs/api/errors.md`. If Rafael prefers to accept the cross-route
  behavior, record it in Deviation 5 instead.

### V1-3: The coordinates test does not open the sealed signer columns

- Severity: minor
- Finding: The test reads `select * from requests`, where the signer name,
  address and metadata are ciphertext under the real vault. A regression
  that sealed the whole `signer` object (coordinates included) into
  `signer_address_sealed` would pass. The other planned surfaces (event
  snapshot, saved response) are opened through the API and are covered.
- Evidence: `src/requests/signer-coordinates.test.ts`, first test,
  `expectNoneOf(OCEAN_TEXTS, [... await app.sql('select * from requests') ...])`.
- Fix: Open the request's sealed fields with the test vault and include them in the `expectNoneOf` check.

### V1-4: Approval recorded after the work

- Severity: minor
- Finding: The plan shows `Status | In ASR (escalated)` at the code commit
  `0521d35`; the commit that marks it Approved, `4d2649b`, comes last. The
  ASR history says Rafael approved on the decision card on 2026-12-17, so
  this is the order of the record, not missing approval. Token actuals
  are also still empty (AGENTS.md rule 9).
- Evidence: `git show 0521d35:docs/plans/0003-signer-coordinates/plan.md`
  status row; empty `Token actuals` table.
- Fix: Commit the approval before execution next time; fill in token
  actuals before marking the plan Done.

## Responses

- V1-1: fixed in `a659f96`. The test now creates a test-mode request,
  sets `signer_city` and `signer_state` directly, cancels it, drains
  webhooks and checks the cancel response, a retrieve, the list,
  `/v1/events` and every webhook payload for the invented city. The
  test-mode null check is its own test. Proved: with `signerCity` added to
  `requestColumns` and the serialized `signer` object, the test went red;
  reverted.
- V1-2: fixed in `d616b66`. `idempotency_keys.route` (migration 0009,
  snapshot, down file, generator) keeps the method and path each key was
  claimed on, for example `POST /v1/signature_requests`; paths hold IDs
  only. `request_delete_data` sets the fingerprint to `'deleted:' ||
  route`, and `replay` renders the deleted object only when that equals
  `'deleted:'` plus the current method and path. A reuse on any other
  method or path, including a cancel of another request, answers
  `409 idempotency_key_reused`. Tests: same route with the same and a
  different body replays the deleted object with no new request or
  charge; the create key and a cancel key reused on another request's
  cancel, and the cancel key reused on a create, answer 409 and change
  nothing. The new test went red with the old prefix-only check. Deviation
  5, `docs/api/errors.md` and the conventions guide state the behavior.
  Rows claimed before the migration get an empty route, so after deletion
  they answer 409 on every route.
- V1-3: fixed in `a659f96`. The coordinates test sends an address too,
  opens the sealed signer name and address with the test vault, and
  includes both in the check. Proved: sealing the whole `signer` object
  into `signer_address` turned it red; reverted.
- V1-4: a record-order issue. Rafael's approval is in the ASR history
  (decision card, 2026-12-17), committed in `4d2649b` after the work.
  Token actuals will be filled in at the end, before the plan is marked
  Done.

After the fixes: `pnpm typecheck` exit 0, `pnpm lint` exit 0, `pnpm test`
441 passed (63 files), exit 0. `drizzle-kit generate` reports no schema
changes.
