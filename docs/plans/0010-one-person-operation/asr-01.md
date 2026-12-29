# ASR 01: Plan 0010 One person can run everything

| Field | Value |
|---|---|
| Plan | `docs/plans/0010-one-person-operation/plan.md` at commit `1d8f1b3` |
| Reviewer | Claude Code subagent, Opus 5.6 |
| Date | 2026-12-29 |
| Verdict | APPROVED |

## Prior findings

None. Round 1.

## Findings

### R1-1: Two-person text the edit lists miss

- Severity: minor
- Category: scope
- Finding: The goal is that no product text or doc implies two people. The
  Approach names files and kinds of line, and these fall outside its lists.
- Evidence:
  - `src/intake/split-review-step.tsx:1-3`: "is split only after a second
    person has looked at which pages go to which request". No code enforces a
    different person, so the comment is also false.
  - `docs/plans/0001-paperfulpost/plan.md`, Roles paragraph (about line 597):
    "The receipt says when one person did more than one of receiving,
    verifying and attesting." The plan edits only lines about "a witness, a
    two-person shop and a later two-person rule".
  - `docs/plans/0007-paperfulpost-exec-b/plan.md:1439` (receipt field) and
    `:1719` ("a shred witness ... typed by hand").
  - `docs-site/guides/verify-receipt.md:26`: the public field row. The
    Receipts bullet does not name this file.
  - `docs/runbooks/first-deploy.md:113` (R5): "Invite member for each staff
    member". The plan changes the matching go-live step 15 but only R9 here.
- Suggested fix: Add these five to units 1 and 2. At verification, grep
  outside past reports and applied migrations for `witness`, `two-person`,
  `second person`, `second staff` and `one_person_several_roles`. The
  signature field label "Witness" in tests and generators is a signer's
  label and stays.

### R1-2: The one-person test can pass without being one-person

- Severity: minor
- Category: testing
- Finding: The new test "Alarms if any step needs a second person again", but
  the helpers it would naturally use sign in as three different people.
  Changing only the shred call would leave the earlier steps untested.
- Evidence: `src/test-utils/create-intake-fixtures.ts`: `scan` calls as
  `STAFF.receiver`, `checkAll` as `STAFF.verifier`. `checkedToFile` in
  `src/originals/originals.test.ts` uses verifier, then custodian. The
  Playwright test does walk pickup to shred, attestation included, in one
  session, and CI runs it, so the path is not wholly uncovered.
- Suggested fix: Let the helpers take the staff email (default as today), and
  pass `STAFF.everyone` at every step of that one test. No extra test needed.

### R1-3: Open question about old function overloads is already answered

- Severity: minor
- Category: correctness
- Finding: The plan leaves a conditional: the migration drops the old
  signatures "if the loader does not". The loader does.
- Evidence: `applyDefinitions` in `src/database/apply-database.ts` loops over
  every function in `public` and runs `drop function %s cascade` before
  loading the definition files.
- Suggested fix: Delete the conditional. Migration `0023` changes only the
  `originals` table.

### R1-4: Rollback stops working after the first shred

- Severity: minor
- Category: correctness
- Finding: The rollback "fails if shredded rows exist". Every ordinary
  `destroy` request creates one, so it is unusable soon after go-live. The
  failure is disclosed and the database is not deployed, so this does not
  block.
- Evidence: Data model changes table, Rollback column. The old
  `originals_status` check requires `witness_id is not null` when destroyed.
- Suggested fix: Restore `originals_status` as `NOT VALID` in the down file.
  Existing rows then survive, and the old rule applies to new writes.

### R1-5: The reason for dropping decision 7(b) is backwards

- Severity: minor
- Category: compliance
- Finding: The plan calls 7(b) "a risk that exists only if roles are split".
  The runbook describes the case where the roles are combined, which is what
  step 24 will now do. Dropping it is still right: the sole operator must
  view documents as verifier anyway, so there is nothing left to decide.
  The CC6 line likewise says only that role checks are unchanged, while the
  runbook now gives one person all five roles.
- Evidence: `docs/runbooks/go-live.md` step 7: "A staff member who is both
  custodian and verifier can view a document while filing the original."
- Suggested fix: Correct the reason. Add one sentence to CC6: one operator
  holds all roles by design, and the custody log, audit log and admin sign-in
  alert are the controls relied on. Add no new control.

### R1-6: Keep the insider limit when editing plan 0001

- Severity: minor
- Category: security
- Finding: The later two-person rule shares a paragraph with an honest limit:
  one person holding every role "can still swap paper or tick boxes falsely".
  Deleting the paragraph would remove a true threat-model statement.
- Evidence: `docs/plans/0001-paperfulpost/plan.md`, "Insider limit, stated
  openly", ending "a two-person rule is later work."
- Suggested fix: Remove only that last clause, and "and separate roles" from
  the sentence before it.

## Compliance checklist coverage

- 1 Data classification: applies. Covered; one `internal` field is removed.
- 2 Security: applies. Covered. The four shred functions keep the custodian
  check, and the claim, legal-hold, reason and state checks each has today.
  A candidate, another tenant's user or an unauthenticated browser gains no
  route, read or write.
- 3 Privacy: applies lightly. Less staff data is stored; retention unchanged.
- 4 HR and employment law: no hiring decision or candidate ranking touched.
- 5 SOC2: applies. C1 holds: disposal is still logged with actor, role and
  time. No SOC2 criterion requires a disposal witness. CC6 wording: R1-5.
- 6 AI-specific: does not apply.

## Out of scope

- Receipt events still carry each entry's `actor` and `role`, so a reader can
  work out that one person did several steps. That is a record of fact, not a
  claim that two people take part.
- Checked and found to need no second person: claiming and handing on steps,
  split review, attestation, admin reopening for a correction, unmatched
  mail, and mailing a release.

## Verdict rationale

The plan removes the only gate found that requires a second staff member, and
removes it at the database rather than working around it. The remaining
checks are intact, and there is no cost or tenant-isolation effect. All six
findings are minor: missed wording, one test detail and small corrections
that can be made during execution.
