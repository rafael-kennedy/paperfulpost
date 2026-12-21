# ASR 01: Plan 0007 paperfulpost staff console, retention and first deploy (execution plan B)

| Field | Value |
|---|---|
| Plan | `docs/plans/0007-paperfulpost-exec-b/plan.md` at working tree of 2026-12-21 (no git repository in the review checkout, so no sha) |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-21 |
| Verdict | CHANGES REQUIRED |

## Prior findings

_Round 1: none._

## Findings

### R1-1: The deploy workflow gives CI, and through it every agent that can push to `main`, owner access to the production database

- Severity: blocker
- Category: security
- Finding: The workflow holds the Neon owner connection string and a Cloudflare token that can deploy Workers, runs on every push to `main`, and agents push to `main` and read the workflow's output. Anything an agent commits to `drizzle/`, `scripts/apply-production-database.ts`, `scripts/deploy-production.ts` or `.github/workflows/deploy.yml` runs with owner rights against real personal data, and its output lands in logs the agent reads (a migration with `raise notice`, a script that prints a row). The Cloudflare token can deploy any Worker bound to `pfp-vault`, which "does not authorize callers" (`src/vault/vault-contract.ts`), so it can decrypt every document. This is the access the checklist forbids, and the plan neither removes it nor raises it as a decision.
- Evidence: Plan: "`.github/workflows/deploy.yml` runs it on push to `main` after the `ci` workflow passes ... in a GitHub environment `production` holding `CLOUDFLARE_API_TOKEN` ... and `NEON_OWNER_URL`. Agents never hold these values; they push to `main` and read the workflow's result." Also: "the deploy workflow runs it [`apply-production-database.ts`] before deploying Workers." Checklist section 2: "development agents and CI get no read access to production personal data ... A plan names any deploy or secret access its work needs. Any exception is a blocking open decision for Rafael." The Open decisions table has no such row.
- Suggested fix: Put the `production` GitHub environment behind a required reviewer (Rafael) and restrict it to the protected `main` branch, so no production job runs without his click; protect `main` so changes under `.github/workflows/`, `scripts/*production*`, `drizzle/` and `src/database/` need his review. Run migrations as a dedicated migration login that owns the schema but is not used for anything else, never print query results in that job, and add an open decision "CI holds production deploy and migration credentials" (blocking, Rafael) stating the residual access. Add a test or check that `deploy.yml` uses `environment: production` and triggers only on `main`.

### R1-2: Staff document links share the signer download key, and the files Worker trusts the signature alone

- Severity: major
- Category: security
- Finding: The files Worker serves `/d/{link}` purely on a valid `FILES_LINK_SIGNING_KEY` signature plus `files_resolve_download`, which checks the request's signer link state, not any staff task. The plan gives the staff Worker that same key. So the staff Worker (any bug or compromise in it) can mint signer download links for any request and staff links for any object, and the files Worker will not re-check the open intake, the matched page, or write the audit event. "Task scope" is enforced only at mint time inside one Worker, not structurally (principles section 4). The plan also does not say which files route and resolver serve intake scans and envelope images, which are not stamped PDFs.
- Evidence: Plan: "`staff_page_view(intake_id, scan_page)` ... returns a 5-minute files link signed with `FILES_LINK_SIGNING_KEY`", secrets table "`FILES_LINK_SIGNING_KEY` | api, files, staff | No: rotate freely". Code: `src/files/create-files-app.ts` `app.get('/d/:link', ...)` calls `readDownloadPath(deps.secrets.filesLinkSigningKey, ...)` then `files_resolve_download(${link.requestID}, ${link.objectKey}, ${link.generation})`.
- Suggested fix: A separate staff door on the files Worker (for example `/s/{link}`) with its own key `STAFF_FILES_LINK_KEY` held only by staff and files, whose resolver (a definer function for `pfp_public` or a new files role) re-checks at fetch time that the intake is open, the page is matched in it and the staff member still holds the role, and that answers only `STAFF_ORIGIN`. Tests: a staff link fails on `/d/`, a signer link fails on `/s/`, and a staff link for a page whose intake has closed returns 404.

### R1-3: One KV key per hour plus "a failed put aborts the transaction" will fail concurrent creates

- Severity: major
- Category: correctness
- Finding: Cloudflare KV allows at most one write per second to the same key and returns 429 above that. Every create whose `expires_at` falls in the same hour writes the same `due:YYYY-MM-DDTHH` key, and two creates in the same second do exactly that. Since a failed put aborts the transaction, a burst of creates (an SDK batch, a retry storm) fails with errors that are not the caller's fault. The plan's "Puts are idempotent, so there is no read-modify-write race" is true but does not address the rate limit.
- Evidence: "keys `due:YYYY-MM-DDTHH` (UTC hour). Any transaction that creates a deadline ... puts the marker for that hour **before** its commit. A failed put aborts the transaction". Marginal cost line: "KV marker puts: 1 to 3 per request".
- Suggested fix: Read before write (`get` the marker; put only if absent), remember written markers per isolate, and treat a 429 on a key that a read-back shows present as success. Add a concurrency test: 20 parallel creates in one hour all commit and exactly one marker exists.

### R1-4: Several retention clocks have no marker, so the gate never wakes for them

- Severity: major
- Category: privacy
- Finding: The pass deletes request logs at 7 days, events at 30 days, expired idempotency keys and audit and custody rows past 7 years, but markers are put only at create, outcome, filing, unmatched intake and test data. When no other marker happens to be due, these rows outlive their stated retention by up to the next unrelated deadline (often 90 days or more), and after the last request of an account, indefinitely. Plan A named the 30-day events purge as "the real fix for expired rows".
- Evidence: Markers: "(create sets `expires_at`; an outcome starts the 90-day and `scan_retention_days` clocks; filing sets `hold_until`; an unmatched intake starts 90 days; test data 30 days)". Pass: "delete test-mode data at 30 days, events at 30 days, request logs at 7 days, expired idempotency keys; purge audit and custody rows past 7 years". Checklist section 3: "Retention: how long, and what deletes it."
- Suggested fix: Have the writers of these rows put a daily marker (for example `due:` at created day plus 7 or 30, deduplicated per isolate as in R1-3), and the custody and audit writers put a yearly one. Test: with only request logs older than 7 days and no other deadline, a pass after the marker hour deletes them.

### R1-5: No path binds a granted staff email to the Access subject, so the first admin cannot sign in

- Severity: major
- Category: correctness
- Finding: `pnpm staff:grant <email> admin` creates a row keyed by email, but `app_current_staff_id()` looks staff up by `access_subject`, which is unknown until that person's first request. The plan does not say how or when the subject is bound, nor which JWT claim is trusted for the binding (the `email` claim, from GitHub's verified primary email). As written, every staff member, Rafael included, gets no identity. A binding done carelessly (for example "first JWT with this email claims the row") is itself the authorization decision and needs its own rule and test.
- Evidence: "`staff` (id, email, access_subject unique, created_at, disabled_at)"; "`app_current_staff_id()` (looks up `staff` by subject, not disabled)"; "The first admin is granted by `pnpm staff:grant <email> admin`".
- Suggested fix: Specify the binding: a definer function that, when no row matches the subject, binds a row whose email equals the verified JWT email and whose subject is null, writes `AUDIT_STAFF_SUBJECT_BOUND`, and refuses if the subject is already bound elsewhere. Test: bound once, a second subject with the same email is refused, a disabled row never binds.

### R1-6: Staff logins and failed logins are not in the audit log

- Severity: major
- Category: compliance
- Finding: The parent spec's audit log records "logins and failed logins"; the plan delegates staff logins to "Access's own login log", which lives outside `audit_events`, has no stated retention, and on the Zero Trust free plan is kept for a short period (24 hours, per Cloudflare's plan comparison at the time of writing; the author should confirm). The checklist requires login events in an audit log with a stated retention, and SOC2 CC6 evidence for the most privileged host.
- Evidence: Plan Compliance impact: "audit for logins (Access log)"; Breach detection: "Access's own login log". Parent plan 0001 Audit log: "It records: signups, logins and failed logins, MFA changes ...". Checklist section 2 Logging: "security-relevant events (login, ...) go to an audit log ... with a stated retention."
- Suggested fix: The staff Worker writes `AUDIT_STAFF_SIGNED_IN` (staff ID, Access JWT `iat`) the first time it sees a new `iat` per subject, and `AUDIT_STAFF_ACCESS_REFUSED` (no staff row, disabled, or bad JWT, as a counter or rate-limited event without PII). Failed Access logins themselves stay in Access; state that and its retention, or add a Logpush of Access requests to an approved store. Test for the sign-in event.

### R1-7: Staff MFA and the Access policy exist only in the dashboard, with no check that they stay as designed

- Severity: major
- Category: security
- Finding: The plan claims MFA "is enforced by structure, not by asking", but the structure is three dashboard settings: the Access application's include rule, the allowed login methods (Zero Trust enables one-time PIN by default), and the GitHub organization's 2FA requirement. None is in the repo or checked. A later edit (adding an email-domain rule, leaving OTP enabled with a broader rule) silently removes MFA for staff, and the Worker cannot tell, since the JWT is valid either way and the `sub` is per email, not per IdP. SOC2 CC6 wants evidence that the control operates.
- Evidence: "The Access policy admits members of a GitHub organization that has 'Require two-factor authentication' turned on, so MFA ... is enforced by structure"; tradeoff: "configuration that lives in the Cloudflare dashboard rather than the repo"; runbook R5 and R6 only.
- Suggested fix: Add `scripts/check-access.ts` beside `check-logpush.ts`, run by the deploy workflow with Access read scope: fail unless the application for `staff.paperfulpost.com` allows only the GitHub identity provider, its only include rule is the organization, and its session duration is at most a stated value; optionally read the organization's `two_factor_requirement_enabled` through the GitHub API. Runbook R6 disables one-time PIN for the app.

### R1-8: The production smoke webhook cannot work as described

- Severity: major
- Category: correctness
- Finding: Webhook endpoint URLs pass the fetch guard, which refuses `paperfulpost.com` and every subdomain, so a smoke endpoint on the API Worker cannot be registered or delivered to. Even if it could, a route that "stores nothing" gives the smoke test nothing to observe. The route would also be a new unauthenticated production endpoint whose secret is not in the secrets table, built under a Sonnet unit. Making it work by carving our own host out of the guard would weaken the SSRF control.
- Evidence: Plan: "receive the webhook on a smoke endpoint (a route on the API Worker that accepts only the smoke account's endpoint secret and stores nothing)". Code: `src/fetch/fetch-contract.ts` "`const PAPERFUL_HOSTS = ['paperfulpost.com'] as const;`" and "no IP literals, single-label or reserved hosts, credentials or our own domains"; `src/webhooks/webhook-endpoints-routes.ts` `checkEndpointURL` calls `checkCallerURL(url, { ownHosts: ... })`.
- Suggested fix: Drop the webhook leg from production smoke and assert the event through `GET /v1/events` instead (delivery stays covered by the local e2e), or use an external receiver that is a named, approved processor. Do not add an exception to the fetch guard.

### R1-9: Suspension contradicts plan C's freeze, and the parent's frozen-account rule for staff is missing

- Severity: major
- Category: correctness
- Finding: Plan C provides `account_freeze` and `account_unfreeze` and says "plan B's staff suspension calls the same functions"; a frozen account keeps live GETs and test mode. Plan B instead adds its own `suspended_at` and `suspended_reason` columns and refuses every key, test included, with a different code. Two mechanisms will reach `authenticate-api-key.ts` with different semantics. Separately, the parent spec says staff do not work a frozen account's envelopes beyond logging, scanning and storing, and lost disputes go to the destroy path after 30 days; plan B implements neither.
- Evidence: Plan B: "suspends and unsuspends accounts (`accounts.suspended_at`, `suspended_reason`; `account.suspended` event; the API answers `403 account_suspended` to every key of a suspended account)". Plan 0008: "Freeze | `account_freeze`, `account_unfreeze` (C4) | Staff suspension calls them; emits `account.suspended`" and "A frozen account's live key keeps every GET ... Test mode is unaffected." Plan 0001: "**Frozen accounts.** While an account is frozen by a dispute, staff do not work its envelopes beyond logging, scanning and storing them ... If it is lost, after 30 days the envelopes follow the request's `destroy` path".
- Suggested fix: Agree one mechanism with plan C (suspension as a freeze reason, or a documented second state with its own semantics) and record it in both plans' Shared touch points. Add the frozen-account guard to the check, attestation and outcome functions, and the lost-dispute destroy clock to the deadlines pass, each with a test.

### R1-10: Account close is specified in both plans, so open requests are canceled and balances refunded twice

- Severity: major
- Category: correctness
- Finding: Plan B's `closeAccount` cancels open requests and refunds through `refundBalanceToCard`; plan C's C12 close flow also cancels every open request with `account_closed` and refunds to card, then hands "data deletion, held originals and the 7 year records" to plan B. Whichever lands second wires the other's function, so the likely result is two cancellation passes and two refund calls on one close, or a refund racing a cancel that is still crediting the balance.
- Evidence: Plan B: "**Account close** (`closeAccount` ...): cancel open requests with `account_closed`, delete finished requests' data unless on legal hold, queue held originals for shred ..., refund the balance through plan C's `refundBalanceToCard`". Plan 0008 C12: "Close then, in order: cancels every open request with `account_closed` ..., refunds `available` to card ... and sets `closed_at`. ... Data deletion, held originals and the 7 year records are plan B's retention work on `closed_at`".
- Suggested fix: Plan B owns only what runs on `closed_at` (data deletion, originals, 7-year records); remove cancel and refund from `closeAccount`, or rename it to what it does. Test: one close produces exactly one `refund_to_card` sequence.

### R1-11: Plan C's `pfp-auth` Worker is missing from the production deploy

- Severity: major
- Category: correctness
- Finding: The production table, deploy order and extended config test list seven Workers. Plan C adds `pfp-auth` (service binding only, its own Hyperdrive, vault binding and secrets) and states that plan B's first deploy adds it. Without it, signup and login, which the Request's chosen scope names first, do not exist in production. The deploy order is fixed, so plan C appending bindings to existing blocks does not cover a new Worker.
- Evidence: Plan B: "`wrangler deploy --env production` in dependency order (vault, pdf, webhooks, deadlines, files, staff, api)". Plan 0008 "Bindings and secrets for plan B": "`pfp-auth` | Hyperdrive | `DB_AUTH` ...", "`pfp-api` | service | `AUTH` | `pfp-auth`". Request: "Full self-serve v1: ... signup, Stripe, full staff console with roles."
- Suggested fix: Derive the deploy list from `workers/*/wrangler.jsonc` (minus intake-dev) with an explicit order table that the config test checks covers every folder; add `pfp-auth` before `pfp-api`, its login and Hyperdrive config to provisioning, and its secrets to the secrets script.

### R1-12: The unmatched-mail search has two different role rules and an unbounded per-account fan-out

- Severity: major
- Category: security
- Finding: The Approach gives the cross-account name search to `admin`; the Tests section says it "needs `verifier`". Which role may search every account's signers by name is an authorization decision and must be one rule. Second, `name_hmac` is keyed per account (`src/vault/vault-crypto.ts`: "The per-account key behind metadata_index, name_hmac and address_hmac"), so an exact-name search over all accounts needs one vault HMAC per account, a fan-out that grows with the customer base (principles section 2: "No unbounded fan-out").
- Evidence: Admin section: "`admin` ... runs the unmatched-mail search from inside an unmatched intake (exact full signer name via `name_hmac` plus page count, at most 10 results, audited)". Tests: "The unmatched search needs `verifier`, an exact name and a page count, caps at 10".
- Suggested fix: Pick one role and test the other is refused. Bound the candidate set first in SQL (requests awaiting return whose page count matches, capped, for example 200 accounts), batch HMACs per vault call, and state the bound as the number of paid operations per search.

### R1-13: Production migrations auto-apply as owner with no restore point and no restore test

- Severity: major
- Category: correctness
- Finding: Every push to `main` applies migrations to production before deploying, with no pre-migration snapshot and no tested restore. The plan names Neon's restore window as the only backup, and on the free plan that window is short, so a bad migration found a day later may be unrecoverable. Checklist section 5 A1 asks for backups and a tested restore for new data stores; this plan creates the production database.
- Evidence: "`scripts/deploy-production.ts`: build SPAs and docs, `apply-production-database.ts`, then `wrangler deploy`"; "A1: Neon restore is the backup"; "the free plan's window is under 7 days".
- Suggested fix: Before applying migrations, create a Neon branch (free plan allows a small number) named for the commit and keep the last few; add a runbook step that restores a branch and runs the smoke test against it once before live mode, recorded as A1 evidence. Run migrations expand-then-contract so the old Workers survive the gap between migrate and deploy.

### R1-14: `confirmOriginalRelease` relies on the dashboard's MFA, which callers may not have

- Severity: major
- Category: security
- Finding: Release mails a signed original to a new address, so it is the highest-value action an account takeover can take. Plan B defines `confirmOriginalRelease` and says plan C's dashboard calls it "behind the user's MFA", but caller MFA is optional (parent decision 11) and nothing in plan B's function checks that the session completed MFA, or how recently. Enforcement sits in the caller of the contract, not in the function that releases.
- Evidence: Plan B: "It goes ahead only after `confirmOriginalRelease`, which plan C's dashboard calls behind the user's MFA." Plan 0001 decision 11: "MFA optional for callers". Plan 0008 touch points: "Confirm screen with MFA step-up (C11)".
- Suggested fix: `confirmOriginalRelease` takes the session identity and its definer function refuses unless the session's MFA step-up is within N minutes; with no MFA enrolled, the release is refused with a code that tells the user to enrol. Test both refusals.

### R1-15: "Website live" is not delivered by this plan or plan C

- Severity: major
- Category: scope
- Finding: The Request asks for "website live". Plan B makes the apex a non-goal and serves nothing there; plan C makes "marketing pages" the paperwork effort's text and owns no deploy. Plan B owns DNS and the deploy, so if nobody else is named, `paperfulpost.com` resolves to nothing on 2026-12-24.
- Evidence: Request: "paperwork ready, website live, app working". Non-goals: "The marketing site at the `paperfulpost.com` apex. Plan B serves the docs site at `app.paperfulpost.com/docs` ... and nothing else at the apex." Plan 0008 Non-goals: "The text of the terms, DPA, AUP and marketing pages. The paperwork effort writes them".
- Suggested fix: Name the owner of the apex site and its deploy, or have plan B route the apex (a redirect to `app.paperfulpost.com/docs`, or static assets with approved copy) so the Request is met even if the marketing pages slip.

### R1-16: The staff setting is an asserted identifier, not a credential reference

- Severity: minor
- Category: security
- Finding: The plan says plan A's rule holds, but the Access `sub` is a stable, non-secret identifier that passes through the staff Worker on every request, unlike an API key whose HMAC the database checks against a secret. A bug in the staff Worker can act as any staff member whose `sub` it has seen. The risk is acceptable, but the claim should be accurate.
- Evidence: "Plan A's rule holds: the one per-transaction setting is a credential reference, never an ID the Worker asserts. The staff Worker sets `pfp.staff_subject` to the verified JWT's `sub`."
- Suggested fix: Record it as a deviation with the reason (the JWT cannot be verified in SQL), and keep the Worker's JWT check as the single place that sets the setting.

### R1-17: Bind the receipt signing key to the payload's `livemode`

- Severity: minor
- Category: security
- Finding: The vault picks the live or test key from the mode the calling Worker passes, and the vault does not authorize callers. Any stranger can produce a `completed` test request through test helpers, so a single mode mix-up yields a forged live receipt. The vault should refuse when the payload's `livemode` and the chosen key disagree.
- Evidence: "signs it ... with `RECEIPT_KEY_LIVE` or `RECEIPT_KEY_TEST`, chosen by the request's mode inside the vault"; `src/vault/vault-contract.ts`: "it does not authorize callers".
- Suggested fix: The vault reads `livemode` from the payload it signs, uses the live key only when it is `true` and the context mode is `live`, and refuses otherwise. Test: a payload with `livemode: false` and context `live` is refused.

### R1-18: Deviations from the parent spec are not all recorded

- Severity: minor
- Category: scope
- Finding: Parent plan 0001 specified staff auth as "OnlyHuman's own auth design, copied, with MFA required"; plan B switches to Cloudflare Access and GitHub, and plan C still assumes "Staff MFA reuses them [TOTP helpers]". Parent decision 20 specified "R2 with a US jurisdiction setting"; plan B uses a location hint. Both are reasoned in the Approach but absent from Deviations, and plan C is not told.
- Evidence: Plan 0001 Security: "Dashboard users and staff: OnlyHuman's own auth design, copied, with MFA required for both, on separate hosts." Plan 0008: "`src/crypto/crypto-contract.ts` TOTP and password helpers | ... | Staff MFA reuses them".
- Suggested fix: Add both to Deviations and to the Shared touch points table, so plan C drops the TOTP reuse assumption.

### R1-19: Live intakes inherit plan A's hard-coded test sealing subject

- Severity: minor
- Category: correctness
- Finding: Plan A seals intake uploads under `accountID: 'intake', mode: 'test'`. The plan says "Sealed under a per-intake key, as plan A does" and drops the test check, without saying what subject live intakes use, or what `intakes.mode` means for an envelope holding live and test pages. Retention by mode ("test-mode data at 30 days") could then delete live mail scans early.
- Evidence: `src/intake/open-intake.ts`: "The intake's sealing subject: no account yet, test mode, its own ID." Plan: "`intakes.mode` drops its `'test'` check."
- Suggested fix: Give intakes a mode-neutral sealing subject, state that `intakes.mode` is removed or set at split, and keep retention keyed on derived scans and the unmatched clock, not intake mode.

### R1-20: Secrets and alert details are incomplete

- Severity: minor
- Category: security
- Finding: The secrets table omits the IV-MTR credentials (parent: `IV_MTR_CREDENTIALS`) and `PFP_SMOKE_TEST_KEY`. Ops alert emails do not state that they carry codes and IDs only. `src/ops-alerts/` with Email Routing duplicates plan C's operator alerts to `OPERATOR_ALERT_EMAIL` through `send_email` (conventions rule 14, same pattern everywhere).
- Evidence: Secrets table; "Ops alerts (`src/ops-alerts/`): Cloudflare Email Routing's `send_email` binding"; plan 0008: "Alerts email Rafael at `OPERATOR_ALERT_EMAIL`."
- Suggested fix: Add the missing secrets by key, state the alert body contents, and agree one alert sender with plan C.

### R1-21: Extend the config test to the new Workers' URL settings

- Severity: minor
- Category: testing
- Finding: The existing config test asserts `workers_dev: false` and `preview_urls: false` per Worker and environment. The extension lists routes and bindings but not these flags for `pfp-staff`, `pfp-deadlines` and `pfp-auth`; a `workers.dev` URL for the staff Worker would bypass Access (the JWT check still holds).
- Evidence: `src/env/worker-config.test.ts`: "gives the $folder Worker no route, no workers.dev or preview URL". Plan's extended test list.
- Suggested fix: Add the three Workers to that test.

### R1-22: B10a's tier

- Severity: minor
- Category: estimate
- Finding: B10a writes the first deploy workflow, which holds production credentials and, after R1-1, the environment protection that keeps CI from production data. That is the first instance of a pattern and a credential boundary.
- Evidence: "B10a | ... deploy script, deploy workflow | Sonnet | Mechanical config pinned by the extended config test". `docs/process/model-tiers.md`: Opus for "Auth and permission logic ... the first instance of a new pattern".
- Suggested fix: Move the workflow to B10b (Opus) and keep the wrangler blocks in B10a.

### R1-23: Access key rotation

- Severity: minor
- Category: correctness
- Finding: Certs are cached per isolate for 10 minutes; a JWT signed with a new `kid` after Access rotates keys is refused until the cache expires.
- Evidence: "keys from `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` cached per isolate for 10 minutes".
- Suggested fix: On an unknown `kid`, refetch once (at most once a minute per isolate), then refuse.

### R1-24: No malware scanning decision for staff uploads

- Severity: minor
- Category: security
- Finding: The checklist asks every upload path for a malware scanning decision. Plan B adds envelope image and contents uploads and states limits and magic bytes, but no decision.
- Evidence: "Uploads: PDF, JPEG, PNG by magic bytes, 20 MB, 50 pages (plan A's limits)". Checklist section 2: "File uploads (resumes): size and type limits, content sniffing, malware scanning decision".
- Suggested fix: One line: none in v1, because files open only in the sandboxed pdf.js iframe and are served from the files origin, or cite plan A's decision.

## Compliance checklist coverage

- Section 1 (classification): applies; covered by the table, but intake mode and sealing subject for live mail are unclear (R1-19).
- Section 2 (security): applies; gaps in CI access to production (R1-1), staff link authorization (R1-2), staff identity binding (R1-5), login audit (R1-6), MFA evidence (R1-7), release confirmation (R1-14), malware decision (R1-24). Rate limits, CSRF, headers, secrets by key and SSRF are covered.
- Section 3 (privacy): applies; retention gaps for rows without markers (R1-4); processors raised as decision B1; cross-border noted against decision 20; DPIA stays gated on live mode per parent decision 20.
- Section 4 (HR law): applies only as accessibility and human decisions; covered (axe in smoke, human checks). Frozen-account rule missing (R1-9).
- Section 5 (SOC2): applies; CC6 evidence weak for logins and MFA (R1-6, R1-7); CC8 deploy gating needs Rafael's approval step (R1-1); A1 restore not tested (R1-13).
- Section 6 (AI): does not apply; no LLM calls.

## Out of scope

- The schedule puts eight verification rounds and live mode on 2026-12-24. Consider which units can ship in test mode after Christmas without blocking "app working".
- A "remainder Stripe will not refund" list for admin (plan 0008 C12) has no screen in B6b; worth a line in whichever plan lands second.
- The 20 MB, 50 page upload limit may be small for a full envelope scan at intake resolution; measure with a real scanner before live mode.

## Verdict rationale

One blocker: as designed, CI holds owner credentials and runs whatever agents push to `main`, which gives agents effective access to production personal data without the blocking decision the checklist requires. Fourteen majors include a staff link design that bypasses task scope at the files Worker, a KV gate that will reject concurrent creates and miss some retention clocks, no way for staff to bind their identity, two plans implementing suspension and account close differently, `pfp-auth` missing from the deploy, and a smoke step that cannot pass. Each has a local fix; none needs a new decision except the one R1-1 asks the author to add.
