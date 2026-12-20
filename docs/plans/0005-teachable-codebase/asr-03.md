# ASR 03: Plan 0005 Make the codebase teachable

| Field | Value |
|---|---|
| Plan | `docs/plans/0005-teachable-codebase/plan.md` at commit `91732b5ea13a` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-20 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | Unchanged since asr-02. |
| R1-2 | Resolved | Unchanged since asr-02. |
| R1-3 | Resolved | Unchanged since asr-02. |
| R1-4 | Open, in part | Carried by R2-3; see below and R3-1. |
| R1-5 to R1-9 | Resolved | Unchanged since asr-02. |
| R2-1 | Resolved | Unit 3 now merges pdf Worker code "only where the copies are identical in limits and failure behavior" and keeps the four stream readers, both refusal helpers, the cmap parsers and the name decoders separate. |
| R2-2 | Resolved | "The `.gitignore` template stays". |
| R2-3 | Open, in part | A test is named, but the way it is forced does not reach the branch it is meant to guard. See R3-1. |
| R2-4 | Resolved | Goal 7 now names `pnpm test`, `test:concurrency`, `test:python` and `test:rust`. The e2e fallback is acceptable because CI runs `pnpm test:e2e --grep-invert @loop` on every pull request (`.github/workflows/ci.yml`, "Critical path"), so the e2e flag change still meets an alarm before merge. |
| R2-5 | Resolved | The `openJSONField` reuse was dropped. |
| R2-6 | Resolved | The shared own-host helper was dropped. |
| R2-7 | Open (minor) | Not fixed. See R3-6. |
| R2-8 | Resolved | Dockerfile named; the alias import stays because the relay imports `@/` at runtime. |
| R2-9 | Open (minor), in part | Estimates were raised (2.27M); unit 0's source (whether 1.19M includes cache reads) is still not stated. See R3-6. |

## Findings

### R3-1: The R2-3 test, as described, never reaches the in-transaction branch

- Severity: major
- Category: testing
- Finding: The new Unit 4 test is "forced by using the file in a second
  create first". Done in order (create B on `file_X`, then create A on
  `file_X`), create A is refused by the preflight, before the pdf Worker
  stamps anything and before any object is stored. The test then asserts
  that no objects remain, which is true whether or not the stamped key is
  in the cleanup list. It would stay green if the Unit 4 rewrite dropped
  the stamped key, which is exactly the regression R2-3 asked for an alarm
  on (a sealed document with no row, which `delete_data` and retention
  never reach). The race is real only when the other create commits
  between A's preflight and A's transaction, and only for an attached
  `file_` (an upload gets a fresh file ID, so it cannot collide).
- Evidence:
  - Plan, Tests: "a create whose transaction fails after the stamped PDF
    is stored (the `ERR_FILE_ALREADY_USED` race, forced by using the file
    in a second create first) removes every object it stored".
  - `src/requests/create-signature-request.ts:69-70` (`readPreflight`:
    `if (attachFile !== null) await assertFileUnused(tx, attachFile.fileID)`)
    runs inside `createAndWrite` before `stampDocument` and
    `sealAndStoreStampedPDF` (`:313-314`).
  - `:148`: the in-transaction re-check runs only when
    `written.newFile === null`, i.e. an attached file.
  - The harness already has the hook needed:
    `src/test-utils/setup-app.ts:104` (`PDFInterceptor`) and `:204`
    (`setPDFInterceptor`).
- Suggested fix: Say how the race is forced: an attached `file_`, with a
  PDF interceptor on the stamp path that runs and commits a second create
  on the same file before forwarding the first one's stamp call. Assert
  that the first create answers 409 `file_already_used`, that a stamped
  object was stored during the call (so the test proves it reached the
  branch), that `app.blobs.objects.size` is back to its value before the
  first create, and that the attached file's own objects are still there
  (cleanup must not remove what the file owns). Run it before and after
  Unit 4.

### R3-2: ESLint "redundant blocks removed" has no check, and those blocks are security controls

- Severity: major
- Category: security
- Finding: Unit 3 changes the lint config, which is how
  `conventions.md` enforces its rules, without naming the blocks it
  removes or saying how the change is checked. In flat config, a later
  block replaces an earlier block's value for the same rule, so a block
  that looks redundant can be the one that sets the rule for some files,
  and reordering or merging changes the result. A lint config that
  enforces less fails nothing: every file still lints clean, so
  `pnpm lint` stays green. This is the same pattern asr-01 and asr-02
  raised for code (R1-3, R2-1, R2-2), applied to the enforcement config.
  Some of these blocks are privacy and secrets controls set on purpose by
  past verifications.
- Evidence:
  - Plan, Unit 3: "ESLint config: one boundary filter, redundant blocks
    removed."
  - `eslint.config.mjs`: the `src/**` console ban ("Log through logEvent
    ... which takes codes and counts only (Security and privacy: one
    typed logger)"); the package block's console and
    `process.stdout`/`stderr` bans ("ships to integrators and holds keys
    and webhook secrets (verify-33, V33-5)", "(verify-34, V34-6)") and the
    block that turns them off only for `cli-main.ts` and `mcp-main.ts`;
    the boundary block, the test block and the `src/errors/**` block each
    rebuild `no-restricted-syntax` from `restrictedSyntax` with a
    different filter, so the order of these blocks decides which bans
    apply to which files (for example, the `.tsx` colour rules do not
    reach `*.test.tsx`, because the test block comes later).
- Suggested fix: List the blocks to remove or merge. Before and after,
  run `pnpm exec eslint --print-config <file>` for one file per block (a
  `src/**/*.ts` feature file, a `*-contract.ts`, a `.tsx`, a `.test.ts`,
  `src/errors/app-error.ts`, `src/server/log-event.ts`, a package library
  file, `packages/paperful/src/paperful-error.ts`, `cli-main.ts`, a
  `scripts/*.ts` and a `.mjs`) and require the resolved `rules` to be
  identical. Record the check under Verification.

### R3-3: Two Unit 3 merges change failure behavior unless the helper takes it

- Severity: minor
- Category: correctness
- Finding: R2-5's lesson (copies that look the same fall back
  differently) applies to two merges the plan keeps. The base64 copies
  differ in how a bad input fails, and the pdf Worker header readers
  differ in what a missing header means and in one extra cap.
- Evidence:
  - `src/intake/open-intake.ts:19-24` `decodeUploadBase64` turns an
    `atob` failure into `createParamError('ERR_INVALID_REQUEST', 'files')`;
    `src/crypto/crypto-contract.ts:106` `decodeBase64` lets the
    `DOMException` through. Plan, Unit 3: "base64 and base64url codecs
    exported once from the crypto contract."
  - `src/pdf-worker/pdf-worker-contract.ts:261` `readRequestedFieldsHeader`
    parses `text ?? '[]'` (no header means no fields); `:236` and `:248`
    parse `text ?? ''` (no header is `ERR_INVALID_REQUEST`); `:39-50`
    `readScanHeader` adds a total-size check after the schema. Plan:
    "one `readJSONHeader` for the internal API headers".
- Suggested fix: Keep the intake catch at the call site. Have
  `readJSONHeader` take the schema and the missing-header fallback, and
  keep the scan total cap in `readScanHeader`.

### R3-4: Cancelling the webhook response body changes which deliveries count as successful

- Severity: minor
- Category: correctness
- Finding: Today the 10 second deadline covers reading the body, so an
  endpoint that sends a 2xx status line and then stalls the body counts as
  a failed attempt and is retried. Once the body is cancelled, the same
  endpoint counts as delivered when its headers arrive. That is a
  reasonable choice, but the Executive summary says "No user-facing
  behavior changes except the bug fixes", and the delivery log an account
  sees will differ.
- Evidence: `src/fetch/fetch-contract.ts:153-163` (`safeFetch` runs
  `readCapped` inside the timer and maps a failed read to
  `ERR_URL_FETCH_FAILED`); `src/webhooks/deliver-webhook.ts:81-97` (a
  thrown fetch becomes `null`, a failed attempt). Plan, Unit 2:
  "it cancels the body instead of draining 256 KB".
- Suggested fix: Say in the plan that this change is intended, and add it
  to the lessons doc beside the bug fixes.

### R3-5: The B2 413 test can fail on the client side

- Severity: minor
- Category: testing
- Finding: When `readBody` stops at the cap and returns, leaving the
  `for await` loop destroys the request stream, and Node then resets the
  socket. The client may see the 413, but then gets `ECONNRESET`, and a
  `fetch`-based test that is still uploading can reject before it reads the
  status. I reproduced this on Node 22.23.5 with a 4 MiB upload against a
  1 KiB cap: the client logged `status 413`, then `client error ECONNRESET`.
- Evidence: `src/relay/relay-server.ts:20-31`; Plan, B2: "413 for
  over-size".
- Suggested fix: Write the over-size test with `node:http` and assert on
  the response event, treating a later reset as expected. Or keep the
  test to the disconnect case and the 401 for a bad signature.

### R3-6: Stale text left from earlier rounds (R2-7, R2-9)

- Severity: minor
- Category: conventions
- Finding: Three items from asr-02 were not fixed.
- Evidence:
  - Work units row 1 still says "B4 is transaction retry".
  - Below the table: "That is recorded as a deviation for units 2 and 5,
    which name Sonnet", while Deviations now reads "Filled during
    execution" and units 2 and 5 still name Sonnet.
  - Executive summary: "the existing 448 tests and typecheck guard both",
    which no longer matches Goal 7.
  - Row 0: "1.19M (actual, already spent)", with no statement of whether
    it includes cache reads.
- Suggested fix: Remove B4 from the row 1 reason. Name Opus for units 2
  and 5, give the reason (one session, overlapping files), and delete the
  sentence. Point the risk line at Goal 7. State unit 0's source.

### R3-7: `cursorExists` must keep each list's own filter

- Severity: minor
- Category: correctness
- Finding: The rename is fine if each caller keeps its own lambda. If
  `fetchPage` instead runs one generic lookup on `source.table`, two
  per-list checks are lost: request logs validate the cursor as a UUID
  first, so a malformed cursor is a 400 rather than a Postgres cast error
  (a 500), and webhook endpoints exclude deleted rows, so a deleted
  endpoint is not a valid cursor. Row level security still scopes all of
  them to the key's account, so this is not a cross-tenant issue.
- Evidence: `src/request-logs/request-logs-routes.ts:43-45`,
  `src/webhooks/webhook-endpoints-routes.ts:246-247`,
  `src/server/fetch-page.ts:24-30`. Plan, Unit 4: "`findCursor` becomes
  `cursorExists`."
- Suggested fix: Say that the per-list callback stays and that only its
  return type changes.

### R3-8: Keep finding IDs on comments that justify a security control

- Severity: minor
- Category: compliance
- Finding: Unit 5 reduces "plan and verify ID trails in headers ... to
  one plan link plus the why". For most comments that helps a class
  read the code. For comments that explain a security control, the
  finding ID is how a later reader finds the review that set the control,
  and so knows not to remove it. That trail is also CC8 evidence that links
  the code to its change record.
- Evidence: `src/relay/relay-server.ts:1-9` ("the same as the Worker path
  (verify-17 V17-2)"), `eslint.config.mjs` ("(verify-33, V33-5)"),
  `src/signer/signer-functions.sql` ("(verify-13, V13-3)").
- Suggested fix: Keep a single finding ID where the comment explains a
  security or privacy control. Shorten everything else as planned.

## Compliance checklist coverage

- 1 Data classification: applies to B3. Classes match the schema. Covered.
- 2 Security: applies. B3 narrows a `pfp_public` definer function, and B2
  stops an unauthenticated crash of the relay. Both are sound, and
  `applyDefinitions` drops and recreates every public function
  (`src/database/apply-database.ts:46-62`), so no migration is needed.
  From an attacker's side: an unauthenticated browser gets less from
  `signer_resolve`, and the signer and files headers keep their context
  path and `noReferrer`. A recruiter at another tenant gains nothing,
  because tenant isolation stays in RLS and `runAccountTransaction`, and
  the cursor change keeps RLS (R3-7 is a correctness point only). A
  webhook endpoint owner gains nothing from the body cancel. Gaps: the lint
  enforcement of logging and secrets bans (R3-2). Dependencies: none added
  or removed. Agent access: generated fixtures only.
- 3 Privacy: no new flows. Retention depends on the orphan branch having a
  real alarm (R3-1).
- 4 HR and employment law: does not apply.
- 5 SOC2: CC8 is covered by per-pass commits with trailers and by D2
  routing the `AGENTS.md` change through `Approved-by:`. The gate matches
  CI. Keep traceability IDs on control comments (R3-8).
- 6 AI-specific: does not apply.

## Out of scope

- The relay Dockerfile uses the floating `node:22-slim` tag. Dropping
  `--experimental-strip-types` depends on that tag resolving to 22.18 or
  later, which it does today. Pinning a minor version would make the
  image reproducible, but this plan does not need to do it.
- When Unit 2 removes exports that are only used in their own file, the
  SDK entry files (`packages/paperful/package.json` `exports`) should keep
  their public exports. Knip does not report entry exports by default, so
  this only matters if the work is done by hand.
- `logDebugCause` prints whole error causes when a global flag is set.
  The rename keeps that behavior. A later plan could make tests the only
  place that can set the flag.

## Verdict rationale

The plan has fixed most of what asr-02 raised, and B1, B2, B3 and B6 are
confirmed against the code. Two majors remain. The test added for R2-3
does not exercise the branch it guards (R3-1). The ESLint cleanup could
quietly drop lint bans that protect logs and secrets, and nothing would go
red (R3-2). Both can be fixed in the plan without a decision from Rafael.
