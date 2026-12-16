# ASR 02: Plan 0006-A paperfulpost core API (execution plan A)

| Field | Value |
|---|---|
| Plan | `docs/plans/0006-paperfulpost/exec-a/plan.md` at commit `09d67bf` (revision 2) |
| Reviewer | Claude Code subagent, Opus tier (claude-opus-5-5) |
| Date | 2026-12-16 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Rebuttal accepted | A4 is recorded as an open decision and plan A runs only locally on synthetic data, so default-proceeds is within `planning.md`. Two caveats. First, the rebuttal says "plan A builds the restrictive form either way", which is not accurate: R1-1 offered "a fixed watermarked sample" as the safe form, and A4 serves the real test document to any link holder for 24 hours. Second, nothing carries A4 to the first deploy. See R2-9. |
| R1-2 | Resolved | Identity is now derived from a credential HMAC, with roles and `function-grants.json`. A new problem is the signer token setting; see R2-2. |
| R1-3 | Resolved | Caller PDFs are `restricted`. Endpoint secrets, token HMACs and every metadata copy are classified. |
| R1-4 | Resolved | The real vault is built in unit 1, and all seven secrets are listed by key and Worker. A new problem is how the vault hands out keys; see R2-4. |
| R1-5 | Resolved | All parent tests are present, plus rotation and cancel. The signer session cookie is not covered; see R2-3. |
| R1-6 | Resolved | Catalog, custody, R2 at rest, `delete_data` and raw-token tests are present. The cross-account test is table-driven. |
| R1-7 | Resolved | There is one guard (`safe-fetch.ts`) with explicit rules, and the relay re-checks after DNS. Minor residue in R2-14. |
| R1-8 | Resolved | Origins are parsed and serialized, support contact schemes are allowlisted, and both have tests. Minor residue in R2-12. |
| R1-9 | Resolved | Blind index, and every copy is encrypted under the request key. Minor residue in R2-10. |
| R1-10 | Resolved | `ERR_` constants are kept, a `PUBLIC_ERROR_CODES` registry is added, and the exception is recorded. |
| R1-11 | Open | The list now matches `git ls-tree`, but "copied as-is ... carry no OnlyHuman product logic" is false for several named files, which import product modules that are not copied. See R2-7. |
| R1-12 | Resolved | Resend and request-log routes are added. The local `whsec_local_` secret is specified. |
| R1-13 | Resolved | `keytar` is dropped. A dependency table is added. The Python SDK uses `uv`, `pytest` and `pip-audit`. |
| R1-14 | Resolved | Large-file, Flate bomb and deep nesting fixtures are added, with memory and CPU pass criteria, the pdfjs pin, and a fallback. |
| R1-15 | Resolved | WCAG 2.2 AA, the accommodation copy key, and axe in Playwright. |
| R1-16 | Resolved | `AUDIT_` constants are listed, with a test. |
| R1-17 | Resolved as specified, but the fix introduces R2-1 (idle cost) and R2-5 (endless re-enqueue). | |

Minors R1-18 to R1-25 are all addressed in the text. R1-25's CI estimate has a new problem; see R2-13.

## Findings

### R2-1: The once-a-minute sweeper keeps Neon compute awake around the clock

- Severity: blocker
- Category: cost
- Finding: Unit 4's sweeper runs every minute and queries Postgres for outbox rows. Neon suspends compute only after 5 idle minutes. A query every minute therefore keeps it running forever. That is an always-on database, which `principles.md` rule 1 and decision 0001 forbid. The plan claims "no cost when idle" and "Idle: $0", which is true only while nothing is deployed. Plan A builds this design and plan B deploys it, so the idle cost ships unless the design changes now. At Neon Scale's published $0.222 per CU-hour, even the 0.25 CU minimum is about $40 a month with zero traffic. The relay, by contrast, is correctly left unstarted.
- Evidence: Plan A Unit 4: "A cron trigger every minute (no cost when idle; at most 500 rows and 20 seconds per run) re-enqueues outbox rows older than 60 seconds with no delivery row." `docs/decisions/0001-stack.md`: "Neon compute resumes on the first query after 5 idle minutes" and "Scale-to-zero stays enabled; 'always on' is an unapproved idle cost". `principles.md`: "With no traffic, the system costs nothing except the allowed items below."
- Suggested fix: The sweeper must not touch Postgres when there is no recent activity. Two options:
  - Have the cron read a cheap non-database marker first, for example a KV key or Cache API entry that the API sets when it writes an outbox row and the consumer clears. Query Postgres only when the marker is present.
  - Drop the cron and have the API also enqueue a delayed check message (Queues `delaySeconds: 60`) in the same post-commit step.

  Either way, add a test that an idle sweeper run makes zero database queries. Correct the Cost impact line.

### R2-2: A signer token can set an account-wide identity

- Severity: major
- Category: security
- Finding: The plan has `app_current_account_id()` and `app_current_mode()` derive identity from either `pfp.api_key` or `pfp.signer_token`. RLS on every caller table then checks `account_id = app_current_account_id()`. A signer or PDF token is a bearer credential for one request, and it is handed to a stranger (the signer) or put in a URL. If any code path runs as `pfp_app` with `pfp.signer_token` set, RLS admits every row of that account: every other request, signer name, endpoint and event. This could be a reused transaction helper or a later plan that serves the signer page through the app role. The role table says `pfp_public` uses only `signer_resolve(token_hmac)` and `pdf_resolve(token_hmac)`, which take the token as a parameter. So the `pfp.signer_token` setting either has no use or is a widening that the tests do not catch.
- Evidence: Plan A Unit 1: "The per-transaction setting holds only a credential HMAC, never an account or mode: `pfp.api_key` (API key HMAC) or `pfp.signer_token` (signer or PDF token HMAC). Definer functions `app_current_account_id()` and `app_current_mode()` derive both from it". Role table: "`pfp_public` | Signer and files routes | Only `signer_resolve(token_hmac)` and `pdf_resolve(token_hmac)`". The Tests section has no case with the signer token setting.
- Suggested fix: Drop `pfp.signer_token`, so that signer routes go only through the two resolve functions. Or make the identity functions return NULL when only a signer token is set, and scope any signer access to one request ID inside the resolve functions. Add a test: with `pfp.signer_token` set to a valid token's HMAC, `pfp_app` sees no rows on any caller table.

### R2-3: The 30-minute signer session cookie is unspecified, so revocation may not revoke

- Severity: major
- Category: security
- Finding: The unframed signer page trades the fragment token for a 30-minute cookie signed with `SIGNER_SESSION_KEY`. The plan does not say:
  - what the cookie holds;
  - whether each request re-checks it against the current token state;
  - its attributes (`HttpOnly`, `Secure`, `SameSite`, `Path`).

  If the cookie holds a request ID, or carries its own validity, then rotating the link with `signer_link` or cancelling the request leaves an open session for up to 30 minutes. Test-mode 24-hour expiry has the same gap. The tests check only the URLs, so this route, the one unauthenticated document route, would pass its alarms while still serving a revoked document.
- Evidence: Plan A Unit 3: "fragment token posted once to `/signer/session`, which sets a 30-minute cookie signed with `SIGNER_SESSION_KEY`." Tests: "After `signer_link`, the previous `signer_url` and `pdf_url` return 404; cancel revokes both." There is no cookie case. Checklist section 2: "Credential storage, session lifetime and revocation."
- Suggested fix: Make the cookie carry the token HMAC (or a session row ID). Have every signer request re-resolve it through `signer_resolve`, so revocation is immediate. State the cookie flags (`HttpOnly; Secure; SameSite=Strict; Path=/signer`). Extend the revocation test: a session cookie obtained before `signer_link`, cancel, or test-mode expiry gets 404 afterwards.

### R2-4: The vault hands plaintext data keys to the API Worker, an unrecorded deviation from the approved design

- Severity: major
- Category: security
- Finding: Plan 0006 says the vault "does all document crypto": other Workers ask it to store or read a document, and keys never leave it. Plan A has the vault unwrap per-request data keys and return them, and the internet-facing API Worker does the encryption. Meanwhile the files Worker "fetches the object through the vault", so plan A runs the vault in two different modes. The plan does not say what the vault checks before it unwraps. If it unwraps any wrapped key a bound Worker presents, a compromise of the API Worker yields every request's key, not just the documents it is asked for. The change may be justified, since passing 20 MB through a service binding twice may fail the spike. But it is a change to an approved security structure, and it is not under Deviations.
- Evidence: Plan A Unit 1: "wraps and unwraps per-request data keys; the API Worker encrypts and decrypts with the unwrapped key in memory and never sees a KEK." Unit 3: "fetches the object through the vault". Parent plan, Document encryption: "**One private Worker does all document crypto.** ... The api, staff, jobs and files Workers call it to store, read, split or render a document." Plan A Deviations lists no encryption change.
- Suggested fix: Either follow the parent, with the vault encrypting and decrypting objects, and let the unit 0 spike measure that path. Or record the deviation with its reason, and state what the vault binds an unwrap to: for example, the request ID as associated data in the wrap, checked against the caller Worker's stated request. Pick one mode for the API and files Workers, and record the choice in Deviations.

### R2-5: The sweeper re-enqueues events forever when an account has no webhook endpoint, and fan-out is not bounded

- Severity: major
- Category: correctness
- Finding: The sweeper picks "outbox rows older than 60 seconds with no delivery row". api.md supports polling without webhooks, and an account may have no endpoints. For such an account, the consumer has nothing to deliver, writes no delivery row, and the row is re-enqueued every minute forever. Each pass is a paid Queues operation. Once more than 500 such rows build up, they fill the sweeper's batch, and events that really did lose their enqueue are never recovered. This is the silent webhook loss the R1-17 fix was meant to stop. Principles rule 2 also requires the plan to state the number of paid operations per action. The plan gives neither a cap on endpoints per account nor a count per event (endpoints x up to 11 attempts).
- Evidence: Plan A Unit 4: "re-enqueues outbox rows older than 60 seconds with no delivery row. The consumer is idempotent on (outbox ID, endpoint)." `principles.md`: "No unbounded fan-out: a single user action triggers a bounded, known number of paid operations. Plans state that number for new paths."
- Suggested fix: Give each outbox row a terminal `dispatched_at`, set by the consumer once it has written a delivery row for every endpoint, or none when there are no endpoints. Sweep only undispatched rows, oldest first. Cap endpoints per account (for example 16) and state the paid operations per event. Add a test: an event for an account with no endpoints is not re-enqueued by a second sweeper run.

### R2-6: No cross-tenant test for webhook delivery, the one path that reads every account's data

- Severity: major
- Category: testing
- Finding: `pfp_queue_webhooks` reads outbox rows and endpoints for all accounts. By design it sits outside the per-account RLS that protects the API. A bug in how the consumer joins an event to its endpoints would send account A's rich payload to account B's URL. That payload carries signer name, metadata and the document state. It would happen without any caller doing anything wrong, and no listed test would fail. The cross-account test covers API routes only, and the webhook tests cover signing, retries and the sweeper.
- Evidence: Plan A role table: "`pfp_queue_webhooks` | Queues consumer and sweeper | Read outbox and endpoints, write deliveries". The Events and webhooks tests contain no case with two accounts. Checklist section 2: "Any new endpoint touching `confidential` or `restricted` data has a test with a cross-tenant access attempt."
- Suggested fix: Add a test with two accounts, each in both modes, each with endpoints. An event from account A in test mode is delivered only to A's test-mode endpoints. Also test that the definer functions `pfp_queue_webhooks` may call refuse an outbox ID and endpoint pair from different accounts.

### R2-7: Unit 0's "copied as-is" files do not compile without product code that is not copied (R1-11 still open)

- Severity: major
- Category: correctness
- Finding: The plan says the copied folders "carry no OnlyHuman product logic", and that only `make-documents.ts` in `src/test-utils` needs rewriting. On `origin/main` that is not true:
  - `src/test-utils/setup-app.ts` imports about 20 product modules, including `@/auth/create-auth-app`, `@/email/email-contract`, `@/bot-check/bot-check-contract`, `@/dns/dns-contract`, `@/payments/payments-contract`, `@/screening/screening-contract`, `@/webhooks/create-webhook-app`, `@/files/create-files-app`, `@/jobs/run-daily-cron`, `@/resume-parsing/resume-parsing-contract` and `@/server/create-web-app`.
  - `scenario.ts`, `concurrency-database.ts` and `src/seed/insert-generated-row.ts` import `@/seed/scenarios/scenario-builders`, which the plan excludes.
  - `src/seed/generator-validity.test.ts` imports every product schema and generator.
  - `test-database.ts` imports `@/copy/copy-contract` and `@/database/apply-database`, both of which the plan defers to unit 1.
  - `src/errors/errors-shared.ts` and `src/rate-limits/rate-limits-contract.ts` hold OnlyHuman's product codes and limits (`ERR_POSTING_NOT_OPEN`, `RL_SIGN_UP_IP` and others).

  Copied as-is, unit 0's PR fails typecheck and Knip. Since "each [unit is] verified before the next starts", unit 0 cannot pass. Several root files that the copied `package.json` scripts and CI need are not listed: `pnpm-workspace.yaml`, `drizzle.config.ts`, `vite.config.ts`, `.claude/settings.json` (the Stop hook), `scripts/agent-stop-check.sh`, `scripts/check-copy.ts`, `scripts/setup-local.ts`, `scripts/seed-local.ts` and `scripts/run-dev.mjs`.
- Evidence: Plan A Unit 0: "**Copied as-is** ... these source folders, which carry no OnlyHuman product logic: ... `src/seed` (`create-rng.ts`, `insert-generated-row.ts`, `generator-validity.test.ts`, `seed-instant.ts` ...), `src/test-utils` (all but `make-documents.ts`, rewritten in unit 2b for PDFs)". `git show origin/main:src/test-utils/setup-app.ts` shows the imports above. `git show origin/main:package.json` shows `"lint": "... && knip"` and `"setup:local": "... scripts/setup-local.ts"`.
- Suggested fix: Split the list into three:
  - Files copied verbatim, checked by `grep "from '@/"` against the copied set.
  - Files trimmed in unit 0: `errors-shared.ts`, `rate-limits-contract.ts`, `test-database.ts`.
  - Files rewritten in unit 1: `setup-app.ts`, `scenario.ts`, `concurrency-database.ts`, `insert-generated-row.ts`, `generator-validity.test.ts`.

  Add the missing root and script files. Either let unit 0 end without the test harness (tests start in unit 1), or move the harness rewrite into unit 0 and re-estimate it. The 190k Sonnet estimate assumed a mechanical copy.

### R2-8: This plan's own path fails the `Plan:` trailer check in OnlyHuman's CI

- Severity: major
- Category: compliance
- Finding: OnlyHuman's `scripts/check-trailers.mjs` accepts only `Plan: docs/plans/\d{4}[a-z]?-[a-z0-9-]+/plan.md`. This plan lives one folder deeper, at `docs/plans/0006-paperfulpost/exec-a/plan.md`. Running the check on this branch fails both commits that already cite it. A PR from this branch therefore fails CI, and the CC8 evidence chain for plan A is broken in the repo that holds its review history. The ASR history must not be squashed (`asr.md`, "do not squash it away"), so this cannot be fixed by rewriting the commits. AGENTS.md rule 2 states the form as `docs/plans/NNNN-slug/plan.md`.
- Evidence: Running `git show origin/main:scripts/check-trailers.mjs` as a script over `origin/main..HEAD` outputs: "09d67bf0 plan 0006-A: ASR round 1 report and revision 2: no Plan: trailer" and "c2479320 plan 0006-A: draft execution plan A (core API): no Plan: trailer", and exits 1.
- Suggested fix: Decide before more commits pile up, and record the choice in the plan. Either move execution plans to top-level folders (for example `docs/plans/0007-paperfulpost-exec-a/`), with later commits citing the new path and a note explaining the two existing commits. Or extend the trailer regex to allow one sub-plan folder, in a plan-tracked commit. Because rule 2's wording is policy, ask Rafael whether a nested plan path satisfies it. The new repo's `docs/plans/0002-exec-a/` path already passes.

### R2-9: A4 is not carried to the first deploy, and the parent's test is not handed on

- Severity: minor
- Category: scope
- Finding: A4 is default-proceeds and plan A never deploys, so it binds nothing yet. But the "Handed to plans B and C" list does not say that plan B's first deploy must confirm A4, or that plan C should restore or formally retire plan 0006's test "An unauthenticated browser gets 404 on a test-mode signer page". The plan only says plan C "may add the login gate". The 50-requests-a-day cap is one of A4's four controls and has no test.
- Evidence: Plan A Unit 3: "Plan C may add the login gate for unframed test pages." Handed to plans B and C: no A4 item. Tests: watermark and 24-hour expiry only.
- Suggested fix: Add A4 to the plan B list as a deploy precondition, and the parent test to the plan C list. Add a test that the 51st test create in a day is refused.

### R2-10: The metadata blind index encoding is ambiguous and shares a key with the signer HMACs

- Severity: minor
- Category: correctness
- Finding: `key + "=" + value` collides when a key or value contains `=`: key `a=b` with value `c` has the same input as key `a` with value `b=c`. The same per-account key also produces `name_hmac` and `address_hmac`, with no domain separation. Both effects stay inside one account, so this is a correctness problem, not a leak.
- Evidence: Plan A Unit 1: "indexed as `HMAC(account_metadata_key, key + "=" + value)` ... The same key produces the `name_hmac` and `address_hmac`".
- Suggested fix: Use length-prefixed or JSON-array encoding, and a fixed label per use (`"metadata"`, `"name"`, `"address"`) in the HMAC input.

### R2-11: `request_logs` "path" may store metadata filter values from the query string

- Severity: minor
- Category: privacy
- Finding: api.md filters lists with `metadata[caller_ref]=...` in the query string. If `request_logs.path` keeps the query, those `confidential` values land, unencrypted, in a table classed `internal`. That undercuts R1-9's rule that every copy of metadata is encrypted. OnlyHuman's `logEvent` uses `c.req.path`, which has no query, but the plan does not say the same for `request_logs`.
- Evidence: Plan A Unit 2: "`GET /v1/request_logs` (last 7 days of the account's API calls: method, path, status, request ID, time; no bodies)". Security table: "Request logs | `internal` (no bodies)".
- Suggested fix: Say "path without query string", and add a one-line assertion to the request-log test.

### R2-12: Embed origins are not per mode, and `targetOrigin` selection is unspecified

- Severity: minor
- Category: security
- Finding: `http://localhost` is allowed "in test mode", but `embed_origins` is an account setting with no mode, so a localhost origin also frames live pages once live mode exists. The plan says `postMessage` uses "the matched embed origin", but not how the framed page learns its parent's origin when several are registered. `location.ancestorOrigins` is not available in every browser, and `document.referrer` can be stripped.
- Evidence: Plan A Unit 2: "scheme `https` (or `http` for `localhost` in test mode)". Unit 3: "uses the matched embed origin as `targetOrigin`".
- Suggested fix: Store origins per mode, or refuse `http:` origins for live pages at render. Have the embedder pass its origin as a fragment parameter, which the page accepts only if it is in the stored set.

### R2-13: The CI cost figure ignores OnlyHuman's use of the same minutes pool

- Severity: minor
- Category: cost
- Finding: The estimate treats GitHub's 3,000 free minutes as available to paperfulpost. The same plan says the account's budget is "currently exhausted", so OnlyHuman already uses that pool. 20 runs x 10 minutes x 22 days is 4,400 minutes. If none of it is free, that is about $35 a month at the plan's $0.008 rate, not $8. Rafael decides the blocking decision A3 on this number.
- Evidence: Plan A Cost impact: "about 4,000 minutes a month: GitHub's 3,000 free private minutes plus about $8 of overage ... The account's Actions budget is currently exhausted". OnlyHuman `ci.yml`: "Free minutes only; the account's Actions spending limit is $0."
- Suggested fix: Present the range in A3: about $8 if the pool were unused, about $35 with OnlyHuman's current use. Check the current per-minute rate when writing the decision.

### R2-14: The relay's SSRF check sits in a Sonnet unit and does not pin the resolved address

- Severity: minor
- Category: security
- Finding: The relay is the only component that can reach private networks. It "repeats the checks after resolving DNS" but does not say it connects to the address it checked. Without that, a DNS rebind between the check and the connect passes. Its code is in unit 4 (Sonnet). `model-tiers.md` puts the first instance of a security pattern on Opus.
- Evidence: Plan A Unit 2: "the static IP relay (a real server) repeats the checks after resolving DNS and refuses private, loopback and link-local ranges." Unit 4 tier: "Sonnet | Follows a published spec with test vectors".
- Suggested fix: State "connect to the checked IP with the original Host and SNI". Move the relay's guard into unit 2 (Opus) beside `safe-fetch.ts`, leaving unit 4 to wire it.

### R2-15: One API-contract test is not testable as written

- Severity: minor
- Category: testing
- Finding: "at least one route that returns it" cannot be checked from the registry alone. Either it needs per-code route tests, which is costly and wasteful, or it gets quietly dropped.
- Evidence: Plan A Tests, API contract: "Every `ERR_` maps to a unique public code with a docs anchor and at least one route that returns it."
- Suggested fix: Check that every public code appears in the emitted OpenAPI spec's error responses, which `check-codes.mjs` can read. Drop the route clause.

## Compliance checklist coverage

- **Section 1, classification.** Applies. Covered: caller PDFs are `restricted`, and endpoint secrets and token HMACs are classified. `request_logs` path is minor (R2-11).
- **Section 2, security.**
  - Authn and authz: covered for API routes. Signer token scope (R2-2), signer session revocation (R2-3) and cross-tenant webhook delivery (R2-6) are open.
  - Encryption: vault mode deviation (R2-4).
  - Browser and CSP: covered, with R2-12 minor.
  - SSRF: covered, with R2-14 minor.
  - Input validation and injection: covered.
  - Uploads: covered by the spike.
  - Secrets: covered by config key.
  - Dependencies and supply chain: covered.
  - Rate limits: covered. The A4 daily cap is untested (R2-9).
  - Audit log: covered.
  - Agent access: covered, with no production access.
  - Incident response: not applicable before deploy.
- **Section 3, privacy.** Synthetic data only. Retention is deferred to plan B, which is acceptable locally. No processors. No DPIA trigger.
- **Section 4, HR law.** Accessibility is covered (WCAG 2.2 AA, axe, accommodation copy). No hiring decisions are made.
- **Section 5, SOC2.**
  - CC6: covered.
  - CC7: covered, Python scan included.
  - CC8: broken for this plan's own commits (R2-8).
  - A1: not applicable before deploy.
- **Section 6, AI.** Not applicable. No product LLM calls; the MCP server only calls the API.

## Out of scope

- Copying `AGENTS.md` "with the product name changed and nothing else" leaves "a human-first recruiting platform ... handles candidate and employee data" as every agent's first line in paperfulpost. Decision 1 approved the copy in that form, so this is not a finding. A one-line description fix is worth putting to Rafael with the Commands commit.
- `pdfjs-dist` versions differ in their optional canvas dependency. The spike should confirm that nothing with an install script is pulled in, since the dependency table says "None".
- The docs site and the signer page share the API Worker origin. A separate docs host keeps any future docs XSS away from the signer session cookie (decision 10).

## Verdict rationale

Revision 2 fixes almost all of round 1 well, and the R1-1 rebuttal is accepted. One blocker remains: the outbox sweeper added for R1-17 queries Postgres every minute, which keeps Neon compute on permanently once deployed. Seven majors also remain:
- the signer token can set account-wide identity;
- the signer session cookie survives revocation;
- the vault deviates from the approved design without a record;
- the sweeper re-enqueues events forever for accounts without webhooks;
- webhook delivery has no cross-tenant test;
- unit 0's copy list still does not compile (R1-11);
- this plan's own path fails OnlyHuman's trailer check.

All of these can be fixed in the plan without a policy decision, except that R2-8 may need Rafael to read rule 2.
