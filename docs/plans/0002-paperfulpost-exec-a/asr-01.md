# ASR 01: Plan 0006-A paperfulpost core API (execution plan A)

| Field | Value |
|---|---|
| Plan | `docs/plans/0006-paperfulpost/exec-a/plan.md` at commit `c247932` |
| Reviewer | Claude Code subagent, Opus tier (claude-opus-5-5) |
| Date | 2026-12-16 |
| Verdict | CHANGES REQUIRED |

## Prior findings

_Round 1: none._

## Findings

### R1-1: Test-mode signer page and `pdf_url` are open to anyone, which breaks an approved control and conflicts with the embedding goal

- Severity: blocker
- Category: security
- Finding: The approved parent plan limits test-mode signer pages to the logged-in account user and has a test for it. Plan A has no account users or login (plan C), yet builds the signer page, `pdf_url` and embedding, and runs everything in test mode. As written, every plan A signer page and `pdf_url` serves the document to any bearer of the link, which is exactly what the parent forbids. Plan A neither implements the gate, nor records a deviation, nor drops the parent's test. The conflict also goes beyond plan A. Plan A's goal is "embed the signer page" in test mode, and the parent's own embedding design says browsers block third-party cookies in a frame. So a test-mode signer page embedded on a caller's origin can never see a paperfulpost login session, even after plan C. The two approved requirements cannot both hold for embedded test pages. The plan has to settle which one gives way.
- Evidence: Parent plan, Accounts: "**Test signer pages** open only for the logged-in account user, carry a test banner and `noindex`." Parent Tests: "An unauthenticated browser gets 404 on a test-mode signer page. Alarms on test documents reaching strangers." Parent Embedding: "In a frame the page keeps the token in memory ... since browsers block third-party cookies." Plan A Executive summary: "a developer can ... create a signature request, embed the signer page". Plan A Tests: "Playwright smoke (one): the embed example page frames the signer page and receives `paperful:downloaded`." Plan A Non-goals: "Accounts and signup UI ... (plan C)." The parent's test-mode rule appears nowhere in plan A.
- Suggested fix: Add an open decision for Rafael, since the parent rule is his: for example, a test-mode signer page and `pdf_url` serve only a fixed watermarked sample, or they serve the real test document but only to an embed origin the account registered plus a short-lived token minted with the test API key. Until he decides, plan A should implement the safest form (deny, or watermark-only) and list the parent's test-mode tests with that behaviour. Record the deviation under Deviations or in the approach, so plan C does not inherit an open route.

### R1-2: Tenant identity is taken from a trusted setting, not derived from the credential as in the OnlyHuman pattern, and pre-auth lookups are unspecified

- Severity: major
- Category: security
- Finding: Plan A claims the OnlyHuman RLS pattern but describes something weaker. In OnlyHuman, the per-transaction setting holds the session token HMAC, and definer functions derive the user from it in the database ("never from a parameter"). Plan A has RLS read `account_id` and `mode` straight from settings. Any code path that runs `set_config` with a wrong value, whether through a bug or a compromised dependency, then becomes another tenant, and RLS cannot catch it. Plan A also does not say how the queries that must run before an account is known get past RLS: API key lookup by HMAC, signer token lookup on the unauthenticated route, page code lookup, the Queues consumer delivering for every account, and the seed and admin CLI. In OnlyHuman each of these is a named role plus a definer function listed in `function-grants.json` and checked by catalog tests. Plan A names none of them, and these bypasses are where tenant leaks happen. Plan A rates "Authn and tenant isolation on a public API" as its top risk.
- Evidence: Plan A Unit 1: "Each with RLS on `account_id` and `mode` read from transaction-local settings, the OnlyHuman pattern." OnlyHuman `origin/main:src/database/identity-helpers.sql`: "Identity comes only from the session HMAC set per transaction (oh.session), never from a parameter." OnlyHuman `src/database/database-catalog.test.ts` lists roles (`oh_app`, `oh_public`, `oh_queue_*`) and a `DIRECT_WRITE_ALLOWLIST`. Plan A names no roles.
- Suggested fix: Set the API key HMAC (or the signer token HMAC) as the transaction setting, and derive account and mode in `app_current_account_id()` and `app_current_mode()` definer functions. Name the roles (for example `pfp_app`, `pfp_public` for signer and files, `pfp_queue_webhooks`, `pfp_purge`) and the definer functions each may call. Port OnlyHuman's catalog and cross-tenant-function tests (see R1-6).

### R1-3: Caller documents are downgraded from `restricted` to `confidential`

- Severity: major
- Category: privacy
- Finding: The parent classifies caller PDFs and stamped PDFs as `restricted`, because they may hold anything (SSNs, health answers). Plan A's table says `confidential`, while also saying "Plan 0006's Security and privacy section applies whole". The class decides field-level encryption, explicit retention and how the convention rule 10 token is written in code (`grep "classification: 'restricted'"`). A plan A schema built on the lower class would leave these objects out of every `restricted` audit.
- Evidence: Plan A Security table: "Caller PDFs and stamped PDFs | `confidential`, encrypted at rest". Parent Security table: "Caller's PDF and stamped PDF | `restricted` (may hold anything); encrypted per request". Parent Document encryption: "These objects are classified `restricted`."
- Suggested fix: Classify them `restricted` in the table and in the schema's `classification` tokens. Add the rows plan A leaves out but creates: webhook endpoint secrets (`restricted`), `idempotency_keys.response` (`confidential`), `events.snapshot` (`confidential`, it carries metadata).

### R1-4: Encryption design is a stub, and secrets the plan needs are missing from its list

- Severity: major
- Category: security
- Finding: Plan A makes the `vault` Worker "a stub service binding with the same interface plan B fills in", and takes the KEK from `.dev.vars`. The plan does not say which Worker does the crypto in the meantime. If the api Worker holds the KEK and encrypts in-process, plan A builds the opposite of the parent's structure: there, the vault alone holds `DOCUMENT_KEK` and the public files Worker only verifies signed links. Plan B would then have to re-plumb every read and write path. Plan A also builds features that need secrets its list leaves out:
  - `FILES_LINK_SIGNING_KEY`, for the 5-minute links behind the signer page's download button.
  - `WEBHOOK_SECRET_KEK`, because plan A creates webhook endpoints with secrets, which the parent requires encrypted.
  - `ACCOUNT_KEY_KEK`, because the API returns per-account `name_hmac` and `address_hmac`.
  - `SESSION_PEPPER`, or whatever signs the 30-minute signer session cookie.
- Evidence: Plan A Unit 1: "the `vault` Worker is a stub service binding with the same interface plan B fills in." Plan A Secrets: "`API_KEY_PEPPER`, `SIGNER_LINK_PEPPER`, a dev KEK, receipt test key." Parent Document encryption: "A `vault` Worker alone holds `DOCUMENT_KEK` ... The files Worker ... serves only GETs that carry a valid 5-minute link signed by `FILES_LINK_SIGNING_KEY`." api.md: `"signer": { "name_hmac": "b64...", "address_hmac": "b64..." }`.
- Suggested fix: Build the real vault Worker in unit 1, holding the KEK, with no route and `workers_dev` off. That is small, and the parent puts "document encryption" in unit 1. Give the files Worker its link verification in unit 3. List every secret plan A reads, by config key and Worker, as the parent does.

### R1-5: The one unauthenticated document route has no authorization tests

- Severity: major
- Category: testing
- Finding: Plan A's tests for the signer page and `pdf_url` check only log redaction and the CSP header. There is no test that a revoked, expired or unknown token returns 404, that request A's token never serves request B's PDF, that `signer_link` revokes the old tokens, or that a tampered or expired file link returns 403. The parent lists these as alarms. Plan A rates unit 3 Opus because it is "The one unauthenticated document route", but does not carry over the tests that guard that route.
- Evidence: Plan A Tests: only "The signer token never appears in request logs" and "An unregistered origin cannot frame the signer page". Parent Tests: "A revoked, expired or unknown signer token returns 404, and a token for request A never serves request B's PDF." "A file link with a changed signature, a changed object key or a past expiry returns 403, and the vault Worker has no route in its config."
- Suggested fix: Add both parent tests, plus: `signer_link` makes the previous `signer_url` and `pdf_url` return 404; cancel revokes both.

### R1-6: Other parent alarms for code plan A builds are missing

- Severity: major
- Category: testing
- Finding: Plan A creates every caller table, the custody chain functions, `delete_data` and encryption at rest, but leaves out the parent tests that guard them. Its RLS test checks four object types by hand, so a fifth table added later gets no isolation check.
- Evidence: Parent Tests, absent from plan A:
  - "A catalog test lists every caller-data table and fails if one lacks the account-and-mode RLS policy."
  - "Altering any `custody_events` row makes chain verification fail, and the app role cannot UPDATE or DELETE the table."
  - "Objects in R2 are not readable without the data key."
  - "`delete_data` removes scans and signer fields and keeps the chain."
  - "no stored row holds a raw signer token."

  OnlyHuman already has `src/database/database-catalog.test.ts` ("forces row level security on every table").
- Suggested fix: Add these five, porting the OnlyHuman catalog test. Make the cross-account test table-driven over every caller route plan A adds (files, quotes, metadata, `signer_link`, `delete_data`, endpoints, events, deliveries), as the parent specifies.

### R1-7: Server-side fetches are underspecified for Workers, and webhook endpoint URLs are not validated

- Severity: major
- Category: security
- Finding: There are two user-supplied fetch paths, and neither is pinned down.
  - **URL file fetch.** "An allowlist of public HTTPS hosts" is ambiguous. If it means a real allowlist, callers cannot use arbitrary hosts. If it means "deny private IPs", a Worker cannot see the resolved IP of a hostname, so a hostname that resolves to an internal address, or rebinds, passes a hostname check. The plan does not say how redirects are handled (each hop must be re-checked with `redirect: 'manual'`). It also does not say how our own hostnames are refused (the files origin, the api, `/docs`), or how the 20 MB cap is enforced while streaming rather than trusted from `Content-Length`.
  - **Webhook endpoint URLs.** Webhook delivery is a server-side fetch of a caller-supplied URL. The parent requires "HTTPS on a public host", but plan A's API and unit 4 do not mention validating endpoint URLs. The static IP relay is an ordinary server with network egress, so the private-address risk is real there even if Workers egress blunts it.
- Evidence: Plan A Unit 2: "URL fetch with an allowlist of public HTTPS hosts and a 20 MB, 10 second cap". Plan A Unit 4: "deliver via relay URL when the endpoint's `static_ip` is set". Parent Security: "Callback URLs must match a registered endpoint, which must be HTTPS on a public host." Checklist section 2: "any server-side fetch of a user-supplied URL ... goes through an allowlist or a sandboxed fetcher."
- Suggested fix: State the fetch rules in one shared function used by both paths:
  - HTTPS only, port 443.
  - No IP literals, no single-label hosts, none of our own domains.
  - Manual redirects, each hop re-validated, at most 3.
  - A streaming byte cap.
  - At delivery time, the same checks again in the relay, which can resolve DNS and refuse private ranges.

  Add a test that a webhook endpoint with a private, non-HTTPS or own-domain URL is refused at create and at delivery.

### R1-8: Account-controlled values reach the unauthenticated signer page and its headers without validation

- Severity: major
- Category: security
- Finding: The signer page puts `embed_origins` into the `Content-Security-Policy` header, and the parent puts the account's support contact into a link and the account name into the page. Plan A lists "embed origins" as a new input "validated as above", but nothing above validates them. Plan A also never says how embed origins or the support contact are set (no dashboard until plan C, and api.md has no endpoint). Three things can go wrong:
  - An origin string containing `;` or a space injects CSP directives, for example `https://a.example; frame-ancestors *`.
  - A `*` or `https:` entry allows framing by anyone.
  - A `javascript:` support link runs script on the signer page.
- Evidence: Plan A Security: "New inputs: PDF upload, URL fetch, JSON metadata, embed origins. Each validated as above." Parent Signer page: "support contact (a `mailto:` or `https:` link each account must set before going live; no other scheme)". OnlyHuman `src/server/http-security.ts` builds a fixed `"frame-ancestors 'none'"`, so there is no existing validator to copy.
- Suggested fix: Parse each origin with `new URL()` and require scheme `https`, no path, query or fragment, and no wildcard. Store the serialized origin, and build the header only from parsed values. Validate the support contact scheme at write and at render. Say how plan A sets these (seed and admin CLI) and test that an injected origin cannot widen `frame-ancestors`.

### R1-9: Metadata is "encrypted" but also filtered by value and copied in plaintext elsewhere

- Severity: major
- Category: correctness
- Finding: Plan A encrypts `metadata` and also filters lists on top-level string values. Postgres cannot filter ciphertext. Without a blind index, the filter means decrypting every row of the account through the vault for each list call, which is unbounded work on a paid path. The same metadata also lands in `events.snapshot`, `idempotency_keys.response` and webhook delivery payloads. The plan does not say whether those copies are encrypted. If they are not, encrypting the request column protects nothing.
- Evidence: Plan A Unit 2: "`metadata` (4 KB JSON, 5 levels, filter on top-level strings)". Plan A Security table: "`metadata` | `confidential`, encrypted". api.md: metadata is "returned with the object everywhere, including every webhook and poll result".
- Suggested fix: Add a per-account keyed HMAC blind index of `key=value` for top-level strings, and filter on that. Apply one rule to every stored copy: either all encrypted under the request key, or a stated reason why the event and idempotency copies are not (with a retention bound). Test that a filter returns only the matching rows of the caller's own account.

### R1-10: Public error codes conflict with convention rule 9 and the copied `check-codes.mjs`

- Severity: major
- Category: conventions
- Finding: api.md's public codes are lowercase (`signature_field_not_found`, `idempotency_key_reused`). OnlyHuman's `check-codes.mjs`, which plan A copies, fails any `ERR_` constant whose value differs from its name. Plan A proposes a new `src/errors/codes.ts`, while OnlyHuman's registry is `src/errors/errors-shared.ts`. Either the public codes break the API contract, or the copied check fails on day one. Conventions say a framework or contract conflict needs "a plan [that] records an approved exception", and plan A records none.
- Evidence: Plan A Unit 2: "codes listed in one `src/errors/codes.ts`, checked by `check-codes.mjs`". OnlyHuman `origin/main:scripts/check-codes.mjs`: "`if (name !== value) failures.push(... a code's value equals its name`". `origin/main:src/errors/errors-shared.ts`: "`export const ERR_NOT_FOUND = 'ERR_NOT_FOUND';`".
- Suggested fix: Record the exception in the plan. For example, keep internal `ERR_` constants equal to their names, and add one literal registry mapping each to its public snake-case code (a closed union, rule 6), with `check-codes` extended to check that registry for uniqueness and docs anchors. Keep the registry at the existing `errors-shared.ts` path.

### R1-11: Unit 0's copy list does not match OnlyHuman's code

- Severity: major
- Category: correctness
- Finding: Several paths plan A says to copy are missing or tied to OnlyHuman's product, and some it will need are not listed:
  - **`src/audit` does not exist.** Auditing is `app_audit()` in `src/database/identity-helpers.sql`, keyed on `actor_user_id` from a user session.
  - **`src/database` is not product-free.** Its SQL (`identity-helpers.sql`, `base-policies.sql`, `product-policies.sql`, `function-grants.json`) is built on users, sessions, employers and members. Turning it into an account-and-mode identity model is design work, not a Sonnet copy.
  - **Needed folders are not listed.** Plan A's tests need `src/test-utils/` (`useTestApp`, which lint requires) and `src/seed/`. The files origin and signed links it reuses are `src/files/` and `src/blobs/`. The copy store that rule 32 requires for the signer page's "copy keys" is `src/copy/`.
- Evidence: Plan A Unit 0: "only `src/crypto`, `src/audit` (from OnlyHuman's audit events), `src/env`, `src/errors`, `src/clock`, `src/queues`, `src/rate-limits`, `src/server`". `git ls-tree origin/main src/` lists no `audit` folder. `identity-helpers.sql`: "Identity comes only from the session HMAC set per transaction". The sentence starting "`src/auth` server parts for dashboard sessions are plan C, so only ..." is also garbled.
- Suggested fix: Rewrite the list from `git ls-tree origin/main`. Name what is copied as-is and what is adapted. Move the identity and audit adaptation into unit 1 (Opus), and re-estimate both units.

### R1-12: The CLI needs API endpoints that neither api.md nor unit 2 provides

- Severity: major
- Category: correctness
- Finding: Three CLI commands depend on things nothing builds:
  - `logs tail` needs a request-log API, and api.md has none.
  - `events resend` needs a resend endpoint, which api.md mentions only as a dashboard and CLI feature, not as a route.
  - `listen` "replays to localhost with valid signatures", but the plan does not say which secret signs them. Endpoint secrets are "shown once", so the CLI cannot fetch one. Signing with a CLI-local secret needs saying, and the developer's handler must be configured with it.

  Unit 16 is Sonnet and estimated as "generated from the spec; no auth or data logic of its own". These commands need server routes, so that premise fails for them.
- Evidence: Plan A Unit 16: "`listen --forward-to` (polls `/v1/events` every 2 seconds and replays to localhost with valid signatures ...), `trigger`, `logs tail`, `events resend`." Unit 2 lists no logs or resend route. api.md Resources table has no such endpoints.
- Suggested fix: Add `POST /v1/events/{id}/resend` (and a request-log list, if `logs tail` stays) to unit 2's routes and the OpenAPI spec, with tenant tests. Or cut `logs tail` to a view of `/v1/events`, and record that as a deviation from api.md. Specify the `listen` secret, for example a local `whsec_` printed at start, as Stripe's CLI does.

### R1-13: New dependencies are incomplete, and one is archived with a native install script

- Severity: major
- Category: security
- Finding: The checklist requires every new dependency to be named with a reason, and install scripts off unless allowlisted.
  - **`keytar` is the wrong choice.** It is archived upstream (atom/node-keytar) and builds a native module at install, so it would need an install-script allowlist entry for an unmaintained package that holds API keys.
  - **Unnamed dependencies.** The MCP server SDK, a Standard Webhooks library (or a statement that signing is hand-written), the docs site generator, Playwright, and `@hono/zod-openapi` alongside the existing zod.
  - **Python supply chain.** No Python toolchain, lockfile, test runner or vulnerability scan is named, so the Python SDK is outside the supply-chain controls. AGENTS.md rule 4 names vitest only.
- Evidence: Plan A Unit 16: "stores a test key in the OS keychain via `keytar` or a 0600 file"; "MCP server (TypeScript, stdio, published with the SDK)"; "Docs site: static, built from the OpenAPI spec plus markdown guides". Checklist section 2: "new dependencies are named in the plan with a reason ... install scripts off unless allowlisted".
- Suggested fix: Drop `keytar` and use the 0600 file (as the GitHub and Stripe CLIs do when no keychain helper is available), or name a maintained alternative with a reason. Add a dependency table for plan A covering every new npm and Python package. For Python, name the lockfile (for example `uv.lock`), `pytest`, and `pip-audit` in CI.

### R1-14: The Workers spike does not test the cases most likely to fail

- Severity: major
- Category: correctness
- Finding: The create path parses one PDF with both `pdfjs-dist` (tags, content bounds) and `pdf-lib` (stamping), then encrypts the input and the output. On a 20 MB, 30-page upload that is several in-memory copies inside the 128 MB Workers isolate, and the spike measures only CPU. The hostile set also leaves out a decompression bomb (a small FlateDecode stream that inflates to gigabytes) and deep nesting, which defeat CPU caps by exhausting memory first. If the maximum-size case fails, the 20 MB and 30-page limits in api.md, which Rafael approved, cannot hold, and plan A's goal 2 fails.
- Evidence: Plan A Unit 0: "each inside `wrangler dev` with the Workers CPU limit set. Plus four hostile PDFs (JavaScript, open action, embedded file, 10,000 tiny objects). The spike passes if each library runs and the hostile files are rejected or sanitized inside the CPU limit."
- Suggested fix: Add to the spike:
  - A 20 MB, 30-page image-heavy fixture through the full create path, measuring peak memory and CPU.
  - A Flate bomb and a deeply nested object fixture.

  Pass criteria: under the CPU limit and under about 100 MB. If it fails, record a fallback before unit 1, for example stamping in a queue consumer or lowering the size cap with Rafael. Also pin `pdfjs-dist` at or above the release that fixed CVE-2024-4367, and set `isEvalSupported: false` as the parent requires.

### R1-15: The signer page has no accessibility requirement

- Severity: major
- Category: compliance
- Finding: The parent requires WCAG 2.2 AA and an accommodation note on the signer page. OnlyHuman candidates will reach that page through plan 0005, and checklist section 4 requires candidate-facing flows to work with assistive tech. Plan A builds the signer page with neither the requirement nor a check. "Plan 0006's Security and privacy section applies whole" does not import it, because the requirement sits in the parent's Accounts section.
- Evidence: Parent Accounts: "**Accessibility.** The signer page, signer email and cover sheet meet WCAG 2.2 AA ... Signer copy says that someone who cannot sign by hand may use a stamp, a mark or help". Plan A Unit 3 says nothing on accessibility.
- Suggested fix: Put WCAG 2.2 AA and the accommodation note copy key in unit 3. Add an automated accessibility check (for example axe in the existing Playwright smoke) as the alarm.

### R1-16: Audit events for the privileged actions plan A builds are not specified

- Severity: major
- Category: compliance
- Finding: Plan A builds several actions the parent and checklist require in the audit log: API key create and revoke (admin CLI), webhook endpoint create and update and secret issue, and `delete_data`. The plan does not say any of them writes an audit event, and has no test. SOC2 CC6 needs these as evidence from the first code, not added later.
- Evidence: Parent Audit log: "It records: ... API key create and revoke, webhook endpoint and secret changes ... data deletions and exports". Checklist section 2: "security-relevant events (... delete ...) go to an audit log." Plan A copies `audit_events` but never says what writes to it.
- Suggested fix: List the audit actions plan A emits as `AUDIT_` constants. Add one test that `delete_data` and key or endpoint changes each write their audit row, with IDs and no personal data.

### R1-17: The path from outbox to queue is unspecified

- Severity: major
- Category: correctness
- Finding: Plan A writes the outbox row in the state-change transaction and has a Queues consumer deliver it, but does not say what moves rows from Postgres into the Queue. If the Worker enqueues after commit and the enqueue fails or the isolate dies, the event is in `/v1/events` but no webhook is ever sent. That breaks the at-least-once promise that api.md and the parent make. No test covers it.
- Evidence: Plan A Unit 4: "Outbox table written in the same transaction as each state change; Cloudflare Queues consumer delivers with Standard Webhooks signing". Parent Webhooks: "At-least-once delivery from a database outbox through Cloudflare Queues".
- Suggested fix: Name the mechanism. For example, enqueue after commit plus a cron-triggered sweeper (free when idle) that re-enqueues outbox rows older than a minute that have no delivery row. State the sweeper's max run time and batch. Add a test that an event whose enqueue failed is still delivered.

### R1-18: Retry window diverges from the parent's test and cost text without a note

- Severity: minor
- Category: correctness
- Finding: Plan A retries for 3 days, as api.md says. The parent's test and Cost impact say 24 hours. api.md wins, but the parent's text is now inconsistent, and plan A's Queues settings (message retention, max delay per retry) should be stated.
- Evidence: Plan A: "retries with backoff for 3 days, then `failed`." Parent Tests: "Retries stop at 24 hours". Parent Cost: "each retried within 24 hours".
- Suggested fix: Note the resolution in Deviations. Give the retry schedule, the attempt count and the Queues retention setting.

### R1-19: Scope moved to plans B and C is not recorded where those plans will find it

- Severity: minor
- Category: scope
- Finding: Plan A defers several parent unit 2 and 3 items to plans B and C: enterprise signer email, test-only email routing, `extend_original`, and `release_original`. It also leaves out two api.md test-mode features without saying so: magic signer addresses (`postal_code: "00000"`), and `advance` returning a fixture scan and a test-key receipt. The parent's lists of plan B and C scope do not include these, so they can fall through.
- Evidence: Plan A Unit 2: "except `release_original` and `extend_original`, which return ... `not_available_yet` until plan B." Plan A Non-goals: "Signer email (enterprise; plan C wires the feature flag ...)". api.md Test mode: "Magic signer addresses trigger errors on create"; "Test receipts are signed with a published test key".
- Suggested fix: Add a "Handed to B and C" list, and either build the magic addresses and fixture `result` in units 2 and 4 or list them there.

### R1-20: Token estimate omits author revisions and assumes 2 ASR rounds

- Severity: minor
- Category: estimate
- Finding: The parent allots 250k for author revisions across plans, and plan A has no revision line. Plan 0006 itself took 4 rounds plus an escalation, so 2 rounds is optimistic for a plan of this size. Verification at 20k per Opus unit is about a third of the parent's 60k per plan. R1-11 also moves work into unit 1.
- Evidence: Plan A Work units: "ASR rounds on this plan (2 expected) | Opus | ... | 220k"; "Verification, one round per unit (7 x 20k)". Parent unit 14: "Author revisions across all ASR rounds | Opus | Same | 250k".
- Suggested fix: Add a revision line (about 80k) and re-derive the total, noting that it exceeds the parent's allocation for these units if it does.

### R1-21: Tag white-out conflicts with the unbranded byte-identity test, and unit order is inverted

- Severity: minor
- Category: correctness
- Finding: Unit 2b whites out tags "in the stamped PDF", but stamping is built in unit 3, which runs after 2b. For an unbranded PDF with tags, the white-out changes the page, while the test expects content "byte-identical ... to the input".
- Evidence: Plan A Unit 2b: "Tags are whited out in the stamped PDF with a white rectangle". Plan A Tests: "`unbranded` pages are byte-identical in content stream to the input (only re-wrapped)". Order: "0, 1, 2, 2b, 3".
- Suggested fix: Say the white-out is an overlay on the outer page, leaving the embedded form XObject byte-identical, and state the test on the XObject. Either move the white-out into unit 3 or say 2b only resolves rectangles.

### R1-22: Embedding details left open

- Severity: minor
- Category: security
- Finding: The plan does not say:
  - which `targetOrigin` the signer page's `postMessage` uses (it should be the matched embed origin, never `*`);
  - how the in-memory token is sent "with each call" (it should be a header, never a query string, which would hit logs);
  - whether `/signer/session`, the files `/p/` route and `/docs` are rate limited. Principles rule 2 requires a limit on every unauthenticated endpoint.
- Evidence: Plan A Unit 3: "embedded mode with token in memory, `frame-ancestors` from `embed_origins`, `postMessage` events". Plan A's only rate limit mention is in unit 2.
- Suggested fix: State all three, and add the rate limit to the route list.

### R1-23: Moving plan 0006 out of OnlyHuman leaves `Plan:` trailers pointing at deleted files

- Severity: minor
- Category: compliance
- Finding: OnlyHuman commits carry `Plan: docs/plans/0006-paperfulpost/plan.md`. Replacing that folder with a pointer README leaves the trailers pointing at nothing in OnlyHuman's tree. Git history still has the files, but the CC8 evidence becomes harder to follow, and asr.md says "do not squash it away".
- Evidence: Plan A Unit 0: "Move plan 0006 and this plan into `docs/plans/0001-paperfulpost/` ... leave a pointer `README.md` in OnlyHuman's `docs/plans/0006-paperfulpost/`."
- Suggested fix: Copy into the new repo and keep OnlyHuman's files, adding the pointer README beside them. The parent's "moves" can be read as a copy.

### R1-24: Filling `AGENTS.md` Commands in the new repo is a policy edit beyond "copy, names changed"

- Severity: minor
- Category: compliance
- Finding: The `Approved-by:` trailer cites approval to copy the policy files "with names changed ... and nothing else", but the same unit then edits `AGENTS.md`. AGENTS.md anticipates this ("The first code-bearing plan adds exact commands"), but the commit that does it needs its own `Approved-by:` line or a stated basis.
- Evidence: Plan A Unit 0: "Copy `docs/process/`, `docs/architecture/`, `AGENTS.md`, `CLAUDE.md` with names changed ... and nothing else" and "Fill `AGENTS.md` Commands".
- Suggested fix: Put the Commands edit in a separate commit and say which approval covers it, or list it as an approval item.

### R1-25: Smaller gaps

- Severity: minor
- Category: security
- Finding:
  - **Admin CLI.** The command that creates keys does not say it is dev-only or that it writes an audit event.
  - **`static_ip`.** The plan does not say whether a caller can set `static_ip` in plan A. If they can, deliveries route to a relay that does not exist. The relay's host will be a new vendor and processor of webhook payloads, so it is a processor decision when it is started.
  - **A3 cost.** "A few dollars a month at most" for A3 has no basis given, while the plan adds Playwright and a Python CI matrix.
- Evidence: Plan A Non-goals: "a seed script and an admin CLI command". Plan A Unit 4: "a container image definition, not started". Plan A A3: "A few dollars a month at most".
- Suggested fix: One line each. Make `static_ip` read-only (false) until the add-on exists, and estimate CI minutes per run.

## Compliance checklist coverage

- **Section 1, classification.** Applies. Partly covered: caller PDFs are downgraded (R1-3), and the event, idempotency and webhook secret rows are missing.
- **Section 2, security.** Applies:
  - Authn and authz: partly covered (R1-2, R1-5, R1-6).
  - Encryption: partly covered (R1-4, R1-9).
  - Browser headers and CSP: partly covered (R1-8, R1-22).
  - SSRF: underspecified (R1-7).
  - Input validation: covered for metadata and PDF; partly for origins (R1-8).
  - Uploads: covered with the spike gap (R1-14).
  - Secrets: partly covered (R1-4).
  - Dependencies and supply chain: partly covered (R1-13).
  - Rate limits: partly covered (R1-22).
  - Audit log: missing (R1-16).
  - Agent access: covered, since there is no production access.
  - Incident response: not applicable, since nothing is deployed.
- **Section 3, privacy.** Applies to synthetic data only. Retention is deferred to plan B, which is acceptable for test data. Processors: none used, correct. DPIA: not triggered by fake data.
- **Section 4, HR law.** Accessibility applies to the signer page and is missing (R1-15). No hiring decisions are made.
- **Section 5, SOC2.** CC6 audit entries missing (R1-16). CC8 trailers are covered, with R1-23 and R1-24 caveats. CC7 vulnerability scan: TypeScript covered, Python missing (R1-13). A1: not applicable before deploy.
- **Section 6, AI.** Not applicable: no product LLM calls in plan A. The MCP server makes no LLM calls itself.

## Out of scope

- The MCP server's `create_signature_request` lets an agent send real mail to a real person once live keys exist. A per-key permission (for example quote-only MCP keys) may be worth a later plan; nothing in plan A or the policies requires it now.
- Cloudflare's own edge request logs and analytics see `pdf_url` paths before any Worker redaction. The parent accepted this design. It is worth checking the account's Logpush settings at first deploy (plan B runbook).
- The docs site shares the `app.paperfulpost.com` origin with the future dashboard session. A separate docs host would keep any docs XSS away from that cookie; that is decision 10's domain question.

## Verdict rationale

One blocker: plan A builds test-mode signer pages and `pdf_url` that anyone holding the link can open, against an approved parent control, and its embedding goal cannot meet that control as written. Sixteen majors, mostly security and test gaps on the public API: tenant identity taken from a trusted setting, the unauthenticated document route without authorization tests, SSRF rules, CSP injection, the encryption stub, and an inaccurate unit 0 copy list. Each can be fixed in the plan without new policy, except that R1-1 needs a decision from Rafael recorded as an open decision.
