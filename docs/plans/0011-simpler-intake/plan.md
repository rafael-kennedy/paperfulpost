# Plan 0011: One role, one look, one pass per envelope

| Field | Value |
|---|---|
| Status | In ASR |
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
Customers still get the scan, the outcome, and which fields were blank. Public
API changes are small: one field result goes, and corrections lose their
reason code. No money cost. About 450k tokens. Main risk: a wide change to
intake code, on a product that is not deployed.

## Goals

- One staff role, `staff`, plus `admin`. An admin can do everything staff can.
- One claim carries an envelope from opening to its end.
- One answer per document, instead of one per page and one per field.
- A wrong answer is changed by giving the right one. The change is logged.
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
  envelope is released when it closes, goes to the unmatched list, or is
  put back by hand. `staff_intake_submit` goes. The one-open-claim rule stays:
  it stops two people working one envelope.
- **Split review goes.** The split already gives each request only its own
  pages, whoever owns them, so a person confirming it adds nothing.
- **One review per document.** `staff_review(intake, request, answer,
  blank_fields)` replaces the content check, field check, outcome and
  correction functions. Answers: `signed`, `blank_field` (with the positions
  that are blank), `content_mismatch`, `unreadable`, `refused`. A missing page
  is still found by the system. The console shows scan and original side by
  side, as now, with the answers underneath. The verdict sets each field's
  public result: `signed`, `blank` or `unclear`; null for a mismatch or a
  refusal. The public result `alternative_method` for a field goes: a mark or
  stamp is a signature. A request's status details do not change.
- **Changing an answer.** Calling `staff_review` again while holding the
  envelope records the new answer and the old one on the request's log and
  fires `signature_request.corrected`, as a correction does today. A request
  still waiting on its checks moves to the new verdict; a completed one keeps
  its status, as today. `staff_reopen_intake` lets any staff member take a
  finished envelope back; today an admin assigns it by staff ID.
- **Ink check.** `staff_attest(intake, request, outcome)` takes one finding.
  The checklist column goes.
- **Opening.** The form is the envelope image, the scan and an optional
  postmark date. The `pickups` table and its log chain go; the audit log
  already records each opening, closing and shredding.

Rejected: keeping the five roles and granting all to one person (every step
still checks and re-claims); dropping the side-by-side view (it costs nothing
to show and makes an edited page easy to see).

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Schema, migration, SQL functions, generators | Opus | Permissions and data migration | 120k |
| 2 | Worker code, routes, console screens, copy keys | Opus | Same session | 110k |
| 3 | Tests, API spec, SDKs, docs, runbook, plans 0001 and 0007 | Opus | Same session | 100k |
| 4 | ASR rounds (1 expected) | Opus | Touches permissions | 60k |
| 5 | Verification | Opus | Same trigger | 60k |
| | **Total** | | | 450k |

## Data model changes

| Change | Generator | Migration | Rollback |
|---|---|---|---|
| `pickups` dropped; `intakes.pickup_id`, `postmark_text`, `postage_kind`, `return_address_sealed` dropped | `generate-pickup.ts` deleted; `generate-intake.ts` loses the fields | `0024` | Recreates the table and nullable columns, empty |
| `intake_pages.crop_sha256`, `content_result`, `content_checked_by` dropped; `intake_pages_method` without the crop | `generate-intake.ts` | `0024` | Nullable columns back; old check `NOT VALID` |
| `attestations.checklist` dropped | `generate-attestation.ts` | `0024` | Column back with a default |
| `signature_fields_result` without `alternative_method` (existing rows become `signed`) | `generate-signature-field.ts` | `0024` | Old check back |
| `staff_roles.role` in `staff`, `admin`; other grants collapse to one `staff` grant per person | staff generator | `0024` | `staff` rows become `receiver`; the other roles are granted again by hand |

## Tests

All integration (vitest) unless noted. Tests of removed rules are deleted.

- One person with only `admin` takes an envelope from opening to shredded
  without claiming twice. Alarms if a role or claim gate comes back.
- A person with no role is refused every intake function (catalog test).
- An envelope with pages of two accounts splits at once, and each request's
  scan holds only its own pages. Alarms on a cross-customer leak.
- Each review answer leads to its public status and field results.
- Changing an answer cures a `requires_action` request, logs old and new, and
  fires `signature_request.corrected`.
- A closed envelope can be reopened and its answer changed.
- Migration up, down, up on a database with old-role rows.
- `staff-console.e2e.ts` (Playwright, smoke): the new screens end to end.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Review answer, blank field positions | `internal` | Owning account, staff | Staff | It is the log | 7 years |
| Return address as typed text | no longer collected | | | | |

Authorization is wider by design: any staff member may do any envelope step.
Admin functions still need `admin`. Staff still see a document only while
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

### Rebuttals

None yet.

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

None.

## Deviations

None yet.

## Token actuals

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
