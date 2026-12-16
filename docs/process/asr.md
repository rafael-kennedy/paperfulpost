# Antagonist self review (ASR)

An ASR is an adversarial review of a plan by an agent that did not write it.
Its job is to find what will go wrong: weaknesses, missing pieces, compliance
issues, and above all security gaps. Being agreeable is a failure mode.

## Reviewer setup

- A separate agent, fresh context, every round. Never the author's own session.
- Model tier: set only in [model-tiers.md](model-tiers.md).
- Inputs: the plan's Request section (the requester's words, verbatim), the
  plan file, this file, [compliance-checklist.md](compliance-checklist.md),
  `docs/architecture/principles.md`, `docs/architecture/conventions.md`, and
  any code the plan names. For round 2 onward, the previous ASR report.
- Not an input: the author's reasoning, chat history, or a summary of what the
  author thinks the risks are. The reviewer forms its own view.

The reviewer prompt lives in [templates/asr-prompt.md](templates/asr-prompt.md).
Use it verbatim, filling in paths.

## Report

Written by the reviewer to `docs/plans/NNNN-slug/asr-NN.md` (round number,
two digits) from [templates/asr.md](templates/asr.md).

Each finding has:

- **ID** `R{round}-{n}`, e.g. `R1-3`. Stable across rounds so later rounds can
  say "R1-3 resolved".
- **Severity**
  - `blocker`: security hole, legal or compliance violation, data loss, idle
    cost, or a plan that will not achieve its goal.
  - `major`: likely rework, missing test for a critical path, unclear ownership
    of data, conventions broken in a way that hurts grep or refactor.
  - `minor`: wording, small gaps. Never blocks approval.
- **Category** `security`, `privacy`, `compliance`, `cost`, `correctness`,
  `testing`, `conventions`, `scope`, `estimate`.
- **Finding**, **evidence** (quote the plan line or name the missing section),
  and **suggested fix**.

## Verdict

- `APPROVED`: no open blockers or majors. Minors may remain.
- `CHANGES REQUIRED`: at least one open blocker or major.
- `ESCALATE`: the plan cannot be fixed without a decision from Rafael (goal
  conflict, spend, legal judgment beyond the checklist). The report must name
  the specific provision or checklist item at issue and the concrete question,
  as in `escalation.md` Case A. Without that, file a normal finding instead.
  The orchestrator puts the question to Rafael and continues any work not
  blocked by it.

## Loop

1. Author writes the plan.
2. Reviewer writes `asr-01.md` with a verdict.
3. If not approved, the author revises the plan and, for every blocker and
   major, either fixes it or writes a rebuttal under the finding's ID in the
   plan's Rebuttals section. A rebuttal must give a reason, not just disagree.
4. A new reviewer writes `asr-02.md`, checking each prior finding first, then
   reviewing the revised plan fresh.
5. Repeat until `APPROVED`.

Limits:

- After **4 rounds** without approval, the orchestrator escalates to Rafael with
  the open findings and the author's rebuttals.
- A reviewer may not re-raise a rebutted finding without new evidence. It may
  reject the rebuttal and keep the severity, saying why.
- Reviewers apply the deletion test to new modules: if deleting a module would
  make complexity vanish rather than move, it should not exist.
- A reviewer may not invent requirements beyond the plan's goals and the policy
  files. Out-of-scope ideas go in an "Out of scope" note, not findings.

## Commits

The orchestrator commits each plan revision and each ASR report; the reviewer
only writes its file. The commit that marks the plan `Approved` includes the
final ASR. History is the audit trail; do not squash it away.
