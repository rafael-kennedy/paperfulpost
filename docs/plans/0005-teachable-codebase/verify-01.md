# Verification 01: Plan 0005 Make the codebase teachable

| Field | Value |
|---|---|
| Plan | `docs/plans/0005-teachable-codebase/plan.md` |
| Commits | `3a964fe..b26d0ae` (base `46499b1`, 19 commits) |
| Verifier | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-20 |
| Verdict | PASS |

No blockers or majors. Three minors, all fit for the plan's Deviations
or a one-line doc fix.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | B1 `advance-signature-request.test.ts:76`, B2 `relay-server.test.ts:73`, B3 `signer-functions.test.ts:106`, B6 `packages/python/tests/test_client.py:49`, both unit 4 create tests `signature-requests.test.ts:152,170` (added in 30d3269, before the unit 4 refactor in 04c014a), single-hop deadline test `relay-guard.test.ts:83`. Each would fail on the old code, checked by reading it: B1 old `stopUndeliverable` cut a lone `canceled` step at index 0; B2 old code answered 401 to over-size and left the body rejection unhandled; B3 pins the full `proargnames` list; B6 old code returned `nan` and `30` for `nan` and `inf`, both outside `0 < wait <= 8`; deadline test would settle at 350 ms with a connect-started timer. Reran the 7 touched vitest files (61 tests pass), pytest (13 pass), `pnpm -s typecheck` (exit 0), `pnpm -s lint` (exit 0). Gate file shows 453 vitest, 8 concurrency, Rust green; e2e 6 of 7, the failure reproduced on base. |
| 2 | Security and privacy controls implemented | Pass | `signer_resolve` returns 8 columns, no `data_key_wrapped`, `key_version`, `account_id` or status (`src/signer/signer-functions.sql:36`); the only caller selects exactly those 8 (`src/signer/signer-routes.ts:64`). Relay keeps signature check, refuses redirects (V17-2 test at `relay-guard.test.ts:70`), one whole-exchange deadline. `survey-pdf.ts` checks all remain (the inspect and layout page-count checks now come through `readCheckedLayout`, which keeps both); `SkeletonPage.contents` cap unchanged (`pdf-worker-contract.ts:182`). `check-stamp-order.ts` still fails a `cm` without six numbers. CSP: frame and connect sources are still filtered through `isSerializedOrigin`, `noReferrer` kept. |
| 3 | Migration, rollback, generator changes | Pass (none needed) | No diff under `drizzle/`. `signer_resolve` and `outbox_targets` are recreated by `applyDefinitions` on every run. |
| 4 | Non-lint conventions | Pass | `create-signature-request.ts`: the `try` covers only `prepareRequest` and `writeRequest` (lines 297 to 303); enqueue, mail and read-back run after it, so no committed object can be removed. Stamping: cover, closing sheets, shrink and white-out are shared; page order and logo embed order are unchanged in both paths. `cursorExists`: request logs keep the UUID check before the query, endpoints keep `deleted_at is null`; the position subquery now binds the caller's ID as a parameter, which is the same value the old lookup returned. `planAdvanceWalk`: indexes derived from `PATH`; `isValidTarget` removal is covered by `readAdvanceTarget` in `requests-routes.ts:112`, the sole caller's path. `apply-database.ts` fold is mechanical. `run-dev.mjs`: first non-zero code kept, timeout sets 1, no spawn after `stopping`. ESLint: `--print-config` identical to base (ignoring `tsconfigRootDir`) for 18 files across every block, including package tests, CLI entries, scripts, e2e and config files. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | `git diff 46499b1 --stat -- docs/process docs/architecture docs/compliance AGENTS.md CLAUDE.md` is empty. `pnpm-lock.yaml` and dependency lists unchanged; `package.json` changes are scripts and `engines` only (planned). No infra or wrangler config changes. Scripts that lost the alias loader import `@/` only as `import type` (`scripts/open-local-database.ts:8`), which is erased; `node scripts/check-copy.ts` runs. |
| 6 | Deviations listed | Pass with minors | Deviations cover the skipped unit 3 items, the kept `createKVMarkerStore`, the read-back, the Knip `wrangler` ignore, e2e. See V1-1 for one unlisted behavior change. |
| 7 | `Plan:` trailers present | Pass | All 19 commits in `3a964fe^..HEAD` end with `Plan: docs/plans/0005-teachable-codebase/plan.md` followed by the Co-Authored-By and Claude-Session lines. |

Other: no em-dashes in any added line of the branch diff; no personal
data found (only `Example Signer`, `Test Signer`, `1 Synthetic Way`,
`Testville`). README links the lessons document (`README.md:7`); every
`src/`, `scripts/` and `packages/` path the document names exists.

## Findings

### V1-1: CLI loopback check accepts more than before, unlisted

- Severity: minor
- Finding: `listen --forward-to` moved from a regex to `isLoopbackURL`,
  which parses the URL. It now also accepts forms the regex refused, such
  as `http://LOCALHOST:3000/`, `http://127.1/` and
  `http://user:pass@localhost/`. All are still loopback, so this is not a
  security change, but the plan promises no behavior changes beyond the
  bug fixes. The comment also implies the regex misread
  `http://localhost@example.com`; the old regex refused that too.
- Evidence: `packages/paperful/src/cli-client.ts:44-50`,
  `packages/paperful/src/listen-command.ts:74`; base regex
  `^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)`.
- Fix: list it under Deviations, or trim the comment to say what the
  function does.

### V1-2: Lessons document overstates two facts

- Severity: minor
- Finding: (a) "Each now has a test that failed before the fix" is not
  true for B5, which the plan says has no test (dev script). (b) "116
  source files for a net 139 fewer lines" does not reproduce: excluding
  `docs/` and `README.md` the branch changes 136 files for a net 67 fewer
  lines (111 files, net 78 in `src/` alone; 123 files, net 131 excluding
  tests). A teaching document should carry numbers a reader can check.
- Evidence: `docs/lessons/code-structure.md:9`,
  `docs/lessons/code-structure.md:16`;
  `git diff 46499b1 --numstat -- . ':!docs' ':!README.md'`.
- Fix: say "Four have a test that failed before the fix; B5 is a dev
  script without one", and either state how the count was taken or
  replace it with a reproducible command.

### V1-3: Relay image does not pin the Node version it now needs

- Severity: minor
- Finding: the relay `CMD` dropped `--experimental-strip-types`, which is
  only safe on Node 22.18 or later, but the image is `node:22-slim`. A
  fresh pull resolves to a current 22.x, so it works today; a stale local
  or mirrored `node:22-slim` below 22.18 would fail to start. The relay
  is not deployed in plan A, so nothing breaks now.
- Evidence: `containers/relay/Dockerfile:7-8,19`.
- Fix: `FROM node:22.18-slim` (or a later minor), matching the root
  `engines` of `>=22.18`.
