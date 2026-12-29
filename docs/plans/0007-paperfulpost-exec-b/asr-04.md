# ASR 04: Plan 0007 paperfulpost staff console, retention and first deploy (execution plan B)

| Field | Value |
|---|---|
| Plan | `docs/plans/0007-paperfulpost-exec-b/plan.md` at working tree of 2026-12-21 (no git repository in the review checkout, so no sha) |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-21 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R3-1 | Resolved | `attestations`, `originals`, `receipts`, `receipt_addenda` and `postal_events` carry `account_id` and `mode` with a composite foreign key to `requests` and join `account_mode_isolation`; cross-account and cross-mode tests named for `custody_events`, `extend_original`, `release_original` and `confirmOriginalRelease`; `fillMode` extended. |
| R3-2 | Partly resolved | `intakes.assigned_to` and `staff_claim_intake` now exist and views need the claim. The claim is not tied to the step's role, has no per-person limit, and the write functions are not stated to need it; see R4-1. |
| R3-3 | Resolved | Intake upload deleted after the split; `delete_data` and close mark an unsplit intake; envelope image keyed to the latest outcome; tests named. |
| R3-4 | Resolved on paper | 7-year deletes on the yearly marker; release and extension markers added. The daily and yearly marker naming strands the rows they are meant to wake; see R4-4. |
| R3-5 | Partly resolved | The script no longer overwrites a present name. It now generates a fresh value for a name missing on one Worker while present on another, which splits shared peppers; see R4-2. |
| R3-6 | Resolved | `pnpm admin --production` with a `pfp_admin` login creates the smoke account, test key and `traceability`; B12 states it has no smoke step. Key handling noted in R4-8. |
| R3-7 | Resolved | `admin_set_account_feature` and `admin_ledger_adjustment` in B5; plan C's touch-point table agrees ("B5's `pnpm admin --production` sets them per account"). |
| R3-8 | Resolved for plan B's folders | `scripts/deploy-order.json` lists only existing deployed folders; first deploy after B2. Plan C's folders and bindings: see R4-3. |
| R3-9 to R3-15 (minor) | Resolved | Staff alert and rate-limit bindings (plan C's bindings table agrees), named exempt list, one `app_current_staff_id()` (both plans agree), next-hour rule, bounded search with POST body and no invocation logs, deploy script in B10b at Opus, reason codes only. |

## Findings

### R4-1: Any receiver, verifier or attester can claim any open intake at any step, any number at once, and the check and outcome writes are not tied to the claim

- Severity: major
- Category: security
- Finding: The claim fixes R3-2 only for one-at-a-time contention. Nothing ties the claim to the intake's current step: a `receiver` can claim an intake waiting for attestation, and an `attester` can claim one waiting for pickup scan, and then open every page of it. There is no limit on how many intakes one person holds, so an insider can claim every unclaimed open intake in turn (or all at once) and the "task" boundary degrades to "all open mail, sequentially". Separately, the content check, field check, attestation, outcome and correction functions are described without any claim requirement, so a verifier can record "matches" or "signed" for an intake they never claimed or viewed, which is exactly the "false outcome" B3's tier reason names. Corrections are open to "any role that could have made the entry" with no claim, so a verifier can flip a closed request's field result and fire `signature_request.corrected` on any account. The tests cover only document views.
- Evidence: "`staff_claim_intake(intake_id)`, which a `receiver`, `verifier` or `attester` calls from the work list and which refuses while another member holds it"; "callable by a `receiver`, `verifier` or `attester` for a page in an open intake assigned to them"; Checks section: "**Content check** (`verifier`) ... **Attestation** (`attester`)" with no claim condition; "**Corrections** (any role that could have made the entry)"; Security: "the boundary is the task (the intake assigned to them), tested above". Tests: "A verifier with the role but no claim on the intake gets nothing, a second verifier cannot claim or view while the first holds it". B3: "A wrong field mapping or transition gives a caller a false outcome". The OnlyHuman template the plan cites assigns items by step (`staff_queue_items`).
- Suggested fix: `staff_claim_intake` refuses unless the caller holds the role for the intake's current step (`receiver` for scan, `verifier` for split review and checks, `attester` for attestation), and a staff member holds at most one claim (or a small fixed number) at a time. Every step-writing function (`staff_*` for checks, attestation, outcome) requires the caller's open claim on that intake. Corrections require a claim on the intake (re-opened for correction) or `admin`. Tests: a `receiver` cannot claim an intake at the attestation step; a second claim by the same person is refused; a verifier without the claim gets `ERR_STAFF_ROLE_REQUIRED` (or a claim error) from the content check and from a correction.

### R4-2: The secrets script generates a new value for a shared secret that is missing on only one Worker, splitting peppers across Workers

- Severity: major
- Category: correctness
- Finding: Several generated secrets must hold the same value on more than one Worker: `PAGE_CODE_PEPPER` (api, staff), `API_KEY_PEPPER` (api, files, and plan C's auth), `SESSION_PEPPER` (auth, api), `STAFF_FILES_LINK_KEY` (staff, files), `FILES_LINK_SIGNING_KEY` and `SIGNER_LINK_PEPPER` (api, files), `WEBHOOK_SECRET_KEK` (vault, webhooks). The script checks "each Worker's existing names" and generates "a missing generated secret". The Workers arrive on different days: staff with B1, auth with plan C's C2, deadlines with B8, and the runbook says to rerun R8 "whenever a vendor secret arrives". On the rerun after `pfp-staff` exists, `PAGE_CODE_PEPPER` is present on api and missing on staff, so the script generates a new one for staff: every page code staff decode then matches nothing (the plan's own words: "loss orphans every page in the mail"). The same happens to `API_KEY_PEPPER` on auth (dashboard-issued keys fail on the api) and `STAFF_FILES_LINK_KEY`. Wrangler cannot read a secret value back, so the script cannot copy it; the fake-wrangler test checks only the all-present case.
- Evidence: "it first reads each Worker's existing names with `wrangler secret list --env production` and writes only the names that are missing"; "For a missing generated secret it creates the value with WebCrypto, shows it once"; secrets table rows `PAGE_CODE_PEPPER | api, staff`, `STAFF_FILES_LINK_KEY | staff, files`, plan C's `pfp-auth` secrets include `API_KEY_PEPPER` and `SESSION_PEPPER`; R8 "Rerun whenever a vendor secret arrives"; "A test with a fake `wrangler` checks that a second run with every name present calls `secret put` zero times."
- Suggested fix: Decide per secret name, not per Worker. A name is generated only when it is absent on every Worker that holds it, and then put to all of them in one run. A name present on some holders and missing on others is never generated: the script prompts for the escrowed value (hidden input) and puts it to the missing Workers, or stops with an error naming the Worker. Add fake-wrangler tests: `PAGE_CODE_PEPPER` present on api and missing on staff leads to a prompt and no generation; a fresh run puts one identical value to every holder.

### R4-3: The two plans disagree on who writes the production blocks for plan C's Workers and bindings, and B10a's test will fail plan C's commits

- Severity: major
- Category: correctness
- Finding: Plan B says the unit that creates a Worker folder (plan C's C2 for auth) adds its deploy-order row and production block in the same commit, and that "plan C adds its bindings to the same blocks". Plan C says the opposite: "Plan B's first deploy adds these to the `env.production` blocks and the deploy order", and C13 adds only local blocks. B10a lands first and its test requires every deployed folder to have a production block and be in `deploy-order.json`, and every production block's binding names to equal the local block's. So C2's commit (new `workers/auth/` with no production block) and C13's commit (new local bindings `AUTH`, `DB_PROVIDER`, `TASKS`, `OPS_ALERTS`, `EMAIL` on api, webhooks, deadlines, staff) both fail CI on `main` unless someone writes the production halves. Those halves need production IDs (`OPS_ALERTS` KV, Hyperdrive for `pfp_auth_login` and `pfp_provider_login`) that exist only after R7, and the test forbids placeholder IDs. Neither plan owns that work or says how a plan C unit merges before R7.
- Evidence: Plan B: "The unit that creates a Worker folder (plan C's C2 for auth, B1 for staff, B8 for deadlines) adds its row and production block in the same commit"; touch points: "`workers/*/wrangler.jsonc` | `env.production` blocks (B10a) | B10a lands first (day 1); plan C adds its bindings to the same blocks"; "Each production block's binding names equal its local block's (so a binding plan C adds locally but B misses fails CI)"; "no production block names a local or placeholder ID". Plan C: "Plan B's first deploy adds these to the `env.production` blocks and the deploy order ... C13 adds the local blocks for every row"; touch points: "Local bindings and secrets (C13) | `env.production` blocks, runbook".
- Suggested fix: Pick one owner in both plans. Simplest: plan B owns every production block and every deploy-order row, including plan C's; R7's `production-ids.json` provides the IDs; plan C units that add a Worker or a binding land with a production block that reads its IDs from `production-ids.json` (or the test allows a named pending list in `production-ids.json` that the deploy script refuses to deploy while non-empty). State the same rule in plan C's touch-point table and in C2's and C13's unit rows.

### R4-4: Daily and yearly markers name midnight of the due day, so the pass deletes them before the rows are due and the rows are stranded

- Severity: major
- Category: privacy
- Finding: A pass deletes "only markers for hours before the hour its query started". A request log written at 15:00 on day D is due at 15:00 on D+7, and its marker is `due:(D+7)T00`. The 00:00 pass on D+7 finds nothing due and keeps the marker (same hour); the 01:00 pass also finds nothing due and deletes it, because T00 is before 01. The row is now due at 15:00 with no marker. In an idle system it waits for the next unrelated marker, the exact failure the R3-4 fix was meant to close, and the plan's test ("the pass after their daily marker deletes them") passes only if the log was written at midnight. The yearly marker has the same shape for audit, custody, ledger, receipts and closed accounts. The yearly writers are also call-site dependent: audit rows are written by SQL triggers (for example `src/webhooks/webhooks-functions.sql` calls `app_audit` from triggers), so each TypeScript caller must remember that its statement fires an audit write, which principles section 4 asks us not to rely on.
- Evidence: "Rows with fixed windows put a daily marker (`due:YYYY-MM-DDT00`) for their clock"; "audit and custody writers, `ledger_append`, request close, account close and staff disable put a yearly one (7 years)"; "deletes only markers for hours before the hour its query started"; "re-puts the current hour if items remain" (bounded leftovers only, not future rows). Principles section 4: "not remembered at each call site". Checklist section 3: "Retention: how long, and what deletes it."
- Suggested fix: A daily marker names the day after the due day (`due:(D+8)T00`), or the pass keeps any marker whose day has not ended. Make the chain self-sustaining: at the end of each pass, in the connection already open, query the earliest future due time per retention kind and put that marker. Then a missed call-site marker only delays to the next pass instead of stranding data, and the yearly writer list stops being load-bearing. Test with a log written at 15:00 and no other deadline.

### R4-5: Pre-migration Neon branches keep full copies of production personal data with no time limit

- Severity: major
- Category: privacy
- Finding: Each deploy creates `pre-migrate-<sha>`, a full copy of the production database, and the script keeps the three newest. Branches do not age out with Neon's restore window; they live until three newer deploys happen. If Rafael deploys rarely after launch, signer names, addresses, sealed documents' keys and closed accounts' user rows deleted by B9 (or by `delete_data` and close) persist in those branches for months. The plan's privacy claim is that "backups age out with Neon's restore window", which these branches do not. No retention for them is stated in the Security table.
- Evidence: "Before migrating it creates a Neon branch `pre-migrate-<short sha>` ... and deletes all but the three newest such branches"; Compliance impact: "deletion reaches R2 objects; backups age out with Neon's restore window (the free plan's window is under 7 days)". Checklist section 3: "can the record be exported and deleted on request, including from backups within the stated window".
- Suggested fix: Create each branch with a Neon expiry (`expires_at`, for example 7 days) and also delete branches older than that on every deploy; create it with no compute endpoint. State the window in the Security table and in the data subject rights statement. R11 restores from a branch inside that window.

### R4-6: A "paid tracked return" after close cannot be confirmed or charged

- Severity: minor
- Category: correctness
- Finding: After close, held originals go to shred "or a paid tracked return, handled as a release". A release goes ahead only after `confirmOriginalRelease` with a session step-up, but close revokes every session and identity resolves to nothing for a closing or closed account, and the balance has been refunded. The path cannot run.
- Evidence: "queues held originals for shred (or a paid tracked return, handled as a release)"; "It goes ahead only after `confirmOriginalRelease(session, release_id)`"; plan C close step 1: "revoke every key and session ... From here identity resolves to nothing for the account".
- Suggested fix: State that a return must be requested and confirmed before close (the close flow lists pending releases), and drop the post-close return.

### R4-7: Returned requests of a staff-suspended account have no retention clock

- Severity: minor
- Category: privacy
- Finding: Staff log and file a frozen account's envelopes but refuse the checks and outcome, and the 90-day and scan clocks start at the outcome. A lost dispute gets a 30-day destroy path; a `staff_suspension` that is never cleared gets nothing, so scans, signer fields and originals wait with no stated end.
- Evidence: "the content check, field check, attestation and outcome functions refuse with `ERR_ACCOUNT_FROZEN`"; "delete signer name ... 90 days after the outcome"; only the lost dispute has a destroy marker.
- Suggested fix: State a limit (for example the request's own expiry or 90 days after receipt while suspended) after which the destroy path runs, with a marker put at suspension.

### R4-8: The production admin CLI pastes the root `ACCOUNT_KEY_KEK` into a local Node process

- Severity: minor
- Category: security
- Finding: To create the smoke account, Rafael pastes `ACCOUNT_KEY_KEK` (whose loss or leak exposes every account's HMAC keys) and `API_KEY_PEPPER` into an agent-written script that also holds `PFP_ADMIN_URL`. The secrets script already shows KEKs on the same machine, so this is not a new class of exposure, but it repeats it for a routine operation and leaves the KEK on the clipboard.
- Evidence: "the account index key is wrapped and the key hashed in memory with `ACCOUNT_KEY_KEK` and `API_KEY_PEPPER` read from a hidden prompt, pasted from his escrow copy".
- Suggested fix: Have the CLI ask the deployed vault to wrap (through an admin route reachable only from the staff Worker behind Access, admin role), or state the exposure and the clipboard-clearing step in the runbook.

### R4-9: The ASR budget assumes three rounds; this is the fourth

- Severity: minor
- Category: estimate
- Finding: The R line budgets "3 expected, about 110k each" and the A line 120k across rounds. Round 4 exists, and asr.md requires escalation to Rafael after four rounds without approval.
- Evidence: "R | ASR rounds (3 expected, about 110k each) | ... | 330k"; asr.md: "After **4 rounds** without approval, the orchestrator escalates to Rafael".
- Suggested fix: Raise R and A to the actual rounds and record the overrun for the retrospective.

## Compliance checklist coverage

- Section 1 (classification): applies; covered for new fields and tables.
- Section 2 (security): applies. Access, JWT verification, CSRF, headers, staff link binding, cross-account tests and the deploy credential boundary are covered. Task scope still weak (R4-1); shared secret consistency (R4-2); KEK handling (R4-8).
- Section 3 (privacy): applies. Retention largely enforced, but daily and yearly markers strand rows (R4-4), snapshot branches outlive deletion (R4-5), suspended accounts lack a clock (R4-7). Processors raised as decision B1; cross-border noted; DPIA gated on live mode.
- Section 4 (HR law): applies only as accessibility and human decisions; covered (axe, human checks).
- Section 5 (SOC2): applies. CC6 covered except step-bound task scope (R4-1); CC7 alerts wired; CC8 deploy from `main` by Rafael; A1 snapshots and R11 (window to state, R4-5); C1 and P subject to R4-4 and R4-5.
- Section 6 (AI): does not apply; no LLM calls.

## Out of scope

- The schedule still puts most units, many Rafael steps and eight verification rounds into 12-22 to 12-24. A named cut line (B7, B13a, B13b after Christmas) would make the 12-24 goal honest.
- The vault signs live receipts for any Worker bound to it, including the internet-facing api. Separate vault entrypoints (test-only signing for api) would narrow who can mint a live receipt.
- Neon's free plan has a monthly compute-hour cap; production on it can stop serving when the cap is hit. Worth a line in the runbook.
- An envelope holding pages of two accounts is readable by both as "owning account"; the exterior shows only the signer's own return address, so this is noted, not raised.

## Verdict rationale

All round 3 findings are resolved or narrowed, and the plans now agree on the staff actor, freeze, step-up, deadline marker callers, alert sender and admin features. Five majors remain: step-unbound and unlimited intake claims with unclaimed check and outcome writes (R4-1), a secrets script that splits shared peppers across Workers (R4-2), conflicting ownership of production blocks that will break CI for plan C (R4-3), daily and yearly markers that strand the rows they schedule (R4-4), and snapshot branches that keep deleted personal data indefinitely (R4-5). Each has a local fix and none needs a new decision from Rafael, but this is round 4, so asr.md's limit sends the open findings to him.
