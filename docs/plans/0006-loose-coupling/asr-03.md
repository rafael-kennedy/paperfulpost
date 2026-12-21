# ASR 03: Plan 0006 Loosen coupling so one fix needs one file's context

| Field | Value |
|---|---|
| Plan | `docs/plans/0006-loose-coupling/plan.md` at commit `c66a955` |
| Reviewer | Claude Code subagent, Fable (fresh context, did not write the plan) |
| Date | 2026-12-20 |
| Verdict | CHANGES REQUIRED |

## Prior findings

Each row was checked against the revised plan and the code at `c66a955`.

| ID | Status | Note |
|---|---|---|
| R2-1 | Resolved | The check joins wrapped comment lines, matches without case, has four more patterns, covers config strings and test titles in their own commit, and says what "plan A, B, C" are. Run over the included paths, the ten patterns match 930 lines in 257 files and I found no false positive in code (no `r2-1` or `v1-2` style string exists). A handful of references still pass, and some commented files sit outside the scope: R3-3, minor. |
| R2-2 | Resolved, one gap | Move-only commits, an ignore file and a five-line verification sample are in the plan. The documented blame command does not reach the origin for the copied file, which holds three of the five sampled lines: R3-2, minor, because the plan's own verification step exposes it. |
| R2-3 | Open in part | Goal 1 is restated as reachability and the rule is written that way, as asked. The files Worker is fixed by `StoredObjectDeps`. The claim for the intake Worker is still false after the listed moves: R3-1. |

Minors R2-4, R2-5, R2-7, R2-9 and R2-10 are addressed in the text
(`^src/test-utils/` is in the leaf rule; the brand's `as` and the ESLint
boundary block are named; the verifier reads the non-TypeScript diffs and
the script outlives verification; D4 gates the rule 24 wording; the pin
test has a file name and a by-URL upload). R2-6 is half addressed, see
R3-4. R2-8 is answered in a way the policy file does not allow, see R3-6.

## Findings

No blocker. I looked for what an unauthenticated browser, a candidate
account or a key at another account gains from this plan and found
nothing: no route, schema, policy, role, SQL function or wire format
changes; `runAccountTransaction` still passes only the key HMAC to the
database and RLS derives account and mode from it; the SSRF guard call
in `receivePDFFromURL` moves inside a whole function; the one logger
keeps its `console` exemption only through an ESLint path edit that the
`--print-config` comparison covers, and a missed edit fails lint rather
than opening anything. Document seals are pinned by unit 0. Field seals
and sealed idempotency responses are not pinned, but they are sealed
under the key's account and opened under the row's
(`serialize-signature-request.ts:17`, `toRequestSealing`), so a slip in
unit 2's plumbing fails the existing round-trip tests.

One major: the plan states as fact something the code contradicts, on
the item round 2 raised as a major, and the rule that enforces goal 1
will not pass after the work the plan lists.

### R3-1: The intake Worker still reaches the kit after the listed moves; the plan says it does not

- Severity: major
- Category: correctness
- Finding: Goal 1 is "No module a Worker other than the API bundles
  reaches `src/api/` or `src/api-kit/`, by value or by type", and unit 6
  says all three rules "count type-only imports" (the config already sets
  `tsPreCompilationDeps: true`). The plan lists three known violations
  (`API_VERSION`, `toISO`, the `APIDeps` types in `files-contract.ts`)
  and concludes "So `requests-contract.ts`, which the intake Worker
  bundles, no longer reaches the kit." That is false. There is a fourth
  path the plan does not list:
  `src/intake/intake-dev-worker.ts` > `create-intake-dev-app.ts` >
  `complete-intake.ts` > `requests-contract.ts:15`
  (`import type { SignatureRequestObject } from
  '@/requests/signature-request-schemas'`) >
  `signature-request-schemas.ts:6`
  (`import { metadataSchema, prefixedIDSchema } from
  '@/server/api-schemas'`), a value import of a file unit 1 puts in
  `src/api-kit/`. `serialize-signature-request.ts:13`, which the contract
  imports by value, has the same type import. `intake-dev-worker.ts` is
  named in the `from` of `other-workers-never-reach-the-api`, so that
  rule fails once written and still fails after every move the plan
  describes.
  Clearing it is not a rename. `metadataSchema` is built on `z` from
  `@hono/zod-openapi` and calls `createParamError`, so it cannot go in a
  `-shared.ts` (rule 31: shared files import only other shared files and
  the schema library), and it is also imported by `files-routes.ts:17`
  and `webhook-endpoints-routes.ts:17`, so it does not belong to
  requests either. The plan's only provision is "One it cannot clear
  without a behavior change is listed in Deviations with its reason."
  This one needs no behavior change, so that sentence does not cover it,
  and if it is used anyway goal 1 is waived during execution with no
  review, for the same Worker R2-3 named.
- Evidence: Plan, Unit 1, last paragraph; Plan, Unit 6, first bullet;
  Goal 1. A walk of `import ... from '@/...'` edges (type imports
  included) from each non-API Worker entry at `c66a955` gives exactly
  these kit edges: `files-contract.ts` to `api-context.ts` and
  `read-upload-body.ts` (both cleared by units 2 and 3),
  `requests-contract.ts` to `api-context.ts` (`API_VERSION`, cleared),
  `serialize-signature-request.ts` to `api-schemas.ts` (`toISO`,
  cleared), and `signature-request-schemas.ts` to `api-schemas.ts`
  (not cleared). The files, pdf, vault and webhooks Workers are clean
  after the plan.
- Suggested fix: Decide it in the plan, in one of these ways, and add it
  to the known list. (a) Move the schemas that are not about the API
  shell (`prefixedIDSchema`, `metadataSchema`, `isReservedMetadataKey`,
  `mergeMetadata` and their caps) out of the kit to a home every route
  and the requests schemas may import, and say which folder and why it
  passes rule 12. (b) Break the type edge instead: have
  `requests-contract.ts` and `serialize-signature-request.ts` take
  `SignatureRequestObject` from a file that imports no kit module. (c)
  If type-only reachability from the dev intake Worker is acceptable,
  narrow goal 1 and the rule to say so, with the reason, before
  approval rather than in Deviations. Then delete or tighten the "one it
  cannot clear" sentence so the escape is not open-ended.

### R3-2: The blame command the plan documents dead-ends at this plan for the moved seals

- Severity: minor
- Category: compliance
- Finding: Unit 4 says `uploads-contract.ts` "starts as a move-only copy
  step that `git blame -C -C` follows", then documents a different
  command: "GitHub applies the file by itself; the README gains the one
  line for local use (`git config blame.ignoreRevsFile
  .git-blame-ignore-revs`)", and verification checks "that blame with
  the ignore file reaches a commit whose `Plan:` trailer names the plan
  that introduced the control". An ignore file cannot skip the commit
  that creates a file: there is no parent version to fall back to. I
  reproduced the plan's steps in a scratch repository (copy a file,
  list the copy commit in the ignore file, trim both halves). Plain
  `git blame --ignore-revs-file` attributes every line of the new file
  to the copy commit. Only `git blame -C -C --ignore-revs-file` reaches
  the original commit. So on GitHub, and with the README line alone, the
  three inline seals lead to plan 0006, which is the R2-2(a) case, and
  three of the five verification samples fail as the check is worded.
- Evidence: Plan, Unit 4, "Keeping the trail", bullets 1, 2 and 4.
- Suggested fix: Put the full command in the README line and in the
  verification step: `git blame -C -C --ignore-revs-file
  .git-blame-ignore-revs <file>`. Drop the GitHub sentence for
  `uploads-contract.ts`, or have the copy commit's message name
  `src/files/files-contract.ts` and the parent commit so a reader on
  GitHub has the next hop. The repository is SHA-256, so the ignore file
  holds full 64-character IDs.

### R3-3: A few references still pass the check, and several commented files are outside it

- Severity: minor
- Category: correctness
- Finding: (a) Bare decision IDs that are not alone in a parenthesis:
  `src/crypto/crypto-contract.ts:1` "(no library, A8)", which asr-02
  cited by line, still passes `\([AD]\d+\)`; so does
  `scripts/agent-stop-check.sh:2` "plan A12" (`\bplan [A-C]\b` needs a
  word boundary after the letter) and `src/test-utils/read-stamped-pdf.ts:4`
  "plan 5p's intake". (b) The scope is `src`, `workers`, `scripts`,
  `e2e`, `packages/*/src` and root configs. Comments with IDs also sit
  in `.github/workflows/ci.yml` (four, for example "(plan 0002, unit
  16)"), `containers/relay/Dockerfile` (three, including "R1-25" and
  "plan C"), `docs-site/.vitepress/config.mts`, `.gitignore`,
  `packages/rust/Cargo.toml` and
  `packages/rust/examples/devtools_end_to_end.rs`. The last two are
  among the "five files in other languages" the plan says it edits, yet
  they are outside `packages/*/src/**`, so nothing keeps them clean. The
  drafted rule 24 says "No plan, unit, review or verification IDs in
  comments" without a path limit. (c) The script's comment syntax per
  language (`#` for Python, TOML, YAML and shell, `--` for SQL, `/* */`
  for CSS) is not stated.
- Evidence: Plan, Unit 4, Scope and the pattern block. Counts from
  `grep -inE` of the ten patterns over `git ls-files`.
- Suggested fix: Add `\b[AD]\d{1,2}\b` (it matches nothing else in
  comments today except the decision IDs) and `\bplan \d+[a-z]\b`. Add
  `.github/**`, `containers/**`, `docs-site/.vitepress/**`,
  `packages/*/Cargo.toml` and `packages/*/examples/**` to the scope, or
  list them as excluded with a reason. One line on which comment leaders
  the script knows, and that it fails on a file type it does not.

### R3-4: Unit 2's "Applies to" list is short of what its own lint rule will refuse

- Severity: minor
- Category: scope
- Finding: The second ESLint rule refuses a bare `APIDeps` annotation
  outside `src/api-kit/`, `src/api/` and tests. Beyond the files the
  plan lists, that hits `src/signer/signer-routes.ts` (six private
  functions, lines 51 to 116; route files are not exempt from this
  rule), four private functions in `create-signature-request.ts`
  (109, 194, 205, 215) and ten pipeline functions in
  `files-contract.ts` below line 287 that unit 3 then moves "bodies
  unchanged". Changing `runAccountTransaction` to take a scope also
  edits its callers in `billing-routes.ts`, `events-routes.ts`,
  `files-routes.ts`, `request-logs-routes.ts`,
  `webhook-endpoints-routes.ts` and `run-idempotent-route.ts`. None of
  this is hard, but unit 2 is the 400k unit on the authenticated path
  and its list reads as complete. Separately, an operation typed
  `AccountScope<keyof APIDeps>` still passes both rules, which is the
  other half of R2-6.
- Evidence: Plan, Unit 2, "Applies to" and "Enforcement".
  `grep -rnE '\bAPIDeps\b' src` excluding `Pick<` and imports.
- Suggested fix: Name the three groups above in "Applies to". Add
  `AccountScope<keyof APIDeps>` to the `no-restricted-syntax` selector
  outside the kit, or say verification greps for it.

### R3-5: Unit 1's table omits tests that have no source file, and one test pins the old path as a string

- Severity: minor
- Category: testing
- Finding: "Tests move with their source." `src/server/api-cross-account.test.ts`
  and `src/server/openapi.test.ts` have no source file of the same
  name, and the plan's sentence names "`api-worker.test.ts`", which does
  not exist. The first is the cross-tenant access test the checklist
  (section 2, Authorization) requires; the plan should say where it
  lands so it is not orphaned or dropped in an 85-file move.
  `src/env/worker-config.test.ts:89`, `:165` and `:170` assert the
  literal `'../../src/server/api-worker.ts'`, which is an edit to a
  test's expectation, not to an import path.
- Evidence: Plan, Unit 1, table and "`api-worker.test.ts` and
  `create-api-app` tests go to `src/api/`". `ls src/server`.
- Suggested fix: Add both test files to the table (`src/api/`), correct
  the file name, and list the `worker-config.test.ts` literals as the
  one expected test edit in unit 1.

### R3-6: Unit 4's estimate has no stated basis, and "not measured" is not a source the policy allows

- Severity: minor
- Category: estimate
- Finding: (a) The ten patterns match in 274 files totalling about
  1.87 MB of source (roughly 470k tokens to read once), and the method
  for pointer comments reads "a line from the document it cited" out of
  1.1 MB of ASR and verification reports. Unit 4 is estimated at 450k
  with no assumption stated. `planning.md` says "State the assumption if
  a unit is unusual (large files to read ...)". Plan 0005's comment unit
  was estimated at 60k and trimmed "only in the create and dev runner
  headers". (b) The plan answers R2-8 with "the plan will say 'not
  measured' for it rather than guess". `token-retrospective.md` lists
  three sources, the last being "An estimate from context sizes and turn
  counts, labeled `estimated`", and says "If several units ran in one
  session, record them as one combined row". Plan 0005 recorded
  "unknown" and "Likely over 1.5x, unmeasured"; a second plan doing the
  same makes AGENTS.md rule 9 inoperative for 1.5M tokens of work.
- Evidence: Plan, Work units, row 4; Plan, Rebuttals, last paragraph.
  `docs/process/planning.md:69`. `docs/process/token-retrospective.md`,
  "Recording actuals".
- Suggested fix: State unit 4's assumption (for example: edits made from
  grep context of a few lines each, full reads only for the roughly N
  pointer-only comments) or raise the number. Commit to one combined
  row labeled `estimated` for the orchestrator session, with the method.

### R3-7: Small text errors

- Severity: minor
- Category: scope
- Finding: D1 "Gates units 4, 5" but there is no unit 5 after the
  revision. The Executive summary says the test "pins every sealing
  binding"; unit 0 pins the five document kinds, not field seals or
  saved idempotent responses (which is fine, for the reason given above
  the findings, but the summary should say "document").
- Evidence: Plan, Open decisions, D1 row; Executive summary, last
  sentence.
- Suggested fix: As above.

## Compliance checklist coverage

- 1 Data classification: applies only in that code handling restricted
  sealed documents moves. No field changes. Covered.
- 2 Security: applies. Authentication is moved and its result branded;
  the logic and the order of checks are untouched. Authorization and
  tenant isolation stay in RLS behind `runAccountTransaction`. No new
  route, input, fetch, secret or dependency. Hono confinement was
  checked against every current importer; all fall inside the allowed
  globs. The cross-tenant test file needs a named destination (R3-5).
  Covered.
- 3 Privacy: no personal data, purpose, retention or processor change.
  Covered.
- 4 HR and employment law: not applicable; no behavior change.
- 5 SOC2 evidence: applies. CC8: plan, ASR and verification in git;
  policy edits wait for Rafael (D2, D4) and carry `Approved-by:`. The
  control-to-finding trail moves to git blame by his decision and is
  kept, subject to the command in R3-2. Commits on this branch now
  parse `Plan:` as a trailer (checked on `c66a955`).
- 6 AI-specific: not applicable. No product LLM call. Development uses
  generated fixtures only.

Cost: idle $0, no marginal cost, no new infrastructure or paid path.
Nothing to find.

## Out of scope

- `API_VERSION` in `events-shared.ts` means the API shell reads its own
  dated version from the events feature. It is allowed by rule 31 and it
  clears the violation, but a reader looking for "the API version" will
  not look there. A one-line comment at the definition would do.
- Renaming `log-event.ts` to `logging-contract.ts` puts the logger under
  the ESLint boundary block (`src/**/*-contract.ts`,
  `eslint.config.mjs:92`), which it is not in today. Harmless, but the
  `--print-config` comparison will show it and the plan could say so in
  advance.
- A pure `git mv` commit does not typecheck. No hook or CI step runs per
  commit, so nothing fails, but `git bisect` will stop on those commits.
- Carried from asr-02: `conventions.md` rule 12 lists the non-feature
  folders and would need `src/api/` and `src/api-kit/` added, a policy
  proposal for Rafael; `secrets` is one key of `APIDeps`, so naming it
  grants all five.

## Verdict rationale

The plan is close: units 0, 2, 3 and 4 are sound and nothing in it
widens what any caller can read or change. One major remains. The plan
asserts that the intake Worker stops reaching the kit, the import graph
shows a fourth path through `signature-request-schemas.ts` that none of
the listed moves clears, and the fix needs a decision about where the
shared schemas live that should be reviewed in the plan rather than
settled as a deviation. The six minors are text-level and can be taken
in the same revision.
