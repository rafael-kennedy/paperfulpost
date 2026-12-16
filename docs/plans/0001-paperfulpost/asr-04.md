# ASR 04: Plan 0006 paperfulpost, a mail-based human verification API

| Field | Value |
|---|---|
| Plan | `docs/plans/0006-paperfulpost/plan.md` at commit `3f538a5` (revision 5) |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-15 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R3-1 | Resolved | Token moves to the URL fragment, exchanged by POST at `/signer/session` for a 30-minute path-scoped cookie; `/signer/` path segments redacted as a backstop; test added ("request logs for `/signer/` paths never contain a token"). Residual on where the signer page lives, see R4-7 |
| R3-2 | Resolved | Decision 19 (Rafael generates the KEKs offline, escrow in his password manager), `key_version` on wrapped keys, rotation as add, rewrap, retire, with a test. Residuals on keys the secrets table does not name, see R4-5 |
| R3-3 | Partly resolved | Duplicates now have a rule and a test ("A page code arriving after `verified` is marked duplicate"). The rule does not cover a re-mailed page that replaces a failed one, which R3-3's fix named ("A duplicate for a page that failed replaces it"), and as written it blocks the cure path. Raised as R4-2 |

Round 3 minors: R3-4 resolved (outcome states and `closed` defined, signed
addenda after `closed`), with leftover wording in R4-11. R3-5 resolved
(pending release, dashboard confirmation with MFA, email, billing row,
columns, test). R3-6 mostly resolved (search only from inside an unmatched
intake, `needs_attention` included); the confirmer must differ only from
the searcher, not the receiver, which is acceptable. R3-7 resolved for the
named columns; `metadata` is still unclassified (R4-15) and some encrypted
columns have no key version (R4-5). R3-8 not resolved, despite "revision 5
answers round 3 (including the carried R2-16 and R2-18 tests)": see R4-4.
R3-9 partly resolved, see R4-9. R3-10 resolved. R3-11 partly resolved, see
R4-12. R3-12 resolved. R3-13 resolved (counters moved to unit 10, Opus).

## Findings

### R4-1: The files Worker's internal decrypt interface has no stated boundary from its public route

- Severity: major
- Category: security
- Finding: The files Worker is the single place that holds
  `DOCUMENT_KEK` and decrypts every caller PDF, stamped PDF, scan and
  envelope image. It serves two kinds of caller: the public files host
  (anyone on the internet with a link) and internal callers (api, staff,
  jobs) that ask it to "store, read, split or render" any document with no
  further authorization, because those Workers did the checks. The plan
  says the internal calls are "not public routes" but not how the Worker
  keeps them apart. If both go through one `fetch` handler (the common way
  to write a service binding), an unauthenticated browser that finds the
  internal path or header shape reaches a decryption oracle for every
  tenant. The safe pattern on Workers is RPC methods on a named
  entrypoint, which no HTTP request can reach, but that needs a class
  extending `WorkerEntrypoint`, which conventions rule 19 forbids without
  a per-file waiver ("Classes only for error subtypes; a library that
  needs a class gets a per-file waiver with a reason"), and the plan
  names no waiver. The tests also never check the public half of this
  Worker: no test that a link with a tampered object key, an expired
  time, or a signature from another key is refused.
- Evidence: "The api, staff and jobs Workers call it through Cloudflare
  service bindings (internal calls, not public routes) to store, read,
  split or render a document. Public reads go to the files host with a
  5-minute link signed by `FILES_LINK_SIGNING_KEY`"; secrets table row
  "`DOCUMENT_KEK` ... files only; others use its service binding". Tests
  section: the only file-link checks are cross-account ("neither account's
  GET or scan link returns the other's page"). Checklist section 2:
  "Authorization: every read and write checks tenant and role. Default
  deny."
- Suggested fix: State that internal operations are RPC methods on a
  `WorkerEntrypoint` subclass (record the rule 19 waiver for that one
  file) and that the public `fetch` handler serves only signed-link
  reads. Add two tests: a public request shaped like each internal
  operation gets 404, and a files link that is expired, has its object key
  changed, or is signed by another key returns 404 without decrypting.

### R4-2: A re-mailed page that fixes a blank block or changed content is treated as a duplicate, so `needs_attention` cannot be cured

- Severity: major
- Category: correctness
- Finding: Each page code is fixed per page, so a signer who reprints a
  page from the signer link mails the same code again. The new duplicate
  rule says "a page code that arrives again ... is logged as
  `duplicate_page`, kept only as a scan, and its paper shredded", with
  "no content, block or attestation work on it", and only pages that
  "fill a gap" are matched normally. A set with a blank block or a
  "content differs" page is complete, so it is "the first complete set",
  and the re-signed page has no gap to fill. The re-signed page is
  shredded unchecked, and the request sits in `needs_attention` until it
  expires, with the base price not refunded ("Expired with no return: not
  refunded"). Yet the plan tells signers to do exactly this: the link
  "stays valid through `received` and `needs_attention`, so a signer can
  reprint a missing page", and `needs_attention` is defined as "missing
  page or empty block". If an implementer instead checks the replacement,
  the plan does not say which copy is the held original, whether the
  receipt or attestation is redone, or how many replacements are paid by
  the base price (goal 5).
- Evidence: Duplicates and late pages paragraph quoted above; Statuses:
  "`needs_attention` (missing page or empty block)"; Content check: "A
  page marked 'content differs' sends the request to `needs_attention`";
  test "A page code arriving after `verified` is marked duplicate" (no
  test for a page arriving in `needs_attention`).
- Suggested fix: Define a replacement: while a request is in
  `needs_attention`, a page code whose current result is failed (blank,
  unclear, content differs) or missing is matched and checked normally,
  and if it passes it becomes the original for that page and the failed
  paper follows the duplicate path. Cap replacements per request (for
  example 2) within the base price. Every other repeat stays a duplicate.
  Add a test: blank block, replacement page mailed, request reaches
  `verified`.

### R4-3: The webhook catalog misses outcomes the plan produces, so callers cannot learn them from webhooks

- Severity: major
- Category: correctness
- Finding: Goal 1 says the caller learns "the outcome from webhooks", and
  the event table is the public contract (decision 5). Several outcomes
  have no event: a request we cancel because Lob refused the letter
  (`canceled` with `ERR_OUTBOUND_FAILED`), requests closed after a lost
  dispute or by account close, and `closed` itself, which is when the
  signed receipt first exists ("The receipt is built at `closed`"). A
  caller integration waiting on webhooks waits forever on the Lob failure
  path, and never knows when to fetch the receipt it paid for. Two events
  the prose names are absent from the table: `request.duplicate_return`
  and `original.released` (the release section ends the chain with it;
  the table lists only `original.held` and `original.destroyed`). The
  fan-out line counts "at most 13 event types", which matches the table
  but not the prose, and adding event types after launch is a contract
  change for every caller.
- Evidence: Goal 1; webhook table; Failure: "the request goes to
  `canceled` with a full refund and `ERR_OUTBOUND_FAILED`"; Frozen
  accounts: "the requests close"; Duplicates: "GET and a
  `request.duplicate_return` event tell the caller"; Release: "the custody
  chain ends with `original.released`"; Cost impact: "at most 13 event
  types".
- Suggested fix: Add `request.canceled` (with a reason code),
  `request.closed` (receipt ready), `request.duplicate_return` and
  `original.released` to the table, define them as rule 9 constants,
  correct the fan-out count, and extend the webhook test list with the
  Lob failure path emitting `request.canceled`.

### R4-4: Test gaps carried from R2-18 and R3-8 are still open

- Severity: minor
- Category: testing
- Finding: The plan says revision 5 answers the carried R2-16 and R2-18
  tests. These are still absent: an unauthenticated browser gets 404 on a
  test-mode signer page; a staff document view writes an audit event
  (checklist section 2 requires access to `restricted` to be audited);
  the global and per-account email counters and the verification counter
  stop sends; the R2-16 catalog of `SECURITY DEFINER` staff functions
  (the new catalog test covers RLS policies, not staff functions). The
  hostile-PDF test also appears twice (one at "a fixture with JavaScript,
  an open action and an embedded file", one at "JavaScript, open action,
  embedded file, page annotations and page actions"); the first is
  subsumed and should go.
- Evidence: ASR history: "revision 5 answers round 3 (including the
  carried R2-16 and R2-18 tests)"; Tests section.
- Suggested fix: Add the four tests, one line each; delete the narrower
  hostile-PDF test.

### R4-5: Some encrypted fields have no named key, no escrow and no key version

- Severity: minor
- Category: correctness
- Finding: The secrets table names the key for documents, per-caller HMAC
  keys and webhook secrets, but not for `account_users` "MFA secret
  (encrypted)" (OnlyHuman uses `MFA_ENCRYPTION_KEY`, plan 0003),
  `originals.release_address (encrypted)` or `outbound_letters` "signer
  address (encrypted)". Decision 19 escrows only the three KEKs, so
  losing an unnamed key locks every caller out of MFA or loses release
  addresses. "Every wrapped key stores the version", but `accounts`
  ("address-hash key (encrypted)") and `webhook_endpoints` ("secret
  (encrypted)") have no version column. Rotation of `DOCUMENT_KEK` must
  run inside the files Worker, the only holder; the plan says "a job".
- Evidence: Secrets table; Data model rows for `account_users`,
  `originals`, `outbound_letters`, `accounts`, `webhook_endpoints`; "Key
  escrow and rotation" paragraph.
- Suggested fix: Name each key by config key and Worker, add them to
  decision 19's escrow list, add `key_version` beside each encrypted
  column, and say the `DOCUMENT_KEK` rewrap runs in the files Worker.

### R4-6: v1 allows a one-person shop, but some steps need two people

- Severity: minor
- Category: correctness
- Finding: "In v1 one person may hold every role", and the Insider limit
  paragraph contemplates a single staff member. But a `manual_code` match
  "needs a second staff member", and an unmatched-mail match needs "a
  different staff member". With one person, any envelope with a damaged
  QR can never match and is shredded at 90 days, and the signer's work is
  lost with the caller's base price kept.
- Evidence: Roles paragraph; page codes paragraph; Unmatched mail
  paragraph.
- Suggested fix: State the minimum staffing for live mode (two people
  holding staff accounts), or a one-person fallback such as the match
  being recorded as unconfirmed and disclosed on the receipt.

### R4-7: The signer page's host is not named, and caller strings on it are not constrained

- Severity: minor
- Category: security
- Finding: Origins names the app, staff and files hosts but not where the
  signer page and `/signer/session` live. If on `app.paperfulpost.com`,
  the signer cookie and the dashboard session share an origin, and a
  path-scoped cookie is not an isolation boundary. The page shows a
  caller-set "support contact (an email or URL)" as a link on our trusted
  page; the plan does not limit its scheme. The fragment stays in browser
  history after the exchange.
- Evidence: Origins paragraph; signer page "Token" and "What it shows"
  bullets.
- Suggested fix: Put the signer page on its own host (or the files
  host), allow only `https:` and `mailto:` for the support contact, and
  clear the fragment with `history.replaceState` after the POST.

### R4-8: One account can exhaust the global address verification limit

- Severity: minor
- Category: cost
- Finding: Letters and email have per-account shares; address
  verification has only a global monthly counter. Undeliverable addresses
  are rejected "and cost nothing" to the caller but cost us a Lob
  verification, so one approved account submitting bad addresses can use
  up the month's verification limit and block mail options for every
  caller. Whether test-mode creates call Lob verification (and against
  which key) is not stated.
- Evidence: "An undeliverable address is rejected ... and costs nothing";
  "a global monthly counter stops verification at a limit set from that
  price"; letters: "No single account may use more than 100".
- Suggested fix: Give verification a per-account monthly share like
  letters, count rejected creates against it, and say test mode uses
  Lob's test key.

### R4-9: Breach notification and restore test are still incomplete

- Severity: minor
- Category: compliance
- Finding: R3-9 asked who notifies, by whom, within what window. The plan
  now says "paperfulpost notifies affected callers without undue delay"
  but names no person and no window. The restore test covers "the Neon
  project and an R2 object" but not recovering a KEK from escrow, which
  R3-9 named and without which a restored object is unreadable.
- Evidence: "Breach detection and response" bullet; checklist section 3
  "Breach notification: who is notified, by whom, within what window";
  section 5 A1.
- Suggested fix: Name Rafael as the notifier, give a window (for example
  48 hours, counsel to confirm in the DPA), and include decrypting a
  restored object with a KEK taken from escrow in the restore test.

### R4-10: DPIA trigger and data location are not stated

- Severity: minor
- Category: compliance
- Finding: The plan classifies every caller document `restricted` ("may
  hold anything, including ... SSNs, health answers") and aims at many
  callers. Checklist section 3 says high-risk processing including
  "large-scale `restricted` data" needs a DPIA, blocking for real data.
  The plan neither runs the check nor says why the processor role moves
  it to callers. It also does not say where the new Neon project and R2
  buckets are located (checklist: "Cross-border transfer: where data is
  stored and processed").
- Evidence: Document encryption; Compliance impact (no DPIA or location
  line).
- Suggested fix: Add one line on the DPIA (controller's duty with our
  assistance, or a blocking decision for Rafael before live data) and
  name the Neon region and R2 location hint.

### R4-11: "Final state" still appears beside the new outcome and `closed` terms

- Severity: minor
- Category: correctness
- Finding: Retention and Deletion still use "final state" ("Shredded
  within 14 days of the final state"; signer data and PDFs "90 days after
  the final state"; DELETE "only for canceled or final requests"), while
  Custody now defines outcome states and `closed`, and `closed` requires
  the shred to have happened. The reader cannot tell which clock each
  window runs on.
- Evidence: Retention table; Deletion bullet; Custody "States".
- Suggested fix: Replace "final state" with "outcome" or "`closed`" in
  each place.

### R4-12: Who pays the dispute fee is still unstated

- Severity: minor
- Category: cost
- Finding: The dispute fee is now in the cost floor, but the plan does not
  say whether it is debited from the account's balance, which R3-11
  asked.
- Evidence: Chargebacks paragraph; Cost floor.
- Suggested fix: State it, as a Billing table row.

### R4-13: An attestation outcome of "printed" has no defined status, event or refund

- Severity: minor
- Category: correctness
- Finding: Attestation can record "printed or machine-applied", but the
  plan does not say whether the request goes to `attested`,
  `needs_attention` or elsewhere, what the caller sees, or whether the
  signer may mail a fresh signature.
- Evidence: Attest row: outcomes listed; Statuses and webhook table.
- Suggested fix: Define the status and webhook payload for each
  attestation outcome.

### R4-14: Duplicate handling and IMb serials across several envelopes

- Severity: minor
- Category: correctness
- Finding: "After 3 duplicate envelopes on one request, further ones are
  logged and shredded without scanning contents", but staff only learn an
  envelope belongs to that request by scanning and decoding its pages.
  Each request has one `imb_serial`, so a second envelope (a missing page,
  a replacement, a duplicate) carries the same IMb, and IV-MTR scans from
  two pieces cannot be told apart in `postal_events`.
- Evidence: Duplicates paragraph; `requests.imb_serial`.
- Suggested fix: Say how the request is identified without a content
  scan (for example, the cover sheet IMb or the first page only), and
  issue a new serial per cover sheet printed, keyed to the request.

### R4-15: `metadata` has no classification

- Severity: minor
- Category: privacy
- Finding: `metadata` is "up to 2 KB of caller strings ... Documented as
  'no personal data'", but documentation is not a control and callers
  will put candidate IDs or emails there. It is absent from the
  classification table, and convention rule 10 requires a class on every
  field.
- Evidence: API bullet on `metadata`; Security and privacy table.
- Suggested fix: Classify it `confidential`, keep it out of logs, and
  delete it with signer data.

## Compliance checklist coverage

- Section 1, classification: applies. Covered except `metadata` (R4-15).
- Section 2, security: applies. Public routes, signer token handling,
  isolation, audit log, origins, SSRF, uploads, key escrow covered. Gaps:
  the files Worker's internal versus public boundary (R4-1), signer page
  host (R4-7), unnamed keys (R4-5), audit-on-view test (R4-4).
- Section 3, privacy: applies. Processor role, retention, subject rights
  and processors (decisions 7, 12, 14, 15) covered. Breach notification
  window and notifier (R4-9), DPIA and location (R4-10) missing.
- Section 4, HR law: applies when OnlyHuman is the caller. No automated
  decisions; WCAG 2.2 AA and the accommodation path covered.
- Section 5, SOC2: applies. Custody chain, audit log, change control
  covered; restore test added, KEK recovery missing from it (R4-9).
- Section 6, AI: does not apply; no LLM calls.

## Out of scope

- DNS rebinding against registered webhook hosts (carried from earlier
  rounds).
- Webhook-receiving Worker's database role for cross-account ledger
  writes (Stripe, Lob) is not named; it follows OnlyHuman's pattern and
  will surface in execution plan C's ASR.
- The self-approval guard compares user email to staff email, which a
  second address defeats; a stronger insider control is later work, as
  the plan already says for the two-person rule.

## Verdict rationale

Revision 5 cleanly resolves R3-1 and R3-2 and most round 3 minors. Three
majors remain: the decrypting files Worker has no stated boundary between
its public and internal interfaces, the new duplicate rule blocks the
plan's own cure for `needs_attention`, and the webhook catalog omits
outcomes the plan produces. All are fixable by the author without a
decision from Rafael, so the verdict is CHANGES REQUIRED.
