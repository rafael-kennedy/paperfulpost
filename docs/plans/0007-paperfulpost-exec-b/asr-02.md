# ASR 02: Plan 0007 paperfulpost staff console, retention and first deploy (execution plan B)

| Field | Value |
|---|---|
| Plan | `docs/plans/0007-paperfulpost-exec-b/plan.md` at working tree of 2026-12-21 (no git repository in the review checkout, so no sha) |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-21 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Rebuttal accepted; fix incomplete | The rebuttal on a separate migration login is sound: a schema-owning login has the same reach. The adopted fix, however, rests on GitHub environment required reviewers, which a private repository may not have on Rafael's plan. See R2-1. |
| R1-2 | Resolved, with a gap | Separate `/s/` door, `STAFF_FILES_LINK_KEY`, fetch-time re-check and the three tests are in. The re-check does not bind the object key to the intake. See R2-2. |
| R1-3 | Resolved | Read first, per-isolate memo, 429 treated as success, 20-parallel-creates test. |
| R1-4 | Resolved in plan B; depends on plan C | Daily and yearly markers and the request-log test are in. Close, lost-dispute and short-window markers rely on plan C calls that plan C does not make. See R2-4. |
| R1-5 | Resolved | `staff_bind_subject` with refusal rules and tests. Residual note in R2-9. |
| R1-6 | Rebuttal accepted | Logpush needing a paid plan and a new processor is a valid reason. Sign-ins and refusals now reach `audit_events`. The audit rows carry no staff actor; see R2-5. |
| R1-7 | Rebuttal accepted | `check-access.ts` pins IdP, include rule, OTP off and session length; the GitHub 2FA flag is set by Rafael's hand (R5). Reasonable. |
| R1-8 | Resolved | Webhook leg dropped; event asserted through `GET /v1/events`; no fetch-guard exception. |
| R1-9 | Resolved in plan B, with a gap | Suspension now calls plan C's freeze and the frozen-account rule is in B3 and B4. The grant shape lets any staff role freeze or unfreeze; see R2-3. Lost-dispute clock owner: see R2-4. |
| R1-10 | Resolved | Plan B cancels and refunds nothing; test asserts no cancel or refund call. Plan C's table agrees. |
| R1-11 | Resolved for `pfp-auth`; related gap | `pfp-auth` is in the order table, logins and secrets. Plan C's `pfp-jobs` queue and its external setup are not. See R2-6. |
| R1-12 | Resolved | `admin` only, `verifier` refused, 200-account bound, one vault call. |
| R1-13 | Resolved | `pre-migrate-<sha>` branch, three kept, expand-then-contract, restore rehearsal R11 as A1 evidence. |
| R1-14 | Resolved, with a wording mismatch | Function-level step-up check and both refusals tested. Plan C names a different check; see R2-8. |
| R1-15 | Resolved | The apex is now owned by a separate project thread, named in Non-goals. |

## Findings

### R2-1: The production approval gate depends on a GitHub feature that a private repository likely does not have

- Severity: blocker
- Category: security
- Finding: The fix for R1-1, and decision B6's recommended default, rest entirely on a GitHub environment `production` with "required reviewer Rafael". paperfulpost is a private repository (plan 0001: "its own private repo `paperfulpost`"). GitHub's documentation, as this reviewer knows it, makes environments and deployment branches available for private repositories only on Pro, Team or Enterprise, and other protection rules, required reviewers included, only on GitHub Enterprise. The author must confirm the current text. If it holds, either the setting cannot be saved, or the environment does not exist at all on a Free plan, and the workflow then runs on every push to `main` with the Cloudflare token and Neon owner URL. That is exactly the agent path to production personal data R1-1 described, now with Rafael believing he has a gate. Buying Enterprise is a per-seat monthly fee that accrues with no traffic, which principles section 1 forbids without his approval. Neither the plan nor runbook step R3 checks Rafael's GitHub plan, and no test or check fails if the reviewer rule is missing.
- Evidence: Plan: "as a job in the GitHub environment `production`: required reviewer Rafael, deployment branches limited to `main` ... No production job, and no code an agent pushed, touches production until he clicks approve." Runbook R3: "create the GitHub environment `production` with himself as required reviewer". Decision B6: "a job runs only from `main` and only after Rafael approves it". Config test: checks only that the workflow "runs its job in `environment: production` and triggers only on `main`", not that the environment has a reviewer. Plan 0001 line 212: "its own private repo `paperfulpost`". Plan 0002 decision A3 shows a GitHub Actions budget but no Enterprise plan.
- Suggested fix: Cite the current GitHub documentation for the plan Rafael holds. If required reviewers are not available, change the default: production deploys and migrations run from Rafael's machine (`pnpm production:deploy` with the token and owner URL in his shell, never in GitHub), CI only builds and tests, and the workflow holds no production secret. Otherwise add Enterprise as a spend item in decision B6. Either way, make `check-access.ts` or a sibling `check-deploy-gate.ts` read the environment's protection rules through the GitHub API at the start of the job and fail if no required reviewer is set, and add a runbook step that confirms the setting saved.

### R2-2: The staff file door does not bind the object key to the intake it re-checks

- Severity: major
- Category: security
- Finding: R1-2 asked for task scope enforced at fetch time, not only at mint time. The plan's resolver re-checks "that the intake is open, the page is matched in it and the staff member still holds a role", but the link names the object "by object key", and nothing says the resolver checks that this key is that page's scan, that intake's envelope image, or the stamped PDF of the request the page matched. With that gap a staff Worker bug (or a compromised staff Worker, which holds `STAFF_FILES_LINK_KEY`) can pair any open intake and matched page with any object key in the bucket and read any account's documents, which is the exact structural weakness R1-2 raised. Relatedly, the envelope image is not a page, yet the only view function is `staff_page_view(intake_id, scan_page)`, and the plan does not say which staff roles may call it (a `custodian` returns "no document content", but nothing restricts the view function to `receiver` and `verifier`).
- Evidence: "`staff_page_view(intake_id, scan_page)` ... returns a 5-minute link ... At fetch time `files_resolve_staff_link` re-checks that the intake is open, the page is matched in it and the staff member still holds a role ... It serves intake uploads, envelope images, derived scans and stamped PDFs, each named by object key in the link." Tests cover closed intake, disabled staff and cross-door use only.
- Suggested fix: `files_resolve_staff_link(intake_id, scan_page, staff_id, object_key)` returns a row only if the object key is one of a closed set derived in SQL from that intake and page (the intake upload, the intake's envelope image, the derived scan holding the page, the stamped PDF of the page's request). Name the roles that may call `staff_page_view` (and an envelope variant if needed). Test: a validly signed staff link for an open intake whose object key belongs to another intake or another account returns 404.

### R2-3: Granting plan C's `account_freeze` directly to `pfp_staff` lets any staff role freeze, unfreeze or clear a dispute hold

- Severity: major
- Category: security
- Finding: Plan C states its freeze functions are "granted to plan B's staff role for reason `staff_suspension`". The only staff database role is `pfp_staff`, which every staff member's requests use. A direct grant means a `receiver` (or any staff Worker path) can call `account_freeze` and `account_unfreeze` without `app_require_staff_role('admin')`. Plan B's catalog test only checks functions named `staff_*`, so it would not catch it. Neither plan says how the "for reason `staff_suspension`" restriction is enforced, so `account_unfreeze(account_id, 'dispute')` from `pfp_staff` may clear a chargeback freeze. Default deny (checklist section 2) and "every read and write checks tenant and role" are not met.
- Evidence: Plan B: "suspends and unsuspends accounts by calling plan C's `account_freeze(account_id, 'staff_suspension')` and `account_unfreeze`"; "A catalog test fails if a `staff_*` function lacks the role call". Plan 0008 Shared touch points: "SECURITY DEFINER `account_freeze` and `account_unfreeze` granted to plan B's staff role for reason `staff_suspension`".
- Suggested fix: Plan B defines `staff_account_suspend(account_id, reason_text)` and `staff_account_unsuspend(account_id)`, each calling `app_require_staff_role('admin')` and then plan C's functions with the literal reason `staff_suspension`. `pfp_staff` gets no direct grant on `account_freeze` or `account_unfreeze`; record that in both plans' touch-point tables. Extend the catalog test: `pfp_staff` may execute only `staff_*` functions. Tests: a `verifier` is refused suspension, and no staff path clears a `dispute` freeze.

### R2-4: `putDeadlineMarker` has callers in plan B's design that plan C never calls

- Severity: major
- Category: privacy
- Finding: Plan B's retention for three cases depends on plan C putting markers: account close ("Plan C cancels, refunds and puts the deadline marker"), lost disputes ("When plan C records a lost dispute, its transaction puts a marker 30 days out"), and plan C's short-window tables. Plan C contains none of this. Its close sequence (C12) ends at "set `closed` and `closed_at`, and email the user" with no marker; its Stripe handling covers `charge.dispute.created` and `charge.dispute.closed` with `status: won` only, so a lost dispute is never recorded at all; and its touch-point table assigns "the staff-work rule and lost-dispute clock for frozen accounts" to plan B and says short-window deletes are "deleted on write" with plan B doing "Nothing". As written, a closed account's data is deleted only when some unrelated marker happens to wake the pass (indefinitely, once traffic stops), a lost dispute's envelopes never take the destroy path, and the two plans disagree on who deletes sessions and email tokens. Plan B's tests fake plan C's side, so they will pass while production never runs these paths.
- Evidence: Plan B Shared touch points: "`putDeadlineMarker` | B8 defines it | Plan C calls it in its close and lost-dispute transactions, and for its short-window tables"; "Close ... Plan C cancels, refunds and puts the deadline marker". Plan 0008 C12 steps 1 to 3; plan 0008 Stripe events list; plan 0008 touch points: "Short-window deletes | Sessions, email tokens, provider events, unverified users deleted on write | Nothing". `grep -n putDeadlineMarker docs/plans/0008-paperfulpost-exec-c/plan.md` returns nothing.
- Suggested fix: Agree in both plans, in their touch-point tables: plan C's C12 final transaction calls `putDeadlineMarker(now)` and plan C's C6 handles `charge.dispute.closed` with a lost status by recording it and calling `putDeadlineMarker(+30 days)`; or plan B's pass finds closed accounts and lost disputes itself from a marker plan B controls (for example plan B's own trigger on `accounts.closed_at`). Pick one owner for short-window deletes and remove the other plan's claim. Add a cross-plan test, run once both land: close an account with no other deadlines and assert its request data is deleted on the next pass.

### R2-5: Staff actions are audited and appended to custody with no staff actor

- Severity: major
- Category: compliance
- Finding: `app_audit` derives the actor from the API key, else the local admin role, else `system`; `custody_append` derives it as `'api_key:' || ...` or `'intake_dev:' || ...` and the column is not null. Plan B retires intake-dev and moves every intake and custody action to `pfp_staff`, but never says how either function learns the staff member. Without a change, staff document views, role grants, sign-ins and legal holds are written as `actor_kind = 'system'` with a null `actor_id`, which defeats the CC6 evidence the plan claims ("audit events for every staff sign-in, refusal, view and privilege change"), and every staff custody append fails on the not-null actor. Plan C's C3 edits the same two functions to add an `account_user` actor, and `src/database/identity-helpers.sql` is in plan C's touch-point table but not plan B's, so the concurrent edit is unplanned.
- Evidence: `src/database/identity-helpers.sql`: "The actor is derived, never passed: the current API key, else the local admin role, else the system". `src/custody/custody-functions.sql`: "`v_row.actor := coalesce('api_key:' || app_current_api_key_id(), 'intake_dev:' || app_current_intake_id());`". Plan B B2: "the `pfp_intake_dev` role and its functions go". Plan 0008 C3: "the custody actor `account_user:<id>` in `app_audit` and `custody_append`". Plan B's Tests check that audit events exist, not who they name.
- Suggested fix: B1 adds `actor_kind = 'staff'` with `actor_id = app_current_staff_id()` in `app_audit` and `staff:<id>` in `custody_append`, ordered after C3's change; add `identity-helpers.sql` and `custody-functions.sql` to the touch-point table. Test: a staff document view and a pickup produce rows naming that staff ID, and a staff action with no bound staff row writes nothing.

### R2-6: Plan C's queue and external setup are missing from provisioning and the runbook, so signup cannot work in production

- Severity: major
- Category: correctness
- Finding: Plan B says it "carries every binding, secret and login in plan C's 'Bindings and secrets for plan B'". Plan C's list includes a `JOBS` queue binding on `pfp-api` (`pfp-jobs`, dead letter `pfp-jobs-dlq`) and, "Outside Workers, for the runbook": creating those queues, onboarding `paperfulpost.com` to Email Service, a Turnstile widget, Stripe and Lob webhook endpoints, and production `legal_documents` and `price_list` rows. Plan B's provisioning step 3 creates only the webhooks queues; the `pfp-api` row lists "plan C's `AUTH`, `DB_PROVIDER`, `EMAIL`, vars and rate limits" without `JOBS`; runbook R1 to R12 has none of the external steps. `wrangler deploy` of `pfp-api` fails without the queue, and without Email Service onboarding the signup confirmation email (plan C C2, "signup with email confirm") never arrives, so "signup, Stripe" from the Request does not work on 2026-12-24.
- Evidence: Plan B provisioning: "3. Queues `pfp-webhooks` (message retention 4 days, as plan A requires) and `pfp-webhooks-dlq`." Plan B production table row for `pfp-api`. Plan 0008 "Bindings and secrets for plan B": "`pfp-api` | queue producer and consumer | `JOBS` | `pfp-jobs`, `max_retries` 10, dead letter `pfp-jobs-dlq`" and "Outside Workers, for the runbook: create the `pfp-jobs` queue ...; onboard `paperfulpost.com` to Email Service (DNS records); a Turnstile widget ...; Stripe webhook endpoints ...; Lob webhooks ...".
- Suggested fix: Add `pfp-jobs` and `pfp-jobs-dlq` to provisioning, `JOBS` to the `pfp-api` row, and runbook steps for Email Service DNS onboarding, the Turnstile widget, Stripe and Lob webhook registration and the production rows. Have the config test compare each production block's bindings with its local block (plan C's C13 local bindings), so a binding plan C adds locally but plan B misses fails CI.

### R2-7: Each plan says the other owns the operator alert sender

- Severity: major
- Category: correctness
- Finding: Plan B's B11 uses "plan C's operator alert sender (`src/email/`, ...)" and its touch-point table says "Plan C defines it (C1)". Plan C says "Operator alerts go through plan B's `src/ops-alerts/`, the one alert sender", and its touch-point table lists `src/ops-alerts/` as plan B's. Neither plan's work units build it. Every alert both plans rely on (dead letters, failed deadline passes, the events horizon, spend counters, failed refunds, a refund not made by us) then goes nowhere, which is plan B's breach-detection story and principles section 2's alert requirement.
- Evidence: Plan B Operations: "Ops alerts: plan C's operator alert sender (`src/email/`, Email Service `send_email` to `OPERATOR_ALERT_EMAIL`), one sender for both plans." Plan B touch points: "Operator alerts (`src/email/`) | B11 calls the sender | Plan C defines it (C1)". Plan 0008: "Operator alerts go through plan B's `src/ops-alerts/`, the one alert sender"; touch points: "Operator alerts | Uses `src/ops-alerts/` | One alert sender (`src/ops-alerts/`)". Plan 0008 C1 is "Email: `src/email/` from OnlyHuman", with no operator alert function named.
- Suggested fix: Name one owner, one file and one function in both plans (for example plan B's B11 owns `src/ops-alerts/send-operator-alert.ts` over plan C's `src/email/` provider, with the one-per-code-per-hour KV key), and list `OPERATOR_ALERT_EMAIL` in plan B's secrets or vars table. Test: two alerts with one code in an hour send one email whose body holds only codes, counts and IDs.

### R2-8: The release step-up rule differs between the two plans

- Severity: minor
- Category: security
- Finding: Plan B refuses release for users without MFA (`ERR_MFA_NOT_ENROLLED`). Plan C says `confirmOriginalRelease` "calls C2's step-up check", which is `app_require_fresh_factor_if_mfa` plus a password check, and passes users without MFA. Plan B's rule is the safer one, but if the implementer of B4 calls plan C's function as plan C describes, users without MFA pass. Plan C's C11 screen also needs to tell such users to enrol.
- Evidence: Plan B: "refuses ... with `ERR_MFA_NOT_ENROLLED` when the user has no MFA". Plan 0008: "Release of originals | ... `app_require_fresh_factor_if_mfa` and the password step-up (C2) | `confirmOriginalRelease` calls the step-up check itself".
- Suggested fix: State in both touch-point tables that `confirmOriginalRelease` reads `account_sessions.second_factor_at` directly and requires MFA, and that C11 shows an enrol prompt.

### R2-9: Marker deletion can drop a deadline put during a pass

- Severity: minor
- Category: correctness
- Finding: A transaction puts its marker before commit; a pass that lists the marker, queries before that commit, and then deletes the marker loses the deadline until another marker wakes the pass. Deadlines due "now" (plan C's close) are the realistic case. The per-isolate memo also means an isolate that wrote a key before the pass deleted it will not write it again in the same hour.
- Evidence: "puts the marker for that hour **before** its commit"; "deletes the processed markers only after success"; "remembers written keys per isolate"; "plan C's close (now)".
- Suggested fix: Put "now" deadlines at the next hour's key, or have the pass delete only markers for hours earlier than the hour in which its query started.

### R2-10: Subject binding trusts the IdP email for any member of the staff organization

- Severity: minor
- Category: security
- Finding: Any member of the staff GitHub organization with no bound row can bind a granted, unbound row by presenting that row's email. If Rafael grants `admin` to a new email before its owner signs in, another organization member whose GitHub primary email matches (or an account later given that email) takes it. The organization is the real perimeter, which is reasonable, but the plan should say so.
- Evidence: "`staff_bind_subject(email)` binds the one row whose email equals the JWT's `email` claim (GitHub's verified primary email) and whose subject is null".
- Suggested fix: State that the organization contains only staff, have bindings of `admin` rows trigger an ops alert, and add the binding to the runbook's R9 check.

### R2-11: Hyperdrive creation may expose login passwords on Rafael's machine

- Severity: minor
- Category: security
- Finding: Creating a Hyperdrive config through `wrangler hyperdrive create` passes the connection string or password as a command-line argument, visible in the process list and possibly in wrangler's local debug logs, despite "never printed".
- Evidence: "One Hyperdrive config per login ..., created with the in-memory password."
- Suggested fix: Create Hyperdrive configs through the Cloudflare API from the script, with the password only in the request body.

## Compliance checklist coverage

- Section 1 (classification): applies; covered by the data table.
- Section 2 (security): applies. Production access gate may not exist (R2-1); staff file door object binding (R2-2); freeze grant bypasses role checks (R2-3); staff actor missing from audit (R2-5). Rate limits, CSRF, headers, secrets by key, SSRF, malware decision and Access checks are covered.
- Section 3 (privacy): applies. Retention for closed accounts, lost disputes and short-window rows depends on calls plan C does not make (R2-4). Processors raised as decision B1; cross-border noted; DPIA gated on live mode.
- Section 4 (HR law): applies only as accessibility and human decisions; covered.
- Section 5 (SOC2): applies. CC6 audit rows lack the staff actor (R2-5); CC7 alerts have no owner (R2-7); CC8 gate depends on R2-1; A1 covered by snapshots and R11.
- Section 6 (AI): does not apply; no LLM calls.

## Out of scope

- The schedule puts B2 and B3 after B1 on 12-22, six units on 12-23 and eight verification rounds on 12-24, while R7 needs B10b's script the same day it is written. Rafael may want to know now which units ship after Christmas.
- The admin screen for "a remainder Stripe will not refund" (plan 0008 C12) still has no unit in either plan.
- The apex website thread and plan C's Email Service onboarding both add DNS records to `paperfulpost.com`; worth one line in the runbook so SPF and MX records do not conflict.

## Verdict rationale

The round 1 fixes are mostly sound and the three rebuttals are reasoned and accepted. One blocker remains: the approval gate that keeps agent-pushed code away from production data depends on a GitHub protection rule that a private repository probably cannot use on Rafael's plan, so as written the control may silently not exist. Six majors are mostly cross-plan seams where each plan assumes the other does the work (deadline markers, alert sender, queue and external setup, audit actor) plus two authorization gaps at the staff file door and the freeze grant; each has a local fix and none needs a new decision beyond confirming the GitHub plan.
