# ASR 04: Plan 0003 Signer coordinates

| Field | Value |
|---|---|
| Plan | `docs/plans/0003-signer-coordinates/plan.md` at commit `fc65dc6` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-17 |
| Verdict | CHANGES REQUIRED |

Note: two decisions are Rafael's and settled, and are not reviewed here:
D1 (coordinates accepted, checked, not stored) and storing the signer's
city and state per request in plain columns. Findings below are about how
that is implemented and described.

Method: claims were checked in code: `src/requests/requests-schema.ts`
(columns, `requests_deleted_data`, classification map),
`src/requests/requests-functions.sql` (`request_delete_data`),
`src/requests/signature-request-schemas.ts` (`numberParam`,
`addressSchema`), `src/requests/requests-routes.ts`,
`src/requests/delete-request-data.ts`, `src/requests/generate-request.ts`,
`src/seed/fake-people.ts`, `src/seed/scenarios/scenario-builders.ts`,
`src/idempotency/idempotency-contract.ts` and `idempotency-schema.ts`,
`src/database/account-policies.sql`, `src/database/classification.ts`,
`src/accounts/accounts-functions.sql`, `packages/rust/codegen/src/main.rs`,
`packages/paperful-mcp/src/create-mcp-server.ts`, `docs/api/errors.md`,
`docs-site/reference/signature-requests.md`, `drizzle/` and
`drizzle/down/`. Nothing in the repo was changed except this file.

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | Moot: no coordinates stored. Forward-path bullet keeps the area-test note for the PO box plan. |
| R1-2 | Resolved | Coordinates: purpose, role, minimization stated. |
| R1-3 | Resolved | No CLI work; real command set named. |
| R1-4 | Resolved | `request_delete_data` changes only in `requests-functions.sql`; migration 0009 adds columns and the check only; rollback names the code revert. |
| R2-1 | Resolved | Item 4 (worldwide coordinates) is moot now that coordinates are neither stored nor counted. |
| R3-1 | Rebuttal accepted (moot) | The forever-kept counts table is gone; city and state are erased with the request. The free-text half of R3-1 survives in a new form and is raised as R4-1 with new evidence. |
| R3-2 | Resolved | Grid dropped. Goals: "Coordinates never fill them (D1)". |
| R3-3 | Resolved | Row kept, fingerprint overwritten with a sentinel on the existing three-ID match; duplicate-create regression test added. Residual behavior note in R4-4. |
| R3-4 | Resolved | Moot: no new function or grant. One stale sentence remains (R4-3). |
| R3-5 | Resolved | No cron. Cleanup rides on a claim, so the database is already awake; scale to zero holds. Residuals in R4-5. |

Minors: R3-6 resolved (the plan now names `rewrite()` and scopes the
strip to number-or-string unions, which avoids changing integer types
elsewhere). R3-7 resolved (current mapper behavior pinned, rectangle
errors unchanged). R3-8 and R3-9 moot or resolved (no counts row; reader
named as the owner role). R3-10 resolved for the terms line; the Security
and privacy table as the inventory record is acceptable while no
inventory file exists. R3-11 resolved by re-estimate, see R4-9.

## Findings

### R4-1: City and state classified `internal`; repo precedent and the checklist make them `confidential`

- Severity: major
- Category: compliance
- Finding: The plan classifies `signer_city` and `signer_state` as
  `internal` because "a city and state alone do not identify a person".
  They are not alone:
  1. `addressSchema.city` is `z.string().trim().min(1).max(100)`, free
     caller text. The repo already classifies caller free text that may
     name a person as `confidential`: `signature_fields.label` and
     `anchor_text` carry the comment "Caller-chosen text from the
     document; may name a person." A city field can hold a care-of name,
     a unit, or a typo unique to one person, exactly the case that
     comment covers.
  2. Each value sits on a row with the request ID, account and
     timestamps, and the account holds the signer's name for that ID. It
     is a component of the signer's address, which the same table
     classifies `confidential` (`signerAddressSealed`). Under the CCPA it
     is personal information because it is reasonably linkable to a
     consumer, regardless of whether it identifies them on its own.
  3. The class is what conventions rule 10 makes greppable and what
     drives the checklist rules. As `internal`, `grep -rn
     "classification: 'confidential'"` misses the only plaintext signer
     address data in the schema, and the confidential rules ("never in
     logs, URLs, analytics, error reports"; "access logged") are not
     applied to it.
  4. The table header in `requests-schema.ts` states an invariant this
     change breaks: "Personal data (signer name and address, metadata) is
     stored only sealed under the request's data key". The plan does not
     say it updates that comment, so the code will assert the opposite of
     what it does.
- Evidence: Plan, Approach, City and state: "Classification `internal`:
  a city and state alone do not identify a person". Security and privacy
  table: "Signer city and state | internal". `requests-schema.ts`
  `signatureFieldsClassified` and header comment.
- Suggested fix: Classify both columns `confidential` in
  `requestsClassified` and the Security and privacy table. Rewrite the
  table header comment to say city and state are kept in plain text for
  Rafael's direction, erased by `request_delete_data`. Say how the
  confidential rules hold: tenant-scoped through the existing RLS policy;
  never in responses, logs, events, webhooks or error bodies (see R4-6
  for the test); Rafael's owner-role reads are aggregate queries over
  live rows (checklist section 2, "Production debugging uses IDs and
  aggregate queries"), and access to the Neon console is the access
  control and record for them. Storage stays exactly as Rafael asked;
  only the label and its stated handling change.

### R4-2: Hand-written deletion fixtures will violate the new check

- Severity: minor
- Category: testing
- Finding: Several tests set `data_deleted_at` directly with a hand list
  of nulled columns rather than calling `request_delete_data`:
  `src/audit/audit-triggers.test.ts` (line 83), `src/intake/intake.test.ts`
  (line 96), `src/signer/signer-functions.test.ts` (line 65). Once the
  generator and scenarios fill city and state on rows with an address,
  these updates fail `requests_deleted_data` whenever the seeded row has
  an address. They fail loudly, so this is rework, not a hidden risk,
  but the plan does not list it.
- Evidence: Work unit 2 and Tests list no fixture updates.
- Suggested fix: Name these files in unit 2 and add `signer_city = null,
  signer_state = null` to each hand update (or switch them to the
  function where the test does not depend on bypassing it).

### R4-3: Security section still describes the withdrawn counts function

- Severity: minor
- Category: correctness
- Finding: "New privilege: api role gets execute on one definer
  function, no table access" describes the dropped counts design. There
  is no new function now. City and state are written by `pfp_app`
  through its existing `grant insert, update on requests`, and the
  column `select` grant in `account-policies.sql` is rebuilt from
  `pg_attribute` on apply, so `pfp_app` will also read both new columns.
  That is fine under RLS, but the plan should state it rather than claim
  no new access.
- Evidence: Security and privacy, second bullet.
- Suggested fix: Replace with: "No new role, function or grant. `pfp_app`
  writes and reads the two columns through existing grants, held to its
  account and mode by RLS."

### R4-4: The sentinel changes what a same-request retry returns, and leaves a dead branch

- Severity: minor
- Category: correctness
- Finding: With `request_sha256 = 'deleted'`, `replay` throws
  `ERR_IDEMPOTENCY_KEY_REUSED` before it reaches the
  `responseSealed === null` branch that today renders the deleted object.
  That branch, and the contract comment "for a saved response that
  delete_data removed", become dead for every row the sentinel touches.
  The sentinel also hits rows whose fingerprint holds no personal data
  (cancel and signer-link rotation, whose body is `{ requestID }`), so a
  retried cancel after deletion now gets 409 too. `docs/api/errors.md`
  says this code means "This Idempotency-Key was used with a different
  request", which becomes untrue for these cases. The duplicate-create
  protection itself is correct.
- Evidence: Approach, Discard: "A retry then fails the fingerprint
  compare with `idempotency_key_reused`." `idempotency-contract.ts`
  `replay`.
- Suggested fix: Either add an explicit sentinel branch in `replay`
  (sentinel and `requestID` set: render the current object, as today) and
  assert that in the test, or keep the 409 and update the error text and
  contract comment and remove the dead branch. State which.

### R4-5: Cleanup scope, query shape and retention bound are stated loosely

- Severity: minor
- Category: correctness
- Finding:
  1. RLS on `idempotency_keys` is account and mode, so "expired rows of
     the same account" is in practice the same account and mode; test
     claims never clean live rows.
  2. Postgres `delete` has no `limit`; "up to 20" needs `id in (select
     id ... where expires_at <= now limit 20)`.
  3. The only index is `(account_id, mode, key)`. When few rows have
     expired, the subselect scans every unexpired key of the account on
     each claim, so create latency grows with a busy account's daily key
     count. An index on `(account_id, mode, expires_at)` avoids that but
     is a schema change (migration, snapshot, rollback), which the Data
     model changes table rules out ("None").
  4. "until its next request or account deletion": no account deletion
     path exists in the codebase, and nothing removes idempotency rows
     for a closed account. The true bound is "until the account's next
     keyed request in that mode".
- Evidence: Approach, Discard, cleanup bullet; Data model changes, third
  row.
- Suggested fix: Say account and mode; give the statement shape; either
  add the index to migration 0009 (with its down and snapshot) or state
  why the scan is acceptable at expected volume; correct the bound.

### R4-6: No test pins that city and state stay out of responses, events and webhooks

- Severity: minor
- Category: testing
- Finding: The plan says city and state are "not in responses, logs or
  events". Today `serializeSignatureRequest` selects named columns, so
  that holds, but nothing alarms if a later change serializes the row
  more broadly. This is now the one plaintext signer field in `requests`.
- Evidence: Tests list: the coordinates leak test checks the stored row,
  event snapshot and idempotent response for coordinates only.
- Suggested fix: Extend that test: with a distinctive fake city, the
  create response, a retrieve, the opened event snapshot and the webhook
  payload do not contain it.

### R4-7: Test-mode storage and the D2 gate

- Severity: minor
- Category: compliance
- Finding: Live mode is not available yet
  (`accounts-functions.sql` raises `ERR_LIVE_MODE_UNAVAILABLE`; plan C
  enables it). So every city and state this plan stores until then is
  test-mode data that Rafael's queries exclude by `mode = 'live'`. Test
  callers can still send real people's addresses. Storing them serves no
  stated purpose (checklist section 3, "Collect the minimum"). Separately,
  D2 lists "Gates units: none", yet the use for paperfulpost's own
  planning needs the terms line before live signers' data is used, and
  the reference docs for `signer.address` do not tell accounts that city
  and state are kept until `delete_data`, which accounts need to give
  their own notice.
- Evidence: Approach: "in both modes. Rafael filters by `mode = 'live'`
  when querying." Open decisions, D2 row.
- Suggested fix: Fill the columns only when the request's mode is
  `live`, or say why test rows are worth keeping. Make D2 gate the live
  launch (plan C) instead of "none". Add one sentence to the
  `signer.address` description: city and state are kept with the request
  until its data is deleted.

### R4-8: Migration and generator details

- Severity: minor
- Category: conventions
- Finding:
  1. The migration row names `0009_signer_city_state.sql` and its down
     file but not the Drizzle schema change, `meta/0009_snapshot.json`
     and the `_journal.json` entry, which drizzle-kit needs to stay in
     step.
  2. Adding `pickFakeAddress(rng)` inside `generateRequest` consumes
     random draws and shifts every later value for a fixed seed. Draw it
     after the existing fields (or only when the row has an address) so
     seeded tests do not churn.
  3. `generateRequestInMail` sets an address without city and state, and
     `generateRequestWithDeletedData` must null both; only the second is
     named.
  4. Existing rows are not backfilled (the address is sealed). Worth one
     line so nobody reads the counts as complete history.
- Evidence: Data model changes, first row; `generate-request.ts`.
- Suggested fix: Name the snapshot and journal; fix draw placement; cover
  the in-mail variant; add the no-backfill line.

### R4-9: Exponent pattern and ASR estimate

- Severity: minor
- Category: estimate
- Finding: The exponent pattern is described by example only. It should
  be stated exactly, for example `^-?\d+(\.\d+)?([eE][-+]?\d+)?$`, so it
  accepts JavaScript's `5e-7` and Python's `5e-05` and `1e+16`, and the
  regenerated `openapi.json` pattern for rectangle fields changes in the
  same commit. Unit 5 budgets 80k for four Opus ASR rounds that each read
  a dozen or more source files; that looks low against this round alone.
- Evidence: Approach, Schema; Work units row 5.
- Suggested fix: State the regex and test `1e-7` as well as `5e-05`.
  Re-estimate unit 5 from the actuals of rounds 1 to 4.

## Compliance checklist coverage

- 1 Data classification: applies. Coordinates transient, covered. City
  and state misclassified (R4-1).
- 2 Security: applies. No new role, endpoint, secret or external call.
  Existing RLS covers the new columns; stale privilege sentence (R4-3).
  Error bodies do not echo values, pinned by a test.
- 3 Privacy: applies. Purpose stated for both. Retention: city and state
  until `delete_data`, erased by the function and enforced by the check
  constraint; idempotency fingerprints erased by sentinel and cleaned on
  claim (R4-5 for the bound). Minimization for test mode (R4-7). No new
  processor; no cross-border change.
- 4 HR and employment law: CCPA covers applicants and employees, handled
  under section 3. City and state drive no decision about a person and
  are not shown to hiring decision makers (not in responses), so the
  address-as-proxy concern does not arise.
- 5 SOC2: CC8 through plan and ASR. C1 and P depend on R4-1. A1 and cost:
  no new store, no idle work.
- 6 AI-specific: no product LLM call. MCP description carries the
  minimization line.

## Out of scope

- The idempotency fingerprint is an unkeyed SHA-256 of a body holding
  name and address. An HMAC keyed per account would make the sentinel and
  cleanup matter less (carried from asr-03).
- The PO box plan should decide whether a chosen box ID in a response is
  itself location data (carried from earlier rounds).
- Requests created before 0009 have no city and state; a one-time
  backfill would need the vault and is a separate decision.

## Verdict rationale

Every earlier blocker and major is resolved or moot, and the coordinates
design, erasure path, migration and rollback, idempotency sentinel and
scale-to-zero story are now sound. One major remains: the new plaintext
columns are classified `internal` against the repo's own precedent for
caller free text and the table's stated invariant (R4-1). The fix is a
two-token change plus two sentences, and the remaining findings are
minors. This is round 4, so under `asr.md` the orchestrator escalates to
Rafael; a fix of R4-1 alone would meet the bar for approval.
