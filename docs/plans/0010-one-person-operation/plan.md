# Plan 0010: One person can run everything

| Field | Value |
|---|---|
| Status | Done |
| Requested by | Rafael |
| Author | Claude Code, Opus 5.6 |
| Date | 2026-12-29 |
| ASR rounds | See ASR history |

## Request

Rafael, 2026-12-29, thread "Remove two-person process controls":

> I also want you to check about things like process controls. I don't want
> to advertise 2 people doing things, or build gates that require that, or
> any similar shenanigans that you may have come up with.

## Executive summary

Rafael runs paperfulpost alone. Today the staff console refuses to shred any
paper unless a second staff member is named as witness, so one person could
never finish an ordinary request. Signed receipts also carry a field saying
whether one person did several steps, which presents separated duties as the
norm. This plan removes both, everywhere: database, console, API text, SDKs
and docs. It also adds the four role grants a sole operator needs to the
go-live steps, and strikes two-person wording from the current product plans.
Who did each step is still recorded. No money cost. About 200k tokens. Main
risk: a migration that drops a column, on a database that is not deployed.

## Goals

- Every staff step, from pickup to shredding, works with one staff member
  who holds every role.
- No product text, API field, receipt or doc says or implies that two people
  take part.

## Non-goals

- Removing roles. One person may hold all five, and the custody log keeps
  recording who acted and in which role.
- The rule that an admin cannot revoke their own admin role. It needs no
  second person to operate; it prevents a lockout.
- Public marketing and legal wording (PR 21, and the drafts in the project
  files). Rafael owns those words; candidates go to him.
- Past ASR and verification reports. They are records.

## Approach

Delete the rule, not work around it. A witness field that accepts yourself,
or an optional one, would leave a control on paper that nobody performs.

- **Shredding.** Drop `originals.witness_id`, its check constraint, its foreign
  key, and the witness clause in `originals_status`. Drop
  `app_require_witness` and the `p_witness_id` argument of
  `staff_original_shred_at_intake`, `staff_original_shred`, `staff_page_shred`
  and `staff_unmatched_shred`. Custody entries lose the `witness` key; they
  still hold the actor, role, time and reason. The console loses the witness
  input; the two-click confirm stays, since shredding cannot be undone.
- **Receipts.** Drop `one_person_several_roles` and its function. No live
  receipt exists, so the payload stays version 1. Every event in the receipt
  still names its role.
- **API text.** `result.original` no longer says "before a witness";
  `openapi.json` and the three SDKs are regenerated.
- **Runbooks.** `go-live.md`: step 24 grants all five roles to Rafael (today
  only `admin`, which cannot open, check or shred mail); step 15 invites only
  him; decision 7(b), which asks him to accept that one person holds two
  roles, goes, since that is how he works by design.
  `first-deploy.md` R9 matches.
- **Plans 0001 and 0007.** Current-spec lines about a witness, a two-person
  shop and a later two-person rule are edited, since agents build from them.

The schema load drops and recreates every function, so no old signature
survives. Migration 0023 only changes the `originals` table.

Rejected: a setting that switches the witness on later (unused code; add it if
a second person ever exists).

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Schema, migration, SQL, routes, console, tests, generated SDKs | Opus | Data migration and custody functions | 80k |
| 2 | Docs, runbooks, plans | Opus | Same session as unit 1 | 20k |
| 3 | ASR rounds (1 expected) | Opus | Touches permissions | 50k |
| 4 | Verification | Opus | Same trigger | 50k |
| | **Total** | | | 200k |

## Data model changes

| Change | Generator | Migration | Rollback |
|---|---|---|---|
| `originals.witness_id` removed, `originals_witness` removed, `originals_status` without it | `generateDestroyedOriginal` loses `witnessID` | `0023` | Adds the nullable column, key and old checks back, `originals_status` as `NOT VALID` so rows shredded meanwhile do not block it |

## Tests

All integration (vitest) unless noted.

- `originals.test.ts`: one staff member holding every role shreds at intake
  and the request closes. Alarms if any step needs a second person again.
- `originals.test.ts`: the shred list path, same alarm.
- `receipts.test.ts`: existing receipt test, field removed.
- `staff-console.e2e.ts` (Playwright, smoke): the shred without a witness.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Shred custody entry (staff ID, role, reason) | `internal` | Owning account, staff | Custodian | It is the log | 7 years |

No authn change. The authorization change is the request itself: a custodian
shreds without a second person. Role, claim, legal-hold and shred-reason checks
stay. No new input, external call or secret. Tenant isolation is unchanged.

## Compliance impact

- CC6: role checks and the audit log are unchanged. One operator holds every
  role, by design.
- C1: secure disposal is still logged with actor and time. SOC2 does not
  require a witness for in-house shredding.

## Cost impact

- Idle cost: $0.
- Marginal cost per use: none.

## Open decisions for Rafael

None. His request decides it.

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | APPROVED, 6 minors, folded in |

### Rebuttals

None yet.

## Verification

| Round | File | Verdict |
|---|---|---|
| 1 | [verify-01.md](verify-01.md) | PASS, 5 minors |

## Concerns

None.

## Deviations

- V1-1 fixed: only a second admin could clear a sole admin's old sign-in
  binding. `pnpm staff:grant <email> admin --rebind` now does it (new
  definer function `app_staff_clear_subject`, granted to no request role).
  Checked by hand against a local database, not covered by a committed test.
- V1-4 and V1-5 fixed. V1-2 left: "someone else holds it" is true if staff are
  ever added, and gates nothing. V1-3 left: it predates this plan.

## Token actuals

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| 1 | Build, docs and plan (orchestrator session, shared by paperfulpost plan 0010 and OnlyHuman plan 0008) | 100k | about 200k for both plans | not known | not known | estimated |
| 2 | ASR round 1 | 50k | 138k | not split out | 2.8 | subagent usage report |
| 3 | Verification round 1 | 50k | 168k | not split out | 3.4 | subagent usage report |

## Retrospective

- **Where the tokens went.** Review and verification, one round each.
- **Root cause.** A fresh reviewer reads the policy files, conventions and the
  named code before it starts. That costs about 100k whatever the plan's size.
- **Estimate or work?** The estimate. It used the low end of the calibration
  table's per-round rows and ignored its 120k subagent floor.
- **Process change.** None to policy: the table already has the floor. Authors
  apply it to ASR and verification rows on small plans too.
