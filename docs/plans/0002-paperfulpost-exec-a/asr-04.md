# ASR 04: Plan 0006a paperfulpost core API (execution plan A)

| Field | Value |
|---|---|
| Plan | `docs/plans/0006a-paperfulpost-exec-a/plan.md` at commit `0433d88` (revision 4) |
| Reviewer | Claude Code subagent, Opus tier (claude-opus-5-5) |
| Date | 2026-12-16 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R3-1 | Resolved | Unit 3 now states the parent's lifetime rule: valid only in `awaiting_signer`, `processing`/`received` or `requires_action`, and nothing for `completed`, `canceled` or `expired`. The revocation test adds "`advance` to `completed`" for the cookie, `signer_url` and `pdf_url`, and the unit 5p loop checks the old `signer_url` returns 404 after a real completion. |
| R3-2 | Resolved | `delete_data` now deletes `metadata_index` rows and nulls `name_hmac` and `address_hmac`; the retention cell reads "Until `delete_data` or the request's retention"; the test covers the old filter value and the `409` on an open request. |
| R3-3 | Resolved | The signer page is a Vite-built React page from copied `src/ui` components and tokens. I checked `origin/main`: `button.tsx`, `notice.tsx` and `form-controls.tsx` import only `@/ui/class-names` and npm packages. The rule 29 exception is recorded under Deviations. (Unit 5p reopens the same question for a second page; see R4-1.) |
| R3-4 | Resolved | `http-security.ts`, `queues-contract.ts` and `eslint.config.mjs` moved to "Trimmed in unit 0" with the requested changes. |
| R3-5 | Resolved | `docs/glossary.md` is created in unit 0 with banned synonyms, wired to `id-denylist` and cspell. |

Minors R3-6 to R3-13 are all addressed: `AUDIT_WEBHOOK_ENDPOINT_DELETED` and the `audit_events` append-only test; `enqueued_at` with a 5-minute re-enqueue and a unique (outbox ID, endpoint ID) row; `recordEvent` as the single event writer with a `check-codes.mjs` check; headings match the table; `listen` backs off and exits; `unpdf` first; the spike fallback split by cause; unit 4 is Opus. I rechecked the total: 220 + 400 + 380 + 150 + 190 + 230 + 380 + 650 + 440 + 140 + 280 = 3,460k.

## Findings

### R4-1: The dev intake page has no specified home, and its gate is a runtime check inside a production-bound Worker

- Severity: major
- Category: security
- Finding: Unit 5p adds an unauthenticated, state-changing page that uploads files and completes requests, gated only by `APP_ENV`. The plan does not say which Worker serves it, where its code lives, or how its browser code is built. Every option the text leaves open has a problem:
  - If it lives in the API Worker, its code, its `pfp_intake_dev` wiring and `zxing-wasm` ship in the production bundle, and a single wrong `APP_ENV` value exposes it. Under Workers static assets, its HTML and script would be served from the asset directory before any Worker code runs, so the route-level 404 would not cover them unless the path is in `run_worker_first`.
  - Unit 0 says "Vite kept for one entry, the signer page", and the rule 29 exception names `src/signer/signer-api-client.ts` as "the page's one fetch boundary". The intake page is a second React page that must `fetch` (to send crops and the scan). As written it fails the copied lint rule, or breaks rule 29 without the recorded exception conventions require. This is the R3-3 problem again, for the second page.
  - The trimmed `checkCSRF` applies "only to the cookie-bearing `/signer/*` routes", so the intake's form POSTs have no CSRF or Origin check. Any website Rafael visits while the dev server runs can post a cross-site form to `localhost` and complete or refuse his test requests. Low impact on its own, but it is the default-deny gap the checklist asks about.
  - OnlyHuman already has the template for this: `workers/devtools/wrangler.jsonc` is a separate Worker, "Local only: fake checkout, mailbox, pretend DNS. No production environment", with its own Hyperdrive role (`oh_devtools_login`). Rule 14 says the first slice of a kind is the template and diverging needs a reason in the plan. Unit 5p gives none. Plan A's "Not copied" list does not mention `src/devtools` at all.
- Evidence: Unit 5p: "**Dev intake page** at `/dev/intake`, served only when `APP_ENV` is `local` or `test` and refused with 404 otherwise (a test checks the production config)." and "It has no login and binds only to localhost". Unit 0: "`vite.config.ts` and `src/ui/tokens.css` (R3-3): Vite kept for one entry, the signer page". Unit 0: "its browser `fetch` calls live in `src/signer/signer-api-client.ts` ... that file is the page's one fetch boundary and the lint rule's allowed path is changed to it." `origin/main:workers/devtools/wrangler.jsonc` line 1: "Local only: fake checkout, mailbox, pretend DNS. No production environment". `origin/main:workers/web/wrangler.jsonc`: `"assets"` with `"run_worker_first": [ "/api/*", ... ]`.
- Suggested fix: Put the intake in its own dev-only Worker on OnlyHuman's devtools pattern (for example `workers/intake-dev/`, `src/intake/intake-dev-worker.ts`), with no `env.production` block, its own Hyperdrive login for `pfp_intake_dev`, and its own Vite entry and asset directory that the API Worker's assets never include. Record its fetch boundary file as a second rule 29 exception. Keep the match logic (crop decode, page code lookup) in plain modules plan B can import. Apply `checkCSRF` (Origin equals the intake's own origin) to its POSTs. Replace the "404 under the production config" test with checks that fail on the real risk: no deploy config names the intake Worker, and no API Worker module imports the intake Worker or `pfp_intake_dev`.

### R4-2: `intake_complete` and the scan's path are unspecified, so the core loop can complete the wrong thing

- Severity: major
- Category: correctness
- Finding: The plan calls QR match "the product's core correctness path, and plan B builds on it", but specifies only how the crop is decoded. It does not say what happens between "upload" and "completed":
  - **When and how the full scan is stored.** The browser sends crops. "Accept ... stores the scan as the result `file_`", so the whole scan reaches the server at some point. The security table says it is "encrypted per request through the vault", but no request is known until the match. The parent seals intake uploads under a per-intake key and writes "one derived scan per request holding only that request's pages" at the Split step. Unit 5p skips Split, and its Deviations line lists only "roles, content check and attestation". So the text allows either plaintext held before the match or a whole multi-request scan sealed under one request's key.
  - **A scan with pages from two requests or two accounts.** With no Split, one request's caller receives the other's pages as its result file. In plan A this is synthetic data, but this is the code plan B "keeps".
  - **Missing pages.** "Accept and complete" gives outcome `signed` whatever was matched. One page of a three-page request completes it as signed. The parent sends that case to `requires_action` / `missing_page`. The plan's own tier rationale for unit 2b, "A misplaced field means a wrong outcome", applies here more strongly.
  - **State preconditions.** `intake_complete(request_id, outcome, scan_object_key)` is described only as "test mode only" and refusing live requests. Nothing says it refuses a `canceled`, `expired`, already `completed` or data-deleted request. Completing a request after `delete_data` would write a new `restricted` object for a request whose data the caller deleted.
  - **Caller-supplied object key.** `scan_object_key` is an argument. Nothing says the function checks that the key was written for this request by this intake, rather than any object key in the bucket. The vault's associated-data check would refuse to open a mismatched object later, but the request would already be `completed` with a broken or foreign `result.scan`.
  - **Pass-through and upload limits.** The uploaded file (a PDF, or "phone photos") becomes the caller's downloadable result as uploaded. The parent's sanitizing rule is that served PDFs are regenerated, not passed through. Checklist section 2 requires "size and type limits, content sniffing" for uploads. The plan does not say how photos become a result file, or that EXIF (including GPS) is stripped.
  - Tests cover only a forged crop and a wrong hint. No test catches any of the above.
- Evidence: Unit 5p: "Accept writes the custody events, stores the scan as the result `file_`, and calls `recordEvent`", "`intake_complete(request_id, outcome, scan_object_key)`, test mode only", "the browser renders the uploaded scan (PDF or phone photos)". Security table: "Uploaded scans, crops and result files (unit 5p) | `restricted`, encrypted per request through the vault". Parent, Intake table: "Split ... The server writes one derived scan per request holding only that request's pages". Parent, Document encryption: "Intake uploads, which arrive before anything is matched, get a per-intake key". Parent, Statuses: `requires_action` with `missing_page`. Checklist section 2: "File uploads (resumes): size and type limits, content sniffing".
- Suggested fix: Specify the intake sequence in unit 5p:
  1. Seal the upload under a per-intake key on arrival (the vault already has the primitive), with size and type limits and a magic-byte check.
  2. Match pages from crops.
  3. Refuse the intake if its pages match more than one request, or write one derived scan per request as the parent does. Either is acceptable for a stand-in, but say which.
  4. Build the derived result as a regenerated PDF (`embedPage` for PDF pages, `embedJpg`/`embedPng` re-encoded for photos, which drops EXIF), sealed under the request key by the server, so `intake_complete` takes no object key from the browser.
  5. Have `intake_complete` refuse any request not in `awaiting_signer` or `requires_action`, and refuse `signed` unless every page of the request matched. Otherwise set `requires_action` / `missing_page`.
  6. Add tests: completing a canceled, completed or data-deleted request is refused; a scan missing one page does not complete as `signed`; a scan matching two requests is refused or split; a non-PDF, non-image upload is refused.

  Add the skipped Split step to the Deviations line if it is skipped.

### R4-3: The typed-hint fallback cannot work as described

- Severity: minor
- Category: correctness
- Finding: `intake_match(page_code_hmac)` implies page codes are stored only as HMACs, which is right for a bearer-like value. A typed 8-character hint is a prefix of the plaintext code, and a prefix cannot be compared with an HMAC. "Checked against the request's codes" also assumes the request is already known, but the plan gives no way to pick it when no page decodes. The parent narrows by hint plus signer name, and requires a typed match to be "recorded as `manual_code`"; plan A records neither.
- Evidence: Unit 5p: "Pages that do not decode can be matched by typing the 8-character hint, which is checked against the request's codes." and "`intake_match(page_code_hmac)`". Parent: "Staff type the 8-character hint and the signer's name ... A typed match is recorded as `manual_code`".
- Suggested fix: Store a separate keyed HMAC of the 8-character hint per page (or of hint plus page number). Require the request to be fixed by another decoded page on the same scan, or by the request ID typed into the dev page. Record `match_method: manual_code` in the custody event, and test it.

### R4-4: Untrusted scans rendered by pdfjs in the browser without the parent's guards, and no renderer in the dependency table

- Severity: minor
- Category: security
- Finding: The intake page renders an uploaded PDF with pdfjs in the browser, and the scan simulator renders stamped pages in Playwright's browser. The parent requires the staff browser to use pdfjs "always with `isEvalSupported: false` and inside a sandboxed iframe with no access to the console's session". Plan A states those guards only for the server-side spike. The dependency table lists `unpdf` for "api" only, and `zxing-wasm` for the intake page, so nothing names the browser renderer, its version floor (4.2.67) or its worker setup.
- Evidence: Unit 5p: "the browser renders the uploaded scan (PDF or phone photos) with pdfjs". Parent, Stack: "`pdfjs-dist`: render PDFs to images in the staff browser, always with `isEvalSupported: false` and inside a sandboxed iframe". Dependency table: "`unpdf` (bundled pdfjs >= 4.2.67), `pdfjs-dist` only as fallback | api".
- Suggested fix: Name the browser renderer in the dependency table with its version floor, and state `isEvalSupported: false` and the sandboxed iframe for the intake page, since plan B keeps this code.

### R4-5: The intake emits a different event sequence from `advance` and from production

- Severity: minor
- Category: correctness
- Finding: api.md fires `signature_request.updated` when `status_detail` becomes `received`, then `completed`. Unit 5p says only that Accept "calls `recordEvent`, so the real webhook fires". `advance` promises "the same custody events and outbox rows the real path will". If intake jumps straight to `completed`, a developer's handler built against the prototype sees a different sequence from both the test helper and production.
- Evidence: api.md: "`signature_request.updated` | `status_detail` changed (printing, in mail, delivered, return in mail, received)". Unit 4: "`advance` ... writing the same custody events and outbox rows the real path will".
- Suggested fix: Match writes `processing`/`received` and its `.updated` event, and Accept writes `completed`. Share the transition function with `advance`, and have the full-loop test assert the event order.

### R4-6: The mail stand-in's stored letters are unclassified and untested

- Severity: minor
- Category: privacy
- Finding: The fake provider "stores the letter PDF it would have sent", which holds the signer's name and address (`confidential`) and the caller's document (`restricted`). The security table has no row for it, and the plan does not say it is sealed through the vault, how long it is kept, or which route makes it "viewable locally" (the same gating question as R4-1). No test exercises `delivery: mail`; the full loop uses `delivery: link`.
- Evidence: Unit 5p: "a fake provider that stores the letter PDF it would have sent and returns a fake tracking ID ... the stored letter is viewable locally." Prototype loop test: "create a request through the API with `delivery: link`".
- Suggested fix: Add a security table row. Seal the letter under the request key. Serve it only from the dev-only Worker. Add one test: a `delivery: mail` create stores exactly one letter with cover sheet and moves to `in_mail` with the fake tracking ID.

### R4-7: The manual path puts Rafael's real signature where later agent sessions can read it

- Severity: minor
- Category: privacy
- Finding: AGENTS.md rule 8 bars development agents from seeing real personal data "in ... your own sessions". The manual path stores Rafael's handwritten signature, and possibly phone photos with location EXIF and background, in the local database and R2 folder. The local KEKs are in `.dev.vars` in the same checkout, so the encryption does not keep it from an agent later run in that checkout. The plan makes wiping optional: "the local database and R2 folder are his to wipe".
- Evidence: Unit 5p: "This runs on his machine, not in an agent session ... the only real data is his own signature, and the local database and R2 folder are his to wipe with `pnpm setup:local`."
- Suggested fix: Make the manual run use a separate state directory (for example `--persist-to .wrangler/manual`, gitignored), and document a `pnpm manual:wipe` step to run before any agent session in that checkout. Strip EXIF as in R4-2.

### R4-8: CI cost and decision A3 not updated for the full-loop Playwright run

- Severity: minor
- Category: cost
- Finding: The CI estimate counts "one Playwright smoke (about 2 minutes)". Unit 5p adds a second Playwright test that renders, rasterizes and JPEG-compresses every page, then runs the intake. That adds CI minutes, and A3's dollar range is derived from them.
- Evidence: Cost impact: "plan A adds a Python job (about 2 minutes) and one Playwright smoke (about 2 minutes), so about 10 Linux minutes a run." Tests: "Playwright full loop (one)".
- Suggested fix: Re-estimate the run time with the loop test and update A3's range. Or run the full loop only on `main` and nightly, and say so.

### R4-9: The new request is not quoted in Request, and one inversion of the parent is unrecorded

- Severity: minor
- Category: compliance
- Finding: The ASR reads the Request section to check that the plan delivers what was asked. Unit 5p is new scope from a new message, but the Request section quotes only the approval card. Separately, the parent says "A test page mailed to the box is logged and shredded at intake with no further work". Unit 5p's intake works only on test codes and completes them. That inversion is right for a stand-in, but it is not under Deviations, and plan B must restore the parent's rule.
- Evidence: Request section: only the decision card text. Unit 5p: "Added in revision 4 for Rafael's 'build to a prototype we can e2e'". Parent: "**Test page codes** carry the test prefix. A test page mailed to the box is logged and shredded at intake with no further work."
- Suggested fix: Quote Rafael's message verbatim in Request, with its time: "Ok, we good to build to a prototype we can e2e?". Add the test-code inversion to Deviations and to the plan B hand-off list.

## Compliance checklist coverage

- **Section 1, classification.** Applies. Covered, except that the mail stand-in's stored letters have no row (R4-6).
- **Section 2, security.**
  - Authn and authz: covered for the API, signer and webhooks.
  - The dev intake is unauthenticated by design, as a local stand-in. Its isolation from deploys and its CSRF gap are R4-1.
  - Uploads: the intake's size and type limits, sniffing and pass-through are R4-2.
  - SSRF, secrets, dependencies, rate limits and audit: covered. The browser pdfjs renderer is missing from dependencies (R4-4).
  - Agent access: covered, with R4-7.
- **Section 3, privacy.** Synthetic data only, except Rafael's own signature on the manual path (R4-7). Deletion covers derived data. No processors.
- **Section 4, HR law.** Accessibility is covered for the signer page. The dev intake is local tooling, not candidate-facing. No hiring decisions.
- **Section 5, SOC2.**
  - CC6: audit rows and append-only tests are covered.
  - CC8: trailers are covered. The new request is unquoted (R4-9).
  - A1: not applicable before deploy.
- **Section 6, AI.** Not applicable. No product LLM calls, and the vision-model match stays in plan B.

## Out of scope

- The mail stand-in and scan simulator are Sonnet-grade work inside an Opus unit. Splitting unit 5p (Opus for match and complete, Sonnet for the simulator and fake mail) would save tokens, but the tier is not wrong.
- Plan 0006's total estimate now looks unlikely to hold. Plan A records the overrun, and unit 5p moves its share out of plan B. A refreshed total for plans A to C before plan B is written would help Rafael see the whole spend.

## Verdict rationale

Revision 4 resolves all five round 3 majors cleanly, and all eight minors. The new unit 5p delivers what Rafael asked for in outline, but it leaves two majors:
- the unauthenticated intake page has no defined home or deploy isolation, unlike OnlyHuman's devtools Worker;
- `intake_complete` and the scan's storage path are unspecified, so a partial or mixed scan can complete a request as `signed` or hand one caller another's pages.

Both can be fixed in the plan text without a decision from Rafael. This is round 4, so under `asr.md` the orchestrator now escalates the open findings to Rafael.
