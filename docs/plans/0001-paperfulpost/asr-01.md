# ASR 01: Plan 0006 paperfulpost, a mail-based human verification API

| Field | Value |
|---|---|
| Plan | `docs/plans/0006-paperfulpost/plan.md` at commit `5b6258d` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-15 |
| Verdict | CHANGES REQUIRED |

## Prior findings

_Round 1: none._

## Findings

### R1-1: Test mode is a free, unvetted email and document-hosting relay

- Severity: blocker
- Category: security
- Finding: Every signup gets test keys at once, with no payment and no
  approval. Test requests "run the whole API" except money, Lob and staff.
  Nothing excludes the signer email. So any bot-checked signup can upload
  any 10-page PDF, name any email address as the signer, and have
  paperfulpost send that person a link to the PDF hosted on our domain.
  That is a phishing and spam relay on our sending reputation, and an email
  spend path with no cap beyond a per-key daily limit that is itself
  bypassable (see R1-25). The checklist requires abuse controls on "any
  endpoint that sends email"; principle 2 requires a hard cap on email.
- Evidence: "Every new account gets test keys (`pfp_test_...`) at once.
  Test requests run the whole API with no money, no Lob printing (Lob test
  keys) and no staff". Security section: "Test mode costs us nothing."
  Fan-out: "at most 1 email" per create, with no account-level or global
  email cap named.
- Suggested fix: In test mode, never email the named signer. Deliver test
  signer emails only to the account's own verified user email, or to a
  dashboard inbox. Serve test signer pages only to the authenticated
  account user or with a visible test banner and `noindex`. Add a global
  daily email counter that stops sends (principle 2) and say who is
  alerted. Add a test: a test-key create with `email_link` sends nothing to
  the signer address.

### R1-2: The signer page, an unauthenticated route serving confidential documents, is unspecified

- Severity: blocker
- Category: security
- Finding: The signer link is the only unauthenticated read path to a
  caller's document, yet the plan never specifies it: token format and
  entropy, how it is stored (the `requests` table has no token or token
  HMAC column), lifetime, revocation on cancel, expiry and the 90-day
  signer data deletion, what the page shows besides the PDF (signer name?
  caller name? status?), whether it accepts any writes, and from which
  origin the caller-supplied PDF is served (OnlyHuman serves untrusted files
  from a sandboxed files origin; the plan says so only for scans). Rate
  limiting "per signer link token" does nothing against token enumeration,
  since each guess is a new token. An attacker holding a signer link (a
  forwarded email, a leaked `signer_url` in a caller's logs) can read the
  document for as long as the link lives, and nobody has decided how long
  that is. Checklist section 2: "which routes are public, and why."
- Evidence: The only mentions are "Stamped PDF and cover sheet; signer
  page and email" (v1 scope), unit 3 "Stamping and signer page ... Sonnet
  ... Well specified", and "Rate limits ... on the signer page per signer
  link token (the codebase stores no IPs)." The `requests` row lists no
  token field.
- Suggested fix: Specify the token (at least 128 bits, stored as an HMAC
  under a named pepper, OnlyHuman token pattern), its expiry (no later than
  `expires_at`), revocation on cancel, expiry and close, what the page
  renders, that the PDF is served from the sandboxed files origin with
  short-lived links, and an unauthenticated rate limit keyed by the
  Workers rate limiter's connection key (not stored). Add a column, a
  generator change and tests: revoked or expired token gets 404; a token
  for request A never yields request B's PDF.

### R1-3: Test-mode receipts let anyone mint signed "attested" receipts

- Severity: blocker
- Category: security
- Finding: The receipt is the product's evidence. Test mode returns "a
  real signed receipt (with a test signing key)" after a free `simulate`
  call with outcome `attested`. The plan does not say the signed payload
  carries the mode, that request IDs differ by mode (both are `req_...`),
  or that the test public key is kept out of
  `/.well-known/paperfulpost-keys.json`. If callers are to "build against
  the real shapes", they will verify test receipts against published keys,
  so the test key will be published, and a stranger with an unapproved
  account can hand a third party a receipt that verifies and says a person
  examined wet ink. Webhook payloads ("event type, request ID, status,
  time") also carry no mode.
- Evidence: "`POST /v1/test/requests/{id}/simulate` with an outcome
  (`received`, `verified`, `needs_attention`, `attested`, ...) ... a real
  signed receipt (with a test signing key) come back". "The public key is
  published at `/.well-known/paperfulpost-keys.json`."
- Suggested fix: Put `"livemode": false` inside the signed receipt payload
  and in every webhook payload; use distinct ID prefixes per mode
  (`req_test_`); publish test keys at a separate, clearly named URL and
  never in the live key set; document that verifiers must check
  `livemode`. Test: a test receipt fails verification against the live key
  set.

### R1-4: One envelope with pages from two callers leaks each caller's document to the other

- Severity: blocker
- Category: security
- Finding: An intake is one scan PDF per envelope ("envelope front, back,
  then contents") with one `scan_key` and one `address_hmac`.
  `intake_pages` maps pages to requests, and GET returns "scans (short-lived
  links)". If an envelope holds pages for requests at two different
  accounts (a signer handling two forms, an OnlyHuman candidate also
  signing for an employer, or someone doing it on purpose), each caller's
  scan link returns the other caller's signed pages. The per-caller address
  HMAC also cannot be computed once for an intake that spans callers.
- Evidence: Data model: "`intakes` | id, pickup_id, source, scan_key,
  scan_sha256, ... address_hmac"; "`intake_pages` | intake_id, request_id,
  page, qr_payload_ok". Intake table: "upload one PDF (envelope front,
  back, then contents)".
- Suggested fix: Store per-request derived scans (envelope images plus only
  that request's pages) and serve only those to the caller; or route any
  envelope matching more than one account to staff review, which splits it
  before anything is exposed. Compute the address HMAC per matched
  account. Test: an intake with pages from two accounts never returns one
  account's page in the other's GET or scan link.

### R1-5: Idempotency key scope is unspecified, inviting a cross-tenant collision

- Severity: major
- Category: security
- Finding: `idempotency_key` sits on `requests` with no stated uniqueness
  scope. A global unique index either returns another account's request to
  a caller who reuses a common key (for example a UUID copied from docs, or
  a deliberately guessed key) or leaks its existence through a conflict
  error under RLS. The plan also says the header is "required on every
  POST" but only stores it for creates (quotes, cancel, extend have no
  storage), and does not say what happens when one key is reused with a
  different body.
- Evidence: "`Idempotency-Key` header required on every POST"; `requests`
  row "..., imb_serial, idempotency_key". Test: "Two creates with one
  idempotency key return one request."
- Suggested fix: Unique on `(account_id, live, idempotency_key)`, store a
  body hash and return `409` on mismatch, and say which other POSTs honor
  the key and where it is stored. Add a test: two accounts using the same
  key get two independent requests.

### R1-6: Documents that the plan admits may hold `restricted` data get only `confidential` handling

- Severity: major
- Category: compliance
- Finding: The plan concedes callers' PDFs "may hold anything, including
  `restricted` data" and says storage is "built as if they might be
  present", but then relies only on R2's default at-rest encryption, which
  any reader of the bucket bypasses. Checklist section 1 requires
  `restricted` data to be "stored separately or encrypted at field level"
  with access limited. Wet-ink forms are exactly where SSNs, dates of birth
  and health answers appear (FCRA authorizations, I-9s, consents), and a
  terms-of-service ban is not a control. Staff with the verifier role can
  also read the whole caller PDF, which the matching step does not need.
- Evidence: "Callers' documents may hold anything, including `restricted`
  data. v1 terms forbid ... the API cannot enforce that, so storage and
  access are built as if they might be present (encrypted at rest by R2,
  short-lived links, audited access)." Table: "Caller's PDF and stamped
  PDF | `confidential` ... | System, staff with verifier role".
- Suggested fix: Encrypt documents and scans as objects with a per-request
  data key wrapped by a Workers-secret key (no managed key service, so no
  idle cost), decrypted only in the files-origin path after authorization.
  Limit staff to signature-block crops and page thumbnails needed for
  matching, with full-page views audited. Or classify these objects as
  `restricted` and record the justification the checklist asks for.

### R1-7: "Return address never stored clear" is false; the envelope scan holds it and goes to the caller

- Severity: major
- Category: privacy
- Finding: The plan builds a per-caller HMAC so OnlyHuman "can count
  repeats without paperfulpost handing over the clear address", and states
  the address is "never stored clear". But the intake scan includes the
  envelope front, which shows the return address, is stored in R2 for up
  to the hold term (max 2555 days), and is served to the caller. The
  privacy property claimed in three places does not hold, and the signer's
  postal address outlives the 90-day signer data deletion by years.
- Evidence: "paperfulpost returns a keyed hash of the normalized return
  address per caller ... without paperfulpost handing over the clear
  address"; Retention: "Return address | Never stored clear";
  "Scans (R2) | Kept for the caller's chosen term, default 365 days, max
  the hold term".
- Suggested fix: Decide which it is. Either redact the return-address
  region from the envelope image given to callers (keeping the unredacted
  image staff-only and on the signer-data clock), or drop the claim and
  classify the envelope scan as holding the signer's address, with
  retention and notice to match.

### R1-8: Staff can match any scan to any request; the MAC recheck does not stop an insider

- Severity: major
- Category: security
- Finding: The browser decodes QR codes and sends payloads; the server
  "rechecks every `mac`". A MAC proves the payload is genuine, not that it
  came from the uploaded scan. Staff with the verifier role can read the
  stamped PDF, so they hold valid payloads for every request. A staff
  member acting outside their role (or one person holding every role, as
  v1 allows) can upload any scan, submit genuine payloads, tick "signed"
  and key a postmark: every element of a `verified` receipt is
  staff-entered, and nothing server-side ties the payload to the image.
  The plan's claim that forged codes are "rejected the same way either way"
  overstates the control.
- Evidence: "The server does not trust the browser's result blindly: it
  rechecks every `mac`, so a wrong or forged code is rejected the same way
  either way." Classification table gives "staff with verifier role" read
  access to the stamped PDF. "In v1 one person may hold every role".
- Suggested fix: Remove staff read access to the stamped PDF (system only;
  staff see block rectangles). Have the browser submit, per page, the
  QR crop image and its location, and have the server re-decode that crop
  (small, cheap) or store its hash in the custody event so the claim is
  checkable later. Separate upload (receiver) from match confirmation
  (verifier) in the role model, and state the insider limit in "Limits v1
  states openly".

### R1-9: Cropping signature blocks from scans needs the image registration the plan says v1 does not do

- Severity: major
- Category: correctness
- Finding: The block check shows "each block cropped from the scan". Block
  rectangles are in PDF points on the original page, which was then shrunk
  to 94% inside a margin strip, printed at unknown scale, folded in thirds,
  and scanned with skew. Mapping those rectangles onto scan pixels requires
  finding the corner marks and computing a transform, which is the
  registration the plan defers ("v1 does not do that comparison"). Unit 5
  is costed as Sonnet "forms over the unit 1 functions".
- Evidence: Intake table: "Each block cropped from the scan, shown with
  signed / blank / unclear". "The corner squares let a later version line
  the scan up with the original ... v1 does not do that comparison". Unit
  5: "Sonnet | Forms over the unit 1 functions; the server holds the rules
  | 260k".
- Suggested fix: Either scope v1 to showing the full page with the block
  rectangle drawn approximately and the staff member judging (and say a
  misaligned box is expected), or make corner-mark registration an
  explicit sub-unit with its own tier (Opus, first instance of a fiddly
  pattern) and estimate. Also state how block coordinates handle page
  `/Rotate` and CropBox offsets.

### R1-10: Test and live separation is not enforced in one place, and mailed test pages are unhandled

- Severity: major
- Category: security
- Finding: `api_keys` has no mode column, so "test or live" must come from
  parsing the key prefix before lookup, which is not stated. `requests.live`
  exists but RLS is per account only, so every query must remember to
  filter by mode, against principle 4 ("enforced in one place ... not
  remembered at each call site"). The QR payload and MAC carry no mode, so
  a test page (watermark trimmed off) mailed to the box decodes and matches
  a test request, and the plan does not say what intake does with it. Staff
  then spend unpaid time on it, against goal 5.
- Evidence: "`api_keys` | id, account_id, key_hmac, created_at,
  revoked_at" (also no name, though the dashboard has "create, name").
  "QR payload is `PFP1.<request id>.<page>.<total>.<mac>`". Goal 5: "Staff
  never do work a caller has not prepaid for."
- Suggested fix: Add `mode` and `name` to `api_keys`; set the mode as a
  transaction-local setting alongside the account and enforce it in the
  RLS policy. Put the mode in the QR payload (or use a separate MAC key per
  mode). At intake, a test-mode match is logged and shredded with no
  further work, like `expired_return`.

### R1-11: No security audit log in the design

- Severity: major
- Category: compliance
- Finding: Checklist section 2 requires login, permission change, export,
  delete and access events in an append-only audit log with a stated
  retention, and principle 4 makes it a library call. The plan repeatedly
  says "audited" (staff scan access, unmatched-mail search, scan reads)
  but the data model has no audit table, unit 0 copies only "OnlyHuman auth",
  and `custody_events` covers physical steps, not key creation, key
  revocation, webhook secret rotation, MFA changes, staff role grants,
  ledger adjustments or staff reads of documents.
- Evidence: Data model table lists no `audit_events`. "staff by role,
  audited"; "that search is audited"; unit 0: "OnlyHuman auth copied".
- Suggested fix: Copy OnlyHuman's `audit_events` table and audit library in
  unit 0, list it in the data model with its 7-year retention and purge
  role, and enumerate the events it records. Make every staff read of a
  document or scan audited by construction, as OnlyHuman plan 0003 C4 does.

### R1-12: Data subject rights and account closure are not designed

- Severity: major
- Category: privacy
- Finding: Checklist section 3 asks whether records can be exported and
  deleted on request, including backups, derived data and caches. The plan
  names paperfulpost a processor but does not say how a signer's deletion
  or access request (received by us or the caller) is handled, how a
  caller instructs deletion of one request before its term, what account
  close deletes (requests, scans, held originals, webhook logs), or the
  Neon restore window after which deleted data is gone from backups.
  Signatures in scans can persist for up to seven years.
- Evidence: Dashboard: "close account (export first)" with nothing on
  what follows. Retention table has no row for account close or for a
  deletion instruction. No `DELETE /v1/requests/{id}` or equivalent.
- Suggested fix: Add a caller-instructed delete for a request (scans,
  signer fields, stamped PDF; custody chain kept as hashes), a rule for what
  happens to scans and held originals on account close, a routing rule for
  signer requests that reach us directly, and the backup window.

### R1-13: Processor decisions are incomplete

- Severity: major
- Category: compliance
- Finding: The plan itself says that for OnlyHuman "paperfulpost is a new
  processor of candidate data ... and needs its own row", but no open
  decision asks Rafael for it, and the checklist makes a new processor a
  blocking decision. The new repo also needs its own processor register;
  Cloudflare (Workers, R2, Email Service, Queues, Turnstile via "OnlyHuman's
  bot check", rate limiting) and Neon rows there need his approval too.
  "Extend" is not an approval.
- Evidence: "For OnlyHuman, paperfulpost is a new processor of candidate
  data (a signed form, a resume) and needs its own row". Decisions table
  rows 7 and 12 cover Lob and Stripe only. "Signup is behind OnlyHuman's
  bot check".
- Suggested fix: Add a blocking decision: paperfulpost as an OnlyHuman
  processor (gates unit 8 on real data), and a decision approving the
  initial paperfulpost register rows (Cloudflare services including
  Turnstile, Neon). Note the DPA between the two entities if they are
  separate companies.

### R1-14: Lob address verification has no spend cap and no stated price

- Severity: major
- Category: cost
- Finding: The plan admits "a lookup costs money even when the create
  fails" but gives no per-lookup price, no global counter, and no answer
  to whether `POST /v1/quotes` (which takes "the same body without the
  document", including `postal_address`) also calls verification. Rate
  limits "per key" do not cap the total, since keys and accounts multiply.
  Principle 2: a path that can spike gets a hard cap, built if the vendor
  has none. Separately, the Lob Developer plan's 500-letter ceiling is
  treated as a spend cap but is also an outage at letter 501 for every
  caller, with no stated behavior.
- Evidence: "Address verification is called only after the request
  validates, and is rate limited per key, because a lookup costs money even
  when the create fails." "Lob's Developer plan caps at 500 letters a
  month, which is also our spend ceiling there."
- Suggested fix: State Lob's verification price and included volume, add a
  global monthly counter that stops lookups and letters before the plan
  limits with a named alert recipient, say whether quotes verify (better:
  they do not), and define the API error when the monthly letter ceiling
  is reached so creates fail before charging.

### R1-15: Card chargebacks break "no physical work starts unpaid"

- Severity: major
- Category: correctness
- Finding: Prepaid top-ups via Stripe can be disputed weeks later, after
  staff time and Lob postage are spent. The plan handles only
  `checkout.session.completed`. There is no handling of disputes, no
  negative balance state, and no freeze of the account or its open
  requests. Self-serve with a stolen card is the obvious abuse, and goal 5
  is the plan's own goal.
- Evidence: "A `checkout.session.completed` webhook, signature checked and
  idempotent on Stripe's event ID, writes a ledger credit." Ledger kinds:
  "`top_up`, `charge`, `refund`, `adjustment`". Goal 5.
- Suggested fix: Handle `charge.dispute.created` and its outcome: write a
  ledger entry, allow a negative balance, freeze creates and live keys,
  and say what happens to open requests. Consider a hold period before a
  first top-up funds outbound mail. Add a test.

### R1-16: Critical-path tests are missing

- Severity: major
- Category: testing
- Finding: Checklist section 2 requires a cross-tenant test for every new
  endpoint touching `confidential` data. The plan has one, for
  `GET /v1/requests/{id}`. Missing: scan and document links on the files
  origin, dashboard request views and CSV export, webhook endpoint CRUD and
  delivery history, cancel and extend on another account's request, the
  signer page token (R1-2), mixed envelopes (R1-4), idempotency across
  accounts (R1-5), test receipts not verifying as live (R1-3), test mode
  not emailing signers (R1-1). Lob webhooks have no bad-signature test
  though Stripe's do. Staff role tests are one line covering five roles.
- Evidence: Tests section, first bullet: "Create, then GET as another
  account's key returns not found." Lob: "A Lob letter-rejected webhook
  cancels and fully refunds the request" only.
- Suggested fix: Add one cross-account test per confidential endpoint
  (they can share a table-driven harness), a Lob bad-signature test, a
  per-role denial test for each staff action that changes custody state,
  and the tests named in R1-1 to R1-5.

### R1-17: Auth and permission units are on the wrong tier

- Severity: major
- Category: estimate
- Finding: `model-tiers.md` puts "Auth and permission logic" on Opus.
  Unit 9 builds caller signup, MFA, legal acceptance and API key
  management on Sonnet; unit 5 builds the five staff roles and their gates
  on Sonnet. "Follows OnlyHuman's auth" does not make the copy safe: the
  caller model (accounts, one user, keys, test and live) differs from
  OnlyHuman's.
- Evidence: "| 9 | Accounts and dashboard: signup, MFA, legal acceptance,
  keys, endpoints ... | Sonnet |"; "| 5 | Staff console: roles, ... |
  Sonnet |".
- Suggested fix: Put the role and key logic on Opus, either by moving it
  into unit 1 or 2 (both Opus) or by splitting units 5 and 9 into an Opus
  authz part and a Sonnet forms part.

### R1-18: The review estimate is far below this repository's history

- Severity: major
- Category: estimate
- Finding: Unit 12 budgets three ASR rounds at 270k (90k each) for an
  894-line plan with payments, auth, a new vendor and physical custody.
  Recorded actuals here are 103k to 143k per round, with 4 rounds for plan
  0004 and 14 for 0002b. The three execution plans A, B and C each get
  "its own ASR", which no unit budgets, and author revision time is not
  budgeted either. A 1.5x overrun, which triggers a retrospective, looks
  likely.
- Evidence: "| 12 | ASR rounds on this spec (3 expected) | Opus | ... |
  270k |". "execution runs as three plans, each with its own ASR".
  Plan 0004 actuals: "ASR rounds 1 to 4 | 480k | 502k"; plan 0002b: "ASR
  rounds 1 to 14 | 300k | 1,664k".
- Suggested fix: Re-estimate unit 12 at about 120k per round and at least
  five rounds, add ASR and revision lines for plans A, B and C, and add an
  author revision line.

### R1-19: Accessibility and accommodation for signers are not addressed

- Severity: major
- Category: compliance
- Finding: When OnlyHuman is the caller, the signer page, email and cover
  sheet are candidate-facing, and checklist section 4 requires WCAG-level
  usability and "a path" for accommodation requests. The plan now owns
  these surfaces but says nothing about them. The attestation checklist
  ("stroke start and end show varying pressure", "pen impression") will
  fail a signer who signs with a stamp, a mark, an assistive grip or a
  helper, and nothing routes that case. "OnlyHuman's use stays under plan
  0005's analysis" does not cover screens and criteria this plan
  introduces.
- Evidence: Compliance impact, section 4: "paperfulpost does not decide
  anything about candidates. OnlyHuman's use stays under plan 0005's
  analysis." Attestation checklist in the Intake table.
- Suggested fix: State the signer page meets the project's accessibility
  standard, add an accommodation note in the signer copy (and a channel
  back to the caller), and add an attestation outcome for "signed by an
  accepted alternative method" so it is reported, not failed.

### R1-20: CSRF and security headers are not stated for the two SPAs

- Severity: minor
- Category: security
- Finding: Checklist section 2 "Browser" is not addressed. The dashboard
  and staff console are SPAs with session auth; the plan does not say
  whether they share an origin (a staff session cookie on the caller
  dashboard origin widens exposure), nor CSRF protection, CSP, HSTS or
  frame options.
- Evidence: "Dashboard (a React SPA on the paperfulpost origin)"; "The
  staff console is a small React SPA like OnlyHuman's."
- Suggested fix: Put the staff console on its own host, and state CSRF and
  headers as copied from OnlyHuman.

### R1-21: Secrets are not named by config key

- Severity: minor
- Category: security
- Finding: The checklist asks for secrets named by config key. The plan
  lists the MAC key, receipt signing key (live and test), address-hash key
  wrapper, API key pepper, webhook secret encryption key, Stripe, Lob and
  IV-MTR credentials only by description, and does not say which Worker
  holds each.
- Evidence: Classification table row "API key HMACs, webhook secrets, MAC
  key, receipt signing key ...".
- Suggested fix: A table of config keys per Worker, as OnlyHuman plan 0003
  has.

### R1-22: Classification table says callers' secrets are written by "admin command"

- Severity: minor
- Category: correctness
- Finding: API keys and webhook secrets are created by callers in the
  dashboard, not by an admin command.
- Evidence: "API key HMACs, webhook secrets, ... | `restricted` | System
  only | Admin command".
- Suggested fix: Split the row by writer.

### R1-23: Scan retention rule is ambiguous and has no API field

- Severity: minor
- Category: correctness
- Finding: "max the hold term" has no meaning for the default `destroy`
  disposition, and the request body has no field for the caller's chosen
  scan term.
- Evidence: "Scans (R2) | Kept for the caller's chosen term, default 365
  days, max the hold term".
- Suggested fix: Add `scan_retention_days` with bounds and say how it
  relates to `hold_days`.

### R1-24: "Stops reminders" refers to a feature that does not exist

- Severity: minor
- Category: correctness
- Finding: Cancel "stops reminders" but no reminder emails are specified,
  and fan-out says "at most 1 email".
- Evidence: "`POST /v1/requests/{id}/cancel`: stops reminders"; "at most 1
  email".
- Suggested fix: Remove, or specify reminders and count them in fan-out
  and caps.

### R1-25: The daily create limit is per key, so more keys lift it

- Severity: minor
- Category: cost
- Finding: Callers can create any number of keys, so a per-key limit does
  not cap staff load.
- Evidence: "A per-key create limit per day (default 50) caps staff load
  even for a rich caller."
- Suggested fix: Make it per account and per mode.

### R1-26: QR MAC encoding and length are unstated

- Severity: minor
- Category: security
- Finding: "First 10 characters" is 40 bits in hex or 50 in base32. Either
  suffices against offline guessing that costs a stamp per try, but the
  spec should be exact, and the MAC input should include the mode (R1-10).
- Evidence: "`mac` is the first 10 characters of an HMAC over the rest".
- Suggested fix: Name the encoding and bit length.

### R1-27: PDF handling on Workers is optimistic

- Severity: minor
- Category: correctness
- Finding: A Worker cannot put a "CPU budget" around a `try`; it is killed
  at the CPU limit. `pdf-lib` does not handle encrypted PDFs well. The
  unit 0 spike should cover these.
- Evidence: "`pdf-lib` parse in a try with a CPU budget".
- Suggested fix: Reject encrypted PDFs by code; set the Worker CPU limit
  explicitly; add a pathological-PDF fixture to the spike.

### R1-28: Custody chain details: concurrent appends, purge and canonical form

- Severity: minor
- Category: correctness
- Finding: Two staff actions on one request at once both read the same
  `prev_hash`; the plan does not say a unique `(chain, seq)` forces a
  retry. The app role has no DELETE, but the 7-year retention needs a
  purge role. "Canonical JSON" is not pinned to a spec.
- Evidence: "`hash = SHA-256(prev_hash || canonical JSON of this row)`";
  "no UPDATE or DELETE grant for the app role"; "Kept for 7 years".
- Suggested fix: Unique `(chain, seq)` with retry, a named purge role, and
  RFC 8785 for canonical JSON.

### R1-29: Admin powers over money and holds are not logged as custody events

- Severity: minor
- Category: security
- Finding: An admin can credit any account ("adjustment ... with reason"),
  flag or unflag legal holds, and approve live keys, including on an
  account they created. Only approval is said to be logged.
- Evidence: "adjustment (admin, with reason)"; "An admin can flag a
  request"; "Approval is a custody-style logged event."
- Suggested fix: Log all three to the audit log (R1-11) and forbid
  approving an account whose user email matches the staff member's.

### R1-30: Signer email HMAC key in receipts is unstated

- Severity: minor
- Category: privacy
- Finding: If one global key is used, receipts from different callers can
  be linked by signer.
- Evidence: "the receipt keeps only an HMAC of the email".
- Suggested fix: Use the per-caller key, as for addresses.

## Compliance checklist coverage

- Section 1, classification: applies. Covered by the table, but documents
  that may be `restricted` are handled as `confidential` (R1-6), and the
  return-address claim is wrong (R1-7).
- Section 2, security: applies. Gaps in public routes (R1-2), abuse and
  email (R1-1), tenant isolation in idempotency and intake (R1-4, R1-5),
  test and live separation (R1-10), insider controls (R1-8), audit log
  (R1-11), browser (R1-20), secrets naming (R1-21), cross-tenant tests
  (R1-16). SSRF is handled by registered endpoints. Breach detection
  covered by reference.
- Section 3, privacy: applies. Processor role, purpose and retention
  covered; data subject rights and close missing (R1-12); processor
  decisions incomplete (R1-13); signer notice deferred to counsel
  (decision 9), acceptable.
- Section 4, HR law: applies when OnlyHuman is the caller. No automated
  decisions, BIPA handled. Accessibility and accommodation missing (R1-19).
- Section 5, SOC2: applies. Custody chain is good CC6 and C1 evidence;
  general audit log missing (R1-11); backups and restore for the new Neon
  project and bucket are not mentioned (A1).
- Section 6, AI: does not apply; no LLM calls.

## Out of scope

- DNS rebinding against registered webhook hosts. Workers cannot reach a
  private network, so impact is low; revisit if callbacks ever leave
  Workers.
- A two-person rule for attestation and a public timestamp anchor for
  receipts, both already listed as later work.
- Whether the briefing's SASE should be a true prepaid envelope is a
  product choice already put to Rafael as decision 7.

## Verdict rationale

The plan is thorough about the physical workflow and honest about what the
mail can prove, but four blockers are open: free test accounts can email
anyone a hosted PDF, the signer link that exposes documents is undesigned,
test receipts can be passed off as real attestations, and mixed envelopes
leak one caller's documents to another. Fifteen majors cover tenant
scoping, `restricted` data, a false privacy claim, insider controls,
audit logging, subject rights, processors, spend caps, chargebacks, tests,
tiers, estimates and accessibility. None needs Rafael's judgment beyond the
decisions the plan already lists, so this is CHANGES REQUIRED, not
ESCALATE.
