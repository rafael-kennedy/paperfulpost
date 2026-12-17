# Plan 0006a: paperfulpost core API (execution plan A)

| Field | Value |
|---|---|
| Status | Approved by Rafael, 2026-12-16 03:57 UTC (revision 5, after escalation per asr.md) |
| Requested by | Rafael |
| Author | Claude (Opus) |
| Date | 2026-12-16 |
| ASR rounds | See ASR history |

## Request

Rafael approved plan 0006 revision 8 on 2026-12-16 at 03:20 UTC, on a
decision card whose approve option read: "I mark it approved, create the
paperfulpost repo and write execution plan A, which gets its own review."
The product request is plan 0006's
[request.md](../0001-paperfulpost/request.md). The parent plan is
[plan.md](../0001-paperfulpost/plan.md), with the public API in
[api.md](../0001-paperfulpost/api.md). Plan 0006's Work units section
splits execution into plans A, B and C; this is A: units 0 to 4, 2b and
16.

On 2026-12-16 at 03:44 UTC, after the repo existed, Rafael asked: "Ok,
we good to build to a prototype we can e2e?" Revision 4 answers with unit
5p, which closes the loop locally with stand-ins for the accounts he has
not set up (R4-9).

**Path** (R2-8). This plan lived at `docs/plans/0006-paperfulpost/exec-a/`
for revisions 1 and 2. OnlyHuman's `check-trailers.mjs` and AGENTS.md
rule 2 accept only `docs/plans/NNNN-slug/plan.md`, so revision 3 moves it
to `docs/plans/0006a-paperfulpost-exec-a/`, which both accept. The two
commits that cited the old path (the draft and revision 2) had their
`Plan:` trailer reworded to the new path on this unmerged branch; their
content is unchanged, and the ASR reports name the original hashes:
`c247932` is now `d2c1451`, and `09d67bf` is now `d98662e`.

## Executive summary

Plan A builds the part of paperfulpost a developer touches: a new private
repo with OnlyHuman's tooling, the database, the public API, PDF stamping,
the signer page with embedding, webhooks and polling, test mode, the
TypeScript and Python SDKs, the CLI, the MCP server and the docs site. At
the end a developer with seeded test keys can create a signature request,
embed the signer page, receive every webhook, and drive a request to
`completed` with test helpers. Unit 5p, added at Rafael's request for "a
prototype we can e2e", closes the physical loop locally with stand-ins: a
scanned, signed page uploaded to a dev-only intake page is matched by its
QR code and completes the request, firing the real webhook. Real mail,
Stripe, the staff console and live mode stay in plans B and C. Estimate
3.50M tokens, 1.28M over this plan's share of plan 0006, of which 0.42M
is intake work pulled forward from plan B. No idle cost, including after
deploy: nothing in plan A queries the database without traffic. Risk:
the public API is the attack surface, so every unit but 0 and 16 is
Opus.

## Goals

1. A working repo `rafael-kennedy/paperfulpost` with CI, lint, the
   process docs and the commands in its `AGENTS.md`.
2. Every API endpoint in api.md, in test mode, with live mode refusing
   until plans B and C land.
3. Stamped PDFs as in plan 0006's mockup, signer page, PDF link and
   embedding.
4. Webhooks (rich, doorbell), the event log, polling, test helpers.
5. TS and Python SDKs, CLI and MCP server generated from one OpenAPI spec,
   and a docs site.
6. An end-to-end prototype, run locally: create, sign on paper (or a
   simulated scan), upload, QR match, `completed` webhook, with
   stand-ins for mail and staff work (unit 5p).

## Non-goals

- Staff console, the real intake with its roles, custody receipts,
  retention jobs, IMb (plan B). Unit 5p's dev intake is a local stand-in.
- Accounts and signup UI, billing, Stripe, Lob, outbound mail (plan C).
  Plan A creates accounts and keys with the seed and a dev-only admin
  command.
- Live mode. `pfp_live_` keys cannot be created until plan C; the API
  rejects them with `authentication_error` / `live_mode_unavailable`.
- Any deploy to Cloudflare. Plan A runs locally and in CI. The first
  deploy needs decisions 10, 14 and 19 and is a runbook in plan B.
- Publishing SDKs, CLI or MCP server to npm or PyPI (outward-facing;
  waits for Rafael at go-live).

**Handed to plans B and C** (R1-19). Plan B: `extend_original`,
`release_original`, receipts and addenda, retention jobs, vision-model
match, a Cloudflare Logpush check at first deploy. Plan C: account users
and login, live keys, signer email for `email_delivery` accounts and its
test-only routing, dashboard settings for embed origins and support
contact, the static IP relay's host (a processor decision). Plan A builds
the magic test addresses and the fixture `result` itself (units 2 and 4).

Two carry-forwards from decision A4 (R2-9). Plan B's first-deploy runbook
lists A4 as a precondition: Rafael confirms or changes it before any test
document is reachable on the internet. Plan C either restores plan 0006's
test "An unauthenticated browser gets 404 on a test-mode signer page" for
unframed test pages, with the login gate, or records its retirement as a
deviation. Plan B also inherits the idle rule for time-driven work
(R3-8): `expires_at` transitions and retention must not poll the
database on a timer; they use the same KV gate or Queues delayed
messages. Plan B's real intake logs and shreds test-mode pages, as plan
0006 says, and adds the Split step (R4-9). Unit 5p hands plan B the
field transform: signature fields are stored in the caller's page
coordinates, and a stamped page shrunk to 96% for its stamp draws them
moved (scale about the top left), so plan B's field checks, and any
blank-field check on a scan, must map fields through the stamped page's
transform; unit 5p's simulator and intake do not.

## Approach

**In plain terms.** We copy OnlyHuman's proven skeleton (same languages,
same tools, same lint rules) into a fresh repo so we start from something
that already works. Then we build from the inside out: the database first,
then the API that writes to it, then the PDF stamping, then the
notifications, and last the developer tools, which are generated from a
single machine-readable description of the API so they cannot disagree
with it.

**Order.** Units run in sequence 0, 1, 2, 2b, 3, 4, 5p, 16, each a PR to
`main` in the new repo, each verified before the next starts.

### Unit 0: repo bootstrap and spike (Sonnet, 220k)

Copied from OnlyHuman `main` at a pinned commit, in three lists (R1-11,
R2-7). The verbatim list was checked by reading every `from '@/` import
on `origin/main`: each copied file imports only files in the first two
lists. Unit 0's last step repeats that check with
`grep -rhoE "from '@/[^']+'" src scripts` against the new tree.

**Copied verbatim.**

- Root: `.dependency-cruiser.cjs`, `knip.json`,
  `tsconfig.json`, `vitest.config.ts`, `vitest.concurrency.config.ts`,
  `playwright.config.ts`, `drizzle.config.ts`, `pnpm-workspace.yaml`,
  `.gitignore`, `.gitleaksignore`, `.githooks/`, `.github/workflows/ci.yml`,
  `.claude/settings.json` (the Stop hook).
- Scripts: `check-codes.mjs`, `check-em-dashes.mjs`, `check-trailers.mjs`,
  `register-alias.mjs`, `alias-hooks.mjs`, `agent-stop-check.sh`,
  `run-dev.mjs` (its Worker list edited to plan A's Workers).
- Source: `src/clock/clock-contract.ts`, `src/crypto/crypto-contract.ts`,
  `src/env/env-contract.ts`, `src/errors/app-error.ts`,
  `src/blobs/blobs-contract.ts`, `src/seed/create-rng.ts`,
  `src/seed/seed-instant.ts`, `src/test-utils/block-network.ts`,
  `read-link-token.ts`, `test-client.ts`, `src/server/log-event.ts`,
  `serve-cached.ts` and `serve-cached.test.ts`; from `src/ui`,
  `button.tsx`, `class-names.ts`, `notice.tsx`, `form-controls.tsx`
  (R3-3).

**Trimmed in unit 0.**

- `src/errors/errors-shared.ts`: only the generic codes the copied files
  use (`ERR_CONFIG_INVALID` and the HTTP-security ones); every OnlyHuman
  product code removed.
- `src/rate-limits/rate-limits-contract.ts`: the limiter kept, OnlyHuman's
  limit keys (`RL_SIGN_UP_IP` and the rest) removed.
- `package.json`: scripts for Vite, the SPA build and `cron:run` removed;
  dependencies cut to what the copied files import.
- `cspell.json`: OnlyHuman's product words removed; `flagWords` from
  paperfulpost's glossary.
- `eslint.config.mjs` (R3-4, R3-5): OnlyHuman's glossary rule ("Candidate,
  not Applicant") replaced by `id-denylist` entries from paperfulpost's
  glossary.
- `docs/glossary.md` (R3-5), new: one word per concept with its banned
  synonyms. Proposed entries: **account** (not customer, caller, tenant,
  in identifiers; "caller" stays in prose about API clients), **signer**
  (not recipient), **signature request**, short form **request** (not
  job, order), **signature field** (not signature block), **page code**,
  **return sheet**, **endpoint** (webhook endpoint, not hook or
  subscription), **event**, **delivery** (one attempt set to one
  endpoint), **outbox row**. Rafael may change any of these; the public
  API's names already match them.
- `src/server/http-security.ts` (R3-4): `frame-ancestors` and
  `X-Frame-Options` become a per-route option, `'none'` and `DENY` by
  default, and only the signer route builds them from stored origins
  (without `X-Frame-Options`, which cannot list origins). `checkCSRF`
  applies only to the cookie-bearing `/signer/*` routes; `/v1/*` routes
  are bearer-key and take JSON or multipart. `Referrer-Policy:
  no-referrer` on signer and file routes, as plan 0006 requires.
- `src/queues/queues-contract.ts` (R3-4): OnlyHuman's `email`, `scan`,
  `parse`, `promote` and `screening` messages removed; the producer type
  and memory queue kept. Unit 4 adds the outbox and delivery schemas.
- `vite.config.ts` and `src/ui/tokens.css` (R3-3): Vite kept for one
  entry, the signer page; the proxy entries and Tailwind kept, tokens
  replaced with a palette from the paperfulpost logo, marked for
  Rafael's review.
- `knip.json`: temporary ignore entries for contracts nothing uses yet,
  each with a comment naming unit 1; unit 1's verification checks they
  are gone.

**Rewritten in unit 1** (they import OnlyHuman's schema, scenarios or
product apps): `src/test-utils/setup-app.ts`, `scenario.ts`,
`test-database.ts`, `global-setup.ts`, `concurrency-database.ts`,
`src/seed/insert-generated-row.ts`, `generator-validity.test.ts`,
`src/env/worker-config.test.ts`, `src/server/http-security.test.ts`, and
`scripts/setup-local.ts`, `seed-local.ts`, `open-local-database.ts`,
`check-copy.ts`. Unit 0 therefore ends with typecheck, lint, Knip and
the copied tests passing, and no database test harness; the harness
arrives with the schema in unit 1.

**Adapted in unit 1, not copied** (they are built on OnlyHuman users,
sessions and employers): `src/database/*.sql`, `function-grants.json`,
`database-catalog.test.ts`, `cross-tenant-functions.test.ts`,
`classification.ts`, and `src/copy` (the copy store, trimmed to drafts and
release, no review page).

**Not copied:** every product folder (applications, auth, candidates,
credits, employers, enforcement, jobs, payments, postings, resume-parsing,
screening, staff, terms, ui, web, webhooks); `src/files` (rewritten in
unit 3); `src/server/create-web-app.ts`, `session-cookie.ts`,
`web-deps.ts`, `web-transactions.ts`, `web-worker*`;
`src/seed/fake-names.ts` and `scenarios/`; `src/test-utils/make-documents.ts`
(rewritten in unit 2b for PDFs); the rest of `src/ui` and all of
`src/web`; `index.html`, `e2e/`, `workers/`, `drizzle/`,
`scripts/run-cron-local.mjs`.

**The signer page follows OnlyHuman's UI rules unchanged** (R3-3): a
React page built by Vite into static assets the API Worker serves, made
only from `src/ui` components and tokens (rules 26, 27), with no server
imports (rule 31). It reads its display data as JSON from
`/signer/data`. One recorded exception to rule 29: its browser `fetch`
calls live in `src/signer/signer-api-client.ts`, because there is no
`src/web` here; that file is the page's one fetch boundary and the lint
rule's allowed path is changed to it.

**Policy files.** Copy `docs/process/`, `docs/architecture/`,
`AGENTS.md`, `CLAUDE.md` with the product name changed and nothing else, in
one commit with `Approved-by: Rafael, 2026-12-16, plan 0006 revision 8
approval (decision 1: unit 0 copies the process docs)`. Filling the
`AGENTS.md` Commands section is a second commit (R1-24); its basis is
AGENTS.md's own text, "The first code-bearing plan adds exact commands",
under the same approval, cited in that commit's trailer.
`docs/compliance/processors.md` starts empty with a header naming
decisions 14 and 15. The copied `AGENTS.md` still opens by describing a
recruiting platform; a one-line replacement is proposed to Rafael with the
Commands commit and lands only with his `Approved-by:`.

**Plans.** Copy plan 0006 (with api.md, request.md, postal-data.md, the
mockups and ASRs) into the new repo as `docs/plans/0001-paperfulpost/`
and this plan as `docs/plans/0002-paperfulpost-exec-a/`. OnlyHuman keeps its files so
its `Plan:` trailers still resolve (R1-23); a `README.md` beside them
says the live copies moved. From the copy onward, commits in the new repo
cite the new paths.

**Spike** in `spikes/` (deleted at the end of the unit, results recorded
under Deviations), each inside `wrangler dev` with the Workers CPU limit
set (R1-14):

- `pdf-lib` embedPdf, drawImage; `qrcode` PNG; `zxing-wasm` decode of a
  300 dpi crop; `unpdf` (or `pdfjs-dist`, see below; pdfjs at or above
  4.2.67, the CVE-2024-4367 fix, `isEvalSupported: false`) text
  extraction and operator list.
- The full create path (parse, find tags and bounds, stamp, encrypt twice)
  on a generated 20 MB, 30-page image-heavy PDF, measuring peak memory and
  CPU.
- Hostile fixtures: JavaScript, open action, embedded file, 10,000 tiny
  objects, a Flate bomb, and a 500-deep nested object.

Pass: every library runs; the full path stays under the CPU limit and
under 100 MB; hostile files are rejected or sanitized within both. The
fallback depends on the cause (R3-12). On CPU or wall time, stamping
moves to a Queues consumer (create returns `status_detail: printing`
until done). On memory, which a consumer shares (128 MB), stamping goes
page by page, and if that still fails the size cap is lowered. Rafael is
told of any lowered cap before unit 1 starts.

PDF parsing tries `unpdf` first (R3-11): OnlyHuman already runs it on
Workers, and it bundles a serverless pdfjs build. The spike checks that
its bundled pdfjs is at or above 4.2.67 and that `isEvalSupported: false`
can be set. Plain `pdfjs-dist` is the fallback, used only if `unpdf`
fails either check, with the reason recorded under Deviations.

### Unit 1: schema, identity, encryption, generators, test harness (Opus, 400k)

**Identity derived from the credential** (R1-2, R2-2). The one
per-transaction setting is `pfp.api_key`, an API key HMAC, never an
account or mode. Definer functions `app_current_account_id()` and
`app_current_mode()` look it up in `api_keys` (unrevoked only), the
pattern of OnlyHuman's `identity-helpers.sql`. RLS on every caller table
checks `account_id = app_current_account_id() AND mode =
app_current_mode()`. There is no signer-token setting: signer and PDF
tokens reach the database only as the argument of `signer_resolve` and
`pdf_resolve` under `pfp_public`, and each returns one request's fields,
so a signer credential can never widen to an account.

Roles, each with the definer functions it may call listed in
`function-grants.json` and checked by the catalog test:

| Role | Used by | May |
|---|---|---|
| `pfp_app` | API Worker | Caller tables through RLS |
| `pfp_public` | Signer and files routes | Only `signer_resolve(token_hmac)` and `pdf_resolve(token_hmac)`, which return one request's display fields or object key |
| `pfp_queue_webhooks` | Queues consumer and sweeper | Only definer functions: `outbox_pending(limit)`, `outbox_targets(outbox_id)` (the event's endpoints, filtered to the event's own account and mode inside the function), `delivery_record(outbox_id, endpoint_id, ...)` (refuses a pair from different accounts or modes), `outbox_mark_dispatched(outbox_id)`; no table grants, no request content beyond the encrypted payload (R2-6) |
| `pfp_admin_dev` | Seed and dev admin command, local only | Create accounts, keys, endpoints, settings; never granted in deployed config |
| `pfp_purge` | Retention (plan B) | Created now, unused |

Tables (as in plan 0006's Data model, limited to plan A): `accounts`,
`api_keys`, `requests`, `signature_fields` (replaces `signature_blocks`:
adds `source` `tag`, `anchor`, `rect`, `appended`, and resolved `rect`),
`page_codes`, `files`, `events`, `event_outbox`, `webhook_endpoints`,
`webhook_deliveries`, `idempotency_keys`, `custody_events`,
`audit_events`, `price_list`, `request_charges`, `platform_settings`,
`metadata_index`, `request_logs`, `embed_origins`. Each column carries its
`classification` token (conventions rule 10), with caller PDFs
`restricted` (R1-3).

**Encryption** (R1-4, R2-4). The real `vault` Worker is built here, as
plan 0006 designs it: no route, `workers_dev` off, reached only by service
binding, holding the KEKs, and doing all document crypto. Data keys never
leave it. The API, files and queue Workers call it with one method per
need: `sealDocument` and `openDocument` (streamed bodies for PDFs),
`sealFields` and `openFields` (a batch of small fields in one call per API
request). Each ciphertext carries `account_id`, `mode` and `request_id` as
associated data, and the vault refuses an open whose stated request does
not match, so a ciphertext cannot be swapped between requests or accounts.
What this does not stop, as in plan 0006: a compromised calling Worker can
ask the vault to open anything it can name. The vault's job is to keep
KEKs and data keys out of internet-facing Workers, not to authorize
callers. Service binding calls carry no request fee (Cloudflare Workers
pricing). Unit 0's spike measures a 20 MB seal and open through the
binding. Locally the vault reads its KEKs from `.dev.vars`. Encrypted
under the request key: the stored PDFs, signer name and address,
`metadata`, and every stored copy of metadata (`events.snapshot`,
`idempotency_keys.response`, `webhook_deliveries` payload) (R1-9).

**Metadata filter** (R1-9, R2-10). Top-level string values are indexed as
`HMAC(account_index_key, JSON.stringify(["metadata", key, value]))` in
`metadata_index`; list filters match on that, never on ciphertext. The
same per-account key produces `name_hmac` as `HMAC(key,
JSON.stringify(["name", name]))` and `address_hmac` with the label
`"address"`, so the three uses cannot collide. The vault computes these
HMACs; the per-account key is wrapped by `ACCOUNT_KEY_KEK` and never
leaves it.

**Custody.** `custody_events` append-only with the hash chain functions,
so plan B builds receipts on them.

**Audit** (R1-16). `audit_events` and `app_audit()` adapted from
OnlyHuman's `identity-helpers.sql` with `actor_kind` (`api_key`,
`admin_dev`, `system`) and `actor_id`. Constants in
`src/audit/audit-shared.ts`: `AUDIT_API_KEY_CREATED`,
`AUDIT_API_KEY_REVOKED`, `AUDIT_WEBHOOK_ENDPOINT_CREATED`,
`AUDIT_WEBHOOK_ENDPOINT_UPDATED`, `AUDIT_WEBHOOK_ENDPOINT_DELETED`,
`AUDIT_WEBHOOK_SECRET_ISSUED`,
`AUDIT_REQUEST_DATA_DELETED`, `AUDIT_SIGNER_LINK_ROTATED`,
`AUDIT_ACCOUNT_SETTING_CHANGED`. Rows hold IDs only.

**Generators** for every table in the same commit (rule 5). One scenario
seed: an account with test keys, an endpoint, embed origin
`http://localhost:5173`, a support contact, and three requests at
different statuses.

### Unit 2: public API, fetch guard, relay guard (Opus, 380k)

Hono routes for every endpoint in api.md and plan 0006's API section,
with zod schemas registered through `@hono/zod-openapi` as the single
source of the spec. `extend_original` and `release_original` return
`invalid_request_error` / `not_available_yet` (plan B). Added to api.md's
list (R1-12): `POST /v1/events/{id}/resend` and `GET /v1/request_logs`
(last 7 days of the account's API calls: method, path without its query
string, status, request ID, time; no bodies or query values, R2-11), both
in the spec and the tenant tests.

- Key auth by HMAC lookup through `pfp_app` and the identity functions.
- Dated `Paperful-Version`, one version `2027-01-15`.
- Idempotency as specified; replays never hold `signer_url` or `pdf_url`.
- Errors (R1-10). Internal constants stay `ERR_` with value equal to name
  in `src/errors/errors-shared.ts`, so the copied `check-codes.mjs` holds.
  One literal registry `PUBLIC_ERROR_CODES` maps each to its public
  snake-case code and `type`. `check-codes.mjs` is extended to check the
  registry: unique public codes, every `ERR_` mapped, every public code
  with a docs anchor. This is the recorded exception conventions require
  for the public contract.
- Pagination, `metadata` (4 KB JSON, 5 levels, filter via
  `metadata_index`), `metadata` update, files, quotes, cancel,
  `signer_link`, `delete_data`, `GET /v1/balance` (test balances).
  `delete_data` (R3-2) returns `409` on an open request, as plan 0006
  says. On a canceled or final one it deletes the documents, signer
  fields and every metadata copy, deletes the request's `metadata_index`
  rows, sets `name_hmac` and `address_hmac` to null, and revokes links;
  the custody chain stays.
- **One fetch guard for every caller-supplied URL** (R1-7), in
  `src/fetch/safe-fetch.ts`, used by file-by-URL and webhook delivery:
  HTTPS on port 443 only; no IP literals, no single-label hosts, none of
  our own domains; `redirect: 'manual'`, each hop re-checked, at most 3; a
  streaming byte cap (20 MB for files, 256 KB read of webhook responses);
  10 second timeout. Workers cannot see resolved IPs, so the guard relies
  on Workers egress never reaching private networks. Webhook endpoint URLs
  are checked at create and update and again at delivery.
- **The relay's guard** (R2-14) is written here, beside `safe-fetch.ts`,
  because the static IP relay is the one component that can reach private
  networks. It resolves the host, refuses private, loopback, link-local,
  CGNAT, multicast and unspecified ranges for IPv4 and IPv6 (including
  IPv4-mapped IPv6), then connects to the address it checked, sending the
  original `Host` header and TLS SNI, so a DNS rebind between check and
  connect has nothing to swap. Redirects are re-resolved and re-checked
  per hop. Unit 4 only wires it into delivery.
- **Account settings** (R1-8), set in plan A by the seed and the dev
  admin command only. `embed_origins` (R2-12) is a table keyed by account
  and mode: each origin parsed with `new URL()`, scheme `https`, or `http`
  only for `localhost` and only in test mode, no path, query, fragment,
  wildcard or credentials, stored as the serialized origin, at most 10 per
  mode. A live signer page reads only live origins. `support_contact`: `mailto:` or `https:` only, checked at write
  and at render.
- Prices from `price_list` (decision 12); the seed holds the pricing
  thread's numbers ($0.50 a page, $2.00 minimum, $1.00 unbranded),
  marked as test values.
- Magic test addresses (R1-19): `postal_code: "00000"` returns
  `address_undeliverable`; `"00001"` creates normally and goes to
  `requires_action` / `undeliverable` when advanced.
- Rate limits on every route, keyed by API key, and on the
  unauthenticated routes by connection (R1-22). Test-mode creates are
  capped at 50 per account per UTC day (decision A4); the 51st returns
  `rate_limit_error` / `test_mode_daily_limit`.
- Webhook endpoints are capped at 16 per account per mode (R2-5); the 17th
  returns `invalid_request_error` / `endpoint_limit_reached`.

### Unit 2b: signature fields (Opus, 150k)

Text tags (`{{sign}}`, `{{sign:Label}}`, `{{date}}`) and anchor text found
with pdfjs text extraction (through `unpdf`); rectangles; an appended page when none
are given. Unit 2b only resolves rectangles and stores them (R1-21); the
tag white-out is drawn by unit 3 as an overlay on the outer page, leaving
the embedded page's content stream untouched. Resolved rectangles go in
the response and `signature_fields`. A missing tag or anchor fails the
create with `signature_field_not_found`, nothing stored or charged.
`make-documents.ts` is rewritten to build synthetic PDFs with tags.

### Unit 3: stamping, signer page, PDF link, embedding (Opus, 190k)

- **Stamping** per plan 0006's The stamped document: full size, QR in the
  first free corner (content bounds from the pdfjs operator list),
  96% shrink fallback, grey logo, hint, tag white-out overlay, `unbranded`
  return sheet, cover sheet. Page codes 128-bit, alphanumeric QR.
- **Signer page** at `/signer`: fragment token posted once to
  `/signer/session`, which sets a cookie (R2-3). The cookie holds the
  token's HMAC and an issue time, signed with `SIGNER_SESSION_KEY`, with
  `HttpOnly; Secure; SameSite=Strict; Path=/signer; Max-Age=1800`. Every
  signer request re-resolves the HMAC through `signer_resolve`. It and
  `pdf_resolve` follow plan 0006's lifetime rule (R3-1): a link is valid
  only while the request is `awaiting_signer`, `processing` with
  `status_detail` `received`, or `requires_action`, and before
  `expires_at`. They return nothing for a rotated link, deleted data, and
  any other status, `completed`, `canceled` and `expired` included. So
  revocation takes effect on the next request, not after 30 minutes.
  Embedded mode: the page keeps the token in memory and sends it in an
  `Authorization` header, never a query string (R1-22); no cookie is set.
  `frame-ancestors` is built only from the stored, parsed origins of the
  request's mode; with none it is `'none'`. The embedder passes its own
  origin as a fragment parameter (`#origin=`, set by the SDK's `embed()`),
  which the page accepts only if it is in that stored set; that origin is
  the `targetOrigin` of `postMessage` (`paperful:loaded`,
  `paperful:downloaded`), never `*` (R2-12). With no accepted origin the
  page posts nothing. Rate limited by connection.
- **`pdf_url`** on the files Worker, path token, log redaction of the
  `/p/` segment. The files Worker resolves tokens through `pdf_resolve`
  and fetches the object through the vault; the download button's
  5-minute links are signed with `FILES_LINK_SIGNING_KEY`.
- **Test-mode document access** (R1-1, decision A4). Plan 0006 says test
  signer pages open only for the logged-in account user. Plan A has no
  login, and a framed page can never see a paperfulpost login cookie, so
  that rule cannot hold for embedding, which Rafael asked for. Plan A
  instead makes test documents useless outside testing: every page of a
  test PDF carries a diagonal "TEST: DO NOT MAIL" watermark across the
  content, test signer and PDF links expire 24 hours after create, test
  pages frame only on registered test-mode origins, and each account may
  create 50 test requests a day. The real document is readable by anyone
  holding its link for those 24 hours; plan 0006 did not allow that, so it
  is decision A4, carried to plan B's first deploy and plan C (see Handed
  to plans B and C). Recorded under Deviations.
- **Accessibility** (R1-15): the signer page meets WCAG 2.2 AA and shows
  the accommodation note (copy key `signer.accommodation`); axe runs in
  the Playwright smoke test.
- Signer page words are copy keys with placeholder text for Rafael.

### Unit 4: events, outbox, webhooks, polling, test helpers (Opus, 230k)

- **Outbox to queue** (R1-17, R2-1, R2-5). Each state change writes
  `events` and `event_outbox` rows in one transaction. After commit the
  Worker enqueues the outbox ID. The consumer reads the event's endpoints
  through `outbox_targets`, enqueues one delivery message per endpoint,
  and sets the row's `dispatched_at`. With no endpoints it sets
  `dispatched_at` at once, so polling-only accounts leave nothing behind.
  Idempotency is enforced by the database (R3-7): `delivery_record`
  inserts the (outbox ID, endpoint ID) row into `webhook_deliveries`
  under a unique constraint before the delivery message is sent, and
  skips the send on conflict, so two copies of one outbox message produce
  one delivery.
- **Recovery without an idle database.** Neon suspends compute after 5
  idle minutes, so nothing may query it on a timer. Every event is
  written by one library function, `recordEvent` in
  `src/events/record-event.ts`, which writes the `events` row, the
  outbox row and the KV marker; no other code inserts into either table,
  and a check in `check-codes.mjs` enforces it, so plans B and C cannot
  add an event writer that skips the marker (R3-8). Before the event
  transaction, `recordEvent` writes a KV key `outbox:last_write` holding
  the current time, skipping the write when its last read of the key is
  under 60 seconds old (KV allows one write a second per key; a refused
  write is ignored because a recent one already stands). A cron trigger
  every minute reads only that key. If it is absent or more than 15
  minutes old, the run ends with no database query. Otherwise it reads up
  to 500 undispatched outbox rows whose `enqueued_at` is more than 5
  minutes old, oldest first, through `outbox_pending`, re-enqueues them
  and updates `enqueued_at`, so a row that is only slow is sent again at
  most every 5 minutes (R3-7). A lost enqueue therefore gets about 3
  recovery passes inside the 15-minute window. With no new state changes,
  the sweeper stops querying 15 minutes after the last one; webhook
  retries still write the database at their scheduled times for up to 3
  days, which is traffic-driven and bounded by the retry schedule (R3-8). Cost when idle: one KV read a minute, about 43,000 a
  month, inside the Workers Paid plan's 10 million included reads.
- **Paid operations per event** (principles rule 2), as built (verify-17
  V17-6; the derivation is under Deviations, "Paid operations per event,
  as built"). Queues bills write, read and delete per message, and each
  delivery attempt is its own message. A message costs 3 operations, or
  up to 8 when the consumer crashes on it (5 crash retries, so 6 reads),
  or up to 16 when it then goes to the dead-letter queue. One event: the
  outbox message and up to 3 sweeper re-sends at 11 each (44), plus for
  each endpoint (at most 16) 11 attempts at 8, one of which may be
  dead-lettered and then retried for about 4 hours (10 x 8 + 111 = 191):
  at most 44 + 16 x 191 = 3,100 Queues operations and 16 x 11 x 6 =
  1,056 outbound fetches. The dead-letter retries only happen during an
  outage (verify-18 V18-1). Each resend adds at most the same 3,100. Typically 6 operations and 1 fetch for one
  healthy endpoint. Each state change adds one KV read and at most one
  KV write (at most once a minute), and each delivery attempt one
  database write.
- **Delivery.** Standard Webhooks signing (hand-written: HMAC-SHA256 over
  `id.timestamp.body`, tested against the spec's vectors), rich or
  doorbell payloads (both with `metadata`), the fetch guard, retries with
  backoff at 1 m, 5 m, 30 m, 2 h, 6 h, then every 12 h to 3 days (11
  attempts), then `failed` (R1-18: api.md's 3 days wins over the parent's
  24 hours; noted under Deviations). Queues message retention at its
  maximum (4 days); the sweeper covers any gap.
- `GET /v1/events` with `starting_after`; `resend`.
- **Test helpers.** `advance` walks a request through every public status
  and outcome, writing the same custody events and outbox rows the real
  path will, and fills a fixture `result` with a synthetic scan `file_`
  (R1-19). The receipt is plan B's. Refuses live keys and live requests
  with 404.
- **Static IP** (R1-25). The delivery branch for `static_ip` endpoints and
  the relay's container definition are written and tested locally, using
  unit 2's relay guard. `webhook_endpoints.static_ip` stays `false` and is not settable
  through the API until the add-on exists; choosing the relay's host is a
  processor decision for plan C.

### Unit 5p: prototype loop with stand-ins (Opus, 420k)

Added in revision 4 for Rafael's "build to a prototype we can e2e" (see
Request). It uses no account Rafael has not set up: no Lob, Stripe, PO
box, domain or key escrow. Everything runs on a laptop and in CI.

**Where it lives** (R4-1). A separate dev-only Worker,
`workers/intake-dev/`, on OnlyHuman's `workers/devtools` pattern: no
`env.production` block, its own database login for `pfp_intake_dev`, its
own Vite entry and asset directory, which the API Worker's assets never
include. Its code is `src/intake/intake-dev-worker.ts` and the page
`src/intake/intake-page.tsx`. The match logic (crop decode, page code and
hint lookup, transition) is in plain modules under `src/intake/` that
plan B's staff Worker imports. The page's fetch boundary is
`src/intake/intake-api-client.ts`, a second recorded rule 29 exception.
Its POSTs pass `checkCSRF` (Origin equals the intake's own origin).

**Mail stand-in.** `src/mail/mail-contract.ts` with a fake provider that
stores the letter PDF it would have sent, sealed under the request key
through the vault, and returns a fake tracking ID. `delivery: mail`
requests in test mode use it and move to `processing` / `in_mail`.
Stored letters are viewable only from the intake-dev Worker, and are
deleted with the request's data. Plan C adds Lob behind the same
contract (R4-6).

**Page-code lookup re-checks account and mode** (verify-02, V2-6). The
foreign keys from `page_codes`, `metadata_index`, `signature_fields`,
`request_charges`, `events.request_id`, `requests.file_id` and
`requests.webhook_endpoint_id` reference by ID alone, so a row could name
another account's object. The intake match, and any other definer path
that follows one of these references, must join on `account_id` and
`mode` as well as the ID (as `outbox_targets` does), and a test must show
a page code whose request belongs to another account or mode matches
nothing.

**Charges.** Test-mode charges are already written from `price_list` in
unit 2 and shown by `GET /v1/balance`. No payment provider is needed;
Stripe is plan C.

**Intake sequence** (R4-2). The Match step of plan 0006's intake, built
as plan B needs it:

1. **Upload.** PDF, JPEG or PNG only, checked by magic bytes; at most
   20 MB and 50 pages or photos. Sealed on arrival under a per-intake key
   through the vault, as plan 0006 does for intake uploads.
2. **Match.** The browser renders the scan with `pdfjs-dist` (at or above
   4.2.67, `isEvalSupported: false`) inside a sandboxed iframe with no
   access to the page's state (R4-4), finds each QR, crops it, and sends
   the crop PNG and its location. The server decodes the crop with
   `zxing-wasm`, HMACs the code and looks it up through `intake_match`.
   A crop that does not decode to a code is a failed page, whatever the
   browser claimed.
3. **Typed hint** (R4-3). A page that does not decode can be matched by
   typing its 8-character hint. Each page stores a keyed HMAC of its hint
   and page number. The request must already be fixed by another decoded
   page of the same intake, or by its `sr_` ID typed into the page; the
   hint is checked only against that request. The custody event records
   `match_method: manual_code`.
4. **One request per intake.** An intake whose pages match more than one
   request is refused with the list of requests found, and nothing is
   written. Plan 0006's Split step, which writes one derived scan per
   request, is plan B's.
5. **Received.** The first match moves the request to `processing` /
   `received` and fires `signature_request.updated`, through the same
   transition function `advance` uses (R4-5).
6. **Result file.** The server builds the result as a regenerated PDF:
   `embedPage` for PDF pages, and photos decoded and re-encoded with
   `embedJpg` or `embedPng`, which drops EXIF. It is sealed under the
   request key. No object key comes from the browser.
7. **Complete.** One form, "Accept and complete" (outcome `signed`) or
   "Refused" (outcome `refused`), calling `intake_complete(intake_id,
   outcome)`. It refuses any request not in `awaiting_signer`,
   `processing` / `received` or `requires_action`, so canceled,
   completed, expired and data-deleted requests are refused. `signed`
   needs every page of the request matched; otherwise the request goes
   to `requires_action` / `missing_page`. Completion fires
   `signature_request.completed` through the shared transition.

The intake runs only on test-mode codes. That inverts plan 0006's rule
that a test page reaching the box is logged and shredded; plan B
restores the rule for the real intake (see Handed to plans B and C and
Deviations, R4-9).

**Database access.** A `pfp_intake_dev` role with definer functions
`intake_match`, `intake_match_hint` and `intake_complete`, test mode
only, granted only in the intake-dev Worker's local config; listed in
`function-grants.json`.

**Scan simulator** for automated runs, `scripts/simulate-scan.ts`, using
the Playwright browser already in the tooling: it renders each stamped
page at 200 dpi (`pdfjs-dist`, `isEvalSupported: false`), rotates it up
to 2 degrees, scales it 97 to 100%, adds grey noise and JPEG
compression, draws a synthetic scribble inside each signature field, and
writes a scan PDF.

**Manual path** (R4-7). Rafael can print a test PDF, sign it, photograph
or scan it, and upload it. This runs on his machine, not in an agent
session. `pnpm manual` starts the stack with a separate state directory
(`.wrangler/manual/`, gitignored), so his signature never sits in the
state agents use, and `pnpm manual:wipe` deletes it. The README says to
run the wipe before any agent session in that checkout. Photos lose EXIF
at step 6.

### Unit 16: developer tools (Sonnet, 650k)

- OpenAPI 3.1 emitted from the routes; CI fails if the committed
  `openapi.json` differs from a fresh emit.
- TypeScript SDK `paperful`: types from `openapi-typescript`, a thin
  hand-written client with auto-pagination, retries with automatic
  idempotency keys, `webhooks.verify`, test helpers, and an `embed()`
  helper for the signer page.
- Python SDK `paperful`: `openapi-python-client` output plus a thin
  wrapper with the same features. Managed with `uv` (`uv.lock`), tested
  with `pytest`, scanned with `pip-audit` in CI (R1-13).
- CLI `paperful` (TypeScript on Node, `npx paperful`): `login` stores a
  test key in `~/.config/paperful/config.json` with mode 0600, as the
  GitHub CLI does without a keychain helper; `listen --forward-to` polls
  `/v1/events` every 2 seconds (backing off to 30 seconds after 5
  minutes without events, back to 2 on the next one, and exiting with a
  message after 8 hours without events, R3-10) and replays each event to localhost signed
  with a local secret `whsec_local_...` printed at start, which the
  developer puts in their handler, as Stripe's CLI does; `trigger`;
  `logs tail` (over `/v1/request_logs`); `events resend`.
- MCP server (stdio, `@modelcontextprotocol/sdk`): tools `create_quote`,
  `create_signature_request`, `get_signature_request`.
- Docs site: `vitepress` building markdown guides plus reference pages
  rendered from the spec, served from R2 behind the API Worker at `/docs`
  until decision 10 gives a domain. `llms.txt` and a `.md` twin per page.
  Guide words beyond reference text are Rafael's or marked placeholder.

**New dependencies** (R1-13):

| Package | Where | Why | Install script |
|---|---|---|---|
| `pdf-lib` | pdf Worker | Stamping, cover sheet, return sheet (unit 3 runs them in the pdf Worker) | None |
| `qrcode` | pdf Worker | QR modules only (`create()`), drawn as vector rectangles, no PNG and no `nodejs_compat`; pinned to 1.5.4; added in unit 3 | None |
| `@types/qrcode` | dev | Types for `qrcode`; added in unit 3 | None |
| `zxing-wasm` | intake-dev Worker (crop decode), tests, plan B | QR decode; pinned to 3.1.9; added in unit 3 for the stamping tests | None |
| `react`, `react-dom` | signer page | The signer page (R3-3), as OnlyHuman's SPA; added in unit 3 | None |
| `class-variance-authority`, `clsx`, `tailwind-merge` | signer page | What the copied `src/ui` components import; added in unit 3 | None |
| `@types/react`, `@types/react-dom` | dev | Types; added in unit 3 | None |
| `@axe-core/playwright` | dev | WCAG 2.2 AA scan in the Playwright smoke (R1-15); added in unit 3 | None |
| `pdfjs-dist` (>= 4.2.67) | intake page (sandboxed iframe), scan simulator | Render scans and stamped pages in the browser, `isEvalSupported: false` | None |
| `unpdf` (bundled pdfjs >= 4.2.67), `pdfjs-dist` only as fallback | api | Tags, anchors, content bounds; `unpdf` already runs on Workers in OnlyHuman; added in unit 2b, pinned to 3.1.0 (bundled pdfjs 6.5.438, the spike's version) | None |
| `@hono/zod-openapi` | api | Spec from routes; added in unit 2 | None |
| `openapi-typescript` | dev | TS types | None |
| `@modelcontextprotocol/sdk` | mcp | MCP server | None |
| `vitepress` | docs (dev) | Docs site | esbuild, already allowlisted in OnlyHuman |
| `openapi-python-client`, `httpx`, `pytest`, `pip-audit` | Python SDK (uv) | Generator, HTTP client, tests, audit | n/a |
| `drizzle-orm` | api, vault, scripts | Schema, migrations and typed queries (OnlyHuman's stack); added in unit 1 (V2-4) | None |
| `pg` | scripts, concurrency tests | Local Postgres driver for setup, seed and the concurrency suite (OnlyHuman's stack); added in unit 1 (V2-4) | None |
| `@electric-sql/pglite` | tests (dev) | In-process Postgres for the integration harness (OnlyHuman's stack, named under Tests); added in unit 1 (V2-4) | None |
| `@types/pg` | dev | Types for `pg`; added in unit 1 (V2-4) | None |
| `pako` | api | Bounded inflate scan of PDF streams before `pdf-lib` parses them (flate bomb guard from the unit 0 spike); already a dependency of `pdf-lib`, now direct; added in unit 2 | None |
| `@types/pako` | dev | Types for `pako`; added in unit 2 | None |

No `keytar`. Playwright is already in OnlyHuman's tooling.

Unit 4 adds no package. Its relay connector test calls the system
`openssl` for a throwaway certificate (knip's `ignoreBinaries`).

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 0 | Repo bootstrap and Workers library spike | Sonnet | Copies and trims a working setup against an import check; spike is mechanical | 220k |
| 1 | Schema, identity functions, roles, vault, audit, generators, test harness | Opus | Identity derivation, RLS per account and mode, vault crypto and append-only grants are easy to get subtly wrong | 400k |
| 2 | Public API, fetch guard, relay guard | Opus | Authn, tenant isolation and SSRF on a public API | 380k |
| 2b | Signature fields | Opus | A misplaced field means a wrong outcome | 150k |
| 3 | Stamping, signer page, PDF link, embedding | Opus | The one unauthenticated document route | 190k |
| 4 | Events, outbox, webhooks, polling, test helpers | Opus | Owns the outbox concurrency, consumer idempotency and the idle-cost gate (R3-13) | 230k |
| 5p | Prototype loop: mail stand-in, dev intake Worker, scan simulator, full-loop e2e | Opus | QR match is the product's core correctness path, and plan B builds on it | 420k |
| 16 | OpenAPI, SDKs, CLI, MCP server, docs site | Sonnet | Generated from the spec; the routes it needs are unit 2's | 650k |
| | ASR rounds on this plan (4 run) | Opus | Public API and personal data | 440k |
| | Author revisions | Opus | Same | 140k |
| | Verification, one round per unit (8 x 35k) | Opus | Same | 280k |
| | **Total** | | | 3.50M |

Plan 0006 allotted these units 1.86M plus about 0.36M of its review
lines, 2.22M in all. Plan A is 1.28M over that share. Unit 5p (0.42M)
is intake match work moved forward from plan B, so plan B's share drops
by about that much. The other 0.86M comes from moving identity work and
the test harness into unit 1, the added API routes, Opus for unit 4 and
a realistic review count; plan 0006's 4.84M total holds only if plans B
and C absorb it, which is unlikely. The overrun is recorded here so the
retrospective can see it.

## Data model changes

As in plan 0006's Data model, limited to the tables listed under Unit 1.
New versus the parent: `signature_fields` replaces `signature_blocks`;
`event_outbox`, `metadata_index`, `request_logs`, `files` and `events`
added, plus `embed_origins` (per account and mode); `accounts` gains
`index_key_wrapped`; `event_outbox` has `enqueued_at` and `dispatched_at`
with a partial index on undispatched rows; `webhook_deliveries` is unique
on (outbox ID, endpoint ID). All are new tables in a
new database, so the first migration is `0000_initial` with its down file;
there is nothing to roll back to. Generators: one per table in
`src/<area>/generate-*.ts`, in the same commit as the table.

## Tests

Integration (vitest with PGlite) unless marked. Each alarms on the named
breakage.

**Tenant and identity**

- A catalog test fails if any caller-data table lacks the account-and-mode
  RLS policy, or if any definer function is missing from
  `function-grants.json` (ported from OnlyHuman). Alarms on new tables
  without isolation.
- Table-driven over every caller route (requests, files, quotes,
  metadata, `signer_link`, `delete_data`, endpoints, events, resend,
  request logs, balance): account B's key gets 404 on account A's object.
  Alarms on tenant leaks.
- Setting `pfp.api_key` to a garbage or revoked HMAC, or to a valid
  signer or PDF token's HMAC, yields no rows on any caller table under
  `pfp_app`. Alarms on identity from a trusted setting, and on a signer
  credential widening to its account (R2-2).
- Webhook delivery across tenants (R2-6): two accounts, each with test
  and live endpoints. An event from account A in test mode produces
  deliveries only to A's test endpoints, and `delivery_record` refuses an
  outbox ID from A paired with an endpoint of B, or of A's other mode.
  Alarms on one customer's rich payload reaching another's URL.
- A test key cannot see live rows, and a live key is refused. Alarms on
  mode leaks.

**Unauthenticated routes** (R1-5)

- A revoked, expired or unknown signer token returns 404, and a token for
  request A never serves request B's PDF.
- After `signer_link`, the previous `signer_url` and `pdf_url` return
  404; cancel revokes both. A signer session cookie obtained before
  `signer_link`, cancel, `delete_data`, test-mode expiry or `advance` to
  `completed` gets 404 on its next request, as do the old `signer_url`
  and `pdf_url` (R3-1), and the cookie carries `HttpOnly`, `Secure`,
  `SameSite=Strict` and `Path=/signer` (R2-3). Alarms on a revoked link
  that still serves its document.
- A file link with a changed signature, a changed object key or a past
  expiry returns 403, and the vault Worker has no route in its config.
- No stored row holds a raw signer or PDF token. Alarms on tokens at
  rest.
- The signer token never appears in request logs; the `pdf_url` path
  segment is redacted; a list call with `metadata[...]` filters stores
  its path without the query (R2-11).
- A test-mode link older than 24 hours returns 404, every page of a test
  PDF carries the watermark, and the 51st test create of a UTC day is
  refused (R2-9). Alarms on test mode as a free document service.

**Embedding and settings** (R1-8)

- An origin with `;`, a space, a path, `*` or a bare scheme is refused at
  write, and `http://localhost` is refused for live mode; a stored origin
  set produces exactly that mode's origins in `frame-ancestors`; none
  produces `'none'`. An `#origin=` not in the set gets no `postMessage`.
- A `javascript:` or `data:` support contact is refused at write and not
  rendered if present.
- Playwright smoke (one): the embed example page frames the signer page,
  receives `paperful:downloaded` at its own origin only, and passes axe
  with no WCAG 2.2 AA violations.

**Data handling**

- `custody_events` and `audit_events` cannot be updated or deleted by
  `pfp_app` (R3-6), and altering a custody row makes chain verification
  fail. Alarms on an editable log.
- Objects in R2 and the encrypted columns are unreadable without the data
  key. Alarms on plaintext at rest.
- `delete_data` removes documents, signer fields, metadata copies, the
  request's `metadata_index` rows and its name and address HMACs, keeps
  the chain, and writes `AUDIT_REQUEST_DATA_DELETED`; afterwards a filter
  on the old metadata value returns nothing. On an open request it
  returns `409` and changes nothing (R3-2). Alarms on deletion gaps.
- Key create and revoke, endpoint create, update and delete, and secret
  issue each write their audit row with IDs only. Alarms on missing SOC2 evidence.
- A metadata filter returns only matching rows of the caller's account.
  Alarms on filter leaks.
- Idempotency: replay returns the saved response without `signer_url` or
  `pdf_url`; a changed body returns 409; another account's key never
  collides.

**Fetch guard** (R1-7)

- File URLs and webhook endpoints with `http:`, a non-443 port, an IP
  literal, a single-label host, our own domain, or a redirect to any of
  those are refused, at create and at delivery. The relay guard refuses a
  hostname resolving to 10.0.0.1, `::ffff:10.0.0.1` or 169.254.169.254,
  and with a resolver that answers public then private, it connects to
  the first, checked address. Alarms on server-side request forgery and
  DNS rebinding (R2-14).
- A file URL streaming past 20 MB is cut off without buffering. Alarms on
  memory blowups.

**API contract**

- Every `ERR_` maps to a unique public code with a docs anchor, and every
  public code appears in the emitted OpenAPI spec's error responses,
  checked by `check-codes.mjs` (R2-15).
- The committed `openapi.json` equals a fresh emit.

**PDFs**

- A tag-free PDF gets an appended signature page; `{{sign}}` returns its
  rectangle; a missing anchor returns `signature_field_not_found` and
  stores nothing.
- Placement on `/Rotate` 0, 90, 180 and 270 and a CropBox matches
  hand-worked rectangles (verify-06, V6-4).
- Near misses of a tag (`{{Sign}}`, `{{signature}}`, `{{date:x}}`,
  `{{si gn}}`, `{{sign} }`, `{{sign:}}`, a tag split by a gap, and from
  V7-2 `{{signature1}}`, `{{sign_here_1}}`, `{{sign-here}}`, `{{dtae}}`,
  `{{dates}}` and two Adobe Sign style tags) are
  refused; `{{ sign }}`, a split and a wrapped tag are placed;
  `{{signer_name}}`, `{{date_of_birth}}` and `{{signed_at}}` are ignored
  (V6-5, V6-6).
- 101 tags fail with `parameter_invalid` and store nothing; resolving the
  verifier's 32,000-tag page fails at the 101st in under 250 ms (V6-1).
- A page of 300,000 runs, a page of 61,000 runs under the byte cap and a
  form drawn 10,000 times are refused at upload with `pdf_unprocessable`
  in under 2 s each, also when each draw hides behind a comment, NUL, a
  `#xx`-escaped name or a split across two content streams (V7-1), and
  nothing is stored; a dense 30-page
  contract with every glyph placed on its own is accepted (V6-2). The
  test builds about 20 MB of synthetic content, so it runs past the
  1-second budget (about 2 s).
- `delete_data` nulls signature field labels and anchor text, and the
  API returns `label: null` after it (V6-3).
- The stamped PDF has no JavaScript, open action, annotation or embedded
  file from the hostile fixtures, and each page's QR decodes to its code.
- A page with all four corners covered falls back to 96%.
- For `unbranded`, each page's embedded form XObject content stream is
  byte-identical to the input page, and a return sheet is appended.

**Events and webhooks**

- Signatures match the Standard Webhooks test vectors; rich and doorbell
  bodies both carry `metadata`.
- An event whose enqueue failed is still delivered by the sweeper. Alarms
  on silent webhook loss.
- With `outbox:last_write` absent or 16 minutes old, a sweeper run makes
  zero database queries (the test's database client counts them). Alarms
  on an always-on database (R2-1).
- An event for an account with no endpoints is marked dispatched and is
  not re-enqueued by a later sweeper run; 600 undispatched rows are swept
  oldest first across two runs (R2-5). Alarms on endless re-enqueue and on
  a backlog that hides lost events.
- The same outbox message processed twice concurrently produces one
  delivery per endpoint, and a row enqueued 2 minutes ago is not
  re-enqueued (R3-7). Alarms on duplicate webhooks.
- Retries follow the schedule and stop at 3 days as `failed`.
- `GET /v1/events?starting_after` returns every event once, in order,
  across 3 pages.
- On real Postgres (`events-poll-horizon.concurrency.test.ts`): an event
  whose transaction began first but commits after a later one, and an
  event stamped earlier but written after a committed one, are both
  listed after the cursor a poll handed out while they were open.
  Alarms on pollers missing events for good (deviation "Event log
  position").
- `advance` refuses a live key or live request with 404.

**Prototype loop** (unit 5p)

- Playwright full loop (one): create a request through the API with
  `delivery: link` and `metadata`, download the PDF from the embedded
  signer page, run the scan simulator, upload to `/dev/intake`, accept.
  The local webhook receiver gets `signature_request.updated` then
  `signature_request.completed`, the latter with a
  valid signature and the `metadata`; `GET` shows `completed`,
  `result.outcome: signed` and a downloadable result file; the old
  `signer_url` returns 404. Alarms on any break in the product's core
  path.
- A crop that does not decode to the code the browser claims is refused;
  a typed hint that is not one of the request's codes matches nothing.
  Alarms on a forged match.
- No deploy config names the intake-dev Worker, and no API Worker module
  imports `src/intake/intake-dev-worker.ts` or the `pfp_intake_dev`
  login (a dependency-cruiser rule). Alarms on the stand-in leaking into
  a deploy (R4-1).
- `intake_complete` refuses a live, canceled, completed or data-deleted
  request; a scan missing one page of three goes to `requires_action` /
  `missing_page`, not `signed`; a scan matching two requests is refused
  with nothing written; a ZIP or HTML upload is refused; a photo with GPS
  EXIF yields a result file with no EXIF (R4-2).
- A typed hint matches only within a request fixed by a decoded page or
  a typed `sr_` ID, and its custody event says `manual_code` (R4-3).
- The full-loop test asserts event order `updated` (received) then
  `completed`, the same as `advance` (R4-5).
- A `delivery: mail` create stores exactly one sealed letter with its
  cover sheet and moves to `in_mail` with the fake tracking ID (R4-6).

**SDKs and CLI**

- TS and Python `webhooks.verify` accept a signed fixture and reject a
  one-byte change.
- CLI `listen` delivers a triggered event to a local server with a valid
  signature under the printed local secret.

## Security and privacy

Plan 0006's Security and privacy section applies whole. Plan A specifics:

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Caller PDFs and stamped PDFs | `restricted`, encrypted per request | Owning account (API, signer link, PDF link), system | Caller, system | Hash and key only | Plan 0006 Retention (jobs in plan B) |
| Uploaded scans (unit 5p) | `restricted`, sealed under a per-intake key on arrival | Intake-dev Worker (local only) | Intake-dev Worker | Crop hashes only | Until the intake completes or is refused; `pnpm manual:wipe` for the manual path |
| Result files and fake-mail letters (unit 5p) | `restricted`, sealed under the request key | Owning account; letters only from the intake-dev Worker | System | No | As caller PDFs; deleted by `delete_data` |
| Signer name, address | `confidential`, encrypted | Owning account | Caller | No | As above |
| `metadata` and every stored copy (events, idempotency, deliveries) | `confidential`, encrypted under the request key | Owning account, its webhooks | Caller | No | With request; events 30 days; idempotency 24 hours |
| `metadata_index`, `name_hmac`, `address_hmac` | `internal` (keyed HMACs) | System | System | No | Until `delete_data` or the request's retention |
| `signature_fields.label`, `signature_fields.anchor_text` (caller text from tags and `signature_fields`; may name a person) | `confidential`, plaintext, held to the owning account and mode by RLS | Owning account (`label` in responses), system | Caller, system | No | Until `delete_data` (set to null, verify-06 V6-3) or the request's retention |
| Webhook endpoint secrets | `restricted`, wrapped by `WEBHOOK_SECRET_KEK` | System | System | No | Until rotated |
| API key, signer and PDF token HMACs | `restricted` | System | System | No | Until revoked |
| Request logs | `internal` (no bodies) | Owning account | System | n/a | 7 days |

- Development uses only generated data (rule 8). Fixtures are synthetic
  PDFs built by test code.
- Secrets plan A reads, all from local `.dev.vars`; no production secrets
  are created or read by agents:

| Config key | Worker | Purpose |
|---|---|---|
| `API_KEY_PEPPER` | api | API key HMAC |
| `SIGNER_LINK_PEPPER` | api, files | Signer and PDF token HMAC |
| `SIGNER_SESSION_KEY` | api | Signer session cookie |
| `FILES_LINK_SIGNING_KEY` | api, files | 5-minute download links |
| `DOCUMENT_KEK` | vault | Wraps request data keys |
| `ACCOUNT_KEY_KEK` | vault | Wraps per-account HMAC keys |
| `WEBHOOK_SECRET_KEK` | vault | Wraps endpoint secrets |

- The dev admin command (`pnpm admin`) runs only against the local
  database with `pfp_admin_dev`, refuses any non-local connection string,
  and writes audit rows (R1-25).

## Compliance impact

Plan 0006's Compliance impact applies. Plan A processes no real personal
data and runs no production system, so decisions 14, 15, 19 and 20 gate
nothing here. Section 2 items are met as listed under Security and Tests.
Section 4: the signer page meets WCAG 2.2 AA. Section 5: audit rows from
the first code; Python included in the vulnerability scan. Section 6: no
product LLM calls in plan A.

## Cost impact

- Idle: $0 now, since nothing is deployed, and $0 after plan B deploys
  this design. The sweeper reads one KV key a minute and touches Neon
  only within 15 minutes of a state change (R2-1); the relay is not
  started.
- CI (R1-25): OnlyHuman's CI run takes about 6 minutes; plan A adds a
  Python job (about 2 minutes) and one Playwright smoke (about 2 minutes),
  so about 10 Linux minutes a run. The full-loop test (about 3 minutes)
  runs only on pushes to `main` and nightly, about 600 minutes a month
  (R4-8). At 20 runs a day on working days, about
  4,400 minutes a month. GitHub's current Linux 2-core rate is $0.006 a
  minute (GitHub's runner pricing page, checked 2026-12-16). With the
  full loop, about 5,000 minutes a month. OnlyHuman already uses the
  account's 3,000 free private minutes (its budget is exhausted), so the
  range is about $12 a month if the free pool were all paperfulpost's,
  and about $30 if none of it is (R2-13, R4-8). Decision A3.
- Marginal: none.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| A1 | Generate SDKs with open-source generators plus thin hand-written clients, not Stainless or Speakeasy | default-proceeds | Open source | No monthly fee; less polish than a paid generator | 16 |
| A2 | CLI `listen` polls the event log instead of opening a tunnel | default-proceeds | Polling | No tunnel service or new processor; up to 2 seconds of delay | 16 |
| A3 | Raise the GitHub Actions budget so CI runs (about $12 to $30 a month for paperfulpost, depending on how much of the free pool OnlyHuman uses) | blocking (spend) | Yes | Without it CI cannot gate merges; local checks stand in | Merges to main |
| A4 | Test-mode documents: open to the link holder but watermarked on every page, 24-hour links, registered origins only, 50 test requests a day, instead of plan 0006's login-only rule | default-proceeds | As stated | Makes embedding testable, which login-only cannot; a test PDF is readable by anyone with its link for a day | 3 |

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | CHANGES REQUIRED (1 blocker, 16 majors, 8 minors) |
| 2 | [asr-02.md](asr-02.md) | CHANGES REQUIRED (1 blocker, 7 majors, 7 minors) |
| 3 | [asr-03.md](asr-03.md) | CHANGES REQUIRED (0 blockers, 5 majors, 8 minors) |
| 4 | [asr-04.md](asr-04.md) | CHANGES REQUIRED (0 blockers, 2 majors, 7 minors), all in unit 5p |

Revision 2 answers every round 1 finding, revision 3 every round 2
finding, revision 4 every round 3 finding plus unit 5p, and revision 5
every round 4 finding; the R IDs are cited where each fix lands. Both reports name the
plan's old path and the commits' original hashes (see Request, Path).

### Rebuttals

- **R1-1** asked for a decision from Rafael. It is A4, default-proceeds,
  because it is not in planning.md's blocking list (no spend, processor,
  policy, or irreversible action) and plan A deploys nothing. Revision 2
  also said plan A "builds the restrictive form either way"; round 2
  rightly called that inaccurate, since A4 serves the real test document
  to its link holder for 24 hours. Revision 3 drops the claim and carries
  A4 to plan B's first deploy as a precondition (R2-9).

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

_None yet._

## Deviations

- Unit 2b verify-12 minors V12-1 to V12-3 (appended field exact match,
  every requested anchor present, node egress modules in the pdf Worker)
  are fixed at the start of unit 3, in one commit; see "PDF analysis in
  its own Worker".
- Unit 3, content bounds (the QR corner) come from our own interpreter
  over the analysis copy's content (`find-drawn-corners.ts`: paths,
  rectangles, strokes padded by line width, images and forms by their
  matrix, `sh` as the whole page) plus the pdfjs text boxes unit 2b already
  reads, not from the pdfjs operator list. Reason: the operator list
  stops a page at the first resource the analysis copy dropped and reads
  streams the copy did not measure, so it would be an unbounded read. The
  interpreter reads only the copy's rewritten, charged content, counts
  operators across the document (4,000,000 cap) and on the cap marks
  every corner taken, which falls back to the 96% shrink.
- Unit 3, the caller's page is placed on the stamped page as a form
  XObject by our own copier (`embed-original-page.ts`), not pdf-lib's
  `embedPage`. Reason: `embedPage` inflates with pdf-lib's unbounded
  decoder and carries the page's annotations and actions. The copier
  keeps a single content stream's bytes and filter untouched (so the
  unbranded page is byte-identical), joins several streams through the
  bounded decoder, and copies the page's resources through an allowlist
  (`page-resource-allowlist.ts`, verify-13 V13-1): per kind of object
  (font, descriptor, font file, encoding, form and image XObject,
  graphics state, soft mask, color space, function, pattern, shading,
  marked content properties) only the keys drawing reads. Every other
  key is dropped, including `/Ref`, `/OPI`, `/Alternates`, `/OC`,
  `/Metadata` and a stream's `/F`, `/FFilter` and `/FDecodeParms`, and a
  dict that names an action or a file specification, or an XObject that
  is neither a form nor an image, is dropped whole. A name map (`/Font`,
  `/XObject`, `/CharProcs` and the like) is not judged that way, since
  its keys are resource or glyph names such as `/F` or `/S` (verify-14
  V14-1); each of its values must be a dict or a stream, judged as
  above, or in a color space map an array or one of `/DeviceGray`,
  `/DeviceRGB`, `/DeviceCMYK` and `/Pattern`. Any other value (a plain
  name, string, number, boolean or array) and any value judged hostile
  is dropped with its entry, an array where a name map goes is dropped
  whole, and a stream is kept only where its kind is a stream (verify-15
  V15-1). Nothing of the
  catalog or the page dict is copied, so annotations, attachments, forms
  and open actions never reach the signer either.
- Unit 3, the stamp is a vector QR (`qrcode`'s `create()`, version 2, EC
  level Q, 25 modules, alphanumeric `PT` or `PL` plus the 26-character
  page code, so a test page never reads as a live one), not a PNG, so
  the pdf Worker needs no `nodejs_compat`. The cover sheet has the logo,
  title, instructions and the #10 window address box with placeholder
  copy; no IMb (plan B).
- Unit 3, the unbranded return sheet's reference is stored as one more
  `page_codes` row, at page count + 1, holding the reference's HMAC, so
  intake resolves both through the same table; no new column.
- Unit 3, the stamped PDF the pdf Worker returns is capped at 20 MB (twice
  the upload cap) and the API accepts it only as a 200 labeled
  `application/pdf`, read whole under that cap, starting with `%PDF-`;
  anything else is `pdf_unprocessable` with nothing stored or charged. The
  API does not parse it (it never loads a PDF parser), so its content is
  trusted as the pdf Worker's own output.
- Unit 3, signature fields stay in the caller's page coordinates. On a
  page shrunk to 96% they are drawn moved (scale about the top left).
  Unit 5p and plan B's intake must map them through the stamped page's
  transform (recorded under Handed to plans B and C by the next unit
  that edits it).
- Unit 3, the signer URL is `{app}/signer/{link ID}#token=...`, not
  `/signer#token=...`. Reason: frame-ancestors must be set on the HTML
  response, before the page's script can send the token, so the server
  needs to find the request. The link ID is 128 random bits, issued and
  rotated with the tokens and stored only as its HMAC
  (`requests.signer_link_hmac`, migration `0004_signer_link_id`).
  `signer_frame_origins(link HMAC)` returns the request's mode's stored
  origins while its links are live, else none. It was first the request
  ID, which let anyone holding a request ID (webhooks, caller logs,
  support threads) learn whether the request was live and, through its
  origins, whose it was (verify-13, V13-3); a request ID now opens and
  shows nothing. The page sends the link ID with the token (session body,
  or the `Paperful-Signer-Link` header beside the bearer in a frame), and
  `signer_resolve(token HMAC, link HMAC)` requires both to name the same
  request. api.md does not fix the shape: `signer_url` stays an opaque
  URL. Links issued before the migration have no link ID and need a
  `signer_link` rotation; none were issued outside local development.
- Unit 3, the signer page is built by Vite into `dist/` and served by the
  API Worker through a Workers Static Assets binding (`run_worker_first`,
  `html_handling: none`) so every response gets the security headers.
  Locally `APP_ORIGIN` is now `http://localhost:8787`; Vite on 5173
  serves only the stand-in embedder (`e2e/embed-example.html`), a stored
  test-mode origin in the seed. `pnpm dev` builds the page first.
- Unit 3, `pdf_url` and the download button's 5-minute links are served
  by their own Worker, `pfp-files` (`workers/files/`), with invocation
  logs off because they record the URL; the app logs `/p/[redacted]`.
  The download link is `{files}/d/{payload}.{HMAC}`. Its payload names
  the request, the stamped object and the signer link generation (a
  short hash of the current signer token HMAC), and
  `files_resolve_download` re-checks at download that the request's
  links are live, the object is its stamped PDF and the generation is
  current, so every revocation, `signer_link` rotation included, ends a
  link minted before it on its next call (verify-13, V13-2; the route
  test's every-old-door table checks it). The signer page fetches the
  link across origins (the files Worker allows `APP_ORIGIN` on `/d/`
  answers only, and the page's CSP allows the files origin in
  `connect-src`) and saves the PDF from memory, so a failed download
  shows `COPY_SIGNER_DOWNLOAD_FAILED` on the page instead of leaving it
  for the files origin's error (verify-13, V13-6). Locally it is a second
  `wrangler dev` on 8789 sharing the first one's R2 state and running its
  own copy of the stateless vault, so its `VAULT` binding never goes
  through wrangler's dev registry; `run-dev.mjs` starts the sessions in
  order and Vite last, and Playwright waits on Vite. Its production
  bindings, `APP_ORIGIN` included, go in plan B's runbook.
- Unit 3, the copy store is drafts only: `src/copy/copy-drafts.json`, every
  value a placeholder for Rafael, read through `readCopy`, with
  `scripts/check-copy.ts` failing on a missing or unused key. OnlyHuman's
  approval record (`copy_strings` and its review) is a seam for the first
  deploy; nothing here is approved copy.
- Unit 3, the signer page calls the API through
  `src/signer/signer-api-client.ts` with the shared zod schemas (R3-3),
  not a Hono typed client (rule 29 is pending). It is held to the browser
  rule in dependency-cruiser. No webfonts are bundled; the token font
  stacks fall back to Georgia.
- Unit 3, the route test reached `completed` with SQL until unit 4's
  `advance` helper existed; unit 4 switched it to `advance`.
- Unit 3, `pnpm db:seed` writes the synthetic test key to
  `tmp/local-seed.json` (gitignored) for the Playwright smoke, which
  creates its own request each run. The 10 MB cap was not re-measured for
  stamping on a deployed Worker (plan B).
- Unit 3, decision A4 as built (verify-13, V13-4): test-mode links live
  24 hours from the request's `created_at`, not from the last issue, so
  `signer_link` cannot keep a test document served; it answers
  `links_unavailable` for a test request older than 24 hours. Until
  verify-13 the window ran from `links_issued_at`, which each rotation
  reset. Not a deviation from A4, recorded because the code first
  differed from it.
- Unit 3, the seed's business names are plainly invented ("Example
  Holdings Test Co" and the like) after verify-13 V13-5 found one a
  suffix away from a real brand; they keep an ampersand, a hyphen,
  diacritics and an apostrophe.
- Unit 4 choices, each the smallest sound reading of the plan.
  - `recordEvent` lives in `src/events/events-contract.ts`, not its own
    `record-event.ts`: requests, cancel and the test helper call it from
    other features, and conventions rule 12 allows that only through the
    feature's contract. `check-codes.mjs` fails on any insert into
    `events` or `event_outbox` outside that file (tests, generators, seed
    and test utilities excepted).
  - The KV marker is read on every state change (inside the event
    transaction, before the inserts) and written when it is absent or 60
    seconds old; there is no per-isolate memory of the last write, since
    module state is not trusted across requests (conventions rule 19). A
    failed read or write is logged and ignored. So each state change
    costs one KV read and, at most once a minute, one write.
  - Paid operations per event, as built. Each attempt is its own queue
    message (the next one is sent with its delay inside the transaction
    that records the failed attempt), so the attempt number travels in
    the message and `delivery_claim` can refuse a duplicate or late copy.
    The plan's 211 assumed `message.retry()`; that redelivers the same
    body and cannot carry the attempt. Derivation, with crash retries
    (verify-17 V17-4) and resends counted:
    - One message handled on its first read: 1 write, 1 read, 1 delete,
      so 3 operations.
    - A message the consumer crashes on is retried 150 seconds later, at
      most 5 times (`max_retries: 5`), then moved to the dead-letter queue
      `pfp-webhooks-dlq`: up to 1 write, 6 reads and 1 delete (8).
    - A dead-lettered delivery attempt: its consumer fails the delivery
      and releases the claim (`delivery_dead_letter`), which ends the
      chain. That needs the database, and a database outage is the
      likeliest cause of the crashes, so the dead-letter consumer retries
      every 150 seconds up to 100 times, about 4 hours (verify-18 V18-1):
      1 write, up to 101 reads and 1 delete (103), so 8 + 103 = 111 in
      all. A dead-lettered outbox message is only logged (3), so at most
      8 + 3 = 11.
    - The outbox message: at most 11. The sweeper re-sends an
      undispatched row at most every 5 minutes while its 15-minute window
      is open, so at most 3 more after the last state change: 4 x 11 = 44.
    - Per endpoint, up to 11 attempt messages, each at most 8, and at
      most one of them dead-lettered: 10 x 8 + 111 = 191.
    - One event, at most 16 endpoints: 44 + 16 x 191 = 3,100 Queues
      operations. Outbound fetches: each read of an attempt message after
      a crash may take the 2-minute-old claim and send again, so 6 sends
      per attempt at most: 16 x 11 x 6 = 1,056.
    - Each resend repeats the event's bound (its deliveries restart at
      attempt 1, and its outbox row goes back to the sweeper): at most
      3,100 operations more. Typically 3 per endpoint plus 3 for the
      sweeper's pass over the outbox row.
    - Typical event: 6 operations and 1 fetch for one healthy endpoint.
      Plus one KV read per state change and per resend, and at most one
      KV write a minute.
  - `webhook_deliveries` gains `claimed_at` (migration
    `0005_webhook_delivery_claims` with its down file, generator updated
    in the same commit). An attempt is claimed before it is sent; a claim
    older than 2 minutes that never finished (a crashed Worker) may be
    taken again by the redelivered message, which the Worker retries
    after 150 seconds, at most 5 times; then the dead-letter consumer
    fails the delivery and releases its claim (verify-17 V17-4).
  - Retries: 1 m, 5 m, 30 m, 2 h, 6 h, then 12 h five times: 11 attempts
    over about 2.9 days, then `failed`. Deliveries follow no redirect (a
    3xx is a failed attempt), on the Worker path and through the static
    IP relay alike (`relayFetch` with `redirects: 'refuse'`, verify-17
    V17-2), so a signed body never reaches a host the account did not
    register. The relay ends the whole exchange at 10 seconds across hops
    and the Worker's call to it at 15 seconds (V17-3). The answer is read
    to 256 KB and the rest cancelled; a 2xx with a longer body still
    succeeds.
  - `webhook-id` is the event ID, so a resend carries the same ID and a
    receiver deduplicating on it sees one event. Resend sends the event
    to its endpoints as they are now: a finished delivery starts over at
    attempt 1, an endpoint with no delivery gets one, and a delivery
    between attempts keeps its schedule (`event_resend`, as `pfp_app`).
    Resend touches the KV marker and puts the outbox row back to
    undispatched, so if its send fails after commit the sweeper
    re-enqueues the row and the consumer sends the deliveries never
    attempted; the failed send is logged and the answer is still 202
    (verify-17 V17-4).
  - The transition is shared: `transitionSignatureRequest` in the
    requests contract locks the row, checks the step, updates it, settles
    charges on `received`, refunds open lines on `canceled`, and on
    `expired` settles the base lines (`pages`, `unbranded`) and refunds
    only the rest (attestation, once priced), per the parent's Billing
    table (verify-17 V17-1),
    appends a custody entry of type `status.changed` (body: source,
    status, status detail, outcome) and calls `recordEvent`. Cancel now
    uses it, so its custody entry is `status.changed` with source
    `caller` instead of `request.canceled`. Unit 5p's intake calls the
    same function (R4-5).
    > Note, 2026-12-17: expiry no longer settles the base; it refunds
    > as a cancel does, keeping only the creation fee. See plan 0004
    > (`docs/plans/0004-unreturned-refund/plan.md`).
  - `advance` takes the steps the real path cannot skip: a mailed
    request goes through `in_mail` and `delivered`; anything after the
    mail goes through `processing` / `received`, so a walk to `completed`
    fires `updated` then `completed`. Optional stops (`return_in_mail`,
    `checking`, `attesting`) appear only as a target. A target that is
    not ahead is `409 transition_invalid` (a new public code, in
    `docs/api/errors.md`). The magic postal code `00001` on a mailed test
    request stops the walk at `requires_action` / `undeliverable`. A live
    key on any `/v1/test_helpers/` path gets `404 route_not_found` before
    the live-mode refusal (which still answers 401 everywhere else); a
    live request is 404 to a test key.
  - The fixture scan (a one-page PDF built in code) is sealed under its
    own file key as `purpose: scan`, like an upload; unit 5p's intake
    stores real scans and may seal them differently.
  - Created and canceled events seal their snapshot with vault calls
    inside the write transaction, so the event and its request commit
    together.
  - `static_ip` is guarded by a trigger: `pfp_app` can neither insert
    `true` nor change it (the trigger raises inline, since `pfp_app` may
    not run `app_raise`). Column grants were tried first and break
    Drizzle's inserts, which name every column.
  - The relay guard moved from `src/fetch/relay-guard.ts` to
    `src/relay/relay-guard.ts`, next to its Node connector and server,
    so the relay is one feature (dependency-cruiser's one-door rule).
    `containers/relay/Dockerfile` is written but not built here (no
    Docker in this environment); the server was run under Node.
  - Local development: wrangler dev does not fire cron triggers, so
    `pnpm dev` runs the webhooks Worker in its own session on 8791 and
    calls its `/cdn-cgi/local/scheduled` every minute. Queue messages
    cross sessions through wrangler's dev registry. Every local delivery
    is sent to `pnpm webhooks:receive` on 8790 (the webhooks Worker's
    `.dev.vars` sets `DEV_WEBHOOK_RECEIVER_ORIGIN`; a deployed Worker
    refuses it), after the fetch guard has checked the endpoint's own URL.
    The receiver lists deliveries at `GET /received` for unit 5p.
  - Queues message retention (4 days) is set when the queue is created,
    in plan B's first-deploy runbook; wrangler config cannot set it.
  - Two bugs found by the unit 4 tests and fixed: `delivery_claim` let a
    duplicate attempt message through after a failed attempt (a null
    `claimed_at` made its guard null), and the `static_ip` trigger could
    not raise as `pfp_app`.
- Unit 16, verify-33 V33-4: the emitted `openapi.json` changes. Every
  `pattern` (34, on IDs, `state`, `postal_code` and the integer and
  decimal strings) was written by `@asteasolutions/zod-to-openapi` as the
  regex source plus the JavaScript flag (`^sr_[A-Za-z0-9]{1,64}$/u`),
  which matches nothing. `renderOpenAPISpec` now strips a trailing
  `/flags` from every `pattern`, so the spec states what the routes
  already enforce; the zod sources keep the `u` flag. This corrects the
  emitted contract to the intended one; no route, request or response
  changes. `openapi.test.ts` compiles every pattern (with and without the
  `u` flag) and matches one valid example per pattern. Both SDKs were
  regenerated and did not change (neither generator reads `pattern`).
- **Event log position** (fixes unit 4's `GET /v1/events`; found in
  verify-33 and left there as outside unit 16). The list paged by
  `(created_at, id)`, and `created_at` is the writing transaction's
  start. A transaction that began before another but committed after a
  poll had already returned the other sorted before that poll's cursor,
  so `starting_after` never returned it: every poller (the CLI's
  `listen`, the SDK helpers, callers' polling, a doorbell endpoint's
  fallback) could miss events for good. The fix is the usual
  transactional-outbox visibility rule. Migration
  `0008_event_log_position` (down file beside it) adds
  `events.transaction_id xid8 not null default pg_current_xact_id()`, the
  writing transaction's top-level ID, and an index on (account, mode,
  transaction_id, created_at, id). The list orders by
  `(transaction_id, created_at, id)` and shows only rows with
  `transaction_id < pg_snapshot_xmin(pg_current_snapshot())`, the
  horizon, computed in the same statement that reads the rows; the
  cursor compares the same three columns (`fetchPage` now takes a list's
  position columns). `ending_before` uses the same horizon.
  - Why nothing is skipped. Say a poll returns event E, so E's
    transaction ID is below that statement's horizon h. Every
    transaction ID below h belongs to a transaction that had ended when
    the snapshot was taken (that is what the snapshot's xmin means), so a
    committed one is visible to the poll and an aborted one never will
    be. Any event F the poll did not see is therefore written by a
    transaction that was running at h or later, or that had not yet
    taken an ID; either way F's ID is at least h, and IDs are handed out
    in increasing order, so F's ID is above E's and F sorts after E. A
    later poll from E's cursor (or from any later cursor that poll
    returned, by the same argument) lists F once it is below that poll's
    horizon. Within one transaction the IDs are equal and `created_at`
    then `id` order the events, as before (`recordEvent` keeps
    `created_at` increasing within an account and mode). `xid8` is 64
    bits and never wraps. The top-level ID is the right one: commit is
    atomic at the top level, and a savepoint's subtransaction ID is
    always above it.
  - Why both parts are needed. The horizon alone, kept with
    `(created_at, id)` order, still skips: a transaction that began
    first but takes its ID only when it writes (after another has taken
    its own and before that one commits) has the earlier `created_at`
    and the later ID, so the earlier one is below the horizon and listed
    while the late one can still commit before it. Ordering by ID alone,
    without the horizon, skips as before. The concurrency test has one
    case for each, and each goes red when its part is removed.
  - What it costs. An event is listed once every transaction that took
    an ID before it has ended. Any transaction with an ID on the whole
    Postgres instance counts, not only event writers. The app sets, per
    transaction in `runInTransaction`, `statement_timeout` 30 s and
    `idle_in_transaction_session_timeout` 30 s (`SET LOCAL` through
    `set_config`); the app's transactions are a few statements and vault
    calls, milliseconds in practice. A transaction outside the app (a
    migration, an operator's `psql` session, a future purge job) holds
    the horizon as long as it runs; such work must stay short, and none
    runs today. `transaction_timeout` would bound a whole transaction, but
    it is Postgres 17 only and the local and CI Postgres is 16. Autovacuum
    takes no transaction ID; prepared transactions are not used.
  - Replicas. Today every query goes to the Neon primary through
    Hyperdrive; there are no read replicas. On a hot standby the same rule
    holds for that standby's replayed state (its snapshots treat every
    ID it has not seen end as running, including gaps before a seen ID),
    so a poll served there skips nothing either. If polls are later spread
    over servers with different lag, a cursor written on a server ahead
    may not yet exist on one behind, which answers `parameter_invalid`,
    not a skip; reads of `/v1/events` should then stay on the primary.
  - Webhooks and the sweeper are unaffected and need no horizon: the
    consumer is driven by outbox IDs enqueued after commit, and the
    sweeper selects rows by their own state (`dispatched_at is null`,
    `enqueued_at` 5 minutes old), with no high-water mark to pass. A row
    from a long transaction can look 5 minutes old at commit and be
    re-enqueued once, which `delivery_record`'s unique pair already makes
    harmless. A webhook can therefore arrive a moment before its event is
    listed.
  - Guarding the column. `pfp_app` and `pfp_intake_dev` get insert on
    every `events` column but `transaction_id`, so it is always the
    default; a chosen value could sit above the horizon for good or below
    a cursor already handed out. The catalog test's allowlist names the
    columns. `generateEvent`'s row type omits the column for the same
    reason, so seeded events take the seeding transaction's ID.
  - Existing rows all take the migration's ID: they keep their order
    among themselves and sort before every later event, so a cursor
    issued before the migration stays valid.
  - Public contract. `openapi.json`'s list description now says log
    order, that the cursor must come from the list, and that `created`
    may be slightly out of order; both SDKs were regenerated (only that
    description changed) and `docs-site/guides/webhooks.md` has a Polling
    section. `xid8` and `pg_current_xact_id`, `pg_current_snapshot` and
    `pg_snapshot_xmin` exist from Postgres 13; checked on PGlite 0.6.3
    (the test database) and Postgres 16 (the concurrency suite).
  - Runs, Postgres 16 started for them and stopped after: `pnpm
    typecheck` and `pnpm lint` exit 0; `pnpm test` 60 files, 414 tests;
    `pnpm test:concurrency` 7 of 7 (the two new cases red on the old
    query, and each red with only its part removed); `pnpm test:python`
    11 of 11; `pnpm test:e2e --trace off` 7 of 7.
  - verify-34 follow-ups (V34-3 to V34-5). A database test now holds the
    30 s `statement_timeout` and `idle_in_transaction_session_timeout`
    inside `runInTransaction` for every request role. The same limits are
    set with `ALTER ROLE` on every login that is a member of a request
    role, by `src/database/bound-login-sessions.sql`, which
    `applyRoles` runs after the role files on every database server (a
    cluster-level role setting, so no migration). Role settings apply to
    the login that connects, not to a role it switches to, hence the
    logins. Plan B's first-deploy runbook must run it after creating the
    production logins, as a role with `CREATEROLE` and admin option on
    them. The list logs `METRIC_EVENTS_HORIZON_HELD` (seconds) through
    `logEvent` when a caught-up list finds a committed event of the
    account that has waited above the horizon for a minute or more: one
    indexed query, only on a list with no more pages, no new service.
    Plan B's monitoring alerts on it. `pg_stat_activity` would give the
    instance-wide age, but its transaction columns are hidden from the
    request roles without `pg_read_all_stats`, which they should not
    hold. Every list is also bounded below in log order (V34-5): only
    events above the transaction ID of the account's newest event
    created a day before the retention window, one row read from
    `events_account_idx` under row security. That transaction took its ID
    before it ended, so before the window; a retained event's
    transaction began inside the window and took its ID after. The
    argument assumes no event-writing transaction runs a day, which the
    30 s limits make far from tight. On Postgres 16, with 50,000 expired
    and 2,000 retained events, the first page reads 1 block of
    `events_position_idx` against 573 without the bound (concurrency
    suite). PGlite's newer index scans skip ahead and never showed the
    cost, so that test runs on Postgres 16 only.
  - verify-35 follow-ups (V35-1 to V35-3). `bound-login-sessions.sql`
    now sets the limits only on application logins: named
    `pfp_<role>_login`, holding a membership without admin option in a
    `pfp_` role that has no login, and not a superuser, `CREATEROLE` or
    `BYPASSRLS` login. On Postgres 16 a `CREATEROLE` login is granted
    every role it creates with admin option, so the runbook's owner,
    which also runs migrations, matched the old rule and would have had
    long migration statements cancelled at 30 s (V35-1). A test has a
    `CREATEROLE` login apply the roles and holds that it keeps no
    settings while every `pfp_*_login` has both. The list's lower bound
    is now `transaction_id >= (select coalesce(...))`: a bare `coalesce`
    is not leakproof, so under row security it was a filter applied after
    the scan had walked the account's expired rows; as a scalar subquery
    it is a parameter and an Index Cond on `events_position_idx` (V35-2).
    The concurrency test explains the statement the route sent, as
    `pfp_app` with its parameters, on 300,000 expired and 30,000 retained
    events: the bound is in the Index Cond and the page reads 40 buffers,
    against 3,516 with the bare `coalesce`. The bound is inclusive
    (V35-3), so a transaction that wrote events on both sides of it (the
    migration 0008 backfill, a bulk import) costs a few extra rows read
    and hides nothing. **Assumption: no transaction that writes events
    stays open for a day** (the margin before the window); the 30 s
    limits on every request login make this far from tight, and a purge
    or import that breaks it must write in shorter transactions. PGlite
    tests hold that events 29.5 and 28.5 days old, each written after one
    31.5 days old, are listed (red with the margin two days inside the
    window) and that a retained event sharing the bound event's
    transaction ID is listed (red with a strict bound).
  - Still open. **`transaction_timeout`** (Postgres 17, which Neon
    offers) would bound a whole transaction, not each statement and
    idle gap; set it on the logins and in `runInTransaction` once the
    local, CI and Neon servers are 17. **The events purge after 30 days**
    (plan B's purge jobs) remains the real fix for expired rows; the
    bound above only keeps them out of the scan.
- **Unit 16 addendum: Rust SDK** (new scope, requested by Rafael on
  2026-12-17: "Add a rust sdk as well please"). A third SDK with the
  TypeScript and Python SDKs' scope, built after unit 16 merged.
  - **Crate** `paperful` in `packages/rust/` (a cargo workspace with the
    generator `packages/rust/codegen`; `publish = false`, license
    `UNLICENSED` as the other packages; `Cargo.lock` committed). Async on
    tokio; HTTP by `reqwest` 0.13 with rustls, no OpenSSL. New
    dependencies (rule 23): `reqwest`, `tokio`, `tokio-util`,
    `futures-util`, `bytes`, `serde`, `serde_json`, `uuid` (idempotency
    keys), `hmac`, `sha2`, `base64`, `subtle` (constant-time compare),
    `json-serde` (typify's runtime helper the generated types name); for
    tests `hyper`, `hyper-util`, `http-body-util` (already in the tree
    through reqwest); for the generator `typify`, `schemars` 0.8, `syn`,
    `prettyplease`. Nothing goes to crates.io.
  - **Generator: typify, not progenitor.** progenitor reads the spec
    through the `openapiv3` crate, which models OpenAPI 3.0 only; our
    spec is 3.1 and does not parse (`type: ["string", "null"]` is
    refused at the first nullable field). A 3.1 spec's component schemas
    are JSON Schema, so `codegen/src/main.rs` (about 100 lines) hands
    them to typify as definitions with refs rewritten to
    `#/definitions/`, and writes `src/generated/api_types.rs` with a
    header, `#[rustfmt::skip]` and lints allowed (rule 15). Before
    generation it drops `pattern`, `minLength`, `maxLength`, `format` and
    `default`: the API enforces them, and with them typify makes a
    checked newtype for every bounded string (and needs `regress` for
    patterns) and a required field for every default, so a caller would
    write `"Example".try_into()?` for each name and fill every defaulted
    field. Without them a field with a default is optional to send, as
    in the TypeScript types (`defaultNonNullable` off). An optional
    array is typed `["array", "null"]` before typify, so it renders as
    `Option<Vec<T>>` skipped only when `None`: `Some(vec![])` is sent as
    `[]` and the API refuses it as from the other SDKs, where typify's
    plain `Vec` skipped when empty would have sent no field and let the
    API apply its default (`["*"]` for `enabled_events`, V36-1). That
    covers `enabled_events` on webhook endpoint create and update and
    `signature_fields` on signature request and quote create, every
    optional array in the spec. The `"*"` member of the two
    enabled-events enums is renamed from typify's `X` to `All` on the
    parsed file (the serde rename keeps the wire value, V36-5). The three
    credential fields of responses (`secret`, `signer_url`, `pdf_url`)
    are typed `SecretText`, whose `Debug` is redacted. Every type gets a
    typify builder; methods take the type or its builder. Client methods
    are hand written over these types, as in the other SDKs.
  - **Drift.** `pnpm sdks:generate` also renders the Rust types
    (`scripts/render-rust-types.ts`, `cargo run -p paperful-codegen`) and
    the docs examples program (below); `sdk-drift.test.ts` fails when the
    Rust types differ from a fresh render, as for TypeScript and Python.
  - **Client**, matching the others: `Paperful::new(key)` or
    `Paperful::builder(key)` with `base_url`, `api_version`,
    `max_retries` (2), `timeout` (60 s), `upload_timeout` (10 min),
    `webhook_secret` (repeatable, for rotation), `http_client`, `sleep`.
    One idempotency key per call, reused across retries, settable per
    call with `.idempotency_key(...)` on the resource handle; retries on
    network failures, 408, 429, 5xx and `idempotency_key_in_use`;
    backoff 0.5 s doubling to 8 s with 25% jitter and `Retry-After` at
    most 30 s, the TypeScript and Python caps. Path IDs are checked,
    then encoded as single path segments: an ID that is empty, `.` or
    `..`, or holds `/`, `?`, `#`, `%` or whitespace, is refused with
    `InvalidParams` before anything is sent (URL parsing drops `.` and
    `..`, so `update("..")` would otherwise reach the create route,
    V36-2), and any other ID is percent-encoded. The TypeScript SDK
    (`TypeError`) and the Python SDK (`ValueError`) apply the same rule
    and encode with `encodeURIComponent` and `quote(id, safe="")`.
    Resources:
    signature requests (create, `create_with_upload`, retrieve, list,
    cancel, `issue_signer_link`, `delete_data`, `update_metadata`),
    quotes and files (create, `create_with_upload`; files retrieve),
    webhook endpoints, events (list, retrieve, resend), balance, request
    logs, `test_helpers().signature_requests().advance`. Lists return
    `Paged`: `.stream()` is a `Stream` of every item, `.page()` one page.
    Errors are one enum: `Api` (status, `code` as the generated
    `ErrorErrorCode` or `Other` text, type, message, param, doc URL,
    request ID), `Connection`, `Upload`, `InvalidParams`, `Decode`,
    `Webhook`. Keys and webhook secrets are held as `SecretText`, and
    the client's and handles' `Debug` print neither. Key mode: as in
    the TypeScript and Python SDKs, the client sends any key and the API
    decides (test helpers answer 404 to a live key); only the CLI's
    `login` and the MCP server refuse live keys.
  - **Uploads stream.** `Upload::from_path` (anything `AsRef<Path>`,
    reopened for each retry), `from_bytes`, `from_reader` (any
    `AsyncRead`, sent once, never retried), read in 64 KB chunks by a
    pull-based multipart body. A fake-server test uploads 64 MB from a
    counting reader and from a path (a named pipe, so the bytes the SDK
    reads are counted) through the client to a raw socket server that
    waits before reading, and asserts the source is never more than
    16 MB ahead of what the server has received (about 4.5 MB is in
    flight in socket and client buffers); a reader or path read whole,
    or the multipart body collected by the transport, puts it 64 MB
    ahead (V36-3). `file` in
    the params plus an upload is refused before sending.
  - **Webhooks.** Standard Webhooks with constant-time compare
    (`subtle`, every secret against every signature, no early exit),
    300 s tolerance, several signatures and rotated secrets, `whsec_`
    decoding that accepts the local `whsec_local...` format. Tested on
    the standard's published vector and on a signature the TypeScript
    SDK's `signWebhook` produced; the end-to-end test also checks the
    Rust signature of a real delivery equals the one the API sent.
    A delivery parses as `Event`, `Doorbell`, or `Other` JSON.
  - **Tests.** `cargo test`: unit tests (webhooks, field flattening,
    backoff caps), `tests/client_against_fake_server.rs` against a hyper
    server on a local port (idempotency key across retries and the
    `Retry-After` cap, error mapping and no retry on a refusal, refused
    and encoded IDs, an empty `enabled_events` sent as `[]` with the
    refusal returned, the handle's own key on every attempt through a
    dropped connection and a 409 `idempotency_key_in_use`, multipart
    upload retried from a path but not from a reader, uploads streamed
    to the socket from a reader and a path, pagination and bracket
    filters, redacted `Debug`). The
    in-process end-to-end test `devtools-end-to-end.test.ts` gains "Rust
    SDK against the API": it serves the real API app on a local port
    and runs `examples/devtools_end_to_end.rs`, which creates a request
    from a file on disk, polls, advances, lists, maps a 404, has an
    empty `enabled_events` refused on create and update, and
    verifies the three webhook deliveries (and refuses a changed byte).
    The full-stack Playwright test is unchanged: the in-process test
    covers the same path without wrangler. `pnpm test:rust` runs `cargo
    test`, `cargo clippy -D warnings` and `cargo fmt --check`; CI runs it
    before `pnpm test`, so the generator and the example are already
    built when vitest runs them (the first local run compiles them, a
    minute or two, past the 60 s suite target once).
  - **Docs.** Every reference example has a Rust tab
    (`scripts/docs-examples.ts`; the docs test now counts four examples
    per route); the SDK guide has a Rust section and the quickstart a
    Rust snippet; README lists the crate. Every Rust example is rendered
    into `packages/rust/examples/docs_snippets.rs`, which `pnpm
    test:rust` compiles and lints, and the docs test fails when that
    file is stale, so an example that does not compile cannot ship. The
    harness adds no imports: each example carries its own `use` lines,
    so it compiles when pasted where a client `pf` is in scope (V36-6).
  - **Conventions.** Rust requires snake_case module files, so rule 1's
    kebab-case does not apply in `packages/rust/`; types with methods
    (`Paperful`, `Upload`, `SecretText`) are Rust's plain structs with
    `impl` blocks, with no inheritance (rule 19's intent). No other
    exception. No `docs/process`, `docs/architecture` or
    `docs/compliance` change.
- Unit 2 verify-05 minor V5-1, left: an endpoint create replayed after a
  lost response carries `secret: null`; the caller deletes and recreates
  the endpoint. Unit 16's docs say so in the `secret` description.
- Unit 0 verification minors (verify-01.md), left as recorded here.
  V1-1: OnlyHuman's README saying the live copies moved was added on its
  plan branch after unit 0; this copy's Request links and copy path were
  edited after approval only to point at the new paths. V1-2: the
  one-line replacement for AGENTS.md's description is proposed to Rafael
  in the thread, and lands only with his `Approved-by:`. V1-3: the size
  cap and vault buffering were put to Rafael directly before unit 1.
- Vault document sealing (from the unit 0 spike). WebCrypto AES-GCM does
  not stream, so the vault seals documents in 64 KB chunks, each
  encrypted with the request key and with the chunk index and a final
  flag as associated data, so chunks cannot be reordered or truncated.
  The associated data also names the document's kind (`original`,
  `stamped`, `result_scan` or `letter`) and its object ID (file ID or
  object key), so two documents of one request cannot be swapped in
  storage (V2-7). Sealed fields stay bound to subject and field name;
  units that store copies of a field under one request name the field
  per row (for example with the event ID).
  This keeps a document's crypto memory to one chunk.
- PDF upload cap 10 MB pending Rafael's decision on the size card;
  unit 3 measures on a deployed Worker before any raise.
  Superseded on 2026-12-16 by Rafael's decision "Stream and stamp
  incrementally": 100 MB for clean files, 15 MB for the full rewrite;
  see "Revision: streaming upload and incremental stamping" below.
- Unit 1 choices, each the smallest sound reading of the plan.
  Queue functions: `outbox_pending`, `outbox_targets`, `delivery_record`
  and `outbox_mark_dispatched` are complete, not stubs, because the plan
  names them as unit 1 roles' grants and the cross-account delivery test
  is in unit 1's Tests; unit 4 adds attempt recording and the consumer.
  Endpoint and setting admin functions wait for unit 2, which has their
  first caller; unit 1 has `admin_create_account`, `admin_create_api_key`
  (test keys only) and `admin_revoke_api_key`. `pfp_admin_dev` is created
  in every database but has a login role only locally
  (`create-local-roles.sql`); the seed itself runs as the owner, as
  OnlyHuman's does. Audit rows are written by triggers on `api_keys`,
  `embed_origins`, `accounts`, `requests` and `webhook_endpoints`, so no
  write path can skip one; the actor is the key, else `admin_dev` when
  the caller (the SET ROLE target, else the login) is a non-superuser
  member of `pfp_admin_dev`, so `pfp_admin_dev_login` counts with or
  without SET ROLE (V2-2), else `system`. The PGlite test snapshot now
  creates the local login roles too, so tests can act as
  `pfp_admin_dev_login`.
- Unit 1 verification fixes (verify-02). `pfp_app` reads every
  `requests` column except `signer_token_hmac` and `pdf_token_hmac`
  (column grants), as the Security table says; it still writes them on
  issue and rotation, and the catalog test fails if any request role can
  read them (V2-8). `platform_settings` has its generator,
  `generatePlatformSettings`, used by the test baseline, the concurrency
  database and `pnpm db:seed` (V2-5). The cross-account test now covers
  every `account_id` table `pfp_app` can read any column of, and fails if
  a table other than `audit_events` is unreadable (V2-3).
- Live identity. A live key resolves to no identity unless
  `platform_settings.live_mode_enabled` is true, and
  `admin_create_api_key` refuses live keys with
  `ERR_LIVE_MODE_UNAVAILABLE`; plan A creates no live key. Closed accounts
  and revoked keys also resolve to none.
- Vault subjects. The vault's associated data names a `subjectID`, which
  is the request ID for request data; an uploaded file uses its file ID
  until it is attached. Vault failures are 500 (`ERR_VAULT_OPEN_FAILED`),
  not 4xx, because only our own Workers can call it. The open route
  decrypts the first chunk before answering, so a wrong subject or key is
  an error status rather than a stream that fails after a 200.
- Webhook routing (corrected after verify-02, V2-1). `outbox_targets`
  returns every non-deleted endpoint of the event's account and mode whose
  `enabled_events` holds `*` or includes the event type, narrowed to
  the request's `webhook_endpoint_id` when one is set. This matches api.md
  and plan 0006's per-request `webhook_endpoint`, so it is not a deviation
  in substance; it is kept here because the earlier text misdescribed it.
  The delivery test covers fan-out to two endpoints and the narrowing.
  After verify-03 (V3-5), "every type" is stored as `{*}` rather than an
  empty list; see the unit 2 `enabled_events` entry.
- Page code HMACs in the seed use the signer link pepper; unit 5p picks
  its own key for page codes and may change this.
- Unit 0's knip temporary ignores are gone. Copied files with no caller
  in unit 1 were deleted rather than kept behind an ignore:
  `src/blobs/blobs-contract.ts`, `src/queues/queues-contract.ts`,
  `src/rate-limits/rate-limits-contract.ts`,
  `src/test-utils/read-link-token.ts`, `src/test-utils/test-client.ts` and
  `src/ui/*.tsx` (with `react`, `react-dom`, `class-variance-authority`,
  `clsx`, `tailwind-merge` and their types). Unused exports were trimmed
  from the copied `crypto-contract.ts` (passwords, TOTP, recovery and
  numeric codes, `sealText`), `env-contract.ts` and `clock-contract.ts`
  (`systemClock`, `DAY`). Units 2, 3 and 4 restore what they use from
  unit 0's commit or from OnlyHuman at the pinned commit.
  `src/ui/tokens.css` stays.
- CI and config. `.gitleaksignore` held OnlyHuman's fingerprints for a
  file that differs here; it now holds only a comment, since gitleaks
  finds nothing in the tracked tree. `ci.yml` drops the Playwright install
  and the `@critical` step until unit 3 adds `e2e/` and `test:e2e`;
  `test:concurrency` runs against the CI Postgres service.
- Test names. The plan's "Tenant and identity" tests live in
  `src/database/cross-account-access.test.ts` and
  `src/database/database-catalog.test.ts`, because the glossary check
  forbids that word in `src/`. The worker config test checks only folders
  that hold a `wrangler.jsonc` (`workers/api` has only a local `.dev.vars`
  until unit 2).

- Unit 2 choices, each the smallest sound reading of the plan.
  - Fetch guard file. The plan's `src/fetch/safe-fetch.ts` is
    `src/fetch/fetch-contract.ts`, the fetch feature's contract, because
    files and webhooks are other features and may import only a
    contract (conventions rule 12). The relay guard is
    `src/fetch/relay-guard.ts` with an injected resolver and connector;
    the Node connector that pins the checked address with the original
    Host and SNI is unit 4's, which wires the relay into delivery.
  - File URL cap. File-by-URL reads at most 10 MB (the working PDF cap),
    not the plan's 20 MB, since a larger body is refused anyway. The
    256 KB webhook response cap is unit 4's.
  - Migration `0001_api`. `events.snapshot_sealed` is nullable, because
    `delete_data` removes the request copy in each event (R3-2); its
    generator `generateEventWithDeletedSnapshot` is in the same commit.
    `requests.file_id` has a partial unique index, so one uploaded file
    backs at most one request. The down migration restores both.
  - `delete_data` is the security definer function `request_delete_data`
    (granted to `pfp_app`), so the request row, files, metadata index,
    event snapshots, webhook payloads, saved idempotent responses and the
    custody entry change in one transaction. After verify-03 (V3-4) the
    same transaction also drops each file's wrapped data key and sealed
    metadata (`files.data_key_wrapped` is nullable, migration
    `0002_api_fixes`), so a stored document can no longer be opened from
    the commit on (crypto-shredding). `files.object_key` and
    `requests.stamped_object_key` stay set until the object is removed:
    the function returns every key still stored, also on a repeat call,
    and the route removes each and then calls `request_object_removed`
    (granted to `pfp_app`) to forget it. If a remove fails the call fails,
    and a retry removes what is left before it answers 200. The stamped
    document (unit 3) is sealed under the request key, which delete_data
    keeps, so it relies on that retry; `requests_deleted_data` no longer
    requires `stamped_object_key` to be null. After deletion the request
    reads `data_deleted: true` and `metadata: {}`.
  - Idempotency. Saved responses for requests are sealed under the
    request key with the field `idempotency_response:<row ID>`. After
    verify-03 (V3-6) a file or endpoint response that holds metadata is
    sealed the same way under that object's key (`request_id` then names
    the file or endpoint); other responses (endpoints with the secret
    removed and no metadata, files without metadata, deleted requests)
    are stored plain with a `json.` prefix. A replay of a request whose
    data was deleted, or of a file whose key delete_data dropped, renders
    the current object. Keys are claimed with an insert, so a concurrent
    duplicate gets `idempotency_key_in_use`. After verify-04 (V4-1,
    V4-2) a route whose work must not run twice (request, file and
    endpoint creates, cancel, `signer_link`) binds the claim to its object
    (`request_id`) inside its commit transaction, and rolls back if the
    claim is no longer its own. A bound claim is never taken over or
    deleted: a retry that finds it without a saved response renders the
    object as it is now, without one-time links or secret, saves that and
    answers it as a replay. A claim with neither a response nor an object
    answers `idempotency_key_in_use` and is a 60 second lease (V3-10):
    after it, a retry takes the key over, and a slow first attempt then
    fails at its bind (409 `idempotency_key_in_use`) instead of
    committing a duplicate. `delete_data`, metadata updates and endpoint
    updates are not bound, since running them again is harmless and
    `delete_data` must run again to finish a failed object remove
    (V3-4). A create removes its new PDF only when its write transaction
    failed.
  - Pagination order. Requests, endpoints and request logs list newest
    first; events list oldest first, so polling with `starting_after`
    reads forward (api.md, Webhooks). Events list the last 30 days and
    request logs the last 7.
  - Not yet available, by design: `POST /v1/events/{id}/resend` (unit 4),
    `extend_original` and `release_original` (plan B) and anchor fields
    (unit 2b) check ownership first and then return
    `not_available_yet`. Rectangle fields are checked against the page
    count only; bounds and `signature_field_not_found` arrive with 2b.
    Text tags in the PDF are ignored until 2b.
  - Seams for later units. Stamping, `stamped_object_key` and serving
    `pdf_url` are unit 3; the `signature_request.created` and `.canceled`
    events and their outbox rows are unit 4 (`sealEventSnapshot` is ready
    for it); `status_detail` is `printing` for mail and `delivered`
    otherwise until unit 4's advance helpers move it.
  - Prices. Only the `pages` (with its minimum) and `unbranded` lines are
    charged, because postage, attestation and hold have no `price_list`
    row until decision 12 and plan C. `available` in the balance is 0 in
    test mode; `refundable` and `settled` come from the charge lines.
  - Metadata. Plan 0006 caps metadata at 4 KB and 5 levels; plan A adds
    Stripe's 50 keys of up to 40 characters, which also bound the index
    HMACs per call. **These two caps narrow the contract Rafael approved
    ("any JSON object up to 4 KB") and need his acknowledgement
    (verify-03, V3-7); they stay until he decides.** The keys
    `__proto__`, `constructor` and `prototype` are refused (V3-1); a
    `__proto__` key in a JSON body is dropped by the schema library
    before it is seen. Only top-level string values are filterable. A
    metadata update merges, and a key set to null is removed.
  - Metadata on every object (verify-03, V3-6). `file` and
    `webhook_endpoint` take `metadata` at create (and an endpoint at
    update, merged as for requests), sealed under the object's own data
    key: a file has one already; an endpoint gets one (new nullable
    columns `data_key_wrapped`, `key_version`, `metadata_sealed`) the
    first time it has metadata. `quote` echoes the body's metadata, since
    a quote stores nothing. Metadata is not filterable on these objects.
  - `enabled_events` (verify-03, V3-5). `["*"]` subscribes to every event
    type, as in Stripe, and is the default when the field is omitted; it
    is stored as `{*}`. An empty list, or `*` mixed with types, is
    refused with `parameter_invalid`, so an empty list can never read as
    "all". api.md only says "`enabled_events` filter", so this follows
    the Stripe convention it copies. Migration `0002_api_fixes` turns
    stored empty lists into `{*}` and adds a table check.
  - Cancel is allowed from `awaiting_signer` and `requires_action` only;
    it revokes the links and refunds the refundable charges.
  - Embed origins are parsed with a strict pattern (scheme, lowercase
    host, optional port) rather than `new URL()`, because `new URL()`
    accepts and rewrites inputs such as a trailing slash, which the
    plan forbids. After verify-03 (V3-11) a default port (`:443`, `:80`)
    is dropped so the stored origin equals the browser's serialized
    origin, and a port must be 1 to 65535 with no leading zero; the
    table refuses the unnormalized forms. The admin functions `admin_add_embed_origin`,
    `admin_remove_embed_origin` and `admin_set_support_contact`
    (`pfp_admin_dev`) refuse the same values again, as do the table
    checks. Endpoints have no admin function, since the API creates
    them. `pnpm admin` (`scripts/admin.ts`) connects as
    `pfp_admin_dev_login` to the local database only.
  - Errors. 37 public codes. The API uses `4XX` and `5XX` response keys
    for the Error schema on every operation. The OpenAPI emit
    (`pnpm openapi:emit`, committed `openapi.json`, checked by
    `src/server/openapi.test.ts`) is pulled forward from unit 16 so that
    `check-codes.mjs` can hold every public code to the spec; the
    anchors live in `docs/api/errors.md`.
  - The PDF inflate guard (`pako`) from the unit 0 spike is in
    `src/files/inspect-pdf.ts`: 64 MB per stream and 200 MB in total
    inflated, counted and dropped, before `pdf-lib` parses the file.
  - Restored from unit 0's commit: `src/blobs/blobs-contract.ts` and the
    test client (rewritten for bearer keys). `rate-limits-contract.ts` is
    rewritten with the three API rules; Workers rate limit bindings allow
    only 10 or 60 second periods, so the per key rule is 250 per 10
    seconds. The worker config test now checks the API Worker (no route
    or workers.dev URL before plan B) and that its bindings match
    `RATE_LIMIT_RULES`.
  - Multipart bodies without a Content-Length are read whole by
    `formData()` before the per-file cap applies; the Workers request
    body limit bounds them. Field names are built into a tree of Maps,
    and a path segment `__proto__`, `constructor` or `prototype` is
    refused with `parameter_invalid` (verify-03, V3-1).
  - Cursor pagination compares against the cursor row's
    `(created_at, id)` inside SQL, because a JS `Date` drops the
    microseconds Postgres keeps (verify-03, V3-3).
  - The relay guard refuses every IANA special-purpose IPv6 range that is
    not globally reachable (2001::/23 as a whole, 3fff::/20, 5f00::/16,
    100:0:0:1::/64 and local-use NAT64 64:ff9b:1::/48 added) and checks
    IPv4-translated `::ffff:0:0:0/96` by its IPv4 address (verify-03,
    V3-9).
- Unit 2b choices, each the smallest sound reading of the plan. Unit 2's
  seams are closed: anchors no longer return `not_available_yet`,
  rectangles are checked against the page, and tags in the PDF are read.
  - Coordinate space. Every field, given or resolved, is a rectangle in
    the page's displayed space: PDF points from the lower left corner of
    the CropBox (clipped to the MediaBox, as pdfjs's `view`), after the
    page's `/Rotate` turned clockwise. That is what a caller reads off a
    viewer and what a scan of the printed page shows, so plan 0001's
    "coordinates honor `/Rotate` and CropBox" holds for callers, staff
    and the intake alike. A given rectangle must lie on its displayed
    page (`parameter_invalid` on `signature_fields.N.width` or
    `.height`). The OpenAPI descriptions say so. No column changed for
    this; verify-06 (V6-3) later added one, see below.
  - Text tags are found in every PDF, also one attached by `file_` ID,
    whose stored original is opened through the vault for this (it
    passed the inflate guard at upload). The exact rule, after
    verify-06 (V6-5, V6-6): a candidate is `{{` (the last of several
    opening braces) followed by up to 200 characters that are not braces,
    closed by `}}` or not. Its inner text is split at the first `:` into
    a keyword and a label. The keyword, with whitespace and line breaks
    trimmed, must be exactly `sign` or `date`; the label has every run of
    whitespace and line breaks read as one space and is trimmed, and must
    be 1 to 100 characters. A closed `date` with no label and a closed
    `sign` with or without a valid label are tags, so `{{ sign }}`, a tag
    wrapped onto two lines and a tag split into adjacent runs are found.
    Anything else is a near miss, refused, when its keyword in lower case
    with all whitespace, digits, `_` and `-` removed is `sign`, `date`,
    `signature` or `signhere`, or one edit (insert, delete, replace or
    swap of neighbors) from `sign`, or one insert, delete or swap of
    neighbors (not a replace, verify-08, V8-3) from `date`, or when any
    later `:`-separated part, trimmed and in lower case, is `signature`,
    `sign` or `date` (verify-07, V7-2): `{{Sign}}`, `{{si gn}}`,
    `{{signature}}`, `{{signature1}}`, `{{sign_here_1}}`, `{{sign-here}}`,
    `{{dtae}}`, `{{daet}}`, `{{dates}}`, `{{ddate}}`, `{{dte}}`,
    `{{dat}}`, `{{date:x}}`, `{{sign:}}`, Adobe Sign's
    `{{Sig_es_:signer1:signature}}` and `{{Dte_es_:signer1:date}}`, and
    `{{sign} }` (seen as an unclosed `{{sign`). Every other candidate is
    left alone, so a template's `{{signer_name}}`, `{{date_of_birth}}`,
    `{{signed_at}}`, `{{name}}`, and words one replaced letter from
    `date` such as `{{rate}}`, `{{rate_1}}`, `{{data}}`, `{{late}}`,
    `{{Kate}}` or `{{Dave}}` do not fail the create. Before verify-08 a
    replace from `date` was refused too, which made an unfilled
    `{{rate}}` impossible to get past; a misspelled `{{dage}}` is now
    left alone and gets the appended page. A tag on two lines keeps one white-out box
    per line (`tagBoxes`), and its field starts at the first. `errors.md`
    states the rule for callers.
  - "A missing tag". No request parameter names a tag, so a tag the
    caller expected but did not write cannot be told from a document
    without tags, which gets the appended page. What 2b refuses with
    `signature_field_not_found` (param `file`) is a near miss as defined
    above, and a tag pdfjs gives no position for, so a misspelled tag
    never silently becomes an appended page. A missing
    anchor fails with param `signature_fields.N.anchor`. Both are
    raised before the PDF is sealed or stored and before any row or
    charge is written.
  - Placement. A tag's field starts at the lower left of the tag's own
    box and is at least 180 by 36 points (`sign`) or 108 by 24 (`date`),
    moved inside the page if it would cross an edge. An anchor's field
    (same sizes) starts where the anchor text ends, on its box's lower
    edge, moved by `offset_x` and `offset_y` and then kept on the page,
    as DocuSign places tabs; every occurrence gets one. pdfjs gives a
    position per text run, not per character, so a tag or anchor inside
    a longer run is located by sharing the run's width by character
    count: exact for a run that is the tag alone, an estimate in a
    proportional font otherwise. Runs on one baseline are joined, so an
    anchor split across runs is still found; runs on different lines
    are not. Order: tags in document order, then `signature_fields` in
    the order given. At most 100 resolved fields (`parameter_invalid` on
    `signature_fields`) bound the rows one create writes. After verify-06
    (V6-1) the cap is checked as each field is found, so the scan stops at
    the 101st, and a match finds its runs by binary search on their text
    offsets; joining a page's runs no longer re-reads the growing text.
    The verifier's page of 32,000 `{{date}}` runs took 18 s in our code
    and now fails in under 5 ms (reading its layout, pdfjs included,
    takes about 0.3 s).
  - pdfjs runs only after `inspectPDF` (inflate guard first), and only
    on the analysis copy that `inspectPDF` builds (see below), never on
    the caller's bytes, with `stopAtErrors`, so a content stream pdfjs
    cannot read fails with `pdf_unprocessable` rather than hiding a tag.
    pdf-lib's page count (which is priced) and pdfjs's must agree.
  - Content caps (verify-06, V6-2). `inspectPDF` charges each page of
    the analysis copy, in `src/files/measure-content-streams.ts`, the
    decoded bytes and the string operands (every `(` byte plus every hex
    string, an upper bound) of its content streams, plus, for every `Do`, one string and the
    charge of the largest form XObject its resources reach, plus each
    Type3 font's glyph procedures once per document. Draws are counted,
    not matched to names (verify-07, V7-1): a page's content streams are
    joined in order with a line feed after each, as pdfjs reads them; `%`
    comments, literal and hex strings and names are skipped, `<<` and
    `>>` are one token each (verify-08, V8-1), all six PDF
    whitespace bytes (NUL, HT, LF, FF, CR, SP) separate tokens, and every
    `Do` inside a run of regular bytes counts, since pdfjs splits `qDo`
    into `q` and `Do`. From the first inline image (`BI`) on, every `Do`
    counts, strings and comments included. A form is charged the same
    way inside, with its own resources or else its caller's, and a form
    reached again while it is being charged is refused. This can only
    overcharge: a `Do` of an image, or of a small form beside a large
    one, is charged as the large form. Caps: 4 MiB and 60,000 strings a page,
    16 MiB and 300,000 strings a document; above either, or for a stream
    pdf-lib cannot decode, `pdf_unprocessable` before pdfjs runs. Both
    caps are needed: text costs per string (about 3 microseconds each in
    pdfjs plus our layout), so a byte cap alone admits `(a)'` at one string
    every 4 bytes, and a form drawn many times multiplies both. The
    realistic ceiling we set them from is a dense 30-page contract with
    every glyph its own `BT ... Tj ET` (62 lines of 90 glyphs a page): about
    5,600 strings and 0.25 MB a page, 167,000 strings and 7.5 MB in all,
    accepted with 1.8x headroom on strings. Measured locally (Node 22,
    one Xeon 2.3 GHz core, pdfjs 6.5.438), worst accepted inputs, from
    inspect to resolved fields (since the memory caps below, the
    4 MB-string files are refused): one string of about 4 MB a page on 4
    pages, which the string cap does not bite on, 2.9 to 3.0 s wall (3.2
    to 3.3 s process CPU, GC threads included) with `30 Tc`, 2.3 to 2.5 s
    (2.6 to 2.7 s) with `50 Tw`, and 2.9 to 3.1 s (3.1 to 3.4 s) as
    262,000 `{{signer_name}}` placeholders (verify-07, V7-3): per-glyph
    work inside one string is bounded only by the byte cap. Then 300,000
    `(a)'` strings on 5 pages 0.9 s (1.4 s); the verifier's run shape at
    299,500 strings on 5 pages (12.5 MB) 1.5 s (2.2 s); the same plus 3 MB
    of path drawing 1.6 s (2.0 s); 16 MiB of path drawing 0.7 s (0.7 s);
    59,000 draws of an empty form 0.15 s of layout. Refusals take 20 to 70 ms. Before the caps and the V6-1
    layout fix, 1 MB of `(a)'` took 15.5 s in `readPDFLayout`, and one
    1,000-run form drawn 10,000 times (a 0.12 MB file) took 60 s of
    pdfjs. Not bounded here: work that text extraction does not do
    (annotation appearances, patterns, soft masks), which unit 3's
    operator list pass must charge when it adds them.
  - Analysis copy (verify-08, V8-1 and V8-2). Three review rounds each
    found one more place where pdf-lib, our lexer and pdfjs read a
    hostile PDF differently (a comment, NUL, a `#xx` escape or a split
    `/Contents` array hiding a `Do`; `<<` read as `<` and a hex string;
    an object number defined twice, which pdf-lib resolves to its last
    definition and pdfjs through the xref), and each let pdfjs do work
    the caps never counted. Rather than patch each difference, pdfjs no
    longer reads the caller's file. `inspectPDF` parses it once with
    pdf-lib and `src/files/build-analysis-copy.ts` writes, from pdf-lib's
    view, a new PDF holding only the pages (MediaBox, CropBox and
    `/Rotate`, inherited values resolved), their resources and their
    content. Every stream pdfjs's text extraction can interpret (page
    contents, form XObjects, Type3 glyph procedures) is decoded, read by
    our lexer (`src/files/read-content-token.ts`) and re-serialized by
    `src/files/canonicalize-content.ts`: one space between tokens,
    comments dropped, names re-encoded with `#XX` for every byte that is
    not plain, strings written as a literal string of printable ASCII
    with `(`, `)` and `\` escaped, or else in hex, `<<` and `>>` as
    their own tokens. Inline images are dropped with their data (text
    extraction does not use them; their end is found as the image's
    computed length followed by `EI`, else the first `EI` between
    whitespace and a non-regular byte), and a run of regular bytes that
    holds `BI` but is not `BI` (pdfjs would split `qBI` into an inline
    image) is refused. Other objects are copied as pdf-lib parsed them,
    strings as hex, with `/Resources` and `/CharProcs` dropped from
    them, so no stream we did not re-serialize can be run as content.
    Resource dictionaries keep only `/Font`, `/XObject` and the `/Font`
    of each `/ExtGState` entry (all that text extraction reads); an
    XObject that is not a form becomes an empty stub of the same subtype
    (an image becomes a 1 by 1 gray image); a Type3 font gets resources
    of its own, empty if it had none, so pdfjs never runs its glyphs with
    the page's resources (it did before, and the caps charged them with
    the font's). The copy is saved without object streams, so every
    object is written once and the xref is pdf-lib's own; the caps are
    then measured on pdf-lib's parse of the saved bytes, and those bytes
    are what `readPDFLayout` gives pdfjs (it takes an `AnalysisCopy`,
    not bytes). An attached `file_` is inspected again at create to
    build its copy, so the caps in force at create apply. A tokenizer
    difference can now only change what pdfjs sees into what we counted:
    with the V8-1 fix reverted, the V8-1 file is accepted at upload and
    pdfjs fails fast on the copy (`pdf_unprocessable`), and the V8-2 file
    is accepted, its copy holding the empty definition pdf-lib read
    (create in 0.05 s of layout, against 12 s before). Caps added: 32 MiB
    of decoded content in all while building the copy (forms nobody
    draws included; 16 MiB since verify-09, V9-4), and 4 MiB per
    re-serialized stream. Measured
    locally (same machine as below), the dense 30-page contract: the
    copy is 7.2 MB, `buildAnalysisCopy` with the caps takes 0.31 to 0.35
    s against 0.11 s for the caps alone on the original before, so the
    copy costs about 0.2 s; `inspectPDF` 0.32 to 0.38 s; layout on the
    copy 0.34 to 0.46 s. The 4-page worst case of about 4 MB strings
    (262,000 `{{signer_name}}`) inspects in 0.27 to 0.36 s, its layout
    2.4 to 2.7 s as before. Text and geometry read from a probe page
    with escapes, a `#xx` name, a hex string, an inline image, a form
    with a `/Matrix`, an `/ExtGState` font, marked content, an inherited
    MediaBox and `/Rotate` and a CropBox were identical on the original
    and on the copy, and the rectangle tests in
    `resolve-signature-fields.test.ts` pass unchanged on the copy.
  - Font data in the analysis copy (verify-09, V9-1 to V9-4). The copy
    closed content streams by construction but still handed pdfjs font
    data it expands with no cap: `/W` ranges, CMap ranges and
    `/CIDToGIDMap` (one map entry per code), CFF charstrings (validated
    at a cost exponential in subroutine depth), and raw streams pdfjs
    inflated itself. Same rule as for content: pdfjs may only see data
    we have rewritten and charged. What the copy keeps and drops now:
    font programs (`/FontFile`, `/FontFile2`, `/FontFile3`) and
    `/CIDToGIDMap` are dropped from every copied dictionary (the map
    only selects glyphs in a program); a stream under `/ToUnicode`,
    `/Encoding` or `/UseCMap` is decoded and rewritten by
    `src/files/rewrite-cmap.ts`, which reads it as pdfjs's `parseCMap`
    does and writes a new CMap of only hex strings and integers
    (codespace ranges, `bfchar`, `bfrange` with a string, integer or
    array target, `cidchar`, `cidrange`, `/WMode`, and a `usecmap` of a
    plain name); every other stream kept (such as `/CIDSet` or a font
    descriptor's `/Metadata`) is decoded and written without `/Filter`,
    `/DecodeParms` or `/F`. A stream with a filter pdf-lib cannot decode,
    or with a predictor (pdf-lib ignores `/Predictor`, so its bytes would
    be wrong), is refused, content streams included. Font dictionaries,
    `/Widths`, `/W`, `/W2`, `/Encoding` dictionaries and descriptors are
    copied as before. Caps, each refused with `pdf_unprocessable`: 2 MiB
    a kept stream and 4 MiB in all once decoded (the suggested 1 MiB is
    raised because a full ToUnicode of Unifont, 57,087 mappings in
    `bfchar`, is 0.81 MB, and surrogate pairs make that 1 MB); 262,144
    mapped codes a document, counted for each font dictionary in the
    page resources (used or not), on the font and its descendants: for
    `/W` and `/W2`, last minus first plus one for each range (a `/W2`
    range has three values) and the element count of each array; for
    each CMap, last minus first plus one for each `bfrange` and
    `cidrange` (an array target: the smaller of that and its length), one
    for each `bfchar` and `cidchar`, and 65,536 for a `usecmap` (Identity's
    size; pdfjs is given no other built-in CMap). A CMap or descendant
    shared by several fonts is charged once for each, since pdfjs builds
    the tables per font. The build limit on decoded content is 16 MiB,
    the document content cap (V9-4), so the copy's worst case is about
    16 MiB of content streams plus 4 MiB of other streams (since
    verify-10, V10-2, a rewritten CMap is charged as it is written), plus
    dictionaries; the verifier's 78 KB file with eight undrawn 3.9 MB
    forms made a 31 MB copy and is now refused (five such forms are).
    Realistic CJK fonts, measured with a fully embedded font (every glyph
    in `/W` and in a `bfchar` ToUnicode, the most a producer writes):
    IPAGothic 24,178 codes, WenQuanYi Zen Hei 87,245, Unifont 114,175,
    so the cap admits three fonts of the size of WenQuanYi or two of
    Unifont; subset fonts, which most producers embed, are far smaller.
    WenQuanYi inspects in 0.17 s and lays out in 0.29 s in all, and a
    single CMap at the cap (262,144 codes) costs 0.25 s and about 60 MB of
    extra peak RSS (a `/W` at the cap 0.1 s and about 30 MB). The
    verifier's one-line files now: `/W [0 20000000 500]` and the
    16,777,215-code `bfrange` are refused in under 10 ms; the 32 MB
    `/CIDToGIDMap` and the 5-glyph nested-subroutine CFF are accepted and
    laid out in 0.2 s and 0.1 s (6.2 s and 8 s before), since the copy
    drops them. Text fidelity, checked by comparing `getTextContent`
    items (string, transform, width, height, EOL) and the layout on the
    old copy (with programs) and the new one: identical, to 1e-12, for
    the dense contract, the verify-08 rotation probe, a LibreOffice
    export with an embedded TrueType subset and a Type1 font, the same
    file re-saved by cairo (CIDFontType2 with ToUnicode, CFF), the
    synthetic TrueType and CFF fonts of `src/test-utils/make-font-pdf.ts`
    (their programs give every glyph 1,000 units, unlike `/Widths`), the
    three CJK files, and a Type0 font with an embedded `/Encoding` CMap
    and a ToUnicode with literal strings and array targets. Not kept,
    and out of scope here (it would mean reading the program in our
    code): text that only a font program's built-in encoding gives, a
    simple Type1 or CFF font with neither `/Encoding` nor `/ToUnicode`
    (older TeX output does this). Its glyph positions stay where
    `/Widths` puts them, but its text reads as the standard encoding,
    so a tag set in it is not found (`signature_field_not_found`,
    stored and charged nothing). A simple font other than the standard
    14 without `/Widths`, which the spec does not allow, may also lose
    the advances pdfjs took from its program.
    Inflate guard (V9-3): a stream body now starts where pdf-lib starts
    it (after `stream` and space CR LF, CR LF, a lone CR or a LF, else
    at once), and each zlib body is inflated from its start until the
    zlib data ends or breaks, not to the first `endstream` or to
    `/Length`: a prefix inflates to a prefix, so this counts at least
    what any reader's end yields. Since a start inside another stream's
    data is inflated again, input read is budgeted at twice the file
    plus 16 MiB (a 9 MB file of 500 nested starts took the guard 14.6 s
    unbudgeted and is refused in 0.13 s); input is pushed in 1 KiB
    slices so a real stream overruns its end by at most that. What
    remains unmodelled: anything pdfjs does on these structures that we
    have not counted. The Worker's CPU and memory limits stay the final
    backstop: such a request fails, nothing is stored or charged, and its
    cost is bounded by the CPU limit. Since verify-10 that Worker is the
    pdf Worker, and the caller gets `pdf_unprocessable`, not a 5xx (see
    "PDF analysis in its own Worker" below). Measured after the
    change: the dense 30-page contract inspects in 0.36 to 0.45 s, as
    before.
    Seam for unit 3: its operator list pass must also run on the
    `AnalysisCopy`, and extend the copy (patterns, shadings, soft masks,
    annotation appearances, all dropped now) with each stream it adds
    re-serialized and charged, rather than read the caller's file;
    stamping still copies pages from the caller's original with pdf-lib.
  - Strict Flate (verify-09 follow-up). pdf-lib's inflater accepts zlib
    data that pako rejects (a distance before the start of the output,
    which it reads as zeros; a window size over 32 KiB) and inflates a
    whole deflate block before returning any of it, so the guard, which
    stopped counting where pako stopped, let a 9.75 MB object stream make
    pdf-lib inflate 1.5 GB while loading (7.5 s, 2.6 GB peak RSS), and a
    4 MB content stream of that shape cost 645 MB of inflate (2 s, 1.6 GB)
    before the page cap refused it. Separately, the guard inflates only
    bodies that are zlib data as written, so an object stream behind a
    second filter (`[/ASCIIHexDecode /FlateDecode]`) reached pdf-lib's
    inflater unmeasured: 1.9 MB inflated to 1 GB at load and was
    accepted. Decision (orchestrator): fail closed. Now: (1) the guard
    refuses with `pdf_unprocessable` any zlib body on which pako reports
    an error before the end of its data; a checksum mismatch after the
    last block and a body cut off before its end pass, since what precedes
    decoded cleanly, and a header with a preset dictionary is skipped, as
    pdf-lib refuses those at once. (2) `inspectPDF` parses with
    `BoundedPDFParser`, a subclass of pdf-lib's parser that decodes each
    object and cross-reference stream with `decodeStreamBounded` under the
    guard's caps (64 MiB a stream, 200 MiB in all) before pdf-lib sees it,
    and hands pdf-lib the decoded bytes without filters, so pdf-lib's
    inflater never runs at parse. (3) Every stream the copy decodes goes
    through `src/files/decode-stream-bounded.ts`: FlateDecode by pako, in
    64 KiB chunks under the cap, with the same refusal rule; the other
    filters pdf-lib knows (LZW, ASCII85, ASCIIHex, RunLength) by pdf-lib,
    one filter at a time in slices, since each read yields a bounded
    block. Each layer refuses the shapes above on its own (checked by
    disabling the guard rule). Cost: a damaged file whose Flate data
    breaks partway, which pdf-lib and many viewers would still display,
    is refused; the caller can re-save the file (print to PDF, or export
    again) and upload that. A false refusal is also possible, though no
    file we tried showed one: the guard inflates from every `stream`
    keyword followed by a zlib header, so an uncompressed stream whose
    text ends a line with the word `stream` and starts the next with two
    bytes that form a valid header, then breaks, is refused. Every
    fixture, the LibreOffice, cairo and CJK files of verify-09 and a
    reportlab file are accepted as before. Waivers: the parser subclass
    is the one class outside `src/errors/` (rule 19: pdf-lib exposes its
    parser only as a class, and `parseDictOrStream` is the one point that
    sees a stream before pdf-lib decodes it), and `inspectPDF` builds
    the `PDFDocument` with its constructor, which pdf-lib's types mark
    private, through one `as` (rule 20); `PDFDocument.load` does the
    same. Seam for unit 3: stamping must load the caller's original
    through the same bounded loader, not `PDFDocument.load`, or pdf-lib's
    inflater runs on it again. Peak memory of the worst accepted inputs:
    "Memory caps" below.
  - Memory caps (verify-09 follow-up, second part). Some accepted inputs
    needed more than a Worker isolate holds (128 MB): 4 pages of one
    4 MB string each (455 to 540 MB above baseline), a Type3 font with
    three 3.9 MB glyph procedures (215 to 275 MB), one 60 MB object
    stream (123 MB), and, found here, 4.9 million numbers in one array
    (280 MB in pdf-lib's parse). Target: every accepted input under
    about 80 MB above baseline in Node, real documents accepted with
    headroom. Each cap was set from the largest value we measured in
    real files: the dense 30-page contract, a 29-page LibreOffice export
    of dense 9 pt text, the 10 MB 30-page reportlab image file (also
    re-saved with object streams), the LibreOffice and cairo files of
    verify-09, the IPAGothic, WenQuanYi and Unifont files (Unifont also
    re-saved with object streams), and a 30-page matplotlib file of 60
    text lines a page in six faces and math, whose fonts are Type3 (also
    re-saved with object streams). All refused with `pdf_unprocessable`.
    - A string operand: 64 KiB once decoded, checked as the copy is
      written (`canonicalize-content.ts`) and again when it is measured.
      Largest real: 144 bytes (LibreOffice). A token over 256 KiB is
      refused before it is decoded.
    - String bytes (decoded) a page and a document: 256 KiB and 1 MiB,
      charged like the other content caps, so a form drawn many times
      counts each time. Largest real: 7,535 a page and 215,408 in all
      (matplotlib), then 6,992 and 192,577 (LibreOffice), 5,580 and
      167,400 (dense contract).
    - Type3 glyph procedures: 2 MiB a document in all, with the forms
      they draw, decoded under it while the copy is built and charged
      again on the copy. Largest real: 260,520 bytes, the 879-byte
      largest procedure (matplotlib).
    - Object and cross-reference streams pdf-lib parses: 4 MiB each once
      decoded, in place of the guard's 64 MiB. Largest real: 276,202
      bytes (Unifont's /W in an object stream), then 20,742 (matplotlib)
      and 8,249 (reportlab). Since verify-10 (V10-3) also 16 MiB in all,
      the parser's own total in place of the guard's 200 MiB: 49 Flate
      object streams of 4 MiB of spaces (a 206 KB file) took 3.6 s and
      were accepted; with the total they are refused in 0.7 s, most of it
      the guard's inflate, and 49 MB extra RSS. About 60 times the largest
      real stream.
    - Objects pdf-lib parses: 500,000 a document, counted as each object
      pdf-lib's parser reads from the file plus, for each object stream,
      what pdf-lib will build from it. Until verify-10 that was the
      stream's tokens, but pdf-lib's `PDFObjectStreamParser` reads N
      "object number, offset" pairs and parses one object at `First +
      offset` for each, and offsets may repeat or overlap, so 100 numbers
      pointing at one array of 200,000 numbers (or into 100 nested
      brackets around them) made pdf-lib build 20 million objects from
      200,000 tokens: 5.6 s and 1 GB above baseline, accepted (V10-1).
      Now `inspect-pdf.ts` walks each decoded object stream as pdf-lib
      will, with `CountingObjectStreamParser`, a subclass of pdf-lib's
      own object stream parser whose `parseObject` counts every object
      it builds, nested ones included, and which counts each pair too,
      through the same counter; the walk stops where pdf-lib's parse
      would throw, and the objects it builds are dropped as each is
      counted, so the walk costs at most the cap. Both shapes are refused
      in 0.13 s with 40 MB extra RSS (26 MB extra live); four pointers at
      100,000 numbers (400,000 objects) are accepted in 0.18 s, 45 MB.
      It is the second class under the same rule 19 waiver (pdf-lib
      offers its object parser only as a class, and `parseObject` is the
      one point every object passes; `override` keeps `tsc` failing if an
      upgrade renames it). Largest real, measured with the token count:
      57,296 (Unifont re-saved with object streams; 57,163 as written),
      then 45,168 (WenQuanYi in an object stream) and 12,803 (IPAGothic);
      the others 250 to 9,615. The walk counts about one less a nested
      array than the tokens did, plus one a pair, so these stay of the
      same size; the real files are not in this container and were not
      measured again. pdf-lib keeps about 57 bytes a number.
    - CMap strings and rewritten CMaps (verify-10, V10-2). The CMap
      rewriter charged codes but not size, so a CMap of one 2 MiB
      destination string, or a one-code `bfrange` followed by 700,000
      empty strings, was held several times over as arrays and strings
      (5 KB files with two such fonts: 180 to 340 MB above baseline,
      accepted). Now a CMap string is refused past 512 bytes decoded (ISO
      32000-1, 9.10.3 limits a destination to 512 bytes; a code is at
      most 4), and its token past 2,050 bytes before it is decoded; a
      `bfrange` array keeps at most the range's count of values and is
      refused past it (pdfjs ignores the rest), each value written as it
      is read; each `codespacerange` entry is charged as one code, so
      their number is bounded too (pdfjs keeps each); the rewritten bytes
      are charged to the 2 MiB a stream and 4 MiB in all of kept font
      data as they are written; and the output is built with
      `TextEncoder` (the text is ASCII) instead of `Uint8Array.from` on
      a string. Both files are refused in under 50 ms and 6 MB extra RSS.
      A fully embedded Unifont ToUnicode (0.81 MB, about as much again
      rewritten) still fits twice in the 4 MiB.
    - The page (4 MiB) and document (16 MiB) content caps stay: the dense
      contract is 7.2 MB, and 16 MiB of path drawing measures under the
      target. To keep it there, `decodeStreamBounded` inflates twice
      (once to learn the length, once into one buffer of that size)
      instead of holding pako's chunks and their joined copy at once,
      reads pdf-lib's other decoders without copying their slices, and
      the copy's objects are released before the copy is parsed again.
    Found while measuring: the inflate guard read on after each zlib body
    ended, since pako 2 reports the end as err `Z_OK`, so each stream
    start was charged the rest of the file against the input budget. The
    matplotlib file (513 KB, about 300 compressed streams) was refused at
    HEAD; the guard now stops at pako's onEnd. Measured (Node 22, this
    container, each input in a fresh process, 3 runs; inspect, layout on
    the copy and field resolution; baseline 144 to 161 MB, median 155,
    above baseline from the median; before is `7c693c0`, its control
    149 to 161 MB):

    | Input | File | Now | Time | Peak RSS | Above baseline | Before |
    |---|---|---|---|---|---|---|
    | Control, one line | 608 B | accepted | 0.08 s | 144 to 159 MB | 0 | 149 to 161 MB |
    | Dense 30-page contract | 0.47 MB | accepted | 1.7 s | 165 to 168 MB | 10 to 13 MB | 161 to 174 MB |
    | 4 pages of one 4 MB string, `30 Tc` | 17 KB | refused | 0.13 s | 163 to 165 MB | 8 to 10 MB | 546 to 609 MB, accepted |
    | The same with `50 Tw` | 17 KB | refused | 0.11 s | 155 to 168 MB | 0 to 13 MB | 584 to 609 MB, accepted |
    | 4 pages of 262,000 `{{signer_name}}` | 32 KB | refused | 0.11 s | 156 to 162 MB | 1 to 7 MB | 583 to 636 MB, accepted |
    | At the text caps: 16 strings of 65,000 bytes on 4 pages, `30 Tc` | 2.7 KB | accepted | 0.28 s | 156 to 161 MB | 1 to 6 MB | same |
    | The same with `50 Tw` | 2.7 KB | accepted | 0.27 s | 159 to 169 MB | 4 to 14 MB | same |
    | The same as `{{signer_name}}` | 3.7 KB | accepted | 0.32 s | 157 to 161 MB | 2 to 6 MB | same |
    | The same as hex strings | 3.7 KB | accepted | 0.35 s | 163 to 177 MB | 8 to 22 MB | same |
    | 299,950 `(a)'` strings on 5 pages | 4 KB | accepted | 0.58 s | 167 to 172 MB | 12 to 17 MB | 155 to 169 MB |
    | 16 MB of path drawing on 4 pages | 41 KB | accepted | 3.4 s | 197 to 203 MB | 42 to 48 MB | 200 to 207 MB |
    | Text at the caps and 15.6 MB of path drawing on 4 pages | 41 KB | accepted | 3.6 s | 201 to 204 MB | 46 to 49 MB | 186 to 202 MB |
    | 59,000 draws of an empty form | 1.4 KB | accepted | 0.2 s | 152 to 158 MB | 0 to 3 MB | 155 to 160 MB |
    | Type3 font, three 3.9 MB glyph procedures | 35 KB | refused | 0.06 s | 144 to 157 MB | 0 to 2 MB | 291 to 339 MB, accepted |
    | Type3 font at the cap, three of 0.69 MB | 7 KB | accepted | 0.6 s | 162 to 171 MB | 7 to 16 MB | 165 to 168 MB |
    | ToUnicode at the code cap (262,144) | 0.8 KB | accepted | 0.3 s | 167 to 183 MB | 12 to 28 MB | 171 to 176 MB |
    | `/W` at the code cap | 1 KB | accepted | 0.12 s | 155 to 159 MB | 0 to 4 MB | 152 to 161 MB |
    | Copy at its worst: 16 MB of content, a 2 MB ToUnicode, a 2 MB `/CIDSet` | 64 KB | accepted | 3.6 s | 201 to 213 MB | 46 to 58 MB | 203 to 214 MB |
    | 60 MB zero font program (dropped) | 62 KB | accepted | 0.28 s | 160 to 164 MB | 5 to 9 MB | 159 to 161 MB |
    | Guard at its total cap: three 63 MB zero font programs | 194 KB | accepted | 0.62 s | 158 to 165 MB | 3 to 10 MB | 162 to 166 MB |
    | One object stream holding 60 MB (padding) | 59 KB | refused | 0.2 s | 152 to 153 MB | 0 | 233 to 244 MB, accepted |
    | One object stream at the cap, 4 MB | 4.7 KB | accepted | 0.18 s | 156 to 163 MB | 1 to 8 MB | 152 to 157 MB |
    | 4.9 million numbers in one array | 9.8 MB | refused | 0.21 s | 166 to 177 MB | 11 to 22 MB | 424 to 433 MB, accepted |
    | 4 million numbers in an object stream | 8.5 KB | refused | 0.06 s | 139 to 156 MB | 0 to 1 MB | 353 to 376 MB, accepted |
    | 499,000 numbers in one array (at the object cap) | 1 MB | accepted | 0.25 s | 160 to 178 MB | 5 to 23 MB | 163 to 182 MB |
    | 499,000 numbers in an object stream | 1.7 KB | accepted | 0.36 s | 163 to 178 MB | 8 to 23 MB | 161 to 180 MB |
    | Realistic: 30 pages, 10.3 MB, one JPEG image and 21 text lines a page (reportlab) | 10.3 MB | accepted | 0.22 s | 172 to 176 MB | 17 to 21 MB | 176 to 184 MB |
    | The same re-saved with object streams | 10.3 MB | accepted | 0.2 s | 177 to 182 MB | 22 to 27 MB | 171 to 176 MB |
    | Realistic: 29 pages of dense 9 pt text (LibreOffice) | 0.19 MB | accepted | 0.33 s | 144 to 162 MB | 0 to 7 MB | 153 to 162 MB |
    | Realistic: 30 pages of text in Type3 fonts (matplotlib) | 0.51 MB | accepted | 1.15 s | 182 to 206 MB | 27 to 51 MB | refused by the guard |
    | The same re-saved with object streams | 0.48 MB | accepted | 1.1 s | 186 to 201 MB | 31 to 46 MB | refused by the guard |
    | verify-09 LibreOffice and cairo files | 24 KB, 23 KB | accepted | 0.1 s | 147 to 154 MB | 0 | 144 to 156 MB |
    | IPAGothic, WenQuanYi, Unifont (full CJK fonts) | 0.12 to 0.52 MB | accepted | 0.19 to 0.4 s | 156 to 173 MB | 1 to 18 MB | 154 to 181 MB |
    | Unifont re-saved with object streams | 0.25 MB | accepted | 0.43 s | 167 to 182 MB | 12 to 27 MB | 166 to 171 MB |

    The worst accepted input is now the copy at its worst, 46 to 58 MB
    above baseline; refusals take 0.06 to 0.21 s. This container's
    baseline is lower than verify-09's (144 to 161 MB against 183 to 193
    MB) and runs vary by about 15 MB, so above-baseline figures are the
    comparable ones. Cost: a file with a string over 64 KiB, more than
    1 MiB of text, more than 2 MiB of Type3 glyph procedures, an object
    stream over 4 MiB or more than 500,000 objects is refused; none of
    the real files above comes within a factor of four of any cap. Since
    verify-10 also object streams over 16 MiB in all and a CMap string
    over 512 bytes.
    Tests: `files-routes.test.ts`, "memory caps", refuses ten shapes in
    under 1 s and under 80 MB of peak RSS growth each (the reported
    ones, the numbers in an array and in an object stream, and one just
    past each new cap) and accepts 400 glyph procedures in their own
    Flate streams; on `7c693c0` all ten are accepted and the last is
    refused by the guard. Since verify-10 it also refuses the two V10-1
    shapes and six object streams of 4 MiB (V10-3), and "font data caps"
    refuses the two V10-2 files in under 1 s and 80 MB; on `2260a6e` all
    five are accepted.
  - PDF analysis in its own Worker (after verify-10, orchestrator's
    decision). Five verification rounds each found another way a hostile
    PDF costs pdf-lib or pdfjs more than our model of them, and each
    such file ended an API request, in an isolate other tenants' API
    requests share, at the CPU or memory limit with an uncoded 5xx. The
    caps stay; this is the structural backstop for what they still miss.
    Design as built:
    - A third Worker, `pfp-pdf` (`workers/pdf/wrangler.jsonc`, code in
      `src/pdf-worker/`): no route, no custom domain, `workers_dev` and
      `preview_urls` off in every environment, no secrets and no
      bindings, `nodejs_compat`, `cpu_ms` 30,000 like the API. The API
      Worker reaches it only through the service binding `PDF`, as it
      reaches the vault. `src/env/worker-config.test.ts` checks both
      Workers have no route and that the API binds exactly `VAULT` and
      `PDF`.
    - Moved into it, unchanged apart from imports: `inspect-pdf.ts` (the
      inflate guard and the bounded parse), `build-analysis-copy.ts`,
      `canonicalize-content.ts`, `decode-stream-bounded.ts`,
      `measure-content-streams.ts`, `read-content-token.ts`,
      `rewrite-cmap.ts`, `build-page-layout.ts`, `readPDFLayout`
      (now `read-pdf-layout.ts`) and `resolve-signature-fields.ts` with
      its test. Its door is `pdf-worker-contract.ts`
      (`createPDFWorkerClient`, as `createVaultClient`); its routes are
      `create-pdf-app.ts`. Two routes: `/inspect` (upload, quote: the
      checks and the inspection result) and `/fields` (create: the same,
      then pdfjs's text of the analysis copy, the page count check
      against pdf-lib's, and the signature fields resolved, in one call).
      The API's bundle no longer holds pdf-lib, unpdf or pdfjs: 1.5 MB
      against the pdf Worker's 4.0 MB (`wrangler deploy --dry-run`).
    - One step past the brief, which had the pdf Worker send back the
      layout: field resolution runs there too, and the API sends the
      validated `signature_fields` (JSON in the `x-pdf-fields` header)
      and gets back at most 100 resolved fields. Measured: the layout of
      295,000 one-letter runs on 5 pages, which the content caps accept,
      is a 10.2 MB answer, and parsing and validating it cost the API
      isolate 107 MB of live heap, so the API would again hold per-run
      data a hostile file controls. The dense 30-page contract's layout
      is only 0.25 MB (pdfjs joins a line's glyphs), but the bound is
      what matters. A fields answer is read up to 1 MiB.
    - Failure mapping (`callPDFWorker`): a refusal (a 4xx naming one of
      the PDF codes or a field error, with its param) reaches the caller
      as that error, the PDF's param replaced by the caller's. Anything
      else (the binding's fetch throwing, as it does when the callee's
      isolate dies or passes its CPU or memory limit; an aborted call; a
      body cut off partway; a 5xx; an answer over 1 MiB, not JSON or not
      matching its schema; 60 s of wall time) is `pdf_unprocessable` on
      the caller's param, logged as `ERR_PDF_UNPROCESSABLE` with the
      route path (the pdf Worker's own logs hold the cause). Every pdf
      Worker call comes before the vault seals, the blob is stored and
      any row or charge is written, so nothing is stored or charged.
    - Trust in the answer (verify-11, V11-1 and V11-2): the API takes from
      the pdf Worker only what parsing alone can find. It computes the
      stored file's `sha256` and `byte_size` itself from the bytes it
      seals (`preparePDF`, `preparePDFWithFields`); the answer carries
      only the page count, which only parsing finds (bounded 1 to 30, and
      for an attached file compared with the stored count). Each resolved
      field is checked in `pdf-worker-contract.ts` against what the API
      knows: its page within the page count, or the appended page's single
      field on `pageCount + 1` only when no field was requested;
      coordinates from 0 and sizes above 0, all at most 14,400 points
      (the largest page side ISO 32000-1 Annex C allows); labels at most
      100 characters; one `rect` field per requested rectangle, in order,
      with its page, kind and label, within 0.02 points of the request
      (the pdf Worker's fit moves it by at most its 0.01 edge tolerance,
      then rounds to 0.01); an `anchor` field's text, kind and label equal
      to one requested anchor's; tag boxes only on `tag` fields. Anything
      else is `pdf_unprocessable`, logged as a pdf Worker failure.
      `.dependency-cruiser.cjs` keeps pdf-lib, unpdf, pdfjs, pako and
      every `src/pdf-worker/` module but the contract out of API code
      (V11-3), checked with temporary violating imports.
    - Isolation, and what it does not give: other tenants' API requests
      never run in the pdf Worker's isolate, so a hostile file can no
      longer cost them their request. Cloudflare may run several pdf
      Worker requests in one isolate at once, so an isolate a hostile
      file kills can also fail other PDF analyses in flight there at
      that moment; they get `pdf_unprocessable` (a retry works) and are
      neither 5xx nor charged. No bindings is not no egress (verify-11,
      V11-5): a Worker's global `fetch` and `connect` reach the internet,
      so parser code that was subverted could send out the PDFs in flight
      in its isolate. As defence in depth, not a boundary,
      `disable-egress.ts`, imported first by `pdf-worker.ts`, replaces
      `fetch` with a function that throws before pdf-lib or pdfjs load,
      and dependency-cruiser forbids `src/pdf-worker/` from importing
      `cloudflare:sockets` or, since verify-12 (V12-3), `node:net`,
      `node:tls`, `node:http`, `node:https`, `node:http2` and
      `node:dgram`, which under `nodejs_compat` also open connections
      without `fetch`; the pdf Worker now runs without `nodejs_compat`,
      so those modules are not there to import.
      `pdf-worker.test.ts` loads the entry module and checks `fetch`
      throws and a PDF is still inspected.
    - Cost: calls through a service binding carry no request fee (only
      CPU time is billed, and the analysis's CPU time simply moves from
      the API Worker to this one), and a Worker that is not called costs
      nothing, so idle cost stays $0, within the allowed list. Per
      Cloudflare's Workers pricing page, as the brief states; not
      re-checked from this container.
    - Local development and tests follow the vault: `pnpm dev` runs api,
      vault and pdf in one `wrangler dev` session (`scripts/run-dev.mjs`);
      checked by uploading a PDF, a non-PDF, and creating requests with a
      tag, a found anchor and a missing one through `localhost:8787`.
      `run-dev.mjs` now starts intake-dev only once its config exists
      (unit 5p): before, its failed start stopped the whole stack. Tests
      call `createPDFApp()` in process through the same client
      (`src/test-utils/setup-app.ts`, and the metadata race test), with
      `setPDFInterceptor` to make a call throw, abort, be cut off or
      fail, or answer past 1 MiB, off its schema or with an unknown 4xx
      code (V11-4). `files-routes.test.ts`, "pdf Worker failure", checks
      all seven give `pdf_unprocessable` on `file` for an upload and a
      create, with no file, request, charge or blob, and that the next
      upload works; it fails if the mapping answers `ERR_INTERNAL`.
      "pdf Worker answers" checks a rewritten hash and size are not
      stored, and that each of 16 rewritten field answers, one per
      check above, is `pdf_unprocessable` with nothing stored or
      charged; with the checks removed all 16 are accepted. Since
      verify-12 two of them are the appended field moved or not a
      signature (V12-1: `APPENDED_FIELD` moved into the contract and is
      required exactly, kind `sign`) and a requested anchor left out
      (V12-2: every requested anchor must be found at least once). Since tests run the
      app in process, the memory checks in "memory caps" still measure
      the analysis.
    - Not verified here: how a real CPU or memory limit kill of a
      deployed pdf Worker surfaces to the caller (local workerd does not
      enforce `cpu_ms` as production does). It is a thrown fetch or an
      error status, and both are mapped; plan B's first deploy checks it.
    - Seam for unit 3: stamping joins the pdf Worker as another route in
      `create-pdf-app.ts`, loading the caller's original through
      `inspect-pdf.ts`'s bounded loader, so it runs in the same isolation
      and pdf-lib's inflater never runs in the API; its answer (the
      stamped PDF) needs its own size cap in place of the 1 MiB one. The
      operator list pass runs there on the `AnalysisCopy`, as before.
  - Signature field text after `delete_data` (verify-06, V6-3).
    `request_delete_data` sets `label` and `anchor_text` to null and
    `data_deleted_at` on the request's `signature_fields`, so the API
    returns `label: null` from then on; the rectangle, kind and source
    stay for the custody record. Migration
    `0003_signature_field_deletion` adds the column, clears the text of
    requests already deleted, relaxes `signature_fields_anchor` to allow
    a null anchor on a deleted row and adds `signature_fields_deleted_data`;
    its down file puts a marker anchor back. Generator
    `generateSignatureFieldWithDeletedData` in the same commit.
  - `src/test-utils/test-pdf.ts` (unit 2's pdf-lib builder) is folded
    into the rewritten `src/test-utils/make-documents.ts`, which writes
    PDFs byte by byte with MediaBox, CropBox, `/Rotate` and turned text,
    so tests control every box; its callers use `makePlainPDF`.
- Unit 5p choices and departures, each with its reason.
  - Status names. The plan says a mailed test request moves to
    `processing` / `in_mail`; `in_mail` is a detail of `awaiting_signer`
    in the lifecycle and the `requests_status_detail` check, so it moves
    to `awaiting_signer` / `in_mail`, through the shared transition with
    source `mail` and a custody `tracking_id`. The letter is sent after
    the create commits; if the provider fails, the error is logged and
    the request stays at `printing`.
  - Result file key. The plan says the result is sealed under the request
    key. It is sealed under a file key of its own as `purpose: scan`, as
    unit 4's fixture scan is (`sealAndStoreScan`), because the files
    table, `GET /v1/files/{id}` and `delete_data`'s crypto-shredding all
    work per file key. Letters are sealed under the request key as
    planned (kind `letter`, bound to their object key), and `delete_data`
    returns and removes the letter's key.
  - Page code pepper. Page codes and hints now use `PAGE_CODE_PEPPER`, a
    secret of the API and the intake-dev Worker only, so the intake never
    holds the signer link pepper. Seeded page codes stay random stand-ins
    under the link pepper, since nobody holds their plaintext.
  - Intake identity. `pfp_intake_dev` sets `pfp.intake_id` per
    transaction; `app_current_intake_*` honor it only for that role, and
    RLS policies let it reach only the one test request its intake
    matched, and only while that intake is open (verify-20, V20-2), so
    `transitionSignatureRequest` runs unchanged (R4-5). Completion is
    therefore two calls in one transaction: `intake_complete(outcome,
    pages)` locks the intake, refuses if its matched pages differ from the
    set the result was built from (V20-5) and decides the step; after the
    transition, `intake_close(state)` closes the intake and drops its key.
    `custody_append` accepts that identity, with actor
    `intake_dev:{intake id}`. Uploads are sealed under a per-intake key
    with the subject account `intake` (no account owns a scan before it
    matches) and the new document kind `intake_scan`.
  - Crops name their file and its page; the server numbers scan pages
    from the page counts it took at upload (verify-20, V20-4), and refuses
    a crop that is not a PNG of at most 2,000 pixels a side (V20-3).
  - One call per batch of crops. The page sends every crop it found in
    one match call; a call whose pages name two requests rolls back,
    discards the intake and answers 409 with the requests. Typed hints are
    one call per page.
  - Upload body. Uploads are JSON with base64 files, not multipart, so the
    one `checkCSRF` (Origin and a JSON body) covers every POST unchanged.
  - Renderer. `pdfjs-dist` 6.5.438 has no eval path at all, so there is no
    `isEvalSupported` option to set; the renderer's CSP allows no eval
    either (`script-src 'self' 'wasm-unsafe-eval'`, for zxing). pdfjs
    runs on the frame's thread (`globalThis.pdfjsWorker`), since an
    opaque origin cannot start a Worker from the page's origin, and
    renders with the print intent, since a hidden frame never runs
    `requestAnimationFrame`. The intake-dev Worker's built assets carry
    `Access-Control-Allow-Origin: *` for the opaque-origin frame; they
    hold no data. The renderer is the second named exception to
    `pdf-parsers-only-in-pdf-worker` (browser code in a sandboxed frame),
    held by its own rule to pdfjs only.
  - Rule 29 exception: `src/intake/intake-api-client.ts`, added to the
    browser rule next to `signer-api-client.ts`, as planned (R4-1).
  - Result regeneration runs in the pdf Worker (`/scan/result`): PDF pages
    through unit 3's allowlisting copier, JPEGs rewritten without
    metadata segments (APP0 JFIF and APP14 Adobe kept; the EXIF
    orientation becomes the page's `/Rotate`) before `embedJpg`, PNGs
    re-encoded by `embedPng`. `/scan/inspect` counts a scanned PDF's
    pages (20 MB, 50 pages). After verify-20: a JPEG ends at its first EOI
    after a scan, so data a phone appends is dropped (V20-1); a PNG is
    held to 6 megapixels and a JPEG to 50, from their headers, and the
    body to 20 MB in all (V20-3).
  - Scan simulator fields. The scribble is drawn at each field's
    displayed-page coordinates on the stamped page after the cover sheet,
    without the 96% shrink transform a page may have; see Handed to plans
    B and C. `e2e/prototype-loop.e2e.ts` runs the script as a process.
  - No `/v1` route serves file content; the loop checks the result file's
    `GET /v1/files/{id}` object and downloads the PDF from the dev intake.
  - The old `signer_url` check: the signer page's HTML is served for any
    link, so the loop asserts the token exchange (`POST /signer/session`)
    answers 404 and the page shows the unavailable notice.
  - The webhook receiver now keeps each body's raw text, so the loop
    checks signatures with its own endpoint's secret.
  - Deploy guard. The intake-dev config has no `env` block at all, no
    route and no URL; the Worker refuses unless `APP_ENV` is `local` or
    `test`; `worker-config.test.ts` checks its config and that no other
    config names it; the dependency-cruiser rule
    `dev-intake-never-deployed` refuses any module a deployable Worker
    reaches importing `src/intake/`; `intake-boundary.test.ts` allows the
    role name only in the dev intake, its SQL, the role type, its config
    and tests.
    After verify-20 (V20-6, V20-7): the Worker answers only its configured
    origin (`INTAKE_ORIGIN`, a local http origin) and takes POSTs only from
    it; the `APP_ENV` check is tested; the rule's Worker list is read from
    the `workers/*/wrangler.jsonc` configs; the role-name check reads every
    file git sees and allows only the named SQL files; and a production
    apply is checked to leave no login role in either dev-only role.
  - Manual path. `pnpm manual` is `pnpm dev` with its R2 and KV state in
    `.wrangler/manual/` and its own database, `paperfulpost_manual`, set
    up and seeded at each start through Wrangler's per-binding
    `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_*` overrides; `pnpm
    manual:wipe` deletes the state directory and drops that database
    (verify-20, V20-10). The README says to run the wipe before any agent
    session.
  - Deleting a request's data discards any open dev intake matched to it
    and removes its scans (verify-20, V20-9).
  - The loop downloads the stamped PDF from the signer page embedded in
    the stand-in embedder, as planned (verify-20, V20-11).
  - CI runs the `@loop` test on pushes to main and on a nightly schedule;
    pull requests run the other critical tests.
  - Two complexity splits in existing code to stay within the lint limits:
    `createSignatureRequest` (mailing moved to `mailIfMailed`) and the JPEG
    segment reader.
- From plan 0006: test-mode document access (A4); webhook retries 3 days
  (api.md) instead of the parent's 24 hours; two routes added to api.md
  (`POST /v1/events/{id}/resend`, `GET /v1/request_logs`);
  `signature_blocks` renamed `signature_fields`; two error codes added
  (`test_mode_daily_limit`, `endpoint_limit_reached`) and a 16-endpoint
  cap per account and mode; embed origins stored per mode, with the
  embedder's origin passed as `#origin=`.
- None from plan 0006's encryption design: revision 2 had the vault hand
  data keys to the API Worker, and revision 3 returns to the parent's
  vault-does-all-crypto structure (R2-4).
- Plan path moved to `docs/plans/0006a-paperfulpost-exec-a/` (R2-8).
- Unit 5p pulls plan 0006's intake Match step forward into a local,
  test-mode-only stand-in, at Rafael's request for an end-to-end
  prototype. It skips plan 0006's separate roles, Split step (it refuses
  multi-request intakes instead), content check and attestation, which
  plan B builds. It completes test-mode pages, where plan 0006 logs and
  shreds them at intake; plan B restores that rule for the real intake
  (R4-9).
- Conventions rule 29: the intake page's fetch boundary is
  `src/intake/intake-api-client.ts` (R4-1).
- Conventions rule 29: the signer page's fetch boundary is
  `src/signer/signer-api-client.ts`, not `src/web/api-client.ts` (R3-3).
- PDF parsing through `unpdf` rather than plain `pdfjs-dist` unless the
  spike rules it out (R3-11).

**Unit 0 results** (2026-12-16 run). Source: OnlyHuman
`origin/main` at `c15c5baf7681b4fb5a80bcc4df9cd7dc91118d3ea2200293ea5af4bc629acde3`.

- Copy deviations. `.gitignore`: the new repo's `main` already held GitHub's
  Node template, so it was kept and OnlyHuman's extra entries (`.wrangler/`,
  `.dev.vars`, `tmp/` and others) were appended instead of overwriting it.
  `vitest.config.ts`: the `globalSetup` line is removed because
  `src/test-utils/global-setup.ts` is a unit 1 rewrite; unit 1 restores it.
  `src/server/log-event.ts` (copied verbatim, then one edit): the
  `daily_cron` event with a `job` field is replaced by a plain `info` event,
  because `job` is a banned glossary word and plan A has no cron.
  `src/rate-limits/rate-limits-contract.ts`: with every limit key removed,
  `RateLimitName` is `` `RL_${string}` `` and `RATE_LIMIT_RULES` is empty until
  unit 2. `package.json`: `build` and `cron:run` are removed; `dev` stays
  (`run-dev.mjs`) and `drizzle-kit` stays because the copied
  `drizzle.config.ts` imports it. `.gitleaksignore`, `.github/workflows/ci.yml`
  and `playwright.config.ts` are verbatim and still name files and scripts
  (`setup-app.ts`, `test:e2e`) that do not exist yet; unit 1 fixes them.
  Mentioned in conventions but not copied: `docs/decisions/0002-design.md`.
- Import check: `grep -rhoE "from '@/[^']+'" src scripts` lists 6 distinct
  imports and every target exists. Passing at the end of the unit:
  `pnpm typecheck`, `pnpm lint` (ESLint, dependency-cruiser, check-codes,
  check-em-dashes, cspell glossary, Knip) and `pnpm test` (3 tests).
- Spike environment. Workerd 1.20261208.1 under `wrangler dev` 4.173.1 on
  Linux, two Workers (api and vault) in one session with a service binding,
  `nodejs_compat`, `limits.cpu_ms` 30000. Local workerd does not enforce
  `cpu_ms` or the 128 MB isolate limit, and `process.memoryUsage()` returns
  zeros there. CPU is therefore measured as the change in the summed
  user and system ticks of the workerd processes (`/proc`), and memory as the
  change in their summed resident set size sampled every 5 ms. The memory
  figure is a proxy: it includes buffers workerd holds outside the isolate (just
  receiving the 20 MB body, with no parsing, costs +58 MB), and V8 may not
  return freed pages. Baseline RSS with the libraries loaded is about 285 MB.
  Production enforcement of the real limits is not verified by this spike.
- Libraries, all inside workerd: `pdf-lib` 1.17.1 `embedPdf` and `drawImage`
  pass. `qrcode` 1.5.4 passes only through `qrcode/lib/server.js`
  (`toBuffer` PNG, needs `nodejs_compat` for `pngjs`); the package's default
  Worker resolution picks its browser build, which has no `toBuffer`. `zxing-wasm`
  3.1.9 passes: the reader wasm is imported with a `CompiledWasm` rule and
  passed to `prepareZXingModule` through `instantiateWasm`; a 360 by 360
  pixel (1.2 inch at 300 dpi) noisy QR crop decoded to the exact text.
  `unpdf` 3.1.0 passes: text extraction, text positions (the `{{sign}}` tag
  found with its transform and width) and `getOperatorList` all work.
- unpdf's bundled pdfjs is 6.5.438 (`getResolvedPDFJS().version`), at or
  above 4.2.67, so the CVE-2024-4367 fix is present. `isEvalSupported: false`
  is accepted but does nothing: pdfjs 6.x no longer has the option, and the
  bundle contains no `eval(` or `new Function` at all, so there is no eval
  path to disable. Plain `pdfjs-dist` is not needed. Two behaviors to design
  for in unit 3: pdfjs detaches (transfers) the Uint8Array it is given, so it
  needs its own copy; and without `standardFontDataUrl` it logs a warning
  about `LiberationSans-Regular.ttf` (harmless for text and bounds).
- Full create path on a generated 30-page, 20.0 MB image-heavy PDF (random
  Flate image per page, `{{sign}}` tags on 10 pages): guard, pdfjs open, tags
  and bounds (text positions plus operator list per page), stamp a QR on every
  page and save, then AES-GCM encrypt twice. Found all 10 tags. CPU 530 to
  770 ms over six runs (naive 660 to 770, lean 530 to 560), wall 430 to 590
  ms, far under the 30 s limit set. Memory: naive variant +170 to +190 MB, lean
  variant (one input copy, stages in sequence, no IV concatenation) +141 to
  +153 MB over a 285 MB baseline, against a +58 MB floor for receiving the
  body alone. By this proxy the 20 MB case does NOT meet the 100 MB target.
  Ladder of whole-path RSS increase (lean variant, floor in brackets): 5 MB
  +49 (13), 10 MB +77 (30), 15 MB +121 (44), 20 MB +141 to +153 (58). Reading
  the proxy generously (subtract the floor) the 20 MB case is about 85 to 95
  MB, which is at the limit with no margin, and nothing verifies it against
  the real 128 MB isolate. A Queues consumer shares the 128 MB limit, so the
  plan's first fallback (move stamping to a consumer) does not help; the
  second (page by page) is not available with `pdf-lib`, which must parse the
  whole file. Recommendation: unit 3 measures in a deployed Worker before
  fixing the cap, and plans for a cap near 10 to 12 MB. Per plan, Rafael is
  told of any lowered cap before unit 1 starts; this is that notice.
- Hostile fixtures (all generated by code), run through a guard of a
  `pdf-lib` structural scan plus a bounded inflate check:
  JavaScript (OpenAction with `/S /JavaScript`): rejected, 8 ms, 0 MB.
  Open action and additional actions (URI, Launch): rejected, 4 ms. Embedded
  file (`/Names /EmbeddedFiles`, `/EF`): rejected, 4 ms. For these three,
  copying the pages into a fresh document (`copyPages`) also removes every
  finding (sanitized output re-scanned with no residual), so "sanitize" is
  available as an alternative to rejecting. 10,000 tiny objects: accepted,
  107 ms in the guard, 210 ms CPU, +13 MB; pdfjs also opens it in 16 ms.
  500-deep nested array: accepted, 2 ms, and pdfjs opens it; a 50,000-deep
  one is rejected by `pdf-lib` as an invalid object (5 ms). Flate bomb (about
  1 MB inflating to 1 GiB of zeros): the guard rejects it (`inflate_cap`, 64 MB
  per stream and 200 MB total) in 288 to 346 ms wall, +57 MB. Two findings
  matter here. First, unguarded `unpdf` on the same file did not stop: it
  inflated everything, 16.7 s wall, 19 s CPU, +4.2 GB RSS, so a guard is
  mandatory before pdfjs sees a file. Second, workerd's `DecompressionStream`
  ignores backpressure and inflated the whole bomb (+1.0 GB RSS) before a
  cap could cancel it, even when fed 4 KB at a time. The working guard uses
  `pako`'s streaming `Inflate` (a dependency of `pdf-lib` already) and counts
  output without keeping it. Unit 2 or 3 should add `pako` to the New
  dependencies table, since importing it directly needs it as a direct dependency.
- Vault through a service binding, 20 MB: the API Worker sends the body to the
  vault Worker (AES-GCM seal, associated data `acct|test|req`), gets the sealed
  bytes back, sends them again to open, and the SHA-256 of the result
  equals the input. Seal 92 to 118 ms wall, open 142 to 159 ms, 310 to 360 ms
  CPU in total, round trip equal in both runs, +101 to +189 MB RSS across both
  isolates. WebCrypto AES-GCM is not streaming, so the vault buffers the
  whole document (body, ciphertext and the IV-prefixed copy); the plan's
  "streamed bodies" for `sealDocument` hold at the binding but not inside
  the cipher. Unit 1 should either accept that or chunk documents into
  independently sealed segments.
- Not run: nothing in the spike was skipped. The limits above (CPU limit and the
  128 MB isolate limit) could not be exercised locally.

## Revision: streaming upload and incremental stamping (Rafael's decision 2026-12-16)

**Decision.** On a decision card on 2026-12-16 Rafael chose "Stream and
stamp incrementally": uploads stream into R2, and stamps are appended to
the caller's original as a PDF incremental update. Clean files up to 100
MB; files with scripts or broken cross-reference indexes get today's full
rewrite up to 15 MB or are refused. His goal is less Worker CPU and
memory per PDF request; he rejected a 10 MB cap. Budget about 600k
tokens. This revision replaces "PDF upload cap 10 MB pending Rafael's
decision" (Deviations) and the unit 3 entry "the stamped PDF the pdf
Worker returns is capped at 20 MB" for the incremental path.

**Spike** (2026-12-16, `/tmp/stream-spike`, local workerd, summed RSS of
the workerd processes and their CPU ticks, as unit 0 measured). Today's
stamping of a 100 MB, 200-page synthetic image file: 1,510 MB above
baseline and 6.5 s CPU; today's buffered upload of it: 727 MB. An
incremental stamp that stores only the appended part: 83 MB and 1.5 s.
A streamed upload: about 160 MB at 50 and 100 MB, flat. AES-GCM costs
about 100 ms per 20 MB.

### Data flow

1. **Upload** (`POST /v1/files` multipart or URL; a create with an inline
   file or URL; a quote). The API Worker never holds the PDF whole. A
   streaming multipart reader (`src/server/read-upload-stream.ts`) hands
   the `file` part to the upload pipeline as a stream and buffers only the
   other fields (256 KB, as today); a URL is fetched through the same
   fetch guard as a stream (`safeFetchStream`). The pipeline
   (in `src/files/files-contract.ts`, see Execution) counts bytes (past 100 MB:
   `file_too_large`), hashes them (SHA-256 with `node:crypto`, which the
   API Worker has through `nodejs_compat`), keeps a copy only while it is
   at most 15 MB, and feeds two consumers in lockstep, so neither branch
   can buffer ahead of the other: the vault's `/documents/seal` (64 KB
   AES-GCM chunks, the same associated data) into R2, and the pdf
   Worker's new `/survey` route. R2 takes the sealed stream through
   `putStream`: one plain put if it ends within 8 MiB, else a multipart
   upload in 8 MiB parts. A quote runs the same pipeline without the
   vault and R2 branch.
2. **Survey** (pdf Worker, `src/pdf-worker/survey-pdf-stream.ts`). One
   pass over the stream: every top-level object, `xref` section,
   `trailer` and `startxref` is read where it starts. Dictionaries and
   object streams are kept (bounded); stream data is kept only for
   streams analysis can need (not images, font programs, metadata or
   attachments), up to 8 MiB a stream and 32 MiB in all, and the rest is
   skipped as it passes. At the end it builds the cross-reference view a
   viewer builds (the chain from the last `startxref`), checks that every
   entry points at the object it names, and walks the page tree in that
   view. From it, it writes the **skeleton**: a small, clean PDF of each
   page (boxes, `/Rotate`, its resources with images stubbed and font
   programs dropped, its content), which goes through today's
   `inspectPDF`, analysis copy and caps unchanged, so every hostile-PDF
   cap still applies to everything pdfjs and our interpreter read. The
   answer is either `incremental` (page count, any requested fields, and
   the skeleton bundle: a framed body of a JSON page map and the skeleton
   bytes), or `rewrite` with a reason, or a refusal (not a PDF, encrypted,
   too many pages, unprocessable).
3. **Stored layout.** For an `incremental` file the API stores the sealed
   original (kind `original`, under the file key, as today) and the
   sealed skeleton bundle (new kind `skeleton`, under the file key,
   object ID the file ID) at `files.skeleton_object_key` (migration
   `0007_streaming_pdf`). A `rewrite` file stores only the original, as
   today, and has no skeleton.
4. **Create on an incremental file.** The API opens only the skeleton
   bundle (small) and sends it to the pdf Worker's `/skeleton/fields` and
   `/skeleton/stamp`. The caller's 100 MB original is never read at
   create. The stamp route rebuilds the analysis from the skeleton,
   chooses corners, and returns the **tail**: the bytes to append to the
   original (new objects, page overrides, a new page tree and catalog,
   and one cross-reference section with `/Prev`). The tail carries each
   caller page's content in a wrapper form (Security analysis, item 4),
   at most 12 MiB of it in all, and is capped at 16 MiB. The API seals the tail (kind `stamped`, under the request key, at
   `requests.stamped_object_key`, as today) and sets
   `requests.stamped_layout = 'incremental'`.
5. **Download** (`pdf_url` and the 5-minute link, files Worker).
   `pdf_resolve` and `files_resolve_download` now also return the
   request's `stamped_layout` and its file's object key, ID and wrapped
   key. For `incremental` the files Worker streams the original opened
   through the vault, then the tail opened through the vault; R2 objects
   are read as streams (`getStream`), so a 100 MB download holds no more
   than a chunk. The signed link still names the tail's object key, and
   every revocation check is unchanged. The signer receives the original
   bytes followed by the tail, which is a valid PDF.
6. **Fallback.** A `rewrite` verdict at most 15 MB goes through today's
   path on the kept copy: `/inspect` or `/fields`, and at create
   `/stamp` (full rewrite, `stamped_layout = 'whole'`). Over 15 MB it is
   refused. Files stored before this revision have no skeleton and take
   the same path (all are at most 10 MB).

**What the API returns.** `sha256` and `size` of a file are those of the
caller's original, computed by the API while streaming, as before. No API
response carries a hash of the stamped document, so nothing there
changes. The page count is the pdf Worker's, bounded to 1 to 30 as now.

### Caps, fallback and refusal

| Case | At most 15 MB | Over 15 MB, at most 100 MB | Over 100 MB |
|---|---|---|---|
| Clean (survey says incremental) | incremental | incremental | `file_too_large` |
| Survey says rewrite (reasons below) | full rewrite (today) | `pdf_rewrite_too_large` (new) | `file_too_large` |
| Encrypted (`/Encrypt` in any trailer) | `pdf_encrypted` | `pdf_encrypted` | `file_too_large` |
| Not a PDF, more than 30 pages, refused by a cap | as today | as today | `file_too_large` |

The page cap stays 30 (it is priced); it is not part of the decision.
Rewrite reasons, each logged by the pdf Worker with its code:

- **Active content**, anywhere in the file, any revision, reachable or
  not, in any dictionary or object stream: a name `/JavaScript`, `/JS`,
  `/OpenAction`, `/AA`, `/Launch`, `/SubmitForm`, `/ImportData`, `/GoToR`,
  `/GoToE`, `/Rendition`, `/Movie`, `/Sound`, `/RichMedia`,
  `/EmbeddedFile`, `/EmbeddedFiles`, `/FileAttachment`, `/XFA`,
  `/Collection`, `/PS` (PostScript XObject), `/Ref` (reference XObject),
  `/OPI`; a stream dictionary with `/F`, `/FFilter` or `/FDecodeParms`
  (external data). Names are compared after `#xx` decoding.
- **Signatures**: `/ByteRange`, `/Perms`, `/Sig`. The signed revision would
  stay in the file under an unsigned one.
- **Broken or unusual structure**: the header not at byte 0; any
  `xref` entry whose offset does not hold the object it names, a stream
  whose data is not followed by `endstream`, or an indirect `/Length`
  that disagrees with it; text between objects that is not a comment;
  `startxref` not in the last 1,024 bytes, or not at a section we read;
  a loop or more than 32 sections in the `/Prev` chain; a hybrid file
  (`/XRefStm`); an object or cross-reference stream with a filter other
  than Flate (with PNG predictors); an object stream entry whose number
  does not match; a page tree loop or more than 32 levels; a page that
  is also a catalog; `/UserUnit` other than 1; any cross-reference
  key or unresolved reference that the fail-closed rules under Security
  analysis refuse.
- **Content the stamp cannot safely follow** (`content_unbalanced`): a
  page after which pdf.js, reading the stamped page itself, would not
  draw the stamp where we draw it with at most 24 pushed states, or which
  pdf.js cannot be shown to read to its end (Security analysis, item 4;
  Acrobat's nesting limit is 28). Since verify-25 this is pdf.js's own
  operator list, not our count. The full rewrite refuses such a page at
  upload (`ERR_PDF_UNPROCESSABLE`).
- **Too large to survey**: past any survey cap (500,000 objects, 1 MiB
  for one object, 16 MiB of dictionaries and object streams, 32 MiB of
  kept stream data, 8 MiB for one kept stream, 4 MiB for one decoded
  object stream, 16 MB of decoded cross-reference data, 15 MB of
  skeleton, 12 MiB of page content and inlined page resources for the
  tail's wrapper forms, 1 MiB of content a page, forms and tiling cells
  drawn included, for pdf.js's operator list, and 1.5 million operators
  in the probe, 500,000 held at once), or a
  stream the skeleton needs that was not kept.

A URI link annotation, an AcroForm without scripts, comments and other
annotations are not rewrite reasons: as in the full rewrite, the signer's
page has no annotations or form, since the page and catalog are replaced.

### Incremental stamp (the tail)

- New objects are drawn with pdf-lib in a scratch document whose object
  numbers start at the original's next free number, with the same
  drawing code as the full rewrite (`stamp-sheets.ts`,
  `stamp-corner.ts`): the cover sheet, the appended signature page, the
  return sheet, and per caller page one form XObject (`PfpStamp`) holding
  the tag white-out, the test watermark and the stamp, drawn in
  displayed space and placed with the inverse of the page's frame
  matrix.
- Each caller page is overridden in the tail under its own object number
  and generation: `/Type /Page`, `/Parent` our page tree, its resolved
  `/MediaBox`, `/CropBox` and `/Rotate`, `/Group` if present, resources
  of two names only (`/PfpPage` and `/PfpStamp`), and `/Contents` one new
  stream: `q`, the 96% shrink `cm` when no corner is free, `q` repeated S
  times, `/PfpPage Do`, `Q` repeated S + 1 times, then the stamp's
  `q ... /PfpStamp Do Q`. `/PfpPage` is a new form XObject holding the
  caller's page content (since verify-24; Security analysis, item 4):
  `/BBox` the visible area (the CropBox clipped to the MediaBox, as the
  full rewrite), `/Matrix` identity, `/Resources` the page's effective
  (inherited) resources written back as the survey read them (the
  caller's objects by reference), and as stream the page's one content
  stream as sent, its `/Filter` and `/DecodeParms` copied, or, for a page
  of several streams, their decoded join (a line feed between, as the
  full rewrite joins them) compressed with Flate at level 1. S is the
  number of states pdf.js pops past the form, read from pdf.js's own
  operator list (Security analysis, item 4). Every other page
  key (`/Annots`, `/AA`, `/Thumb`, `/B`, `/AF`, `/Metadata`,
  `/PieceInfo` and the rest) is gone.
- The catalog is `<< /Type /Catalog /Pages ... >>` and nothing else, and
  it is written under the object number of every `/Root` named in any
  trailer of the original, so a viewer that falls back to scanning the
  file still finds only it. The trailer names that catalog, `/Prev` the
  original's last section, `/Size`, and the original `/ID`; there is no
  `/Info`. The section is an xref table if the original's last one is,
  else an xref stream.
- The unbranded page is the caller's content untouched, by reference.

### Security analysis

Preserved as they are: all analysis of caller bytes runs in `pfp-pdf`
(no route, no bindings, `fetch` disabled, no `nodejs_compat`); the API
parses no PDF (the survey, skeleton and tail writer are pdf Worker
modules, and dependency-cruiser keeps them out of API code); the API
computes `sha256` and `size` itself and runs `checkFieldsAnswer` on every
fields answer, from `/fields`, `/survey` and `/skeleton/fields` alike; the
vault's chunking and associated data are unchanged; every inspectPDF cap
(content, strings, font codes, Type3, object streams, memory) applies to
the skeleton, which is all pdfjs and our corner interpreter read.

What changes, and why it is acceptable:

1. **The caller's bytes are delivered as they were uploaded**, with our
   tail after them. Objects we unlink (annotations, form fields,
   bookmarks, the old catalog and page tree, prior revisions, the
   document information dictionary and XMP metadata) stay in the file,
   and conforming viewers ignore them (the spike checked Chrome, pdf.js
   and poppler). Anything that executes (the active-content list) sends
   the file to the full rewrite, which drops it, or is refused, so the
   file a signer gets never carries scripts, actions, attachments, XFA or
   external data, reachable or not. What remains are inert leftovers of
   the caller's own document: comments, unfilled or filled form values,
   text removed in a later revision. Today's rewrite strips them;
   incremental delivery does not. Open question I below.
2. **A second parser reads caller bytes**: the survey. It runs in the pdf
   Worker under the same isolation, with its own caps (above) and no
   recursion past 64 levels. It decides only structure; the page text
   and drawing still go through the hardened path, on the skeleton.
3. **Parser differential.** Viewers render the caller's objects as they
   parse them from the original bytes, not from our skeleton. The survey
   follows the same cross-reference view a viewer does and refuses any
   file where that view is ambiguous (every entry checked against the
   object at its offset, lengths checked against `endstream`, hybrid
   files and junk between objects refused), so what we analyzed is what
   the viewer draws. Where a viewer would still repair the file, it finds
   our catalog under every old root number.
   Since verify-23 the survey and skeleton fail closed by structure, not
   by a list of known quirks:
   - **One role per object.** The skeleton walk gives every dict, array
     and stream it reaches exactly one role (catalog, page tree, page,
     content, resources, font, glyph map, glyph, XObject map, XObject,
     graphics state, soft mask, mask group, pattern, shading, or plain
     value; `assign-skeleton-roles.ts`). A child's role comes from its
     parent's role and key alone, never from the object's own `/Type` or
     `/Subtype`. An object reached in two roles, a container included (a
     dict that is both an `/XObject` map and a `/CharProcs`), goes to the
     rewrite (`too_complex`); so does a value whose shape its role does
     not take (a `/Font` map that is an array, an XObject that is not a
     stream, or one whose `/Subtype` is neither `/Form` nor `/Image`).
     Only an object in the XObject role whose own `/Subtype` is `/Image`
     is stubbed, so nothing stubbed or dropped is drawn some other way.
   - **Strict cross-reference keys.** `/Size` is required in every
     section, as a direct non-negative integer that every row of the
     section is under and no older section's `/Size` exceeds; `/Prev`, if
     present, is a direct non-negative integer; `/Index`, if present, a
     direct flat array of non-negative integer pairs, no number listed
     twice; `/W` three direct widths up to 8, the second not 0;
     `/DecodeParms` a direct dict of one 8-bit colour whose PNG
     `/Columns` equal the row width; every `/Root` a reference, the
     newest trailer's present; `/XRefStm` in any form is a hybrid file.
     Anything else is `broken_structure`, never a default.
   - **No silent nulls.** A reference the walk needs must resolve in the
     view, to an object of the generation it names that is not itself a
     reference (pdf.js follows one reference, not two); otherwise the
     file goes to the rewrite, never to a skeleton holding `null`.
   - **Side content.** Tiling pattern cells and soft mask groups, which
     viewers draw in their own graphics state, are walked into the
     skeleton with the resources they reach, kept whole by the survey (8
     MiB a stream) or the file goes to the rewrite, and decoded under
     page content's caps: 4 MiB each and 16 MiB in all, Flate only. Since
     verify-24 (V24-3) so is every form and Type 3 glyph first reached
     through a pattern's or soft mask's resources, which page-content
     analysis does not measure. Shadings are walked as plain values.
   - **What is not walked.** `/ColorSpace`, `/Properties` and
     `/ProcSet` resources, and the non-drawing keys of fonts, forms and
     graphics states (functions, halftones, transfer functions, form
     `/Group` and `/OC`, image masks). None is drawn as content; they
     reach the signer's viewer as the caller sent them, as the full
     rewrite copies them by allowlist.
4. **The caller's content runs in a form; the stamp does not.** Since
   verify-24 the tail wraps each caller page's content in a form XObject
   (`/PfpPage`, built from the skeleton's copy of the content streams,
   `read-form-content.ts`) and draws the stamp after it in the page's own
   content, which is ours alone. Verify-21 to verify-24 found three
   rounds of caller content leaking state into a stamp drawn after it on
   the same page: unbalanced `q`/`Q`, then strings, inline images,
   arrays and dictionaries left open at the end (which swallowed our
   operators), then marked and optional content left open (PDFium hid
   the stamp). A form ends all of them at its end, per ISO 32000-1, 8.10:
   its content is a separate stream, so no token, string, inline image,
   array or dictionary continues past it, and viewers end the text
   object, marked content and graphics states it leaves open. So the
   guard no longer counts `BT`/`ET`, depth at the end, or marked content.
   Checked in pdf.js 6.5.438, PDFium (pypdfium2) and poppler 24.02 on
   every verify-24 probe and on the 15 real-shaped incremental files
   (Execution, "Verify-24 fixes").
   One gap remains, in pdf.js alone: it closes the `q` a form leaves
   open, but sends each surplus `Q` to its canvas, where it pops states
   saved outside the form (the full rewrite had the same gap). So the
   tail pushes S states per page, all holding the page's own state (and
   the shrink), before the form, and restores S + 1 after it.
   Since verify-25, S is not predicted by a lexer of ours. Four rounds
   (verify-21 to verify-25) found our reading of the caller's content
   disagreeing with pdf.js's (inline image ends, repeated forms and
   glyphs, a bare `ID`), each a stamp lost in pdf.js. Now pdf.js itself
   reads the stamped page (`check-stamp-order.ts`, `build-stamp-probe.ts`),
   at upload, on both paths, where the verdict is made:
   - **The probe.** For each page of the skeleton (incremental) or the
     original (rewrite), a PDF page with our scaffold: `q`, 24 more `q`,
     the caller's content in a `/PfpPage` form (decoded, as the tail and
     the rewrite carry it), 25 `Q`, then where the stamp goes a marker
     (a transform and a line width of random value). The resources are
     the document's own objects, copied under the skeleton's role schema
     (`assign-skeleton-roles.ts`), so a key is dropped only by the role
     it has, never by its name: a resource map keeps every entry, a font
     loses `/FontDescriptor`, `/ToUnicode` and `/CIDToGIDMap` and a
     stream `/Encoding` becomes `/Identity-H` (glyph shapes and codes
     move no graphics state; without a descriptor pdf.js does not alias
     two fonts by a hash that `/ToUnicode` was part of, V26-1). A font
     other than Type 3 also loses `/Widths`, an `/Encoding` dict,
     `/FontMatrix` and `/FontBBox`, and every font loses `/W`, `/W2` and
     `/DW2`: pdf.js reads each again for every font dictionary that names
     it, even when many fonts share one array, and none chooses an
     operator (V30-1: 199 fonts sharing one `/Differences` of 20,000
     names, 88 KB, held pdf.js past 128 MB). A Type 3 font keeps its
     encoding (it chooses the glyph each code runs), widths, matrix and
     box, and the execution graph charges their lengths per font. Every
     data stream (font programs, CMaps, colour profiles, functions,
     shading data) keeps its dictionary and gets no bytes. Every image
     XObject, image masks and images with a soft mask or mask included,
     becomes one shared empty form that ends with the sentinel (its soft
     mask, mask and optional content add only balanced saves and marked
     content), and pdf.js is told `maxImageSize` 0, so it reads no image
     data: a Type 3 glyph is built with errors not ignored, and an image
     there threw and emptied the glyph (V30-2: Chrome's "Save as PDF" and
     LibreOffice draw a colour emoji as a Type 3 glyph that draws an
     image, so a letter with an emoji was refused), while a form runs.
     Inline images are the caller's bytes: pdf.js drops one before its
     data when width times height is above 0, so the charge refuses any
     inline image dictionary pdf.js could read past that (a width or
     height that is not a plain number of at least 1, a reference, a
     token it cannot follow) or that names an image codec (DCT, JPX,
     JBIG2), from the first `BI` of a stream on
     (`find-decodable-image.ts`; V31-1: at `maxImageSize` 1, a 4 KB
     inline JPEG declared 1 x 1 took 490 MB, and at 0 an image mask with
     a negative width still read 256 MB of Flate). Every stream pdf.js runs in
     the page's stack (the page content, forms, soft mask groups, Type 3
     glyph procedures, tiling pattern cells) gets a sentinel line width
     of another random value appended. After the caller's pages the
     probe has cell pages whose forms select every tiling cell node of
     the execution graph (below) once, under resources that name it, so
     pdf.js builds it with the resources it runs with in a viewer (a
     cell's own merged over its selector's, `merge-pattern-resources.ts`).
     The cells are packed so each cell page stays under the 1 MiB page
     cap (V28-4); a cell whose content names no resource is one node and
     is selected once however many pages name it. Which cells pdf.js
     builds in a page's flow depends on the colour space selected before
     `scn`, which the probe cannot always reproduce (the skeleton keeps
     no colour spaces, and an emptied function or profile changes how one
     parses; V27-1), so every cell is built and walked from those pages
     whether or not the flow selects it.
   - **The execution graph** (`build-execution-graph.ts`, since
     verify-28). Rounds 21 to 28 kept finding that separate walks of
     where content runs (the cost charge, the cell search, the Type 3
     context rule, the cell page) disagreed: the charge never entered
     soft mask groups, so their resources were no font context (V28-1)
     and their rebuilds went uncharged (V28-2). Now one traversal of the
     probe builds a graph, and every rule reads it. Its nodes are the
     streams pdf.js 6.5.438 runs, each with the resources it runs them
     with: page content (the page's), forms drawn by `Do` (their own or
     the caller's), soft mask groups run by `gs` (their own or the
     caller's; pdf.js does not cache a state with `/SMask`, so each `gs`
     builds the group again), tiling cells selected by `scn` or `SCN`
     whatever colour space named the pattern (their own merged over the
     selector's, built once per operator list that selects them), and
     Type 3 glyph procedures (once per document per font, with the font's
     own resources or each context that names the font). Its edges are
     those draws, with multiplicity: a `Do` or `gs` whose operand is a
     plain name token right before it (only whitespace between) runs the
     form or group of that name, the name decoded as pdf.js decodes `#xx`
     escapes (V29-3: LibreOffice gives every page and form one resources
     dict, and counted edges made two transparency groups that each draw
     an image a cycle pdf.js never runs, so an offer letter with a faded
     logo was refused on both paths); any other `Do` or `gs` (glued to
     other bytes, after a comment, number or bracket, or from an inline
     image on) may take an operand pdf.js left over from an earlier
     operator, so it may run any form or group its resources name. A
     stream that may select a pattern builds every cell its resources
     name, and a context that names a font loads its glyphs. Content with
     no solidus names no resource (pdf.js's lexer makes names only from
     `/`), so it is one node in every context, with no edges. A resource
     map is read once however many contexts share it (V28-3), but its
     entries count against the entry cap each time a context reads it, so
     the cap bounds every node's edges in all (V29-5). The graph is
     refused as `too_complex` past 8,192 nodes or 262,144 listed entries;
     past 200 distinct fonts of any type that one page may set (through
     everything it may run) or 1,000 in all (V29-2: pdf.js translates
     and keeps each font it sets for the whole document, about 20 KB of
     heap each with its program emptied, and 10,000 Type 1 fonts on a
     page took the survey past 128 MB; the real-shaped files reach 4);
     past 262,144 listed entries counting, per distinct font, the length
     of its encoding's `/Differences`, its `/Widths`, `/W`, `/W2`,
     `/DW2`, `/FontMatrix`, `/FontBBox` and its descriptor's `/FontBBox`,
     and its descendant's (V30-1: pdf.js builds a map, or copies the
     array, for each font dictionary; on the probe only Type 3 fonts keep
     them, on the analysis copy every font does, and real files have at
     most a few hundred a font); and when a stream may select a tiling cell pdf.js 6.5.438 builds and
     then rejects (`getTilingPatternIR`: a `/BBox` that is not four
     numbers enclosing an area, an `/XStep` or `/YStep` that is not a
     number, a `/PaintType` or `/TilingType` that is not an integer) or
     that its map names other than by reference (V29-1: pdf.js keeps no
     such cell, so it builds it again at every `scn` and then draws
     nothing for it; a 900 KiB cell selected 1,000 times took 175 s).
     On the analysis copy the same caps refuse the file at upload. The
     charge, the context rule and the cell pages all come from the
     graph, so a new kind of edge reaches every rule at once.
   - **The walk.** pdf.js's `getOperatorList` for each page (with
     `page.cleanup()` after it), and the glyph lists of each Type 3 font
     the page sets (by `setFont` or by a graphics state's `/Font`, V26-2;
     a Type 0 font with a Type 3 descendant included) and each tiling
     pattern's list (each distinct list once, however often pdf.js names
     its cached copy, V27-3), walked as
     pdf.js 6.5.438's canvas (`CanvasGraphics`) executes them: `save`
     pushes the transform, `restore` pops it and does nothing on an empty
     stack, `transform` multiplies, `paintFormXObjectBegin` saves and
     applies the form matrix, `paintFormXObjectEnd` restores,
     `beginGroup` saves and `endGroup` restores. S is how far below its
     form's own save the caller's content went. Pops inside a plain form
     nested in it count the same (the canvas pops state and context
     together). Inside a transparency or soft mask group, a Type 3
     glyph (run between a save and a restore of the canvas's own) or a
     pattern cell, a pop past its edge fails the page: there the canvas
     swaps contexts or keeps context saves of its own, which is not
     modelled. The skeleton drops a form's `/Group`, so on the
     incremental path every nested form is held to that rule; on the
     rewrite path, with the original's `/Group`, plain forms count.
   - **What fails a page.** S over 24; `beginInlineImage` or
     `beginImageData` anywhere (the canvas throws "Should not call ...",
     ending the render before the stamp; V25-4); annotations; a form,
     glyph or cell that does not end with the sentinel (pdf.js stopped
     reading it, for example at a resource the skeleton dropped, so its
     later restores went unseen; also content that ends inside a string
     or an inline image, which takes the sentinel in); a marker that is
     not seen exactly once, outside the caller's form (the transform need
     not be checked: our restores bring back the one our first `q` saved
     unless the caller pops past it, which is past 24; V27-5); tiling
     cells nested more than 4 deep (`too_complex`); and a Type 3 font
     without `/Resources` whose glyph procedures name any resource (a `/`
     anywhere in them) and that is found with two sets of resources in
     the execution graph (a page's, a form's, a soft mask group's, a
     glyph's, or a cell's merged set; V27-2, V28-1): pdf.js builds such a
     font's glyph lists once per document with the resources of whichever
     page loads it first, and a viewer loads pages in the order a reader
     shows them, so no probe order checks every list a viewer could
     build. Failing sends an incremental file to the rewrite and
     refuses a rewrite file at upload (`/inspect`, `/fields`).
     `/fields` returns the pushes, the API validates them (0 to 24, one
     a page) and hands them to `/stamp`, so the check runs once at
     upload and once at create.
   - **Fidelity.** pdf.js's evaluator builds the caller's operators with
     a state stack of its own per form, so the list does not depend on
     the pushes around it: S read from the probe (24 pushes) is the S
     the stamped page needs. With no `/OCProperties` in our catalog
     pdf.js shows all optional content, so a form's `/OC`, which the
     skeleton drops, changes nothing there. What the probe drops (font
     programs, image data, the skeleton's unwalked colour spaces and
     functions) moves no graphics state; where it makes pdf.js stop
     reading a stream early, the sentinel is missing and the page fails.
     What it changes about which cells pdf.js builds is covered by the
     cell page. Of the caches pdf.js 6.5.438 keeps for a whole document
     (read in its evaluator: `fontCache`, `globalColorSpaceCache`,
     `globalImageCache`, the function cache), only a Type 3 font's glyph
     lists hold operators whose build depends on the context that first
     loads them; colour spaces cached by reference change colours only
     (pattern selection is parsed from a name, per operator list), and
     forms, cells and shadings are built again in each operator list.
     The font rule above covers the one that matters.
   - **Cost.** pdf.js now reads the caller's content as sent, not the
     analysis copy. Its work is bounded before it runs: the probe's
     content is charged by `measure-content-streams.ts` (every `Do` from
     the first inline image on counts, as on the copy), with the page cap
     lowered to 1 MiB a page, tiling cells included, because pdf.js
     keeps about 540 bytes of heap per operator: a page of 3.9 MiB of
     short path operators held 157 MB, past the Worker's 128 MB. Its
     operators are counted as pdf.js would read them (numbers free, each
     known operator 1, other runs and everything after an inline image
     by bytes), and the probe is refused past 1.5 million in all (about
     2.5 s of pdf.js a million) or 500,000 held at once (the largest
     page plus twice the glyph procedures, which pdf.js keeps for the
     document). Such a file goes to the rewrite (and is refused there) as
     `too_complex`. Real pages measured 2 to 520 KB; the dense 30-page
     file counts 839,000 operators. Emptied shading data leaves pdf.js
     nothing to parse at `sh`. The charge is taken over the execution
     graph: each node once per run, each `Do` or `gs` as the form or
     soft mask group its plain name operand names, or, for one whose
     operand is not a plain name, the costliest in reach, times the
     operators counted, each
     tiling cell inside the charge of each stream whose content may
     select it (`scn` or `SCN` anywhere in it), so a form's draws
     multiply its cells and a group's (V27-3, V28-2), and each glyph
     procedure once at its costliest context. Runs (the product of the
     multiplicities) are capped at 60,000 a page and 300,000 in all,
     nesting at 64 streams and 4 cells on any path, and a cycle is
     refused, except a stream naming itself, which pdf.js does not run
     inside itself (a circular reference). Our walk of pdf.js's lists is
     capped at 3 million operators besides.
   - **Accepted residual risk.** The probe is pdf.js reading a copy of
     the caller's content, not the signer's file. Every rule takes its
     inputs from one traversal, the execution graph, which covers the
     places pdf.js 6.5.438 runs content in a page's graphics state stack:
     page content, forms, soft mask groups, tiling pattern cells and
     Type 3 glyph procedures, with the resources each runs with. V28-1
     was a traversal that missed one of those places, not a cache or a
     data stream; a pdf.js upgrade must check that list against the new
     evaluator (a new operator that runs a stream, or a new way to name
     resources) and rerun the verify-25 to verify-28 probes. Beyond the
     list, what stays unsimulated is pdf.js behaviour that depends on
     context the probe does not carry: the bytes of data streams (fonts,
     images, functions, colour profiles, CMaps), the colour spaces the
     skeleton drops, and the order in which a viewer loads pages. The
     rules close those by refusing the constructs (unselected cells are
     built anyway, context-bound glyphs and deep nests are refused)
     rather than by simulating pdf.js more closely. What is left is a
     data stream's bytes or a per-document cache changing which
     operators pdf.js emits for content it has already read. One such
     cache is known in 6.5.438 (V29-5): a Type 3 font's glyph lists are
     built once per document with the ancestor chain (`seenRefs`) of the
     stream that loads the font first, for a font with resources of its
     own too, so a glyph that draws the form that first loads its font is
     cut there and nowhere else. The glyph evaluator does not ignore
     errors, so a cut empties the whole glyph, never part of it: a viewer
     draws less, never pops, and the probe, missing the glyph's sentinel,
     refuses the file. A form that draws itself is refused the same way,
     by the walk rather than the charge: pdf.js adds the form's begin
     before the circular reference stops it, so the frame has no end.
     Another found later is a correctness risk (a stamp pdf.js does not
     draw goes to `requires_action` at intake), not a disclosure. The
     same all or nothing rule refuses a Type 3 glyph that draws any inline
     image (the probe cannot replace inline image bytes without reading
     the content differently from pdf.js, and any `maxImageSize` above 0
     lets pdf.js decode inline images it does not charge, V31-1): TeX
     bitmap fonts written by dvips are refused on both paths. Image
     XObjects in glyphs, as Chrome and LibreOffice write colour emoji,
     are not affected (V30-2). The inline image rule (V31-1) refuses an
     inline image only for what can make pdf.js with `maxImageSize` 0
     decode it (a width or height that is not a plain number of at least
     1, a reference, a dictionary it cannot follow); its filters do not
     matter, so ReportLab's inline JPEGs are stamped (V32-1). It reads
     the dictionaries pdf.js reads: it walks the content in step with
     pdf.js's lexer and skips each image's data to where pdf.js's end
     finders resume (a byte for byte port of `makeInlineImage`'s four
     finders, including the default finder's second lexer), so a "BI"
     inside image data is not read (V32-2). Where it cannot be sure to
     stay in step (a "BI" inside a longer run of regular bytes, an `ID`
     not followed by whitespace, a dictionary whose first key is no
     name, a lexer error in the default finder's check, a JPEG walk that
     would not end, the work budget spent), it falls back, from a place
     pdf.js cannot resume before, to reading every "BI" byte pair as a
     dictionary, as in verify-31; only there can image data or text
     still refuse a page by chance. On ReportLab `drawInlineImage`
     pages and on random ASCII85 and Flate data from 4 KB to 1 MB the
     measured false refusal rate is 0 (5,460 pages, against 0.2 to 88
     percent before); a differential run against pdf.js on 14,300
     generated hostile pages found no image pdf.js decodes that the
     rule lets through. A pdf.js upgrade must diff `makeInlineImage`,
     its finders and `Lexer` against `find-inline-image-end.ts`.
   A pushed state too many costs only a `q`/`Q` pair; one too few would
   misplace the stamp in pdf.js, a correctness risk (a misplaced QR goes
   to `requires_action` at intake), not a disclosure.
   What can still reach the stamp from outside the form, and why it
   cannot hide it: the page's `/Group` is kept (it sets how the page is
   blended, and our stamp is drawn last, opaque, in it; knockout and a
   CMYK blending space were probed); `/Annots` (and any `/AP` drawn over
   the content) are not in the override; `/UserUnit` other than 1 is a
   rewrite reason and is not written; the tail's catalog has no
   `/OCProperties`, so a caller's default configuration (`/D /OFF`,
   `/BaseState /OFF`) is not in force, and the stamp uses no optional
   content itself (no `/OC` on its form, no marked content in our page
   content). Optional content inside the caller's form is evaluated as
   before, by each viewer's defaults with no configuration.
5. **Fonts and images** reach the viewer as the caller sent them, as
   they do today (the full rewrite also copies them by allowlist without
   re-encoding). No change in exposure.
6. **Signatures**: a signed file goes to the rewrite, so no signed
   revision sits under an unsigned one in what we deliver.

### CPU and memory targets, and how they are tested

`scripts/measure-pdf-memory.mjs` runs against the local stack (`pnpm
dev`: api, vault and pdf Workers in one workerd session, the files
Worker in another, local R2), starting it if nothing answers. It sends a
generated 20 MB and 100 MB, 30-page synthetic image PDF through the
public API (`POST /v1/files`, a create on that file, a download of
`pdf_url`) and samples the summed RSS and CPU ticks of the workerd
processes, as the spike did, after an unreported 5 MB warm-up run. Not
part of `pnpm test` (it takes about a minute and needs wrangler); run it
with `pnpm measure:pdf`.
Targets (summed over all Workers, above a warmed baseline):

| Step at 100 MB | Today (spike) | Target |
|---|---|---|
| Upload: stream, hash, seal, store, survey | 727 MB (upload alone, no inspect) | at most 160 MB, and within 25% of the 20 MB run |
| Create: fields, stamp, seal and store the tail | 1,510 MB, 6.5 s CPU | at most 64 MB and 1 s CPU |
| Download: original then tail | not measured | at most 160 MB, and within 25% of the 20 MB run |

In `pnpm test`, a breakage alarm (`files-routes.test.ts`, "seals and
stores a 40 MB upload while it is still arriving") streams a 40 MB
multipart body into `POST /v1/files` and fails unless the first sealed
bytes reach the object store before the last byte of the body is read,
so a change that buffers the whole upload again goes red (checked by
mutation). A heap-size alarm was tried first and dropped: garbage from
the streamed chunks made it measure the collector, not the code.

### Tests

- `survey-pdf-stream.test.ts`: a clean file surveys `incremental` with
  the right page count; each active-content name (also `#xx`-escaped and
  inside an object stream), external stream data, a signature, a broken
  xref offset, a wrong indirect `/Length`, junk between objects and a
  hybrid file each survey `rewrite`; an encrypted file
  is `pdf_encrypted`. Alarms on a file with scripts reaching the
  incremental path, and on a broken file whose objects we would misread.
- `stamp-pdf.test.ts` (existing, run against the new stamper too): the
  unbalanced q/Q pages, first-free-corner and 96% shrink, watermark,
  unbranded content kept, QR codes decode; and the stamped file of a
  hostile-free original opens in pdf.js with our page count, while the
  original's annotations and catalog entries are not reachable.
- `files-routes.test.ts`: a 16 MB file with a script is refused with
  `pdf_rewrite_too_large` and nothing is stored; a 2 MB one with a script
  is accepted through the rewrite; an upload streams and stores the same
  `sha256` and `size` as the bytes; a multipart body with fields after
  the file still validates them.
- `files-worker` route test: an incremental request's `pdf_url` serves the
  original followed by the tail, which pdf.js opens; every old-door case
  still holds.
- `delete_data` removes the skeleton object too.
- The upload memory alarm above.

### Migration and generators

Migration `0007_streaming_pdf` (numbered after PR 8's `0006_prototype_loop`, verify-21 V21-9) with its down file: `files.skeleton_object_key`
(text, null, internal), `requests.stamped_layout` (text, not null, default
`whole`, check `whole` or `incremental`). `generateFile` and
`generateRequest` set both (a skeleton key on generated documents half
the time; `whole` by default, with `generateRequestIncremental`), in the
same commit. `pdf_resolve`, `files_resolve_download`,
`request_delete_data` and `request_object_removed` change in
`signer-functions.sql` and `requests-functions.sql`. Vault document kind
`skeleton` added. No backfill: existing rows are `whole` with no skeleton.

### Conventions

No waiver expected. The survey reader uses plain functions and closures
(no class); errors use `createParamError`.

### Open questions for Rafael

- **I.** Inert leftovers (comments, form values, removed revisions) are
  delivered to the signer on the incremental path, where today they are
  stripped. Default: deliver, since it is the caller's own file sent to
  the caller's signer. Alternative: send any file with more than one
  revision, or with annotations, to the rewrite, which refuses such files
  over 15 MB.
- **II.** The 30-page cap stays. A 100 MB scan of 200 pages is still
  refused with `pdf_too_many_pages`.
- **IV.** (verify-25) pdf.js's operator list, which now decides where
  the stamp lands, holds about 540 bytes per operator, so a page whose
  content (forms and tiling cells drawn included) passes 1 MiB, or a
  file past 1.5 million operators in all (verify-26), is refused at upload on
  both paths (`ERR_PDF_UNPROCESSABLE`); before, such pages up to 4 MiB
  were accepted. So are pages whose content ends inside a string or an
  inline image, and pages pdf.js would not draw the stamp after (more
  than 24 surplus restores, a bare `ID`, a glyph or group popping past
  itself). Real files measured 2 to 520 KB a page. Default: keep these
  refusals. Alternative: accept such pages without the pdf.js check,
  stamping blind in pdf.js as before verify-25.

### Token estimate

600k: plan 40k, survey and skeleton 170k, tail writer 90k, API streaming
(multipart, fan-out, blobs, URL) 90k, files Worker, migration and SQL
50k, tests 90k, measurement 50k, verification fixes 20k.

### Execution (2026-12-16)

Built on branch `claude/streaming-pdf`. What differs from the design above:

- **The upload pipeline lives in `src/files/files-contract.ts`**, not in
  its own `store-upload-stream.ts`: dependency-cruiser's
  one-door-per-feature rule lets the requests feature reach files only
  through its contract. The lockstep fan-out is `src/files/fan-out-stream.ts`.
  When either consumer fails, the fan-out aborts the other, which would
  otherwise wait for it forever.
- **The survey does not resolve fields.** It answers the verdict, the
  page count and the bundle; fields always come from `/skeleton/fields`
  (or `/fields` for a whole file), so a multipart create whose fields
  follow its file needs no second pass over the upload.
- **The upload is stored before the Idempotency-Key is checked**, since
  the key's fingerprint needs the upload's hash. A replay, a reused key
  and any refusal before the work starts remove the stored objects
  (`runWithUpload`); work that starts owns them and removes them unless
  it commits. A multipart body whose fields are refused after the file
  removes them too.
- **The survey call's wall-time limit is 300 s** (other pdf Worker calls
  keep 60 s), since it spans the caller's transfer of up to 100 MB.
- **Survey hardening found in execution.** Names inside object streams
  are now checked against the active-content list (the first version
  checked only `/Encrypt` there; a test caught it). Added caps: 500,000
  PDF values in all (as inspectPDF caps pdf-lib's objects) and 1 MiB for
  one object even when the stream delivered more in one chunk, each a
  rewrite reason, so the files the memory-cap tests build go to the
  rewrite and are refused there as before. An object that no
  cross-reference section names, under a number the view resolves
  elsewhere (verify-08's shadowed content), is `broken_structure`, so
  pdf-lib and a viewer never read different definitions.
- **Font programs are no longer inflated at all on the incremental
  path**: the survey skips them and the skeleton drops them. Two
  files-routes cases that the inflate guard refused (70 MB of zeros in a
  `/FontFile2`, nested zlib starts in one) are now accepted at once; they
  cost our Workers nothing, and reach the signer's viewer as the caller
  sent them, as other font programs do.
- **The measurement runs through the public API on the local stack**
  instead of a separate measurement Worker, so it measures the real
  routes and service bindings.
- **No conventions waiver was needed.**

**Measured** (`pnpm measure:pdf`, 2026-12-16, local workerd; "step" is
how far the step raised the summed RSS from its own start, "peak" its
high point above the warmed baseline, which includes earlier steps since
workerd keeps memory it has grown into):

| Step | 20 MB: step / peak / CPU | 100 MB: step / peak / CPU | Today at 100 MB (spike) | Target at 100 MB |
|---|---|---|---|---|
| Upload | +118 / +116 MB / 1.24 s | +12 / +186 MB / 5.17 s | 727 MB, 3.3 s | at most 160 MB, within 25% of 20 MB |
| Create | +8 / +124 MB / 0.27 s | +1 / +178 MB / 0.26 s | 1,510 MB, 6.5 s | at most 64 MB and 1 s |
| Download | +50 / +174 MB / 0.93 s | +142 / +320 MB / 4.13 s | not measured | at most 160 MB, within 25% of 20 MB |

Reading: create, the step Rafael's decision targets, meets its target
by a wide margin (about 1 MB and 0.26 s against 1,510 MB and 6.5 s). The
upload is flat in what each upload adds (+118 MB for the first, +12 MB
for a 100 MB one after it) but its high point is 186 MB, 26 MB over the
target; the first large upload grows workerd by about 120 MB that it
keeps. The download is not flat: it adds about 1.4 MB per MB of file,
so something on the download path holds the file. The files Worker's
code only pipes R2's stream through the vault; the suspects are local
R2's `get` (miniflare's simulator) and the service binding to the vault
in the files session. Upload and download CPU (about 50 ms per MB) is
mostly outside our code: in process, the survey of 100 MB takes 77 ms,
the multipart reader 84 ms and SHA-256 79 ms; the rest is AES-GCM, the
service bindings and local R2. Open question III below.

**Open question III.** The download's memory grows with the file in
local workerd, and the upload peak is 26 MB over its target. Default:
ship, and measure both on a deployed preview (R2 and service bindings
behave differently from the simulator), with a follow-up if the
deployed download is not flat. Alternative: hold the merge until the
download path is profiled locally.

**Verify-21 fixes (2026-12-16).** Verification 21 failed the branch on
five majors and five minors; the fixes and their tests are listed in
`verify-21.md`, "Response". In short: the skeleton decides a stream's
role by the reference that reaches it, so only an XObject that says it
is an image is stubbed and any other stream the skeleton needs (a page's
content above all) must have been kept, else the file goes to the
rewrite; xref tables are read only as 20-byte rows, and a subsection
`1 N` with a free first row, object 0 in use or a number listed twice
goes to the rewrite; xref stream rows count against the 500,000-object
cap across the chain before any data is inflated, and a zero offset
width is refused; the byte queue and the multipart reader copy each byte
a bounded number of times whatever the chunk sizes; any multipart
refusal after the file part removes what was stored; `/Rotate` not a
multiple of 90 goes to the rewrite and others are written as 0 to 270;
words past 255 bytes are a parse refusal; the migration is `0007`.

**Measured again** (`pnpm measure:pdf`, 2026-12-16, after the fixes; the
script now splits RSS and CPU by wrangler session and repeats each step:
uploads and creates twice, downloads three times):

| Step | 20 MB: step MB per run / CPU s | 100 MB: step MB per run / CPU s | Session that grew |
|---|---|---|---|
| Upload | +122, +9 / 1.05, 1.47 | +0, +13 / 4.66, 5.76 | api, vault and pdf |
| Create | +6, +1 / 0.44, 0.41 | +1, +2 / 0.28, 0.43 | api, vault and pdf |
| Download | +39, +32, +18 / 0.92, 1.13, 1.11 | +108, +17, +29 / 5.23, 4.12, 5.63 | files (files Worker, its vault copy, local R2 reads) |

Peaks above the warmed baseline: upload 137 MB at 20 MB and 224 MB at
100 MB, the latter including the download growth of the 20 MB run
before it (workerd keeps memory it has grown into); download 222 and
343 MB. Create holds its target (at most 2 MB and 0.43 s at 100 MB).

**Reading of the download growth.** It is the local R2 simulator, not
our code. verify-21's diagnosis split the sessions and served 100 and
200 MB four ways in a separate two-Worker wrangler session: a generated
stream returned by a Worker grew workerd 4 MB; the same through a
service binding and an AES-GCM `TransformStream` (the vault's shape)
65 MB on its first large run and 0 after it, 7 MB at 200 MB; local R2's
`get(key).body` returned directly, with no code of ours on the path,
54 MB at 100 MB and 162 MB at 200 MB; local R2 through the binding and
the transform 38 MB, then 7, then 23 MB at 200 MB. So the size-scaling
part comes from miniflare's R2 `get`, which does not exist in
production, and repeats show a kept high-water mark rather than memory
held per download (here: +108, +17, +29 MB at 100 MB). The files
Worker's own code holds at most one chunk (`concatStreams` pulls one
read at a time). The process split cannot separate R2 from our Workers
further, since the simulator runs inside the same workerd.

**Follow-up (open question III's default).** Measure upload and download
on a deployed preview, where R2 is the real service: the files and pdf
Workers' isolates through Workers observability (memory and CPU per
invocation), each step run at least twice, with a follow-up plan if the
deployed download is not flat in file size.

**Verify-23 fixes (2026-12-16).** Verification 23 failed the branch on
two majors (V23-1, V23-2) and three minors; the fixes are listed in
`verify-23.md`, "Response". The survey and skeleton now fail closed by
structure (Security analysis, item 3): one role per object, strict
cross-reference keys, no silent nulls, and pattern cells and soft mask
groups walked and charged. The upload is regrouped into 64 KB chunks
before the fan-out (`src/files/regroup-stream.ts`). Found while
measuring the fallback rate: a dropped stream (font program or image)
with an indirect `/Length` was compared without its end of line, so
every LibreOffice file and matplotlib file with images went to the
rewrite as `broken_structure`; the byte queue now reports the last two
bytes of dropped data.

**Verify-24 fixes (2026-12-16).** Verification 24 failed the branch on
two majors (V24-1, V24-2: caller content left open at its end, a string,
inline image or optional content, swallowed or hid the stamp) and four
minors; the fixes are listed in `verify-24.md`, "Response". The tail
now wraps each caller page's content in a form XObject and draws the
stamp after it (Security analysis, item 4), so the stamp guard no
longer models the caller's syntax; one count remains, for pdf.js's
surplus `Q`, made conservative. The full rewrite gained the same count,
since it had the same pdf.js gap. The survey also reads the skeleton's
text as create will (V24-4), charges forms and glyphs reached through
patterns and soft masks (V24-3), and finds `endstream` with a Horspool
search that no longer joins a marker's length at a time (V24-5).
`@napi-rs/canvas` 1.2.1, already installed as unpdf's peer, is now a
direct dev dependency: tests render pages with pdf.js's canvas, since
pdf.js's text layer keeps its own graphics state and does not show a
state its canvas leaks.

**Measured again** (`pnpm measure:pdf`, after the verify-24 fixes, 30
pages, the tail now carrying the caller's content in wrapper forms):
create at 100 MB +4 and +10 MB, 0.27 and 0.26 s CPU (target at most 64
MB and 1 s), tail 93 KB; at 20 MB +6 and +1 MB, 0.28 and 0.25 s. Upload
at 100 MB +0 and +30 MB, 3.74 and 4.15 s; download +89, +16 and +18 MB,
4.1 to 4.6 s, as before (open question III).

**Verify-25 fixes (2026-12-16).** Verification 25 failed the branch on
four majors (V25-1 to V25-4: our restore count below pdf.js's after an
inline image and for repeated forms and glyphs, the rewrite losing the
stamp past 24 pops, a quadratic count, a bare `ID` ending pdf.js's
render) and three minors; the fixes are listed in `verify-25.md`,
"Response". `count-surplus-restores.ts` is gone. pdf.js itself reads a
probe of each stamped page at upload, on both paths, and its operator
list, walked as its canvas executes it, decides the pushes or sends the
file to the rewrite or refuses it (Security analysis, item 4). The tail
cap charges inlined resources (V25-5); the join is deflated at level 1
(V25-6).

**Why this rule set.** The fewest rules that make pdf.js's own reading
pass: one count (depth below the caller's form, read from pdf.js), one
edge rule (no pop past a group, glyph or pattern cell, where pdf.js's
canvas is not a plain stack), the two operators its canvas throws on,
and one completeness check (the sentinel). No `q` push count of ours is
kept for PDFium or poppler: both end a form's states at its end
(verify-24), so the pushes serve pdf.js alone, and pdf.js now counts
them.

**Measured** (in process, Node `process.cpuUsage`): the survey of one
page of 3.9 MiB of path operators with no `Q` (V25-3's worst case, 150 s
before) 0.57 s, to the rewrite as `too_complex`; 1000 KiB of it, read
by pdf.js, 0.83 s and incremental. The dense 30-page file: survey 2.3
s (5.1 s before; pdf.js's check about 1.2 s of it). Create on V25-6's
adversarial file (30 pages of two Flate streams, 12 MiB joined): 2.3 and
2.6 s (3.3 and 3.9 s before; storing the join uncompressed measured the
same as level 1; the rest is the skeleton's inspection and text read).
`pnpm measure:pdf` at 100 MB: upload +10 and +22 MB, 3.60 and 3.45 s
CPU; create +1 and +5 MB, 0.24 and 0.21 s (target at most 64 MB and 1
s); download +98, +12 and +17 MB, 3.5 to 3.6 s (open question III). At
20 MB: upload +114 and +17 MB, 0.85 and 0.77 s; create +2 and +1 MB, 0.24
and 0.18 s.

Real-shaped files (the 15 incremental files of verify-23 and verify-24):
13 stay incremental and draw the stamp in pdf.js's canvas as before; the
spike's two stamped files with an unbalanced page inside a form
(`spike-out-unbalanced.current`, `.form`) now go to the rewrite (a nested
form popping past itself, which the skeleton cannot show is not a
group), where pdf.js's check on the original passes and the stamp is
drawn.

**Verify-26 fixes (2026-12-16).** Verification 26 failed the branch on
three majors (V26-1: the probe dropped keys by name, so a resource named
`/ToUnicode` or `/FontFile*` vanished there only; V26-2: Type 3 fonts set
by a graphics state were not walked; V26-3: pdf.js's work on the probe
unbounded, past a gigabyte from kilobyte uploads) and one minor (V26-4:
seven rules untested); the fixes are listed in `verify-26.md`,
"Response". The probe is copied by role with data streams emptied, fonts
lose their descriptor (closing a font-aliasing hole found on the way),
`setGState` fonts are walked, each page is cleaned up after its walk,
cells and glyphs are charged, and an operator budget sits in front of
pdf.js. The rewrite runs the check at `/inspect` and `/fields` only,
`/stamp` taking the pushes from `/fields` through the API.

**Measured** (child Node process, 128 MB of heap, CPU a survey): a 3.9
MiB tiling cell 0.58 s `too_complex`; 6 pages of 1000 KiB of path
operators 4.6 s incremental; 16 such pages 3.1 s `too_complex`; a 32 MiB
mesh shading 0.17 s incremental; peak resident 333 MB for all six alarm
probes (before: out of heap at the first; in process the mesh took +2909
MB, the 16 pages 634 MB of heap). Real-shaped files: 13 of 15 stay
incremental, the dense 30-page file 3.4 s. `pnpm measure:pdf` at 100 MB:
upload +8 and +35 MB, 3.79 and 3.77 s CPU; create +7 and +1 MB, 0.24 and
0.23 s; download +93, +17 and +20 MB, 3.8 to 4.4 s.

**Verify-27 fixes (2026-12-16).** Verification 27 failed the branch on
three majors (V27-1: a tiling cell selected through a named colour space,
which the probe does not keep, never ran there; V27-2: a Type 3 font
without resources was checked with only the first page's resources;
V27-3: nested cells and a cell inside a repeated form passed the budget)
and two minors (V27-4: a 1 s timing; V27-5: the marker transform and
count unpinned); the fixes are in `verify-27.md`, "Response". The probe
selects every tiling cell on a page of its own, context-bound Type 3
fonts and cells nested past 4 are refused on both paths, cells are
charged per selecting stream and each operator list is walked once.
Real-shaped files: 13 of 15 stay incremental, as before.

**Verify-28 fixes (2026-12-16).** Verification 28 failed the branch on
three majors (V28-1: a Type 3 font loaded in a soft mask group escaped
the context rule; V28-2: soft mask groups rebuilt per `gs` went
uncharged, a 1 KB upload past 128 MB; V28-3: the analysis copy copied a
shared resource map once per resources dict, 198 KB out of heap) and
three minors (V28-4: every cell use on one probe page; V28-5: the cell
search's paths unpinned; V28-6: the residual risk statement); the fixes
are in `verify-28.md`, "Response". The analysis copy copies each map
once (a separate commit, since main's rewrite has the same path). The
charge, the cell search, the context rule and the cell pages now read
one execution graph (Security analysis, item 4). Real-shaped files: 13
of 15 stay incremental; the dense 30-page files survey in 3.2 s.

**Verify-29 fixes (2026-12-16).** Verification 29 failed the branch on
three majors (V29-1: a tiling cell pdf.js builds and then rejects was
built again at every `scn`, 175 s of CPU for a small upload; V29-2:
fonts pdf.js keeps for the probe were not charged, 10,000 Type 1 fonts
past 128 MB; V29-3: counted `Do` edges made LibreOffice's shared
resources a false cycle, refusing a letter with a faded logo on both
paths) and two minors (V29-4: graphics state fonts and cell page packing
unpinned; V29-5: the plan's listing sentence, the `chargeDocument`
comment and the residual risk statement); the fixes are in
`verify-29.md`, "Response". The graph matches a `Do` or `gs` to its
plain name operand, caps distinct fonts a page and in all, and refuses a
cell pdf.js would not keep. Real-shaped files: 13 of 15 stay
incremental, the other two go to the rewrite and are stamped there, and
the two LibreOffice exports from verify-29 are stamped through the
rewrite (their `/OpenAction` sends them there); the dense 30-page files
survey in 2.3 to 2.7 s of wall time and about 2.8 to 3.6 s of CPU
(process CPU time, all threads; `dense-30` 3.4 to 3.6 s, the object
stream copy 2.8 to 3.0 s).

**Verify-30 fixes (2026-12-16).** Verification 30 failed the branch on
two majors (V30-1: fonts under the caps each read one shared
`/Differences` or `/Widths` again, so an 88 KB upload ran the survey and
the rewrite out of 128 MB; V30-2: the probe's `maxImageSize` 0 emptied
every Type 3 glyph that draws an image, refusing Chrome and LibreOffice
letters with an emoji); the fixes are in `verify-30.md`, "Response". The
probe leaves those arrays out of fonts other than Type 3 and the graph
charges what remains per font, on the probe and on the analysis copy;
image XObjects in the probe are one pixel, which pdf.js draws. Real-shaped
files: as for verify-29; the two emoji letters and verify-30's heavy
LibreOffice exports (28 pages, 68 to 75 fonts) are all stamped, Chrome's
in the tail and the rest through the rewrite (`/OpenAction` or a broken
xref sends them there); the five with a colour emoji were refused
before.

**Verify-31 fixes (2026-12-17).** Verification 31 failed the branch on
one major (V31-1: the probe's `maxImageSize` 1 let pdf.js decode an
inline image declared 1 x 1 at the size its JPEG data claims, so a 4 KB
upload took 490 MB and a 1.1 MB one 64 s of CPU); the fix is in
`verify-31.md`, "Response". The probe is read with `maxImageSize` 0
again, every image XObject in it is one empty form with the sentinel
(so Type 3 emoji glyphs still run to their end), and the charge refuses
inline image dictionaries pdf.js could decode past that limit (a
negative or tiny width or height, a reference, an image codec). Reading
pdf.js for this found a second way past the limit, at 0 as at 1: an
image mask with a negative width reads its whole stream. Real-shaped
files and producer exports: as for verify-30, none refused.

**Verify-32 fixes (2026-12-17).** Verification 32 passed with two minors,
both false refusals of the inline image rule; the fix is in
`verify-32.md`, "Response". The codec part of the rule is gone (V32-1:
pdf.js never reaches a codec whose declared size is plain, so ReportLab's
inline JPEGs are now stamped), and the rule skips image data as pdf.js
does instead of reading every "BI" pair (V32-2), through a port of
pdf.js's inline image end finders (`find-inline-image-end.ts`). The
measured false refusal rate on large inline images falls from up to 88
percent to 0; the verify-31 and verify-32 attack files stay refused or
cheap, and real-shaped files and producer exports are unchanged.

### Unit 16 execution (2026-12-17)

Built as the unit says, from the committed `openapi.json`. What exists,
and where it departs from the unit text (each departure has its reason):

- **OpenAPI** was already emitted and checked (`openapi.test.ts`, pulled
  forward). This unit adds an `operationId` to every route (the generators
  name functions from it), and the `secret` description on a webhook
  endpoint now says a replayed create returns `secret: null` (verify-05
  V5-1, as the unit 2 deviation promised).
- **TypeScript SDK and CLI**, one package `paperful` in
  `packages/paperful/` (the unit gives both the name `paperful`, so one
  package carries the `paperful` bin). Types from `openapi-typescript`
  (`pnpm sdks:generate`, `defaultNonNullable` off so a field with a default
  is optional to send). A factory, `createPaperful(apiKey, options)`,
  replaces api.md's `new Paperful(key)`: conventions rule 19 allows classes
  only for errors. Auto-pagination, retries with one automatic
  idempotency key per call, `webhooks.verify` (WebCrypto, Standard
  Webhooks, tested on the standard's published vector), `testHelpers`,
  and `embedSigner` (the unit's `embed()`; verb-first name) for the signer
  page. **Uploads stream**: a file is sent as multipart read chunk by chunk
  (`multipart-stream.ts`, pull based; a test reads a 100 MB source and
  asserts it never runs more than two chunks ahead of the consumer), from a
  path, `Blob`, bytes, stream or async iterable. A source that can be
  reopened is retried; a one-shot stream is sent once.
- **CLI** commands `login`, `listen --forward-to`, `trigger`, `logs tail`,
  `events resend`, as the unit lists. `listen` polls on the unit's
  schedule (2 s, 30 s after 5 idle minutes, exit after 8 hours,
  `poll-schedule.ts`). The local secret is `whsec_local` plus 31 base64
  characters, not `whsec_local_...`: an underscore is not base64, and
  Standard Webhooks libraries decode everything after `whsec_`. It
  forwards rich bodies only. `trigger` covers the six
  `signature_request.*` events; the other three have no test helper.
  `login` refuses live keys.
- **Python SDK** `packages/python/` (uv, `uv.lock`, pytest, pip-audit in
  CI): the `openapi-python-client` package in
  `src/paperful/_generated/` plus a thin synchronous wrapper with the
  same features (streamed uploads in 1 MB chunks, retries, idempotency,
  pagination, `webhooks.verify`, test helpers). The generator drops the
  create schemas when a `oneOf` property has a default, so
  `scripts/render-python-client.ts` removes that one default from the copy
  it reads and fails if any endpoint is dropped. No async client yet.
- **MCP server** `packages/paperful-mcp/` (`@paperful/mcp`, stdio):
  `create_quote`, `create_signature_request`, `get_signature_request`.
  A local PDF is passed as `file_path` and streamed, never read whole or
  sent through the model. Test keys only.
- **Docs site**: vitepress in `docs-site/`, `pnpm docs:build` writes
  `dist-docs/` (base `/docs/`): guides, reference pages rendered from the
  spec with curl, TypeScript and Python examples (a route with no example
  in `scripts/docs-examples.ts` fails the test), the errors page from
  `docs/api/errors.md`, a `.md` twin per page and `llms.txt`. **Not done:**
  serving it from R2 behind the API Worker at `/docs`. That needs the R2
  bucket and the Worker route, which are deploys, and plan A has no deploy
  (Non-goals); it goes into plan B's first-deploy runbook. Guide text is
  reference only; the landing page copy is a marked placeholder.
- **Not published.** Both `package.json` files are `private: true`; nothing
  goes to npm or PyPI without Rafael (Non-goals).
- **Packages and the conventions.** A package is compiled by plain `tsc`
  and shipped, so it cannot use the repo's `@/` alias. `eslint.config.mjs`
  gives `packages/*/src/**` three recorded exceptions: `./name.ts`
  imports (rewritten to `.js` at build; `../` stays banned), boundary
  rules for `as` and `JSON.parse` (all of it talks to the network, a file
  or the terminal), and classes for error subtypes, in
  `packages/paperful/src/paperful-error.ts` only. The console is banned in
  package code except `cli-main.ts` and `mcp-main.ts`, and a
  dependency-cruiser rule lets only `src/devtools/` and test files under
  `src/` import `packages/` or `scripts/` (verify-33, V33-5).
  Each package has its own `tsconfig.json` (DOM and node types, not the
  Workers types), and `pnpm typecheck` runs all three. The CLI files sit
  flat in `src/` to avoid `../`. `knip.json` now has a `workspaces` block.
- **Drift checks.** `src/devtools/sdk-drift.test.ts` fails when the
  TypeScript types or the Python package differ from a fresh render of
  `openapi.json`, and builds the TypeScript package with `tsc` and runs
  its binary as it would ship.
- **Tests.** `src/devtools/devtools-end-to-end.test.ts` runs the SDK, CLI
  and MCP tools against the real API app (database, vault, pdf and
  webhooks consumers): a request is created from a file on disk, polled,
  advanced, its webhook received and verified, and `listen` replays
  events signed under its printed secret. `e2e/devtools.e2e.ts` (tag
  `@critical @devtools`) does the same against the full wrangler stack and
  frames the real signer page with `embedSigner` in a browser; vitest cannot
  cover that (workerd, the receiver on 8790 and a browser). Package tests
  cover the webhook vector, multipart streaming, retries and pagination in
  both languages. `pnpm test:python` runs pytest.
- **Dependencies added** as the unit's table lists: `openapi-typescript`,
  `vitepress`, `@modelcontextprotocol/sdk` (root dev and the MCP
  package), and for Python `openapi-python-client`, `httpx`, `pytest`,
  `pip-audit`.
- **Spec patterns, fixed after verify-33.** Every emitted pattern ended in
  `/u` and matched nothing (V33-4); `renderOpenAPISpec` strips the flag.
  Recorded under Deviations.
- **verify-33 fixes.** `listen` moves its cursor to the newest event once
  at start (printing `Ready.` after it) and then forwards every event the
  cursor yields, with no clock comparison, and does not follow redirects.
  The MCP `file_path` reads only a regular file of at most 100 MB starting
  with `%PDF-` inside `PAPERFUL_MCP_FILES_DIR` (no default since
  verify-34: unset, `file_path` is refused), resolved with `realpath`; `docs-site/guides/mcp.md`
  states the boundary and the prompt-injection risk. The Python SDK sends
  every `str` file as an ID or URL; a local file is an `os.PathLike` or a
  file object. The CLI exits 1 when the API does not answer, never prints
  a key given as an argument, refuses an `http:` API URL other than
  localhost, and `logs tail --follow` uses `listen`'s schedule. The
  repository runs the CLI as `pnpm -s paperful` until it is published.
- **verify-34 fixes.** `PAPERFUL_MCP_FILES_DIR` has no default: unset or
  empty, every `file_path` is a tool error naming it, and the server still
  starts for `file` IDs, URLs and `get_signature_request`; a directory
  that is a filesystem root, the home directory or a folder holding it
  (or a link to one) is refused the same way (V34-1). After the open, on
  Linux the handle's `/proc/self/fd` path must be inside the directory;
  on other systems, where neither that nor `openat` is available to Node,
  `file_path` must name a file directly in the directory (its only folder
  is then the directory itself) and the handle's device and inode must
  match that name. A file with more than one hard link is refused, and
  only the size checked at open is sent; the guide says the directory
  must not be writable by untrusted processes (V34-2). The non-Linux path
  is not run by CI (Linux only); forced on Linux by hand it refused every
  nested path and passed the other MCP tests. `process.stdout` and
  `process.stderr` are banned in package library code with the console
  (V34-6). The event list's changes are under Deviations, "Event log
  position", verify-34 follow-ups.
- **verify-35 fixes.** The MCP binary reads `PAPERFUL_MCP_FILES_DIR`
  through the exported `readFilesDirectory(env)`, which gives undefined
  (file_path off) when it is unset or empty; the MCP test builds its
  unset and empty cases with it, so a default such as the working
  directory goes red (V35-4). The database and event list changes are
  under Deviations, "Event log position", verify-35 follow-ups.

## Token actuals

Estimate and ratio use input (incl. cache writes) plus output. Cache reads are
recorded separately. See `docs/process/planning.md`.

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| 1 | Schema, identity functions, roles, vault, audit, generators, test harness | 400k | not measured | not measured | not measured | subagent, no counter available |
| 2 | Public API, fetch guard, relay guard | 380k | not measured | not measured | not measured | subagent, no counter available |
| 2b | Signature fields | 150k | not measured | not measured | not measured | subagent, no counter available |
| 3 | Stamping, signer page, PDF link, embedding | 190k | not measured | not measured | not measured | subagent, no counter available |
| 4 | Events, outbox, webhooks, polling, test helpers | 230k | not measured | not measured | not measured | subagent, no counter available |
| 5p | Prototype loop: mail stand-in, dev intake Worker, scan simulator, full-loop e2e | 420k | not measured | not measured | not measured | subagent, no counter available |
| R | Revision: streaming upload and incremental stamping | 600k | not measured | not measured | not measured | subagent, no counter available; one context reset, judged near the estimate |
| 16 | OpenAPI, SDKs, CLI, MCP server, docs site | 650k | not measured | not measured | not measured | subagent, no counter available |
| 4f | Event log position (deviation, fixes unit 4's polling) | not estimated | not measured | not measured | not measured | subagent, no counter available |
| 16v34 | verify-34 fixes (MCP files directory and handle check, timeouts, list bound, package lint) | not estimated | not measured | not measured | not measured | subagent, no counter available |
| 16v35 | verify-35 fixes (login limits scope, list bound as index condition and inclusive, MCP files directory read) | not estimated | not measured | not measured | not measured | subagent, no counter available |
| 16r | Unit 16 addendum: Rust SDK (Rafael's request) | not estimated | not measured | not measured | not measured | subagent, no counter available |

## Retrospective

_Required if any ratio exceeds 1.5._
