# ASR 03: Plan 0006 paperfulpost, a mail-based human verification API

| Field | Value |
|---|---|
| Plan | `docs/plans/0006-paperfulpost/plan.md` at commit `97fd06e` (revision 4) |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-15 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R2-1 | Resolved | "The saved response never holds `signer_url`: a replayed create returns everything else and `signer_url: null`", with a test that "no stored row holds a raw signer token". The `response` column is still unclassified, folded into R3-7 |
| R2-2 | Resolved | Typed codes are `manual_code`, need "a second staff member (a verifier who is not the receiver)", and "the receipt says which pages were matched by hand"; test added. The unmatched search path has a residual, see R3-6 |
| R2-3 | Resolved | "The simulate endpoint accepts only a test key and a test request; anything else returns `404`"; test added |
| R2-4 | Resolved | Stamped PDF regenerated through `pdf-lib`, pdf.js with `isEvalSupported: false` in a sandboxed iframe, decision 17 records the no-antivirus choice, fixture test added. Residual on how pages are copied, see R3-12 |
| R2-5 | Resolved | Split now writes "one derived scan per request holding only that request's pages; the envelope image stays a separate object on its own clock"; test added |
| R2-6 | Resolved in prose | Per-intake key and re-encryption at split described, test added. The data model has no column for it, see R3-7 |
| R2-7 | Resolved | `DOCUMENT_KEK` held by files only, service bindings for the other Workers, `FILES_LINK_SIGNING_KEY` added, `WEBHOOK_SECRET_KEK` in api and jobs, staff file access via minted links. Key durability is a new gap, see R3-2 |
| R2-8 | Resolved | Release of held originals added to v1 with decision 18. Residuals in R3-5 |
| R2-9 | Resolved | Verifier role, exact full name plus page count, `awaiting_return` only, at most 10 results, audited, test added. Residual in R3-6 |

Round 2 minors: R2-10 (link valid through `needs_attention`), R2-11 (409 on
open requests), R2-12 (method, path and body hashed), R2-13 (per-account
letter and email shares), R2-14 (7 to 180), R2-15, R2-16 (SECURITY DEFINER
pattern named), R2-17 (routing and simulate guard moved to unit 2, Opus),
R2-19 (support contact required) and R2-20 (frozen accounts) are addressed.
R2-18 is only partly addressed, despite the plan's "Revision 4 answers every
round 2 finding": see R3-8. R2-16's catalog test is also still not named.

## Findings

### R3-1: The signer token rides in the URL path, so it lands in request logs

- Severity: major
- Category: security
- Finding: The signer token is the only credential guarding a `restricted`
  document, valid for up to 180 days. It is put "in the URL path". Every
  request to the signer page therefore writes the full bearer token into
  whatever records request URLs: Workers logs and observability, Cloudflare
  analytics, any tail session a developer or agent opens, and the signer's
  mail provider's link scanner logs. Anyone who can read those logs can
  open the caller's document. The plan stores the token "only as" an HMAC
  at rest (R2-1 was about exactly this) but does not address its copy in
  logs. Checklist section 2: "Logs contain IDs, not PII", and the agent
  access item: "development agents and CI get no read access to production
  personal data". A token in a log is read access.
- Evidence: "**Token:** 256 bits random, in the URL path, stored only as
  `computeTokenHMAC(...)`"; "**Lifetime:** valid until the request's
  `expires_at`" with `expires_in_days` up to 180. No statement on URL
  logging or redaction anywhere in the plan.
- Suggested fix: Put the token in the URL fragment (`#t=...`), which
  browsers never send, and have the signer page exchange it by POST for
  the page data and the 5-minute download link. Or state that the signer
  route's path is redacted before any log sink, with a test that a request
  to the signer page produces no log line containing the token.

### R3-2: The key-encryption keys have no durable copy, version or rotation path

- Severity: major
- Category: correctness
- Finding: Every document, scan, envelope image, per-caller HMAC key and
  webhook secret is wrapped by `DOCUMENT_KEK`, `ACCOUNT_KEY_KEK` or
  `WEBHOOK_SECRET_KEK`, each "a Workers secret". Workers secrets are
  write-only: they cannot be read back from Cloudflare. The plan names no
  escrow copy, no key identifier on wrapped keys and no rotation procedure.
  One mistaken `wrangler secret put` or a deleted Worker makes every scan
  and held-original record unreadable for the up to 7 years callers paid
  for, which is data loss. A suspected leak has no way out, because
  rotating the secret orphans every wrapped key. The plan specifies
  rotation for receipt keys ("Key rotation keeps old public keys
  published") but not for the keys that actually protect the data.
- Evidence: "Keys are stored wrapped by `DOCUMENT_KEK`, a Workers secret,
  so there is no managed key service and no idle cost"; secrets table rows
  for `DOCUMENT_KEK`, `ACCOUNT_KEY_KEK`, `WEBHOOK_SECRET_KEK`; `requests`
  has `data_key_wrapped` with no key version. Checklist section 5, A1:
  "backups and restore tested for new data stores".
- Suggested fix: Store a KEK version beside every wrapped key; keep an
  offline escrow copy of each KEK (named location and who holds it, no
  idle cost); describe rotation as "add new version, rewrap in a bounded
  job, retire old"; include KEK recovery in the restore test for the new
  stores.

### R3-3: Duplicate pages and envelopes after `verified` are undefined, and each costs unpaid staff work

- Severity: major
- Category: correctness
- Finding: The plan expects more than one envelope per request (a
  `needs_attention` request "stays open ... so a signer can mail the
  missing page") and handles envelopes after expiry
  (`request.expired_return`). It does not say what happens when a page
  code arrives that is already matched: a second copy of page 1, a full
  second set after `verified` or `attested`, or copies after `closed` but
  before expiry. Questions left to the implementer: which copy's
  signature-block and content results stand, which paper is the held
  original in the sleeve and which is shredded, whether the receipt
  already signed changes, and whether a second attestation is owed. A
  signer, or anyone holding a printed copy, can photocopy the pages and
  mail them any number of times; each envelope is a pickup, an intake, a
  match, a content check and possibly an attestation, all unpaid. That
  breaks goal 5, "Staff never do work a caller has not prepaid for", from
  the signer role.
- Evidence: Statuses: "A request in `needs_attention` stays open until
  `expires_in_days`"; "`expires_in_days` ... after this, a returned
  envelope is logged, destroyed, and reported as
  `request.expired_return`"; Goals 3 and 5. No rule for an already-matched
  page code in Intake, Custody record or Tests.
- Suggested fix: State a rule: a page code already matched with a
  passing result is logged as `duplicate_return`, scanned for the custody
  record and shredded (or held only if the caller pays), with no content
  check or attestation; the first passing copy is the original. A
  duplicate for a page that failed replaces it. Add a test that a second
  envelope for a `verified` request leaves its results and receipt
  unchanged and creates no staff task beyond logging.

### R3-4: "Final state", `closed` and post-receipt custody events are undefined

- Severity: minor
- Category: correctness
- Finding: The receipt is built "when a request reaches a final state",
  but the plan never says which statuses are final or what moves a
  request to `closed`. Physical events after that (`original.destroyed`
  within 14 days, `original.held`, `original.released`, data deletion)
  extend the chain after the receipt is signed, so the signed receipt
  never covers the disposition the caller paid for.
- Evidence: "When a request reaches a final state, the server builds a
  receipt"; statuses list `verified`, `attested`, `closed` without
  transitions; "Shredded within 14 days of the final state".
- Suggested fix: Define the final statuses and the `closed` transition,
  and sign a new receipt version (same chain, later final hash) at each
  disposition event.

### R3-5: Release of an original needs only an API key and has no notice or price line

- Severity: minor
- Category: security
- Finding: `POST /v1/requests/{id}/original/release` mails an irreplaceable
  wet-ink original to any verified US address on a bearer API key alone.
  A leaked key (the plan already treats a dashboard login as dangerous
  enough to require MFA) can send originals to an attacker, irreversibly.
  The account gets no notice. The release fee is not a line in the Billing
  table or `price_list`, and `originals` has no column for the tracking
  number or destination.
- Evidence: "`POST /v1/requests/{id}/original/release` with a US address
  (verified by Lob) charges a release fee plus postage"; "MFA for every
  caller, because a login can download signed scans"; Billing table has no
  release row.
- Suggested fix: Email the account's verified address on each release
  request and hold it 24 hours (or require dashboard confirmation with
  MFA); add the release line to the Billing table and the columns to
  `originals`; write an audit event.

### R3-6: The unmatched name search is not tied to an envelope and the searcher can confirm its own match

- Severity: minor
- Category: security
- Finding: R2-9's fix bounds the search, but a verifier may run it at
  any time, not only from an open unmatched intake, so it remains an
  oracle for "is this person signing anything for anyone". A match found
  this way "is a `manual_code` match", which needs "a verifier who is not
  the receiver"; the searching verifier is not the receiver, so one
  verifier can find a request, attach an envelope to it and then see its
  stamped pages in the content check. The search also covers only
  `awaiting_return`, so a late missing page for a `needs_attention`
  request with a damaged code can never be found.
- Evidence: "A verifier may search ... The search covers only requests
  awaiting return"; "A match found this way is a `manual_code` match";
  "needs a second staff member (a verifier who is not the receiver)".
- Suggested fix: Run the search only from an open unmatched intake;
  require the confirmer to differ from both receiver and searcher; include
  `needs_attention` requests.

### R3-7: The data model table lags the prose

- Severity: minor
- Category: conventions
- Finding: Several fields the prose depends on have no column, so the
  generators (AGENTS.md rule 5) and RLS will be written from guesses:
  `intakes` has no wrapped per-intake key (R2-6's fix); `accounts` has no
  support contact, frozen flag or per-account letter and email counters;
  `intake_pages` has no match method (`crop` or `manual_code`) or
  confirmer; `originals` has no tracking number or release address;
  `idempotency_keys.response` is still not in the classification table.
- Evidence: Data model rows for `intakes`, `accounts`, `intake_pages`,
  `originals`, `idempotency_keys`; prose in Document encryption, Signer
  page, Frozen accounts, Caps and Release.
- Suggested fix: Add the columns and classify `response` (`confidential`,
  since it echoes signer name and email).

### R3-8: Test gaps from R2-18 remain, plus new paths

- Severity: minor
- Category: testing
- Finding: Still missing from R2-18: an unauthenticated browser gets 404
  on a test-mode signer page; a staff document view writes an audit event;
  the global and per-account email counters stop sends. New paths without
  a test: frozen accounts get no staff work beyond logging; the
  per-account 100-letter cap; release under legal hold needs an admin;
  the copied staff-functions catalog test (R2-16).
- Evidence: Tests section; "each view writes an audit event"; "No single
  account may use more than 100 of those letters a month"; "A release
  under legal hold needs an admin".
- Suggested fix: Add those tests, one line each.

### R3-9: Breach notification and restore testing are not stated

- Severity: minor
- Category: compliance
- Finding: Checklist section 3 asks "who is notified, by whom, within what
  window"; the plan covers only breach detection. As a processor,
  paperfulpost must tell callers so they can meet their own deadlines.
  Checklist section 5 A1 asks for restore testing of new data stores; the
  plan adds a Neon project and R2 buckets and names only the restore
  window.
- Evidence: "**Breach detection.** As OnlyHuman follow-up 10"; "Backups:
  Neon restore window and R2 settings named in Retention."
- Suggested fix: State that Rafael notifies affected callers within a
  stated window (the DPA wording is counsel's, point 8), and add a restore
  test (including KEK recovery, R3-2) to unit 0 or 6.

### R3-10: Home printing at "fit to page" can break the IMb and the window position

- Severity: minor
- Category: correctness
- Finding: The cover sheet's address must sit in a window and the IMb
  has tight dimensional tolerances (USPS-B-3200). Browsers and PDF viewers
  default to shrink-to-fit on many printers, which moves the address and
  scales bars out of tolerance. The instructions list envelope, fold and
  stamp, not print scale.
- Evidence: "The cover sheet carries our address in a window-envelope
  position, the IMb above it"; instruction list on the cover sheet.
- Suggested fix: Instruct "print at actual size (100%)" on the signer page
  and cover sheet, and say the 94% shrink applies to document pages only.

### R3-11: Dispute fees are missing from the cost floor

- Severity: minor
- Category: cost
- Finding: A lost or even won chargeback carries a Stripe dispute fee
  (currently $15 in the US per Stripe's pricing page; confirm). Accounts
  must top up before approval, so unvetted signups can generate disputes.
  The ledger entry covers only "the disputed amount".
- Evidence: "`charge.dispute.created` writes a ledger entry for the
  disputed amount"; cost floor lists "Stripe 2.9% plus $0.30 per top-up"
  only.
- Suggested fix: Add the dispute fee to the cost floor and say whether it
  is charged to the account's balance.

### R3-12: Sanitizing depends on how `pdf-lib` copies pages

- Severity: minor
- Category: security
- Finding: `pdf-lib`'s `copyPages` keeps each page's `/Annots` and
  `/AA` (page-level actions); only embedding pages as form XObjects
  (`embedPage`) leaves them behind. The plan's claim holds for the second,
  which the 94% shrink suggests, but does not name it, and the fixture
  test lists JavaScript, an open action and an embedded file, not page
  annotations or page actions.
- Evidence: "built by copying page content into a new `pdf-lib`
  document, which leaves behind the original's JavaScript, open actions,
  embedded files, forms and link annotations".
- Suggested fix: Name `embedPage` and add link annotations, widget
  annotations and a page `/AA` to the fixture.

### R3-13: Unit 11 builds new concurrent spend counters on Sonnet

- Severity: minor
- Category: estimate
- Finding: Unit 11's reason is "refunds and caps reuse unit 10", but unit
  10 has no letter or verification counters; the global 450 cap, the
  per-account 100 share and the verification cap are new counters that
  concurrent creates can race past. model-tiers.md puts concurrency on
  Opus.
- Evidence: "| 11 | Outbound mail: ... caps, Lob webhooks, failure refunds
  | Sonnet | One vendor API with a test mode; refunds and caps reuse unit 10
  |".
- Suggested fix: Move the counters into unit 10 (Opus) with a
  concurrency test, or put unit 11 on Opus.

## Compliance checklist coverage

- Section 1, classification: applies. Covered; `idempotency_keys.response`
  still unclassified (R3-7).
- Section 2, security: applies. Public routes, isolation, audit log,
  origins, headers, SSRF, secrets by key, uploads and decision 17 covered.
  Gaps: token in logs (R3-1), KEK durability and rotation (R3-2), release
  on a bare key (R3-5), search scope (R3-6), sanitizing detail (R3-12).
- Section 3, privacy: applies. Processor role, retention, subject rights,
  processors (decisions 7, 12, 14, 15) covered. Breach notification
  missing (R3-9).
- Section 4, HR law: applies when OnlyHuman is the caller. No automated
  decisions; WCAG and accommodation with a support contact. Covered.
- Section 5, SOC2: applies. Custody chain, audit log, change control
  covered. A1 restore test missing (R3-9).
- Section 6, AI: does not apply; no LLM calls.

## Out of scope

- DNS rebinding against registered webhook hosts (carried from rounds 1
  and 2).
- A verified business name on the signer page to cut phishing risk; decision
  11 already puts vetting to Rafael.
- Staff vetting for people handling `restricted` paper; not required by the
  policy files.

## Verdict rationale

Revision 4 resolves all nine round 2 majors cleanly. Three new majors
remain: the signer token is exposed in request logs, the key-encryption keys
have no recovery or rotation path, and repeat envelopes are undefined and
let a signer create unpaid staff work. All are fixable by the author without
a decision from Rafael, so the verdict is CHANGES REQUIRED.
