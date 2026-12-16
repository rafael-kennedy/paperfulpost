# Verification 05: Plan 0002 paperfulpost core API (execution plan A), unit 2, round 3

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `5f7c289..2d7d573` (1 commit, the verify-04 fixes, `claude/unit-2-api`, PR 3) |
| Verifier | Claude Code verifier subagent, Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | PASS (0 blockers, 0 majors, 1 minor) |

Scope: confirm V4-1 to V4-4 are fixed by trying to produce a duplicate
paid create (crash before save, slow first attempt past the 60 s lease,
vault failure after commit, takeover while the first attempt's commit
transaction is open), and review `2d7d573` for new problems: bound
`cancel` and `signer_link`; unbound `delete_data`, metadata and endpoint
updates; `setVaultInterceptor` reachable only from tests.

Runs on `2d7d573`: `pnpm typecheck` clean; `pnpm lint` clean (ESLint,
dependency-cruiser with no violations, check-codes 49 codes and 37 public,
em-dashes none, glossary, Knip with only configuration hints);
`pnpm test` 26 files, 194 tests passed; `pnpm test:concurrency` 3 files,
3 tests passed.

Probes were run from throwaway vitest configs and test files under
`/tmp/probes5` (outside the repo; working tree clean afterwards).

On the default suite (PGlite, `setupApp`):

- Crash after commit, before save (claim's `response_status` and
  `response_sealed` cleared, `request_id` kept), then the same call
  before and after 61 s. Request create with and without metadata: both
  retries 201 `Idempotent-Replayed: true` with the first ID, 1 request,
  1 charged request, 1 stored object. File create with and without
  metadata: replayed, same ID, metadata `{"k":"v"}` reopened, 1 file.
  Endpoint create with and without metadata: replayed, same ID,
  `secret: null`, 1 endpoint (see V5-1).
- Slow first attempt past the lease, held at `/fields/seal` (a different
  hold point from the author's `/data-keys`): request create and file
  create with metadata. The retry after 61 s answers 201; the released
  first attempt answers 409 `idempotency_key_in_use`; 1 request (1
  charge) or 1 file, and 1 stored object in each case, so the late
  attempt's PDF was removed.
- Vault failure after commit: `cancel` with `/fields/open` failing once
  answers 500, the retry answers 200 replayed with `status: canceled`.
  Endpoint create with a failing `/fields/open`: one endpoint in total.
  A `cancel` that fails with `request_not_cancelable` leaves no claim, so
  the key is freed when nothing committed.

On local Postgres (the concurrency harness, real `pfp_app_login`
connections, the real API app, a test clock):

- Takeover while the first attempt's commit transaction is open. Another
  session holds `lock table requests in share mode`, so the first attempt
  binds its claim (row lock on `idempotency_keys`) and then waits on its
  `insert into requests`. The clock moves 61 s and a retry starts; its
  `claimKey` delete waits on the bound row (two lock waiters seen in
  `pg_stat_activity`). (a) Lock released, first attempt commits: first
  201 `sr_gBr7...`, retry 201 replayed with the same ID, 1 request, 1
  charged request, 1 stored object. Under read committed the delete
  re-checks the updated row, finds `request_id` set and leaves it, and
  the retry replays the bound claim. (b) The first attempt's backend is
  cancelled after its bind, so its transaction rolls back: first 500, the
  retry takes over and creates the one request, 1 charged request, 1
  stored object (the first attempt's PDF removed). No duplicate in either
  interleaving.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | The two V4-1 tests and the V4-2 test count request rows, charges and stored objects, so they fail on a duplicate; the old takeover test is gone (V4-4). Generator validity covers the three new generators. |
| 2 | Security and privacy controls implemented | Pass | No duplicate paid create in any of the four scenarios above. Replays of bound claims omit `signer_url`, `pdf_url` and the endpoint secret, and seal under the object's key when it holds metadata. |
| 3 | Migration, rollback, generator changes | Pass | No schema change: `idempotency_keys.request_id` (no foreign key) holds the bound object ID. `generateFileWithMetadata`, `generateWebhookEndpointWithMetadata` and `generateBoundIdempotencyClaim` added and in `generator-validity.test.ts` (V4-3). |
| 4 | Non-lint conventions | Pass | Error from the registry (`ERR_IDEMPOTENCY_KEY_IN_USE`); comments state the why with finding references. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | No new dependency or binding; only `plan.md`, `verify-04.md` and `src/` touched. `setVaultInterceptor` is a closure on the object `setupApp` returns in `src/test-utils/setup-app.ts`; dependency-cruiser rule 12 forbids non-test code importing `src/test-utils/`, and the production vault client is built elsewhere, so it is unreachable from production. |
| 6 | Deviations listed | Pass | The binding, which routes are bound and which are not, and the replay without one-time links or secret are recorded. |
| 7 | `Plan:` trailers present | Pass | `2d7d573` carries it. |

## Status of verify-04 findings

| # | Status | Note |
|---|---|---|
| V4-1 | Fixed | Bind inside the commit transaction, bound claims never taken over or deleted, unbound claims a 60 s lease. Re-attacked: crash before save, slow first attempt past the lease, takeover during the open commit transaction on Postgres (commit and rollback). |
| V4-2 | Fixed | The PDF is removed only when `writeRequest`'s transaction fails; the claim is freed on error only while `request_id` is null. Re-attacked through `cancel` and endpoint create as well as the author's request create test. |
| V4-3 | Fixed | See check 3. |
| V4-4 | Fixed | See check 1. |

## Judgement of the areas named for this round

- **Bound `cancel` and `signer_link`.** Both bind first in their
  transaction; a not-found or not-cancelable error rolls the bind back
  and frees the claim (probed). A retry after a lost `signer_link`
  response replays the request without links rather than rotating again;
  the caller can rotate with a new key. Binding a foreign request ID
  is harmless because the not-found error rolls it back.
- **Unbound `delete_data`, metadata and endpoint updates.** After the
  lease a late first attempt may run again alongside the retry, and its
  `save` updates a claim row that is gone. Running these twice sets the
  same state, and `delete_data` must be re-runnable to finish a failed
  remove (V3-4). A late metadata or endpoint update could land after a
  newer update sent under another key; that is the same as two calls
  without keys and matches Stripe. No finding.
- **`save` first-writer-wins.** The update now requires
  `response_status is null`, so a replay racing the first attempt cannot
  overwrite its saved response, and a plain response keeps the bound
  `request_id`. Sound.
- **`setVaultInterceptor`.** Test-only, reset by `reset`. No finding.

## Findings

### V5-1: A lost endpoint create response leaves the caller with no way to get the secret

- Severity: minor
- Finding: when an endpoint create commits but its response is lost (the
  isolate died, or the save or a later vault call failed with 500), the
  retry now replays the bound endpoint with `secret: null`. The secret is
  shown only in the create response and there is no roll-secret route,
  so the caller holds an endpoint whose deliveries it cannot verify, and
  the only remedy (delete and create again) is not documented. Before
  `2d7d573` the retry after the lease created a second endpoint with a
  secret. This is the intended trade (recorded in Deviations: replays
  carry no one-time secret) and endpoints are not charged, so it is not
  a security issue; it is a caller trap.
- Evidence: probe "A-endpoint": first 201 with `whsec_...`, response
  cleared, retry 201 `Idempotent-Replayed: true`, `secret: null`, one
  endpoint. `renderEndpoint` in `src/webhooks/webhook-endpoints-routes.ts`
  passes `null` as the secret; the schema says "The signing secret, only
  in the create response."
- Fix: say in the endpoint `secret` description (and the create route's
  201 description) that a replayed create returns `secret: null` and that
  the caller should delete the endpoint and create it again with a new
  key; or add a roll-secret route later. May be listed in Deviations and
  left.
