# Verification 04: Plan 0002 paperfulpost core API (execution plan A), unit 2, round 2

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `f55592d..5f7c289` (1 commit, the verify-03 fixes, `claude/unit-2-api`, PR 3) |
| Verifier | Claude Code verifier subagent, Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS (0 blockers, 2 majors, 2 minors) |

Scope: confirm each verify-03 finding is fixed, re-run the attacks for
V3-1, V3-2, V3-3 and V3-4, and review `5f7c289` for new problems, with
attention to the idempotency lease, metadata on files and endpoints,
migration `0002_api_fixes`, `enabled_events` and the relay guard ranges.

Runs on `5f7c289`: `pnpm typecheck` clean; `pnpm lint` clean (ESLint,
dependency-cruiser, check-codes with 49 codes and 37 public, em-dashes,
glossary, Knip with only configuration hints); `pnpm test` 26 files,
192 tests passed; `pnpm test:concurrency` 3 files, 3 tests passed.

Probes were run from a throwaway vitest config and test file under
`/tmp/probes` (outside the repo; working tree clean afterwards):

- V3-1 again, through JSON instead of multipart: a quote body with own
  `__proto__` keys at the top level, under `signer` and under `metadata`
  (plus `constructor.prototype`), an endpoint create and a request
  metadata update with `metadata.__proto__`, and a
  `metadata[constructor]` list filter. Results 400, 201, 200, 400;
  `({}).polluted` stayed undefined. The `__proto__` key is dropped by
  zod, and the merge uses spread and `Object.fromEntries`, which define
  own properties only. The multipart case is covered by
  `read-upload-body.test.ts` across three routes and five names.
- The idempotency lease (V4-1): a create with `Idempotency-Key: k1`, its
  saved response cleared to simulate a crash after the work committed,
  the clock advanced 61 s, the same call again. Both answered 201 with
  different IDs (`sr_1ewu...`, `sr_yEOr...`) and the table held two
  requests.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | New tests are alarms for their findings: multipart prototype names (V3-1), metadata vs `delete_data` race on real connections (V3-2), microsecond pagination both directions on events and requests (V3-3), failed remove then retry (V3-4), `enabled_events` forms (V3-5), file and endpoint metadata sealed and replayed (V3-6), `signer_link` replay (V3-8), relay refusals and positive controls (V3-9), lease takeover (V3-10), embed ports (V3-11). The lease test asserts the takeover but not that the work ran only once (V4-1). |
| 2 | Security and privacy controls implemented | Findings | V3-1 to V3-4 hold under the probes above and their tests. The lease can now run a paid create twice (V4-1); a create that fails after its commit deletes its PDF and frees the key (V4-2). |
| 3 | Migration, rollback, generator changes | Pass, one minor | `0002_api_fixes` with hand-written down file, both run by `apply-database.test.ts`; `generateFileWithDeletedData` added, endpoint generator updated. New metadata columns are never generated non-null (V4-3). |
| 4 | Non-lint conventions | Pass | Error bodies from the registry; new SQL function granted and in `function-grants.json`; classification added for `files.metadata_sealed`. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | No new dependency or binding. No policy file touched. |
| 6 | Deviations listed | Pass | Crypto-shredding and pending removes, `enabled_events` `["*"]`, metadata on every object, the lease, embed ports, relay ranges and the V3-7 caps (flagged for Rafael) are recorded. |
| 7 | `Plan:` trailers present | Pass | `5f7c289` carries it. |

## Status of verify-03 findings

| # | Status | Note |
|---|---|---|
| V3-1 | Fixed | Map tree, refused segments, refused metadata keys and filter keys. Re-attacked through multipart (test) and JSON (probe). |
| V3-2 | Fixed | `for update` on read, `data_deleted_at is null` on write; the concurrency test holds the update at its vault call while `delete_data` runs, and passes. |
| V3-3 | Fixed | The cursor position is a subquery on the cursor row, so no `Date` round trip. `fetch-page.test.ts` uses distinct microseconds in one millisecond, in an order unlike ID order, and walks both directions. |
| V3-4 | Fixed | `request_delete_data` nulls `data_key_wrapped` and `metadata_sealed` in its transaction (crypto-shredding), keeps `object_key` and `stamped_object_key` until `request_object_removed`, and returns pending keys on every call. The test makes the first remove fail, checks the key is gone while the object remains, and checks the retry removes it before 200. The stamped document stays under the request key until removed; recorded, accepted, since the call now fails until it is gone. |
| V3-5 | Fixed | See judgement below. |
| V3-6 | Fixed | See judgement below. |
| V3-7 | Open, waiting on Rafael | Recorded in bold in Deviations. Not a finding of this round. |
| V3-8 | Fixed | Pagination test and `signer_link` replay test. |
| V3-9 | Fixed | See judgement below. |
| V3-10 | Replaced by V4-1 | The 24-hour lock is gone, but the takeover is unsafe. |
| V3-11 | Fixed | Parser drops default ports and refuses 0, leading zero and over 65535; table checks match; migration normalizes stored rows. |

## Judgement of the areas named for this round

- **Lease.** It breaks the idempotency promise; see V4-1.
- **Metadata on files and endpoints.** Sealed under the object's own data
  key, as R1-9 requires for requests; an endpoint gets a key the first
  time it has metadata, and the table check ties `metadata_sealed` to a
  key. Saved idempotent responses that hold metadata are sealed under the
  same key with `request_id` naming the file or endpoint, and
  `request_delete_data` clears a file's saved responses along with its
  key; a replay then renders the file with `metadata: {}`. Sound. The
  endpoint update holds the row lock across vault calls, as the request
  metadata update already did; acceptable at this scale.
- **Migration 0002 and its down file.** The up file drops the old checks,
  rewrites rows to the new rules (deleted files lose their key, empty
  `enabled_events` become `{*}`, default ports dropped) and then adds the
  checks, in a safe order. The down file reverses it and writes a
  `'deleted'` marker into `data_key_wrapped` to satisfy the old not-null,
  which is unopenable and only on deleted files. It also forgets pending
  object keys, leaving those objects for plan B's purge; they are already
  unreadable without the key. The rollback test runs on an empty
  database only, so the data rewrites are untested; acceptable for a
  rollback that has no production data yet.
- **`enabled_events`.** api.md says only "`enabled_events` filter" and
  that webhooks copy Stripe. `["*"]` and a refused empty list match
  Stripe. Defaulting to `["*"]` when the field is omitted differs from
  Stripe, where the field is required, but is recorded and harmless.
  `outbox_targets` matches `*` or the type, and the table check forbids
  `*` mixed with types. No finding.
- **Relay guard ranges.** Checked against the IANA special-purpose
  registry: the blocked IPv6 list now covers discard-only (`100::/64`),
  dummy (`100:0:0:1::/64`), `2001::/23`, documentation, `3fff::/20`,
  local-use NAT64 `64:ff9b:1::/48`, `5f00::/16`, ULA, link-local,
  site-local and multicast. IPv4-mapped, IPv4-translated
  (`::ffff:0:0:0/96`), IPv4-compatible (which covers `::` and `::1` as
  `0.0.0.0/8`), well-known NAT64 and 6to4 are checked by their embedded
  IPv4 against a list that covers every IPv4 range not globally
  reachable. The CIDR byte prefixes and bit lengths are correct, and the
  blocked list is now checked before the embedded address. No finding.

## Findings

### V4-1: The 60-second lease can run a paid create twice

- Severity: major
- Finding: `claimKey` deletes a claim that has no saved response once it
  is 60 s old and lets the retry run the work again, with no check of
  whether the first attempt's work already committed. Two cases reach it.
  (a) The work committed and the response was never saved: the isolate
  died, or `save` failed (its vault seal or transaction), which surfaces
  as 500 `api_error`, which api.md calls safe to retry. (b) The first
  attempt is still running after 60 s (a file-by-URL fetch of up to three
  hops at 10 s each, PDF preparation, vault and R2 calls) when the SDK
  times out and retries. Either way a second signature request is
  created, charged and later mailed under the same key, and in case (b)
  the first attempt's `save` then updates a row that no longer exists,
  silently. api.md's Idempotency section exists to block duplicate mail
  for callers who send a key, and its SDKs rely on retries with the same
  key being safe; this makes them unsafe exactly in the failure cases
  they are for. The original V3-10 was a liveness problem (minor); the
  fix trades it for a duplicate-charge problem.
- Evidence: `src/idempotency/idempotency-contract.ts` `claimKey` (the
  `or(... isNull(responseStatus), lte(createdAt, leaseStart))` delete)
  and `save` (update by `id`, result unchecked); probe above (two 201s,
  two request rows, one key); `idempotency.test.ts` "lets a retry take
  over" asserts the second 201 but not that only one request exists.
- Fix: bind the claim to the work's commit and refuse to re-run committed
  work.
  1. In the create's commit transaction (`writeRequest`), and likewise
     in the file and endpoint creates, run
     `update idempotency_keys set request_id = <new id> where id = <claim> and response_status is null returning id`
     and roll back the create if no row is returned (the claim was taken
     over). This fences a slow first attempt.
  2. In `claimKey`, a claim with no response and `request_id` set is
     never deleted: the retry renders the current object (as
     `renderDeleted` does, without one-time links), saves it, and
     answers it as a replay.
  3. A claim with no response and no `request_id` answers 409
     `idempotency_key_in_use` until the lease ends, and only then may be
     taken over; the fence in step 1 makes the late first attempt fail
     rather than commit a duplicate.
  Tests: the crash case (response cleared, `request_id` kept, clock
  advanced) must replay the first ID with exactly one request and one
  set of charges; the in-flight case (take over while the first work is
  held before its commit) must leave one request and fail the first
  attempt.

### V4-2: A create that fails after its commit deletes its PDF and frees the key

- Severity: major
- Finding: `writeRequest` commits the request, its charges and custody
  entry, then calls `serializeSignatureRequest`, which opens the metadata
  through the vault. If that call (or anything after the commit) throws,
  the `catch` in `createSignatureRequest` removes the newly stored PDF
  from R2, although a committed, charged request now points at it, and
  `runIdempotent`'s `catch` deletes the claim, so an immediate retry with
  the same key creates a second request. Present since `2ff98e5` (unit 2)
  and missed by verify-03; it is the same class of failure as V4-1.
- Evidence: `src/requests/create-signature-request.ts` `writeRequest`
  (serialize after `runAccountTransaction` returns) and the `try`/`catch`
  around it in `createSignatureRequest`;
  `src/idempotency/idempotency-contract.ts` `runIdempotent` (claim
  deleted on any error from `work`).
- Fix: remove the stored PDF only when the write transaction itself
  failed (put the `catch` around `runAccountTransaction` alone). Never
  delete the claim once the work has committed: with V4-1's fix the
  claim holds `request_id` from the commit, so `runIdempotent` deletes a
  claim on error only when `request_id` is still null. Test: make the
  vault's open fail once after a create with metadata, then check the
  stored object still exists and a retry with the same key replays the
  one request.

### V4-3: New metadata columns are never generated

- Severity: minor
- Finding: `generateFile` always sets `metadataSealed: null`, and
  `generateWebhookEndpoint` always sets `dataKeyWrapped`, `keyVersion`
  and `metadataSealed` to null, so seeded data and tests never contain a
  file or endpoint with metadata. generators.md asks for realistic rates
  of optional fields.
- Evidence: `src/files/generate-file.ts`,
  `src/webhooks/generate-webhook-endpoint.ts`.
- Fix: a named variant per entity (for example
  `generateWebhookEndpointWithMetadata`) or a realistic share of rows
  with an opaque key and sealed metadata, kept valid under the new table
  checks and listed in `generator-validity.test.ts`.

### V4-4: The lease test cannot catch a duplicate

- Severity: minor
- Finding: the V3-10 test asserts that the takeover answers 201 and is
  then replayed, which is the behaviour V4-1 objects to; it would pass
  with any number of duplicate requests.
- Evidence: `src/idempotency/idempotency.test.ts`, "lets a retry take
  over a claim left without a response once its 60 second lease ends".
- Fix: replace it with the two tests named in V4-1's fix, each asserting
  the count of request rows and charges.

## Response

Author's response, 2026-12-16. All four findings are fixed as proposed,
with the scope notes below. No data model change: the existing
`idempotency_keys.request_id` column holds the bound object ID, so no
migration was needed. Runs after the fixes: `pnpm typecheck` clean,
`pnpm lint` clean (check-codes 49 codes, 37 public), `pnpm test` 26 files
and 194 tests passed, `pnpm test:concurrency` 3 files and 3 tests passed.

| # | Response |
|---|---|
| V4-1 | Fixed. `runIdempotent` hands the work a `bind(tx, objectID)` that runs `update idempotency_keys set request_id = <id> where id = <claim> and response_status is null returning id` and throws 409 `idempotency_key_in_use` when no row returns, which rolls back the work's transaction. The request create (`writeRequest`), file create, endpoint create, `cancel` and `signer_link` call it first in their commit transaction. `claimKey` takes over only a claim with no response, no `request_id` and an ended lease. A claim with no response and a `request_id` is answered by `replayBound`: the route's `renderCurrent` shows the object as it is now (no signer or PDF links, no endpoint secret, sealed under the object's key when it holds metadata), `save` stores it and the call answers as a replay. `save` now writes only while `response_status` is null, so a replay racing the first attempt never overwrites a saved response, and it keeps a bound `request_id` for plain responses. `renderDeleted` became `renderCurrent` and returns an outcome, so both paths share it. `idempotency_key_in_use` was already in the registry, `docs/api/errors.md` and `openapi.json`; its wording still fits. Not bound, on purpose: `delete_data` (it commits before removing stored objects, and a retry must run it again to finish a failed remove, V3-4), metadata updates and endpoint updates (running them again sets the same values). Quotes create no rows and take no key. Tests in `idempotency.test.ts`: (a) the save's transaction fails (a trigger on `idempotency_keys`), the clock moves 61 s, and the retry replays the one request with one request's charges, then replays the same body again; (b) the first attempt is held at its vault data-key call, a retry before the lease gets 409, a retry after 61 s takes over and creates one request, and the released first attempt gets 409 `idempotency_key_in_use`, leaving one request, one request's charges and one stored object. On the old code (a) fails with a second 201 carrying a fresh `signer_url` and (b) with the first attempt answering 201. The in-flight case runs in the default suite: the hold is outside any transaction, so PGlite's one connection suffices; the row-lock interleaving inside the bind is Postgres's ordinary `update` versus `delete` locking and has no concurrency test of its own. |
| V4-2 | Fixed. The `catch` that removes a new PDF now wraps only the write transaction (`writeRequest`); serializing the response runs after it. `runIdempotent` deletes a claim on error only `where request_id is null`, so a claim whose work committed stays and the retry replays it. The file create already removed its object only around its seal and insert; it now binds in that insert. Test: the vault's `/fields/open` fails once after a create with metadata; the call answers 500, the request's stored PDF is still in the blob store, and the retry with the same key answers 201 `Idempotent-Replayed: true` with the same request ID and its metadata, one request in total. On the old code it fails because the PDF was removed. |
| V4-3 | Fixed. Named variants `generateFileWithMetadata` and `generateWebhookEndpointWithMetadata` (data key, key version and sealed metadata, valid under `webhook_endpoints_metadata_key` and the file checks), plus `generateBoundIdempotencyClaim` for the new claim state (no response, `request_id` set). All three are in `generator-validity.test.ts` for 300 seeds. |
| V4-4 | Fixed. The takeover test is replaced by the two V4-1 tests, each asserting the request rows and charges. The 409 before the lease is still asserted, in test (b). |
