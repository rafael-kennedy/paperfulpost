# Verification 01: Plan 0007 paperfulpost staff console, retention and first deploy (execution plan B)

| Field | Value |
|---|---|
| Plan | `docs/plans/0007-paperfulpost-exec-b/plan.md` |
| Commits | `27eb25b..52f963d` (plan B's commits from `19b06d2`; plan C's commits, Plan trailer 0008, skipped except where they share a touch point) |
| Verifier | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-22 |
| Verdict | FINDINGS |

Inputs used: the plan and `asr-04.md`; the diff of every plan B commit in
range; the captured runs on HEAD (`/tmp/v-typecheck.log` clean,
`/tmp/v-lint.log` clean including em-dash, comment-ID, code, copy,
glossary and Knip checks, `/tmp/v-test.log` 107 files and 648 tests
passed, `/tmp/v-conc.log` 11 passed); e2e 9 of 9 per the unit reports.
`src/postal/encode-imb.test.ts` was rerun here (4 passed). Nothing else
was run.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Partial | All planned test groups exist and pass, including the catalog test with exactly three exempt functions, JWT refusals before any database call, the staff door, the 15:00 request log marker, the unmarked audit row, the fake-wrangler and fake-Neon script tests, the Access fixtures, the IMb examples and both smoke files. Gaps in the per-step claim tests and the cross-mode originals tests: V1-2, V1-3. No scaffolding tests seen. |
| 2 | Security and privacy controls implemented | Pass with minors | Access JWT: RS256 only, kid lookup with 10-minute cache and at most one unknown-kid refetch a minute, signature before claims, `aud`, `iss`, `exp`, `nbf` (60 s leeway), `email` required, 403 before the database. `DEV_STAFF_EMAIL` refused outside `APP_ENV=local`. `app_current_staff_id()` honors the subject only for `pfp_staff` and skips disabled rows. Claims bound to the step's role, one per person (`intakes_one_claim_each` plus a row lock), every step function behind `app_intake_claimed`; frozen accounts refused in `app_intake_checked_request`. Staff links bind intake, page, kind, object and staff ID, and `files_resolve_staff_link` re-derives the key and re-checks claim, role and `disabled_at`. Admin functions all call `app_require_staff_role('admin')`; `pfp_staff` has no freeze grant. Callers' new endpoints scoped by account and mode. Retention honors legal hold in every request, intake, hold, release and event clock; idle pass opens no connection. Findings: V1-1 (major), V1-4, V1-5, V1-6. |
| 3 | Migration, rollback, generator changes | Pass | Migrations 0011, 0013 to 0019, 0021, 0022 each have a down file (0014's refuses with live pages, as planned). Generators exist for staff, staff roles, pickups, intakes, attestations, originals, receipts and postal events; `generate-request.ts` carries the new request columns. |
| 4 | Non-lint conventions | Pass | Feature folders, contracts, comments that state invariants rather than history, codes only in audit and custody, classification tokens on new columns. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass with a minor | No commit in range touches `docs/process/`, `docs/architecture/`, `docs/compliance/`, `AGENTS.md` or `CLAUDE.md`. No new dependency (WebCrypto for JWT and Ed25519). Crons read KV only; the IV-MTR pull is dormant without credentials. One host beyond the plan's three (`api.paperfulpost.com`), recorded as a deviation: V1-7. |
| 6 | Deviations listed | Partial | Deviations are recorded per unit and most carry a reason. Stale or unexplained entries: V1-9. Token actuals table is still empty (AGENTS.md rule 9 asks for it when done). |
| 7 | `Plan:` trailers present | Pass | Every commit in `27eb25b..HEAD` carries a `Plan:` trailer (0007 or 0008). |

### Focus areas

- **B13a IMb encoder.** Checked step by step against USPS-B-3200: routing
  offsets 0, 1, 100001 and 1000100001 for 0, 5, 9 and 11 digits; the
  barcode ID's second digit in base 5; CRC-11 with generator `0x0F35`,
  initial `0x7FF`, over the 102 data bits most significant first;
  codeword J base 636 then doubled for orientation, B to I base 1365, A
  plus 659 when the CRC's eleventh bit is set; the 5-of-13 (1287) and
  2-of-13 (78) tables built with pairs from the front and palindromes
  from the back; character i negated when CRC bit i is set; the 65-bar
  ascender and descender character and bit tables (bar 1: descender H
  bit 2, ascender E bit 3, through bar 65). The four expected bar strings
  in the test are the specification's published examples for tracking
  code `01234567094987654321` with routing codes empty, `01234`,
  `012345678` and `01234567891`, and the encoder reproduces all four.
  Printed dimensions (22 bars an inch, 0.02 in bars, 0.145 in full
  height, 0.048 in tracker) are the nominal values. Correct.
- **Secrets script.** Decides per name across Workers; generates only
  when no holder has the name, puts to every holder, asks for the
  escrowed value when holders are split and stops on blank; never puts a
  name already present; a list failure other than "script not found"
  stops before any put; values go over stdin, not argv. Correct.
- **Deploy script.** Clean `main` equal to `origin/main` with a passed
  `ci.yml` run; refuses `pending:` in any Worker it deploys and a Worker
  bound to a skipped one; deletes restore points older than 7 days before
  building; Access check when staff deploys; restore point with
  `expires_at` 7 days out and no endpoint (none requested), waited until
  ready, before migrating; kept on smoke failure or with no smoke key,
  deleted after a passing smoke. All production scripts under `scripts/`
  that the plan names refuse `CI`, `GITHUB_ACTIONS` and `CLAUDECODE`;
  the two older owner-credential commands do not (V1-8).
- **Retention.** Signer name, address, city and state, link HMACs and
  both PDFs go 90 days after the request ends (30 in test mode), scans at
  `scan_retention_days`, envelope image 90 days after the latest end
  among its requests, all skipped under legal hold; markers name the end
  of their period, each class renews its own next marker from the
  database, and an idle hour lists KV and opens nothing. The 7-year class
  has one correctness gap (V1-1).

## Findings

### V1-1: The 7-year delete removes a held original's record while the paper can still be in its sleeve

- Severity: major
- Finding: A request with a hold closes when its paper is filed
  (`app_request_close_if_done`: status `held`, disposition `hold`,
  `hold_until` set), and `app_request_seven_year_due` makes it due at
  `closed_at + 7 years`. A hold, extensions included, may run to
  `received_at + 2555 days`, and 7 years is 2556 or 2557 days, so the
  `requests_7y` class can delete the request, its `originals` row and
  (through `app_custody_purge_due`) its custody chain one or two days
  after `hold_until`. If the custodian has not shredded by then, the
  paper stays in its sleeve with no row on the shred list and no custody
  record, which is the physical-custody failure the shred list exists to
  prevent. The plan's own wording ("closed requests and their child rows
  ... 7 years after `closed_at`") has the same gap, so the code follows
  the plan here.
- Evidence: `src/deadlines/retention-functions.sql`
  `app_request_seven_year_due` (no check on `originals.status`) and
  `app_request_delete_rows` (`delete from originals o where o.request_id
  = p_request.id`); `src/originals/originals-functions.sql`
  `original_extend` cap `received_at + interval '2555 days'`;
  `src/requests/signature-request-schemas.ts` `hold_days:
  integerParam(30, 2555)`.
- Fix: Make a request with an `originals` row still `held` never due for
  the 7-year delete (return null, as for a completed request that never
  closed), or start the 7 years from the original's disposition
  (`destroyed_at` or `released_at`). Add a retention test with a maximal
  hold that is not shredded: the pass after 7 years keeps the request,
  its original and its chain.

### V1-2: Several per-step claim tests the plan lists are missing

- Severity: minor
- Finding: The plan's Tests list asks that each step function (scan,
  split review, content check, field check, attestation, outcome,
  correction, store, shred) called with the right role and no claim
  refuses with `ERR_STAFF_CLAIM_REQUIRED` and writes nothing, and that a
  verifier cannot claim at `scan` and a receiver cannot claim at
  `attest`. Tests cover content check, field check, outcome, correction
  and check sheet without a claim, a receiver refused at `check` and a
  verifier refused at `attest`. Not covered: scan (match, finish), split
  review, attestation, file and shred at intake without a claim; a
  verifier claiming at `scan`; a receiver claiming at `attest`. The code
  is correct (every one of these goes through `app_intake_claimed` and
  `app_intake_require_step`), but a refactor that dropped the call from
  one of them would not go red.
- Evidence: `src/intake/intake-guards.test.ts` lines 49 to 90,
  `src/intake/intake-checks.test.ts` lines 143 to 199; no
  `ERR_STAFF_CLAIM_REQUIRED` in `src/originals/originals.test.ts`.
- Fix: Extend the loop in `intake-checks.test.ts` (or one new test) to
  call match, finish, split, attest, file and shred-at-intake as the
  right role without the claim, asserting the code and an unchanged
  custody count; add the two wrong-step claims.

### V1-3: No cross-mode test for `extend_original` and `release_original`

- Severity: minor
- Finding: The plan asks for "a test key of account B against B's live
  request" on `custody_events`, `extend_original` and `release_original`.
  `custody_events` has it (`receipts.test.ts`, the `test` client against
  a live request). The originals functions are tested only across
  accounts within test mode (`cross-account-access.test.ts`). Their scope
  is correct in code (`app_caller_original` checks account and mode).
- Evidence: `src/database/cross-account-access.test.ts` lines 305 to 312;
  `src/originals/originals-functions.sql` `app_caller_original`.
- Fix: Add B's test key against B's live request for `original_extend`
  and `original_release_create` in the same test.

### V1-4: A custodian who also holds a viewing role sees documents on a file-step claim

- Severity: minor
- Finding: The plan says "A custodian's claim gives no document view".
  `app_staff_may_view` allows any member who holds `receiver`, `verifier`
  or `attester`, whatever step they claimed at, so a member with
  `custodian` and `verifier` who claims an intake at `file` can open its
  scans and stamped PDFs. Likewise a receiver can open the stamped PDF at
  the scan step, which the plan permits but does not need.
- Evidence: `src/intake/intake-functions.sql` `app_staff_may_view` and
  `staff_page_view`; plan, Task scope.
- Fix: Allow a view only when the holder has the role of the intake's
  current step (`app_intake_role_for_step(app_intake_next_step(...))`) and
  that role is a viewing one, in both `staff_page_view` and
  `files_resolve_staff_link`; test a custodian-and-verifier at `file`.

### V1-5: An intake left in `open` has no retention clock

- Severity: minor
- Finding: An envelope opened by a receiver whose scan is never finished
  (the receiver leaves, an admin releases the claim, nobody resumes it)
  keeps its upload (`restricted`), envelope image and sealed return
  address indefinitely: `app_intake_upload_due` returns null while
  `state = 'open'`, and `app_intake_envelope_due` returns null for an
  open intake with no pages, or waits on its pages' requests otherwise.
  It is listed on the work list, so it is not lost, but nothing deletes
  or flags it.
- Evidence: `src/deadlines/retention-functions.sql`
  `app_intake_upload_due`, `app_intake_envelope_due`.
- Fix: Give an open intake a limit (for example 90 days after
  `created_at`, as unmatched mail) after which it follows the unmatched
  path, or raise an ops alert for open intakes older than a few days.

### V1-6: Address copies outside the stated clocks

- Severity: minor
- Finding: Two sealed address copies outlive the windows in the plan's
  Security table. (a) `originals.release_address_sealed` is cleared only
  90 days after a release is mailed; a pending release never confirmed, a
  confirmed one never mailed, or one whose original was shredded instead
  keeps the address until the request's 7-year delete, and neither the
  90-day documents delete nor `delete_data` clears it (the request key is
  not destroyed, so it stays readable). (b) With `keep_envelope_image`,
  the intake's `return_address_sealed` follows the envelope image's
  `scan_retention_days` clock, while the Security table says "90 days
  after outcome" for the return address. Plan 0001 lets the image itself
  follow the scans; the separate text copy need not.
- Evidence: `src/deadlines/retention-functions.sql`
  `retention_release_addresses_delete`, `app_request_delete_documents`,
  `app_intake_envelope_due`, `retention_intake_apply`; plan, Security
  table rows "Originals" and "Return address".
- Fix: Clear `release_address_sealed` in `app_request_delete_documents`
  and `app_request_shred_data`, when an original is destroyed, and for a
  release left unconfirmed past a stated limit; delete the intake's
  `return_address_sealed` on the 90-day clock regardless of
  `keep_envelope_image`. Or state the longer windows in the Security
  table.

### V1-7: The added `api.paperfulpost.com` host is untested

- Severity: minor
- Finding: The orchestrator's deviation adds a fourth routed host after
  the ASR, with the claim that it "serves key-authenticated calls only"
  because the session cookie is host-only on app. Nothing enforces or
  tests that claim: the Worker answers every path on the new host, and
  the production smoke test checks security headers on the app and files
  hosts only.
- Evidence: commit `35619ae`; `workers/api/wrangler.jsonc` routes;
  `e2e/production-smoke.e2e.ts` header test.
- Fix: Add the api host to the smoke header check, and either refuse
  `/dashboard/`, `/auth/` and page paths on that host or add a test that
  a session cookie and a dashboard POST from that origin are refused.

### V1-8: The two older owner-credential commands lack the owner-machine guard

- Severity: minor
- Finding: B10b's scripts call `refuseOutsideOwnerMachine` (refusing
  `CI`, `GITHUB_ACTIONS`, `CLAUDECODE`), but `pnpm admin --production`
  (`PFP_ADMIN_URL`) and `pnpm staff:grant --production`
  (`NEON_OWNER_URL`, owner rights) do not. Both still need a credential
  from the owner's shell, so this is defense in depth only.
- Evidence: `scripts/admin.ts` lines 52 to 60, `scripts/staff-grant.ts`
  lines 21 to 30; `scripts/production-terminal.ts`.
- Fix: Call `refuseOutsideOwnerMachine` in both when `--production` is
  given.

### V1-9: Stale or unexplained deviation entries

- Severity: minor
- Finding: (a) "B9: account export objects are not deleted: no export
  table exists yet" is stale; plan C's `e0bbe9c` added `account_exports`
  and the `account_exports` class runs in the pass. (b) "The lost-dispute
  path applies while the lost freeze is uncleared, without checking for
  another open freeze" departs from the plan's "unless still frozen for
  another reason" and gives no reason. (c) "a request's custody chain is
  purged whole, seven years after its last entry" does not match the code,
  which purges it at the request's 7-year due time
  (`app_custody_purge_due`). The token actuals table is also empty.
- Evidence: plan, Deviations (B9 entries); `src/deadlines/deadline-classes.ts`;
  `src/deadlines/retention-functions.sql` `app_custody_purge_due`,
  `app_request_lost_dispute_due`.
- Fix: Update the three entries (and give the reason for (b), or restore
  the plan's rule), and record token actuals when the plan closes.
