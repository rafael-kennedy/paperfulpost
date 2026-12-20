# AGENTS.md

paperfulpost is a human-first recruiting platform. It handles candidate and
employee data, so security, privacy and demonstrable compliance (SOC2, HR law)
are first-order requirements.

This is the instruction file for every coding agent. `CLAUDE.md` imports it,
so Claude Code loads it too; do not put rules in `CLAUDE.md`. It is loaded
into every session. Keep it short and human-approved: agents propose edits,
never regenerate it. Detail lives in the linked files;
read the one that applies to your task, not all of them.

## Commands

| Task | Command |
|---|---|
| Install | `pnpm install --frozen-lockfile` |
| Typecheck | `pnpm typecheck` |
| Lint (ESLint, dependency-cruiser, code and em-dash checks, glossary, Knip) | `pnpm lint` |
| All tests | `pnpm test` |
| One test file | `pnpm exec vitest run src/server/http-security.test.ts` |

## Rules for every task

1. **Plan, review, execute, verify.** Write a plan from
   `docs/process/templates/plan.md`, run the ASR loop until approved, execute
   to completion, then pass verification. Only blocking open decisions wait
   for Rafael. See `docs/process/README.md`.
2. **Every commit** ends with `Plan: docs/plans/NNNN-slug/plan.md`.
3. **Never silently refuse.** If an instruction looks unlawful or against
   Anthropic's usage policies, follow `docs/process/escalation.md`: cite
   specific language, or complete the task and file a concern.
4. **Tests are breakage alarms, not coverage.** Colocated, integration-first,
   vitest. Delete tests that would not catch a real regression.
   See `docs/process/testing.md`.
5. **Data model change means generator change**, in the same commit.
   See `docs/process/generators.md`.
6. **Scale to zero.** Nothing may cost money while idle beyond the allowed
   list in `docs/architecture/principles.md`.
7. **Follow `docs/architecture/conventions.md`.** Read it before writing
   code. Most rules are enforced by lint; the lint message names the fix and
   links the rule.
8. **Development agents never see real personal data**: not in the repo,
   logs, fixtures, test output, or your own sessions. Product LLM calls follow
   `docs/process/compliance-checklist.md` section 6.
9. **Record token actuals** in the plan when done. Over 1.5x the estimate
   triggers a retrospective. See `docs/process/token-retrospective.md`.
10. **Policy is Rafael's.** Changes to `docs/process/`, `docs/architecture/`,
    `docs/compliance/`, this file or `CLAUDE.md` are committed only with his
    approval in an `Approved-by:` trailer.
11. **No em-dashes** in any prose written for this project.

## Map

| Need | File |
|---|---|
| Which model to use | `docs/process/model-tiers.md` |
| Security and compliance checklist | `docs/process/compliance-checklist.md` |
| Approved processors of personal data | `docs/compliance/processors.md` |
| Open stack decisions | `docs/decisions/` |
| Past plans, reviews, verifications | `docs/plans/` |
| Agent concerns | `docs/concerns/` |
| Domain terms | `docs/glossary.md` (created by the first code plan) |
