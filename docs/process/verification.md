# Verification

The ASR checks the plan. Verification checks that the finished work matches
it. A plan cannot be `Done` without a passing verification report.

## Who

A fresh agent that neither wrote the plan nor did the work. Tier per
[model-tiers.md](model-tiers.md).

## Inputs

- The approved plan and its final ASR report.
- Every commit from the plan's approval commit to the final commit, not only
  those found by `git log --grep 'Plan: docs/plans/NNNN-slug'`. A commit in
  that range without a trailer is a finding. Commits whose trailer names
  another plan are skipped.
- Output of the full lint, typecheck and test run on the final commit.
- [compliance-checklist.md](compliance-checklist.md) and
  `docs/architecture/conventions.md`.

## Checks

1. Every test listed in the plan exists and passes. No scaffolding tests left
   that fail the "breakage alarm" bar in [testing.md](testing.md).
2. Every control in the plan's Security and privacy section is implemented,
   including the cross-tenant and wrong-role tests it requires.
3. Data model changes have their migration, rollback and generator changes.
4. Conventions that lint cannot check are followed.
5. No new idle cost, processor, dependency, production access, or policy file
   change beyond what the plan lists. Any policy change carries
   `Approved-by:`.
6. Deviations are listed in the plan.
7. Every commit carries the `Plan:` trailer.

## Report

`docs/plans/NNNN-slug/verify-NN.md` from
[templates/verify.md](templates/verify.md). Verdict `PASS` or `FINDINGS`,
using the ASR severity scale. Blockers and majors are fixed and a new round
runs. Minors may be listed in the plan's Deviations and left.

Keep it cheap. The verifier reads the diff and named files, not the codebase.
