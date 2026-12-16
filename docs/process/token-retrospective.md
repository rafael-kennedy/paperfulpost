# Token actuals and retrospectives

Tokens are a budget. We estimate, measure, and fix the process where it leaks.

## Recording actuals

When a plan's work is done, the orchestrator fills the plan's **Token
actuals** table per work unit, plus total. What is counted is defined in
[planning.md](planning.md): input (including cache writes) plus output is
compared with the estimate; cache reads go in their own column.

Sources, best first:

1. Usage reported by the harness or API for the sessions that did the work.
2. Billing or console usage for the time window, if sessions can be isolated.
3. An estimate from context sizes and turn counts, labeled `estimated`.

Never present an estimate as a measurement. If several units ran in one
session, record them as one combined row and say so. Include ASR and
verification rounds as their own rows.

## When a retrospective is required

Any unit, or the total, at **more than 1.5x** its estimate.

## Retrospective format

Written in the plan's **Retrospective** section from
[templates/retrospective.md](templates/retrospective.md). Short. It answers:

1. **Where did the tokens go?** Rough breakdown: reading code, reading docs,
   writing code, test runs and their output, ASR rounds, rework after failure,
   tool output noise.
2. **Why?** The root cause, not the symptom. "Tests were slow" is a symptom.
   "Each test spun up a new database because resetDBState was missing" is a
   cause.
3. **Was the estimate wrong, or the work?** If the estimate, propose a change
   to the calibration table in [planning.md](planning.md).
4. **What process change would have prevented it?** Concrete and checkable.
   Examples: a test-utils helper, a convention, a lint rule, a smaller default
   for tool output, a pattern file to copy, a different model tier.

## Acting on it

The plan is not `Done` until the follow-up exists:

- Changes to code, test-utils, lint config or templates that do not alter
  policy: the orchestrator writes the follow-up plan (status Draft is enough)
  and links it from the retrospective.
- Changes to policy (the folders listed in `AGENTS.md` rule 10):
  the orchestrator puts the proposal and its evidence to Rafael and links
  that message from the retrospective.

## Common leaks to check first

- Reading whole large files instead of the relevant range.
- Verbose test or build output pasted into context.
- Re-running full test suites when one file changed.
- Exploring the codebase because the plan did not name the files.
- ASR rounds spent on findings a template section would have prevented.
- Using a cheaper model that failed and retried more than once.
