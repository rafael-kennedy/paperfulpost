# Plan 0011: One role, one look, one pass per envelope

| Field | Value |
|---|---|
| Status | Done |
| Requested by | Rafael |
| Author | Claude Code, Opus 5.6 |
| Date | 2026-12-29 |
| ASR rounds | See ASR history |

## Request

Rafael, 2026-12-29, thread "Remove two-person process controls":

> Have you done other silly control things? The point is that this is a
> system for creating agentic friction and collecting wet signatures. It is
> not a notary, it is not supposed to be fully fraud proof. It creates the
> conditions to require a human to move and fold paper.

He was sent the list of cuts below, with the note that they go ahead. Signed
receipts and the hash chain under them are a separate decision, still with
him, and are untouched here.

## Executive summary

Handling one returned envelope takes five staff roles, repeated claims, a
trip log, a verdict on every page and every signature, and a formal
correction procedure. This plan cuts it to: open the envelope, look at each
document once, say "all signed" or pick the problem, then file or shred.
Customers still get the scan, the outcome, and which fields were blank. The
public event timeline gets simpler: one "reviewed" entry per document in place
of one per page and field, and two role names in place of five. The field result `alternative_method` goes, and
`unreadable` marks every field on the envelope's pages `unclear`. No money cost.
About 950k tokens, much of it the review passes. Main risk: a wide change to
intake code, on a product that is not deployed.

## Goals

- One staff role, `staff`, plus `admin`. An admin can do everything staff can.
- One claim carries an envelope from opening to its end.
- One answer per document, instead of one per page and one per field.
- A wrong answer is changed by giving the right one, with the change logged. A
  request already completed, or waiting on a missing page, keeps its status, as
  today: the customer has been told.
- No pickup log, no postmark plant, postage kind or return address to key,
  no stored hash of a QR crop, no four-point ink checklist.

## Non-goals

- Signed receipts, addenda, and the custody hash chain of a request. Rafael's
  decision is open. This plan must work with either answer.
- Encryption, sign-in, retention, legal hold, the audit log, the QR match and
  its server-side decode (the server must read the code anyway to look it up).
- Unmatched-mail search. Names are stored as HMACs, so an exact match is what
  the data allows.
- Public marketing words. He kept "trained staff member".

## Approach

Think of a mail desk with one clerk. The clerk opens an envelope, scans it,
looks at the pages, answers one question per document, and puts the paper in a
sleeve or the shredder. The software keeps that order and writes down who did
it. It no longer asks the clerk to prove each step.

- **Roles.** `STAFF_ROLES` becomes `staff`, `admin`. `app_staff_has_role` and
  `app_require_staff_role` treat `admin` as holding `staff`, so a sole
  operator needs one grant. Every step function asks for `staff`.
- **Claims.** Finishing a scan and closing a split keep the claim. The
  envelope is released when it closes, goes to the unmatched list, or is put
  back by hand. The one-open-claim rule stays: it stops two people working one
  envelope.
- **Closing.** `staff_intake_submit` goes. `staff_intake_split_close` and
  `staff_release_intake` call `app_intake_close_if_done`, as filing and
  shredding do. So an envelope of only test or duplicate pages closes at its
  split, and a reopened one whose paper is already gone closes when it is put
  back. A review does not close it, so one can change several answers.
- **Split review goes.** The split already gives each request only its own
  pages, whoever owns them, so a person confirming it adds nothing.
  `staff_intake_finish_scan` may be called again while the envelope is scanned
  but not split, so a failed split is retried with the same button. It answers
  `closed` when the split left nothing to do, and the console says so instead of
  reading the envelope again. The
  separate split route goes.
- **One review per document.** `staff_review(intake, request, answer,
  blank_fields)` replaces the content check, field check, outcome and
  correction functions. The current answer is stored in a new table,
  `intake_reviews`, one row per envelope and request. The console shows scan
  and original side by side, as now. The clerk picks an answer and then
  presses Save, so no single click completes a request.

  | Answer | Page missing | Request goes to | Field results on these pages |
  |---|---|---|---|
  | `signed` | no | `completed` / `signed`, or `attesting` if ordered | all `signed` |
  | `signed` | yes | `requires_action` / `missing_page` | all `signed` |
  | `blank_field` | no | `requires_action` / `blank_field` | listed ones `blank`, others `signed` |
  | `unreadable` | no | `requires_action` / `unreadable` | all `unclear` |
  | `content_mismatch` | no | `requires_action` / `content_mismatch` | null |
  | those three | yes | `requires_action` / `missing_page` | as above |
  | `refused` | either | `completed` / `refused` | null |

  `blank_fields` must be a non-empty list of positions on pages this envelope
  brought with `blank_field`, and absent otherwise; else `ERR_INVALID_REQUEST`.
  The field result `alternative_method` goes: a mark or stamp is a signature.
  The ink finding of the same name stays.
- **Changing an answer.** Calling `staff_review` again while holding the
  envelope replaces the stored answer, logs a `correction` with old and new,
  and fires `signature_request.corrected`. The same answer with the same
  `blank_fields` again changes nothing and fires nothing; a different list is a
  change. A request in `requires_action` with
  `blank_field`, `unreadable` or `content_mismatch`, or in `attesting`, moves to
  the new verdict. One in `missing_page` or `completed` keeps its status, as
  today. Refused with
  `ERR_TRANSITION_INVALID` when an envelope split later brought a page of the
  same request that is neither a duplicate nor a test page. One SQL
  predicate, `app_intake_superseded`, decides this for the review, the ink check
  and the older envelope's next step, so its paper can be filed at once. A first
  answer needs the request in `processing` / `received`; a canceled or expired
  request takes none.
- **Reopening.** `staff_reopen_intake(intake)` stays for `admin`, for the same
  states as today, and assigns the envelope to the admin who asks instead of a
  staff ID they type. The audit entry and the one-open-claim check stay. The
  admin finds it by ID on the screen that has the form today.
- **Ink check.** `staff_attest(intake, request, outcome)` takes one finding.
  The checklist column goes. The finding is final, as today; it is also picked
  and then saved.
- **Opening.** The form is the envelope image, the scan and an optional
  postmark date. The `pickups` table goes and nothing is written to the
  pickup chain any more. The audit log keeps each opening and closing;
  filing and shredding stay on the request's log. The stored hashes of the raw
  upload and envelope image go with the chain; each request's scan keeps its
  own.
- **Public timeline.** `content.checked` and `field.checked` become
  `request.reviewed`, with `answer` and `blank_fields`. `role` is `staff` or
  `admin`. A `correction` holds `corrects_seq` (the log entry of the previous
  answer, kept on `intake_reviews`), `value` and `previous`, each `{answer, blank_fields}`; `field` and
  `reason` go. `attestation.recorded` loses its checklist. There is no
  production data, so no reader for old entries is kept. This touches
  `read-custody-timeline.ts`, `receipts-routes.ts`, `custody-timeline.tsx` and
  its copy key, and the receipt guide.
- **Console.** Admin screens show for `admin`; every other screen shows for
  anyone with a role.

Rejected: keeping the five roles and granting all to one person (every step
still checks and re-claims); dropping the side-by-side view (it costs nothing
to show and makes an edited page easy to see).

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Schema, migration, SQL functions, generators | Opus | Permissions and data migration | 120k |
| 2 | Worker code, routes, console screens, copy keys | Opus | Same session | 110k |
| 3 | Tests, API spec, SDKs, docs, runbook, plans 0001 and 0007 | Opus | Same session | 100k |
| 4 | ASR rounds (3 run) | Opus | Touches permissions | 450k |
| 5 | Verification | Opus | Same trigger | 170k |
| | **Total** | | | 950k |

## Data model changes

| Change | Generator | Migration | Rollback |
|---|---|---|---|
| `pickups` dropped; `intakes.pickup_id`, `postmark_text`, `postage_kind`, `return_address_sealed` dropped | `generate-pickup.ts` deleted; `generate-intake.ts` loses the fields | `0024` | Recreates the table and nullable columns, empty |
| `intake_pages.crop_sha256`, `content_result`, `content_checked_by` dropped; `intake_pages_method` without the crop | `generate-intake.ts` | `0024` | Nullable columns back; old check `NOT VALID` |
| `intake_reviews` added: `intake_id`, `request_id` (key), `answer`, `blank_fields`, `custody_seq`, `reviewed_by`, `reviewed_at`; all `internal` | `generate-intake-review.ts` | `0024` | Table dropped |
| `attestations.checklist` dropped | `generate-attestation.ts` | `0024` | Column back with a default |
| `signature_fields_result` without `alternative_method` (existing rows become `signed`) | `generate-signature-field.ts` | `0024` | Old check back |
| `staff_roles.role` in `staff`, `admin`. A person with at least one active grant of the four old roles gets one active `staff` row, dated from the earliest. All rows of the old roles, revoked ones too, are deleted; the audit log keeps the history. `admin` rows are untouched | staff generator and local seed | `0024` | `staff` rows become `receiver`; the other roles are granted again by hand |

`src/deadlines/retention-functions.sql` loses the return-address clock. The
image, upload and custody clocks do not change. `app_request_delete_rows`
deletes the request's `intake_reviews` rows.

## Tests

All integration (vitest) unless noted. Tests of removed rules are deleted.

- One person with only `admin` takes an envelope from opening to shredded
  without claiming twice. Alarms if a role or claim gate comes back.
- A person with no role is refused every intake function.
- A person with only `staff` is refused every function that needs `admin`, and
  cannot mail a release under legal hold. Alarms if the "admin holds staff"
  rule ever works backwards.
- The claim, frozen-account and request-reach tests are ported, not deleted.
- An envelope of only test pages closes at its split. A reopened envelope with
  no paper left closes when put back.
- A failed split succeeds on a second finish.
- An envelope with pages of two accounts splits at once, and each request's
  scan holds only its own pages. Alarms on a cross-customer leak.
- Invalid `blank_fields` (empty, a page not brought, with another answer) are
  refused. A canceled request takes no review (ported). Finish answers `closed`
  when nothing is left.
- The 7-year deletion test holds a reviewed request.
- Correcting which field is blank is a change and fires the event.
- Each row of the answer table leads to its status and field results; the same
  answer twice fires no event; an older envelope is refused.
- Changing an answer cures a `requires_action` request, logs old and new, and
  fires `signature_request.corrected`.
- A closed envelope can be reopened and its answer changed.
- Migration up, down, up on a database holding a person with several roles
  granted at one instant and a person whose roles are all revoked, who must end
  with none.
- `staff-console.e2e.ts` (Playwright, smoke): the new screens end to end, as an
  admin-only user.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Review answer, blank field positions | `internal` | Owning account, staff | Staff | On the request's log | 7 years |
| Return address as typed text | no longer collected | | | | |

Authorization is wider by design: any staff member may do any envelope step.
Admin functions still need `admin`, reopening a finished envelope included. Staff still see a document only while
holding its envelope, and each view is still audited. Tenant isolation is
unchanged: the split groups pages by request and account. No new input beyond
the answer code and an integer list, both checked in the database. No secret or
external call.

## Compliance impact

- CC6: access still needs a granted role, and grants are still logged.
- Data minimization improves: the signer's return address is no longer typed
  into the database.

## Cost impact

- Idle cost: $0.
- Marginal cost per use: none; fewer staff minutes per envelope.

## Open decisions for Rafael

None in this plan. The signed receipts are asked separately and gate nothing
here.

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | CHANGES REQUIRED, 1 blocker, 6 majors, 5 minors; all folded in |
| 2 | [asr-02.md](asr-02.md) | CHANGES REQUIRED, 2 majors, 3 minors; all folded in |
| 3 | [asr-03.md](asr-03.md) | APPROVED, 4 minors, folded in |

### Rebuttals

None yet.

## Verification

| Round | File | Verdict |
|---|---|---|
| 1 | [verify-01.md](verify-01.md) | FINDINGS, 2 majors, 5 minors; all fixed |
| 2 | [verify-02.md](verify-02.md) | FINDINGS, 1 major, 2 minors; all fixed |
| 3 | [verify-03.md](verify-03.md) | PASS, 2 minors, in Deviations |

## Concerns

None.

## Deviations

- ASR round 2 was written by the round 1 reviewer, not a new one. Round 3 uses a
  new reviewer.
- An older envelope is one split earlier, not opened earlier, as first written.
- Reopening takes a finished envelope only. An unclaimed split one is claimed
  from the work list, so it needs no reopening.
- Paper left in an older envelope after the original was shredded or released
  can be shredded; it could not before this plan. New paper that arrives after
  that is filed as a new original.
- A page another envelope was split with since the scan was matched becomes a
  duplicate at the split.
- Left as is (V3-1): a whole envelope matched, put back, and split only after a
  partial one keeps just the pages the partial one lacked, so it reads as
  `missing_page`. Matching it after the partial one already did that.
- Left as is (V3-2): two envelopes holding paper of one `destroy` request send
  `original.disposed` once each when the older is shredded first.
- Round 3 ran on a commit whose full test run had one failure, a down
  migration blocked by a new function's row type. Fixed right after by a
  function with no row type; same rule, no other change.

## Token actuals

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| 1 to 3 | Schema, code, tests, docs | 330k | about 400k | not measured | 1.2 | estimated, one session |
| 4 | ASR, 3 rounds | 450k | about 450k | not measured | 1.0 | estimated |
| 5 | Verification, 3 rounds | 170k | 482k | included | 2.8 | harness subagent totals (242k, 136k, 103k) |
| | **Total** | 950k | about 1.33M | | 1.4 | |

## Retrospective

Unit 5 ran at 2.8x.

1. **Where:** three rounds where one was estimated.
2. **Why:** the paper of a request with two envelopes had no written rule for
   which envelope owns it once the first original is gone. Each fix met the next
   untested order of events.
3. **Estimate or work:** both. One round was optimistic for a claims change.
4. **Prevention:** a plan that changes envelope order lists the two-envelope
   sequences as a table of tests, before the build. The two now in
   `intake-checks.test.ts` and one in `originals.test.ts` are the starting set.
