# ASR 03: Plan 0007 paperfulpost staff console, retention and first deploy (execution plan B)

| Field | Value |
|---|---|
| Plan | `docs/plans/0007-paperfulpost-exec-b/plan.md` at working tree of 2026-12-21 (no git repository in the review checkout, so no sha) |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-21 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R2-1 | Resolved | Deploys and migrations run only from Rafael's machine; CI holds no production secret and has no deploy workflow; the config test fails if a workflow names a production secret or `wrangler deploy --env production`. The GitHub documentation is cited. Plan C's "Bindings and secrets for plan B" says the same. |
| R2-2 | Resolved | The link binds intake ID, page ID and object key; `files_resolve_staff_link` re-derives the object key from the intake or page row; callable roles are named; the cross-intake 404 test is in. Task scope itself is still undefined; see R3-2. |
| R2-3 | Resolved | `staff_suspend_account` and `staff_unsuspend_account` are admin-only wrappers; `pfp_staff` has no grant on the freeze functions; both plans' touch-point tables agree; catalog test extended. |
| R2-4 | Resolved | Plan C's C12 step 3 and C6 lost-dispute handling now call `putDeadlineMarker`; plan C's writers put markers for sessions, email tokens and `provider_events`; plan B owns every delete; cross-plan test named. Gaps in other clocks: see R3-4. |
| R2-5 | Resolved | Plan C's C3 adds the `staff` actor kind in `app_audit` and `custody_append`; B lands after it; test names the staff ID. One wrinkle: see R3-11. |
| R2-6 | Resolved | `pfp-tasks` and `pfp-tasks-dlq`, `TASKS`, `OPS_ALERTS`, runbook R6b and a production-versus-local binding comparison are in. |
| R2-7 | Resolved | Both plans now say C1 builds `src/ops-alerts/` `sendOperatorAlert` and plan B only calls it. The staff Worker that must call it lacks the bindings; see R3-9. |
| R2-8 | Resolved | Both plans: `require_step_up('10 minutes')`, MFA optional. |
| R2-9 | Partly resolved | Markers are deleted only for hours before the query's start hour. A transaction that spans the hour boundary can still lose its marker; see R3-12. |
| R2-10 | Resolved on paper | Organization as perimeter and an admin-bind alert are stated; the alert cannot be sent from the staff Worker as configured (R3-9). |
| R2-11 | Resolved | Hyperdrive created through the Cloudflare API with the password in the request body. |

## Findings

### R3-1: New caller-readable tables have no `account_id` and `mode`, so the catalog-enforced isolation policy does not cover them, and no new caller endpoint has a cross-account test

- Severity: blocker
- Category: security
- Finding: The repository enforces tenant isolation in one place: every caller-data table carries `account_id` and `mode`, gets the `account_mode_isolation` policy, and the catalog test fails if a table with those columns lacks it. Plan B adds four tables that callers reach (`originals`, `attestations`, `receipts`, `postal_events`) and gives none of them `account_id`, and only `receipts` gets `mode`. The catalog test keys on the presence of those columns, so it will pass silently whatever grants and policies these tables get. Isolation for them then depends on each definer function and route remembering to join through `requests`, which principles section 4 forbids ("not remembered at each call site"). On top of that, the plan adds or completes four caller operations over this data, `GET /v1/signature_requests/{id}/custody_events` (with receipts and hashes), `extend_original` (charges money), `release_original` (takes a US postal address, `confidential`) and `confirmOriginalRelease` (session path), and the Tests section has no cross-account or cross-mode attempt for any of them. The only cross-account tests are for intake matching and staff links. An attacker with an API key of account A who learns or guesses a request ID of account B is exactly the case the checklist requires a test for.
- Evidence: Data model: "`attestations` (request_id, staff_id, checklist jsonb, outcome, attested_at)", "`originals` (request_id, status ..., release_address_sealed, ...)", "`receipts` (request_id, mode, jws, final_hash, created_at), `receipt_addenda` (request_id, seq, jws)", "`postal_events` (request_id, occurred_at, ...)". `src/database/account-policies.sql`: "Every caller-data table carries account_id and mode, and its one pfp_app policy compares both ... The database catalog test fails if a table with those columns lacks this policy." Security table: "Originals ... Read by ... Custodian, owning account"; "Receipts and addenda ... Owning account"; "Postal events ... Owning account, staff". Checklist section 2: "Any new endpoint touching `confidential` or `restricted` data has a test with a cross-tenant access attempt." Principles section 4: "Tenant isolation is enforced in one place, as low in the stack as possible".
- Suggested fix: Add `account_id` and `mode` (not null, matching the request's, enforced by a composite foreign key to `requests (id, account_id, mode)`) to `originals`, `attestations`, `receipts`, `receipt_addenda` and `postal_events`, add them to the `account_mode_isolation` list, and let the existing catalog test cover them. Add one test per new caller operation: a key of account A (and a test key of the same account against a live request) calling `custody_events`, `extend_original`, `release_original` and `confirmOriginalRelease` on account B's request gets `resource_missing` and writes nothing. Extend `src/database/cross-account-access.test.ts`'s `fillMode` with the new tables.

### R3-2: "Their current task" is not defined anywhere, so any receiver, verifier or attester can open any account's documents in any open intake

- Severity: major
- Category: security
- Finding: The plan's central insider control is that staff see documents only for their current task. But the data model has no task or assignment: no queue table, no `assigned_to`, no claim step. `intakes.received_by` exists, but a verifier or attester is never the receiver. As written, `staff_page_view` can only check that the page is in an open intake and the caller holds one of three roles, which means every such staff member can view every page of every open intake across all accounts, and a list of open intakes (which the verifier needs to find work) is in effect the browse-all view the plan says does not exist. Unmatched intakes may stay open for 90 days. The parent spec copies OnlyHuman's pattern, and OnlyHuman's `staff-functions.sql` assigns each item to one staff member (`staff_queue_items.assigned_to`, `app_require_assigned_item`), so this is a regression from the cited template, not a new requirement.
- Evidence: Plan: "callable by a `receiver`, `verifier` or `attester` for a page in an open intake of their current task"; executive summary: "every view is task-scoped and audited". Data model: no task or assignment table. Plan 0001: "Staff see a caller's stamped pages only inside an open intake task for a page that matched ... the pattern of OnlyHuman's `staff-functions.sql`". `/home/user/onlyhuman/src/staff/staff-functions.sql`: "Returns the open item if it is assigned to the caller, else raises." The only scope test: "`staff_page_view` for a page not matched in the given open intake, or in a closed intake, or by a `custodian`, returns nothing".
- Suggested fix: Define the task: an `intake_tasks` row (intake ID, step, `assigned_to`, `claimed_at`, `closed_at`) created per step (scan, split review, content check, field check, attestation), claimed by one staff member with the step's role, closed when the step's form is submitted. `staff_page_view` and `files_resolve_staff_link` require an open task on that intake assigned to the caller. The work list shows intake IDs and step only, no document or signer data. Add a test: a verifier with the role but no claimed task on the intake gets nothing, and a second verifier cannot view while the first holds the task.

### R3-3: The raw intake upload, which can hold several accounts' pages, has no retention after the split and is not reached by `delete_data` or account close

- Severity: major
- Category: privacy
- Finding: After step 5 the system keeps derived scans per request, each on that request's clock. The original intake upload (the whole envelope's contents, sealed under a per-intake key, possibly with pages of several accounts and modes) is still an object in R2. The retention table gives it a clock only when unmatched ("Unmatched 90 days"). For a matched intake there is no stated deletion, the pass list does not delete it, `delete_data` and the post-close pass delete per-request data and so do not reach it, and the staff door still serves it (`kind = 'upload'`). The envelope image is the same: it is per intake, but its clock is "90 days after outcome", which is undefined when the envelope held pages of two requests with different outcomes. A signer's erasure request or an account close therefore leaves a readable copy of their signed pages.
- Evidence: Retention table: "Intake uploads and derived scans | `restricted` ... | Unmatched 90 days; derived per `scan_retention_days`". Pass: "delete signer name, address, return address, email, envelope image and both PDFs 90 days after the outcome; delete scans at `scan_retention_days`". Task scope: "the intake upload, its envelope image, the derived scan holding the page". Checklist section 3: "can the record be exported and deleted on request, including from ... derived data".
- Suggested fix: Delete the intake upload once every matched page has a derived scan and every unmatched or test page is resolved (split complete), through the two-step object delete, with a test that the object is gone after the split. Until then `delete_data` and close mark the intake for that deletion. Key the envelope image to the latest outcome among its requests (or to the earliest `delete_data` among them), and say so in the retention table.

### R3-4: Several "7 years" and post-release clocks have no deleter or no marker, so the data stays forever

- Severity: major
- Category: privacy
- Finding: Plan B owns "every retention delete", but the pass purges only audit and custody rows past 7 years. Receipts and addenda (7 years), the ledger, top-ups, legal acceptances and business name (kept "7 years" in both plans), `account_freezes`, request rows, attestations, pickups and staff rows (email "Until removed, then 7 years in audit as ID", but nothing deletes the staff row's email) have no delete at all, so "7 years" is in fact "forever". Separately, two clocks have no marker: the release address ("90 days after release") and a `hold_until` moved by `extend_original`. The marker list names create, outcome, filing, unmatched intake, test data, lost dispute and close only. In an idle system those rows wait for the next unrelated marker, up to the yearly one. This is the R1-4 class of gap in new places.
- Evidence: Pass: "purge audit and custody rows past 7 years (`pfp_purge`)". "The business name, ledger, legal acceptances, audit, custody and receipts stay 7 years." Security table: "Receipts and addenda ... 7 years"; "Staff email ... Until removed, then 7 years in audit as ID"; "Release address 90 days after release". Markers: "create (`expires_at`), outcome ..., filing (`hold_until`), unmatched intake (90 days), test data (30 days), plan C's lost dispute (30 days) and plan C's close (now and 30 days)". Plan 0008 Security table: "Business name ... 7 years, with the ledger". Checklist section 3: "No 'forever' without a reason."
- Suggested fix: Extend B9 with the 7-year deletes (receipts and addenda, ledger and top-ups, acceptances, freezes, the closed account row's business name, request rows and their child rows, disabled staff rows' email) keyed to the yearly marker, or state for each why it is kept longer. Put a marker when a release completes (`+90 days`) and when `extend_original` moves `hold_until`. Add both clocks to the "retention clocks that never wake" test.

### R3-5: The secrets script regenerates every value on each run, so the planned second run overwrites the KEKs

- Severity: major
- Category: correctness
- Finding: `put-production-secrets.ts` "generates each value with WebCrypto" and pipes it to `wrangler secret put`. Nothing says it skips a secret that already exists. A second run is certain under this schedule: R8 runs on day 2, but plan C's Stripe and Lob keys, its Stripe webhook secrets (which exist only after R6b registers the endpoints) and `IV_MTR_CREDENTIALS` (only once decision B4 holds) arrive later. Rerunning would replace `DOCUMENT_KEK`, `ACCOUNT_KEY_KEK` and `PAGE_CODE_PEPPER`, which the plan itself says "loses every document" and "orphans every page in the mail"; documents written after the overwrite are under the new key, so restoring the escrowed value does not cleanly undo it. The same sentence also cannot be true for vendor-issued secrets (Stripe, Lob, Turnstile, IV-MTR), which cannot be generated.
- Evidence: "It generates each value with WebCrypto, shows it once for his password manager ... and pipes it to `wrangler secret put --env production`". "The script carries plan C's secrets so one run sets everything." Decision B3: "without any copy an overwrite loses every document". Provisioning is stated idempotent; the secrets script is not.
- Suggested fix: The script lists each Worker's existing secret names first (`wrangler secret list`), sets only missing ones, and refuses to replace any escrow-needed secret; rotation of the freely rotatable ones is an explicit `--rotate NAME` flag. Vendor-issued values are read from a hidden prompt, never generated or echoed. Test with a fake wrangler: a second run with all secrets present calls `secret put` zero times.

### R3-6: The smoke account and its test key cannot be created in production as the runbook says

- Severity: major
- Category: correctness
- Finding: Runbook R10 and B11 rely on "`pnpm admin` against production to create the smoke account and test key". `scripts/admin.ts` refuses any non-local host, connects as `pfp_admin_dev_login` (which "gets no login in production"), wraps the account index key with a local vault built from the local `.dev.vars` `ACCOUNT_KEY_KEK`, and hashes keys with the local `API_KEY_PEPPER`. In production those values exist only in the vault and api Worker secrets. No unit changes the script. The smoke test also needs the smoke account to have the `traceability` feature (it reads a receipt), and nothing in production sets features (see R3-7). The deploy script runs the smoke on every deploy, so every deploy, starting with B12 on 12-22, fails or is run with the smoke skipped.
- Evidence: `scripts/admin.ts`: "Runs only against the local database, connected as pfp_admin_dev_login"; "readSuperuserURL refuses any non-local host"; `readDevVars('vault')` and `readDevVars('api')`. Plan: "`pfp_admin_dev` gets no login in production"; R10: "`pnpm admin` against production to create the smoke account and test key". Schedule: B12 on 12-22, before plan C's signup is live.
- Suggested fix: Create the smoke account through the production signup and dashboard (plan C) once they land, and until then deploy without the smoke step, stated in the runbook; or give B5 a staff console action that creates an account and a test key through the vault and api Worker (so the KEK and pepper stay in Workers). Either way, the smoke account's `traceability` flag is set by the admin action in R3-7, and the deploy script refuses to skip the smoke once live mode is on.

### R3-7: Admin actions plan C assigns to plan B are missing from B5

- Severity: major
- Category: scope
- Finding: Plan C relies on plan B's admin for three things plan B does not build: the ledger `adjustment` entry, setting the `email_delivery` feature per account ("set only by plan B's admin"), and, implicitly, `traceability`, the feature that gates plan B's own receipts. Today only `admin_*` functions granted to the local-only `pfp_admin_dev` role touch account settings, and the `accounts.features` column has no production writer. The executive summary promises "enterprise accounts get signed receipts", which cannot be switched on for any account in production, and plan C's signer email and manual money corrections have no operator path.
- Evidence: Plan 0008: "`adjustment` | plus or minus, with a reason | plan B's admin action, through `ledger_append`"; "`email_delivery` feature is set only by plan B's admin"; touch points: "Settle events ...; admin `adjustment`" and "`email_delivery` feature | Signer email (C8) | Admin sets it per account". Plan B's Admin section and B5 list grants, suspension, cancel, legal hold, unmatched search and `refund_owed` tasks only. `src/accounts/accounts-schema.ts`: `features ... <@ array['traceability', 'email_delivery']`.
- Suggested fix: Add to B5 `staff_set_account_feature(account_id, feature, on)` and `staff_ledger_adjustment(account_id, mode, cents, reason_code)` (admin only, audited, through `ledger_append`), with the screens in B6b, and add them to both touch-point tables. Tests: a `verifier` is refused both; an adjustment writes one ledger row and one audit event.

### R3-8: B10a's config test and deploy order cannot pass on the day it lands, and the first deploy happens before intake-dev is retired

- Severity: major
- Category: correctness
- Finding: B10a lands on day 1 (12-22) and its test requires that the deploy order table "names every folder under `workers/` exactly once" and that the order is vault, pdf, auth, webhooks, deadlines, files, staff, api. On 12-22 `workers/` holds `api`, `files`, `intake-dev`, `pdf`, `vault` and `webhooks`; `auth` arrives with plan C's C2, `staff` with B1, `deadlines` with B8. So either the test fails, or the order table names `intake-dev` and the deploy script deploys the local-only dev intake (with its hard-coded test subject and `pfp_intake_dev` functions) to production, or the script tries to deploy folders that do not exist. B12, "the first deploy of what exists", runs on 12-22 while B2, which retires intake-dev, is scheduled after B1 the same day. The plan gives no rule for a Worker that is not yet present or is local-only.
- Evidence: "the deploy order table in `scripts/deploy-production.ts` names every folder under `workers/` exactly once"; "Schedule: 12-22 | B1, B8, B10a, B10b, B7 in parallel; then B2, B3 | ... runs the first deploy (B12) of plan A's API in test mode". `workers/intake-dev/wrangler.jsonc`: "The dev intake: local only. It has no env.production block". `scripts/list-deployed-workers.cjs` excludes `intake-dev` by name.
- Suggested fix: The order table has an explicit `localOnly` list (initially `intake-dev`), the test requires every folder to be in exactly one of the two lists, and `localOnly` folders have no `env.production` block. The script deploys only Workers present in the order table, and B12 waits for B2 or excludes `intake-dev` through that list. State which Workers B12 actually deploys.

### R3-9: The staff Worker has no binding to send the admin-bind alert, and no rate-limit binding

- Severity: minor
- Category: correctness
- Finding: Binding an `admin` row "sends an ops alert" and runbook R9 asks Rafael to "confirm the bind alert arrived", but the `pfp-staff` row lists neither `EMAIL` nor `OPS_ALERTS`, and `OPERATOR_ALERT_EMAIL` is set only for api, auth, webhooks and deadlines. The staff host's "rate limits ... (per connection, 120 a minute)" also have no binding in the row. The production-versus-local comparison will not catch it if the local block lacks them too.
- Evidence: "`pfp-staff` | ... | `DB_STAFF`, `VAULT`, `PDF`, `DOCUMENTS`, `OUTBOX_STATE`, `DEADLINES`, `WEBHOOK_QUEUE`, `ACCESS_AUD`, `ACCESS_TEAM_ORIGIN`"; secrets table: "`OPERATOR_ALERT_EMAIL` ... api, auth, webhooks, deadlines".
- Suggested fix: Add `EMAIL`, `OPS_ALERTS`, `OPERATOR_ALERT_EMAIL` and an `RL_STAFF_CONNECTION` rate limit to the staff row and local block, and to plan C's alert sender's caller list.

### R3-10: The catalog test as worded rejects the functions that bind and record sign-ins

- Severity: minor
- Category: testing
- Finding: The catalog test "fails if a `staff_*` function lacks the role call" and if "`pfp_staff` may execute any function not named `staff_*`". `staff_bind_subject` runs before any role can be checked, `staff_record_sign_in` cannot name one role (a custodian-only member signs in too), and the writer of `AUDIT_STAFF_ACCESS_REFUSED` runs with no staff row at all. The implementer will add an exemption, and an unnamed exemption list is how the next unguarded function slips in.
- Evidence: "A catalog test fails if a `staff_*` function lacks the role call or if `pfp_staff` may execute any function not named `staff_*`"; "`staff_bind_subject(email)` binds ..."; "A valid JWT with no usable staff row writes `AUDIT_STAFF_ACCESS_REFUSED`".
- Suggested fix: Name the exempt functions in the plan (for example the three above, each with an `app_require_staff_any_role()` or no-row rule) and have the catalog test hold that exact list.

### R3-11: `app_current_staff_id()` gets two definitions

- Severity: minor
- Category: conventions
- Finding: Plan C's C3 "declares [it] returning null and plan B's B1 defines it". Two `create or replace` bodies in two definition files make the result depend on `DEFINITION_FILES` order, and a grep for the name finds two definitions (conventions rule 3). If the stub file is applied after B1's, every staff action raises "no bound staff row".
- Evidence: Plan 0008: "`app_current_staff_id()`, which C3 declares returning null and plan B's B1 defines". Plan B: "Definer functions `app_current_staff_id()` ... derive identity".
- Suggested fix: One definition. If `app_audit` and `custody_append` are PL/pgSQL, they resolve the call at run time and need no stub; otherwise C3 creates the real function reading `pfp.staff_subject` and B1 adds only the `staff` table it reads.

### R3-12: A transaction spanning the hour boundary can still lose its marker

- Severity: minor
- Category: correctness
- Finding: A transaction in hour H puts `due:H` (for a "now" deadline such as plan C's close), and commits just after H+1 starts. The H+1 pass lists `due:H`, queries before the commit, and deletes `due:H` because H is before its start hour. The deadline then waits for the next unrelated marker.
- Evidence: "deletes only markers for hours before the hour its query started"; "plan C's close (now and 30 days)".
- Suggested fix: `putDeadlineMarker` writes the later of the deadline's hour and the next hour, so a deadline due "now" is always picked up by a pass that starts after the commit.

### R3-13: The unmatched search truncates silently and its signer name may reach request logs

- Severity: minor
- Category: correctness
- Finding: Candidates are "at most 200 accounts". If more match the page count, the right account may be cut and the search reports no match, and the mail is shredded after 90 days. The search takes an exact full signer name (`confidential`); the plan does not say it travels in a POST body, and the staff Worker's invocation logs are not stated to be off.
- Evidence: "SQL first bounds the candidates to requests awaiting return with that page count, at most 200 accounts".
- Suggested fix: Return "too many candidates" when the bound is hit, so the admin can narrow it; send the name only in a POST body and set `invocation_logs: false` on the staff Worker, as the files Worker does.

### R3-14: B10a's deploy script is the production gate but is written at the Sonnet tier

- Severity: minor
- Category: estimate
- Finding: After R2-1, `scripts/deploy-production.ts` is the only control between pushed code and production: it checks `main`, the CI result, Logpush and Access, takes the Neon snapshot and runs migrations with owner rights. The same credential-boundary reason the plan gives for B10b applies.
- Evidence: "B10a | `env.production` blocks and routes ..., deploy order table, worker-config test, deploy script | Sonnet | Mechanical config pinned by the extended config test"; "B10b ... Opus | The credential boundary between agents and production data".
- Suggested fix: Move the deploy script to B10b; keep the wrangler blocks and config test in B10a.

### R3-15: Free text from staff lands in audit, custody and the caller's timeline

- Severity: minor
- Category: privacy
- Finding: `staff_suspend_account(account_id, reason_text)` and corrections with reason "`other` with text" accept free text. Plan C's `account_freezes` has no text column, so the suspension text can only go to the audit event, and correction text goes into custody, which the caller timeline returns. Audit and custody hold IDs, not personal data, and are kept 7 years.
- Evidence: "`staff_suspend_account(account_id, reason_text)`"; "`other` with text"; timeline: "type, time, staff role, corrections". Checklist section 2: "Logs contain IDs, not PII."
- Suggested fix: Store suspension and correction text sealed in its own column with the request's or account's retention, and put only a reason code in audit and custody.

## Compliance checklist coverage

- Section 1 (classification): applies; the data table covers new fields. New tables lack the isolation columns (R3-1).
- Section 2 (security): applies. Cross-account tests missing for new caller endpoints and isolation not structural for new tables (R3-1); task scope undefined (R3-2). Access, JWT checks, CSRF, headers, secrets by key, SSRF, upload limits, malware decision, rate limits (binding gap R3-9) and the deploy credential boundary are covered.
- Section 3 (privacy): applies. Raw intake upload and envelope image retention (R3-3); 7-year rows with no deleter, release address and extended holds with no marker (R3-4); free text in audit (R3-15). Processors raised as decision B1; cross-border noted; DPIA gated on live mode.
- Section 4 (HR law): applies only as accessibility and human decisions; covered (axe, human checks).
- Section 5 (SOC2): applies. CC6 covered except the task-scope control (R3-2); CC7 alert sender agreed, staff caller unbound (R3-9); CC8 by Rafael's deploy from `main`; A1 by snapshots and R11; C1 and P weakened by R3-3 and R3-4.
- Section 6 (AI): does not apply; no LLM calls.

## Out of scope

- The schedule still puts about fourteen units, six Rafael steps and eight verification rounds into 12-22 to 12-24. Rafael may want a named cut line now (for example B7, B13a and B13b after Christmas) rather than at verification.
- Agent-written deploy, provisioning and secrets scripts run on Rafael's machine with his `wrangler login` (account-wide OAuth) and the Neon owner URL in the shell environment. A scoped Cloudflare API token for deploys and passing the owner URL only to the migration step, not to build subprocesses, would narrow that; not a finding because the round 1 and 2 rebuttals accepted the review-the-diff model.
- `pnpm staff:grant` through the owner connection writes its audit row as `system`; worth an actor of `owner` for the CC6 trail.

## Verdict rationale

All round 2 blockers and majors are resolved, and the two plans now agree on deadline markers, freeze, the alert sender, step-up and the staff actor. One blocker remains: the new caller-reachable tables are outside the catalog-enforced account isolation and none of the new caller endpoints has the cross-account test the checklist requires. Seven majors follow: undefined task scope for staff document views, retention gaps (raw intake uploads, 7-year rows, release and extension clocks), a secrets script that overwrites KEKs on rerun, an unworkable smoke-account step, admin actions plan C assigns to plan B that B lacks, and a day-1 deploy-order test that cannot pass. Each has a local fix and none needs a decision from Rafael.
