# Verification 20: Plan 0002 paperfulpost exec A (unit 5p, prototype loop)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `4c1d350`, `4774658` (`claude/unit-5p-prototype`, PR 8) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FAIL (0 blockers, 2 majors, 9 minors) |

Scope: `git diff origin/main...claude/unit-5p-prototype` (77 files),
against the plan's "Unit 5p: prototype loop with stand-ins", its Tests
section "Prototype loop", and the Deviations entry "Unit 5p choices and
departures". Security first: dev-only isolation, the `pfp_intake_dev`
role and its definer functions, intake matching, untrusted input, and
crypto. Every probe and mutation below was reverted; `git status` was
clean afterwards and `dist-intake/` was rebuilt from the clean tree.

Runs on `4774658` (clean tree):

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | exit 0, lockfile up to date |
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 (ESLint, dependency-cruiser 266 modules, codes, em-dash, copy, glossary, Knip) |
| `pnpm test` | exit 0, 40 files, 289 tests |
| `pnpm test:concurrency` | exit 0, 4 files, 4 tests |
| `pnpm test:e2e --trace off` (local headless shell) | exit 0, 6 tests, including `@critical @loop` (5.9 s) |

## Dev-only isolation

What would have to go wrong for the dev intake to run in production,
and what stops each step:

| Path | Guard | Probe | Result |
|---|---|---|---|
| Deploy `workers/intake-dev` with `env.production` | No `env` block; `worker-config.test.ts` | C1: add `env.production` | Test fails |
| Give it a route or a URL | `workers_dev: false`, `preview_urls: false`, no route; same test | C2: add `routes`; C3: `workers_dev: true` | Test fails both |
| Set `APP_ENV` in its config | Top-level `APP_ENV` banned for every config | C5: `vars.APP_ENV = local` | Test fails |
| Bind it from the API | No other config may name `intake` | C4: service binding to `pfp-intake-dev` in `workers/api` | Two tests fail |
| Import `src/intake/` from a deployed Worker | `dev-intake-never-deployed` (reachable) | I2: transitive import via `requests-contract.ts`; I3: dynamic `import()` in `api-worker.ts` | Lint fails both |
| Name `pfp_intake_dev` in other code | `intake-boundary.test.ts` | C6: comment naming it in `src/server/api-context.ts` | Test fails |
| Deploy anyway with no env (top-level `wrangler deploy -c`) | `APP_ENV` must be `local` or `test`, read per request (fails closed when unset); hyperdrive ID `0...05` does not exist; no route | A1: remove the `APP_ENV` check | All 289 tests pass (V20-7) |
| Serve the page from the API | API's Vite input is `signer.html` only (`vite.config.ts:18`); `dist-intake/` named only by the intake config | Read | Holds |
| Log in as the role in production | `pfp_intake_dev` is `nologin noinherit` in every database; a login exists only in `create-local-roles.sql` | Read | Holds, but unalarmed (V20-7) |
| Fake mail in live mode | `sendLetter` refuses non-test sealing; the API logs and leaves the request at `printing` | M19: remove the refusal | 26 tests pass (V20-8) |

The fake mail provider does run in the production API Worker for
test-mode mailed requests, as the plan says (R4-6); its letters can be
listed and opened only through `intake_letters`, granted only to
`pfp_intake_dev`. The pdf Worker's new `/scan/inspect` and
`/scan/result` routes are in the deployed pdf Worker, reachable only by
service binding; the only caller is the intake-dev Worker.

Conclusion: no single edit gets the dev intake deployed and reachable
without failing a test or lint, except removing the `APP_ENV` check,
which is one of four layers.

## Database

Migration `0006_prototype_loop.sql` adds `intakes`, `intake_pages`, and
`letter_object_key` / `mail_tracking_id` on `requests` with the
`requests_letter` check. The down file drops them; `apply-database.test.ts`
rolls back through 0006 to nothing and applies again (21 tables).
Generators `generateIntake`, `generateClosedIntake`, `generateIntakePage`
and `generateRequestInMail` are in the same commit and pass the 300-seed
validity test. Classification covers both tables (`data_key_wrapped`
restricted). `function-grants.json` lists all eight `intake_*` functions
and `custody_append` for `pfp_intake_dev`; the catalog test pins the
helper grants and the direct-write allowlist, and still forbids reading
any token HMAC (the role's `requests` select grant omits the three).

Every definer function sets `search_path = public, pg_temp`.
`intake_match` and `intake_match_hint` join `page_codes` to `requests` on
ID, `account_id` and `mode`, filter `c.mode = 'test'`, and require
`app_request_accepts_return`. `app_intake_caller` honours `pfp.intake_id`
only for a non-superuser member of `pfp_intake_dev`.

RLS probe (throwaway test, removed): as `pfp_intake_dev` with
`pfp.intake_id` set to an intake matched to request A of account 1, with
request B of account 2 present:

- `select id from requests`: A only. `update` on B: 0 rows. On A: 1 row.
- `events`, `request_charges`: A's rows only. `files`: none yet.
- `intakes`, `page_codes` directly: permission denied.
- `custody_append(B, ...)`: `ERR_NOT_FOUND`.
- With `pfp.intake_id` empty: no requests.
- As `pfp_app` with `pfp.intake_id` set: cannot call the intake helpers.
- After the intake is discarded: A is still readable, still updatable
  (1 row), and `custody_append(A, ...)` still appends with actor
  `intake_dev:itk_...` (V20-2).

So the policies hold today, but see V20-2: no test would notice them
widening.

## Intake matching

- Server decode: the crop is decoded with zxing in the Worker; exactly
  one valid QR symbol, a `PT` test code, equal to the browser's claim,
  or the page fails. M3 (drop the claim check) fails the suite.
- Cross-account and cross-mode code rows match nothing (V2-6). M1 (drop
  the account join) and M2 (drop the mode filter and join) fail.
- Two requests: within one call or across calls (the intake's earlier
  request is seeded into `found`), the call rolls back, the intake is
  discarded and the answer is 409 with both IDs. M4 (drop the SQL
  mismatch check) fails; M5 (drop the TypeScript `found.size > 1`) passes
  because the SQL check backstops it. Acceptable as defence in depth.
- Hints: only against the fixed request, or the typed `sr_` ID; a typed
  ID that differs from the fixed request matches nothing; 40-bit hint
  bound to its page number.
- Refused states: canceled, completed, expired, data-deleted and live are
  refused at completion (tested); `intake_match` also ignores codes of
  requests that cannot take a return, so a replayed scan of a completed
  request matches nothing. A completed or discarded intake is refused by
  `app_intake_for_update` for match, hint, complete and discard. M9 (drop
  `app_request_accepts_return` from `intake_complete`) passes because the
  shared transition also refuses those moves; acceptable.
- Missing page: a signed scan missing one of three pages goes to
  `requires_action` / `missing_page` (tested). A decoded crop that
  matches nothing is shown as unmatched with a hint form, not listed in
  `failed`; acceptable.
- Weak spots: the browser numbers scan pages (V20-4); completion reads the
  intake outside its closing transaction (V20-5).

## Untrusted input

- Magic bytes: ZIP and HTML refused with nothing stored (M13 fails the
  suite). PDF pages are counted by the pdf Worker behind the inflate
  guard and the bounded parser (`loadScanPDF`).
- Caps: 20 MB total and 50 pages are enforced (read) but unalarmed (V20-8).
- `/scan/result`: PDF pages go through unit 3's allowlisting copier;
  PNGs are decoded and re-encoded by pdf-lib; JPEGs are rewritten
  keeping only decoding segments. Probe results: bytes after the JPEG's
  EOI survive into the result (V20-1); a 140 KB PNG of 12,000 x 12,000
  pixels costs 579 MB and 6.5 s to embed (V20-3). The EXIF orientation
  reader stays in bounds on hostile offsets (reads past the end yield 0;
  entries are bounded by the segment and 512).
- Renderer: `sandbox allow-scripts` on the iframe and as a CSP
  `sandbox` directive on the renderer document, so it has an opaque
  origin; `script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self'`.
  pdfjs-dist 6.5.438 has no `isEvalSupported` option and no eval path
  (no `isEvalSupported` or `new Function(` in the built files). The page
  reads only messages whose source is the frame's window and whose origin
  is `null`; the renderer reads only messages from its parent and answers
  to `location.origin`, which is URL-based and so names the page's own
  origin. The page posts to `*`, but its own `frame-src 'self'` stops the
  frame navigating elsewhere. Removing both sandbox layers fails the
  `@loop` e2e (the page then ignores the frame's non-null origin), so the
  isolation has an indirect alarm.
- CSRF: every POST goes through `readJSONBody`, which calls `checkCSRF`
  first (M12 fails the suite); but the expected origin comes from the
  request's own Host (V20-6).

## Crypto

- Scans: sealed on arrival under a per-intake data key, subject account
  `intake`, mode `test`, kind `intake_scan`, object ID the object key.
  Closing (complete, missing page, discard) nulls the wrapped key in the
  same statement (`intakes_closed` check) and the Worker removes the
  objects. Gap: an open intake matched to a request whose data is then
  deleted keeps its scans (V20-9).
- Letters: sealed under the request key, kind `letter`, bound to the
  object key; `request_delete_data` and `request_object_removed` return
  and clear `letter_object_key` (M15 fails the suite).
- Results: sealed under a file key of their own as `purpose: scan`
  (recorded deviation), linked through `result_scan_file_id`, which
  `request_delete_data` already shreds and returns.

## Mutations not listed above

| # | Mutation | Result |
|---|---|---|
| M6 | `intake_dev_request` on `requests`: `using (mode = 'test')` (every test request) | All tests pass (V20-2) |
| M7 | `app_intake_caller()` always true | All tests pass (V20-2) |
| M8 | `custody_append`: drop `mode = 'test'` on the intake branch | All tests pass (V20-2) |
| M10 | `intake_letters`: drop `r.mode = 'test'` | All tests pass (V20-2) |
| M11 | `intake_dev_request` on `events`: `using (true)` | All tests pass (V20-2) |
| M14 | Keep every JPEG segment | Fails (GPS test) |
| M16 | Drop the 50-page total check in `openIntake` | All tests pass (V20-8) |
| M17 | Drop the 20 MB total check in `openIntake` | All tests pass (V20-8) |
| M18 | Drop `MAX_SCAN_PAGES` in `loadScanPDF` | All tests pass (V20-8) |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Partial | Every planned test exists and passes. The role's RLS reach and several caps have no alarm (V20-2, V20-7, V20-8). The loop opens the signer page directly, not embedded (V20-11). |
| 2 | Security and privacy controls implemented | Partial | Isolation, CSRF, sandboxing and sealing as planned. JPEG trailer leak (V20-1), PNG bomb (V20-3), Host-derived origin (V20-6). Test data is synthetic. |
| 3 | Migration, rollback, generator changes | Pass | Up, down, generators, classification and grants in the same commit. |
| 4 | Non-lint conventions | Pass | Comments say why; no em-dashes; copy keys are placeholders. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | `pdfjs-dist` 6.5.438 is planned (dev). No processor. No policy file touched. The CI nightly run is CI time, not idle cost. `PAGE_CODE_PEPPER` is a new production API secret for plan B's runbook. |
| 6 | Deviations listed | Pass | 17 sub-entries under "Unit 5p choices and departures" (the brief said 14), plus the field-transform handoff; assessed below. One unrecorded (V20-11). |
| 7 | `Plan:` trailers present | Pass | Both commits. |
| 8 | Token actuals | Not measured | "not measured, subagent, no counter available", as for units 1 to 4. |

## Deviations

| Entry | Assessment |
|---|---|
| Status names (`awaiting_signer` / `in_mail`; failure leaves `printing`) | Acceptable: matches the lifecycle and the status check. |
| Result file key (own file key, `purpose: scan`) | Acceptable: per-file crypto-shredding and `GET /v1/files/{id}` need it. |
| Page code pepper (`PAGE_CODE_PEPPER`) | Acceptable and an improvement: the intake never holds the signer link pepper. Plan B's runbook must add the secret to the API. |
| Intake identity (`pfp.intake_id`, RLS to one request, actor `intake_dev:`) | Acceptable in design; untested and too wide after close (V20-2). |
| One call per batch of crops; 409 discards | Acceptable; matches "nothing is written". |
| Upload body as JSON base64 | Acceptable: one CSRF check; size bounded after decode. |
| Renderer (no eval option in pdfjs 6, main-thread pdfjs, print intent, ACAO `*` on assets, second parser exception) | Acceptable: verified no eval path; assets hold no data. |
| Rule 29 exception `intake-api-client.ts` | Acceptable, as planned. |
| Result regeneration in the pdf Worker (JPEG segment rewrite instead of decode) | Acceptable in approach, but the rewrite keeps trailing data (V20-1) and the PNG path has no dimension cap (V20-3). |
| Scan simulator fields without the 96% transform | Acceptable; handed to plan B. |
| No `/v1` route serves file content | Acceptable. |
| Old `signer_url` check via `POST /signer/session` 404 | Acceptable: it checks the real revocation. |
| Webhook receiver keeps raw bodies | Acceptable: local tool. |
| Deploy guard (four layers) | Acceptable; one layer unalarmed, and the guards can drift (V20-7). |
| Manual path (separate R2 and KV, shared Postgres) | Acceptable for the signature image; the wipe leaves database rows (V20-10). |
| CI runs `@loop` on main pushes and nightly only | Acceptable: PRs still run the other critical tests; a PR can break the loop until main. |
| Two complexity splits | Acceptable: behaviour unchanged (create and advance tests pass). |

## Findings

### V20-1: Bytes after a JPEG's end of image survive into the result file

- Severity: major
- Finding: `readSegmentAt` treats SOS as running to the end of the file
  (`src/pdf-worker/build-scan-result.ts:67`), and `stripJPEGMetadata`
  (line 107) copies that whole piece. Anything appended after EOI is
  therefore kept and embedded by `embedJpg`. Probe: a JPEG followed by
  `FFD9` and an appended `FFD8 FFE1 ... Exif ... SYNTHETIC-GPS-TRAILER`
  block went through `/scan/result` with status 200, and the result PDF
  contains the trailer text. Phones append data after EOI routinely: MPF
  secondary images and Ultra HDR gain maps (each a JPEG that may carry
  its own EXIF), motion photo video (which can carry location), vendor
  trailers. The plan says photos lose EXIF at step 6, and plan B builds
  the real intake on this code; the GPS test only covers APP1 in the
  primary image.
- Fix: end the SOS piece at the first EOI marker in the entropy-coded
  data (skip `FF00` stuffing and `FFD0` to `FFD7` restarts; also handle
  later SOS and table segments of a progressive JPEG), drop everything
  after it, and refuse a file with no EOI. Add a test with an appended
  EXIF trailer like the probe's.

### V20-2: The intake role's row-level reach has no breakage alarm, and outlives the intake

- Severity: major
- Finding: the Deviations entry justifies running the shared transition
  as `pfp_intake_dev` by "RLS policies let it reach only the one test
  request its intake matched" (`src/intake/intake-functions.sql:289` to
  `316`, helpers at lines 15 to 37). The probe confirms that today, but
  M6 (the `requests` policy widened to every test request), M7
  (`app_intake_caller()` always true, so any role setting
  `pfp.intake_id` is the intake), M8, M10 and M11 each pass all 289
  tests. Separately, `app_current_intake_id()` (line 23) ignores the
  intake's state, so a completed or discarded intake keeps select and
  update on its request and can still append custody events (probe).
  Only the Worker's code paths stop that today.
- Fix: add one integration test that, as `pfp_intake_dev` with
  `pfp.intake_id` set, reads and updates `requests`, `events`,
  `request_charges`, `files` and calls `custody_append`, showing only
  the matched test request is reachable, nothing with an empty, foreign
  or closed intake ID, and nothing for `pfp_app` with `pfp.intake_id` set.
  Limit the write policies (or `app_current_intake_id` for writes) to
  `state = 'open'`, keeping `intake_result` readable for completed
  intakes.

### V20-3: Image bombs in `/scan/result` and in crop decode

- Severity: minor
- Finding: `addPhotoPage` calls `embedPng` with no dimension check
  (`src/pdf-worker/build-scan-result.ts:128`); pdf-lib inflates the whole
  image. Probe: a 140 KB grey PNG of 12,000 x 12,000 pixels took 6.5 s
  and 579 MB of resident memory in Node, far over a Worker's 128 MB.
  `/scan/result` also reads its body with no total cap
  (`src/pdf-worker/create-pdf-app.ts:22`, route at line 72); the header
  schema allows 50 sources of 20 MB each
  (`src/pdf-worker/pdf-worker-contract.ts:31`). The intake-dev Worker's
  crop decode passes up to 4 MB of base64 to zxing with no dimension cap
  (`src/intake/decode-qr-crop.ts:17`). Reach today is the local dev
  intake only, and an isolate killed for memory fails closed, so minor.
- Fix: read PNG IHDR and JPEG SOF dimensions before embedding and refuse
  over a pixel budget that fits the Worker; enforce the sum of source
  lengths at most `MAX_SCAN_BYTES` in `readScanHeader`; cap crop
  dimensions (a QR crop needs no more than about 2,000 pixels a side).

### V20-4: Scan page numbers come from the browser

- Severity: minor
- Finding: the page numbers crops by adding each file's rendered
  `page_count` (`src/intake/intake-page.tsx:88` and `89`). A file the
  renderer fails on counts 0, and pdfjs and pdf-lib can disagree on a
  malformed PDF's page count, so every later file's crops get the wrong
  scan page. The server checks only that the number is within the
  intake's total, never which scan page a crop came from, and the result
  file is built from these numbers (`locateScanPage` in
  `src/intake/complete-intake.ts`). The result can then hold the wrong
  scan page for a matched request page, with `missing_pages` at 0.
- Fix: return each source's page count from the server and number scan
  pages from it, or send `(file index, page)` and let the server compute
  the scan page, refusing a page beyond its own count. For plan B, check
  each crop against a server render of the page it claims.

### V20-5: Completion reads the intake outside its closing transaction

- Severity: minor
- Finding: `completeIntake` reads pages and `missing_pages` in one
  transaction (`src/intake/complete-intake.ts:97` and `98`), builds the
  result, then closes in another. A hint or match call in between can
  make `intake_complete` see no missing page while no result was built
  (completed `signed` with `result.scan` null; no check forbids it), or
  build the result from a page map that has since changed.
- Fix: pass the page set the result was built from (or its hash) to
  `intake_complete` and refuse on mismatch, or add a check that a
  completed signed request has a result file.

### V20-6: The CSRF origin is taken from the request's own Host

- Severity: minor
- Finding: `readJSONBody` calls `checkCSRF(c.req.raw, new URL(c.req.url).origin)`
  (`src/intake/create-intake-dev-app.ts:50`). With DNS rebinding a page on
  `http://attacker.example:8788` that resolves to 127.0.0.1 sends Origin
  and Host that agree, so its POSTs pass, and its GETs of
  `/dev/intake/api/letters` and letter PDFs are same-origin reads. The
  plan says "Origin equals the intake's own origin"; the API uses a
  configured origin. Local only, and the manual path handles a real
  signature, so worth closing.
- Fix: a fixed intake origin (`http://localhost:8788`, a var in the
  intake config) for `checkCSRF`, and refuse any request whose Host is
  not that origin's host.

### V20-7: One deploy guard is unalarmed and the others can drift

- Severity: minor
- Finding: removing the `APP_ENV` check
  (`src/intake/intake-dev-worker.ts:39`) passes every test. The
  dependency-cruiser rule names deployable Workers by a fixed list
  (`.dependency-cruiser.cjs:23`), so a new Worker entry is not covered.
  `intake-boundary.test.ts:21` allows any `.sql` file and scans only
  `src`, `scripts`, `workers` and `drizzle`, so a login grant in
  `create-roles.sql` (applied to production) or a CI file would pass. No
  test checks that a non-local `applyDatabase` leaves no login role a
  member of `pfp_intake_dev` (`src/database/apply-database.test.ts:13`).
- Fix: move the `APP_ENV` and deps reading into a module the test can
  import without the wasm import, and test that `production` and an
  unset value refuse; test that `DEPLOYED_WORKERS` matches every
  `wrangler.jsonc` `main` except intake-dev; allow only the named SQL
  files; assert after `applyDatabase(runner, { local: false })` that no
  `rolcanlogin` role is a member of `pfp_intake_dev` or `pfp_admin_dev`.

### V20-8: Upload caps and the fake mail live refusal are unalarmed

- Severity: minor
- Finding: M16 and M17 (`src/intake/open-intake.ts:41` to `52`), M18
  (`MAX_SCAN_PAGES` in `loadScanPDF`, `src/pdf-worker/inspect-pdf.ts`)
  and M19 (`src/mail/mail-contract.ts:36`) each pass the suite. The plan
  states the 20 MB and 50-page caps as part of step 1.
- Fix: one test per cap (51 photos, a 51-page PDF, over 20 MB in all,
  each refused with nothing stored) and one that `sendLetter` refuses a
  live sealing context.

### V20-9: An open intake keeps its scans after the request's data is deleted

- Severity: minor
- Finding: if `delete_data` runs on a matched request while its intake
  is open, `intake_complete` refuses with `ERR_REQUEST_DATA_DELETED`
  (`src/intake/intake-functions.sql:206`) and the intake stays open with
  its key and its sealed scans, until someone presses Discard. Nothing
  else closes it.
- Fix: on that refusal discard the intake in the same call, or have
  `request_delete_data` close open intakes matched to the request and
  return their object keys.

### V20-10: The manual wipe leaves the manual run's database rows

- Severity: minor
- Finding: `pnpm manual:wipe` deletes only `.wrangler/manual`
  (`scripts/wipe-manual.mjs:7`); the manual stack uses the shared local
  Postgres (`scripts/run-dev.mjs:43`). Requests created during a manual
  run keep their sealed signer name, address and metadata, which an
  agent can open with the local KEKs in `workers/vault/.dev.vars`. If
  Rafael uses his own details, rule 8 is at risk. The scan itself is
  covered.
- Fix: have the README say to use only synthetic signer details on the
  manual path, or have the wipe also delete the manual run's requests
  (or run the manual stack on its own database).

### V20-11: The loop does not use the embedded signer page

- Severity: minor
- Finding: the plan's Tests say "download the PDF from the embedded
  signer page"; `e2e/prototype-loop.e2e.ts:84` opens the signer URL
  directly. Embedding has its own e2e tests, so coverage is not lost,
  but the change is not in Deviations.
- Fix: record it under "Unit 5p choices and departures", or load the
  signer page through the stand-in embedder.

## Verdict

FAIL: 0 blockers, 2 majors (V20-1, V20-2), 9 minors. The dev intake
cannot be deployed or reached in production without failing a test or
lint (one of four layers is unalarmed), and the match logic, refused
states, CSRF and sealing behave as planned. V20-1 is a real privacy
defect in code plan B will reuse; V20-2 leaves the role's isolation,
which a recorded deviation relies on, with no alarm.

## Response

Every finding is fixed on `claude/unit-5p-prototype`. Each new test was
run against the code without its fix (the fix reverted, or the
verifier's mutation reapplied) and failed, then passed with it. All the
changes to the database are in repeatable definitions
(`intake-functions.sql`, `custody-functions.sql`,
`requests-functions.sql`); no table changed, so migration 0006, its down
file and the generators are unchanged.

| Finding | Fix | Alarm |
|---|---|---|
| V20-1 | `listJPEGSegments` (`src/pdf-worker/build-scan-result.ts`) reads each SOS segment through its entropy-coded data (skipping `FF00` stuffing, `FFD0` to `FFD7` restarts and `FFFF` fill), keeps reading tables and later scans of a progressive JPEG, and ends at the first EOI after a scan; nothing after it is read or kept. A file with no scan or no EOI is refused (`ERR_PDF_UNPROCESSABLE`). APPn and COM after the first scan are dropped too. | `build-scan-result.test.ts`: a JPEG with an appended second image carrying EXIF and a vendor trailer gives a result with neither, scan data (stuffing and restart included) kept whole; a JPEG with no EOI is refused. The intake GPS fixture now ends in EOI. |
| V20-2 | A new `app_current_open_intake_request_id()` returns the matched request only while the intake is `open`. Every `pfp_intake_dev` policy (select and write), `app_current_intake_account_id` and `custody_append`'s intake branch use it. Completion is now `intake_complete(outcome, pages)` (decides, intake still open) then the shared transition then `intake_close(state)` in the same transaction, since the transition needs the open intake's reach. `app_current_intake_request_id` is no longer granted to the role (only `intake_result`, a definer function, uses it). | `src/intake/intake-access.test.ts`, as `pfp_intake_dev` with `pfp.intake_id` set: reads `requests`, `events`, `request_charges`, `files`, updates `requests` and calls `custody_append`; only the matched test request is reached; nothing with an empty or unknown intake ID, a discarded intake, or a matched request turned live; `pfp_app` with `pfp.intake_id` set cannot append or call `intake_read`; `intake_letters` lists no live letter. M6, M7, M8, M10, M11 and "closed intake keeps its reach" each fail it. |
| V20-3 | `/scan/result` reads its body through `readScanBody`, refusing past `MAX_SCAN_BYTES` (also a `content-length` over it), and `readScanHeader` refuses source lengths over `MAX_SCAN_BYTES` in all, both `ERR_FILE_TOO_LARGE`. A PNG's IHDR and a JPEG's SOF are read before embedding: at most 10,000 pixels a side, 6 megapixels for a PNG (pdf-lib decodes it, about 10 bytes a pixel), 50 for a JPEG (copied, not decoded); over is `ERR_FILE_TOO_LARGE`. Crops (`checkCropSize` in `decode-qr-crop.ts`) must be PNG (`ERR_UNSUPPORTED_MEDIA_TYPE`) of at most 2,000 pixels a side (`ERR_FILE_TOO_LARGE`), param `crops`, before zxing sees them. | `build-scan-result.test.ts`: a 12,000-square PNG, a 3,000-square PNG, a JPEG 12,000 a side, a header over the cap and a body over the cap are refused. `intake-guards.test.ts`: a 3,000-square crop and a non-PNG crop are refused. |
| V20-4 | A crop now names `source` (its file, 0-based) and `page` (in that file); the page no longer numbers scan pages. The server numbers them from the page counts it took at upload (`numberScanPage` in `match-intake.ts`) and refuses a file or page the intake does not have (`ERR_INVALID_REQUEST`). A file the renderer fails on, or counts differently, cannot shift another file's pages. | `intake-guards.test.ts`: crops from the second of two files land on scan pages offset by the first file's server count; a page past its file, and a file that does not exist, are refused. |
| V20-5 | The Worker passes the page set it read and built the result from to `intake_complete`, which locks the intake (`app_intake_for_update`) and refuses with `ERR_TRANSITION_INVALID` if the intake's pages differ; the decision, transition and close then run in that one locked transaction. `intake_close` also refuses to close a completed signed request with no result file. | `intake-guards.test.ts`: a hint matching the last page while the result is being built makes completion refuse, leaving the intake open, the request received and no result stored; completing again builds the result from every page. Dropping the comparison fails it. |
| V20-6 | The intake's origin is configured (`INTAKE_ORIGIN = http://localhost:8788` in its Wrangler vars, required to be a local http origin) and is the origin `checkCSRF` expects; any request whose host is not that origin's host is refused with `ERR_CSRF_REJECTED`, so a rebound host name can neither post nor read letters. | `intake-guards.test.ts`: a POST and a GET of `/letters` on `attacker.example:8788` are refused and nothing is stored; `read-intake-deps.test.ts`: no origin or a public one refuses to start. With the host check in place, the `checkCSRF` origin alone is defence in depth (a mutation of only that is masked by the host check). |
| V20-7 | The env reading moved to `src/intake/read-intake-deps.ts` (no wasm import). The dependency-cruiser rule's Worker list is read from every `workers/*/wrangler.jsonc` but the dev intake's (`scripts/list-deployed-workers.cjs`). `intake-boundary.test.ts` reads every file git sees (tracked or not, `.github` included, docs excluded) and allows only the three named SQL files. `apply-database.test.ts` checks a production apply leaves no non-superuser login role a member (direct or nested) of `pfp_intake_dev` or `pfp_admin_dev`, and that a local apply adds exactly their two logins. | `read-intake-deps.test.ts`: `production` and unset `APP_ENV` refuse, `local` and `test` run (removing the check fails it). `worker-config.test.ts`: the rule's pattern equals the one derived from the configs, and a Worker added in a scratch config tree is covered. A comment naming the role in another SQL file and in `ci.yml` fails the boundary test; a login granted into the role in `create-roles.sql` fails the apply test. |
| V20-8 | No code change needed. | `intake-guards.test.ts`: a 51-page PDF (`ERR_PDF_TOO_MANY_PAGES`, M18), two 26-page PDFs (`ERR_FILE_TOO_LARGE`, M16) and two JPEG files over 20 MB in all (`ERR_FILE_TOO_LARGE`, M17) are refused with nothing stored; the fake provider refuses a live sealing context and stores nothing (M19). Each mutation fails it. 51 photos are refused earlier by the upload schema's 50-file limit. |
| V20-9 | `request_delete_data` discards every open intake matched to the request (state `discarded`, key dropped, closed) in its transaction, and returns the object keys of every discarded intake of the request, also on a repeat call, which the API removes as it removes the request's own objects. | `intake-guards.test.ts`: delete_data on a canceled request with an open matched intake discards it, drops its key and removes its scan. |
| V20-10 | `pnpm manual` now runs on its own database, `paperfulpost_manual`: `run-dev.mjs --manual` sets `PFP_MANUAL=1`, runs `setup:local` and `db:seed` against it (the seed's key goes to `tmp/manual-seed.json`), and points every Hyperdrive binding at it through Wrangler's `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_<binding>`. `pnpm manual:wipe` (`scripts/wipe-manual.ts`) deletes `.wrangler/manual/` and drops the database. README updated. Run locally: setup, seed and wipe against the local Postgres. | `worker-config.test.ts`: every Hyperdrive binding of every config gets an override naming the manual database with its own login, and the wipe drops exactly `paperfulpost_manual`. |
| V20-11 | The loop now downloads the stamped PDF from the signer page embedded in the stand-in embedder (`e2e/prototype-loop.e2e.ts`), as planned. | The `@loop` e2e. |

The plan's "Unit 5p choices and departures" records the new completion
calls, crop numbering, caps, deploy guard additions, manual database and
the delete_data change.

Runs after the fixes:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 44 files, 313 tests |
| `pnpm test:concurrency` | exit 0, 4 files, 4 tests |
| `pnpm test:e2e --trace off` (local headless shell) | exit 0, 6 tests, including `@critical @loop` |
