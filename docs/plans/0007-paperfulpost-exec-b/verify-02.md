# Verification 02: Plan 0007 paperfulpost staff console, retention and first deploy (execution plan B)

| Field | Value |
|---|---|
| Plan | `docs/plans/0007-paperfulpost-exec-b/plan.md` |
| Commits | `96cd6bc..0879e87` (plan B fix commit `0879e87`; plan C's `dc3bfd9` skipped except at shared touch points) |
| Verifier | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-22 |
| Verdict | PASS |

Inputs used: `verify-01.md`, the plan's Deviations, the diff of `0879e87`,
and runs on HEAD (`0879e87`): `pnpm typecheck` clean, `pnpm lint` clean
(ESLint, dependency-cruiser, codes, em-dashes, comment IDs, copy, glossary,
Knip), `pnpm test` 109 files and 661 tests passed, `pnpm test:concurrency`
8 files and 11 tests passed. The changed test files were also run on
their own (`send-letter-task`, `api-host`, `retention-rows`,
`intake-checks`, `ledger-append`, `owner-commands`: 6 files, 26 passed).

## Round 1 findings

| Finding | Status | Evidence |
|---|---|---|
| V1-1 (major) 7-year delete while the paper is held | Fixed | `app_request_seven_year_due` returns null while an `originals` row is `held` (the only status before `destroyed` or `released`, release in progress included) and otherwise runs 7 years from the later of the end and `destroyed_at`/`released_at`. `retention-rows.test.ts` seeds a 2555-day hold, passes at 2560 days with everything kept, then shreds and checks the request, original and chain survive 7 years from the shred and go after. Passes. |
| V1-2 (minor) per-step claim tests | Fixed | `intake-checks.test.ts` new test covers match, finish, split review and attestation without the claim, plus a verifier claiming at scan and a receiver at attest; `originals.test.ts` covers file and shred at intake. Passes. |
| V1-3 (minor) cross-mode originals | Fixed | `cross-account-access.test.ts` calls `original_extend` and `original_release_create` with A's test key against A's live request and checks the row is unchanged. Passes. |
| V1-4 (minor) custodian with a viewing role | Accepted | Listed in Deviations as left as built for Rafael's review. |
| V1-5 (minor) open intake with no clock | Fixed | `app_intake_paper_due` and `app_intake_upload_due` give an open intake 90 days from arrival (null under legal hold); `retention_intake_apply` drops its pages and claim and makes it `unmatched`; opening puts the marker. `retention.test.ts` checks objects at 89 days and none at 90, and the intake off the work list. See V2-1. |
| V1-6 (minor) address copies | Fixed | Pending releases withdrawn with their address by `app_request_delete_documents` and `app_request_shred_data` (the delete_data path); return address now always on the 90-day clock. Both tested. A confirmed release keeps its address until mailed, stated in Deviations. |
| V1-7 (minor) api host untested | Fixed | `refuseOffAppHost` lets a non-app host reach only `/v1/`, `/.well-known/`, `/docs`, `/webhooks/stripe/`, `/webhooks/lob/`; `/auth/*` is refused before the auth Worker. Docs routes are mounted before the middleware. The Stripe and Lob routes are `/webhooks/stripe/:mode` and `/webhooks/lob/:mode`, so both prefixes match; receipt key sets are under `/.well-known/`. The files and staff hosts are other Workers. `api-host.test.ts` checks a key call works and sign in, sign up, dashboard GET and POST, `/keys` and `/signer/session` answer 404 with no cookie and write nothing. Smoke test covers the api host headers. |
| V1-8 (minor) owner guards | Fixed | `scripts/admin.ts` and `scripts/staff-grant.ts` call `refuseOutsideOwnerMachine` with `--production`; `owner-commands.test.ts` covers it. |
| V1-9 (minor) stale deviations | Fixed, one part open | The three entries are corrected and the lost-dispute rule now also waits on any other open freeze, as planned (tested). The Token actuals table is still empty; it is due when the plan closes (AGENTS.md rule 9). |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | All new tests are breakage alarms for the fixed behavior. |
| 2 | Security and privacy controls implemented | Pass with a minor | V2-1. |
| 3 | Migration, rollback, generator changes | Pass | Function changes only; no table or column change. |
| 4 | Non-lint conventions | Pass | Comments state the invariants (hold outlives 7 years, unmatched path). |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | No policy path touched; no new dependency or cron. |
| 6 | Deviations listed | Pass | Every fix and the V1-4 acceptance is under Deviations. |
| 7 | `Plan:` trailers present | Pass | `0879e87` carries `Plan: docs/plans/0007-paperfulpost-exec-b/plan.md`. |

## Findings

### V2-1: An unfinished intake dropped at 90 days leaves no custody entry on its matched requests

- Severity: minor
- Finding: A page match writes `intake.page_matched` on the request's
  custody chain. When `retention_intake_apply` drops an open intake at 90
  days, it deletes its `intake_pages` rows and writes only an audit row
  (and only when the intake was claimed). The request's chain then shows
  a matched page with no later entry saying the match was dropped, and
  the request goes on waiting for paper that staff did hold.
- Evidence: `src/deadlines/retention-functions.sql`,
  `retention_intake_apply`, the new `if v_intake.state = 'open' ...`
  block; `src/intake/intake-functions.sql` line 331.
- Fix: before the delete, append a custody entry (for example
  `intake.match_dropped` with the intake ID) to each distinct matched
  request's chain, and check it in the 90-day retention test. Or record
  the gap under Deviations.
