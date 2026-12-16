# ASR 02: Plan 0006 paperfulpost, a mail-based human verification API

| Field | Value |
|---|---|
| Plan | `docs/plans/0006-paperfulpost/plan.md` at commit `9e6bde0` (revision 3) |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-15 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | Test signer email goes only to the account's own address; test signer pages need the account login; a global daily email counter exists. The shared counter opens a smaller availability issue, see R2-13 |
| R1-2 | Resolved | Signer page now specified: 256-bit token stored as HMAC, lifetime, revocation, contents, files origin, rate limit, headers. New gaps in R2-1 (token stored raw in idempotency responses) and R2-10 (revocation at `received`) |
| R1-3 | Resolved | `livemode` inside the signed payload, `req_test_` IDs, separate test key URL, test added. The simulate endpoint's own mode guard is unstated, see R2-3 |
| R1-4 | Resolved | Split step writes one derived scan per request; per-account address HMAC; test added. But the derived scan carries the envelope image, see R2-5 |
| R1-5 | Resolved | `idempotency_keys` unique on (account, mode, key) with body hash and 409; tests added. Scope excludes path, see R2-12 (minor) |
| R1-6 | Resolved in principle | Per-request AES-256-GCM data keys wrapped by `DOCUMENT_KEK`, objects classified `restricted`. Gaps: objects with no request (R2-6) and a key distribution that does not match the flows (R2-7) |
| R1-7 | Resolved, with regression | The "never stored clear" claim is gone and the envelope image is on the 90-day signer clock. The derived scan copies the envelope image onto the 365-day scan clock, see R2-5 |
| R1-8 | Partly resolved | Server-side crop decoding with stored crop hashes, receiver and verifier split, insider limit stated. The typed-code fallback reopens the hole, see R2-2 |
| R1-9 | Resolved | "the drawn rectangle is approximate. Staff judge from the whole page"; `/Rotate` and CropBox honored |
| R1-10 | Resolved | `api_keys.mode`, RLS checks account and mode, test page codes prefixed and shredded at intake, test added |
| R1-11 | Resolved | `audit_events` copied in unit 0, events enumerated, 7 years, `pfp_purge`. No test that a staff document view writes the event, see R2-18 |
| R1-12 | Resolved | `DELETE /v1/requests/{id}/data`, signer contact routing, export, account close, backup window. Deleting an open request is undefined, see R2-11 (minor) |
| R1-13 | Resolved | Decisions 14 and 15 added as blocking |
| R1-14 | Resolved | Global counters for letters (450, alert at 400) and address verification; quotes never verify |
| R1-15 | Resolved | Dispute handling, freeze, 7-day hold on outbound from first top-up, test added. Residual in R2-20 (minor) |
| R1-16 | Resolved | Table-driven cross-account test, Lob bad-signature test, per-role denial test. Remaining gaps in R2-18 |
| R1-17 | Resolved | Units 5a and 9a split out on Opus. Residual in R2-17 (minor) |
| R1-18 | Resolved | Spec ASR at 600k, execution ASR 660k, author revisions 250k; total recomputes to 3.92M |
| R1-19 | Resolved | WCAG 2.2 AA, accommodation note, `alternative_method` attestation outcome. Residual in R2-19 (minor) |

Round 1 minors R1-20 to R1-30 are all addressed in revision 3 (separate
hosts, secrets table, split writer row, `scan_retention_days`, reminders
removed, per-account limit, random page codes, encrypted PDFs and CPU limit,
`(chain, seq)` and RFC 8785, audit of admin powers, per-caller email HMAC).

## Findings

### R2-1: The raw signer link token is stored in the idempotency response

- Severity: major
- Category: security
- Finding: The plan stores the signer token "only as" an HMAC and returns
  `signer_url` "once at create, like an API key". But every POST's saved
  response is kept in `idempotency_keys.response` for 24 hours, and the
  create response and the `signer_link` rotation response both contain
  `signer_url`, which carries the token in its path. So the bearer
  credential for the one unauthenticated document route sits in clear in
  the database for a day, readable by anything that reads that table
  (backups, the 7-day Neon restore window, a staff or support query). The
  classification table does not list the `response` column at all.
- Evidence: "Token: 256 bits random, in the URL path, stored only as
  `computeTokenHMAC(...)`"; "Keys are stored in `idempotency_keys`, unique
  on (account, mode, key), with a hash of the body and the saved response
  for 24 hours"; "Response `201`: { ..., "signer_url": "...", ... }";
  "`POST /v1/requests/{id}/signer_link` revokes the signer link and returns
  a new one."
- Suggested fix: Strip `signer_url` from the saved response; a replay
  returns the request without it (callers rotate if they lost it), or
  store the token encrypted under a key only the api Worker holds and
  deleted at 24 hours. Classify `idempotency_keys.response`. Test: after a
  create, no column in any table contains the token string.

### R2-2: Typed page codes bypass the crop decoding control

- Severity: major
- Category: security
- Finding: Revision 3's answer to R1-8 is that the server decodes the QR
  crop itself, so "a staff member who types a valid code for a page that
  does not carry it fails". The same plan keeps a manual path where staff
  type the code from the human-readable line when the QR is damaged and
  calls that match "just as strong". It is not: nothing server-side checks
  that the typed code is on the scanned paper. A receiver acting outside
  their role (or the single v1 staff member) declares a QR "damaged" and
  types any code they have seen in a task, which is exactly the claim R1-8
  said the server must not take on trust. The receipt does not say which
  pages were matched by typing.
- Evidence: "The human-readable line repeats the full ID, so staff can type
  it if the QR is damaged, and the match is just as strong." Against:
  "A staff member who types a valid code for a page that does not carry it
  fails, because the crop does not decode to it."
- Suggested fix: A typed match stores a crop of the printed code line and
  its hash, needs confirmation by a second role (verifier, never the
  uploader when two people exist), and is recorded per page in the custody
  event and on the receipt as "matched by typed code". Drop "just as
  strong". Test: a typed match without verifier confirmation leaves the
  page unmatched.

### R2-3: The simulate endpoint is not stated to refuse live keys and live requests

- Severity: major
- Category: security
- Finding: `POST /v1/test/requests/{id}/simulate` with outcome `attested`
  makes the system finalize a request and sign a receipt. Mode isolation is
  enforced by RLS on "account and mode", which means a live key sees live
  requests. Nothing says the simulate handler refuses a live key or a live
  request, and receipt signing chooses the key in the jobs Worker, which
  holds both `RECEIPT_SIGNING_KEY_LIVE` and `RECEIPT_SIGNING_KEY_TEST`. One
  missing check lets an approved caller self-attest its own live requests
  and obtain a live-signed receipt saying a person examined wet ink: the
  R1-3 forgery through the front door. No test covers it.
- Evidence: "`POST /v1/test/requests/{id}/simulate` with an outcome
  (`received`, `verified`, `needs_attention`, `attested`, ...)";
  "`RECEIPT_SIGNING_KEY_LIVE`, `RECEIPT_SIGNING_KEY_TEST` | Ed25519 receipt
  keys | jobs". Tests: "A test key cannot read or create live requests"
  (nothing on simulate with a live key).
- Suggested fix: The simulate route rejects any live key before lookup and
  any request whose stored `mode` is live; the receipt key is chosen from
  the request row's `mode`, never from the caller. Test: simulate with a
  live key on a live request returns not found and writes no custody event.

### R2-4: Caller-supplied PDFs are rendered in the staff origin and passed to signers unsanitized

- Severity: major
- Category: security
- Finding: An attacker with a caller account controls the PDF. The content
  check shows "our stamped page" beside the scan, rendered by `pdfjs-dist`
  in the staff console's browser on `staff.paperfulpost.com`, where a
  staff session can open documents of every tenant. pdf.js has had script
  execution bugs through crafted fonts when eval is enabled; OnlyHuman met
  the same risk and fixed it (plan 0003 R3-13: pinned version,
  `isEvalSupported: false`). This plan states neither. On the signer side,
  `pdf-lib` copies the caller's pages into the stamped PDF, which we then
  email to strangers from our domain; the plan does not strip JavaScript,
  `OpenAction`, additional actions, embedded files, link annotations or
  forms. The checklist's file upload item also asks for a "malware
  scanning decision", which is absent.
- Evidence: "`pdfjs-dist`: render scanned PDFs to images in the staff
  browser"; Content check: "Each scanned page shown beside our stamped
  page"; "`pdf-lib`: stamp the QR ... onto each page". Inputs bullet lists
  only "PDF sniffed, page and size caps, encrypted PDFs rejected, explicit
  CPU limit".
- Suggested fix: Rasterize stamped pages to images at create (or render
  them in a sandboxed iframe on the files origin, never the staff origin),
  pin pdf.js with `isEvalSupported: false` as OnlyHuman does, and sanitize
  at stamping: drop actions, JavaScript, embedded files, XFA and
  annotations, and flatten forms. Record the malware scanning decision.
  Test: a fixture PDF with an `OpenAction` and an embedded file produces a
  stamped PDF with neither.

### R2-5: Derived scans copy the envelope image onto the longer scan clock

- Severity: major
- Category: privacy
- Finding: The R1-7 fix puts the envelope image (the signer's return
  address) on the 90-day signer data clock unless the caller opts in. But
  the derived scan, which is what the caller receives, is "envelope image
  plus only that request's pages", and derived scans follow
  `scan_retention_days` (default 365, up to 2555). So by default the
  address lives four times longer than the plan says, and
  `keep_envelope_image: false` does nothing for the copy. Deleting the
  original envelope object at 90 days does not delete it from the derived
  PDF.
- Evidence: Split row: "The server writes one derived scan per request
  (envelope image plus only that request's pages)". Retention: "Envelope
  image ... deleted 90 days after the final state unless the caller sets
  `keep_envelope_image: true`"; "Page scans and derived scans |
  `restricted` ... | `scan_retention_days`".
- Suggested fix: Derived scans hold pages only; the envelope image is a
  separate object with its own link and its own clock. Test: 91 days after
  the final state with `keep_envelope_image: false`, no object served for
  the request contains the envelope image.

### R2-6: Intake scans and unmatched mail have no encryption key

- Severity: major
- Category: security
- Finding: The encryption design is per request: "a random per-request
  data key", stored as `requests.data_key_wrapped`. But the receiver
  uploads the envelope image and contents scan before any match, an
  envelope can span several requests and accounts, and unmatched envelopes
  have no request at all and are kept 90 days. `intakes` has `scan_key`
  and `envelope_key` but no wrapped key. So either these objects (which
  hold the same SSNs and health answers that justified the `restricted`
  class) go to R2 in clear, or the implementer invents a scheme. "Every ...
  page scan, envelope image and derived scan is encrypted" is not
  achievable with the data model as written.
- Evidence: "AES-256-GCM with a random per-request data key. That key is
  stored wrapped by `DOCUMENT_KEK`"; `intakes` row: "id, pickup_id,
  source, scan_key, scan_sha256, envelope_key, ..."; "Unmatched envelopes
  | Scan and paper destroyed after 90 days".
- Suggested fix: Give each intake its own wrapped data key
  (`intakes.data_key_wrapped`) for the raw uploads, re-encrypt derived
  objects under each request's key at split, and state the unmatched
  scan's key and access rule. Extend the "objects in R2 are not readable
  without the data key" test to intake and unmatched objects.

### R2-7: The secrets map does not match the flows it must serve

- Severity: major
- Category: correctness
- Finding: The secrets table is the least-privilege story, and it does
  not work as written:
  - "Only the files-origin Worker unwraps it" is false: `DOCUMENT_KEK` is a
    symmetric key also held by api, which can therefore unwrap everything.
    Stamping at create needs plaintext in api anyway, so say so.
  - The Lob letter is built in jobs (`LOB_API_KEY_*` is in jobs) from the
    stamped PDF, but jobs has no `DOCUMENT_KEK`.
  - The split step "writes one derived scan per request", which needs to
    decrypt and re-encrypt, but no Worker on the staff path holds
    `DOCUMENT_KEK`.
  - The 5-minute signed links need a signing key shared between the
    minting Workers (api, staff) and files. None is listed.
  - Files must check "the staff member's open task", but staff cookies
    never reach the files host by design and files has no
    `SESSION_PEPPER`; the check can only be a signed link minted by the
    staff Worker, which is not described.
  - Webhook secrets are created and rotated in the dashboard (api), but
    only jobs holds `WEBHOOK_SECRET_KEK`.
- Evidence: Secrets table rows for `DOCUMENT_KEK` ("files, api (to wrap at
  create)"), `WEBHOOK_SECRET_KEK` ("jobs"), `LOB_API_KEY_LIVE` ("jobs,
  webhook"); "Only the files-origin Worker unwraps it, and only after
  checking the caller's token or the staff member's open task"; "a session
  cookie for one never reaches another".
- Suggested fix: Redraw the table from the flows: which Worker encrypts,
  decrypts and signs at each step. Add `FILES_LINK_SIGNING_KEY` (or name
  the copied OnlyHuman key) and say that staff access to files is a link
  minted by the staff Worker after the task check. Correct the "only the
  files-origin Worker" sentence.

### R2-8: Paid holds of originals have no release path, though the briefing sells one

- Severity: major
- Category: scope
- Finding: The briefing promises "a retained original, available for
  handwriting examination or legal use", and v1 charges for holds of up to
  seven years. Releasing a held original is deferred to later work, so a
  v1 caller pays for custody it cannot use, and the plan does not put that
  to Rafael (decision 2 covers billing, self-serve and outbound, not
  release). Yet account close already mails held originals "by tracked
  mail if they ask and pay", and `originals.status` already has
  `released`, so the mechanism is half built.
- Evidence: Request: "Optionally, a retained original, available for
  handwriting examination or legal use." Plan: "Releasing a held original
  to the caller ... is later work"; account close: "held originals are
  shredded, or mailed to the caller by tracked mail if they ask and pay".
- Suggested fix: Add a minimal v1 release: an admin action on a caller's
  written request, tracked USPS mail, a custody event and an audit event,
  priced as a line. Or add an open decision asking Rafael whether to sell
  holds before release exists.

### R2-9: The unmatched-mail name search reads signer names across every tenant with no role or bounds

- Severity: major
- Category: security
- Finding: "Staff may search by the signer name printed on the page" is a
  lookup into every caller's signer list. The plan names no role for it,
  no match rule (substring search lets a staff member enumerate signers by
  prefix) and no result limit, and says only that it is audited. A
  receiver acting outside their role can list which people are signing
  for which callers. The checklist requires that "every read checks tenant
  and role. Default deny"; the plan elsewhere claims "There is no
  browse-all view".
- Evidence: "Unmatched mail. An envelope with no readable page code goes
  to an 'unmatched' list. Staff may search by the signer name printed on
  the page; that search writes an audit event."
- Suggested fix: Limit it to the verifier role inside an open unmatched
  intake task, exact normalized full-name match only, restricted to
  requests in `awaiting_return` or `needs_attention`, returning request ID
  and page count only, with a small result cap. Add it to the per-role
  denial test.

### R2-10: Revoking the signer link at `received` strands `needs_attention` signers

- Severity: minor
- Category: correctness
- Finding: The link is revoked at `received`, but a `needs_attention`
  request "stays open ... so a signer can mail the missing page", and a
  `content_differs` page needs a fresh copy. The plan does not say whether
  `POST /v1/requests/{id}/signer_link` works after `received`.
- Evidence: "Revoked at cancel, at expiry, and when the request reaches
  `received`"; "A request in `needs_attention` stays open until
  `expires_in_days`".
- Suggested fix: Keep or reissue the link in `needs_attention`, and say
  which statuses allow rotation.

### R2-11: Deleting the data of an open request is undefined

- Severity: minor
- Category: correctness
- Finding: `DELETE /v1/requests/{id}/data` on an `awaiting_return` request
  removes the stamped PDF, so a later envelope cannot be content-checked,
  and staff do intake work the caller has abandoned.
- Evidence: "`DELETE /v1/requests/{id}/data` deletes scans, the envelope
  image, the PDFs and signer fields at once".
- Suggested fix: Deleting an open request cancels it first (refund per the
  Billing table), so a late envelope is handled as expired.

### R2-12: Idempotency body hash does not cover the method and path

- Severity: minor
- Category: correctness
- Finding: Cancel, extend and signer-link POSTs have small or empty bodies.
  A caller reusing one key for cancels of requests A and B gets A's saved
  response for B, with no 409, and B stays open.
- Evidence: "with a hash of the body and the saved response"; "The same
  key with a different body returns `409`".
- Suggested fix: Hash method, path and body together.

### R2-13: One account's usage can exhaust global caps for every caller

- Severity: minor
- Category: cost
- Finding: The global daily email counter counts test emails too, so many
  bot-checked test accounts emailing themselves stop live signer emails
  for every paying caller. Likewise one approved caller with a large
  balance can use the whole 450-letter month (50 a day for nine days) or
  the address verification allowance.
- Evidence: "A global daily email counter stops signer and account emails
  at a set limit"; "A global monthly counter stops mail-option creates at
  450".
- Suggested fix: Separate test and live email budgets, a per-account daily
  test email cap, and a per-account monthly share of letters and
  verifications below the global cap.

### R2-14: `expires_in_days` has no bounds

- Severity: minor
- Category: correctness
- Finding: The signer link lives until `expires_at`, and signer data is
  deleted 90 days after the final state, so an unbounded expiry keeps a
  public document link and signer data alive indefinitely.
- Evidence: "`expires_in_days`: after this, a returned envelope is logged,
  destroyed" (no range given; `hold_days` and `scan_retention_days` have
  one).
- Suggested fix: State a range, for example 7 to 180.

### R2-15: Stack section contradicts intake on where QR codes are decoded

- Severity: minor
- Category: correctness
- Finding: The stack says `zxing-wasm` runs in the browser, not the
  Worker; intake (the R1-8 fix) says the server decodes crops with it.
- Evidence: "`zxing-wasm`: read QR codes. Runs in the staff console's
  browser, not the Worker"; "The server decodes those itself with
  `zxing-wasm`".
- Suggested fix: Say it runs in both, and keep it in the unit 0 Workers
  spike.

### R2-16: The staff database access pattern is not stated

- Severity: minor
- Category: security
- Finding: RLS is keyed on account and mode, but staff work across
  accounts (page code lookup, split, approval, unmatched search). The plan
  says "task-scoped document access" without saying how that meets
  principle 4. OnlyHuman's answer is `staff_*` SECURITY DEFINER functions
  scoped to an assigned item, with a catalog test
  (`src/database/cross-tenant-functions.test.ts`).
- Evidence: Unit 5a: "Staff authz: roles, task-scoped document access";
  "RLS on every caller table checks the transaction-local account and
  mode".
- Suggested fix: Name that pattern as the one copied, and copy its catalog
  test.

### R2-17: Test-mode email routing, the R1-1 control, is on Sonnet

- Severity: minor
- Category: estimate
- Finding: Unit 4 builds "test-only email routing", the control that stops
  test mode being an email relay, on Sonnet with the reason "the isolation
  rules live in unit 1". Email routing is not RLS.
- Evidence: "| 4 | Webhook outbox, ...; test mode, simulate, test-only
  email routing | Sonnet |".
- Suggested fix: Move routing and the simulate guard (R2-3) into unit 3 or
  5a (Opus).

### R2-18: Remaining test gaps on critical paths

- Severity: minor
- Category: testing
- Finding: No test that an unauthenticated browser gets 404 on a test-mode
  signer page; no test that a staff document view writes an audit event
  (checklist: access to `restricted` is audited); no test for the global
  email and verification counters stopping sends.
- Evidence: Tests section; "Test signer pages open only for the logged-in
  account user"; "each view writes an audit event".
- Suggested fix: Add those three, plus the tests named in R2-1 to R2-6.

### R2-19: Signers are told to contact the caller but given no contact

- Severity: minor
- Category: compliance
- Finding: The accommodation note sends signers to the caller, but the
  signer page shows only the account name.
- Evidence: "should contact the caller"; signer page shows "the caller's
  account name, the page count, instructions, an accommodation note".
- Suggested fix: Require a caller support contact at go-live (step 2 of
  Going live) and show it on the signer page and email.

### R2-20: Disputed accounts still get staff work on open requests

- Severity: minor
- Category: correctness
- Finding: After a dispute, "requests still awaiting return stay open", so
  staff process envelopes funded by money that may be clawed back, against
  goal 5. A stolen-card account needs no outbound mail to cause this.
- Evidence: "Requests already received are finished; requests still
  awaiting return stay open but nothing new is mailed."
- Suggested fix: Hold intake for frozen accounts until the dispute closes;
  if lost, handle returns as expired.

## Compliance checklist coverage

- Section 1, classification: applies. Covered, with `restricted` for
  documents; unclassified `idempotency_keys.response` (R2-1).
- Section 2, security: applies. Public routes, test and live isolation,
  audit log, origins and headers now covered. Gaps: token at rest (R2-1),
  insider bypass (R2-2), simulate guard (R2-3), active content and malware
  decision for uploads (R2-4), encryption of intake objects (R2-6), secrets
  map (R2-7), cross-tenant staff search (R2-9). SSRF covered by registered
  endpoints.
- Section 3, privacy: applies. Processor role, retention, subject rights,
  processors (decisions 14, 15) covered. Envelope retention leak (R2-5).
- Section 4, HR law: applies when OnlyHuman is the caller. No automated
  decisions; WCAG and accommodation added; contact gap (R2-19).
- Section 5, SOC2: applies. Custody chain, audit log, backups window
  covered; restore testing for the new Neon project and bucket is still
  not mentioned (A1), noted here rather than as a finding since OnlyHuman's
  copied setup may carry it.
- Section 6, AI: does not apply; no LLM calls.

## Out of scope

- The caller's account name on the signer page and email is self-chosen;
  a verified business name (from the live-key review) would cut phishing
  risk. Decision 11 already puts vetting to Rafael.
- Physical vetting of staff who handle `restricted` paper is not required
  by the policy files.
- DNS rebinding against registered webhook hosts, as in round 1.

## Verdict rationale

Revision 3 resolves all four round 1 blockers and most majors, and the
design is substantially stronger. Nine new majors remain: the signer token
stored raw in idempotency responses, a typed-code path that undoes the
insider control, an unguarded simulate path to live receipts, unsanitized
caller PDFs in the staff origin, envelope images kept on the long scan
clock, unencrypted intake objects, an unworkable secrets map, a sold hold
with no release, and an unscoped cross-tenant name search. All are fixable
by the author without a new decision from Rafael except optionally R2-8, so
this is CHANGES REQUIRED.
