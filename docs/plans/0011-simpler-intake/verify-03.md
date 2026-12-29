# Verification 03: Plan 0011 One role, one look, one pass per envelope

| Field | Value |
|---|---|
| Plan | `docs/plans/0011-simpler-intake/plan.md` |
| Commits | `b407616` only, the fixes for round 2 |
| Verifier | Claude Code subagent, Opus 5.6 |
| Date | 2026-12-29 |
| Verdict | PASS: 2 minors |

## Round 2 findings

| Finding | Result | Note |
|---|---|---|
| V2-1 held original only shreddable | Fixed | The new paper is filed with a new hold, and the shred is neither offered nor accepted. The sheet and both functions use the same rule. An older envelope still sees the shredded original |
| V2-2 answer locked by an older envelope | Fixed | The late envelope closes as duplicates and the answer stays changeable. Side effect: V3-1 |
| V2-3 message names another role | Fixed | Source and `docs/api/errors.md` |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | Intake and originals rerun: 5 files, 45 of 45. The full suite, lint and typecheck are the author's results |
| 2 | Security and privacy controls implemented | Pass | Claim, role and legal hold checks unchanged, by reading |
| 3 | Migration, rollback, generator changes | Pass | None needed in this commit |
| 4 | Non-lint conventions | Pass | |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | None |
| 6 | Deviations listed | Pass | Token actuals are still to be filled |
| 7 | `Plan:` trailers present | Pass | |

Split states: a request in `requires_action` is not re-marked; probed, the late
envelope is received, reviewed and completes. One in `awaiting_signer` cannot
have a split page elsewhere, since the split and the receipt share one
transaction and no status goes back to it, so it is received as before (by
reading). Probe tests are deleted.

## Findings

### V3-1: A complete envelope can be answered as missing a page

- Severity: minor
- Finding: the re-marking works page by page. If A is matched whole and put
  back, B is split with only some of the pages and not yet answered, and A is
  finished last, A keeps only the pages B lacked. A decides the request, so
  `signed` gives `missing_page` though A holds every page, and changing the
  answer does not cure it. Before this commit A completed. Matching A after B's
  split already gave this result, so only a rare order is new.
- Evidence: `src/intake/intake-functions.sql:440`. Probe: B without its last
  page, A whole, answer `signed` on A: `requires_action`, `missing_page`.
- Fix: re-mark only when every page A brought of the request is already
  elsewhere, or accept it and list it in Deviations.

### V3-2: Two shredded papers send `original.disposed` twice

- Severity: minor
- Finding: if both envelopes still hold paper when the request completes and the
  older is shredded first, shredding the later one replaces the row and records
  `original.destroyed` and `original.disposed` again. In the other order there is
  one event. Both papers can go and the request closes once.
- Evidence: `src/originals/originals-functions.sql:154` and `:230`. Probe: a
  `destroy` request, A `unreadable`, B `signed`, shred A then B: two events.
- Fix: none needed; list it in Deviations if left.
