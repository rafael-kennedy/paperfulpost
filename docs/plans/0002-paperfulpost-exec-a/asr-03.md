# ASR 03: Plan 0006a paperfulpost core API (execution plan A)

| Field | Value |
|---|---|
| Plan | `docs/plans/0006a-paperfulpost-exec-a/plan.md` at commit `e237021` (revision 3) |
| Reviewer | Claude Code subagent, Opus tier (claude-opus-5-5) |
| Date | 2026-12-16 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Rebuttal accepted | Round 2 accepted it. Revision 3 drops the inaccurate claim and carries A4 to plan B's first deploy and to plan C. Not re-raised. |
| R1-11 | Resolved, with residue | The three lists now match the imports on `origin/main`. I checked every verbatim source file with `git show origin/main:<file>`, and each imports only `@/errors/*`, `@/env/env-contract`, `@/server/log-event` and npm packages. Some verbatim files still carry OnlyHuman product content, or contradict plan A's own design. See R3-4. |
| R2-1 | Resolved | The KV gate `outbox:last_write`, the 15-minute window and the zero-query test answer the blocker. Residue is in R3-8. |
| R2-2 | Resolved | `pfp.signer_token` is gone. Signer tokens reach the database only as arguments of `signer_resolve` and `pdf_resolve`. A test sets `pfp.api_key` to a signer token HMAC and expects no rows. |
| R2-3 | Resolved, with residue | The cookie holds the token HMAC, is re-resolved on every request, carries the stated flags, and has a revocation test. The list of revoking states drops one that the parent requires. See R3-1. |
| R2-4 | Resolved | The vault does all crypto, as in the parent. Associated data binds each ciphertext to account, mode and request. The remaining risk is stated. |
| R2-5 | Resolved | `dispatched_at`, oldest-first sweeping, a cap of 16 endpoints, a stated count of 211 operations, and a test. Residue is in R3-7. |
| R2-6 | Resolved | `outbox_targets` and `delivery_record` filter by account and mode inside the function. There is a two-account test in both modes. |
| R2-7 | Resolved, with residue | See R1-11 and R3-4. |
| R2-8 | Resolved | `check-trailers.mjs` from `origin/main` accepts every commit in this plan's range (`d2c1451`, `d98662e`, `e19cc7f`, `e237021`). The renamed hashes are recorded under Request. |

Minors R2-9 to R2-15 are all addressed. I checked the R2-13 arithmetic: 1,400 minutes x $0.006 is about $8.40, and 4,400 minutes is about $26.40.

## Findings

### R3-1: Signer and PDF links stay live after the request completes

- Severity: major
- Category: security
- Finding: The parent revokes the signer link "at cancel, at expiry, and at `verified` or `closed`". Revision 3 lists the states in which `signer_resolve` returns nothing as "rotated, canceled, expired or deleted". `completed` is not in that list. Plan A's `advance` helper drives requests to `completed`, so plan A is where this rule first gets built. If the rule is missed, a stamped `restricted` document stays readable through `signer_url` and `pdf_url` until `expires_at`, which can be months away for live requests. No test would catch it: the revocation tests cover `signer_link`, cancel, `delete_data` and test-mode expiry, but not completion. The parent's rule is not listed as a deviation, so this looks like an omission rather than a choice.
- Evidence: Plan A Unit 3: "`signer_resolve`, which returns nothing for a rotated, canceled, expired or deleted link". Parent plan, The signer page: "**Lifetime:** valid until the request's `expires_at`. Revoked at cancel, at expiry, and at `verified` or `closed`. It stays valid through `received` and `needs_attention`". Plan A Tests: "A signer session cookie obtained before `signer_link`, cancel, `delete_data` or test-mode expiry gets 404 on its next request".
- Suggested fix: State the parent's full rule in unit 3. `signer_resolve` and `pdf_resolve` should return nothing once the request leaves `awaiting_signer`, `processing/received` or `requires_action` (the parent's "stays valid" set), and nothing for `completed`, `canceled` or `expired`. Add `advance` to `completed` to the revocation test, for the URL, the session cookie and `pdf_url`.

### R3-2: `delete_data` leaves the blind index and signer HMACs behind

- Severity: major
- Category: privacy
- Finding: Checklist section 3 requires deletion to cover "derived data, search indexes and caches". `metadata_index` is a search index over `confidential` metadata. `name_hmac` and `address_hmac` are keyed values derived from the signer's name and address; they still identify that person to anyone holding the account's index key. The plan says `delete_data` removes "documents, signer fields and metadata copies". It gives `metadata_index` a retention of "With request", and the request row survives `delete_data`, because the chain is kept. Taken together, the plan's own text keeps the index after deletion. A metadata filter would then still match a request whose data was deleted. The parent's rule that `delete_data` returns `409` on an open request is also untested here.
- Evidence: Plan A Tests, Data handling: "`delete_data` removes documents, signer fields and metadata copies, keeps the chain". Security table: "`metadata_index` | `internal` (keyed HMACs) | ... | With request". Checklist section 3: "Data subject rights: can the record be exported and deleted on request, including ... derived data, search indexes and caches?" Parent Deletion: "Only for canceled or final requests; an open request returns `409`".
- Suggested fix: Have `delete_data` also delete the request's `metadata_index` rows and null `name_hmac` and `address_hmac`. Change the retention cell to "Until `delete_data` or the request's retention". Extend the test: after `delete_data`, a filter on the old metadata value returns nothing, and an open request returns `409`.

### R3-3: The signer page has no lawful place under the copied UI conventions

- Severity: major
- Category: conventions
- Finding: Plan A copies `docs/architecture/conventions.md` and `eslint.config.mjs` verbatim. It does not copy `src/ui`, `src/web`, `tokens.css` or the Vite build, and it says "The signer page is server-rendered by Hono, so plan A has no SPA build." The signer page is a UI with a download button, an accessibility note, brand styling and a client script. That script reads the fragment, posts it to `/signer/session`, keeps the token in memory when embedded, and calls `postMessage`. Under the copied rules this page is not specified:
  - Rule 26: features build UI only from `src/ui/`, which will not exist. The copied lint (`react/forbid-elements`) rejects a raw `<button>` in any JSX outside `src/ui/`.
  - Rule 27: tokens only, from a `tokens.css` that will not exist. The parent says the signer page takes its direction from the logo.
  - Rule 31: `*.tsx` files are browser code. A Hono JSX page that renders server data must be arranged so that it imports no server modules.
  - Rule 29, pending: browser `fetch` is allowed only in `src/web/api-client.ts`.
  - The copied `http-security.ts` CSP allows scripts only from listed sources. So the page script must be a served asset, but no build step produces one from TypeScript.

  Whatever the unit 3 author does, it either fails lint or breaks a rule without the "approved exception" that conventions require ("this file wins unless a plan records an approved exception"). It is also exactly what rule 14 means by "the first slice of a kind is the template".
- Evidence: Plan A Unit 0: "**Not copied:** every product folder (... ui, web ...)", and "`vite.config.ts`, `index.html` ... The signer page is server-rendered by Hono, so plan A has no SPA build." Conventions rule 26: "Features build UI only from `src/ui/` components." `origin/main:eslint.config.mjs` line 74: `'react/forbid-elements'` bans `button`, `input`, `select` and others outside `src/ui/**`.
- Suggested fix: Pick one approach in the plan and record it:
  - Copy a minimal `src/ui/` (button, link, `tokens.css` with the paperfulpost palette from the logo) and build the page script with `esbuild` (already present through vitepress and wrangler) into a static asset.
  - Or record a named exception for server-rendered pages: where they live, how they are styled, how the script is built and served under CSP, and which lint rules are relaxed for which paths.

  Re-estimate unit 3 if needed.

### R3-4: Three "copied verbatim" files contradict plan A or carry OnlyHuman product code

- Severity: major
- Category: correctness
- Finding: The import check that resolved R2-7 shows these files compile. It does not show that they fit:
  - `src/server/http-security.ts` hard-codes `"frame-ancestors 'none'"` and `X-Frame-Options: DENY`, and its `checkCSRF` requires `Origin` to equal the app origin and a JSON body on every state-changing request. Applied as is, it breaks embedding: a second CSP header with a wider `frame-ancestors` is intersected with `'none'`, not added to it. It also breaks server-to-server API calls, which send no `Origin`, and `POST /v1/files` multipart uploads. It sets `Referrer-Policy: same-origin`, where the parent requires `no-referrer` on signer pages.
  - `src/queues/queues-contract.ts` defines OnlyHuman's `email`, `scan`, `parse`, `promote` and `screening` queues (`resumeFileID`, `applicationID`). The plan's Knip ignores are "temporary ... unit 1's verification checks they are gone", but no paperfulpost unit will ever use these. So either that check fails, or candidate-domain code stays in the new repo.
  - `eslint.config.mjs` carries OnlyHuman's glossary rule ("Glossary: Candidate, not Applicant. See docs/glossary.md"), which points to a file plan A does not create (see R3-5).
- Evidence: `origin/main:src/server/http-security.ts` lines 26 and 40: `"frame-ancestors 'none'"` and `c.header('X-Frame-Options', 'DENY')`. Lines 55 to 62: "for every state-changing request, the app Origin and a JSON body". `origin/main:src/queues/queues-contract.ts`: `promoteQueueMessageSchema = z.object({ kind: z.literal('promote'), applicationID: z.uuid() })`. Plan A Unit 0: "**Copied verbatim.** ... `src/queues/queues-contract.ts` ... `src/server/http-security.ts`".
- Suggested fix: Move `http-security.ts` and `queues-contract.ts` to the "Trimmed in unit 0" list:
  - `http-security.ts`: make `frame-ancestors` and frame options a per-route option. The signer route builds them from stored origins, and everything else defaults to `'none'`. Apply `checkCSRF` only to cookie-bearing `/signer/*` routes. Set `no-referrer` on signer and file routes.
  - `queues-contract.ts`: keep only the producer type and the memory queue, with paperfulpost's outbox and delivery message schemas added in unit 4.

  Replace the Applicant glossary rule in `eslint.config.mjs` with paperfulpost's (R3-5).

### R3-5: No glossary for the new repo, which conventions require of its first code plan

- Severity: major
- Category: conventions
- Finding: Plan A is the first code-bearing plan in paperfulpost. Conventions rule 4, which plan A copies, says "The first code-bearing plan creates it" (`docs/glossary.md`), and the enforcement table drives `id-denylist` and cspell `flagWords` from it. Plan A trims cspell's product words but creates no glossary. The copied `AGENTS.md` Map points agents at `docs/glossary.md`. Plan 0006 and api.md already use several words for overlapping concepts, which is exactly what rule 4 exists to stop: "caller", "customer" and "account"; "signer" and "recipient"; "signature request" and "request"; "signature fields" and "signature blocks". Without a glossary, seven units written by different agents will fix these names in tables, types and the public SDKs, where renaming later is a breaking change.
- Evidence: Conventions rule 4: "One word per domain concept, recorded in `docs/glossary.md` with its banned synonyms ... The first code-bearing plan creates it." Plan A Unit 0: "`cspell.json`: OnlyHuman's product words removed." There is no glossary anywhere in plan A's units or files.
- Suggested fix: Add to unit 0 or unit 1: write `docs/glossary.md` for paperfulpost, with a term and its banned synonyms for each concept above. Wire it into the cspell `flagWords` and the eslint `id-denylist`, replacing OnlyHuman's entries.

### R3-6: Audit gaps: endpoint delete is unaudited, and audit append-only is untested

- Severity: minor
- Category: compliance
- Finding: api.md has `webhook_endpoint` delete. The audit constant list has create, update and secret issue, but no delete. Checklist section 2 names delete as a security-relevant event. The tests check that custody is append-only, but not that the audit log is. The checklist requires it to be "append-only to the application".
- Evidence: Plan A Unit 1: "`AUDIT_WEBHOOK_ENDPOINT_CREATED`, `AUDIT_WEBHOOK_ENDPOINT_UPDATED`, `AUDIT_WEBHOOK_SECRET_ISSUED`". Tests: "`custody_events` cannot be updated or deleted by `pfp_app`".
- Suggested fix: Add `AUDIT_WEBHOOK_ENDPOINT_DELETED` and its test. Add `audit_events` to the append-only test.

### R3-7: The sweeper re-enqueues rows that are only slow, and the consumer's idempotency is unspecified

- Severity: minor
- Category: correctness
- Finding: The sweeper re-enqueues any undispatched row older than 60 seconds. Rows that are queued but delayed, for example during a consumer backlog, a Queues incident or batch waits, get another copy every minute, up to 500 a minute. That grows the backlog it is waiting on, and each copy is billed. Two copies of one outbox message processed at once can both find no delivery row and both enqueue a delivery, so the endpoint receives the event twice. "Idempotent on (outbox ID, endpoint)" does not say what enforces it.
- Evidence: Plan A Unit 4: "reads up to 500 undispatched outbox rows older than 60 seconds ... and re-enqueues them" and "The consumer is idempotent on (outbox ID, endpoint)."
- Suggested fix: Record `enqueued_at` on the outbox row, and re-enqueue only rows last enqueued more than, for example, 5 minutes ago. Enforce idempotency with a unique (outbox_id, endpoint_id) row in `webhook_deliveries`, inserted by `delivery_record` before the delivery message is sent, with conflicts skipped.

### R3-8: The idle guard covers only the API Worker, and one idle claim is inaccurate

- Severity: minor
- Category: cost
- Finding: Only "the API Worker" writes `outbox:last_write`. Plans B and C add more event writers (staff intake, jobs, Lob webhooks). If any of them forgets the write, its lost enqueues are silently never recovered. The safe structure, which principles rule 4 suggests for audit, is one library call that writes the event, the outbox row and the KV key. Separately, "the database sleeps 20 minutes after the last state change" is not true: delivery retries write the database at 12-hour steps for up to 3 days after the last change. That cost is bounded and caused by traffic, so it is acceptable. Time-driven events such as `signature_request.expired` will need a timer in plan B that faces the same constraint.
- Evidence: Plan A Unit 4: "Before the event transaction, the API Worker writes a KV key `outbox:last_write`" and "the database sleeps 20 minutes after the last state change". Delivery: "every 12 h to 3 days (11 attempts) ... each delivery attempt one database write".
- Suggested fix: Put the KV write inside the single function that records an event, and say so. Reword the idle sentence to cover retries. Add to the plan B hand-off list: "`expires_at` transitions must not poll the database on a timer".

### R3-9: Unit estimates disagree between the headings and the table

- Severity: minor
- Category: estimate
- Finding: Unit 1's heading says 330k and the table says 400k. Unit 2's heading says 360k and the table says 380k. The total uses the table.
- Evidence: "### Unit 1: schema, identity, encryption, generators (Opus, 330k)" and the Work units row "| 1 | ... | Opus | ... | 400k |". "### Unit 2: public API (Opus, 360k)" and "| 2 | ... | 380k |".
- Suggested fix: Make the headings match the table.

### R3-10: `paperful listen` polls every 2 seconds with no end

- Severity: minor
- Category: cost
- Finding: Each poll reaches Postgres. A `listen` left running overnight, which is common with dev tunnels, keeps Neon compute awake for as long as it runs. Test mode is free, so that cost has no revenue against it. It is traffic, so it is not an idle-cost breach, but principles rule 2 asks for predictable cost and no surprise billing.
- Evidence: Plan A Unit 16: "`listen --forward-to` polls `/v1/events` every 2 seconds". `decisions/0001-stack.md`: "Neon compute resumes on the first query after 5 idle minutes."
- Suggested fix: Back off to 30 seconds after a few minutes with no events, and reset on activity. Exit, with a message, after some hours of no events.

### R3-11: `pdfjs-dist` is chosen over `unpdf`, which OnlyHuman already runs on Workers

- Severity: minor
- Category: correctness
- Finding: OnlyHuman's `package.json` already depends on `unpdf`, a pdfjs build for serverless runtimes, presumably used by the resume parsing that plan A does not copy. Plain `pdfjs-dist` on Workers needs a fake worker and has known runtime friction, which the spike exists to discover. The dependency table neither names `unpdf` nor says why not. Conventions rule 23 and checklist section 2 ask for a reason for each new dependency.
- Evidence: `origin/main:package.json`: `"unpdf": "^3.0.0"`. Plan A dependency table: "`pdfjs-dist` (>= 4.2.67) | api | Tags, anchors, content bounds".
- Suggested fix: Spike `unpdf` first, checking that its bundled pdfjs version includes the CVE-2024-4367 fix. Record why if `pdfjs-dist` is kept.

### R3-12: The spike's fallback does not address a memory failure

- Severity: minor
- Category: correctness
- Finding: The pass criterion includes "under 100 MB". If the large file fails on memory, the fallback is "stamping in a Queues consumer". Queue consumers run in Workers isolates with the same 128 MB memory limit, so the fallback only helps a CPU or wall-time failure.
- Evidence: Plan A Unit 0: "If the large file fails, the fallback is stamping in a Queues consumer ... if that also fails, the size cap is lowered".
- Suggested fix: Split the fallback by cause. Use a Queues consumer for CPU or time. For memory, lower the cap or stamp page by page.

### R3-13: Unit 4 is Sonnet but now owns the concurrency and idle-cost logic

- Severity: minor
- Category: estimate
- Finding: Revision 3 put new logic in unit 4: the KV gate, which is the only thing between this design and an always-on database (R2-1); outbox idempotency under duplicate messages (R3-7); and the sweeper's ordering. `model-tiers.md` lists "concurrency" and "the first instance of a new pattern" as Opus work. The stated reason for Sonnet, "Follows a published spec with test vectors", covers signing only.
- Evidence: Work units: "| 4 | Events, outbox, webhooks, polling, test helpers | Sonnet | Follows a published spec with test vectors; the security-sensitive pieces (relay guard, queue role functions) are built in Opus units |".
- Suggested fix: Make unit 4 Opus. Or split it: an Opus slice for the outbox, consumer idempotency and sweeper, and a Sonnet slice for signing, payloads, polling and test helpers.

## Compliance checklist coverage

- **Section 1, classification.** Applies and is covered. The `metadata_index` retention conflicts with deletion (R3-2).
- **Section 2, security.**
  - Authn and authz: covered, including identity derived from credentials, cross-tenant API and webhook tests, and the signer session. Revocation at completion is missing (R3-1).
  - Browser: CSRF and headers need adapting for embedding and the bearer API (R3-4).
  - SSRF: covered, with the relay pinning resolved addresses.
  - Input validation and uploads: covered through schemas and the hostile-PDF spike.
  - Secrets: named by key, local only.
  - Dependencies: covered, with R3-11 minor.
  - Rate limits: covered.
  - Audit: covered except endpoint delete and the audit append-only test (R3-6).
  - Agent access: no production access.
  - Incident response: not applicable before deploy.
- **Section 3, privacy.** Synthetic data only. Deletion of derived data and search indexes is incomplete (R3-2). Retention jobs are in plan B. No processors.
- **Section 4, HR law.** Accessibility is covered (WCAG 2.2 AA, axe, accommodation copy key). No hiring decisions.
- **Section 5, SOC2.**
  - CC6: covered, with R3-6.
  - CC7: covered.
  - CC8: the trailer check passes on this branch.
  - A1: not applicable before deploy.
- **Section 6, AI.** Not applicable. No product LLM calls.

## Out of scope

- `pdfjs-dist` parses untrusted PDFs inside the internet-facing API Worker, which holds `API_KEY_PEPPER`, `SIGNER_SESSION_KEY`, `FILES_LINK_SIGNING_KEY` and the vault binding. The parent approved server-side parsing, so this is not a finding. Moving parsing and stamping to a separate Worker with no secrets would reduce the impact of a parser bug, and could be worth raising with plan B's deploy work.
- Polling integrations that follow api.md's "every 30 seconds" advice keep Neon awake permanently for that account. This is traffic, so it is allowed, but a cheap KV "latest event" check in front of `/v1/events` would let idle pollers skip the database. It is worth measuring once real callers exist.
- The copied policy docs link to files that will not exist in the new repo (`docs/decisions/0001-stack.md`, `0002-design.md`, `docs/research/ai-friendly-codebase.md`). Rafael's approval covers copying them unchanged, so fixing the links needs his approval too.

## Verdict rationale

Revision 3 resolves the round 2 blocker and all seven round 2 majors well. Five new majors remain:
- signer links are not revoked at completion, which drops a parent rule on the only unauthenticated document route;
- `delete_data` leaves the search index and signer HMACs behind;
- the signer page has no lawful shape under the copied UI conventions;
- three "verbatim" files contradict embedding or carry OnlyHuman product code;
- the new repo gets no glossary.

All five can be fixed in the plan text without a decision from Rafael.
