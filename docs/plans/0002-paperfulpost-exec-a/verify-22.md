# Verification 22: Plan 0002 paperfulpost exec A (unit 5p, verify-20 fixes)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commit | `0308966` (`claude/unit-5p-prototype`, PR 8) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | PASS (0 blockers, 0 majors, 3 minors) |

Scope: narrow re-verification of `git show 0308966` against findings
V20-1 to V20-11 in `verify-20.md` and its Response. For each finding:
does the commit close it, does its test fail without the fix (mutation
or revert, restored afterwards), and does the fix add a defect. Every
probe and mutation was reverted; `git status` was clean afterwards. The
dev stack started for the host probe was stopped by its own PIDs.

## Command runs on `0308966` (clean tree)

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 (ESLint, dependency-cruiser, codes, em-dash, copy, glossary, Knip) |
| `pnpm test` | exit 0, 44 files, 313 tests |
| `pnpm test:concurrency` | exit 0, 4 files, 4 tests |
| `pnpm test:e2e --trace off` (local headless shell via `PLAYWRIGHT_CHROMIUM_PATH`) | exit 0, 6 tests, including `@critical @loop` (5.2 s) |

## Per finding

| Finding | Closed | Alarm (mutation, result) | New defect |
|---|---|---|---|
| V20-1 JPEG trailer | Yes | Keep reading past the first EOI after a scan: 2 tests fail. Treat a restart marker as a scan end: 2 fail. | None. See notes. |
| V20-2 intake reach | Yes | M6 (`requests` policy `using (mode = 'test')`): 3 fail. M7 (`app_intake_caller()` true): 1 fail. M8 (custody intake branch without mode): 1 fail. M10 (`intake_letters` without mode): 1 fail. M11 (`events` policy `using (true)`): 3 fail. `app_current_open_intake_request_id` without `state = 'open'`: 1 fail. `custody_append` on `app_current_intake_request_id`: 1 fail. `intake_close` not updating state: 4 fail. | None. See notes. |
| V20-3 image bombs | Partly | Drop PNG header check: 2 fail. Drop JPEG SOF check: 1 fail. Drop body read cap: 1 fail. Drop header length sum cap: 1 fail. Drop crop side cap: 1 fail. Drop crop PNG check: 1 fail. | V22-1: the PNG check reads a header that pdf-lib's decoder does not use. |
| V20-4 page numbers | Yes | Number a crop by its page in its file only: 1 fail. Drop the per-file page bound: all pass (V22-2). | None |
| V20-5 completion race | Yes | Drop the `p_pages` comparison in `intake_complete`: 1 fails. | V22-3 (lock order, shared with V20-9). |
| V20-6 CSRF host | Yes | Drop the host check: 1 fails. Drop the local-origin check on `INTAKE_ORIGIN`: 1 fails. | None. Probed in real `wrangler dev`: `Host: attacker.example:8788` and `127.0.0.1:8788` both get 403 `ERR_CSRF_REJECTED` on `/dev/intake/api/letters`; `localhost:8788` gets 200. So miniflare keeps the client's Host in `request.url`, and the check works in the real runtime, not only in process. |
| V20-7 deploy guards | Yes | Drop the `APP_ENV` check: 1 fails. Hard-coded single-entry `DEPLOYED_WORKERS`: 1 fails. Comment naming the role in `account-policies.sql`, in `.github/workflows/ci.yml`, and in an untracked file: the boundary test fails each time. Nested login membership (`probe_login` to `probe_mid` to `pfp_intake_dev`) added to `create-roles.sql`: apply test fails. | None |
| V20-8 caps | Yes | M16, M17, M18, M19: each fails `intake-guards.test.ts`. | None |
| V20-9 open intake after delete | Yes | Drop the intakes update in `request_delete_data`: 1 fails. Return no discarded-intake keys: 1 fails. | V22-3 |
| V20-10 manual DB | Yes | Manual DB name set to `paperfulpost`: 1 fails. No path override in the Hyperdrive env vars: 1 fails. | None. See notes. |
| V20-11 embedded loop | Yes | `e2e/prototype-loop.e2e.ts` loads `embed-example.html#signer=...` and clicks inside `#signer`; passes. | None |

## Database: new functions, RLS, three-step completion

- `app_current_open_intake_request_id()` (`src/intake/intake-functions.sql:40`)
  is `security definer`, `search_path = public, pg_temp`. It builds on
  `app_current_intake_id()`, which still requires a non-superuser member
  of `pfp_intake_dev` and `mode = 'test'`. Every `pfp_intake_dev` policy
  (`requests`, `signature_fields`, `request_charges`, `events`,
  `event_outbox`, `files` select) and `app_current_intake_account_id()`
  (so `events` with check, `event_outbox` and the `files` insert policy)
  now use it. `app_current_intake_request_id()` is no longer granted to the
  role. Only `intake_result` (definer, read only) uses it, so a completed
  intake can still download its result and nothing else.
- `custody_append` intake branch (`src/custody/custody-functions.sql:61`):
  `id = app_current_open_intake_request_id() and mode = 'test'`. No
  account join is needed: the request ID is unique and was fixed by
  `intake_match` / `intake_match_hint`, which join `page_codes` to
  `requests` on ID, account and mode. `search_path` is unchanged and set.
- Can a closed intake regain reach? No. Every write path to `intakes.state`
  goes through `app_intake_for_update()`, which refuses any state but
  `open`, or through `request_delete_data`, which only sets `discarded`.
  Nothing sets a state back to `open`.
- Three-step completion (`src/intake/complete-intake.ts:93` to `106`) runs
  `intake_complete(outcome, pages)`, the shared transition, and then
  `intake_close(state)` in one `runIntakeTransaction`. `intake_complete`
  locks the intake (`for update` in `app_intake_for_update`) and then the
  request. Concurrent match, hint, discard or complete calls block and
  then see a closed intake. A failure at any step rolls the whole
  transaction back; the built result object is removed by the `catch`.
  So no state can be left half done. The test at
  `intake-guards.test.ts:46` shows the intake left `open` and the request
  still at `received` after a refused completion.
- `intake_close` (`intake-functions.sql:256`) requires the request to be
  in the step `intake_complete` chose. A completed signed request must
  also have its result file. Dropping that check passes all 31 intake
  tests. It backstops the `p_pages` comparison, which is alarmed, so this
  is accepted as defence in depth, as M5 and M9 were in verify-20. The
  role can call `intake_close` on its own, but it only closes an intake
  whose request is already in that state, so it gains no reach.
- `p_pages is distinct from app_intake_pages(id)`: the Worker sends
  `JSON.stringify(intake.pages)` from `intake_read`, which is the same
  function's output parsed by zod with the same three keys. jsonb
  equality ignores key order, and array order is fixed by
  `order by p.page, p.scan_page`. Correct.

### Definition files and no migration

Correct per `docs/process/generators.md`. That file requires a migration,
rollback and generator change for a data model change. 0308966 changes no
table, column or constraint. It changes only functions, grants and
policies in the repeatable definition files listed in
`src/database/definitions-registry.ts`. `applyDefinitions`
(`src/database/apply-database.ts:45`) drops every public policy and
function, then re-runs each definition file in registry order, then
re-owns and re-grants. `applyDatabase` runs it after migrations every
time: in `setup:local`, in the test database
(`src/test-utils/test-database.ts:61`), in the concurrency database, and
in the production apply that `apply-database.test.ts` exercises. The
`intake_complete(text)` to `intake_complete(text, jsonb)` signature change
is therefore safe: the old one is dropped by the loop.
`request_delete_data` now names `intakes`. That is fine because
definitions always run after every migration (0006 included). The
rollback test only rolls migrations back.

## JPEG parser (`src/pdf-worker/build-scan-result.ts:63` to `110`)

- Stuffed bytes: `FF00` does not end a scan. Fill: `FFFF` is skipped by
  stepping one byte. Restarts `FFD0` to `FFD7` do not end a scan. A
  mutation that ends at a restart fails the test.
- Progressive JPEGs: an SOS piece ends at the next real marker. The loop
  then reads the DHT, DQT or DRI segment, or the next SOS. APPn or COM
  between scans is dropped by `isKeptSegment`.
- EOI: an EOI before any scan is refused. The first EOI after a scan ends
  the file. A file whose last scan runs to the end with no marker is
  refused by `readSegmentAt` (`findScanDataEnd` returns null). The final
  `throw` after the loop is reached only when a file ends exactly at a
  segment boundary with no EOI. Making that `throw` a `return` passes the
  tests, but even then nothing after the image is kept, so there is no
  leak. Not a finding.
- Size: `readJPEGSize` reads the first SOF. pdf-lib's `embedJpg` reads
  the same first SOF, and the JPEG is copied, not decoded, in the Worker.
  A height of 0 (the DNL trick) is refused by `checkPhotoSize`.
- Pre-existing, unchanged by 0308966: `isKeptSegment` is a denylist (APPn
  and COM dropped, everything else kept, including `F0` to `FD`). No phone
  writes metadata there, so this is not a finding.

## Scripts

- `scripts/list-deployed-workers.cjs`: derives
  `^(src/server/api-worker\.ts|src/files/files-worker\.ts|src/pdf-worker/pdf-worker\.ts|src/vault/vault-worker\.ts|src/webhooks/webhooks-worker\.ts)$`
  from the six tracked configs. Every tracked Wrangler config is under
  `workers/*/`. A config that has no `main`, or that the line-comment
  stripper cannot parse, makes `.dependency-cruiser.cjs` throw, so lint
  fails loudly rather than open.
- `manual:wipe` (`scripts/wipe-manual.ts`): removes `.wrangler/manual`
  (relative to the package root, where pnpm runs scripts). It then calls
  `dropManualDatabase`, which runs exactly
  `drop database if exists paperfulpost_manual with (force)` (asserted by
  the test). The script body itself is not under test: replacing its call
  with a drop of `paperfulpost` passes. It is ten lines and reads
  correctly, so this is accepted. Not run here, since the Postgres cluster
  is shared with another checkout.
- Manual overrides: Wrangler 4.173 `applyHyperdriveEnvVars` gives
  `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_<binding>` precedence
  over `localConnectionString`. The four binding names (`DB_APP`,
  `DB_PUBLIC`, `DB_INTAKE_DEV`, `DB_QUEUE`) are distinct, so no Worker
  gets another's login.

## Findings

### V22-1: The PNG size check reads a header the decoder does not use

- Severity: minor (same reach as V20-3: local dev intake only, and an
  isolate killed for memory fails closed). V20-3 is only partly closed.
- Finding: `readPNGSize` (`src/pdf-worker/build-scan-result.ts:139`,
  called at line 189) reads the first chunk's IHDR. pdf-lib decodes PNGs
  with `@pdf-lib/upng`. Its `UPNG.decode` loop takes width and height
  from every IHDR chunk it meets, so the last one wins. It also
  decompresses each APNG frame at its `fcTL` width and height, with no
  limit. Probes, both through `/scan/result` on the in-process pdf app:
  - A 62 KB PNG with IHDR 100 x 100, then a second IHDR 8,000 x 8,000
    and a zero IDAT: status 200, +513 MB RSS, 2.9 s.
  - A 62 KB APNG whose `fcTL` says 8,000 x 8,000: status 200, +320 MB
    RSS.

  Both are far over a Worker's 128 MB and over the 6 MP budget the fix
  states. The crop path is not affected: zxing's PNG reader refuses a
  second IHDR.
- Fix: before `embedPng`, walk every chunk. Require IHDR first and only
  once. Refuse `acTL`, `fcTL` and `fdAT`, or any chunk outside an
  allowlist (IHDR, PLTE, IDAT, IEND, tRNS, gAMA, sRGB, cHRM, pHYs). Check
  the size from that single IHDR. Add one test for each probe.

### V22-2: The per-file page bound in crop numbering is unalarmed

- Severity: minor
- Finding: `numberScanPage` refuses `place.page > source.pages`
  (`src/intake/match-intake.ts:49`). Removing that bound passes every
  test. The test at `src/intake/intake-guards.test.ts:39` probes only
  `{ source: 1, page: 5 }` (the last file, where the intake's total page
  check also refuses) and a missing file. Without the bound,
  `{ source: 0, page: 3 }` in a two-page first file would silently become
  scan page 3, which is the second file's first page. That is the V20-4
  defect again.
- Fix: add `{ source: 0, page: 3 }` to that loop.

### V22-3: Opposite lock order between `request_delete_data` and the intake functions

- Severity: minor
- Finding: `request_delete_data` locks the request
  (`src/requests/requests-functions.sql:41` to `43`) and then updates the
  request's open intakes (line 75). `intake_complete` locks the intake
  (`app_intake_for_update`, `src/intake/intake-functions.sql:72`) and
  then the request (line 223). A delete of a canceled or expired request
  racing a Complete or Discard on its open intake can deadlock.
  Postgres aborts one transaction with 40P01, so the data stays
  consistent, but one caller gets an unmapped 500. The window is narrow
  and dev only.
- Fix: in `request_delete_data`, before the request's `for update`, run
  `perform 1 from intakes where request_id = p_request_id and state = 'open' for update`.
  That takes the locks in the intake functions' order, intake then
  request.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Each new test fails without its fix | Pass, one gap | V22-2. The `intake_close` result-file guard and the `wipe-manual.ts` body are unalarmed but are backstop or trivial code (accepted above). |
| 2 | Security controls | Pass, one gap | V22-1 |
| 3 | Migration, rollback, generators | Pass | No table change; definition files are re-applied on every `applyDatabase`. |
| 4 | Conventions, no em-dashes | Pass | Lint clean |
| 5 | No unplanned cost, processor, dependency, policy change | Pass | No policy file touched. `INTAKE_ORIGIN` is a local var of the dev-only config. |
| 6 | Deviations | Pass | "Unit 5p choices and departures" records the completion calls, crop numbering, caps, deploy guards, manual database and the delete_data change. |
| 7 | `Plan:` trailer | Pass | Present on 0308966 |

## Verdict

PASS: 0 blockers, 0 majors, 3 minors. Both majors from verify-20 are
closed with alarms that fail under each of the verifier's mutations. The
intake role reaches its one test request only while its intake is open.
Completion is atomic and cannot leave an intake half closed. JPEG results
end at the first EOI after a scan. V22-1 should be fixed before plan B
reuses `/scan/result`, because the PNG pixel budget is not yet enforced
against a crafted file.

## Response

All three minors are fixed. Each new or changed test was run with its fix
reverted (and the fix restored afterwards) and fails then.

| Finding | Fix | Alarm (fix reverted, result) |
|---|---|---|
| V22-1 | `keepPNGChunks` (`src/pdf-worker/build-scan-result.ts`) walks every chunk of a PNG before `embedPng`, after the first IHDR's size is checked. IHDR must be the first chunk and appear only once; `acTL`, `fcTL`, `fdAT` and any other critical chunk outside the allowlist (IHDR, PLTE, IDAT, IEND, tRNS, gAMA, sRGB, cHRM, pHYs) are refused with `ERR_UNSUPPORTED_MEDIA_TYPE`, param `file`. The PNG is rebuilt from the allowlisted chunks only, up to IEND: other ancillary chunks and anything after IEND are dropped. A chunk that runs past the file, or no IEND, is `ERR_PDF_UNPROCESSABLE`. `ERR_UNSUPPORTED_MEDIA_TYPE` is added to the pdf Worker's refusal codes (`pdf-worker-contract.ts`) so the intake relays it rather than logging a Worker failure. | Embedding the bytes unwalked: both probe tests in `build-scan-result.test.ts` (a 2 x 2 PNG with a second IHDR of 8,000 x 8,000; the same PNG with `acTL` and an 8,000 x 8,000 `fcTL`) fail, each getting status 200 and a PDF (the IHDR probe took 3.6 s). A third test embeds a still PNG with a `tEXt` chunk and bytes after IEND, so a walker that refuses valid files is caught. |
| V22-2 | `{ source: 0, page: 3 }` added to the refused places in `intake-guards.test.ts`. | Dropping `place.page > source.pages` in `match-intake.ts`: the test fails. |
| V22-3 | `request_delete_data` first locks the request's open intakes `for update` (found through the request held to the caller's account and mode), then the request, the order `intake_complete` takes them. A lock-order comment says why. | New `src/requests/delete-intake-lock-order.concurrency.test.ts`, run by `pnpm test:concurrency` on real connections as `pfp_intake_dev_login` and `pfp_app_login`. The intake transaction takes its intake lock with an `intake_match` that matches nothing (it goes through `app_intake_for_update` and reads no request row for update), `request_delete_data` starts on a canceled request and is waited on until it blocks, then the intake transaction runs `intake_complete`. With the old order Postgres reports `deadlock detected` and the test fails; with the fix Complete is refused with `ERR_TRANSITION_INVALID`, delete_data succeeds, and the intake ends `discarded` with no key. |

Command runs on the fix, before committing it:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 44 files, 316 tests |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (local headless shell via `PLAYWRIGHT_CHROMIUM_PATH`) | exit 0, 6 tests |

No process started for these runs was left running.
