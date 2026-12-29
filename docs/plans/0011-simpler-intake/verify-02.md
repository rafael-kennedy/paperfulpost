# Verification 02: Plan 0011 One role, one look, one pass per envelope

| Field | Value |
|---|---|
| Plan | `docs/plans/0011-simpler-intake/plan.md` |
| Commits | `2cc43b8` only, the fixes for round 1 |
| Verifier | Claude Code subagent, Opus 5.6 |
| Date | 2026-12-29 |
| Verdict | FINDINGS: 1 major, 2 minors |

## Round 1 findings

| Finding | Result | Note |
|---|---|---|
| V1-1 stuck request | Fixed | Order is by scan submission, reset on a retry. The new test covers the reported case. A side effect is V2-2 |
| V1-2 7-year test | Fixed | The test holds an intake, a page and a review, and expects all gone |
| V1-3 older paper | Fixed for older envelopes | It also opens the shredder to the deciding envelope: V2-1. Probed: refused while a release is confirmed but not mailed, refused under legal hold, allowed once mailed and not held |
| V1-4 wrong-role tests | Fixed | Revoke, clear subject, unmatched list, claim and send-back |
| V1-5 reopen states | Fixed | In Deviations |
| V1-6 leftovers | Mostly fixed | One message left: V2-3 |
| V1-7 answer form | Fixed | By reading, not run in a browser |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | Intake, originals, admin and row retention rerun: 7 files, 59 of 59. Lint, typecheck and the other suites are the author's results |
| 2 | Security and privacy controls implemented | Finding | V2-1. Legal hold and role checks hold |
| 3 | Migration, rollback, generator changes | Pass | None needed in this commit |
| 4 | Non-lint conventions | Pass | |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | None |
| 6 | Deviations listed | Pass | Token actuals are still to be filled |
| 7 | `Plan:` trailers present | Pass | |

Throwaway probe tests, since deleted, gave the evidence for V2-1 and V2-2.

## Findings

### V2-1: A signed original the customer asked to hold can only be shredded

- Severity: major
- Finding: the new shred branch asks only whether an earlier original is gone,
  not whether this envelope is the older one. If a problem return was filed,
  its hold ran out and it was shredded, and the signer then sends a good one,
  the good one cannot be filed and the console offers only Shred. Before this
  commit both were refused, so the paper was stuck but not lost.
- Evidence: `src/originals/originals-functions.sql:119` and `:209`; the file
  refusal is at `:167`. Probe: hold of 30 days, `expires_in_days` 180. Answer A
  `unreadable`, file it, wait 31 days, shred it from the shred list. Scan B,
  answer `signed`: the request is `completed` with disposition `hold`. The sheet
  says `may_shred: true`, file gives `ERR_TRANSITION_INVALID`, shred succeeds.
- Fix: when the earlier original is gone but the request is completed, not yet
  closed and asked for a hold, let `staff_original_file` file this paper with a
  new `hold_until`, and do not offer the shred. Add this case as a test.

### V2-2: An answer cannot be changed once an already matched older envelope is split

- Severity: minor
- Finding: if A was matched and put back, B was then answered, and A is finished
  last, A now counts as the later one. B's answer can no longer be changed, and
  A takes no first answer because the request is past `received`. With an ink
  check, A does that check without a review of its own. Nothing gets stuck: the
  request completes and both papers can go. Before this commit B could still be
  changed. The console also still offers "change answer" on A, which is refused.
- Evidence: `src/intake/intake-functions.sql:46`;
  `src/intake/intake-check-functions.sql:140`. Probe: both reviews give
  `ERR_TRANSITION_INVALID`, with and without the ink check.
- Fix: at the split, mark A's pages as duplicates when the request no longer
  takes a return, or accept it and list it in Deviations.

### V2-3: One message still speaks of another role

- Severity: minor
- Finding: the text of `staff_claim_refused` says "its next step needs another
  role". Only its code comment was corrected.
- Evidence: `src/errors/errors-shared.ts:165`, and `docs/api/errors.md`.
- Fix: drop that clause.
