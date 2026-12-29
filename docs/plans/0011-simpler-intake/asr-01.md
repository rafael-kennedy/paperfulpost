# ASR 01: Plan 0011 One role, one look, one pass per envelope

| Field | Value |
|---|---|
| Plan | `docs/plans/0011-simpler-intake/plan.md` at commit `e59d438` |
| Reviewer | Claude Code, Opus 5.6 (separate agent, did not write the plan) |
| Date | 2026-12-29 |
| Verdict | CHANGES REQUIRED |

Findings come from reading the plan and the code. No code was run.

## Prior findings

None. This is round 1.

## Findings

### R1-1: Removing `staff_intake_submit` leaves two kinds of envelope that can never close

- Severity: blocker
- Category: correctness
- Finding: `staff_intake_submit` does more than release a claim. It is the
  only thing that closes an envelope with no paper left to file or shred.
  Without it these envelopes stay in state `split`, with `closed_at` null, on
  the work list for good:
  1. A reopened envelope whose paper was already filed or shredded. This is
     the exact case `staff_reopen_intake` exists for.
  2. An envelope that brought only test pages or duplicates. After the split
     its step is `file`, the file sheet is empty, and no button closes it.

  Because the plan keeps the claim and the one-open-claim rule, the clerk also
  cannot open the next envelope until they put the stuck one back by hand.
  Goal 2 ("One claim carries an envelope from opening to its end") fails for
  both kinds.
- Evidence: Plan: "The envelope is released when it closes, goes to the
  unmatched list, or is put back by hand. `staff_intake_submit` goes."
  `app_intake_close_if_done` has three callers: `staff_original_file`,
  `staff_original_shred_at_intake` (`src/originals/originals-functions.sql`
  lines 186 and 221), and `staff_intake_submit`
  (`src/intake/intake-functions.sql` line 618). The first two raise
  `ERR_NOT_FOUND` when no undisposed paper page exists
  (`app_intake_paper_request`). `staff_release_intake` only clears
  `assigned_to`. The comment on `staff_intake_submit` says "An intake left
  with nothing to file or shred (re-opened for a correction after its paper
  was filed) closes here".
- Suggested fix: Say what closes these envelopes. For example, call
  `app_intake_close_if_done` from `staff_intake_split_close` (nothing to
  dispose) and from `staff_release_intake`. Do not close a reopened envelope
  inside `staff_review`, or the clerk loses the claim after changing one of
  several documents. Add a test for each case.

### R1-2: The review answer has no stored home, and the plan does not say how it is read back

- Severity: major
- Category: correctness
- Finding: The plan drops `content_result` and adds no column for the answer.
  Field results cannot stand in for it: `content_mismatch` and `refused` both
  leave every field null, and so does "not reviewed yet". The code needs the
  current answer to record "the new answer and the old one", to tell a first
  answer from a change (only a change may fire
  `signature_request.corrected`), and to show the clerk what was answered on
  a reopened envelope. The only place left is the custody chain. The non-goals
  say the chain's future is undecided and the plan "must work with either
  answer", so it cannot depend on that without saying so.

  Related behavior is also unstated:
  - The same answer sent twice, by a double click or a retry. Today
    `staff_correct_check` refuses `v_previous = v_value`. Without that rule
    customers get a false `corrected` webhook.
  - Which wins when a page is missing and the answer is something else. Today
    `missing_page` comes before `content_mismatch`, while `refused` skips it.
  - Whether a new answer moves a request in `requires_action` /
    `missing_page`. `CHECK_DETAILS` in `src/intake/correct-check.ts` leaves
    that detail out today.
  - What is refused for `blank_fields`: an empty list, a position on a page
    this envelope did not bring, or a list sent with another answer.
- Evidence: Plan, Data model changes: "`content_result`, `content_checked_by`
  dropped", with no added column in the table. Plan, Security: "Review answer,
  blank field positions ... It is the log". `app_intake_signed_verdict` reads
  `p.content_result = 'differs'`.
- Suggested fix: Store the current answer in a column, for example per intake
  and request, with its generator change. If the chain is meant to be the
  store, say so and drop the claim of independence. Add a small table of
  answer, missing page or not, and request state, giving the resulting status
  and field results.

### R1-3: "A wrong answer is changed by giving the right one" is not true for the answers that matter most

- Severity: major
- Category: correctness
- Finding: `signed` and `refused` complete the request at once, and `completed`
  has no next status. A clerk who clicks `refused` instead of `signed` can
  change the answer, but the customer keeps outcome `refused` beside fields
  that now read `signed`. The reverse leaves outcome `signed` beside `blank`
  fields. The limit exists today, but today an outcome is refused until every
  page and field has a result (`ERR_CHECKS_INCOMPLETE`). The plan removes that
  gate, so one wrong click now produces a permanent wrong outcome. The ink
  check has the same problem: `attestations_request_unique` allows one row per
  request, and `printed` completes the request as `rejected`. For a `destroy`
  request the paper can then be shredded straight away.
- Evidence: Goal: "A wrong answer is changed by giving the right one."
  Approach: "a completed one keeps its status, as today."
  `src/requests/requests-contract.ts`: `completed: []` in `NEXT_STATUSES`.
- Suggested fix: Make the goal and the behavior agree. The cheapest version
  keeps the public step back until the clerk leaves the review step, so an
  answer can change freely before then. Otherwise, narrow the goal to say
  completed outcomes are final, add a confirm on `refused` and `printed`, and
  state what the public record shows when a completed request's answer changes.

### R1-4: Any staff member can reopen any finished envelope, and the Security section does not say what that opens up

- Severity: major
- Category: security
- Finding: Two effects are missing from the plan.
  1. Document access. Views are gated on holding the envelope. Today only an
     admin can put a closed envelope back into someone's hands. With
     `staff_reopen_intake` open to all staff, any staff account that knows or
     has noted an `itk_` ID can reopen it and view its scans, stamped original
     and envelope image until retention deletes them. "Staff still see a
     document only while holding its envelope" stays literally true but stops
     being a limit, because staff can grant themselves the hold.
  2. Older envelopes. Field results belong to the request, not the envelope.
     If envelope A had a blank field and envelope B later completed the
     request, reopening A and answering again overwrites B's field results. If
     B is only `received`, `app_intake_next_step(A)` answers `check`, so A's
     old scan can decide the request while B waits. The code allows this today,
     but only after an admin act. The plan makes it routine.
- Evidence: Plan: "`staff_reopen_intake` lets any staff member take a finished
  envelope back; today an admin assigns it by staff ID." Plan, Security: "Staff
  still see a document only while holding its envelope, and each view is still
  audited." `staff_assign_for_correction` begins with
  `app_require_staff_role('admin')`. `staff_correct_check` updates
  `signature_fields` by `request_id` and `position` only.
- Suggested fix: Either keep reopening for `admin`, which costs a sole operator
  nothing because an admin holds `staff`, or state the wider access in the
  Security section with its reason. In both cases keep the
  `AUDIT_STAFF_INTAKE_REOPENED` entry and the one-open-claim check, name the
  states it accepts (`completed` and `missing_page` today), and refuse a
  review from an envelope when a later one has brought the same request's
  pages. Say where the clerk finds the ID, since the work list shows only open
  envelopes.

### R1-5: The role migration, as described, fails on ordinary data and does not cover revoked grants

- Severity: major
- Category: correctness
- Finding: `staff_roles` has primary key `(staff_id, role, granted_at)` and
  keeps revoked rows as history. Renaming the old roles to `staff` collides
  whenever one person got several roles at the same instant, which is what the
  local seed does. The new check constraint applies to revoked rows too, so
  they must be rewritten or deleted, and the plan says neither. A migration
  that groups by person without looking at `revoked_at` would give access back
  to someone whose roles were all revoked.
- Evidence: Plan: "other grants collapse to one `staff` grant per person".
  `src/staff/staff-schema.ts`: `primaryKey({ columns: [t.staffID, t.role,
  t.grantedAt] })` and "a revoke sets revoked_at and a later grant is a new
  row, so the history stays". `src/seed/scenarios/seed-local-staff.ts` inserts
  every role with `grantedAt: context.now`.
- Suggested fix: Specify it: one active `staff` row only for a person with at
  least one active non-admin grant, and a stated rule for revoked rows. If they
  are deleted, say that the audit log keeps the grant history. Extend the
  up, down, up test with a person holding several roles granted at one instant
  and a person whose roles are all revoked, who must end with no access.

### R1-6: The public API change is larger than stated, and the timeline reader would drop corrections silently

- Severity: major
- Category: correctness
- Finding: The plan tells Rafael the public changes are "one field result goes,
  and corrections lose their reason code". The public custody timeline also
  changes in ways not listed:
  - Entry types `content.checked` and `field.checked` stop appearing.
    `content.checked` is the documented example.
  - `role` changes from five named roles to `staff` or `admin`. The API
    describes the five by name.
  - `correction.field`, `value` and `previous` have no defined meaning when a
    whole document's answer changes, and `corrects_seq` has no stated source.
  - The `details` of attestation entries lose the checklist.

  `toCustodyEvent` parses a correction with a schema that requires
  `corrects_seq`, `field`, `value`, `previous` and `reason`, and turns a failed
  parse into null. A new entry without `reason` would therefore show
  `correction: null` and `corrects_seq: null`, with no error. Older entries
  still carry a reason. Traceability customers' receipts carry the same rows.
- Evidence: Plan, Executive summary, quoted above.
  `src/receipts/read-custody-timeline.ts`: `correctionBodySchema` and
  `correction?.success === true ? correction.data : null`.
  `src/receipts/receipts-routes.ts`: "The staff role that acted (receiver,
  verifier, attester, custodian or admin)" and `example: 'content.checked'`.
  `docs-site/guides/verify-receipt.md`: "which checks were made on it and by
  which staff role".
- Suggested fix: List every public change in the plan, including the body of
  the new review and changed-answer entries. Say how old entries with a reason
  are shown. Name the reader, `src/web/custody-timeline.tsx`, its copy key
  `COPY_DASH_CUSTODY_CORRECTION`, and the receipt guide in unit 3. State that
  the attestation finding `alternative_method` stays, since only the field
  result of the same name goes. Correct the summary Rafael reads.

### R1-7: No test holds the one role boundary that is left

- Severity: major
- Category: testing
- Finding: After this plan the only boundary inside the staff console is
  `staff` against `admin`, and the plan rewrites both functions that enforce
  it. A mistake in the new "admin holds staff" rule that also worked the other
  way would let every clerk grant roles, suspend accounts, lift legal holds and
  search unmatched mail. The listed tests cover admin only and no role at all,
  not `staff` only. "Tests of removed rules are deleted" also needs a limit:
  the tests that refuse a step without the claim guard a rule that stays, but
  they are written in terms of the old roles.
- Evidence: Plan, Tests: "One person with only `admin` ..." and "A person with
  no role is refused every intake function". Checklist section 2 asks for
  wrong-role tests on restricted access, and CC6 for access tests. Existing
  claim tests: `src/intake/intake-guards.test.ts` lines 50 and 79,
  `src/intake/intake-checks.test.ts` line 174,
  `src/originals/originals.test.ts` line 160,
  `src/intake/intake-access.test.ts` line 47.
- Suggested fix: Add a test that a person with only `staff` is refused every
  function that requires `admin`, and cannot mail a release under legal hold.
  List the claim, frozen-account and request-reach tests as ported, not
  deleted.

### R1-8: ASR and verification estimates ignore the last plan's retrospective

- Severity: minor
- Category: estimate
- Finding: Both rows are 60k. Plan 0010, a smaller change, measured 138k for
  its ASR and 168k for its verification, and its retrospective told authors to
  apply the 120k floor. The rows would pass 1.5x and force another
  retrospective for a known cause. One ASR round is also no longer realistic.
- Evidence: Plan rows 4 and 5. `docs/plans/0010-one-person-operation/plan.md`,
  Retrospective: "Authors apply it to ASR and verification rows on small plans
  too."
- Suggested fix: Use about 140k per ASR round for two rounds and about 170k for
  verification, and update the total and the executive summary.

### R1-9: The retention code that reads the dropped column is not named

- Severity: minor
- Category: correctness
- Finding: Dropping `return_address_sealed` breaks
  `app_intake_return_address_due`, `retention_intake_due`,
  `retention_intake_apply` and `app_retention_next_due` in
  `src/deadlines/retention-functions.sql`, and the test at
  `src/deadlines/retention.test.ts` line 175. The plan lists retention as a
  non-goal and does not name the file. The rule that purges old `pickups`
  chain rows after 7 years must stay, since those rows remain.
- Evidence: Plan, Non-goals: "Encryption, sign-in, retention ...". The
  functions above read `p_intake.return_address_sealed` or call the function
  that does.
- Suggested fix: Name the file in unit 1. Say that the return address clock
  goes, and that the image, upload and custody clocks do not change.

### R1-10: The case for dropping the pickup chain overstates the audit log

- Severity: minor
- Category: compliance
- Finding: The audit log records opening, closing and the shredding of an
  unmatched envelope. It does not record filing, shredding an original, or
  shredding a single page. Those are only in the request's custody chain. The
  `pickups` chain also holds the SHA-256 of the upload and envelope image, and
  the audit entry does not. That hash goes too, though the goals mention only
  the QR crop's.
- Evidence: Plan: "the audit log already records each opening, closing and
  shredding." `staff_original_shred` and `staff_page_shred` call
  `app_custody_append_request` and not `app_audit`. `staff_intake_open` writes
  `p_hashes` only through `app_custody_append_global`.
- Suggested fix: Correct the sentence, state that upload hashes are no longer
  kept, and note for Rafael's open decision that removing the request chain
  would remove the only record of shredding an original.

### R1-11: A failed split has no way to be retried from the console

- Severity: minor
- Category: correctness
- Finding: Finishing the scan commits `scanned_at` first, and the split runs
  after it. If the split fails, for example because the pdf Worker errors, the
  step is still `scan`, but the match screen's finish button now gets
  `ERR_TRANSITION_INVALID`. The split review screen is the console's only
  caller of the split route. An envelope of one account already has this dead
  end. Removing the screen extends it to envelopes of several accounts, and
  the kept claim blocks the clerk from other work until they put it back.
- Evidence: `src/intake/match-intake.ts`, `finishScan`: `if (outcome ===
  'split') await splitIntake(call, intakeID)`, after its transaction.
  `app_intake_scanning` refuses when `scanned_at is not null`.
  `intakeAPI.split` is called only in `src/intake/split-review-step.tsx`.
- Suggested fix: Keep the split route and offer it when an open envelope is
  already scanned.

### R1-12: The console hides screens by listed role, so an admin-only operator may not see them

- Severity: minor
- Category: correctness
- Finding: The plan puts "admin holds staff" in two SQL functions.
  `staff_record_sign_in` still answers the granted roles only, so an operator
  with one `admin` grant gets `['admin']`. The console compares that list
  directly, and would hide the shred list and the claim button.
- Evidence: `src/web/staff-routes.tsx`: `roles.some((role) =>
  staff.roles.includes(role))`, with `/shred` limited to `custodian`.
  `src/intake/work-list-screen.tsx`: `roles.includes(STEP_ROLES[work.step])`.
- Suggested fix: Gate only the admin screens, since everyone else in the
  console is staff. Run the Playwright test as an admin-only user.

## Compliance checklist coverage

- 1 Data classification: applies. Covered, but a stored answer (R1-2) needs its
  own class.
- 2 Security: applies. Account isolation holds: the split groups pages by
  request, account and mode in the database. Staff authorization has gaps
  (R1-4, R1-5, R1-7).
- 3 Privacy: applies. Collecting less is a real gain. Dropping the column
  deletes stored return addresses. Retention code is unnamed (R1-9).
- 4 HR and employment law: applies lightly. No scoring or ranking. Counting a
  mark or stamp as `signed` does not single out signers who use one.
- 5 SOC2 evidence: applies. CC6 needs R1-5 and R1-7. The audit claim needs
  R1-10.
- 6 AI-specific: does not apply. No LLM call.

Cost: idle cost stays $0. Changing an answer adds a bounded number of events.

Model tiers: Opus fits. The work covers permissions and a data migration.

## Out of scope

- Attackers outside the staff console gain nothing from this plan as written. A
  customer account at another tenant and an unauthenticated browser reach no
  new route, and removing the split review does not change which pages go to
  which request.
- Dropped SQL functions need no migration: `applyDefinitions` drops and
  recreates every function on each run.
- If one account in a shared envelope is frozen, the other accounts' paper
  waits too, because filing starts only when no request is left to check. This
  is today's behavior.

## Verdict rationale

The direction matches the request, and customer isolation holds. One blocker
stands: removing the submit step strands reopened, test-only and
duplicate-only envelopes. The six majors are mostly unstated behavior in the
new review step, the role migration and the public timeline, and each can be
fixed in the plan without a decision from Rafael.
