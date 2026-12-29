# Planning

All work starts with a plan in source control. No exceptions for size: a
one-line fix gets a short plan. The template scales down.

## Where

`docs/plans/NNNN-slug/plan.md`, created from
[templates/plan.md](templates/plan.md). The slug is a few words, kebab case,
naming the outcome (`candidate-consent-capture`, not `update-forms`).

## Required sections

Every heading in the template is required. Write "None" with a one-line reason
rather than deleting a section. A missing section is an automatic ASR finding.

The sections that matter most:

- **Executive summary.** At most 150 words. Plain language a non-engineer can
  follow. Says what changes for users, the token estimate, any money cost, and
  the risk it carries.
- **Approach.** Explain the method the way you would to an educated layman
  before giving engineering detail. Name rejected alternatives.
- **Work units.** Each unit is a piece one agent can finish in one session.
  Each names a model tier with a reason and a token estimate.
- **Security and privacy.** Every data field touched, its classification (see
  [compliance-checklist.md](compliance-checklist.md)), who can read or write it,
  and whether it is logged.
- **Cost impact.** Idle cost (must be $0 beyond the allowed list in
  `docs/architecture/principles.md`) and marginal cost per use.
- **Open decisions for Rafael.** See below.

## Open decisions

Only choices that change the goal, spend money, touch personal data handling,
or cannot be undone. Each has a recommended default and a kind:

- `blocking`: new idle cost or spend, a new processor of personal data, any
  automated scoring or filtering of people, a DPIA trigger (for units
  processing real personal data), agent access to production personal data,
  agent secret access beyond what the plan names, an outward-facing or
  irreversible action, or a policy change. Units that depend on
  it wait for Rafael. Units that do not depend on it proceed.
- `default-proceeds`: everything else. Work proceeds on the recommended
  default. Rafael can reverse it later.

The plan names which units each blocking decision gates.

## Token estimates

Estimate per work unit, then total, including ASR and verification rounds.

**What is counted:** input tokens (including cache writes) plus output tokens.
Cache reads are recorded in their own column but are not compared with the
estimate, because they grow with turns and cost far less. This keeps the ratio
a fair signal of work done.

Starting calibration, to be replaced by actuals as they accumulate:

| Size | Typical shape | Estimate |
|---|---|---|
| Trivial | 1 to 2 files, no new tests | 15k to 40k |
| Small | 3 to 6 files, 1 to 3 tests | 40k to 120k |
| Medium | A feature slice: model, API, UI, tests, generator | 150k to 400k |
| Large | Cross-cutting or multi-slice | 400k to 1.5M; split it if you can |
| ASR round | Reviewer reading plan, policy, named code | 40k to 100k |
| Verification round | Reviewer reading diff and test output | 30k to 80k; 150k to 200k on a supply-chain or multi-unit diff |
| Subagent floor | Any unit run as its own agent on a plan over 500 lines: reading the brief, policy and plan sections before work | about 120k per unit, whatever its size |

State the assumption if a unit is unusual (large files to read, long test
runs, external docs to fetch).

## Model tiers

Each work unit names a tier and a reason that names the specific risk. See
[model-tiers.md](model-tiers.md).

## Commits

Every commit ends with a trailer naming its plan:

```
Plan: docs/plans/NNNN-slug/plan.md
```

## When the plan changes mid-execution

Small deviations (a file renamed, a test added): note them in the plan's
Deviations section. Material changes (new data touched, new infrastructure,
new external service, changed security posture, scope growth over 50% of
estimate): stop, amend the plan, run another ASR round on the amendment.

## Done

A plan is `Done` when all of these hold:

1. Verification report says `PASS` (see [verification.md](verification.md)).
2. Token actuals are recorded.
3. A retrospective is written if any ratio exceeds 1.5, and any follow-up plan
   it calls for exists (see [token-retrospective.md](token-retrospective.md)).
4. The plan's Concerns section lists every concern entry from the work, with
   unreviewed ones marked. The completion message to Rafael quotes it.
