# ASR 03: Plan 0011 One role, one look, one pass per envelope

| Field | Value |
|---|---|
| Plan | `docs/plans/0011-simpler-intake/plan.md` at commit `2bc0946` |
| Reviewer | Claude Code, Opus 5.6 (new agent, fresh context; did not write the plan or rounds 1 and 2) |
| Date | 2026-12-29 |
| Verdict | APPROVED |

Findings come from reading the plan and the code. No code or test was run.

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | `staff_intake_split_close` and `staff_release_intake` close a finished envelope. Traced through `app_intake_close_if_done`: test-only and duplicate-only envelopes have no paper pages, and a reopened one has none left undisposed. Both have tests. |
| R1-2 | Resolved | `intake_reviews` holds the answer. The table gives status and field results for each answer. |
| R1-3 | Resolved | The goal names both statuses that do not move. Pick, then Save. |
| R1-4 | Resolved | Reopening needs `admin`. An older envelope is refused. |
| R1-5 | Resolved | Active, revoked and same-instant grants are specified and tested. |
| R1-6 | Resolved | Timeline changes and files are listed. The summary leaves out one public change (R3-4). |
| R1-7 | Resolved | The `staff`-only refusal test and the ported claim tests are listed. |
| R2-1 | Resolved | `app_request_delete_rows` deletes the rows, and the 7-year test holds a reviewed request. No code path deletes `intakes` rows, so a foreign key on `intake_id` is safe. |
| R2-2 | Resolved | "Same" includes `blank_fields`, the correction carries both lists, and there is a test. |
| R2-3 (minor) | Mostly resolved | "Later" is defined and duplicates are excluded. The two rules built on it still differ (R3-1). |
| R2-4 (minor) | Resolved | The goal now names the missing page case. |
| R2-5 (minor) | Resolved | Finish answers `closed`, and the console says so. No test checks that answer (R3-3). |

## Findings

### R3-1: The refusal rule and the next-step rule use different tests for "a later envelope"

- Severity: minor
- Category: correctness
- Finding: A review is refused as soon as a later envelope has brought a page,
  which happens at matching, before that envelope is split. The next-step rule
  skips a request only when a later envelope "is being checked for" it, which
  reads as after the split. Between the two, the older envelope's step is
  `check`, its review is refused, and its paper cannot be filed.

  Example: A is opened and matched, then put back. B, opened later, matches the
  same page, which is not a duplicate because A has no derived scan yet. A is
  then split and its request becomes `received`. A is stuck until B is split, or
  until B's 90-day clock drops its matches if B is abandoned.

  The plan also gives the refusal only for `staff_review`. `staff_attest` checks
  the step for the whole envelope, not for the one request. An older envelope
  with another request at `attesting` could therefore record the ink finding
  from the wrong paper and set its own scan as the result. The code allows this
  today, but the plan is defining the rule now.
- Evidence: Plan, Changing an answer: "Refused with `ERR_TRANSITION_INVALID`
  when an envelope opened later brought a page of the same request" and "The
  older envelope's next step ignores a request that a later one is being checked
  for". `app_intake_record_page` marks a duplicate only when an earlier page has
  `derived_scan_file_id is not null`. `staff_attest` calls
  `app_intake_require_step(v_intake, 'attest')` and returns
  `v_checked.scan_file_id` from the calling envelope.
- Suggested fix: Use one SQL predicate, "the latest envelope that brought a
  non-duplicate, non-test page of this request", in `staff_review`,
  `staff_attest`, and both the `check` and `attest` branches of
  `app_intake_next_step`.

### R3-2: What a request must be in for a first answer is not stated

- Severity: minor
- Category: correctness
- Finding: One function now gives first answers and changes. Today they are
  separate, and the first requires `processing` / `received`. The plan lists
  what a change does in `requires_action`, `attesting` and `completed`, but not
  what happens when there is no stored answer and the request is not `received`,
  or when an answer changes on a `canceled` or `expired` request. The first case
  happens when a request is canceled between matching and the split. The existing
  test for it, "refuses the outcome of a canceled request, writing nothing", is
  not on the ported list and could be deleted with the outcome function.
- Evidence: Plan, Changing an answer, and Tests: "The claim, frozen-account and
  request-reach tests are ported". `app_intake_checking` raises
  `ERR_TRANSITION_INVALID` unless the request is received.
  `src/intake/intake.test.ts` line 100.
- Suggested fix: State that a first answer needs `processing` / `received`, else
  `ERR_TRANSITION_INVALID`. Say that `canceled` and `expired` keep their status
  like `completed`. Add the canceled-request test to the ported list.

### R3-3: Two stated behaviors have no test

- Severity: minor
- Category: testing
- Finding: The `blank_fields` rules are the only new input check in the plan,
  and no test sends a bad list. A position on a page this envelope did not bring
  would write a public result for a page nobody looked at. Also, the test-pages
  test checks that the envelope closes, but not that finish answers `closed`,
  which is what R2-5 asked for.
- Evidence: Plan: "`blank_fields` must be a non-empty list of positions on pages
  this envelope brought with `blank_field`, and absent otherwise; else
  `ERR_INVALID_REQUEST`." The Tests section has no line for it. "An envelope of
  only test pages closes at its split."
- Suggested fix: Add one test that sends an empty list, a position on a page not
  brought, and a list with `signed`, and checks that nothing is written. Assert
  the `closed` answer in the test-pages test.

### R3-4: Three lines are out of date or incomplete

- Severity: minor
- Category: estimate
- Finding:
  1. The ASR row still expects two rounds at 300k. This is round 3, so at the
     plan's own 150k a round it is about 450k, exactly the 1.5x limit.
  2. The security table says the review answer's log column is "It is the log".
     The answer now lives in `intake_reviews` and is also logged. Round 2 noted
     this.
  3. The executive summary tells Rafael about the timeline, but not that the
     public field result `alternative_method` goes, or that `unreadable` now
     marks every field on the envelope's pages `unclear`.
- Evidence: Plan, Work units row 4: "ASR rounds (2 expected) ... 300k".
  Security table, row 1. Executive summary: "one 'reviewed' entry per document
  in place of one per page and field, and two role names in place of five."
- Suggested fix: Set the row to three rounds and update the total in both
  places. Correct the table cell. Add one short sentence to the summary.

## Compliance checklist coverage

- 1 Data classification: applies. Covered. All `intake_reviews` columns are
  `internal`.
- 2 Security: applies. Covered.
  - Unauthenticated browser: no new public route. The console stays behind
    Cloudflare Access and a granted role.
  - Another tenant's account: no new read. The split groups pages by request,
    account and mode in `app_intake_split_groups`, and a test holds that. The
    timeline is still read under the caller's account.
  - Signer or candidate: no new input.
  - Staff: wider by design. `admin` stays separate, with a refusal test.
    Documents still need the claim, and each view is audited.
- 3 Privacy: applies. Covered. Less data is collected, and the new rows are
  deleted at 7 years.
- 4 HR and employment law: applies lightly. No scoring or ranking. A mark or
  stamp counts as a signature and no longer singles out the signer in the field
  results.
- 5 SOC2 evidence: applies. Covered for CC6. The audit log keeps grants,
  openings, closings and reopenings.
- 6 AI-specific: does not apply. No LLM call.

Cost: idle cost stays $0. One answer or change triggers a small, fixed number of
events. Model tiers: Opus fits permissions and a data migration.

## Out of scope

- The correction shape and field result values are part of the generated SDKs,
  and the Python and Rust models require `field` and `reason`. On 2026-12-29 npm
  and PyPI both answered 404 for `paperfulpost`, so nothing published breaks.
  Merge this before the first publish of 0.1.0, or it needs a new version.
- If two envelopes hold the same page and the later one's paper is shredded
  first, the older one's paper can be neither filed nor shredded at its file
  step, because `originals.status` is no longer `held`. This is today's behavior.

## Verdict rationale

Every blocker and major from rounds 1 and 2 is resolved in the plan text and
holds against the code. The plan delivers the cuts Rafael asked for and leaves
signed receipts to his separate decision. The four open findings are minor: each
needs a sentence or a test line, and none lets one customer reach another's data,
loses data or strands an envelope for good.
