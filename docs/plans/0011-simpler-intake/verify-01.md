# Verification 01: Plan 0011 One role, one look, one pass per envelope

| Field | Value |
|---|---|
| Plan | `docs/plans/0011-simpler-intake/plan.md` |
| Commits | `edb998d..f3f50af` (the later `df3b80b` only merges main) |
| Verifier | Claude Code subagent, Opus 5.6 |
| Date | 2026-12-29 |
| Verdict | FINDINGS: 2 majors, 5 minors |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Finding | One planned test is missing (V1-2) and one is partial (V1-4). 7 files rerun, 62 of 62 pass: migrations, intake, reviews, originals, staff functions, admin, retention. The other suites, lint, typecheck and Playwright are the author's results, not rerun |
| 2 | Security and privacy controls implemented | Pass | Every step checks role, then claim. `admin` holds `staff`, never the reverse. The split groups by request and account, and refuses a page set that changed. Reads and policies stay on the one bound request |
| 3 | Migration, rollback, generator changes | Pass | `0024` read both ways; its up, down, up test passes. Each table change has its generator change |
| 4 | Non-lint conventions | Pass | Stale wording only (V1-6) |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | None in the range. The policy file change that came with main carries its own approval |
| 6 | Deviations listed | Finding | V1-5 is not listed. The verification row and token actuals are still to be filled |
| 7 | `Plan:` trailers present | Pass | `f3f50af` and `df3b80b` both carry it |

Two throwaway probe tests, since deleted, gave the evidence for V1-1 and V1-3.

## Findings

### V1-1: A request can stick in `processing` / `received` for good

- Severity: major
- Finding: `app_intake_superseded` orders envelopes by when they were opened,
  but the split decides by when they were split. If the older one is split
  last, it moves the request to `received` and then may not answer for it. The
  later envelope cannot help either: its answer is now a correction, and a
  correction does not move a `received` request. Before this change the older
  envelope went to its check as normal.
- Evidence: `src/intake/intake-functions.sql:41`, used at `:63` and `:68`;
  `src/intake/intake-check-functions.sql:140` and the `moves` rule at `:169`.
  Probe: open A and put it back; open B with the same request, answer
  `unreadable`, file it; then claim, match and finish A. The request is
  `received`, A is at `file`, reviewing A gives `ERR_TRANSITION_INVALID`.
  Reopening B and answering `signed` returns 200 and the request stays
  `received`.
- Fix: order by when each envelope was split, not opened, so the last one
  split decides. Add this case as a test. The plan's words "opened later"
  change with it.

### V1-2: The planned 7-year deletion test of a reviewed request is missing

- Severity: major
- Finding: the plan lists "The 7-year deletion test holds a reviewed request".
  No test deletes a request that has an `intake_reviews` row. The code looks
  right by reading, but without that line the foreign key would block the
  deletion and nothing would alarm.
- Evidence: `src/deadlines/retention-rows.test.ts:143` uses a request
  advanced by the test helper, with no review. `intake_reviews` appears in tests
  only in `src/seed/generator-validity.test.ts:121`. The line at risk is in
  `app_request_delete_rows`, `src/deadlines/retention-functions.sql:480`.
- Fix: insert an intake, a page and a review for the request in that test.

### V1-3: An older envelope's paper cannot be shredded or filed once the later one's was shredded

- Severity: minor
- Finding: the plan says a superseded envelope's paper can be filed at once.
  That holds until the later envelope's paper is shredded or released. After
  that both buttons fail, so the older envelope stays on the work list and never
  closes. The check itself predates this plan.
- Evidence: `src/originals/originals-functions.sql:167` and `:207`. Probe:
  answer A `unreadable`, put it back, sign and shred B, claim A. The file sheet
  says `may_shred: true`; shred and file both give `ERR_TRANSITION_INVALID`.
- Fix: let the shred at the file step accept an original already destroyed or
  released, marking only this envelope's pages disposed.

### V1-4: "Staff is refused every admin function" is tested for most, not all

- Severity: minor
- Finding: no test calls revoke, clear subject, or the unmatched list, claim
  and send-back as `staff`. All of them do ask for `admin` in SQL.
- Evidence: `src/admin/admin.test.ts:40` and `:123`.
- Fix: one loop over those routes, or accept and list it.

### V1-5: Reopen takes fewer states than the plan says

- Severity: minor
- Finding: the plan keeps "the same states as today", which included an
  unclaimed `split` envelope. Reopen now takes only `completed` and
  `missing_page`. Nothing is lost, since a split one is claimed from the work
  list, but it is not in Deviations.
- Evidence: `src/intake/intake-check-functions.sql:221`.
- Fix: list it in Deviations.

### V1-6: Leftovers of the removed roles and checks

- Severity: minor
- Finding: `ERR_CHECKS_INCOMPLETE` is raised nowhere, yet stays in the public
  error codes and all three SDKs. The public API text still says "the attester's
  finding". Comments still name the verifier, custodian and attester.
- Evidence: `src/errors/errors-shared.ts:82` and `:170`;
  `src/requests/signature-request-schemas.ts:190`;
  `src/audit/audit-shared.ts:29` and `:32`;
  `src/requests/requests-contract.ts:136`;
  `src/requests/serialize-signature-request.ts:95`.
- Fix: remove the code, reword the rest, regenerate the SDKs.

### V1-7: The console offers an answer the database refuses

- Severity: minor
- Finding: an older envelope whose request a later one brought back shows the
  answer form open, with the documents, beside its file step. Saving gives
  `ERR_TRANSITION_INVALID`. Read from the code, not run in a browser.
- Evidence: `src/intake/review-step.tsx:70` opens the form on the request's
  status alone; `src/intake/intake-screen.tsx:39` shows the review at every
  step after the scan.
- Fix: open the form only while the envelope's step is `check`.
