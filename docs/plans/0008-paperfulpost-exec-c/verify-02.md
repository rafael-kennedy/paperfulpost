# Verification 02: Plan 0008 paperfulpost self-serve accounts, billing and outbound mail (execution plan C)

| Field | Value |
|---|---|
| Plan | `docs/plans/0008-paperfulpost-exec-c/plan.md` |
| Commits | `96cd6bc..0879e87` (plan C fix commit `dc3bfd9`; plan B's `0879e87` skipped except at shared touch points) |
| Verifier | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-22 |
| Verdict | PASS |

Inputs used: `verify-01.md`, the plan's Deviations, the diff of `dc3bfd9`,
and runs on HEAD (`0879e87`): `pnpm typecheck` clean, `pnpm lint` clean
(ESLint, dependency-cruiser, codes, em-dashes, comment IDs, copy, glossary,
Knip), `pnpm test` 109 files and 661 tests passed, `pnpm test:concurrency`
8 files and 11 tests passed. `send-letter-task.test.ts` and
`ledger-append.test.ts` were also run on their own (pass). One throwaway
PGlite probe, outside the repository, opened the test snapshot as
`pfp_app` (V2-1).

## Round 1 findings

| Finding | Status | Evidence |
|---|---|---|
| V1-1 (blocker) minute cron wakes Neon | Fixed | `sweepTasks` reads `outbox:last_write` and returns null with no connection when it is absent or older than 15 minutes, as `sweepOutbox` does. Writers: request create and every transition touch the marker in `recordEvent` (before commit); close begin and every applied Stripe event touch it after commit and before the enqueue. Test: an idle sweep sends zero queries; a failed enqueue is resent a minute later; 16 minutes on, zero queries again. Passes. Residual strand cases in V2-2. |
| V1-2 (major) cancel at `printing` | Fixed | Caller cancel (`isCancelable`) and staff cancel (`staff_cancel_request_bind`) refuse `printing` with no `mail_tracking_id` when a `send_letter` task row exists. The request leaves that state when Lob accepts (tracking ID set, letter lines settle) or definitively rejects (`lob_failure`), so a working task cannot strand it. Test: cancel refused while the first post times out and between retries, allowed after acceptance with the letter lines settled. Passes. A dead-lettered letter stays uncancelable until re-driven, which is the intended outcome while Lob's answer is unknown. Error message, route description, OpenAPI and Python SDK docs updated. Expiry gap in V2-3. |
| V1-3 (minor) signature failure alerts | Fixed | `ALERT_LOB_SIGNATURE_FAILED` and `ALERT_STRIPE_SIGNATURE_FAILED` sent on failure, capped hourly; both webhook tests assert them. |
| V1-4 (minor) Deviations placement, Dependencies | Fixed | Unit lists moved under `## Deviations`; the Dependencies bullet names `react-router` and `@tanstack/react-query` with the reason. |
| V1-5 (minor) reset timing | Fixed | The reset email is sent through `runAfterResponse` (the Worker's `waitUntil`, connections closed after it settles); both branches answer after the same database call. `sign-up.test.ts` checks no email is sent before the response and one after. |
| V1-6 (minor) MFA enrollment without step-up | Accepted | Listed in Deviations as left as built for Rafael's review. |
| V1-7 (minor) pfp_app refund and settle | Fixed in intent, bypassable | `ledger_append` allows `pfp_app` `refund`/`settle` only at `pg_trigger_depth() > 0`; test refuses direct calls. A trigger `pfp_app` creates itself also passes: V2-1. |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | New tests are breakage alarms for the fixed behavior. |
| 2 | Security and privacy controls implemented | Pass with minors | V2-1, V2-3. |
| 3 | Migration, rollback, generator changes | Pass | Function and code changes only. |
| 4 | Non-lint conventions | Pass with a minor | The `sweepTasks` comment claims every task writer touches the marker, which the Deviations entry contradicts (V2-2). |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | The cron opens Neon only within 15 minutes of a write. No policy path touched. |
| 6 | Deviations listed | Pass | Each fix and the V1-6 acceptance is under Deviations. The token actuals table is still empty, due when the plan closes. |
| 7 | `Plan:` trailers present | Pass | `dc3bfd9` carries `Plan: docs/plans/0008-paperfulpost-exec-c/plan.md`. |

## Findings

### V2-1: `pfp_app` can pass the trigger-depth check with a temporary trigger of its own

- Severity: minor
- Finding: `pfp_app` keeps the default `TEMPORARY` privilege on the
  database. It can create a temp table, a `pg_temp` trigger function and a
  trigger, and from that trigger call `ledger_append` with `refund` and any
  cents for its own account and mode; `pg_trigger_depth()` is 1 there and
  `app_caller_has_role('pfp_app')` still sees `pfp_app`. Probe on the test
  snapshot, as `pfp_app`: `has_database_privilege(..., 'TEMP')` true; create
  temp table, `create function pg_temp.f() returns trigger`, `create
  trigger ... on pg_temp.t` all succeed; inside it `pg_trigger_depth()` is
  `1`. It needs arbitrary SQL as `pfp_app` (no such path exists), so this
  stays defence in depth, as V1-7 was.
- Evidence: `src/billing/billing-functions.sql` `ledger_append`
  (`pg_trigger_depth() > 0`); no `revoke temporary on database` anywhere
  in `src/` or `drizzle/`.
- Fix: revoke `TEMPORARY` on the database from `PUBLIC` (granting it back
  only to roles that need it, probably none) and add a catalog test that
  `pfp_app` lacks it; or move the line-to-ledger write into an internal
  function not granted to `pfp_app` that `app_request_charge_ledger` calls,
  and refuse `refund`/`settle` from `pfp_app` in `ledger_append` outright.

### V2-2: Some task rows wait for an unrelated write, and the named remedy does not exist

- Severity: minor
- Finding: The gate opens only on an outbox marker write. (a) A positive
  `admin_ledger_adjustment` on a closed account (`pnpm admin`) inserts a
  `close_account` task with no enqueue and no marker write, so the
  account's money is not refunded until some unrelated create, transition,
  close or Stripe event happens; on a quiet platform that can be days. (b)
  A `pfp-tasks` outage longer than the 15-minute window leaves the rows it
  covered undispatched until the next write. The Deviations entry
  discloses (a) and names "the runbook's re-drive", but
  `docs/runbooks/` has no re-drive or task-outbox step, and a re-drive of
  `pfp-tasks-dlq` would not reach a row never enqueued. The `sweepTasks`
  comment says every writer touches the marker, which is not so.
- Evidence: `src/api/consume-task.ts` `sweepTasks` comment;
  `src/admin/admin-functions.sql` `admin_ledger_adjustment`;
  `src/billing/billing-functions.sql` `ledger_append` close task insert;
  `scripts/admin.ts` line 108; `docs/runbooks/first-deploy.md` (queues
  only).
- Fix: have `pnpm admin` report a returned close task and write the
  marker (or refuse a positive adjustment to a closed account), correct
  the comment, and add a runbook step for undispatched `task_outbox` rows
  and DLQ re-drive (writing the marker opens the sweep).

### V2-3: Expiry still refunds a letter whose outcome at Lob is unknown

- Severity: minor
- Finding: The fix closes caller and staff cancel at `printing`, but
  `deadline_expire_due` takes any `awaiting_signer` request past
  `expires_at`, `printing` included. A letter that dead-letters (about 17
  hours of retries) and is not re-driven before `expires_at` (7 days at
  least) is expired, its letter lines refunded, while
  Lob may have printed it: the V1-2 loss by another door. Rare, and the
  operator is alerted at dead letter.
- Evidence: `src/deadlines/deadlines-functions.sql`
  `deadline_expire_due`; `src/deadlines/expire-due-requests.ts`;
  `src/api/consume-task.ts` (dead letter leaves the request at
  `printing`).
- Fix: skip `printing` with no tracking ID and a `send_letter` task in
  `deadline_expire_due` (as cancel does), letting the re-drive settle it
  first; or list it under Deviations with the runbook step.
