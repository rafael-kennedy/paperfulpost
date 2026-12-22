# Verification 01: Plan 0008 paperfulpost self-serve accounts, billing and outbound mail (execution plan C)

| Field | Value |
|---|---|
| Plan | `docs/plans/0008-paperfulpost-exec-c/plan.md` |
| Commits | `27eb25b..52f963d` (plan C commits `843fe4e` to `4c6bcd8`, 32 commits; the 34 plan 0007 commits in the range were skipped except at shared touch points) |
| Verifier | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-22 |
| Verdict | FINDINGS |

Inputs: the approved plan and `asr-04.md`; the plan C diffs; the captured
HEAD runs `/tmp/v-typecheck.log` (clean), `/tmp/v-lint.log` (ESLint,
dependency-cruiser, codes, em-dashes, comment IDs, copy, Knip all clean),
`/tmp/v-test.log` (107 files, 648 passed), `/tmp/v-conc.log` (8 files, 11
passed); e2e 9 of 9 per the unit reports, including
`e2e/critical-path.e2e.ts`. No suite was rerun.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | Every item in the plan's Tests list maps to a passing test: identity and isolation (`cross-account-access.test.ts`), MFA, replay, step-up caps, reset and enumeration (`auth-sessions.test.ts`, `sign-up.test.ts`), CSRF and session-only routes (`dashboard-api.test.ts`), go-live gate (`go-live-gate.test.ts`), freeze (`account-freeze.test.ts`), disputes including the lost-then-won and test-mode cases (`stripe-disputes.test.ts`), top-ups (`top-ups.test.ts`), overspend and close races (concurrency suite), invariant property test, Lob task and webhook, budgets, signer email, close and export, catalog checks (credential columns, ledger update and delete, `pfp_staff` on freeze functions). The `@critical` Playwright path grew as C13's deviation says. No scaffolding tests seen. |
| 2 | Security and privacy controls implemented | Findings | Auth, session identity, RLS, go-live gate, freeze, ledger, Stripe, Lob, signer email routing and caps are as planned (see below). Gaps: V1-2 (caller cancel at `printing` refunds a letter Lob prints), V1-3 (no operator alert on provider signature failures, a Breach detection control), V1-6 (MFA enrollment without step-up). |
| 3 | Migration, rollback, generator changes | Pass | Plan C migrations 0010, 0012, 0013, 0020 each have a down file and snapshot; generators added or updated in the same commits (`generate-account-user`, `-account-session`, `-auth-email-token`, `-legal-*`, `-account-freeze`, `-ledger-entry`, `-top-up`, `-provider-event`, `-spend-counter`, `-outbound-event`, `-account-export`), checked by `generator-validity.test.ts`. |
| 4 | Non-lint conventions | Pass | Comments carry intent the code cannot show; one door per feature kept (session cookie helpers moved into `http-contract.ts`, listed); no file far past the 400-line guidance except generated and test-utility files. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Findings | Blocker V1-1: a minute cron queries Neon unconditionally. Dependencies `react-router` and `@tanstack/react-query` are new against the plan's "Dependencies. None new"; the C9 deviation gives the reason (OnlyHuman's shell, which the plan says C9 copies) and OnlyHuman pins the same majors, so they are justified, but the Security section still says none (V1-4). No processor change; no plan C commit touches a policy path (`docs/process/`, `docs/architecture/`, `docs/compliance/`, `AGENTS.md`, `CLAUDE.md`). |
| 6 | Deviations listed | Findings (minor) | Every deviation found is listed, but six units' lists (C7, C7b, C12, C8, C9, C11) sit after `## Retrospective` instead of under `## Deviations`, and C13 refers to "the C11 note above", which is below it (V1-4). |
| 7 | `Plan:` trailers present | Pass | Every commit in `27eb25b..52f963d` has a `Plan:` line (`scripts/check-trailers.mjs` passes). Note: in each message `Plan:` is a paragraph above `Co-Authored-By:`, so `git log --format='%(trailers)'` does not see it; the project's checker matches the line anywhere. |

### Focus areas checked

- **Auth.** Sign up writes no row; the link is `{email, expiresAt}` sealed
  under `SIGNUP_LINK_KEY` for 30 minutes; completion refuses a registered
  email; a registered email gets the account-exists notice with the same
  response. MFA: `app_current_session_id()` and `auth_require_session`
  both require `mfa_verified_at` when MFA is on. TOTP replay: the vault
  takes `lastStep` and `auth_complete_second_factor` updates only where
  `mfa_last_step < step`. Five wrong codes revoke the session; 10 an hour
  per user refuse. Step-up password passes `RL_SIGN_IN_IP`,
  `RL_SIGN_IN_EMAIL` and refuses at 20 failures an hour; `require_step_up`
  is called by password change, email change, MFA removal, recovery
  codes, live key creation and close. Sessions: 7 days absolute, 12 hours
  idle, `__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict`, HMAC only.
  Reset, password change, email change and sign out revoke every session.
  `checkCSRF` (Origin and JSON content type) on every auth and dashboard
  POST.
- **Session identity and RLS.** Key and session together resolve to
  nothing; live through a session only while live mode is on; closing and
  closed accounts resolve to nothing; RLS unchanged; cross-account tests
  extended to sessions.
- **Go-live gate and freeze.** `before insert` triggers on live
  `requests`, `api_keys`, `webhook_endpoints`; `ledger_append` refuses a
  live `charge` when not ready and any `charge` when frozen; top-ups
  refused when frozen. One freeze row per dispute, `lost_at` rows never
  cleared, freeze functions granted to no role.
- **Money.** Ledger update and delete refused by trigger for every role
  but age-checked `pfp_purge`; sign constraints per kind; the balance row
  is locked before the live balance check; idempotency by
  `(kind, provider_object_id)`; invariant property test. Stripe: per-mode
  secret, 5-minute tolerance, `crypto.subtle.verify`, `livemode` must
  match the path, event claim in the work's transaction, amount and
  currency checked; test-mode disputes and failed refunds write ledger
  and status only. Close refunds newest first under a key that includes
  the cents already refunded, records the choice before calling Stripe,
  owes what Stripe refuses, and puts the now, 30-day and 7-year markers.
- **Lob.** `Idempotency-Key` is the request ID plus
  `metadata[request_id]`; 401 and 403 alert and retry; 408, 409, 429 and
  5xx retry; other 4xx cancel with `lob_failure` and return the live slot;
  lookup by metadata from 23 hours; webhook signature per mode with a
  5-minute window; ranks move a request only forward; a different letter
  ID is ignored.
- **Signer email.** Test mode sends only to the account user's own
  verified address with the `[TEST]` subject; the slot is taken inside the
  create's transaction.
- **Spend caps.** Letters 450 and 100, verifications 1,000 and 120, signer
  email 1,000 a day and 500 and 20 a month, auth email 1,000 a day plus
  `RL_AUTH_EMAIL_IP`.
- **C13 fake live mode.** The fake live Checkout, fake live letters and
  fake address verifier are chosen only when `appEnv === 'local'`;
  `/dev/fake_checkout` answers 404 in production and refuses `cs_live_`
  sessions outside `local`. `readAppEnvName` has no default, every
  production block sets `APP_ENV` to `production` (checked by
  `worker-config.test.ts`), and the production secrets script does not
  write `APP_ENV`. It cannot activate in production short of an operator
  setting a secret named `APP_ENV`.

## Findings

### V1-1: The api Worker's minute cron opens a Neon transaction every minute, so the database never scales to zero

- Severity: blocker
- Finding: C7b added a `* * * * *` cron to the api Worker (top-level and
  plan B's production block) whose handler, `sweepTasks`, always runs a
  `pfp_provider` transaction calling `task_outbox_pending`. Neon suspends
  compute only after 5 minutes without queries, so in production the
  compute stays up around the clock with no traffic. This is an idle
  cost, against AGENTS.md rule 6 and the plan's own Cost impact ("No timer
  queries the database"). Plan A built the webhooks sweeper to avoid
  exactly this: it reads the `outbox:last_write` KV marker and touches
  Neon only within 15 minutes of the last write.
- Evidence: `src/api/api-worker.ts` line 181, `scheduled: ... sweepTasks(deps)`;
  `src/api/consume-task.ts` `sweepTasks` runs `runInTransaction(...
  readPendingTasks(tx, SWEEP_LIMIT))` with no gate;
  `workers/api/wrangler.jsonc` lines 108 and 185 `"crons": ["* * * * *"]`;
  contrast `src/webhooks/sweep-outbox.ts` lines 24 to 25. Plan Cost
  impact: "No timer queries the database."
- Fix: gate the task sweep as `sweepOutbox` is gated: every
  `task_outbox` writer (create, close begin, `ledger_append`'s close task)
  puts a KV last-write marker (reusing the outbox marker or a `tasks:`
  one), and `sweepTasks` returns without opening a connection when the
  marker is absent or older than the sweep window. Add a test that a sweep
  with no recent marker makes no database call, as plan A's test does.

### V1-2: A caller can cancel a request at `printing`, so a letter Lob prints is fully refunded and still mailed

- Severity: major
- Finding: C7b moved letters from the create's transaction to the
  `pfp-tasks` queue, so `awaiting_signer / printing` is now a state a
  caller can see for seconds (one Lob call) to hours (retries after a 5xx
  or timeout). `cancelSignatureRequest` allows any `awaiting_signer`
  request, so a cancel can land while the task is posting, or between a
  timed-out post that Lob accepted and the retry. The cancel refunds every
  line, `outbound_letter` included; the task then either records the
  accepted letter as custody only (`recordAccepted`: "a cancel while the
  letter was posted, whose lines are already refunded") or, on the retry,
  returns early because the request is no longer awaiting a letter. Lob
  prints and mails the letter, we pay for it, the caller pays nothing, and
  the signer receives paper for a canceled request whose links are
  revoked. Close already excludes `printing` for this reason
  (`close_cancelable_next`); caller cancel does not, and no test covers
  it.
- Evidence: `src/requests/cancel-signature-request.ts` line 19,
  `const CANCELABLE = ['awaiting_signer', 'requires_action'];` (unchanged
  from plan A, when `printing` was never visible after commit);
  `src/mail/send-letter-task.ts` `recordAccepted` and `isAwaitingLetter`;
  `src/account-close/account-close-functions.sql` `close_cancelable_next`
  ("A letter at printing is in flight and is left to finish").
- Fix: refuse caller cancel (`request_not_cancelable`) while the request
  is at `awaiting_signer / printing` with no `mail_tracking_id`, as close
  does, and document it in the API reference; or, if cancel must stay
  open, have the task treat a canceled request with an accepted letter as
  settled (re-charge the letter lines) and call Lob's cancel endpoint.
  Test: a cancel while the send task is in flight, and one between a
  timed-out accepted post and its retry, leaves no printed letter
  unbilled.

### V1-3: No operator alert on provider webhook signature failures (Breach detection control)

- Severity: minor
- Finding: The Security section's Breach detection bullet says provider
  webhook signature failures "alert Rafael through `sendOperatorAlert`
  above a threshold per hour". Neither webhook alerts; both only log a
  metric. The C6 deviation records this for Stripe; the C7b deviation
  names only the metric for Lob and does not say the alert was dropped.
- Evidence: `src/payments/stripe-webhook-routes.ts` and
  `src/mail/lob-webhook-routes.ts` log `METRIC_STRIPE_EVENT_REFUSED` and
  `METRIC_LOB_EVENT_REFUSED` only; `src/ops-alerts/ops-alerts-shared.ts`
  has no signature-failure code.
- Fix: add one alert code per provider sent on signature failure (the
  one-per-code-per-hour cap already bounds it), or list the Lob half
  under Deviations and file it as a follow-up.

### V1-4: Deviations are outside the Deviations section, and the Security section still says no new dependencies

- Severity: minor
- Finding: The deviation lists for C7, C7b, C12, C8, C9 and C11 follow
  `## Retrospective`, not `## Deviations`; C13's entry points to "the C11
  note above", which comes later. The Security and privacy section still
  reads "Dependencies. None new." although C9 added `react-router` and
  `@tanstack/react-query` (justified in the C9 deviation).
- Evidence: `plan.md` headings: `## Deviations` (line 1284),
  `## Token actuals` (1589), `## Retrospective` (1599), then "C7 (Lob
  client ...)" at 1603 through "C11 (...)" at 1784; Security and privacy,
  Dependencies bullet.
- Fix: move those six lists under `## Deviations` in unit order, fix the
  C13 cross-reference, and amend the Dependencies bullet to name the two
  packages with the reason.

### V1-5: Password reset answers the same body but not the same time for a registered and an unknown email

- Severity: minor
- Finding: For a registered email, `requestPasswordReset` takes a budget
  slot in its own transaction and awaits the email send before
  answering; for an unknown email it answers at once. The response time
  therefore tells a stranger whether an email has an account. Sign up
  avoids this by sending an email in both branches. The plan requires
  reset to "answer the same"; the test checks bodies only. OnlyHuman has
  the same pattern.
- Evidence: `src/auth/account-security.ts` `requestPasswordReset`,
  `if (row?.issued !== true) return;` before `await sendAuthEmail(...)`.
- Fix: send the reset email after the response (`ctx.waitUntil`) or pad
  the unknown branch to the same work.

### V1-6: MFA enrollment needs no step-up, so a stolen session can lock the owner out

- Severity: minor
- Finding: `beginMFA` and `confirmMFA` need only a signed-in session. A
  holder of a stolen session can enroll their own authenticator; the
  owner's password reset does not clear MFA, so the owner cannot sign in
  again without support. The plan's step-up list leaves enrollment out,
  so this matches the approved plan; it is raised for Rafael's view, not
  as non-conformance.
- Evidence: `src/auth/auth-functions.sql` `auth_begin_mfa`,
  `auth_confirm_mfa` call `auth_require_session` but not
  `auth_require_step_up_of`; plan, Auth (C2), Step-up list.
- Fix: require `step_up_at` within 10 minutes in `auth_begin_mfa`, or
  record the choice as a concern.

### V1-7: `pfp_app` can append `refund` and `settle` entries directly, outside a charge line's transition

- Severity: minor
- Finding: `ledger_append` lets `pfp_app` append `charge`, `refund` and
  `settle` for any request of its own account and mode. Only the
  `request_charges` trigger should write `refund` and `settle`; a direct
  call from a future API code path could credit `available` with no line
  behind it. No such call exists today, and the C0 deviation states the
  rule, so this is defence in depth.
- Evidence: `src/billing/billing-functions.sql` `ledger_append`, the
  `app_caller_has_role('pfp_app')` branch.
- Fix: for `pfp_app`, allow `refund` and `settle` only from the trigger
  (`pg_trigger_depth() > 0`) or check that a matching `request_charges`
  line moved in this transaction.
