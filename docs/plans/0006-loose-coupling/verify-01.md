# Verification 01: Plan 0006 Loosen coupling so one fix needs one file's context

| Field | Value |
|---|---|
| Plan | `docs/plans/0006-loose-coupling/plan.md` |
| Commits | `b80c5d9..978ccc4` (range `c5d5d7c..978ccc4`, 11 commits) |
| Verifier | Claude Code subagent, Opus 5.5 (fresh context, did not write the plan or the code) |
| Date | 2026-12-20 |
| Verdict | FINDINGS (0 blocker, 0 major, 6 minor) |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | `src/files/sealing-bindings.test.ts` matches unit 0 as written: literal keys for original, skeleton, stamped, letter and scan; literal `DocumentSealingContext`s opened with `openBytes` directly; one cross-kind and one cross-account open that must fail; one file by URL through the fake fetcher. Only commit touching it is `b80c5d9`, so it stayed unedited. Rerun on `978ccc4`: `pnpm typecheck` exit 0; `pnpm lint` exit 0 (both depcruise passes, check-comment-ids "none found"); `pnpm test` 63 files, 451 tests passed; `pnpm test:concurrency` 6 files, 8 tests passed. No new scaffolding tests. |
| 2 | Security and privacy controls implemented | Pass | `runAccountTransaction` (`src/api-kit/api-context.ts:75-78`) still sets role `pfp_app` and only the key HMAC. `create-api-app.ts` diff across the range is imports, one comment and `readAccountScope(c)` in `logCall`; check order unchanged. `authenticateAPIKey` logic unchanged; only its deps type narrowed and the brand cast added. `api-cross-account.test.ts` moved to `src/api/` and passes. Unit 1 to 3 diffs spot-read: only moves, import edits, the planned `readSealing`/`API_VERSION`/`toISO` moves, and type narrowing. `90cb770:src/uploads/uploads-contract.ts` is byte-identical to `90cb770:src/files/files-contract.ts`, and `e5b71b6` only deletes from each half plus headers and imports, so no function body changed. `pnpm -s openapi:emit` leaves `openapi.json` unchanged (git status clean; no diff `c5d5d7c..HEAD`). |
| 3 | Migration, rollback, generator changes | Pass (n/a) | No schema or migration change. SQL edits are comment lines only (every changed `.sql` line in `ffa4333` starts with `--`). |
| 4 | Non-lint conventions | Pass with minors | See V1-1, V1-2 (comment quality) and V1-3, V1-4 (docs accuracy). |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | No dependency added; `package.json` changes only the lint script. `git diff --name-only c5d5d7c..HEAD` touches nothing under `docs/process/`, `docs/architecture/`, `docs/compliance/`, nor `AGENTS.md` or `CLAUDE.md`. D2 and D4 are pending and recorded in Deviations, as instructed. |
| 6 | Deviations listed | Pass with minors | Listed deviations match the code. Three plan statements differ from the code without a Deviations entry: V1-6. |
| 7 | `Plan:` trailers present | Pass | All 11 commits end with `Plan: docs/plans/0006-loose-coupling/plan.md`, and `git interpret-trailers --parse` returns it for each. |

### Plan-specific checks

1. **Behavior.** `openapi.json` byte-identical (above). Unit 2 is type-level: operations take `scope` and read `scope.deps`/`scope.key` where they read `c.var.deps`/`readAPIKey(c)`. `readSavedSealing` in `requests-routes.ts` is the old default of `run-idempotent-route.ts` moved verbatim.
2. **Comment-only commit `ffa4333`.** `node scripts/compare-code-tokens.mjs ffa4333~1 ffa4333`: "268 files differ in comments only", 9 listed for eye reading: `.github/workflows/ci.yml`, `.gitignore`, `containers/relay/Dockerfile`, `packages/rust/Cargo.toml`, `packages/rust/examples/devtools_end_to_end.rs`, `packages/rust/src/lib.rs`, `packages/rust/src/upload.rs`, `scripts/agent-stop-check.sh`, `src/ui/tokens.css`. I read all 9 diffs in full: every changed line is a `#`, `//!` or `/* */` comment line. Independent cross-check: a stricter comparison (parser leaf tokens compared by exact text, no whitespace folding, JSDoc excluded) over the 250 TS/JS files: 0 differ. SQL: no non-comment line changed.
   Script judgement: the claim is sound for this commit. It parses each file and compares leaf tokens, so comment trivia drops out; added, removed or renamed files are flagged as different (safe); unknown extensions are listed for eye reading. Known gaps, none of which hit here: it folds whitespace runs inside string and template literal tokens to one space, and deletes whitespace in JSX text, so a whitespace-only change inside a literal would pass; its SQL path strips `--` and `/* */` even inside string literals and folds whitespace. Fine for a one-off that is deleted after this verification.
3. **Comment quality.** 46 comments sampled across 20 folders; flagged items are V1-1 and V1-2. Sample list below.
4. **Blame trail.** 11 lines sampled; all reach an originating plan commit, two after the one documented hop. Sample list below. The second-hop command is not in the README: V1-5.
5. **Lint rules fire.** Scratch files created, run, deleted; `git status --short` empty afterwards apart from this report.
   - `src/requests/zz-scratch-op.ts` importing `hono`: `@typescript-eslint/no-restricted-imports` "'hono' import is restricted". `hono/route` caught by the pattern; `readAPIKey` from `@/api-kit/api-context` caught.
   - `made as unknown as AuthenticatedKey` in a `-contract.ts` scratch (where `as` is otherwise allowed): "Only authenticateAPIKey ... makes an AuthenticatedKey".
   - Parameter `deps: APIDeps` in an operation file and in a contract file: "Take only the dependencies you use". `AccountScope<keyof APIDeps>`: "keyof APIDeps is the whole bag again".
   - `src/billing/zz-scratch-shell.ts` importing `@/api/create-api-app`: depcruise `api-shell-is-a-leaf`.
   - `src/billing/zz-scratch-kit.ts`, type-only import of `@/api-kit/api-context`: `api-kit-is-for-the-api` (type-only counts, as planned).
   - `src/vault/zz-scratch-worker.ts` importing `readOwnHosts` from the kit: runtime `other-workers-never-bundle-the-api` and `api-kit-is-for-the-api`.
   - Comment "plan 0002, unit 4", and the same wrapped over three comment lines: `check-comment-ids` exits 1 naming both.
   - Not refused: `import ... from '@hono/some-other'` (V1-6a).
   - `eslint --print-config` on an operation, a contract, a route, a `.tsx` and a test file: the `../*` import ban survives beside the new import rule (different rule names), and the `APIDeps` and `AuthenticatedKey` selectors are present in every block's syntax list.
6. **Docs accuracy.** Claims checked below; wrong ones are V1-3 and V1-4.
7. **Policy paths.** None touched (check 5).
8. **Trailers.** All present and parsed (check 7).

### Check 3 samples (comments read, `ffa4333` and `d96017a`)

Read and fine (reason kept, true, reads cleanly):
`.github/workflows/ci.yml:1`; `containers/relay/Dockerfile:2-4`; `docs-site/.vitepress/config.mts:2-3`; `packages/paperful-mcp/src/create-mcp-server.ts:71-72`; `packages/paperful/src/listen-command.ts:35`; `scripts/measure-pdf-memory.mjs:16`; `scripts/simulate-scan.ts:15`; `scripts/open-local-database.ts:18`; `src/accounts/accounts-schema.ts:78` (true: `scripts/admin.ts` calls `parseEmbedOrigin`); `src/api-kit/api-context.ts:2-4`; `src/api/api-worker.ts:42`; `src/errors/errors-shared.ts:21`; `src/events/events-contract.ts:7-9`; `src/fetch/fetch-contract.ts:9-11`; `src/files/files-contract.ts:35`; `src/http/http-contract.test.ts:1`; `src/idempotency/idempotency-contract.ts:1`; `src/intake/intake-schema.ts:12-13`; `src/mail/mail-contract.ts:4`; `src/pdf-worker/build-stamp-probe.ts:1`; `src/api-kit/read-upload-stream.ts:183`; `src/relay/relay-contract.ts:3`; `src/env/worker-config.test.ts:116-118`; `d96017a` strings: the dependency-cruiser `comment:` fields, the two ESLint console messages, test titles in `src/env/worker-config.test.ts:87`, `src/signer/signer-routes.test.ts`, `src/webhooks/webhook-delivery.test.ts` (`describe('cross-account delivery')`).

Flagged (V1-1, V1-2): `src/pdf-worker/stamp-pdf.ts:1`; `src/pdf-worker/stamp-incremental.test.ts:1`; `src/pdf-worker/survey-pdf-stream.test.ts:1`; `src/pdf-worker/create-pdf-app.ts:101`; `src/webhooks/sweep-outbox.test.ts:1`; `src/signer/signer-routes.ts:17`; `src/files/files-routes.test.ts:52-53`; `src/api-kit/fetch-page.ts:2-3`; `.dependency-cruiser.cjs:11-12`; `src/pdf-worker/build-execution-graph.ts:1`; `src/requests/issue-page-codes.ts:1`; `src/requests/requests-contract.ts:20`; `src/pdf-worker/pdf-worker-contract.ts:139`; `src/vault/vault-contract.ts:1`; `scripts/setup-local.ts:3`; `src/database/database-contract.ts:19`; `src/intake/open-intake.ts:1` (and the other "Intake sequence step" headers); `src/audit/audit-schema.ts:9`; `src/events/events-routes.ts:109`; `workers/vault/wrangler.jsonc:2`; `packages/rust/src/upload.rs:1`.

### Check 4 samples (`git blame -C -C --ignore-revs-file .git-blame-ignore-revs -L n,n <file>`)

| Line | Lands on | Plan trailer |
|---|---|---|
| `src/uploads/uploads-contract.ts:164` (inline original seal context) | `a0766ba` Streaming upload and incremental stamping | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| `src/uploads/uploads-contract.ts:188` (inline skeleton seal context) | `a0766ba` | 0002 |
| `src/files/files-contract.ts:124` (`sealAndStoreStampedPDF` context) | `32c35ed` Unit 3: stamping, signer page, PDF link, embedding | 0002 |
| `src/http/http-contract.ts:49` (`frame-ancestors`) | `484dd67` Trim errors, rate limits, queues, http-security and log-event | 0002 |
| `src/http/http-contract.ts:65` (`nosniff`) | `484dd67` | 0002 |
| `src/logging/logging-contract.ts:19` (`logEvent`) | `484dd67` | 0002 |
| `src/api-kit/authenticate-api-key.ts:24` (`KEY_PATTERN`) | `2ff98e5` Unit 2: public API, fetch guard, relay guard | 0002 |
| `src/api-kit/authenticate-api-key.ts:52` (HMAC of the raw key) | `2ff98e5` | 0002 |
| `src/api/create-api-app.ts:60` | `2ff98e5` | 0002 |
| `src/api-kit/api-context.ts:77` (`runAccountTransaction` body) | `9744262` (this plan, unit 2, expected); hop `git blame ... 9744262^ -L 68,68 -- src/api-kit/api-context.ts` lands on `2ff98e5` | 0006, then 0002 |
| `src/uploads/uploads-contract.ts:133` (`sealInto` signature) | `9744262` (expected: signature line) | 0006 |
| `authenticate-api-key.ts` `return { keyID ... }` (rewritten by unit 2) | hop at `9744262^`, line 46: `2ff98e5` | 0002 |

Uploads lines follow the copy in `90cb770` back through `files-contract.ts` as planned.

### Check 6 claims

Correct: `src/server/` held 18 files (`code-structure.md:217`; `646692d` moves 18); four folders, three lint rules, one on the bundled graph; `files-contract.ts` was 434 lines at the split (`code-structure.md:257`); the quoted Scope line equals `src/requests/create-signature-request.ts:40` exactly; `createSignatureRequest(readAccountScope(c), body, bind)` is `requests-routes.ts:164`; middleware order in stop 2 matches `createAPIApp` and `authenticate()`; `readAPIDeps` contents (stop 1); `recordEvent` writes event and outbox rows in the caller's transaction and seals the snapshot (stop 8); `enqueueOutboxRows` logs a failed send and leaves the row for the sweeper (stop 9); the create `try` ends at the commit (stop 7); round 1 found 8 majors; the seven/three sites agree with the plan's account of R1-1 and R1-2; table rows for `src/api-kit/` and `src/api/` agree with `.dependency-cruiser.cjs:53-65` and `.dependency-cruiser.runtime.cjs:8` apart from the test-utils and test exemptions (V1-3). Wrong or overstated: V1-3, V1-4.

## Findings

### V1-1: Comment rewrites left fragments that read as broken text

- Severity: minor
- Finding: Removing a leading ID left a lone "The" on line 1 of four files, a duplicated section title, a stray comma line, an orphan quotation, and some lines that were joined but not rewrapped.
- Evidence:
  - `src/pdf-worker/stamp-incremental.test.ts:1`, `src/pdf-worker/survey-pdf-stream.test.ts:1`, `src/webhooks/sweep-outbox.test.ts:1`, `src/pdf-worker/create-pdf-app.ts:101`: the line is `// The` and the sentence continues on the next line.
  - `src/pdf-worker/stamp-pdf.ts:1`: "The stamped document (The stamped document): a new" (was "(unit 3; plan 0001, The stamped document)").
  - `src/signer/signer-routes.ts:17`: `//  , cookie or not.` (was "(R3-1), cookie or not.").
  - `src/files/files-routes.test.ts:52-53`: `("PDF analysis in its own Worker")`, a quoted plan section title with the plan removed.
  - `src/api-kit/fetch-page.ts:2-3`: two parentheticals in a row, "(the event log, see events-routes.ts) (api.md, Pagination)".
  - `.dependency-cruiser.cjs:11-12`, `16-17`: wraps left mid-phrase ("the one error / constructor").
  - Joined, not rewrapped: 32 added comment lines over 120 characters, for example `packages/rust/src/upload.rs:1`, `workers/vault/wrangler.jsonc:2`, `scripts/run-dev.mjs:22`, `src/files/files-routes.test.ts:6` (168), `src/signer/signer-functions.sql:3` (141), `src/webhooks/webhook-endpoints-routes.ts:2` (138).
- Fix: Join each `// The` with its next line. `stamp-pdf.ts:1`: "The stamped document: a new". `signer-routes.ts:16-17`: "...so a revoked link stops on its next call, cookie or not." `files-routes.test.ts:52-53`: "Every read of a caller's PDF runs in the pdf Worker." `fetch-page.ts:2-3`: "columns then id (the event log; api.md, Pagination)". Rewrap the listed paragraphs. Comment-only, so it can go in one commit added to `.git-blame-ignore-revs` and checked with `compare-code-tokens.mjs` before that script is deleted.

### V1-2: Some pointers kept a plan section name but lost the plan, so they point nowhere

- Severity: minor
- Finding: Where the ID was "plan 0001, page codes" or "plan 0002, unit 5p, Intake sequence step 1", only the section name was kept. No living document has those sections (searched `docs/` outside `docs/plans/`), so the reader is sent to a place they cannot find. Goal 4 asks for comments that stand alone. Two rewrites also dropped the fact that something is not built yet.
- Evidence:
  - Orphan section names: `src/requests/issue-page-codes.ts:1` "(page codes)"; `src/requests/requests-contract.ts:20` "(page codes)"; `src/pdf-worker/pdf-worker-contract.ts:139` "(page codes)"; `src/vault/vault-contract.ts:1` "(Encryption)"; `scripts/setup-local.ts:3` "(secrets table)"; `src/database/database-contract.ts:19` "(role table)"; "Intake sequence step N" in `src/intake/open-intake.ts:1`, `decode-qr-crop.ts:1`, `match-intake.ts:1`, `complete-intake.ts:1`, `src/files/files-shared.ts:8`, `src/pdf-worker/build-scan-result.ts:1`, `src/pdf-worker/pdf-worker-contract.ts:320`, `src/intake/intake-functions.sql:117`.
  - Still an ID in effect: `src/pdf-worker/build-execution-graph.ts:1` "Rounds 21 to 28 kept finding..." (verification rounds of plan 0002). Compare `build-stamp-probe.ts:1`, "Five review rounds found", which reads fine.
  - Lost "not built yet": `src/audit/audit-schema.ts:9` "past retention (7 years)" (was "7 years, plan B"; the `pfp_purge` role exists, no purge job does); `src/events/events-routes.ts:109` "A purge after 30 days remains the fix" (was "(plan B)").
- Fix: Drop the orphan parentheticals or replace them with what they stood for: "Page codes for a stamped request. Each page..."; "The one door to the vault Worker. Other Workers..."; for the intake files, say the step in words ("Upload, the first step of an intake: ..."), or name a living doc if one is added. `build-execution-graph.ts:1`: "Review after review kept finding...". `audit-schema.ts:9`: "past retention (7 years; the purge job is not built yet)". `events-routes.ts:109`: "A purge after 30 days, not built yet, is the fix for the table."

### V1-3: The request walkthrough has five wrong or overstated claims

- Severity: minor
- Finding: Checked against the code, these statements in `docs/lessons/request-walkthrough.md` are wrong or say more than the code does.
- Evidence:
  - Line 149: "Change a size or page limit on uploads | `src/uploads/uploads-contract.ts` | Everything in `src/requests/`". The limits are `MAX_PDF_BYTES`, `MAX_REWRITE_PDF_BYTES` and `MAX_PDF_PAGES` in `src/files/files-shared.ts:5-7`; uploads imports them (`uploads-contract.ts:19`).
  - Line 57: "It is the last file on the path that knows about Hono." Stop 5's `readPDFUploadBody` takes `APIContext` (the named ESLint exception for `src/uploads/uploads-contract.ts`), and so does `runIdempotentRoute` in the kit.
  - Line 36: "Every route shares one sequence: ... key authentication, a rate limit by key". `authenticate()` is mounted on `/v1/*` only (`create-api-app.ts`, `app.use('/v1/*', authenticate())`); the signer routes get request ID and headers only.
  - Lines 15-16: `src/api/` "Nobody. It is a leaf." and `src/api-kit/` "Route files, `requests`, `uploads`". `.dependency-cruiser.cjs:56` and `:63` also exempt `src/test-utils/` and test files, and `src/test-utils/setup-app.ts` does import `src/api/`.
  - Lines 47-50: "the type checker refuses any `AuthenticatedKey` this function did not make, and lint refuses a cast to it anywhere else." A cast compiles, which is why the lint rule exists, and a generic helper returning `T` gets past the selector. R4-1, taken, asked that the brand be described as a guard against accident.
- Fix: Line 149: open `src/files/files-shared.ts`. Line 57: "the last file on the path that handles the request object, apart from two helpers it calls: the upload body reader and the idempotency wrapper." Line 36: "Every `/v1` route". Lines 15-16: add "(tests and test-utils aside)". Lines 47-50: "so an `AuthenticatedKey` cannot be written by accident: a literal does not type-check, and lint refuses a cast to it outside this file."

### V1-4: Lessons part 2 has one unsupported figure and two overstatements

- Severity: minor
- Finding: Checked against the repository, these statements in part 2 of `docs/lessons/code-structure.md` do not hold.
- Evidence:
  - Line 282: "About 1,600 comment lines in 286 files". Running today's `scripts/check-comment-ids.mjs` against `ffa4333~1` (exported to a scratch folder) finds 1,422 matches on 869 lines in 246 files. `ffa4333` deletes 1,068 lines in 277 files, and `d96017a` 43 lines in 11 files. No measure gives 1,600 lines. 286 files is about right for files edited (285).
  - Line 245: "a branded type only `authenticateAPIKey` can produce". Same overstatement as V1-3.
  - Line 262: "pins every storage key and sealing context". The pin test covers original, skeleton, stamped, letter and returned scan. It does not cover the dev intake's `intake_scan`, which is out of the plan's scope.
  - Line 325: "Item 3 is superseded by conventions rule 24 (plan 0006)". Rule 24's wording waits on D4 and is not in `conventions.md`.
- Fix: Line 282: "About 870 comment lines (some 1,400 IDs) in about 250 files, and 285 files edited in all". Line 245: "a branded type that only `authenticateAPIKey` is meant to produce; a literal does not type-check and lint refuses a cast". Line 262: "pins the storage key and sealing context of every document a request stores". Line 325: "...superseded by the proposed rule 24 (plan 0006, D4), once approved."

### V1-5: The README gives one blame command; lines unit 2 rewrote need a second

- Severity: minor
- Finding: R4-2, taken during execution, says "where unit 2 did rewrite a line, the reader runs blame again from that commit's parent", and asr-04 asked for that command next to the first. The README and the walkthrough say the commit you land on names the plan. For the two tenant-isolation lines, that commit is `9744262`, which names plan 0006, not the plan that introduced the control.
- Evidence: `README.md:14-20` and `docs/lessons/request-walkthrough.md:155-167` show only `git blame -C -C --ignore-revs-file .git-blame-ignore-revs <file>`. `src/api-kit/api-context.ts:77` blames to `9744262`; only `git blame ... 9744262^ -L 68,68 -- src/api-kit/api-context.ts` reaches `2ff98e5` (plan 0002). The same is true of `authenticateAPIKey`'s return line.
- Fix: Add to both places: "If that commit changed the line rather than introducing it, run blame again from its parent: `git blame -C -C --ignore-revs-file .git-blame-ignore-revs <commit>^ -- <file>` (or `git log -L <a>,<b>:<file>`)."

### V1-6: Four plan statements differ from the code with no Deviations entry

- Severity: minor
- Finding: The code differs from the approved plan in four small places, and Deviations does not mention any of them.
- Evidence:
  - (a) Unit 2 refuses "the packages `hono`, `hono/*`, `@hono/*`". `eslint.config.mjs:196` names only `hono`, `@hono/zod-openapi` and `@hono/zod-validator`. A scratch import of `@hono/some-other` from an operation file passed lint.
  - (b) Unit 4: "`.git-blame-ignore-revs` lists this plan's move commits, import-path commits and comment commits." The file lists `646692d`, `90cb770` and `ffa4333`, not `9eb46ab`, the import-path commit. Leaving it out is right, because `9eb46ab` also holds real changes (`readSealing`, `API_VERSION`, `toISO`, the runtime config), but it is not recorded.
  - (c) R4-5, taken: "'the plan' alone joins the patterns". `scripts/check-comment-ids.mjs:19-30` has no such pattern. Deviations records the three hand rewordings, which is what was done, but not that the pattern was dropped.
  - (d) R4-5 (c): `plan.md:82-83` Non-goals still reads "the one policy edit this plan needs is decision D2"; D4 is a second.
- Fix: (a) Add `patterns: [{ group: ['hono/*', '@hono/*'], ... }]` (keep the named-path messages), or record the narrower list. (b) and (c): add one Deviations line each. (d) "the policy edits this plan needs are decisions D2 and D4."

## Notes

- Token actuals: the plan's table is still empty. This verifier has no token counter; estimate about 250k tokens of input and output for this round.
- `scripts/compare-code-tokens.mjs` may be deleted once these minors are settled, as planned. If V1-1 and V1-2 are fixed in a comment-only commit, run it on that commit first.
- If the minors are fixed or recorded in Deviations, no further round is needed under `verification.md`.
