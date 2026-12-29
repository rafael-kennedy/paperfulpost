# Plan 0007: paperfulpost staff console, retention and first deploy (execution plan B)

| Field | Value |
|---|---|
| Status | Done |
| Requested by | Rafael |
| Author | Claude (Opus 5.5) |
| Date | 2026-12-21 |
| ASR rounds | See ASR history |

## Request

Rafael, project chat, 2026-12-21:

> Ok, I want to use the next couple days (before Christmas) to get
> everything I can ready. That means paperwork ready, website live, app
> working

His choice on the decision card "Which launch scope should paperfulpost
hit before Christmas?", 2026-12-21 17:06 UTC:

> Full self-serve v1: Build plans B and C first: signup, Stripe, full
> staff console with roles.

Target: live by 2026-12-24. The parent spec is
[plan 0001](../0001-paperfulpost/plan.md) (approved revision 8) with its
[api.md](../0001-paperfulpost/api.md). Plan 0001's Work units split
execution into A, B and C. Plan A is
[0002](../0002-paperfulpost-exec-a/plan.md) (done). This is B: parent
units 5a, 5b, 6 and 7, everything plan A handed to B, and the first
production deploy. Plan C (accounts, dashboard, Stripe, Lob) is written
in parallel as `docs/plans/0008-paperfulpost-exec-c/plan.md`.

## Executive summary

Plan B makes paperfulpost run for real. Staff get a console at
staff.paperfulpost.com, behind Cloudflare Access, with five roles: they
log pickups, upload envelopes, match pages, check content and signatures,
attest, file or shred paper, and suspend abusive accounts. Requests
expire on time, personal data and documents are deleted on schedule,
held originals can be extended and released, and enterprise accounts get
signed receipts. Plan B also does the first production deploy of every
Worker, with scripts and a smoke test. The USPS
barcode comes last and can slip to v1.1. Estimate 4.05M tokens. Idle
cost stays $0: nothing touches the database without traffic. Before the
deploy Rafael approves processor rows, generates keys offline, and sets
up Cloudflare, Neon and DNS; after it, he runs each production deploy
from his own machine (CI only runs checks). Risk: staff see sensitive documents, so
every view is task-scoped and audited.

## Goals

1. Staff authenticate through Cloudflare Access; the staff Worker
   verifies the Access JWT and the database holds their roles
   (`receiver`, `verifier`, `attester`, `custodian`, `admin`).
2. The real intake replaces plan A's local intake-dev stand-in: pickup,
   envelope upload, match, split, content check, signature field check
   through the stamped page's transform, attestation, store or shred,
   unmatched list and search, live and test codes handled per plan 0001.
3. Custody timeline in the API, corrections, and Ed25519 JWS receipts
   with separate live and test keys for `traceability` accounts.
4. Time-driven work (expiry, retention, purge, IV-MTR) wakes the
   database only when something is due, through a KV gate.
5. Deletion, legal hold, data deletion after plan C's account close,
   `extend_original` and `release_original` as plan 0001 specifies.
6. The first production deploy: every Worker (plan C's included) on its
   host with real bindings, reproducible from scripts, deployed only by
   Rafael from his own machine (CI holds no production secret), checked
   by a production smoke test.
7. IMb on the cover sheet and the IV-MTR pull, last and droppable.

## Non-goals

- Anything plan C owns: signup and caller login, live key issue, the
  dashboard SPA, Stripe, Lob, caller email, price list numbers, account
  export zip, account freeze and the account close sequence. Plan B calls plan C's contracts where named under
  "Shared touch points" and fakes them in tests until they land.
- The marketing website at the `paperfulpost.com` apex: a separate
  project thread builds and launches it. Plan B serves only the app,
  files and staff hosts and the docs at `app.paperfulpost.com/docs`.
- Vision-model page matching (handed from plan A). It needs a processor
  that is not in `docs/compliance/processors.md`; staff match by eye as
  plan 0001 allows. Deferred to a later plan, recorded under Deviations.
- Automatic scan to original comparison, certified
  destruction vendor, virtual-mailbox intake (plan 0001 Later list).
- Publishing SDKs, CLI or MCP server to registries.
- Counsel's text (terms, DPA, AUP, attestation wording). Copy stays
  placeholder copy keys until Rafael approves it (conventions rule 32).

## Approach

### In plain terms

Today paperfulpost works end to end on a laptop, with a pretend intake
page standing in for staff. This plan builds the real back office and
then switches the lights on.

The back office is a website only staff can open. Cloudflare checks who
they are before the page loads (like a building's front desk checking a
badge), and our own database decides what each person may do (which
doors their badge opens). Every step a person does with real paper is a
small form that writes an entry in the request's logbook, and staff only
ever see a customer's document while working the envelope it arrived in.

Things that must happen on a date (a request expiring, data being
deleted after 90 days) are handled by a clock that checks a sticky note
every hour. The note says which hours have work due. If no note is due,
the clock goes back to sleep without waking the database, so an idle
system still costs nothing.

Turning the lights on means creating the cloud resources, loading the
database, setting secrets, pointing the three web addresses at the
Workers, and running a test against the live system with a test key.
Scripts do each step so it can be repeated, and Rafael does the few
steps that need his accounts and his keys.

### Staff authentication (decided here, default-proceeds)

**Cloudflare Access (Zero Trust free plan, up to 50 users) in front of
`staff.paperfulpost.com`, the Worker verifying the Access JWT, and roles
in our database.** The Access policy admits members of a GitHub
organization that has "Require two-factor authentication" turned on, so
MFA (compliance checklist section 2) is enforced by structure, not by
asking, and `scripts/check-access.ts` fails every deploy if the Access
application drifts from that design (see Operations). Tradeoff in one line: Access costs $0 and keeps staff passwords
and MFA secrets out of our database, at the price of configuration that
lives in the Cloudflare dashboard rather than the repo and GitHub
becoming the staff identity provider; building staff login with TOTP
would reuse plan C's caller auth but adds a credential store and reset
flows on the most privileged host.

Defense in depth: the staff Worker refuses any request without a valid
`Cf-Access-Jwt-Assertion` (RS256, keys from
`https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` cached per
isolate for 10 minutes and refetched once on an unknown `kid`, at most
once a minute, `aud` must contain `ACCESS_AUD`, `iss` must equal
`ACCESS_TEAM_ORIGIN`, `exp` and `nbf` checked), so a route that skipped
Access still fails closed. WebCrypto only; no new dependency. Locally,
`APP_ENV=local` and `DEV_STAFF_EMAIL` in `.dev.vars` stand in for the
JWT; a deployed Worker with that variable refuses to start (the
`DEV_WEBHOOK_RECEIVER_ORIGIN` pattern).

**Shared with plan C:** nothing in the session layer, since callers use
plan C's own login. Shared are `src/http/http-contract.ts` (security
headers and `checkCSRF`, used unchanged), the audit constants file, and
the files Worker (the staff door sits beside plan C's dashboard links). If Rafael later prefers in-house staff
login, it is plan C's `src/auth/` with a staff flag.

### Staff identity in the database

The staff Worker sets `pfp.staff_subject` to the verified JWT's `sub`.
This departs from plan A's rule (the setting is a credential reference,
never an ID the Worker asserts) because an Access JWT cannot be verified
in SQL; `src/staff/verify-access-jwt.ts` is the single place that sets
it (Deviations). Definer functions
`app_current_staff_id()` (looks up `staff` by subject, not disabled) and
`app_require_staff_role(role)` (raises `ERR_STAFF_ROLE_REQUIRED`) derive
identity, after OnlyHuman's `src/staff/staff-functions.sql` pattern.
`app_current_staff_id()` has one definition: plan C's C3 creates it as a
stub returning null in `src/database/identity-helpers.sql` so
`app_audit` and `custody_append` compile, and B1 replaces that stub's
body in the same file (no second `create or replace` elsewhere). A
new role `pfp_staff` has no table grants: only `staff_*` definer
functions listed in `src/database/function-grants.json`. A catalog test
fails if a `staff_*` function lacks the role call or if `pfp_staff` may
execute any function not named `staff_*`, and every document-reading
function also takes an intake ID and checks the task. The test holds an
exact list of three exempt functions, each with its own rule:
`staff_bind_subject` (only binds a null-subject, non-disabled row whose
email equals the JWT's), `staff_record_sign_in` (requires a bound,
non-disabled row, any role) and `staff_record_access_refused` (writes
only the refusal audit event).

**Staff actor.** Plan C's C3 extends `app_audit` and `custody_append`
(`src/database/identity-helpers.sql`, `src/custody/custody-functions.sql`)
with actor kinds `account_user` and `staff` in one edit. Plan B uses the
`staff` kind: `actor_id = app_current_staff_id()` in audit and
`staff:<id>` in custody. A staff function with no bound staff row raises
before writing.

**Binding.** `pnpm staff:grant <email> <role>` creates a row with a null
subject. When no row matches a verified JWT's `sub`,
`staff_bind_subject(email)` binds the one row whose email equals the
JWT's `email` claim (GitHub's verified primary email) and whose subject
is null, and writes `AUDIT_STAFF_SUBJECT_BOUND`. It refuses a disabled
row and a row already bound to another subject; re-granting an email
needs an admin to clear the old subject. The staff GitHub organization
holds only staff, so it is the perimeter; binding an `admin` row sends
an ops alert.

**Sign-ins.** `staff_record_sign_in(iat)` writes `AUDIT_STAFF_SIGNED_IN`
(staff ID, `iat`) when the JWT's `iat` is newer than
`staff.last_sign_in_iat`, so one event per Access login. A valid JWT
with no usable staff row writes `AUDIT_STAFF_ACCESS_REFUSED` (subject,
no email) and gets 403. An invalid JWT gets 403 before any database call
and is counted in Workers Logs (`METRIC_STAFF_JWT_REFUSED`). Failed
Access logins stay in Access's own log; runbook R6 records its retention
on the free plan.

**Task scope.** The task is the intake, assigned to one staff member at
a time, as OnlyHuman's `staff_queue_items.assigned_to` does.
`intakes.assigned_to` (staff ID) and `assigned_at` are set by
`staff_claim_intake(intake_id)`. The intake's next step comes from
`app_intake_next_step(intake_id)`, derived from the intake's and its
requests' states: `scan` and `split_review` and `check` and `attest` and
`file`. The claim refuses with `ERR_STAFF_CLAIM_REFUSED` unless the
caller holds the role for that step (`receiver` for `scan`, `verifier`
for `split_review` and `check`, `attester` for `attest`, `custodian` for
`file`), while another member holds the intake, and while the caller
already holds any open claim: a staff member holds at most one open
claim. Every step function (scan, split review, content check, field
check, attestation, outcome, correction, store and shred) requires the
caller's open claim on the intake and refuses with
`ERR_STAFF_CLAIM_REQUIRED` otherwise, so the role check and the claim
are both in the function that writes. Submitting a step's form clears
the assignment so the next role can claim it, and an `admin` can clear
a stale one (audited). A custodian's claim gives no document view.
The work list shows intake ID, step and age only, no document or signer
data. A staff member sees a request's stamped pages, scans or
envelope image only through `staff_page_view(intake_id, page_id, kind)`
(`kind` one of `upload`, `envelope`, `scan`, `stamped`), callable by a
`receiver`, `verifier` or `attester` for a page in an open intake
assigned to them, and by an `admin` only through the unmatched flow
(B5). It writes `AUDIT_STAFF_DOCUMENT_VIEWED` and returns a 5-minute link
to the files Worker's staff door `/s/{link}`, signed with
`STAFF_FILES_LINK_KEY` (held only by staff and files; signer links keep
`FILES_LINK_SIGNING_KEY` on `/d/`). The signed link binds intake ID,
page ID and object key. At fetch time
`files_resolve_staff_link(intake_id, page_id, staff_id, object_key)`
re-checks that the intake is open, the page is in it, the intake is
still assigned to that staff member and they still hold a permitted
role, re-derives the object key from the
intake or page row (the intake upload, its envelope image, the derived
scan holding the page, or the stamped PDF of the page's request), and
returns nothing on a mismatch. The door answers CORS only for
`STAFF_ORIGIN`. There is no browse-all function. Custodian functions
take a request ID but return no document content.

### Real intake (promotes `src/intake/`)

The match logic plan A wrote for this (`decode-qr-crop.ts`,
`match-intake.ts`, `open-intake.ts`, `complete-intake.ts`,
`render-scan-browser.ts`) moves under the staff Worker. Steps follow
plan 0001's Intake table:

> **Amended 2026-12-29 by [plan 0011](../0011-simpler-intake/plan.md).** The
> pickup log, the split review, the per-page and per-field checks, the
> correction form, the ink checklist and the four work roles are gone, here
> and in the roles and claims sections above.

1. **Pickup** (`receiver`): box, envelope count; `pickups` row; custody
   event on the global chain (`chain = 'pickups'`), so a missing
   envelope shows as a gap.
2. **Open and scan** (`receiver`): envelope image (front and back) and
   contents as separate uploads, postmark date and plant as printed,
   postage kind, return address. Sealed under a per-intake key with a
   mode-neutral intake subject (plan A's hard-coded test subject goes).
   `intakes.mode` is dropped, since one envelope can hold live and test
   pages; retention keys on derived scans and the unmatched clock,
   never on intake mode.
3. **Match** (system): unchanged from plan A (browser crops, server
   decodes with `zxing-wasm`, `intake_match` re-checks account and mode).
   Typed hints stay `manual_code`.
4. **Test-mode codes at the real intake.** A `PT` code logs a
   `test_page.received` custody event on its request's chain, marks the
   intake page for shredding, and does no other work (plan 0001 rule
   that plan A inverted locally).
5. **Split** (system, or `verifier` when pages match more than one
   account): one derived scan per matched request, built by the pdf
   Worker from that request's pages only (plan A's result-file builder:
   `embedPage` and re-encoded images), sealed under the request key by
   the vault. The envelope image stays a separate object on its own
   retention clock and never enters a derived scan. Plan A's refusal of
   multi-request intakes is removed. Once every matched page has its
   derived scan and every unmatched or test page is resolved, the
   intake upload is deleted through plan A's two-step object delete; a
   `delete_data` or account close that reaches an intake before then
   marks it, and the split deletes it at once. The envelope image is
   deleted 90 days after the latest outcome among its requests, or at
   the first `delete_data` or close pass that reaches any of them.
6. **Duplicates and corrected pages** per plan 0001 (accepted, duplicate,
   correction rules; 3-duplicate cutoff).

**intake-dev is retired.** `workers/intake-dev/`, `create-intake-dev-app.ts`,
`intake-dev-worker.ts`, the `pfp_intake_dev` role and its functions go;
`e2e/prototype-loop.e2e.ts`, `pnpm dev` and `pnpm manual` drive the staff
Worker locally with the dev identity. One intake path, not two.
dependency-cruiser's `dev-intake-never-deployed` rule is removed with it.

### Checks, attestation and outcome

- **Content check** (`verifier`): scanned page beside our stamped page,
  per page "matches" or "differs"; differs sends the request to
  `requires_action` / `content_mismatch`.
- **Signature field check** (`verifier`): signed, blank, unclear or
  alternative method per field. Fields are stored in the caller's page
  coordinates; the pdf Worker now records each stamped page's transform
  (`page_codes.stamp_matrix`, six numbers, identity unless the page was
  shrunk to 96%) and the console draws fields through it (plan A
  carry-forward). A blank field sends the request to `requires_action`
  / `blank_field`.
- **Attestation** (`attester`), only if ordered: plan 0001's fixed
  checklist and three outcomes; `attestations` row.
- **Outcome**: `completed` with `signed`, `refused` or `rejected`
  through plan A's `transitionSignatureRequest`, so events, custody and
  charge settlement stay on one path.
- **Frozen accounts** (plan 0001 rule): for an account frozen by plan
  C's `account_freeze` (any reason), staff still log, scan and file its
  envelopes; the content check, field check, attestation and outcome
  functions refuse with `ERR_ACCOUNT_FROZEN`. When plan C records a lost
  dispute (its C6 handling of `charge.dispute.closed` lost), its
  transaction sets `account_freezes.lost_at` and puts a marker 30 days
  out through `putDeadlineMarker`; that pass finds the account by
  `lost_at` and sends its open requests
  and held originals down their `destroy` path unless still frozen for
  another reason or on legal hold. A `staff_suspension` that is never
  cleared also ends: each envelope filed for a frozen account puts a
  marker 90 days after its receipt, and if that pass finds the account
  still suspended and not on legal hold, the request and its original
  go down the same `destroy` path. Test-mode disputes never reach this
  path, since plan C's C6 neither freezes nor sets `lost_at` for them.
- Each of the functions above refuses without the caller's open claim
  on the intake (Task scope); the outcome is written by the role whose
  step concludes it (`verifier`, or `attester` when attestation was
  ordered), under that claim.
- **Corrections** (the role that could have made the entry, holding a
  claim on the intake, which an `admin` re-opens for correction, or an
  `admin`): a `correction` custody event naming `seq`, field, new value and reason
  (`miskeyed`, `wrong_page_match`, `wrong_field_result`,
  `wrong_postmark`, `other`; codes only, no free text, so audit and
  custody hold no personal data). A correction that changes
  status, outcome or a field result fires `signature_request.corrected`,
  added as the tenth event type per plan 0001's Custody record.

### Originals

- **Store or shred** (`custodian`): "File in sleeve" (sleeve number,
  `hold_until = received_at + hold_days`) or "Shred".
  Fires `original.disposed`. Filing and shredding at the end of an
  intake need the custodian's claim on it (step `file`). Later
  shred-list disposals (hold expiry, `delete_data`, unmatched) act on an
  `originals` row whose intake is closed, show no document content and
  keep the role check, row lock and audit. A request reaches internal `closed`
  (`requests.closed_at`) when its outcome is set and its paper has a
  disposition.
- **Shred list**: the custodian's screen lists paper due for shredding
  (destroy within 14 days of outcome, hold expiry, test pages,
  duplicates, unmatched after 90 days, `delete_data`), computed from the
  database when the screen opens. No timer.
- **`extend_original`**: replaces plan A's `not_available_yet`; extends
  `hold_until` before expiry, charges the hold line through plan C's
  billing contract, appends custody, and puts the deadline marker for
  the new `hold_until`.
- **`release_original`**: creates a pending release with a US address
  checked by `verifyAddress` in `src/mail/mail-contract.ts` (plan C
  implements it with Lob; the fake provider answers until then). It goes
  ahead only after `confirmOriginalRelease(session, release_id)`,
  called by plan C's confirm screen. Its definer function calls plan
  C's C2 step-up check, `require_step_up('10 minutes')`, and refuses with
  `ERR_STEP_UP_REQUIRED` unless the session's `step_up_at` shows the
  password, or TOTP when MFA is on, re-entered within the last 10
  minutes (caller MFA stays optional, decision 11; no enrollment needed),
  so the check lives in the function that releases, not its caller. A custodian mails it by USPS Priority
  Mail, records the tracking number; custody ends with
  `original.released`, and that transaction puts the marker for the
  release address's deletion 90 days later. Under legal hold it needs `admin`.

### Admin

`admin` grants and revokes staff roles (audit events), suspends and
unsuspends accounts through `staff_suspend_account(account_id,
reason_code)` (codes `abuse`, `aup_violation`, `fraud`, `other`; no
free text) and `staff_unsuspend_account(account_id)`, SECURITY
DEFINER wrappers that call `app_require_staff_role('admin')` and then
plan C's `account_freeze` or `account_unfreeze` with the literal reason
`staff_suspension` (one freeze mechanism, enforced in the database by
plan C; plan B adds no account columns). `pfp_staff` has no grant on
`account_freeze` or `account_unfreeze`, so no staff path clears a
`dispute` freeze. Admin also cancels a request as staff (`canceled` / `by_staff`, fee refunded per
plan 0004), sets and clears legal hold, runs the unmatched-mail
search, and lists plan C's `refund_owed` admin tasks (money owed back
by hand after close).

**Production admin CLI (B5).** `pnpm admin --production` runs
`scripts/admin.ts` against production, connected with `PFP_ADMIN_URL`
from Rafael's shell (the `pfp_admin_login` of a new `pfp_admin` role
holding the same `admin_*` grants as the local `pfp_admin_dev`; B10b's
provisioning creates it and shows its URL once for his password
manager). Every write goes through the same `admin_*` functions and
their audit. The production CLI never takes a KEK or pepper:
`account:create` and `key:create` refuse with `--production`. In
production an account is made by plan C's signup, or by an `admin` on
the console's "Create test account" screen, where the staff Worker asks
the vault over `VAULT` to generate and wrap the account index key and
hashes the new test key with `API_KEY_PEPPER` (so the staff Worker holds
that pepper too); the key is shown once. Production commands:
`feature:set <account_id> traceability|email_delivery on|off` (new
`admin_set_account_feature`, the only production writer of
`accounts.features`) and `ledger:adjust <account_id> <mode> <cents>
<reason_code>` (new `admin_ledger_adjustment`, through plan C's
`ledger_append` with kind `adjustment`). Without `--production` the
script stays local-only as now.

**Unmatched search** (`admin` only): from inside an unmatched intake,
an exact full signer name and the page count. SQL first bounds the
candidates to requests awaiting return with that page count, at most
200 accounts, and answers "too many candidates" rather than a partial
search when the bound is hit, so the admin narrows it; one vault call
computes the per-account `name_hmac` values for that batch; at most 10
results; audited with the intake ID. The name travels only in a POST
body, and the staff Worker sets `invocation_logs: false` as the files
Worker does.
A search therefore costs one query and one vault call. The first admin is granted by
`pnpm staff:grant <email> admin`, run by Rafael against production with
the owner connection (runbook step R9).

### Receipts and timeline

- `GET /v1/signature_requests/{id}/custody_events`: the timeline every
  account gets (type, time, staff role, corrections). Hashes only for
  `traceability` accounts. Added to the OpenAPI spec; SDKs regenerate.
- At `closed`, for `traceability` accounts, the server builds the
  receipt (request ID, `livemode`, outcome, every event, every scan's
  SHA-256 and the final hash) and the **vault** signs it as a
  JWS (EdDSA, Ed25519, WebCrypto) with `RECEIPT_KEY_LIVE` or
  `RECEIPT_KEY_TEST`, chosen by the request's mode inside the vault.
  The vault reads `livemode` from the payload and refuses unless it
  agrees with that mode, so a mode mix-up cannot yield a live receipt.
  Events after `closed` get signed addenda referencing the receipt's
  final hash.
- Public keys: `/.well-known/paperfulpost-keys.json` (live) and
  `/.well-known/paperfulpost-test-keys.json` (test) on the API Worker,
  read from committed `src/receipts/receipt-public-keys.json`. A test key
  never appears in the live set. Rotation keeps old public keys listed.
- Test helpers' `advance` to `completed` on a `traceability` test
  account now returns a real test-key receipt (plan A left a seam).
- `docs-site/guides/verify-receipt.md`: offline verification guide.

### Time-driven work: the deadlines Worker and its KV gate

A new Worker `pfp-deadlines` (`src/deadlines/`, no route) runs an hourly
cron. The gate is the webhooks sweeper's idea applied to dates:

- **Markers.** KV namespace `DEADLINES`, keys `due:YYYY-MM-DDTHH` (UTC
  hour). A marker names the **end** of its due period: the deadline
  rounded up to the marker's granularity, so every row it covers is due
  by the time it is listed. Any transaction that creates a deadline puts
  the marker **before** its commit, through `putDeadlineMarker` in
  `src/deadlines/deadlines-contract.ts`. An hourly marker names the
  later of the deadline rounded up to the hour and the next hour, so a
  deadline due now is picked up by a pass that starts after the commit.
  Hourly writers: create (`expires_at`), outcome (90-day and
  `scan_retention_days` clocks), filing and `extend_original`
  (`hold_until`), release (address at 90 days), unmatched intake (90
  days), test data (30 days), a frozen account's filed envelope (90
  days), plan C's lost dispute (30 days) and plan C's close (now, 30
  days and 7 years). Rows with fixed windows put a daily marker, which
  names midnight **after** the due day (a log written at 15:00 on day D
  is due at 15:00 on D+7, so its marker is `due:(D+8)T00`): request logs
  (7 days), events (30 days), idempotency keys (at expiry), and plan C's
  short-window tables, whose deletes plan B owns (sessions 7 days after
  expiry, email tokens 1 day, provider events 90 days, account export
  objects 1 day). **The chain renews itself:** after processing each
  retention class, the pass queries, on the connection it already has,
  the earliest remaining row's due time for that class and puts the
  marker for it (rounded up). So 7-year rows (audit, custody, ledger,
  receipts, closed requests) need no marker at each writer: the first
  pass after any write seeds the class, and every write that creates
  such a row also creates a nearer deadline (expiry, outcome, close or
  the request log's 7 days). Only plan C's close (7 years) and staff
  disable (7 years) put a yearly marker directly, since neither is always
  followed by other work. `putDeadlineMarker` reads first and puts only when absent,
  remembers written keys per isolate, and treats a KV 429 as success
  (KV returns it only because the same key was just written). Any other
  failure aborts the transaction, so a deadline never exists without
  its marker; a marker without a commit only causes one empty pass.
- **Pass.** Each hour the Worker lists `due:` keys up to the current
  hour (one KV list). None due: it returns without opening a database
  connection. Due: it runs a bounded pass (500 items per kind), then
  deletes only markers for hours before the hour its query started, and
  only after success, so a marker put during the pass survives; it puts
  the next hour if a class hit its bound, and the next marker per class
  as above otherwise.
- **What a pass does**: expire requests past `expires_at` (refunds per
  plan 0004, `signature_request.expired`, puts the `OUTBOX_STATE` marker
  so webhooks flow); delete signer name, address, return address, email,
  envelope image and both PDFs 90 days after the outcome; delete scans
  at `scan_retention_days`; delete test-mode data at 30 days, events at
  30 days, request logs at 7 days, expired idempotency keys, plan C's
  short-window rows and account export objects; the lost-dispute and
  suspension destroy paths; data deletion
  after close (below); the release address 90 days after release; the
  intake upload after its split; purge audit and custody rows past 7
  years (`pfp_purge`); and, when due, the other 7-year rows:
  closed requests and their child rows (attestations, originals,
  receipts and addenda, postal events) 7 years after `closed_at`,
  ledger entries and top-ups 7 years after entry, legal acceptances and
  `account_freezes` 7 years after the account's close, the closed
  account row (business name) 7 years after `closed_at`, and a disabled
  staff row's email 7 years after `disabled_at` (its ID stays for
  audit). Anything under legal hold
  is skipped. Object deletes follow plan A's `request_delete_data` /
  `request_object_removed` two-step, so a failed R2 delete is retried.
- **Database roles**: `pfp_deadlines` (definer functions only:
  `deadline_expire_due`, `retention_due`, `retention_mark_removed`) and
  the existing `pfp_purge`, each with its own login and Hyperdrive config.

Rejected: Queues delayed messages (12-hour maximum delay, so a 90-day
clock needs a chain of messages that is always in flight); a daily
database query (breaks principle 1, the idle rule plan A handed over).

### Deletion and account close

- `delete_data` now also queues the held original for the custodian's
  shred list; blocked under legal hold (already in plan A's function,
  extended).
- **After account close.** Plan C owns close (revoke keys, cancel open
  requests, refund to card, resumable, `closed_at`) and calls
  `putDeadlineMarker` in the transaction that sets `closed`, for now
  and for `closed_at` plus 30 days and 7 years. Plan B's next pass
  deletes the request data of the account's requests that have an
  outcome, unless on legal hold, and queues held originals for shred. A
  tracked return must be requested and confirmed before close (plan C's
  close flow lists pending releases); there is no return after close.
  Close does not wait for requests in flight: staff finish them (or,
  for a frozen account, the frozen-account rules above resolve them),
  and each one's data is deleted on the pass after its outcome. The pass
  30 days after close deletes the `account_users` row (email, password
  hash, MFA secret, recovery codes) and the profile columns (website,
  use case, support contact). The business name, ledger, legal
  acceptances, audit, custody and receipts stay 7 years, then the
  pass deletes them when due (above). Audit
  event `AUDIT_ACCOUNT_DATA_DELETED`. Plan B cancels and refunds
  nothing.

### IMb and IV-MTR (last, droppable)

`src/postal/encode-imb.ts` from USPS-B-3200 (CRC-11, codeword
conversion, character table) tested against the spec's published
examples; the cover sheet prints the IMb with a fresh serial per
generation when `USPS_MAILER_ID` is set, and prints nothing otherwise.
The deadlines Worker pulls IV-MTR once a night only while a `due:`
marker of kind `imb` exists (set when a cover sheet with an IMb is
issued for an open request), writes `postal_events`, and fires
`signature_request.updated` / `return_in_mail` on the first physical
scan. If decision B4 (Mailer ID) is not in place when B13a would start,
both units move to v1.1 and the cover sheet ships without a barcode, as
plan 0001 allows.

### First production deploy

**Config (B10a).** Plan B owns every `env.production` block and every
`scripts/deploy-order.json` row, plan C's Worker (`pfp-auth`) and
plan C's bindings on every Worker included; plan C edits only local
blocks. B10a writes all of them on day 1, from this table and plan C's
"Bindings and secrets for plan B", with placeholder IDs of the form
`"pending:<resource name>"` that provisioning (R7) fills from
`workers/production-ids.json`. For a Worker whose folder does not exist
yet (`workers/auth/`, `workers/staff/`, `workers/deadlines/`), B10a
creates its `wrangler.jsonc` holding only `name`, `workers_dev: false`,
`preview_urls: false` and the `env.production` block; the unit that
builds the Worker (C2, B1, B8) adds `main` and the local block around
it. Wrangler environments do not inherit bindings, so
each `workers/*/wrangler.jsonc` gets a full `env.production` block:
`name` equal to the top-level name (so service bindings keep resolving
`pfp-vault` and `pfp-pdf` without the `-production` suffix), Hyperdrive
IDs, KV IDs, queues, R2 bucket, rate limits, vars, and routes:

| Worker | Production route | Bindings beyond plan A's local set |
|---|---|---|
| `pfp-api` | `app.paperfulpost.com` (custom domain) | `DEADLINES` KV; docs site assets; plan C's `AUTH`, `DB_PROVIDER`, `EMAIL`, `TASKS` (`pfp-tasks`, dead letter `pfp-tasks-dlq`), `OPS_ALERTS` KV, vars (`OPERATOR_ALERT_EMAIL` among them) and rate limits |
| `pfp-auth` | none, service binding only | plan C's `DB_AUTH`, `VAULT`, `EMAIL`, `DEADLINES` KV (for `putDeadlineMarker`), `OPS_ALERTS` KV, vars (`OPERATOR_ALERT_EMAIL` among them), rate limits |
| `pfp-files` | `files.paperfulpost.com` (custom domain) | `STAFF_ORIGIN` var for CORS |
| `pfp-staff` | `staff.paperfulpost.com` (custom domain, behind Access) | `DB_STAFF`, `VAULT`, `PDF`, `DOCUMENTS`, `OUTBOX_STATE`, `DEADLINES`, `WEBHOOK_QUEUE`, `ACCESS_AUD`, `ACCESS_TEAM_ORIGIN`, `EMAIL` and `OPS_ALERTS` KV and the `OPERATOR_ALERT_EMAIL` var (admin-bind alert), `RL_STAFF_CONNECTION` rate limit (120 a minute); `invocation_logs: false` |
| `pfp-deadlines` | none, hourly cron | `DB_DEADLINES`, `DB_PURGE`, `DOCUMENTS`, `DEADLINES`, `OUTBOX_STATE`, `WEBHOOK_QUEUE`, `VAULT`, `EMAIL` and `OPS_ALERTS` KV (alerts) |
| `pfp-webhooks` | none | as local, real IDs; `EMAIL` and `OPS_ALERTS` KV (alerts) |
| `pfp-vault` | none, `workers_dev: false` | secrets only |
| `pfp-pdf` | none, `workers_dev: false` | as local |

`src/env/worker-config.test.ts` is extended: every Worker folder under
`workers/` (except `intake-dev` until B2 removes it) has an
`env.production` block, every local binding name also appears in its
production block (so a binding plan C adds locally that B10a missed
fails CI, and plan B adds the production half), no production block
names a local ID, a production ID is either a real ID or the
`pending:` form, and once `workers/production-ids.json` names a
resource no block may still hold its `pending:` form. Only the
three named hosts have routes, `pfp-vault`, `pfp-pdf`, `pfp-webhooks`,
`pfp-deadlines` and `pfp-auth` have none, every Worker (the three new
ones included) has `workers_dev: false` and `preview_urls: false`, no
production block sets a `DEV_` variable, and `scripts/deploy-order.json`
names all eight production Workers, each once, in the fixed order vault,
pdf, auth, webhooks, deadlines, files, staff, api, and every folder
with a production block. The deploy script refuses any `pending:` ID,
deploys the table's Workers in order, skips (and prints) a Worker whose
`main` is not set yet, and refuses when a Worker it would deploy binds
one it skipped, naming both. It also
checks that no file under `.github/workflows/` references a production
secret name (`CLOUDFLARE_API_TOKEN`, `NEON_OWNER_URL`, `NEON_API_KEY`,
`PFP_SMOKE_TEST_KEY`) or `wrangler deploy --env production`.

**Provisioning (B10b).** `scripts/provision-production.ts`, run once by
Rafael with `wrangler login` and `NEON_OWNER_URL` in his shell:

1. R2 bucket `pfp-documents` with location hint `enam` (R2 offers no US
   jurisdiction; the hint keeps data in North America, noted against
   decision 20) and no versioning.
2. KV namespaces `pfp-outbox-state`, `pfp-deadlines`, and plan C's
   `OPS_ALERTS` namespace.
3. Queues `pfp-webhooks` (message retention 4 days, as plan A requires),
   `pfp-webhooks-dlq`, and plan C's `pfp-tasks` and `pfp-tasks-dlq`.
4. Database: `applyDatabase` (roles, migrations, definitions) as the
   owner; then creates logins `pfp_app_login`, `pfp_public_login`,
   `pfp_queue_webhooks_login`, `pfp_staff_login`,
   `pfp_deadlines_login`, `pfp_purge_login` and plan C's
   `pfp_auth_login`, `pfp_provider_login` with random passwords
   generated in memory and never printed, and `pfp_admin_login` (role
   `pfp_admin`, the production admin CLI), whose URL is shown once for
   Rafael's password manager as `PFP_ADMIN_URL`; then
   `bound-login-sessions.sql` (plan A carry-forward). `pfp_admin_dev`
   gets no login in production.
5. One Hyperdrive config per login (caching disabled, since RLS settings
   are transaction-local), created through the Cloudflare API with the
   in-memory password only in the request body, never on a command line.
6. Writes every resource ID to `workers/production-ids.json` (IDs are
   not secrets) for the commit that fills the `env.production` blocks.

The script is idempotent: an existing resource is looked up, not
recreated. `scripts/apply-production-database.ts` reruns step 4 without
logins for later migrations. Before migrating it creates a Neon branch
`pre-migrate-<short sha>` through the Neon API as the restore point,
with no compute endpoint and a Neon `expires_at` 7 days out. The deploy
script deletes that branch once the post-deploy smoke test passes, and
on every run deletes any `pre-migrate-` branch older than 7 days, so no
copy of production data outlives the 7-day window (a deploy with no
smoke step, such as B12, leaves its branch to the expiry). It prints
migration names only, never query results. Migrations
are expand-then-contract, so the Workers still running survive the gap
between migrate and deploy; a contract step ships in a later deploy.

**Secrets (B10b).** `scripts/put-production-secrets.ts`, run only by
Rafael on his machine, never in an agent session. It decides per secret
**name** across all Workers, not per Worker: it first reads every
deployed Worker's existing names with `wrangler secret list --env
production`, then for each name in the table below compares the
Workers that should hold it with those that do. It never regenerates
or overwrites an existing value, KEKs included, and is safe to rerun as
plan C's vendor secrets and new Workers arrive:

- Held by every Worker that needs it: nothing.
- Held by none: a generated secret is created once with WebCrypto,
  shown once for his password manager (the escrow copy, decision 19),
  and piped to `wrangler secret put --env production` on **every**
  Worker that needs it in the same run; a vendor-issued secret (Stripe,
  Lob, Turnstile, USPS IV-MTR) is pasted from the vendor's dashboard,
  read without echo, and put the same way. A blank answer skips the
  name until the next run.
- Held by some Workers and missing on others (a shared name such as
  `PAGE_CODE_PEPPER`, `API_KEY_PEPPER`, `SESSION_PEPPER`,
  `STAFF_FILES_LINK_KEY`, `FILES_LINK_SIGNING_KEY`,
  `SIGNER_LINK_PEPPER` or `WEBHOOK_SECRET_KEK`, or any other name more
  than one Worker holds, when a Worker such as `pfp-staff` or
  `pfp-auth` is new): never generated. The script names the Workers
  missing it and asks him to paste the escrowed value (hidden input),
  then puts it to those Workers only; a blank answer stops the run with
  that name and Worker, since a fresh value would split the secret.

Tests with a fake `wrangler`: a second run with every name present
calls `secret put` zero times; a fresh run puts one identical value of
each shared generated name to every holder; `PAGE_CODE_PEPPER` present
on api and missing on staff prompts for the escrowed value, generates
nothing and puts it only to staff.

| Secret | Worker | Escrow needed |
|---|---|---|
| `DOCUMENT_KEK`, `ACCOUNT_SECRET_KEK`, `ACCOUNT_KEY_KEK` | vault | Yes: loss loses every document and HMAC key |
| `WEBHOOK_SECRET_KEK` | vault (and webhooks, as plan A wired it) | Yes |
| `RECEIPT_KEY_LIVE`, `RECEIPT_KEY_TEST` | vault | Yes; public halves written to `src/receipts/receipt-public-keys.json` |
| `PAGE_CODE_PEPPER` | api, staff | Yes: loss orphans every page in the mail |
| `API_KEY_PEPPER` | api, files, auth (plan C), staff (test account screen, B5) | Recommended; loss forces key reissue |
| `SIGNER_LINK_PEPPER`, `SIGNER_SESSION_KEY` | api, files | Recommended; loss forces link reissue |
| `FILES_LINK_SIGNING_KEY` | api, files | No: rotate freely |
| `STAFF_FILES_LINK_KEY` | staff, files | No: rotate freely |
| `IV_MTR_CREDENTIALS` | deadlines | No: pasted from USPS (only once decision B4 holds) |
| Plan C's list ("Bindings and secrets for plan B": auth and session peppers, `SIGNUP_LINK_KEY` generated; Stripe, Lob, Turnstile pasted) | api, auth | As plan C states |
| `OPERATOR_ALERT_EMAIL` (a var, as plan C lists it, not a secret; set here so one run covers it) | api, auth, webhooks, deadlines, staff (plan C's C1 sender) | No |
| `NEON_OWNER_URL`, `NEON_API_KEY`, `PFP_ADMIN_URL`, `PFP_SMOKE_TEST_KEY` (and his `wrangler login`) | Rafael's machine only; never in GitHub or an agent session | Rafael's own records |

The script carries plan C's secret names, so each run sets whatever is
still missing.
`STATIC_IP_RELAY_*` stays unset (the relay host is plan C's).

**Deploy (script B10b).** `pnpm deploy:production`
(`scripts/deploy-production.ts`), run only by Rafael on his own machine
with his `wrangler login` and the Neon owner URL in his shell: refuse
unless on a clean `main` whose commit passed the `ci` workflow, build
SPAs and docs, `check-logpush.ts` and `check-access.ts`,
`apply-production-database.ts` (Neon snapshot, then migrate), then
`wrangler deploy --env production` for the Workers in
`scripts/deploy-order.json`, in its order, then the smoke test once B11
has landed it. The first deploy (B12) runs after B2 retires intake-dev
and deploys vault, pdf, webhooks, files and api, plus auth, staff and
deadlines if their units have merged; it runs before B11, so it has no
smoke step, which the runbook states.
GitHub environment required reviewers need GitHub Enterprise for a
private repository (docs.github.com, "Managing environments for
deployment"), so CI holds no production secret and has no deploy
workflow; it only runs checks. Agents never hold these values; they
push to `main` and Rafael reads the diff before he deploys. Decision
B6.

**Smoke (B11).** `e2e/production-smoke.e2e.ts`, run by the deploy script
with `PFP_SMOKE_TEST_KEY` from Rafael's shell (a test-mode key of a dedicated smoke account,
created on the console's "Create test account" screen (B5) or by plan
C's signup, with `pnpm admin --production feature:set <id> traceability
on`, at runbook step R10): create a
test request,
open the signer page and PDF link, advance to `completed`, find the
`completed` event through `GET /v1/events` (webhook delivery stays
covered by the local e2e; no smoke endpoint and no fetch-guard
exception), read the receipt against the test key set and fail if it verifies against the
live set, load `staff.paperfulpost.com` unauthenticated and expect the
Access redirect, check security headers on all three hosts. It also
checks a deployed pdf Worker's CPU-limit failure maps to
`pdf_unprocessable` (plan A carry-forward) with the oversized fixture.

**Operations (B11).**

- `scripts/check-logpush.ts` (plan A carry-forward): lists the
  account's Logpush jobs through the Cloudflare API and fails the deploy
  if any job exports Workers trace events, since a log destination is a
  processor and request paths may hold signer link IDs.
- `scripts/check-access.ts`: reads the Access application for
  `staff.paperfulpost.com` through the Cloudflare API and fails the
  deploy unless its only login method is the GitHub identity provider
  (one-time PIN off), its only include rule is the staff GitHub
  organization, and its session duration is at most 24 hours.
- **Ops alerts**: plan C builds the operator alert sender in C1
  (`src/ops-alerts/`, over its `src/email/` module, to
  `OPERATOR_ALERT_EMAIL`, one email per code per hour by a KV key, codes,
  counts and IDs only); plan B only calls it. Plan B fires it on `METRIC_EVENTS_HORIZON_HELD` (plan A said
  plan B alerts on it), a webhook dead letter and a failed deadlines
  pass, and when an `admin` staff row is bound to a subject. A failed
  deploy or smoke run stops the script on Rafael's terminal.
- Docs site (plan A carry-forward): `dist-docs/` served by the API
  Worker's assets under `/docs`, not a separate R2 bucket (one fewer
  resource).

### Shared touch points with plan C

Plan C runs concurrently. Files both plans edit, and the rule for each:

| File | Plan B change | Rule |
|---|---|---|
| `drizzle/` migrations and `meta/_journal.json` | B's tables | Whoever merges second regenerates its migration on top (`pnpm db:generate`) before merge |
| `src/database/function-grants.json`, `create-roles.sql`, `base-policies.sql`, `apply-database.ts` `DEFINITION_FILES` | new roles and functions | Append only; the second merge resolves by keeping both |
| `app_audit` (`src/database/identity-helpers.sql`) and `custody_append` (`src/custody/custody-functions.sql`) | uses the `staff` actor kind | Plan C's C3 adds the `account_user` and `staff` kinds in one edit; B lands after it |
| `src/audit/audit-shared.ts`, `src/errors/errors-shared.ts`, `src/events/events-shared.ts`, `src/copy/copy-drafts.json`, `docs/glossary.md` | new constants and keys | Append only |
| `workers/*/wrangler.jsonc`, `scripts/deploy-order.json` | Every `env.production` block and deploy-order row, plan C's `pfp-auth` and bindings included, written by B10a with `pending:` IDs that R7 fills | B10a lands first (day 1); plan C edits only local blocks (C2 adds `main` and the local block to the `workers/auth/wrangler.jsonc` B10a created, C13 the rest); a local binding missing from production fails CI and plan B adds it |
| `scripts/put-production-secrets.ts`, `scripts/provision-production.ts`, `docs/runbooks/first-deploy.md` | the secret, login, queue and Worker lists; external setup steps | B carries every binding, secret, login and outside step in plan C's "Bindings and secrets for plan B", `pfp-auth` and `pfp-tasks` included |
| Freeze (plan C's `account_freeze`, `account_unfreeze`) | B5's `staff_suspend_account` and `staff_unsuspend_account` wrappers (admin only) call them with `staff_suspension`; B3 and B4 functions refuse staff checks on a frozen account | Plan C owns the state (one row per dispute, live mode only; `account_unfreeze` clears one dispute's row and never a lost one) and its database enforcement and grants `pfp_staff` nothing on them |
| Close (plan C's close sequence, `closed_at`) | B9 deletes request data, and 30 days after close the user row (email, password hash, MFA secret, recovery codes) and website, use case, support contact; business name, ledger, acceptances, audit and custody kept 7 years | Plan C cancels what is cancelable, refunds and calls `putDeadlineMarker` (now, 30 days, 7 years) when close completes, without waiting for requests in flight; B does neither, and deletes an in-flight request's data on the pass after its outcome |
| `src/deadlines/deadlines-contract.ts` `putDeadlineMarker` | B8 defines it (markers name the end of the due period; each pass renews the next marker per retention class); B9 owns every retention delete, plan C's short-window tables and export objects included | Plan C calls it when close completes (now, 30 days, 7 years), when a live dispute is lost (30 days), and on write for sessions, email tokens, `provider_events` and export objects |
| Step-up for release | `confirmOriginalRelease` calls `require_step_up('10 minutes')` (B4); MFA enrollment not required | Plan C's C2 `step_up_at` and `require_step_up(interval)`: password, or TOTP when MFA is on |
| Operator alerts (`src/ops-alerts/`) | B11 calls the sender; the staff Worker gets `EMAIL`, `OPS_ALERTS`, `OPERATOR_ALERT_EMAIL` for the admin-bind alert | Plan C builds it (C1) |
| `accounts.features` (`traceability`, `email_delivery`) | B5's `admin_set_account_feature`, run by `pnpm admin --production feature:set` | Plan C reads `email_delivery`; only B5 writes features |
| Ledger `adjustment` | B5's `admin_ledger_adjustment`, run by `pnpm admin --production ledger:adjust`, through `ledger_append` | Plan C owns `ledger_append` and the kind |
| `src/crypto/crypto-contract.ts` TOTP helpers | Not used: staff MFA is GitHub's through Access | Plan C drops "staff MFA reuses them" |
| `src/billing/billing-contract.ts` | settle names `attestation_done`, `hold_filed`, `release_accepted` | Plan C owns prices and lines (`attestation`, `hold`, `release`); B adds only settle-event names |
| `src/mail/mail-contract.ts` | calls `verifyAddress` | Plan C defines and implements it; B uses the fake |
| `src/files/` | staff links and `STAFF_ORIGIN` CORS | Plan C's dashboard links use the same check unchanged |
| `openapi.json`, SDKs | `custody_events` route, `corrected` event | `pnpm openapi:emit` and `pnpm sdks:generate` rerun by the second merge |

Plan B calls plan C contracts that may not exist yet: `account_freeze`
(B5), `verifyAddress` and the step-up time (B4), the alert sender
(B11); plan C calls `confirmOriginalRelease` and `putDeadlineMarker`.
Once both land, a cross-plan test closes an account with no other
deadline and asserts its request data is deleted on the next pass.
Each plan fakes the other's side in tests; whichever lands second wires
them.

### Schedule toward 2026-12-24

| Day | Agents | Rafael (runbook) |
|---|---|---|
| 12-21 | ASR round 1 and revision | R1 to R6 |
| 12-22 | B1, B8, B10a, B10b, B7 and B5's production admin CLI in parallel; then B2, B3 | R7 to R9; once B2 has retired intake-dev, runs the first deploy (B12) of plan A's API in test mode |
| 12-23 | B4, the rest of B5, B9, B6a, B6b, B11 | R10, R11; runs `pnpm deploy:production` after merges; walks a test envelope through the console |
| 12-24 | Verification rounds; B13a and B13b if decision B4 holds | Live mode opens when plan C's gates and decisions 9, 14 and 20 hold |

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| B1 | Staff identity: `staff`, `staff_roles`, `pfp_staff`, `app_require_staff_role`, subject binding, sign-in audit, Access JWT check, local dev identity, staff Worker shell and SPA entry (`workers/staff/`, `src/staff/`, `staff.html`, `vite.staff.config.ts`), catalog test | Opus | Auth and permission logic; a missed role check exposes every account's documents | 220k |
| B2 | Real intake: pickup, envelope upload, mode-neutral sealing, match promoted from `src/intake/`, intake claim (`assigned_to`), split into derived scans and intake upload deletion, test-code logging, duplicates, files staff door, intake-dev retired, e2e loop and `pnpm manual` moved | Opus | Cross-account split and task-scoped document access are the insider controls | 360k |
| B3 | Content check, field check through `stamp_matrix` (pdf Worker records it), attestation, outcome, corrections, `signature_request.corrected`, frozen-account refusals | Opus | A wrong field mapping or transition gives a caller a false outcome | 280k |
| B4 | Originals: file, shred list, `original.disposed`, `closed`, `extend_original`, `release_original` with step-up check, legal-hold release by admin | Opus | Physical custody and money for holds and releases | 220k |
| B5 | Admin: role grants, admin-only suspension wrappers over plan C's freeze, staff cancel, legal hold, bounded unmatched search, list of plan C's `refund_owed` admin tasks, `pnpm staff:grant`; `pnpm admin --production` with `pfp_admin`, `admin_set_account_feature`, `admin_ledger_adjustment` (no KEK or pepper input); "Create test account" screen through the vault | Opus | Privilege changes, a cross-account search and a production write path for money and features | 230k |
| B6a | Console screens: pickup, new envelope, match, split review (pdf.js sandbox reused) | Sonnet | Forms over B1 and B2 functions, following plan A's intake page | 180k |
| B6b | Console screens: content and field check, attestation, custodian, shred list, unmatched, corrections, admin | Sonnet | Forms over B3 to B5 functions | 220k |
| B7 | Custody timeline route, receipts and addenda signed in the vault, key sets at `/.well-known/`, test-key receipts in `advance`, verification guide | Opus | Signing keys; a test receipt must never verify as live | 200k |
| B8 | Deadlines Worker, `DEADLINES` KV gate, `putDeadlineMarker` (read first, 429-safe), markers named for the end of the due period, per-class self-renewing markers, expiry transitions | Opus | The idle-cost rule and a race-free gate; first scheduled writer of request state | 190k |
| B9 | Retention deletion and purge, 7-year deletes, `delete_data` shred link, lost-dispute destroy path, data deletion after close | Opus | Retention, deletion and legal hold are named Opus triggers | 260k |
| B10a | Every `env.production` block and route (plan C's Worker and bindings included, `pending:` IDs), `scripts/deploy-order.json` with all eight Workers, worker-config test | Sonnet | Mechanical config pinned by the extended config test | 110k |
| B10b | Provisioning script (plan C's queues included), production database apply with Neon snapshot, login roles and Hyperdrive, secrets script deciding per name across Workers, deploy script with snapshot branch cleanup, `check-access.ts`, `docs/runbooks/first-deploy.md` | Opus | The credential boundary between agents and production data; a wrong grant or printed password is silent and lasting; the deploy script is the production gate | 260k |
| B11 | Production smoke, Logpush check, ops alert calls to plan C's sender, docs site under `/docs` | Sonnet | Test and script work against fixed shapes | 120k |
| B12 | First deploy support: the agent steps of the runbook, A4 precondition check, reading Rafael's deploy output | Sonnet | Reads results; no secrets | 60k |
| B13a | IMb encoder from USPS-B-3200 and its cover sheet print | Opus | Codeword and CRC math where a bug prints barcodes that silently never scan | 90k |
| B13b | IV-MTR pull behind an `imb` marker, `postal_events`, `return_in_mail` | Sonnet | One vendor API behind B8's gate; the math is B13a's | 90k |
| R | ASR rounds (3 expected, 4 taken so far, about 110k each) | Opus | Auth, personal data, retention, external data flows | 440k |
| A | Author revisions across ASR rounds (4 taken so far) | Opus | Same | 160k |
| V | Verification, 8 rounds of about 45k (B1; B2 with B6a; B3; B4, B5 with B6b; B7; B8 with B9; B10 to B12; B13) | Opus | Same triggers | 360k |
| | **Total** | | | **4.05M** |

Plan 0001 gave these units 630k plus review lines, and plan A moved 420k
of it forward. This plan is larger because it adds the first deploy
(B10 to B12, 550k, not in any parent unit), the deadlines Worker, the
timeline route, corrections and ops alerts, which plan 0001 specified but
assigned to no unit. Recorded so the retrospective can see it.

Round 4 (asr-04.md) is one more ASR round and author revision than
the R and A lines first assumed; they now carry 440k and 160k (was 330k
and 120k), and the overrun is recorded for the retrospective. Under
asr.md a fifth round without approval goes to Rafael.

**Dependencies and concurrency.**

- Start as soon as this plan is approved, in parallel with each other
  and with all of plan C: **B1, B8, B10a, B10b, B7, B13a**, and B5's
  production admin CLI (it touches no staff code).
- After B1: B2, the rest of B5. After B2: B3, B6a. After B3: B4, B6b
  (B6b also needs B4 and B5). After B8: B9, B13b. After B10a, B10b and
  B2 (intake-dev retired): B12 (first deploy of what exists), then B11.
- Plan C overlap: B1 (staff actor kind from C3), B4 (billing settle
  names, `verifyAddress`, step-up check), B5 (`account_freeze`), B9 (close and dispute markers), B10a
  and B10b (wrangler blocks, plan C's bindings, secrets and logins), B11
  (alert sender). B2, B3, B6a, B6b, B7, B8, B13a and B13b
  touch no plan C file beyond the append-only lists above.

## Data model changes

One migration per unit that changes tables, each with a down file, as
plan A's `drizzle/down/`. Generators in the same commit (rule 5).

Every new table a caller can reach (`attestations`, `originals`,
`receipts`, `receipt_addenda`, `postal_events`) carries `account_id` and
`mode`, not null, with a composite foreign key to `requests (id,
account_id, mode)` (a unique constraint on those three is added to
`requests` if absent), and is added to the `account_mode_isolation`
list in `src/database/account-policies.sql`, so the existing catalog
test covers it.

| Table or field | Unit | Generator | Rollback |
|---|---|---|---|
| `staff` (id, email, access_subject unique and nullable until bound, last_sign_in_iat, created_at, disabled_at) | B1 | `src/staff/generate-staff.ts` | drop table |
| `staff_roles` (staff_id, role in the five, granted_by, granted_at, revoked_at) | B1 | `src/staff/generate-staff-role.ts` | drop table |
| `pickups` (id, box, picked_up_at, envelope_count, staff_id) | B2 | `src/intake/generate-pickup.ts` | drop table |
| `intakes`: drop `mode`; add pickup_id, envelope_object_key, postmark_date, postmark_text, postage_kind, return_address_sealed, received_by, assigned_to (staff ID, nullable), assigned_at, upload_delete_due, state adds `unmatched`, `split` | B2 | `generate-intake.ts` extended, every state | restore `mode` as `'test'` (down refuses if any live page exists) |
| `intake_pages`: add content_result, derived_scan_file_id, duplicate, test_page, shred_due | B2, B3 | with intakes | drop columns |
| `page_codes.stamp_matrix` (real[6], default identity) | B3 | `generate-page-code.ts` | drop column |
| `signature_fields.result` values gain `alternative_method`; `checked_by` | B3 | `generate-signature-field.ts` | drop column, narrow check |
| `attestations` (request_id, account_id, mode, staff_id, checklist jsonb, outcome, attested_at) | B3 | `src/intake/generate-attestation.ts` | drop table |
| `originals` (request_id, account_id, mode, status held, destroyed, released, sleeve, hold_until, destroyed_at, release_address_sealed, release_status, release_confirmed_at, tracking_number) | B4 | `src/originals/generate-original.ts`, every status | drop table |
| `requests.closed_at` | B4 | `generate-request.ts` | drop column |
| `receipts` (request_id, account_id, mode, jws, final_hash, created_at), `receipt_addenda` (request_id, account_id, mode, seq, jws) | B7 | `src/receipts/generate-receipt.ts` | drop tables |
| `postal_events` (request_id, account_id, mode, occurred_at, facility_zip, operation, kind) and `requests.imb_serial` | B13b, B13a | `src/postal/generate-postal-event.ts` | drop |

Removed in B2: intake-dev functions and the `pfp_intake_dev` grants
(the role itself stays in `create-roles.sql` until a later cleanup, since
roles are cluster-level and never dropped by a down migration).

New database roles: `pfp_staff`, `pfp_deadlines` (in `create-roles.sql`
and `base-policies.sql`). `pfp_purge` gets its first grants (B9).

## Tests

All integration tests in vitest with PGlite or Postgres 16 unless named.

- Every `staff_*` definer function calls `app_require_staff_role`
  (catalog). Alarms on a staff function without a role check.
- A staff member without the role gets `ERR_STAFF_ROLE_REQUIRED` from
  each custody action; a disabled staff member gets it from all.
  Alarms on role bypass.
- `staff_page_view` for a page not matched in the given open intake, or
  in a closed intake, or by a `custodian`, returns nothing and writes no
  link. A verifier with the role but no claim on the intake gets
  nothing, a second verifier cannot claim or view while the first holds
  it, and a link stops resolving once the claim is cleared. Alarms on
  browse-all access.
- Claims are bound to the step and to one at a time: a `receiver`
  cannot claim an intake at the `attest` step, a `verifier` cannot
  claim one at `scan`, and a staff member holding one open claim is
  refused a second (`ERR_STAFF_CLAIM_REFUSED`). Each step function
  (scan, split review, content check, field check, attestation,
  outcome, correction, store, shred) called with the right role but no
  claim on that intake refuses with `ERR_STAFF_CLAIM_REQUIRED` and
  writes nothing; a correction on a closed request needs an admin's
  re-open or the `admin` role. Alarms on false outcomes from staff who
  never held the task.
- Cross-account: a key of account A (and a test key of account B
  against B's live request) calling `GET /v1/signature_requests/{id}/custody_events`,
  `extend_original` and `release_original` on account B's request, and
  a session of A calling `confirmOriginalRelease` on B's release, get
  `resource_missing` and write nothing.
  `src/database/cross-account-access.test.ts`'s `fillMode` fills the new
  tables. Alarms on cross-tenant reads and writes.
- The catalog test holds exactly the three exempt `staff_*` functions;
  a fourth without a role call fails it.
- A validly signed staff link for an open intake whose object key
  belongs to another intake or account returns 404. Alarms on a forged
  or buggy link reading any object.
- A staff document view and a pickup write audit and custody rows naming
  that staff ID. Alarms on staff actions without an actor.
- Every staff document view writes `AUDIT_STAFF_DOCUMENT_VIEWED`. Alarms
  on unaudited access.
- A staff link fails on `/d/`, a signer link fails on `/s/`, and a staff
  link returns 404 once its intake closes or its staff member is
  disabled. Alarms on links outliving their task.
- `staff_bind_subject` binds a granted email once; a second subject
  with the same email, and a disabled row, are refused. A new `iat`
  writes one `AUDIT_STAFF_SIGNED_IN`; a valid JWT with no staff row
  writes `AUDIT_STAFF_ACCESS_REFUSED`. Alarms on identity takeover and
  missing login evidence.
- Staff Worker: no JWT, a JWT with the wrong `aud`, `iss`, an expired one
  and one signed by an unknown key all get 403 before any database call.
  Alarms on Access bypass.
- A deployed config with `DEV_STAFF_EMAIL` refuses to start. Alarms on
  the dev identity reaching production.
- An intake with pages of two accounts splits into two derived scans,
  each holding only its own pages and no envelope image. Alarms on
  cross-account leakage.
- A `PT` code at the real intake logs and marks for shredding with no
  check screens offered. Alarms on staff working test mail.
- A page code from another account or mode matches nothing (plan A's
  test kept through the promotion).
- Field check on a page stamped at 96% draws the field at the
  transformed position (compares against the stamped PDF's own
  rendering). Alarms on the shrink transform being skipped.
- A blank field and a differing page each move the request to the right
  `requires_action` detail; a correction that fixes them fires
  `signature_request.corrected` and cures it.
- A duplicate of an accepted page is logged, kept as scan only, and does
  not change the outcome.
- Store fires `original.disposed`; a request reaches `closed` only with
  outcome and disposition.
- `extend_original` after `hold_until` refuses; `release_original`
  without confirmation never appears on the custodian's list; a release
  under legal hold without `admin` fails.
- `staff_suspend_account` calls `account_freeze` with
  `staff_suspension`; a `verifier` is refused; `pfp_staff` cannot
  execute `account_freeze` or `account_unfreeze` (catalog). For a
  frozen account, check, attestation and outcome functions refuse with
  `ERR_ACCOUNT_FROZEN` while pickup, scan and filing work; a lost
  dispute's marker sends its requests down the destroy path, and an
  envelope filed for an account still suspended 90 days after receipt
  goes down it too. Alarms on staff working a frozen account and on
  suspended accounts' mail kept forever.
- `confirmOriginalRelease` refuses without a step-up (password, or TOTP
  when MFA is on) in the last 10 minutes. Alarms on release from a
  stolen session.
- The unmatched search needs `admin` (a `verifier` is refused), an
  exact name and a page count, bounds candidates at 200 accounts with
  one vault call, caps at 10 and writes an audit event naming the
  intake.
- A receipt verifies against the live key set and fails after one byte
  changes; a test receipt says `livemode: false` and fails against the
  live set; the vault refuses a `livemode: false` payload in live
  context. Alarms on forged or test-as-live receipts.
- An account without `traceability` gets no hashes and no receipt.
- Deadlines: with no `due:` marker the pass makes no database call (a
  database fake that throws on open). Alarms on idle database wakes.
- A create whose marker put fails does not commit; 20 parallel creates
  in one hour all commit and leave one marker. Alarms on a deadline
  without a marker and on bursts failing.
- A request log written at 15:00 on day D, with no other deadline,
  puts `due:(D+8)T00`, and the pass at that hour deletes it; a marker
  put while a pass runs survives it. Alarms on markers that wake before
  their rows are due and strand them.
- With one audit row and no marker for it, a pass for any other class
  puts the audit class's next marker at the row's 7-year due time
  (rounded up), and that pass purges it. Alarms on 7-year rows that
  depend on each writer remembering a marker.
- Expiry moves due requests to `expired` with plan 0004's refunds and
  fires the event; markers are deleted only after a successful pass.
- Retention deletes signer fields, envelope image and PDFs at 90 days,
  scans at `scan_retention_days`, test data at 30 days, keeps custody
  and receipts, and skips anything under legal hold.
- After a split the intake upload object is gone; an envelope image
  shared by two requests stays until 90 days after the later outcome.
  Alarms on whole-envelope copies outliving their pages.
- With no other deadline, a completed release's address is deleted on
  the pass 90 days later, an extended hold wakes at its new
  `hold_until`, and on its renewed marker a request closed over 7 years
  ago is deleted with its child rows, ledger rows and the closed account
  row. Alarms on retention clocks that never wake.
- A marker put for a deadline due now names the next hour, and a pass
  started before the commit does not delete it. Alarms on lost
  boundary markers.
- `pnpm admin --production`: `feature:set` and `ledger:adjust` write one
  row and one audit event each through the `admin_*` functions; `pfp_staff`
  and `pfp_app` cannot execute them (catalog). Without `--production` the
  script still refuses a non-local host; with it, `account:create` and
  `key:create` refuse and no command prompts for a KEK or pepper. The
  console's "Create test account" screen refuses a non-`admin` and
  creates the account through the vault's wrap call. Alarms on the root
  KEK leaving the vault for routine work.
- Secrets script with a fake `wrangler`, per name as in Approach (no
  second put on a full rerun; one value to every holder on a fresh run;
  prompt, no generation, for a shared name missing on one Worker).
  Alarms on split peppers.
- Deploy script with a fake Neon API: the `pre-migrate-` branch is
  created with no endpoint and a 7-day expiry, deleted after a passing
  smoke run and kept after a failing one; a branch older than 7 days is
  deleted on the next run. Alarms on production copies kept past the
  window.
- After plan C sets `closed_at` and puts the markers, the pass deletes
  the account's request data, queues originals, keeps ledger, custody
  and audit, and makes no cancel or refund call; the pass 30 days later
  deletes the user row and the website, use case and support contact,
  and keeps the business name. A request still at `checking` when close
  completes keeps its data until the pass after its outcome. Alarms on
  closed accounts kept forever.
- IMb encoder matches every USPS-B-3200 example. Alarms on unscannable
  barcodes.
- Worker config test (extended as in Approach). Alarms on a production
  block missing a binding or carrying a local ID, a `pending:` ID left
  after provisioning, a Worker missing from the deploy order, and a
  workflow holding production secrets or deploying to production. The
  deploy script refuses a `pending:` ID and a Worker bound to a skipped
  one.
- `check-access.ts` fails on a fixture application with one-time PIN
  on or an extra include rule. Alarms on silent loss of staff MFA.
- Playwright smoke (`e2e/staff-console.e2e.ts`, local): one envelope
  from pickup to shred through every screen, with axe. Category: smoke.
- Playwright production smoke (`e2e/production-smoke.e2e.ts`): as in
  Approach, against production with a test key. Category: smoke.
- `e2e/prototype-loop.e2e.ts` runs through the staff Worker. Category:
  critical.

Removed: `src/intake/intake-guards.test.ts` assertions that only hold for
the dev intake (test-mode only, single request), replaced above.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Staff email, Access subject | `confidential` (staff personal data) | Staff Worker (own row), admin | Admin, `staff:grant`; subject bound at first sign-in | ID only | Email cleared 7 years after the row is disabled; ID kept for audit |
| Staff roles | `internal` | Staff Worker, admin | Admin | Audit event | 7 years in audit |
| Envelope image | `confidential` signer data, encrypted per intake then request | Owning account, staff in task, audited | Receiver | Key and hash | 90 days after the latest outcome among its requests, or at the first `delete_data` or close pass reaching one |
| Return address, postmark, postage kind | Return address `confidential` sealed; others `internal` | Owning account, staff in task | Receiver | Return address no | 90 days after outcome; postmark with request |
| Intake uploads and derived scans | `restricted`, encrypted | Staff in task, owning account (5-minute link) | Receiver, system | Key and hash | Upload deleted after its split, unmatched after 90 days; derived per `scan_retention_days` |
| Content and field results, attestations, corrections | `internal` | Owning account, staff | Verifier, attester | Yes | With request; custody 7 years |
| Originals: sleeve, release address, tracking | Release address `confidential` sealed; rest `internal` | Custodian, owning account | Custodian, caller | Release address no | Release address 90 days after release (own marker) |
| Receipts and addenda | `internal` (IDs, hashes) | Owning account | Vault (signing) | Yes | 7 years after the request's close |
| Suspension (plan C's freeze reason `staff_suspension`) | `confidential` | Admin | Admin, through `staff_suspend_account` | Audit event | 7 years |
| Postal events | `internal` | Owning account, staff | Deadlines Worker | Yes | With request |
| `pre-migrate-` Neon branches (a full copy of production) | `restricted` (holds every class above) | Rafael only (R11 restore) | Deploy script | No (names only) | Deleted after the post-deploy smoke passes; Neon expiry and per-deploy cleanup at 7 days at most |

- **Authn.** Staff: Access plus JWT verification plus `staff` row; MFA
  by the GitHub organization's 2FA requirement, the Access application
  checked on every deploy. Callers: unchanged
  (plan A keys; plan C login). The staff host sets the OnlyHuman
  security headers, CSP with `frame-ancestors 'none'`, and `checkCSRF`
  on every POST.
- **Authz.** Default deny: `pfp_staff`, `pfp_deadlines` and `pfp_purge`
  have no table grants beyond plan A's purge grants; every function is
  listed in `function-grants.json` and checked by the catalog test.
  Staff cross accounts by design (they work every account's mail), so
  the boundary is the task (the intake assigned to them, claimable only
  with the role for its next step, one open claim per person, and
  required by every step function), tested above.
  Callers reach the new tables only under `account_mode_isolation`. Every definer path that
  follows a foreign key joins on `account_id` and `mode` (plan A
  verify-02 rule).
- **Inputs.** Uploads: PDF, JPEG, PNG by magic bytes, 20 MB, 50 pages
  (plan A's limits). Malware scanning: none in v1; uploads are never
  executed or opened by a desktop app, only rendered in the sandboxed
  pdf.js iframe or as re-encoded images from the files origin. Staff
  forms: zod schemas at the staff route
  boundary. Access JWT: parsed only in `src/staff/verify-access-jwt.ts`.
  IV-MTR responses: zod at the boundary.
- **Untrusted PDFs** render in the console only through plan A's
  sandboxed pdf.js iframe with `isEvalSupported: false`.
- **External calls.** Access certs URL (fixed host), IV-MTR (fixed
  host, no personal data sent: barcodes only). No user-supplied URLs.
- **Secrets.** Named in the table above by key. Agents never see
  values: Rafael runs the provisioning, secrets and deploy scripts; the
  deploy credentials live only on his machine, never in GitHub
  (decision B6). No secret is printed by any script except
  `put-production-secrets.ts` (generated values) and the provisioning
  script (`PFP_ADMIN_URL`), on Rafael's terminal, once, for his
  password manager.
- **Agent access.** No agent reads production data. The smoke test uses
  a test key of a synthetic account and asserts on shapes, not content.
  Production debugging uses IDs and Workers Logs, which hold no
  personal data by plan A's logging rule.
- **Breach detection.** Ops alerts above; audit events for every staff
  sign-in, refusal, view and privilege change; Access's own log for
  failed logins.

## Compliance impact

- **Section 1 (classification).** Every new column carries its token;
  table above.
- **Section 2 (security).** Staff MFA through the IdP; role and task
  checks with cross-account and wrong-role tests; files served only from
  the files origin; rate limits on the staff host (per connection, 120
  a minute); audit for staff sign-ins and refusals, role changes,
  document views, legal hold, deletion, suspension and post-close
  deletion; failed Access logins in Access's log.
- **Section 3 (privacy).** Retention as plan 0001 states, now enforced
  by B9; deletion reaches R2 objects; backups age out with Neon's
  restore window (the free plan's window is under 7 days), and
  pre-migration branches are deleted after the smoke test and never kept
  past 7 days, so deleted data leaves every copy within 7 days. Processors:
  Cloudflare (adding Access and Email Service to decision 14's row),
  Neon, and GitHub as the staff identity provider (staff emails only).
  These are decision B1 below. Data stored in the US: Neon US region,
  R2 `enam` hint (R2 has no US jurisdiction option; legal flag raised
  once here: whether a location hint meets the "stored in the US"
  wording of decision 20 is for the DPIA).
- **Section 4 (HR law).** No automated decision about people:
  attestation and checks are human, as plan 0001 decided. Signer page
  accessibility unchanged; console meets WCAG 2.2 AA via axe in smoke.
- **Section 5 (SOC2).** CC6: role definitions in code, access tests,
  audit events, Access configuration checked per deploy. CC7: ops
  alerts, Logpush check. CC8: deploy only from a `main` commit that
  passed CI, run by Rafael from his machine, every commit with
  a `Plan:` trailer. A1: Neon's restore window plus a branch snapshot
  before each migration (kept until the smoke passes, 7 days at most),
  restore rehearsed once (R11); R2 has none by design (plan 0001 Retention). C1 and P:
  retention enforced.
- **Section 6 (AI).** No LLM call: vision matching is deferred.

## Cost impact

- **Idle cost: $0 beyond the allowed list.** Every Worker scales to
  zero. Crons: webhooks every minute and deadlines every hour, each
  reading KV only (KV reads and lists within the included allowance).
  Neon suspends after 5 idle minutes and nothing wakes it without
  traffic or a due marker. Access: free plan up to 50 users (Cloudflare
  may ask for a card at Zero Trust signup; $0). Ops alerts use plan C's
  Email Service sender. Neon snapshot branches: free plan, deleted after
  each smoke and at most 7 days old, with no compute endpoint.
  Hyperdrive, KV, Queues, R2: within the Workers Paid plan the account
  already pays (decision 1). Neon: free plan at launch size. No GitHub
  Enterprise and no deploy workflow minutes.
- **Marginal.** KV marker reads and puts: 1 to 3 per request (create,
  outcome, filing), at most one put per key per isolate; daily markers
  add one per day. One IV-MTR query per night while IMb requests are open. Ops
  emails capped at one per code per hour. Staff time and paper costs
  are plan 0001's.
- **Caps.** Deadlines pass bounded at 500 items per kind per hour, 60 s
  CPU; retried by the next hour's marker, never by a tighter loop.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| B1 | Approve paperfulpost's processor rows in `docs/compliance/processors.md` (empty today): Cloudflare (Workers, R2, KV, Queues, Hyperdrive, Access, Email Service, rate limiting, Turnstile), Neon (US region), and GitHub as the staff identity provider (staff emails only). Agents draft the rows; the commit carries his `Approved-by:` | blocking (processor approvals; parent decision 14) | Approve | Same vendors and DPAs as OnlyHuman; GitHub is new only as staff login | B12 (first deploy), any real data |
| B2 | Rent the PO box (parent decision 4) and give its address for the cover sheet and pickup screen (`PO_BOX_ADDRESS` var) | blocking for real mail; build proceeds with a placeholder | Smallest box at the post office Rafael can visit most easily | Idle cost about $82 to $450 a year; nothing physical works without it | Live mode with real mail |
| B3 | Key escrow (parent decision 19): Rafael runs `pnpm production:secrets` on his own machine and stores each shown value in his password manager | blocking (Rafael holds secrets) | As stated | One person holds the recovery copy; without any copy an overwrite loses every document | B12 |
| B4 | Register a USPS Mailer ID and IV-MTR access (parent decision 6) | blocking (outward-facing account) | Yes, now, but do not wait on it | Only source of scan-level origin data; without it the barcode and pull move to v1.1 | B13a, B13b |
| B5 | Confirm decision A4 (test documents readable by their link holder for 24 hours, watermarked, registered origins only) before any test document is reachable on the internet | blocking (outward-facing; plan A carry-forward) | Confirm | Makes embedding testable in production; a test PDF is readable by its link holder for a day | B12 |
| B6 | Production deploys and migrations run only from Rafael's machine (`pnpm deploy:production`, his `wrangler login`, the Neon owner URL he holds), never from CI; CI holds no production secret. The script runs code on `main` with owner rights to production data | blocking (checklist section 2) | Accept, with the pre-migration Neon snapshot the script takes | GitHub's required-reviewer gate needs Enterprise for a private repo (a per-seat idle cost); Rafael reads the diff before each deploy and every deploy waits for him | B12 |

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | CHANGES REQUIRED; revised: R1-1 to R1-24 fixed, parts of R1-1, R1-6 and R1-7 rebutted below |
| 2 | [asr-02.md](asr-02.md) | CHANGES REQUIRED; revised: R2-1 deploys moved to Rafael's machine, CI holds no production secret; R2-2 link binds intake, page and object key, roles named; R2-3 admin-only suspend wrappers, no direct freeze grant; R2-4 plan C puts close and lost-dispute markers, B owns all retention deletes with periods; R2-5 `staff` actor kind via C3; R2-6 `pfp-tasks` queue, Email Service, Turnstile, Stripe and Lob setup added; R2-7 plan C builds the alert sender; R2-8 step-up per plan C's contract; R2-9 to R2-11 fixed |
| 3 | [asr-03.md](asr-03.md) | CHANGES REQUIRED; revised: R3-1 new caller tables carry `account_id` and `mode` under `account_mode_isolation`, cross-account tests per new caller operation; R3-2 `intakes.assigned_to` set by `staff_claim_intake`, document views need the claim; R3-3 intake upload deleted after split, envelope image on the latest outcome; R3-4 7-year deletes on the yearly marker, release and extension markers; R3-5 secrets script writes only missing names, prompts for vendor secrets; R3-6 and R3-7 `pnpm admin --production` in B5 (smoke account, test key, `traceability` and `email_delivery`, ledger `adjustment`); R3-8 `deploy-order.json` lists existing deployed folders, first deploy after B2; R3-9 staff alert and rate-limit bindings; R3-10 exempt list named; R3-11 one `app_current_staff_id()` definition; R3-12 marker hour rule; R3-13 bound reported, POST body, no invocation logs; R3-14 deploy script to B10b; R3-15 reason codes only |
| 4 | [asr-04.md](asr-04.md) | CHANGES REQUIRED; revised as in the table below, all findings fixed |

Round 4, all findings fixed in the plan, with plan C applying the
mirror side of R4-3 and R4-4:

| ID | Where fixed |
|---|---|
| R4-1 | Task scope: `staff_claim_intake` needs the role for the intake's next step (`app_intake_next_step`), one open claim per staff member, `ERR_STAFF_CLAIM_REFUSED`; every step function (scan, split review, checks, attestation, outcome, correction, store and shred) requires the caller's claim (`ERR_STAFF_CLAIM_REQUIRED`); corrections need a re-opened claim or `admin`; Checks and Originals sections; Authz; tests per step |
| R4-2 | Secrets (B10b): decided per name across all Workers; a name no Worker holds is generated once and put to every holder; a shared name held by some and missing on others is never generated, the escrowed value is asked for; fake-wrangler tests; R8 |
| R4-3 | Config (B10a): plan B owns every `env.production` block and deploy-order row, plan C's `pfp-auth` and bindings included, with `pending:` IDs R7 fills; B10a creates the new Workers' `wrangler.jsonc` with the production block; config test accepts `pending:` until provisioning and requires local names to appear in production; deploy script refuses `pending:` and skips unbuilt Workers; touch points; plan C's touch points, C2 and C13 agree |
| R4-4 | Markers: every marker names the end of its due period (daily markers name the midnight after the due day); after each retention class the pass puts the next marker from the earliest remaining row's due time, so 7-year rows need no call-site marker; only close (plan C) and staff disable put one directly; tests with a 15:00 log and an unmarked audit row |
| R4-5 | Provisioning: `pre-migrate-` branches have no endpoint and a 7-day Neon expiry, are deleted after the post-deploy smoke passes and on each deploy when older than 7 days; Security table row, Compliance sections 3 and 5, Cost, R11; test |
| R4-6 (minor) | Deletion and account close: a tracked return must be requested and confirmed before close; no post-close return |
| R4-7 (minor) | Frozen accounts: an envelope filed for a suspended account puts a 90-day marker; the destroy path runs if still suspended; test |
| R4-8 (minor) | Production admin CLI: no KEK or pepper input; `account:create` and `key:create` refuse with `--production`; accounts come from signup or the admin "Create test account" screen through the vault; staff holds `API_KEY_PEPPER`; R10; test |
| R4-9 (minor) | Work units: R 440k and A 160k for the fourth round, total 4.05M; overrun noted for the retrospective |

### Rebuttals

**R1-1 (partly).** Superseded in round 2 (R2-1): deploys run from
Rafael's machine, not a reviewed CI job. Not adopted: a separate
migration login and path-based branch protection. Rafael running every
production deploy himself puts a human between any pushed change and
production; a second login
with schema ownership has the same reach over the data, so it adds a
credential without removing the access.

**R1-6 (partly).** Not adopted: Logpush of Access logs. Logpush needs a
paid Zero Trust plan and a destination that is a new processor. Failed
logins at the IdP stay in Access's log, with retention recorded in the
runbook; every login that reaches our Worker, success or refusal, is in
`audit_events`.

**R1-7 (partly).** Not adopted: reading the GitHub organization's 2FA
flag through the GitHub API. It needs an organization admin token in
CI, a new secret for a setting that changes only by Rafael's own hand;
the runbook sets it (R5) and `check-access.ts` pins the rest.

## Verification

| Round | File | Verdict |
|---|---|---|

## Runbook: steps only Rafael can do

Written out in full by B10b in `docs/runbooks/first-deploy.md`; summary:

| Step | What | When |
|---|---|---|
| R1 | Decisions B1, B3, B5, B6 above (B2 and B4 can follow) | Before R7 |
| R2 | Confirm `paperfulpost.com` is registered (parent decision 10) and add it as a zone in the Cloudflare account; set the registrar's nameservers to Cloudflare's | Day 1; DNS can take hours |
| R3 | Create a Neon project in a US region on the free plan and a Neon API key; keep `NEON_OWNER_URL` and `NEON_API_KEY` in his password manager and load them into his shell only to deploy; put nothing in GitHub | Day 1 |
| R4 | `wrangler login` on his machine (the deploy script also reads Access and Logpush settings with it) | Day 1 |
| R5 | Create a GitHub organization for staff only (or use an existing one) with "Require two-factor authentication" on; add himself | Day 1 |
| R6 | Zero Trust: pick a team name, add GitHub as login method, create a self-hosted Access application for `staff.paperfulpost.com` allowing only that organization, one-time PIN off, session at most 24 hours; note the Access log retention shown for his plan; send the team name and application AUD tag to the thread (both are public identifiers, set as vars) | Day 1 |
| R6b | Plan C's outside setup: onboard `paperfulpost.com` to Email Service (DNS records; check they do not clash with the apex website thread's SPF and MX), create the Turnstile widget, register the Stripe and Lob webhook endpoints, and load production `legal_documents` and `price_list` rows, each as plan C's list states | Day 1 to 2 |
| R7 | `pnpm production:provision`, then commit `workers/production-ids.json` through an agent (IDs are not secrets) | Day 2 |
| R8 | `pnpm production:secrets` (KEKs and other secrets, escrow in his password manager); public receipt keys land in `src/receipts/receipt-public-keys.json` for an agent to commit. Rerun whenever a vendor secret arrives or a new Worker deploys; it decides per name, generates only names no Worker holds, and asks for the escrowed value of a shared name a new Worker lacks | Day 2, then as needed |
| R9 | `pnpm staff:grant <his email> admin` against production; sign in once and confirm the bind alert arrived | After B1 deploys |
| R10 | Create the smoke account and test key on the console's "Create test account" screen (or by plan C's signup), then `pnpm admin --production feature:set <id> traceability on`; no KEK or pepper is pasted anywhere. Keep the key as `PFP_SMOKE_TEST_KEY` in his password manager. The first deploy (B12) has no smoke step | Before B11's smoke runs |
| R10b | `pnpm deploy:production` after each merge he wants live | Each deploy |
| R11 | Restore rehearsal: restore a `pre-migrate-` branch (inside its 7 days) or Neon's point-in-time restore into a new branch, confirm its schema version and row counts match, delete it the same day, and record date and result in the runbook as A1 evidence | Once, before live mode |
| R12 | Approve copy keys he wants shown in production (conventions rule 32); placeholder copy keeps test mode usable meanwhile | Before live mode |

Live mode additionally needs plan C's gates and parent decisions 9
(counsel packet), 12 (prices) and 20 (DPIA). They are not re-raised
here.

## Concerns

_None yet._

## Deviations

_Filled during execution._ Recorded at plan time:

- Vision-model page matching (handed from plan A) is deferred: no
  approved processor. Staff match by eye, as plan 0001 permits.
- The docs site is served from the API Worker's assets, not a separate
  R2 bucket as plan A's note assumed.
- `signature_request.corrected` becomes the tenth public event type;
  api.md listed nine, plan 0001's Custody record names it.
- Plan A's intake-dev Worker is removed rather than kept beside the
  real intake.
- Staff auth is Cloudflare Access with GitHub, not "OnlyHuman's own
  auth design, copied" (plan 0001 Security); plan C no longer reuses
  TOTP helpers for staff.
- `pfp.staff_subject` is the Access `sub` the Worker asserts, not a
  credential reference as plan A's rule says, since the JWT cannot be
  verified in SQL; `verify-access-jwt.ts` is the single setter.
- R2 uses the `enam` location hint, not a US jurisdiction (plan 0001
  decision 20), which R2 does not offer.
- B10a: `OPERATOR_ALERT_EMAIL` is not a var in any production block. The
  secrets script puts it on the Worker, which a config var of the same
  name would block, and its value is an email address that must not be
  committed. The config test exempts that one name.
- B10a: values that are not resource IDs but are not known yet are also
  `pending:` strings: `ACCESS_AUD`, `ACCESS_TEAM_ORIGIN`,
  `TURNSTILE_SITE_KEY`, `MAIL_FROM_ADDRESS`. `workers/production-ids.json`
  is a flat object of pending name to value.
- B10a: rate limit numbers the plans do not give: `RL_DASHBOARD_SESSION`
  250 per 10 s, `RL_PROVIDER_WEBHOOK` 600 per minute, `RL_SIGN_UP_IP` and
  `RL_RESET_IP` 2, `RL_SIGN_IN_IP`, `RL_SIGN_IN_EMAIL` and
  `RL_EMAIL_LINK` 5 per minute.
- B10a: `scripts/list-deployed-workers.cjs` skips a config with no `main`.
- B1: `app_current_staff_id()` honors `pfp.staff_subject` only in a
  transaction of the `pfp_staff` role (`app_caller_has_role`), since the
  setting is an asserted ID. `verify-access-jwt.ts` stays its single
  writer through `setStaffSubject`, which `runStaffTransaction` in
  `src/staff/staff-context.ts` calls; only that file makes a
  `VerifiedStaffLogin` (lint refuses a cast to it elsewhere).
- B1: `app_require_staff_role` takes one or more roles
  (`variadic`), so a function open to several roles (`staff_page_view`)
  makes one call. It returns the staff ID.
- B1: `staff_bind_subject` returns an outcome (`already_bound`, `bound`,
  `bound_admin`, `refused`) instead of raising, and
  `staff_record_sign_in` returns the member's ID, email and roles (no row
  when unusable), so sign-in, refusal audit and the console's
  `GET /staff-api/me` need no fourth exempt function. `bound_admin` logs
  `METRIC_STAFF_ADMIN_BOUND`; the email alert waits for plan C's sender
  (B11 wires it at that point in `src/staff/sign-in-staff.ts`).
- B1: until plan C's C3 adds the `staff` actor kind to `app_audit`, the
  three staff audit events are written with actor kind `system` and the
  staff ID (or, for a refusal, the Access subject) as the subject.
- B1: two public error codes, `staff_access_refused` (no valid Access
  login, or no usable staff row) and `staff_role_required`, both 403;
  `docs/api/errors.md`, `openapi.json` and the SDK types regenerated.
- B1: `staff.email` is nullable (cleared 7 years after `disabled_at`) and
  unique among enabled rows; `staff_roles` keys on (staff, role,
  granted_at) and a revoke keeps the row.
- B1: the staff production block gains `STAFF_ORIGIN` (the host and CSRF
  origin). Local bindings are only what B1 uses (`DB_STAFF`, local
  Hyperdrive ID `...14`, `RL_STAFF_CONNECTION`, assets from
  `dist-staff/`); later units add theirs.
- B1: the Access JWT must carry an `email` (service tokens are refused);
  `nbf` has 60 seconds of leeway, `exp` none. `ACCESS_TEAM_ORIGIN` must be
  an https `*.cloudflareaccess.com` origin.
- B1: the local dev identity signs in as subject `local-dev:<email>`, one
  login a day. The developer scenario seeds `staff.dev@example.com` with
  every role and `pnpm setup:local` writes it as `DEV_STAFF_EMAIL`; the
  staff Worker joins `pnpm dev` with B2, which moves the loop to it.
- B1: `src/staff/staff-api-client.ts` is a third recorded rule 29 fetch
  boundary, as the signer and dev intake pages have.
- B8: `pfp_deadlines` is not definer-functions-only. Expiry runs plan
  A's shared transition (events, custody, charges), so, as `pfp_provider`
  does for Lob, the role gets column grants on the transition's tables
  under `deadline_request` policies that see only the one request
  `deadline_request_bind` locked while it was still due. Its functions
  are `deadline_expire_due`, `deadline_request_bind` and
  `deadline_next_due(class)` (one branch per class; B9 adds its classes
  there and in `src/deadlines/deadline-classes.ts`). `retention_due` and
  `retention_mark_removed` are left to B9. Custody actor
  `system:deadlines`, transition source `deadline`.
- B8: the per-isolate memo of written keys is module state keyed on the
  KV binding object (a `WeakMap` in `src/deadlines/deadline-store.ts`),
  since a Worker builds its deps per request and the binding is the one
  object that lives as long as the isolate. A remembered key is skipped
  only while its hour is ahead.
- B8: a pass keeps a listed marker of its own hour and deletes it on the
  next pass, so each marker can cost one extra hourly wake. A request
  whose expiry fails is logged and left due (the pass still succeeds), and
  the class's next marker then names the next hour.
- B8: the expiry marker is put by create; request logs, events and
  idempotency keys put their daily markers with their retention classes
  in B9. The failed-pass operator alert is B11's, with the other alert
  calls. The deadlines Worker is not in `pnpm dev`; locally it runs with
  `wrangler dev --test-scheduled`.
- B2: `pfp_staff` gets the shared transition's column grants and
  `staff_request` policies on requests, signature_fields,
  outbound_events, request_charges, events and event_outbox, scoped by
  `staff_request_bind` and `app_current_staff_request_id()`, which
  re-checks that the acting staff member holds an open intake with a
  page of the request (the `pfp_deadlines` pattern). The catalog test's
  "no table" check for `pfp_staff` now lists exactly those tables and
  helpers. `custody_append` is granted to `pfp_staff` for the bound
  request only; staff_* functions append through a new internal
  `app_custody_append_request` (the old "any request for any staff
  member" clause is gone).
- B2: `intakes.request_id` and `intakes.mode` are dropped (one envelope
  holds pages of several requests; `intake_pages` links them).
  `intakes.scanned_at` is added (not in the plan's list) to tell the
  scan step from split review. `content_result` is left to B3.
- B2: a request moves to `processing` / `received` at the split, not at
  the first match, one transition per request; test pages and requests
  whose pages are all duplicates do not move. Split review is triggered
  only by pages of more than one account or mode, test pages excluded.
  An envelope count above the pickup's is not refused.
- B2: derived scans are sealed under a file key of their own (a `files`
  row, purpose `scan`, of the request's account and mode), not under the
  request's key. The upload is removed right after the split; the
  envelope image stays (its 90-day deletion is B9's).
- B2: an interim outcome step (`staff_intake_outcome`, verifier, at the
  check step, refusing a frozen account) lets the e2e loop complete; B3
  puts its content and field checks before it.
- B2: the files staff door answers a link minted for /s/ on /d/ with
  403 `file_link_invalid` (the existing door's answer), and an /s/ link
  whose re-check fails with 404.
- B2: `pfp_intake_dev` keeps no grant and no local login (the role stays
  in `create-roles.sql`, as planned). The fake mail provider's letter
  listing went with intake-dev; its letter test moved to
  `src/mail/fake-mail-letter.test.ts`.
- B2: the e2e loop and the local seed run in live mode (live mode is
  enabled locally, the developer account gets a live key and live
  readiness), since test-mode pages are now logged and shredded. A live
  embed origin must be https, so the loop downloads the stamped PDF from
  the top-level signer page, not the local embedder. The e2e loop was
  not run here (no local Postgres server or Playwright browser).
- B2: the intake routes live in `src/intake/intake-routes.ts` and reach
  the staff app through `createStaffIntakeRoutes()` in the intake
  contract, since only route files may import Hono.

- B3: the content result lives on `intake_pages` (`content_result`,
  `content_checked_by`), one per scanned page, as the data model table
  says; `attestations` also carries `intake_id`, and is one per request.
  `requests` gains a unique index on (id, account_id, mode) for the
  composite foreign key.
- B3: the pdf Worker answers each stamp (whole and incremental) with the
  transform of each of the caller's pages in an `x-pdf-matrices` header,
  which the API checks (identity or a uniform shrink) and stores on each
  page code row; pages past the caller's (the appended signature page, an
  unbranded reference) keep the identity. The console draws a field at
  `placeFieldOnStampedPage` (`src/intake/intake-shared.ts`), on the stamped
  page after the cover sheet.
- B3: before the outcome a verifier may tick a page or field again (each
  tick is its own custody entry); after it only a correction changes one.
  The outcome needs every page and field checked (new code
  `checks_incomplete`, 409). `refused` completes whatever the checks say.
  `signed` goes, in this order, to `missing_page`, `content_mismatch`,
  `blank_field`, `unreadable` (a field marked unclear), `processing` /
  `attesting` when attestation was ordered, else `completed` / `signed`.
  The `checking` detail is not used.
- B3: corrections cover `content_result` and `field_result` only (no
  postmark or page match corrections yet). They need a claim: the
  verifier's own at the check step, or one an admin gives by re-opening a
  split intake for a named verifier (`staff_assign_for_correction`,
  `AUDIT_STAFF_INTAKE_REOPENED`). An admin does not correct without a
  claim, since the shared transition and the event need the request
  bound; closed intakes (B4) are not covered. `signature_request.corrected`
  fires for a corrected field result and for a status change; a request
  waiting in `requires_action` on its checks, or in `attesting`, then
  takes the step the corrected checks lead to.
- B3: the public request object gains `signature_fields[].result` and
  `result.attestation`, so callers see what a corrected event changed;
  `pfp_staff`, `pfp_deadlines` and `pfp_provider` read the bound request's
  attestation for its snapshot. OpenAPI and SDKs regenerated.
- B3: the attestation line settles on any attester finding, and every
  other step to `completed` refunds it (`refundChargesSettlingOn`, a new
  function in plan C's billing contract), the test helper's advance
  included.
- B3: the intake page ticks each page and field and offers submit at any
  held step; the attestation and correction screens are B6b's. The e2e
  loop (`pnpm test:e2e`) passes on a running stack; started cold by
  Playwright, webhook deliveries did not arrive within the poll in two
  runs (devtools and loop alike), which is the local queue start, not the
  intake.
- B7: the timeline is one `custody_timeline` object (events, then
  `receipt` and `receipt_addenda`), not a paged list: a chain is short
  and a verifier needs it whole. Each event shows the actor kind
  (account, staff, carrier, system), the staff role, `corrects_seq` and
  the correction; `details` drops hash keys without `traceability`.
  Custody rows now record the staff role: `app_require_staff_role`
  (now volatile) sets `pfp.staff_role` to the first asked role the staff
  member holds, and `app_custody_append_request` writes it for staff
  actors. SDKs gain `custodyTimeline` / `custody_timeline`.
- B7: `receipts` and `receipt_addenda` also carry `through_seq` (and
  addenda `final_hash` and `created_at`), so an addendum knows where the
  last one ended. The payload holds every custody row with the columns
  its hash covers, the scans with SHA-256, and the outcome; postmark, IMb and the signer email HMAC
  are not in it yet (their sources are B13 and later).
- B7: only test mode builds receipts today, in `advance` to `completed`
  (a test request has no paper, so completed is final). `requests.closed_at`
  is B4's, so B4 calls `issueReceipt` when a request closes and adds the
  closed check to `receipt_payload`, and B4 and B9 call
  `signReceiptAddendum` after their post-close custody entries;
  `delete_data` already does. The receipt functions are granted to
  `pfp_app` only; staff and deadlines callers need their own grants.
- B7: key sets are served by the API Worker from the committed
  `src/receipts/receipt-public-keys.json` (empty until R8) in
  production, and locally from `RECEIPT_PUBLIC_KEYS`, which
  `pnpm setup:local` writes beside the vault's `RECEIPT_KEY_LIVE` and
  `RECEIPT_KEY_TEST` (each a private Ed25519 JWK). A key ID is its mode
  plus its RFC 7638 thumbprint, and the key set schema refuses a live
  key that is also in the test set. An unset receipt key refuses that
  mode's receipts (`service_misconfigured`), so a traceability test
  account's advance to `completed` fails until R8 sets
  `RECEIPT_KEY_TEST`.
- B4: a second hold line could not share `request_charges`'s unique
  `(request_id, line)` index, so an extension charges its own
  `hold_extension` line (hold price by the year begun) and the index is
  now partial (`where line <> 'hold_extension'`). It settles at once
  (the paper is already in its sleeve), and the whole hold from receipt
  is capped at 2555 days, the create maximum.
- B4: a release is mailed by a custodian by USPS Priority Mail with a
  tracking number, not through Lob, so it takes no letter slot. The
  account email on either outcome is not sent yet (it needs a template
  and approved copy). Confirmation is
  `POST /dashboard/api/{mode}/original_releases/{rel_id}/confirm`,
  answering a minimal `original_release` object; a pending release
  shows in `result.original.release`, and a new request replaces a
  pending one. A live release checks the address with Lob first, as at
  create; test mode refuses postal code `00000`.
- B4: `result.original` is now `{disposition, state, held_until,
  release}`; `ERR_NOT_AVAILABLE_YET` is gone, and the SDKs gain
  `extendOriginal` / `extend_original` and `releaseOriginal` /
  `release_original`. The operations live in `src/requests/` beside the
  routes, since `src/api-kit/` is for the API's own folders.
- B4: `originals` carries `bound_by` / `bound_xact` so a staff
  transaction keeps its binding to the request after the intake (and
  with it the claim) closes; `app_current_staff_request_id` accepts
  either binding. `intake_pages.disposed_at` marks pages filed or
  shredded, and an intake closes at its file step once none is left
  (discarded, missing_page or completed), or on submit when nothing is
  to file. An admin's correction assignment reopens a closed intake.
- B4: `requests.closed_at` is set only for completed requests (a check
  says so); canceled and expired requests never close, so their paper
  is found by status for B9. Receipts now wait for `closed_at`; test
  requests close at once on `advance` to completed.
- B4: shredding a test page or a duplicate of a request that already
  has a receipt and no original row adds no addendum; the original's
  own changes do.
- B5: `pfp_admin` holds `admin_set_account_feature`,
  `admin_ledger_adjustment`, key revoke, origins and support contact, but
  not `admin_create_account` or `admin_create_api_key` (the production
  command refuses them, so the grant would only widen the role). Its
  audit rows carry a new actor kind `admin` (migration 0018, down file
  rewrites them as `system`), so production admin work is not recorded
  as `admin_dev`.
- B5: an admin's cancel and legal hold bind the request outside any
  intake through `app_staff_admin_bind`, which writes
  `AUDIT_STAFF_REQUEST_BOUND` naming the admin and the transaction ID;
  `app_current_staff_request_id` counts `pfp.staff_admin_request` only
  with that row, as B4's originals binding counts only with its
  `bound_xact`. A staff cancel takes `status_detail` `by_staff` (fee
  refunded) or `by_caller` (the account asked).
- B5: the unmatched flow adds an admin claim on an unmatched intake
  (`staff_claim_unmatched`, the work list's one-claim rule), admin views of
  that intake's upload and envelope image only (`app_staff_may_view`, also
  in `files_resolve_staff_link`), and `staff_unmatched_reopen`, which
  sends the intake back to the scan step so a receiver matches it by hint
  with the request ID found. The plan named only the search. The search
  covers live requests only, runs as two transactions around the one
  vault call (a new `/index-hmacs/accounts` route), and audits both
  halves with the intake ID.
- B5: `pnpm staff:grant <email> <role> [--production]` runs
  `app_staff_grant_role` as `definer_owner` (`set local role`), locally as
  the superuser and in production with `NEON_OWNER_URL`, so it needs the
  owner to be able to set role `definer_owner`, which the deploy's
  `alter function ... owner to definer_owner` already needs. An admin
  cannot revoke their own admin role or clear their own subject.
- B5: ledger adjustment reason codes are `billing_error`, `goodwill`,
  `processor_fee`, `other`, at most $10,000 either way per entry;
  suspension codes go only into the audit event. B5 builds the routes
  under `/staff-api/admin/`; the screens are B6b's. The staff Worker now
  holds `API_KEY_PEPPER` (local `.dev.vars` written by setup).
- B9: requests gain `documents_deleted_at` and `scans_deleted_at`
  (migration 0019), so the 90-day documents delete and the
  `scan_retention_days` scans delete are recorded apart from
  `data_deleted_at` (the signer name and address).
- B9: a frozen account's destroy path cancels a cancelable open request
  as `by_staff` through the shared transition, and the canceled request
  then follows the normal clocks; a processing request or one with a held
  original is shredded in full, which puts its original on the shred list
  with reason `delete_data`. The lost-dispute path applies while the lost
  freeze is uncleared and no other freeze (an open dispute or a staff
  suspension) stands, as planned (verification round 1 restored the
  second condition, which the first build left out). Suspension destroys
  at `received_at` plus 90 days while `staff_suspension` is open.
- B9: `request_delete_data` now refuses under legal hold with a new public
  error code, `legal_hold` (409); OpenAPI and SDKs regenerated.
- B9: deleting an envelope image or an unmatched upload writes no custody
  entry (intakes have no chain); request deletes log `request.data_deleted`
  with a reason, and a hold expiry logs `original.hold_expired`.
- B9: account export objects are deleted by the `account_exports` class a
  day after each export was created; plan C's C12 (`e0bbe9c`) added the
  table and the class after B9.
- B9: the events marker is written by `recordEvent` through a new
  `EventDeps.deadlines`; a request reaching a terminal state, a legal hold
  release and an unmatched finished scan also put a retention marker. The
  7-year and row-window classes use day markers.
- B9: the ledger purge deletes old entries without moving the cached
  balance. A request's custody chain is purged whole at the request's own
  7-year due time (`app_custody_purge_due`, the same time as the request's
  rows); an entry whose request is gone goes at once, and one with no
  request 7 years after it was written.
- B9: the four `using (true)` purge policies in base-policies.sql are
  replaced by age-checked policies in retention-functions.sql, and
  `app_ledger_append_only` lets `pfp_purge` delete rows over seven years
  old; this touches `src/database/base-policies.sql` (not a policy file).
- B6a: the sandboxed renderer is built as one document with its script and
  the zxing wasm inside it (`vite.renderer.config.ts`, after the staff
  build), allowed by a script hash under `connect-src 'none'`. Its opaque
  origin sends no Access cookie, so any subresource would be refused in
  production; inlining avoids an Access bypass path and an unauthenticated
  route, at the price of a 3 MB document per new envelope screen.
  `/assets/*` no longer sends `Access-Control-Allow-Origin`.
- B6a: the console at `/` (hash paths) replaces the `/intake` page. It adds
  claim, release, a split review screen and on-request document views. The
  verifier's check ticks moved unchanged into
  `src/intake/request-check.tsx` for B6b to replace. There is no list of
  logged pickups: the last pickup ID carries to the new envelope form and
  can be typed. Split review was not exercised in a browser.

- B10b: the scripts' Cloudflare REST calls (resources, Hyperdrive,
  Access) use a scoped API token in `PFP_CLOUDFLARE_API_TOKEN`, falling
  back to `wrangler auth token`, since `wrangler login`'s default OAuth
  scopes carry no Access or Logpush read. The account ID comes from
  `CLOUDFLARE_ACCOUNT_ID` and the Neon project from `NEON_PROJECT_ID`
  (neither secret). The runbook names the token's permissions.
- B10b: applying the schema as a CREATEROLE owner that is not a superuser
  (Neon's `neondb_owner`, reproduced on a local Postgres 16 cluster)
  failed at `alter function ... owner to definer_owner`. The production
  apply grants the owner SET on `definer_owner` when missing, and grants
  `definer_owner` CREATE on `public` for the length of the apply only.
  `apply-database.ts` is unchanged.
- B10b: logins get a SCRAM-SHA-256 verifier computed in the script, not a
  password, so no statement log holds one. Provisioning reads what to
  make from the production blocks' `pending:` placeholders and asks for
  the public pending values (`ACCESS_AUD`, `ACCESS_TEAM_ORIGIN`,
  `TURNSTILE_SITE_KEY`, `MAIL_FROM_ADDRESS`); it applies the schema only to
  an empty database, so later migrations always pass the restore point.
  `scripts/apply-production-database.ts` runs as `pnpm production:migrate`.
- B10b: the secrets table follows what the code reads: `API_KEY_PEPPER`
  is not put on files and `SIGNER_SESSION_KEY` is on api only (files reads
  neither), `WEBHOOK_SECRET_KEK` is on the vault only, and
  `IV_MTR_CREDENTIALS` is left out until code reads it.
- B10b: the deploy runs `scripts/check-logpush.ts` and
  `e2e/production-smoke.e2e.ts` only when those files exist (both are
  B11's); without the smoke test the restore point stays for Neon's
  7-day expiry. The production scripts refuse to run when `CI`,
  `GITHUB_ACTIONS` or `CLAUDECODE` is set.
- B10b: no loader exists for production `price_list` and
  `legal_documents` rows; the runbook has Rafael ask an agent for a
  reviewed SQL file once he approves them.
- B11: the docs build writes `dist/docs/` (not `dist-docs/`), inside the
  API Worker's assets, so `pnpm docs:build` runs after `pnpm build`. The
  site's inline scripts are moved to files at build time, and `/docs/*`
  alone allows inline styles (highlighted code).
- B11: the smoke test checks our security headers on the app and files
  hosts only. Access answers for the whole staff host before the Worker
  runs, so there the check is the redirect to Access.
- B11: the smoke test's expensive PDF (300,000 text runs) must be refused
  as `pdf_unprocessable`; it cannot choose whether the pdf Worker's caps
  or the platform CPU limit stops it.
- B11: without `PFP_SMOKE_TEST_KEY` the deploy (B10b's script) says the
  smoke test did not run and keeps the restore point, since the first
  deploy has no smoke account.
- B11: `ALERT_DEADLINES_PASS_FAILED` is sent both when the pass throws and
  when it finishes with subjects it could not expire or delete. The
  admin-bind alert was already wired before this unit.

- Orchestrator, after B11: pfp-api also takes the custom domain `api.paperfulpost.com`, because openapi.json, the SDK default base URLs, the docs examples and the receipt guide all name it. The Worker does not check its host, and the dashboard session cookie is host-only on app, so the api host serves key-authenticated calls only.

- B13a: built before decision B4 holds (the launch scope is full
  self-serve), dormant until `USPS_MAILER_ID` is set. The barcode also
  needs `USPS_SERVICE_TYPE_ID` (no default, since a wrong one prints
  untraceable mail) and takes an optional `USPS_ROUTING_CODE`; barcode ID
  is `00`; only live requests get one. All three are put on `pfp-api` by
  the secrets script. `requests.imb_digits` holds every printed digit, not
  the serial alone (`imb_serial` in the table), so a later change of
  service type or routing code cannot lose a piece in IV-MTR. The session
  cannot reach USPS, so the four specification examples in the test were
  checked against two independent encoders, not the PDF of USPS-B-3200.
- B13b: the pull has its own markers, `due:imb:YYYY-MM-DDTHH` at 08:00
  UTC, which never wake the deadlines pass. IV-MTR's piece query takes one
  barcode, so a night is one call per open request (at most 500), not one
  query. The next night's marker is put before USPS is asked, so a failed
  pull waits a night (a retried bad password would lock the account) and
  raises `ALERT_IMB_PULL_FAILED`. URLs, client ID and field names come from
  the IV-MTR API Developer Toolkit v2.5 as mirrored by a third party, and
  have not been run against USPS: check them on the first live pull. Scan
  times carry no offset and are stored as UTC. Only handling event types
  `A` and `Actual` count as physical. `IV_MTR_CREDENTIALS` is JSON
  `{username, password}`; the Mailer ID is needed only by `pfp-api`, since
  the pull asks by the stored digits. Scan events are not yet on the
  request object or the receipt.

Verification round 1 fixes (`verify-01.md`):

- V1-1: a request whose original is still held is never due for the
  7-year delete, and once the original is shredded or released the 7 years
  run from the later of the close and that disposition. The plan said "7
  years after `closed_at`"; a hold can outlast that by a day or two.
- V1-5: an intake whose scan is never finished follows the unmatched path
  90 days after it arrived (opening it puts that marker): its matches and
  claim are dropped, it leaves the work list as `unmatched`, and its
  upload, envelope image, return address and key are deleted. A matched
  request under legal hold keeps it.
- V1-6: a pending (never confirmed) release is withdrawn with its sealed
  address when the request's documents go on the 90-day clock and on
  `delete_data`. A confirmed release keeps its address until it is mailed
  (then 90 days). An intake's return address now always goes 90 days after
  the outcome; only the envelope image follows `scan_retention_days` under
  `keep_envelope_image`.
- V1-7: the API Worker answers on a host other than the app origin's only
  `/v1/`, `/.well-known/`, `/docs`, and the Stripe and Lob webhooks; `/auth/`,
  the dashboard API and pages and the signer session answer 404 there, so a
  session cookie is never set or accepted on `api.paperfulpost.com`. The
  production smoke test checks that host's headers and a refused dashboard
  call (`PFP_SMOKE_API_ORIGIN` overrides it).
- V1-8: `pnpm admin --production` and `pnpm staff:grant --production` call
  `refuseOutsideOwnerMachine` before reading their credential.
- V1-4 (a custodian who also holds a viewing role can view documents on a
  file-step claim) is left as built; accepted for Rafael's review.

Verification round 2 fixes (`verify-02.md`):

- V2-1: when an unfinished intake is dropped at 90 days, each request it
  had matched gets an `intake.match_dropped` custody entry (with the
  intake ID), appended as `system:deadlines`. The 90-day retention test
  sent its crops for a file index the intake did not have, so it matched
  no page; it now matches one, which also showed that the dropped path
  needed the request bound for its custody entry.

## Token actuals

Recorded by the orchestrator. Figures are the harness-reported total tokens of each unit's agent run (the harness does not split input, output and cache reads, so the Ratio column compares totals against the estimate). Planning, four ASR rounds, revisions and two verification rounds ran as separate agents of about 100k to 300k each and are not itemized.

| # | Unit | Estimate | Total reported | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| B10a | B10a | see Work units | 153,426 | not reported | see note | harness agent usage |
| B1 | B1 | see Work units | 322,878 | not reported | see note | harness agent usage |
| B8 | B8 | see Work units | 299,551 | not reported | see note | harness agent usage |
| B2 | B2 | see Work units | 383,728 | not reported | see note | harness agent usage |
| B3 | B3 | see Work units | 54,229 | not reported | see note | harness agent usage |
| B7 | B7 | see Work units | 321,524 | not reported | see note | harness agent usage |
| B4 | B4 | see Work units | 155,391 | not reported | see note | harness agent usage |
| B5 | B5 | see Work units | 307,502 | not reported | see note | harness agent usage |
| B9 | B9 | see Work units | 95,383 | not reported | see note | harness agent usage |
| B6a | B6a | see Work units | 239,689 | not reported | see note | harness agent usage |
| B6b | B6b | see Work units | 294,290 | not reported | see note | harness agent usage |
| B10b | B10b | see Work units | 272,511 | not reported | see note | harness agent usage |
| B11 | B11 | see Work units | 253,824 | not reported | see note | harness agent usage |
| B13a+B13b | B13a+B13b | see Work units | 286,588 | not reported | see note | harness agent usage |

## Retrospective

_Required if any ratio exceeds 1.5. See
`docs/process/token-retrospective.md`._
- B6b: the check sheet gains, per page and field, `seq` (the custody
  entry a correction names, `app_intake_check_seq`), which no route gave
  a re-opened verifier.
- B6b: the check screens fetch the derived scan and the stamped PDF from
  the files origin, so the console's CSP gains that origin in
  `connect-src`; the sandboxed renderer draws the named pages to PNGs
  (new `draw` message) and converts the field rectangles through each
  page's viewport. The console's calls all go through
  `src/web/staff-api.ts`.
- B6b: an admin's account, request and intake IDs are
  typed by hand (no staff list outside admin, no account or request
  search); the console shows each member their own staff ID.
- B6b: the file step's screen is in `src/intake/`, beside the other steps
  of a claimed intake; `e2e/staff-console.e2e.ts` (smoke) is added here.
