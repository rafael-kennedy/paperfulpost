# ASR 02: Plan 0005 Make the codebase teachable

| Field | Value |
|---|---|
| Plan | `docs/plans/0005-teachable-codebase/plan.md` at commit `5575eff12161` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-20 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | B3 now drops exactly the six unread columns and pins the full column list. The drop-and-recreate claim holds: `applyDefinitions` runs `drop function %s cascade` on every public function before the files are applied (`src/database/apply-database.ts:59`), so the return type change needs no migration. |
| R1-2 | Resolved | `noReferrer` stays with its test; only `extraScriptSources`, `frameAncestors` and `connectSources` options go, and production sets the last two through context variables (`src/signer/signer-routes.ts:166`). |
| R1-3 | Resolved | Every `survey-pdf.ts` check and `SkeletonPage.contents` stay. The same reasoning was not carried to Unit 3's parser merges; see R2-1. |
| R1-4 | Open, in part | The post-commit branch now has a named test. The other half of the finding (name the test that proves a failed transaction removes the stored objects) was not done, and I found no such test for the branch Unit 4 rewrites. See R2-3. |
| R1-5 | Resolved | `report:duplication` stays. |
| R1-6 | Resolved | `measure:pdf` stays and runs before and after Unit 3. |
| R1-7 | Resolved | D2 is a blocking decision that gates only the serve-cached deletion. |
| R1-8 | Resolved | The three sealing-context builders are left alone, with the reason stated. |
| R1-9 | Resolved | B4 withdrawn, with the reason recorded. |

## Findings

### R2-1: Unit 3 merges code in the untrusted PDF parser without keeping each caller's caps

- Severity: major
- Category: security
- Finding: Unit 3 folds "the four 'list streams, decode, join' copies" into
  one `readPageContent`, adds "one refusal helper" and "one cmap pair
  parser". These copies are not identical. They are the memory and CPU
  bounds on attacker-supplied PDFs, and each has its own cap and failure
  mode. A shared helper that takes the most common shape quietly changes
  which bound applies. The plan does not merge the two PDF name decoders
  because "they differ on malformed escapes". The same test applies here,
  but the plan does not apply it. The vitest suite only catches a lost
  budget where a hostile-input case exists, and some do not.
- Evidence:
  - `src/pdf-worker/build-execution-graph.ts:494` decodes each content
    stream with a per-stream cap, `decodeStreamBounded(stream, MAX_STREAM_BYTES)`
    (4 MiB, line 107), and throws.
  - `src/pdf-worker/build-stamp-probe.ts:213-223` decodes with
    `MAX_PAGE_CONTENT_BYTES`, adds the length to a running
    `copy.decoded` total checked against `MAX_PROBE_CONTENT_BYTES`, and
    turns any failure into `refuseProbe()`.
  - `src/pdf-worker/rewrite-cmap.ts:142-184`: `parseCodespaceRange` and
    `parseBfChar` charge 1 per entry. `parseCidChar` needs an integer
    target. `parseCidRange` charges
    `readCode(high.bytes) - readCode(low.bytes) + 1`. The only
    hostile-cmap cases (`src/files/files-routes.test.ts:398`, `:435`,
    `:436`) use `bfrange` and `bfchar`. No test exercises the `cidrange`
    or `codespacerange` budget, so a merged parser that charged 1 for a
    range would pass.
  - Plan, Non-goals: "Unifying the two PDF name decoders: they differ on
    malformed escapes, so unifying changes the analysis copy."
- Suggested fix: For each pdf Worker merge, state as a verification check
  that every caller keeps its cap, its cumulative counter and its
  refusal code (the helper takes the cap and the error mapping as
  arguments). Merge the cmap parsers only where they are the same
  (`codespacerange` and `bfchar`). Leave `cidchar` and `cidrange` separate,
  or add one hostile `cidrange` case through the upload route first, the
  way the `bfrange` case at `files-routes.test.ts:436` works.

### R2-2: The .gitignore cleanup would remove the rules that keep secrets and SDK build output out of git

- Severity: major
- Category: security
- Finding: Unit 2 deletes "about 60 lines of the generic Node `.gitignore`
  template that name tools this repo never uses". The template groups its
  patterns under tool headings, but some of those patterns are the only
  ones covering files this repo does produce. Deleting lines by heading
  ("Nuxt", "dotenv", "Diagnostic reports") would un-ignore secrets, Node
  diagnostic reports (which include the process environment) and the
  published packages' build output. This is the same "unused without
  checking" reasoning asr-01 flagged, applied to a file whose failure mode
  is a secret or a 100 MB build tree in a commit. Gitleaks catches some
  secret formats but not all, and it does not catch build output.
- Evidence: `git check-ignore -v` at HEAD:
  - `.gitignore:83:dist	packages/paperful/dist/x.js` and the same for
    `packages/paperful-mcp/dist`. Line 83 sits under `# Nuxt.js build /
    generate output` and is the only rule ignoring the packages' `dist`,
    which their `package.json` `"files": ["dist"]` publish.
  - `.gitignore:69:.env` under `# dotenv environment variable files`.
    Wrangler reads `.env` for local secrets, and `dotenv@16.3.1` is in
    `pnpm-lock.yaml`.
  - `.gitignore:10` (`report.[0-9]*...json`, Node diagnostic reports),
    `:3` (`*.log`), `:63` (`*.tgz`, `pnpm pack` output of the SDKs).
- Suggested fix: List the exact lines to delete in the plan. Keep or
  re-home (under the repo's own section, with a comment) `dist`, `.env`,
  `.env.*`, `!.env.example`, `*.log`, diagnostic reports, `*.tgz`,
  `coverage` and `*.tsbuildinfo`. Verification runs `git check-ignore` on
  `packages/paperful/dist/a.js`, `.env` and a `report.1.2.3.4.json` path
  before and after.

### R2-3: Unit 4 rewrites in-transaction cleanup with no alarm on that branch

- Severity: major
- Category: testing
- Finding: Unit 4 gives "upload cleanup one owner per phase". The new
  test covers the post-commit branch (mail fails, objects stay). The branch
  it most changes is a failure after the stamped PDF is sealed and stored
  but before the commit, for example the `requests_file_unique` race
  turned into `ERR_FILE_ALREADY_USED`. If the stamped object is not removed
  there, a sealed copy of the caller's document is left with no row
  pointing to it. `delete_data` cannot reach it and retention never
  expires it. Every existing "objects removed" assertion on a failed create
  fails before `sealAndStoreStampedPDF` (pdf Worker refusals and bad field
  answers), so all of them stay green if the stamped key leaves the
  cleanup list.
- Evidence: `src/requests/create-signature-request.ts:313-314`
  (`sealAndStoreStampedPDF`, then `at.cleanup.keys.push(stampedObjectKey)`),
  `:319` (`writeRequest`), and `:162` (`rethrowFileAlreadyUsed`) inside it.
  The assertions with no stored objects (`files-routes.test.ts:102`,
  `:199`, `:251`, `resolve-signature-fields.test.ts:160`) all fail at
  stamping or earlier. A grep for `file_already_used` finds no test.
  Plan, Tests: only "a create whose mail send fails after commit".
- Suggested fix: Before the refactor, add one integration test in which
  the create transaction fails after the stamped PDF is stored, for
  example two creates that reuse one `file_` racing, or a forced failure
  in `writeRequest`. It asserts no request row and
  `app.blobs.objects.size` back to its value before the create. Run it
  before and after Unit 4.

### R2-4: The green gate leaves out the suites that cover changed code

- Severity: major
- Category: testing
- Finding: Goal 7 and the risk line rely on "typecheck, lint and the full
  vitest suite" and "the existing 448 tests". `pnpm test` excludes
  `*.concurrency.test.ts`. Playwright e2e, pytest and the Rust SDK are
  separate CI jobs. The plan changes code that only those suites run: it
  merges `runAsQueue` (the `pfp_queue_webhooks` role switch) and narrows
  `outbox_targets`, both run by
  `src/webhooks/outbox-dispatch.concurrency.test.ts`. It deletes
  `createKVMarkerStore`, while the same concurrency test builds
  `createMemoryMarkerStore`. It rewrites e2e helpers and the Node flags
  that e2e passes to spawned processes (`e2e/devtools.e2e.ts:23`,
  `e2e/prototype-loop.e2e.ts:94`), and B6 changes the Python SDK. A
  verifier who runs the named gates would pass a broken concurrency path
  or e2e run.
- Evidence: `vitest.config.ts`:
  `exclude: ['src/**/*.concurrency.test.ts', ...]`. `package.json`
  `test:concurrency`, `test:e2e`, `test:python`, `test:rust`.
  `.github/workflows/ci.yml:73`, `:80-84`, `:49-60`.
  `src/webhooks/dispatch-outbox.ts:23` and `deliver-webhook.ts:43`
  (the two `runAsQueue` copies).
- Suggested fix: Make Goal 7 and the verification gate match CI:
  `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:concurrency`,
  `pnpm test:python`, `pnpm test:rust`, and `pnpm test:e2e`, run after each
  unit that touches their code and at verification.

### R2-5: openJSONField reuse changes what a missing field does

- Severity: minor
- Category: correctness
- Finding: The three openers fall back differently when the vault returns
  no value: `openMetadataField` uses `'{}'` (an empty object), `openJSONField`
  uses `'null'`, and `openEventSnapshot` uses `''` (which becomes
  `ERR_VAULT_OPEN_FAILED`). Routing them through `openJSONField` turns these
  into a schema parse error of a different kind, so "no user-facing
  behavior changes" is not quite true.
- Evidence: `src/vault/vault-contract.ts:151`, `:163`;
  `src/events/events-contract.ts:40`.
- Suggested fix: Keep each fallback (the helper takes it), or say the change
  is intended and which error code results.

### R2-6: The ownHosts merge has no alarm

- Severity: minor
- Category: security
- Finding: "one host-list helper for app and files origins" merges the
  inputs to the SSRF guard's own-host refusal (`readOwnHosts` and the
  webhooks Worker's inline list). Test origins end in `.test`, which is
  already in `RESERVED_SUFFIXES`, so a helper that returned `[]` would
  pass every test. Today's production origins are also under
  `paperfulpost.com`, which `PAPERFUL_HOSTS` covers, so the impact is low.
- Evidence: `src/server/api-context.ts:77-78`,
  `src/webhooks/webhooks-worker.ts:73`, `src/fetch/fetch-contract.ts:24`.
- Suggested fix: Add one unit assertion that the helper returns both
  configured hostnames.

### R2-7: Stale B4 reference and pre-recorded deviations

- Severity: minor
- Category: conventions
- Finding: Work units row 1 still gives "B4 is transaction retry" as a
  reason, but B4 is withdrawn. Units 2 and 5 still name Sonnet, and the
  plan files running them on Opus as a deviation in advance, which is what
  R1-11 asked to avoid.
- Evidence: Plan, Work units row 1; the paragraph after the table;
  Deviations.
- Suggested fix: Drop B4 from the reason. Name Opus for units 2 and 5 with
  the stated reason (same session, overlapping files), and leave
  Deviations for what actually differs.

### R2-8: Relay Dockerfile left out of the Node flag cleanup

- Severity: minor
- Category: correctness
- Finding: R1-14 asked to include the relay image's CMD. The revised plan
  does not mention it, so the teaching copy keeps the old flags in one
  place.
- Evidence: `containers/relay/Dockerfile:18`
  (`--experimental-strip-types --no-warnings --import ./scripts/register-alias.mjs`).
  The relay imports `@/` at runtime, so the alias loader must stay there.
- Suggested fix: Name the Dockerfile. Drop only the strip-types flag, and
  keep the alias import.

### R2-9: Execution estimate looks low against unit 0

- Severity: minor
- Category: estimate
- Finding: Unit 0 spent 1.19M tokens only reading. Units 1 to 6 budget
  1.12M to edit most of the same files, run the suites repeatedly, run
  `measure:pdf` twice and write the lessons doc. Unit 3 alone touches
  `src/`, the pdf Worker, three packages, scripts, e2e and ESLint config
  for 400k. The plan does not say whether unit 0's figure includes cache
  reads, so the two are hard to compare.
- Evidence: Plan, Work units rows 0 and 3.
- Suggested fix: State the unit 0 source, and either raise Unit 3 or say
  why reuse of the audit findings makes it cheaper.

## Compliance checklist coverage

- 1 Data classification: applies (B3). Classes now match the schema
  (`data_key_wrapped` restricted, `key_version` internal). Covered.
- 2 Security: applies. B3 narrows a definer function and B2 hardens the
  relay; both are sound. I confirmed B2 locally on Node 22.23: a
  mid-body disconnect raises an unhandled `ECONNRESET`, and the process
  exits with code 1. Gaps: untrusted-PDF bounds (R2-1), secrets and
  artifact ignore rules (R2-2), SSRF own-host list (R2-6, minor).
  Dependencies: none added or removed. Agent access: generated fixtures
  only, stated.
- 3 Privacy: no new flows. Retention is at risk only if R2-3's branch
  orphans sealed documents.
- 4 HR and employment law: does not apply.
- 5 SOC2: CC8 per-pass commits with trailers, and D2 routes the
  `AGENTS.md` change through `Approved-by:`. Covered. CC8's "tests run
  before deploy" needs the full gate (R2-4).
- 6 AI-specific: does not apply.

## Out of scope

- `delete_data` cannot reach stored objects that have no row. A periodic
  sweep of unreferenced keys would close every orphan path at once,
  whatever R2-3 finds.
- The lessons doc will describe B2 and B3 in detail. It is written after
  the fixes land, which is the right order; keep it that way if the doc is
  shared outside the repo.
- `settleCharges` "with a reason" could take the closed union of
  `settles_on` values instead of a string. It is well tested
  (`billing-contract.test.ts`), so this is a style note only.

## Verdict rationale

Every asr-01 blocker and major is resolved except half of R1-4. The
revision still repeats asr-01's root cause in new places: code is merged or
deleted because it looks the same or looks unused, without checking what
each copy guards (pdf Worker caps, `.gitignore` secret rules). The gate the
plan calls green also leaves out the suites that run the changed
concurrency, e2e and SDK code. All four majors can be fixed in the plan
with no decision from Rafael.
