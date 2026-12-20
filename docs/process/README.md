# Development process

Every piece of work, feature or fix, follows the same path.

```
request ▶ plan ▶ ASR ─┬▶ approved ▶ execute ▶ verify ─┬▶ actuals ▶ done ▶ (retro if over)
               ▲      │                         ▲     │
               └ revise ◀ changes required      └ fix ◀ findings
```

1. **Plan.** The orchestrating agent writes a plan from
   [templates/plan.md](templates/plan.md). See [planning.md](planning.md).
2. **Antagonist self review (ASR).** A separate agent with fresh context
   attacks the plan. The author revises. Repeat until approved.
   See [asr.md](asr.md).
3. **Execute.** Work units run on the model tier the plan names
   ([model-tiers.md](model-tiers.md)). Tests follow [testing.md](testing.md).
   Data model changes follow [generators.md](generators.md). Every commit
   carries a `Plan:` trailer; commits touching policy also carry
   `Approved-by:`. No check-ins with Rafael except blocking open
   decisions (see [planning.md](planning.md)). When a feature lands,
   remove options, parameters and result columns that no production
   caller uses.
4. **Verify.** A fresh agent checks the finished work against the approved
   plan. See [verification.md](verification.md).
5. **Actuals.** Token usage is appended to the plan.
6. **Retrospective** when actuals exceed 1.5x the estimate.
   See [token-retrospective.md](token-retrospective.md).

Cross-cutting:

- [escalation.md](escalation.md): what an agent does when it doubts an
  instruction. Never a silent refusal.
- [compliance-checklist.md](compliance-checklist.md): the security, privacy
  and HR-law checklist used by plans, ASRs and verification.
- `docs/concerns/`: one file per agent concern.
- `docs/compliance/processors.md`: every third party that receives personal
  data.

## Who may change what

| Artifact | Author | Approver |
|---|---|---|
| Plans | Agents | ASR reviewer |
| ASRs, verification reports, retrospectives, concerns | Agents | None; they are records |
| Code, tests, generators | Agents | Approved plan, then verification |
| Policy (`docs/process/`, `docs/architecture/`, `docs/compliance/`, `AGENTS.md`, `CLAUDE.md`) | Agents may draft | Rafael only |
| Decisions (`docs/decisions/`) | Agents draft options | Rafael chooses |

**Policy changes.** A policy change is drafted in a plan like any other work.
It is committed only after Rafael approves it, and the commit carries an
`Approved-by: Rafael, YYYY-MM-DD, <link to his message or decision record>`
trailer. A grep of `git log` for `Approved-by:` lists every policy approval.

**Bootstrap.** Agents authored the initial policy under a one-time
authorization from Rafael for plan 0000. It ends at the commit that marks plan
0000 `Approved`; that commit carries an `Approved-by:` trailer citing
`docs/plans/0000-process-foundations/request.md`. Commits before it are exempt
from the trailer rules. Changes Rafael asks for after that follow the policy change rule above.

## Who commits what

The orchestrator commits plans, ASR reports, verification reports and status
changes. Reviewers and verifiers write their report file and do not commit.
The orchestrator sets a plan's status to `Approved` only when the latest ASR
report says `APPROVED`, and to `Done` only per [planning.md](planning.md).

## Where things live

```
AGENTS.md                          agent entry point (CLAUDE.md imports it)
docs/glossary.md                   domain terms and banned synonyms (not policy)
docs/research/                     research notes behind policy
docs/process/                      how work is done (policy)
docs/process/templates/            plan, ASR, verification, retrospective, concern
docs/architecture/                 principles and conventions (policy)
docs/compliance/                   processor register and other compliance records
docs/decisions/NNNN-slug.md        decisions with tradeoffs
docs/concerns/                     one file per agent concern
docs/plans/NNNN-slug/plan.md       one folder per unit of work
docs/plans/NNNN-slug/asr-NN.md     review rounds for that plan
docs/plans/NNNN-slug/verify-NN.md  verification rounds for that plan
```

Plan numbers are sequential and zero padded to four digits. Take the next free
number. If two plans collide, the later one renumbers, but only before its
first ASR report is committed. After that, numbers are permanent; a duplicate
number gets a letter suffix (`0012b`).
