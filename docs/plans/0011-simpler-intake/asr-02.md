# ASR 02: Plan 0011 One role, one look, one pass per envelope

| Field | Value |
|---|---|
| Plan | `docs/plans/0011-simpler-intake/plan.md` at commit `c1f03c8` |
| Reviewer | Claude Code, Opus 5.6 (the round 1 reviewer's session, continued; see Out of scope) |
| Date | 2026-12-29 |
| Verdict | CHANGES REQUIRED |

Findings come from reading the plan and the code. No code was run.

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | Closing now happens at the split and on release, and both cases have tests. An edge case is in R2-3. |
| R1-2 | Resolved | `intake_reviews` stores the answer, and the answer table covers a missing page. The new table raises R2-1 and R2-2. |
| R1-3 | Resolved | The goal now says a completed request keeps its outcome. Pick, then Save, replaces the single click. |
| R1-4 | Resolved | Reopening stays with `admin`, and a review from an older envelope is refused. "Later" needs a definition (R2-3). |
| R1-5 | Resolved | The migration covers grants made at one instant and revoked grants, and tests both. |
| R1-6 | Resolved | Public timeline changes are listed and the files named. The new correction shape has a gap (R2-2). |
| R1-7 | Resolved | A `staff`-only refusal test is added, and the claim tests are ported. |
| R1-8 | Resolved | 300k for two ASR rounds and 170k for verification. The rows add up to 800k. |
| R1-9 | Resolved | The retention file is named, and the clocks that stay are listed. |
| R1-10 | Resolved | The audit log claim is corrected, and the loss of the upload hashes is stated. |
| R1-11 | Resolved | A second finish retries the split, with a test. |
| R1-12 | Resolved | Only admin screens are gated, and the Playwright test runs as an admin-only user. |

## Findings

### R2-1: The 7-year delete does not know about `intake_reviews`

- Severity: major
- Category: compliance
- Finding: `app_request_delete_rows` lists every child table of a request by
  hand and then deletes the request. The new table holds a `request_id`, and
  the plan does not add it to that list. If the column has a foreign key, as in
  `intake_pages` and `attestations`, the delete fails for every reviewed
  request. The function loops over all due requests in one call, so one failure
  stops the whole batch. Without a foreign key, the review rows stay forever,
  against the plan's own "7 years". The existing test would not notice: it
  completes its request through the test helper, with no envelope and no
  review.
- Evidence: Plan: "`src/deadlines/retention-functions.sql` loses the
  return-address clock. The image, upload and custody clocks do not change."
  `app_request_delete_rows` in that file ends with `delete from intake_pages`
  and `delete from requests`. `src/deadlines/retention-rows.test.ts` line 143
  uses `/v1/test_helpers/signature_requests/${id}/advance`.
- Suggested fix: Add the delete to `app_request_delete_rows`, state the foreign
  keys of `intake_reviews`, and add a review row to the 7-year test.

### R2-2: Changing which fields are blank is not handled

- Severity: major
- Category: correctness
- Finding: A clerk who marks field 2 blank when it was field 3 gives the same
  answer, `blank_field`, with a different list. The plan says "The same answer
  again changes nothing and fires nothing". Read literally, that ignores the
  fix, and the customer keeps being told the wrong field is blank. If the list
  does count as a change, the public `correction` still cannot show it: it
  holds only `corrects_seq`, `value` and `previous`, so it would read
  "blank_field, was blank_field". Today a correction names the field's
  position.
- Evidence: Plan, Changing an answer: "The same answer again changes nothing
  and fires nothing." Public timeline: "A `correction` holds `corrects_seq`
  ..., `value` and `previous`; `field` and `reason` go."
- Suggested fix: Define "same" as the same answer and the same set of
  positions. Put the old and new `blank_fields` in the correction entry. Add
  this case to the tests.

### R2-3: "A later envelope" is not defined, and the older one can stall

- Severity: minor
- Category: correctness
- Finding: The refusal rule needs an order and a page kind. Two gaps:
  1. An envelope that brought only duplicates of the request is never reviewed,
     so it should not block a change to the envelope that was. The plan's
     wording, "brought pages of the same request", includes it.
  2. While a later envelope's request is `received` or `attesting`, the older
     envelope's own step also becomes `check` or `attest`, because
     `app_intake_next_step` reads the request's status. The older one then
     cannot be reviewed (refused), filed, or closed when put back
     (`app_intake_close_if_done` needs step `file`). It recovers once the later
     one is decided, but someone must claim it and put it back again.
- Evidence: Plan: "Refused when a later envelope brought pages of the same
  request." `app_intake_next_step`, `check` and `attest` branches.
- Suggested fix: Define later by split order, counting only pages that are
  neither duplicates nor test pages. Have `app_intake_next_step` ask for a
  check or an attestation only on the latest such envelope.

### R2-4: The goal and the `missing_page` rule disagree

- Severity: minor
- Category: correctness
- Finding: The goal names one exception, a completed request. The approach
  adds a second: a request in `missing_page` keeps its status. So a clerk who
  saves `signed` on a refused document with a page missing cannot correct it to
  `refused`, although the answer table says `refused` completes the request
  "either" way.
- Evidence: Plan, Goals: "A request already completed keeps its outcome".
  Changing an answer: "One in `missing_page` or `completed` keeps its status".
- Suggested fix: Let a change to `refused` complete a request in
  `missing_page`. The lifecycle already allows `requires_action` to
  `completed`. Otherwise name the exception in the goal.

### R2-5: Finishing a scan can now close the envelope, and the console is not told

- Severity: minor
- Category: correctness
- Finding: An envelope of only test pages closes at its split, which releases
  the claim. Finish still answers `split`. A console that keeps the claim will
  then read the envelope to show the next step and get
  `ERR_STAFF_CLAIM_REQUIRED`, so a normal end looks like an error.
- Evidence: Plan, Closing: "an envelope of only test or duplicate pages closes
  at its split". `staff_intake_read` calls `app_intake_claimed`, which refuses
  a closed envelope. `SCAN_OUTCOMES` in `src/intake/match-intake.ts` has no
  closed value.
- Suggested fix: Have finish answer that the envelope closed, and check that
  answer in the test-pages test.

## Compliance checklist coverage

- 1 Data classification: applies. Covered: the new table's columns are all
  `internal`.
- 2 Security: applies. Covered. Reopening and admin work need `admin`, with a
  refusal test for `staff`. The default policies give the new table no access
  for any request role.
- 3 Privacy: applies. Less data is collected. Deletion of the new table's rows
  is missing (R2-1). Its Retention cell still says "It is the log", which
  predates the table.
- 4 HR and employment law: applies lightly. No scoring or ranking.
- 5 SOC2 evidence: applies. Covered for CC6.
- 6 AI-specific: does not apply. No LLM call.

Cost: idle cost stays $0, with no new paid path. Model tiers are unchanged and
fit.

## Out of scope

- `docs/process/asr.md` asks for a new reviewer with fresh context each round.
  This round was sent to the round 1 session. The orchestrator should record
  that as a deviation, or use a new agent for round 3.

## Verdict rationale

All 12 round 1 findings are resolved, and no blocker is open. Two majors remain,
both introduced by the revision: the new table breaks or escapes the 7-year
delete, and a corrected list of blank fields is ignored or cannot be shown.
Each needs only a sentence or two in the plan and one test case.
