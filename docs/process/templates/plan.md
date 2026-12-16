# Plan NNNN: Title

| Field | Value |
|---|---|
| Status | Draft / In ASR / Approved / Executing / Done / Abandoned |
| Requested by | |
| Author | Agent and model |
| Date | YYYY-MM-DD |
| ASR rounds | See ASR history |

## Request

The requester's words, verbatim, or a link to a committed file holding them.
The ASR checks the plan against this, not only against the goals below.

## Executive summary

At most 150 words, plain language. What changes for users, the token
estimate, any money cost, what risk it carries.

## Goals

## Non-goals

## Approach

Layman explanation first, then engineering detail. Name alternatives you
rejected and why, in one line each.

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | | Sonnet | | |
| n | ASR rounds (expected count) | | | |
| | **Total** | | | |

## Data model changes

Each table or field added, changed or removed. For each: the generator change
that pairs with it (see `docs/process/generators.md`), and the migration and
rollback.

## Tests

Each planned test and the breakage it alarms on. One line each. Say which are
integration (vitest) and which, if any, are Playwright, and which Playwright
category (smoke, critical, screenshot).

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|

Plus: authn/authz changes, new inputs and how they are validated, new external
calls, secrets touched, tenant isolation.

## Compliance impact

Which items in `docs/process/compliance-checklist.md` apply and how the plan
meets them. "None apply" needs a reason.

## Cost impact

- Idle cost: must be $0, or cite Rafael's approval.
- Marginal cost per use, and any cap or alert.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| | | blocking / default-proceeds | | | |

## ASR history

| Round | File | Verdict |
|---|---|---|

### Rebuttals

_Per finding ID, for blockers and majors not fixed. A reason, not just disagreement._

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

_Concern entries (`docs/concerns/`) raised during this plan. Mark those not yet
reviewed. Filled before `Done`._

## Deviations

_Filled during execution._

## Token actuals

_Appended after completion._

Estimate and ratio use input (incl. cache writes) plus output. Cache reads are
recorded separately. See `docs/process/planning.md`.

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|

## Retrospective

_Required if any ratio exceeds 1.5. See `docs/process/token-retrospective.md`._
