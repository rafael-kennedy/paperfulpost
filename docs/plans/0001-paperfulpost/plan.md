# Plan 0006: paperfulpost, a mail-based human verification API

| Field | Value |
|---|---|
| Status | Approved by Rafael, 2026-12-16 03:20 UTC (revision 8, after escalation per asr.md) |
| Requested by | Rafael |
| Author | Claude (Opus) |
| Date | 2026-12-15 |
| ASR rounds | See ASR history |

## Request

See [request.md](request.md): Rafael's briefing verbatim and the
coordinator's brief. Postal research is in [postal-data.md](postal-data.md).

## Executive summary

paperfulpost is a web API. A caller sends a document and a signer. The
signer prints it, signs in ink and mails it to our PO box, or we mail it to
them first with a return envelope. Staff open, scan and check it, and the
caller gets webhooks and a timeline of every step. Enterprise accounts
also get a tamper-evident, signed custody record. Callers sign up
on their own, try everything free with test keys, and prepay a balance by
card to go live. v1 runs from one PO box with staff doing every physical
step in a web console. OnlyHuman's mail-in tier (plan 0005) is the first
customer. About 3.9M tokens, over half of it independent review: Large,
so execution splits into three plans. Money: a domain and the PO box plan 0005 already needs.
Stripe and Lob have no monthly fee on the plans chosen. Risks: the
self-serve means strangers can send us mail work, documents may hold
highly sensitive data, and we become a custodian of other people's signed
papers.

## Goals

1. A caller can sign up, test, pay and create a request without talking to
   a person, and learn the outcome from webhooks.
2. Every returned page is tied to its request by a code that cannot be
   guessed or forged from a request ID alone.
3. Every physical step (printing and mailing out, pickup, opening, scanning,
   attesting, storing, destroying) leaves a timestamped record naming who
   did it, in a log that shows any later edit.
4. Postal evidence is reported honestly: what USPS data says, and where it
   is missing.
5. No physical work starts unpaid. Staff never do work a caller has not
   prepaid for.
6. OnlyHuman's mail-in tier can use paperfulpost in place of its own intake
   code and mail handling.

## Non-goals

- Invoicing, net terms and negotiated contracts. v1 is prepaid only,
  enterprise accounts included.
- A prepaid return envelope (true SASE with postage paid). v1's return
  envelope needs the signer's own stamp; see Outbound mail.
- Team accounts with several users. One login per caller account in v1.
- International mail (later; customs forms and data transfer rules).
- Proving the signer's identity. See Threat model.
- Automated handwriting or signature comparison. Biometric data under laws
  such as Illinois BIPA, as plan 0005 already ruled.
- Marketing copy, the price list, the attestation wording callers rely on,
  terms of service, the DPA and the acceptable use policy. Rafael and
  counsel write them; this plan names their slots.
- A virtual-mailbox vendor. The receiving side is built so a vendor can
  replace staff later (see Intake sources).

## How this relates to OnlyHuman and plan 0005

**Rafael's decision (project chat, 2026-12-15 20:04 UTC): the two
products validate each other.** OnlyHuman promises free human
verification through paperfulpost, and paperfulpost cites OnlyHuman as a
customer, to the extent legally allowed. So OnlyHuman's mail-in free tier
is paperfulpost's first customer:

- OnlyHuman holds an ordinary live account, with its own keys, balance and
  terms acceptance, and pays the published price. It gets no back door, so
  its use proves the public product. Candidates pay nothing; OnlyHuman
  carries the cost.
- paperfulpost's site may name OnlyHuman as a customer, with the common
  ownership disclosed beside it. Receipts for OnlyHuman's requests name
  the operator, so nobody reads them as independent. Counsel point 10
  covers both.

- Plan 0005's one-time code becomes a paperfulpost request ID. OnlyHuman
  calls `POST /v1/signature_requests` when a candidate asks for the form, and the
  printable form comes from paperfulpost's stamped PDF.
- Plan 0005 unit 3 (staff intake and scan upload) moves here. OnlyHuman
  keeps only the decision step (approve the free allowance), driven by the
  `signature_request.completed` webhook.
- Plan 0005 decision 2 (how mail reaches us) is answered by this plan's
  decision 4: one PO box, operated as paperfulpost's.
- Plan 0005's S1 signal (same return address on many grants) needs the
  address. paperfulpost returns the return address as read from the
  envelope, normalized to USPS format, in `GET /v1/signature_requests/{id}`.
  OnlyHuman stores it and counts repeats itself. The held original and the
  envelope image carry the same address; see Retention.
- 0005 gets an amendment once this is approved. Its units 1, 2 and 4 stand.

## Threat model and what the product can honestly claim

The briefing says the mailed signature is "a physical anchor that no
software-only agent can complete." **Rafael's decision (doc comment,
2026-12-15 19:46 UTC): this claim stands for marketing.** His reasoning:
Lob cannot physically sign, Handwrytten will not let an agent forge a
signature on a legal document, and any route needs physical actions in
the real world. The plan adopts it. What follows is the threat model
staff and receipts work from, so receipts never assert more than staff
observed.

- **Print-and-mail APIs** (Lob, PostGrid, Click2Mail) print a PDF and mail
  it. Pieces carry a permit imprint or meter and toner, not a stamp and
  ink. Staff record postage kind at intake, and attestation catches toner.
- **Robot handwriting services** (Handwrytten has a public API, saved
  customer signatures, inserts and stamps) put real ink on paper with a
  machine. Their terms are the barrier, not physics. A trained eye can
  sometimes see a plotter's even pressure; nobody can promise to.
- **People for hire.** Someone paid to print, sign and mail leaves the same
  physical trace as the signer.

Each of these is a physical act in the world that software had to buy or
direct, which is the claim. Receipts state only:

1. A physical document bearing this request's page codes was mailed
   through USPS and reached us on a date, with whatever postmark and scan
   data USPS gave.
2. The pages came back complete, their visible content matched what we
   sent (see Content check), and each signature block had marks on it.
3. Optionally, a named person examined the paper and saw no sign that the
   marks were printed (toner, inkjet dot pattern, no pen impression). The
   receipt never says "signed by hand by a human".
4. Which role did each step.

## Approach

### In plain terms

Think of a notary's logbook crossed with a tracked parcel. The caller
uploads a PDF and says where the signatures go. We print a small square
code (a QR code) on every page. Each code is a long random ID that only
our database knows, so nobody can print a convincing code for a request
they have never seen. Staff also compare each returned page with the one
we sent, so changed wording is caught. The caller gets a link to the
PDF and a signer page it can link to or embed in its own app; we do not
email signers unless an enterprise account turns that on.
They print, sign, fold the pages into a #10 envelope with our address
(printed on a cover sheet that fits a window envelope or can be cut out and
taped on), add a stamp and mail it. The cover sheet also carries a USPS
barcode that lets us see where the letter entered the mail.

At the PO box, a staff member collects the mail and logs the pickup. For
each envelope they open it, scan the envelope and the pages, and upload the
scans in our console. The console reads the QR codes, finds the request,
and shows each signature block side by side with a checkbox: signed or
not. If the caller asked for attestation, a staff member looks at the paper
with a loupe and a raking light (a lamp held low so pen grooves throw
shadows) and ticks a fixed checklist. The paper goes into a numbered sleeve
in a locked cabinet, or into the shredder, and both are logged.

If the caller asks, we mail the signer the printed pages instead of a
link. A print-and-mail service (Lob) prints them, adds a return
envelope pre-addressed to our box, and mails them. The signer still adds
their own stamp to the return envelope, which is part of the point.

Callers pay before anything physical happens. Like a transit card, they
load money onto their account by card, and each request deducts its price
when it is created. Anything we end up not doing (an attestation on a
request that never came back) is credited back. That way no staff time
or postage is ever spent on work nobody has paid for.

Every one of those steps writes an entry in a logbook, and every caller
sees that logbook as a plain timeline: what happened, when, and which staff
role did it. People make mistakes in this work, so a wrong entry is never
edited away. Staff add a correction that points at it and says why, and
the timeline shows both.

Under the hood each entry also holds a fingerprint (a hash) of the entry
before it, so changing any past entry breaks every fingerprint after it.
That is called a hash chain. Most callers never need to see it. Enterprise
accounts get it as a feature: the hashes in the timeline, and at the end a
record signed with our private key that they can check later, offline, to
prove we have not changed it.

### Flow

```
caller             paperfulpost API               signer          PO box + staff
------             ----------------               ------          --------------
POST /v1/signature_requests
                 ▶  store PDF, stamp QR on
                    each page, cover sheet + IMb
◀ 201 {id, urls}    caller links or embeds ────▶ prints, signs,
◀ sr.created                                      stamps, mails ─ ─ ─ ─ ─ ─ ─ ─▶ USPS
                    nightly IV-MTR pull ◀ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─  scans
◀ sr.updated (return_in_mail)                                                    (first scan)
                                                                   pickup logged
                    intake: envelope + pages ◀──────────────────── open, scan, upload
◀ sr.updated (received) page codes decoded from crops,
                    pages matched to request
                    content + signature fields ◀────────────────── staff checks
◀ sr.completed      (no attestation ordered; or sr.requires_action)
                    attestation checklist  ◀───────────────────── second look at paper
◀ sr.completed (after attestation)
                    hold in sleeve N / shred ◀─────────────────── staff, logged
◀ original.disposed
GET /v1/signature_requests/{id}: status, result, scans (short-lived links),
postal data, custody timeline (signed receipt for traceability accounts)
```

`sr` is short for `signature_request` in the event names above.

### Where it lives (decision 1, decided)

Decided: its own private repo `paperfulpost`, its own Neon project and
R2 bucket, its own Workers, in the same Cloudflare account as OnlyHuman.

| Option | For | Against |
|---|---|---|
| **Own repo, own data stores, shared Cloudflare account** (recommended) | Clean boundary for other customers and for a future SOC 2 audit of paperfulpost alone. OnlyHuman uses the public API like anyone else, which tests it. No extra idle cost: the $5 Workers minimum is per account | Process docs, lint rules and CI must be copied and then drift. Two repos to keep current |
| Own repo, own Cloudflare account | Hard isolation: a key leak in one cannot touch the other | A second $5 a month minimum, and a second set of processor paperwork |
| Inside the onlyhuman repo as a module | No duplication, one CI, fastest to start | OnlyHuman's candidate data and other customers' signed documents share a database and a deploy. Hard to explain to a paperfulpost customer's auditor. Splitting later is a migration |

Rafael chose the recommended option. Unit 0 creates the repo, copies the process
docs as they stand on main (with an `Approved-by:` trailer, since they are
policy), moves this plan there, and leaves a pointer file here.

### Brand

Rafael's logo is [logo.jpg](logo.jpg): "paperful" in navy handwritten
script with an underline stroke, "POST" in white capitals on a green pill,
and `paperfulpost.com` in monospace beneath. Customer-facing surfaces
(signup, dashboard, signer page, cover sheet) take their visual direction
from it: the signature script, the green, the navy. The cover sheet prints
in black only, so it carries the wordmark in black. No design work is in
this plan beyond using the mark.

### Stack

Same as OnlyHuman (decision 0001): TypeScript, Hono on Cloudflare Workers,
Neon Postgres with row-level security per caller account, Drizzle, R2,
Cloudflare Email Service, Cloudflare Queues for the webhook outbox, vitest
with PGlite. The staff console is a small React SPA like OnlyHuman's.
Reusing the stack means reusing its conventions and the gotchas already
solved (transaction-local tenant settings, RLS role, cold starts).

New libraries, each to be confirmed running on Workers in unit 0:

- `pdf-lib`: stamp the QR, logo and hint onto each page, and
  build the cover sheet. Pure JavaScript.
- A QR encoder (`qrcode` or similar) for the stamp.
- `zxing-wasm`: read QR codes. The staff browser uses it to find codes
  and crop them; the files Worker uses it to decode each small crop (see
  Intake).
- `pdfjs-dist`: render PDFs to images in the staff browser, always with
  `isEvalSupported: false` and inside a sandboxed iframe with no access to
  the console's session, as OnlyHuman's plan 0003 (R3-13) requires for
  untrusted PDFs.
- The IMb encoder is written in-house from the public USPS-B-3200 spec
  (about 200 lines and its test vectors), rather than an unmaintained npm
  package.

Rejected: generating PDFs with a headless browser (needs Cloudflare
Browser Rendering, a new paid product, for what `pdf-lib` does).

### API (decision 5, decided)

The full public API is in [api.md](api.md), approved by Rafael in chat on
2026-12-15 (23:35 UTC): "API design looks good." It wins over this
section where they differ. This section adds what the build needs beyond
api.md.

**Shape.** Stripe conventions: `/v1` path plus a dated
`Paperful-Version` header pinned per account; typed ID prefixes (`sr_`,
`file_`, `evt_`, `we_`, `qt_`), with live and test told apart by the
`livemode` field and the key, not the ID; integer cents with a currency;
ISO 8601 UTC times; cursor pagination; errors as `{ error: { type, code,
message, param, doc_url, request_id } }` with a `Request-Id` header on
every response. One OpenAPI 3.1 spec drives request validation, the docs,
the TypeScript and Python SDKs, the CLI and the MCP server.

**Keys.** API keys per account and mode (`pfp_live_...`, `pfp_test_...`),
sent as a bearer token or basic auth user, stored only as an HMAC with a
pepper (the OnlyHuman token pattern).

**Idempotency.** `Idempotency-Key` is optional on the wire and always set
by the SDKs; every curl example in the docs sends it. Keys are stored in
`idempotency_keys`, unique on (account, mode, key), with a hash of the
method, path and body, and the saved response for 24 hours. The saved
response never holds `signer_url`: a replayed create returns everything
else and `signer_url: null`, and the caller calls `signer_link` if it lost
the first response. The same key with a different body returns `409
idempotency_key_reused`. Two accounts using the same key never see each
other's results.

**Resources.** `signature_request` (create, retrieve, list, cancel,
`extend_original`, `release_original`, `signer_link`, `delete_data`),
`file` (create, retrieve), `quote` (create), `event` (retrieve, list, 30
days), `webhook_endpoint` (CRUD, secret shown once). Actions are POST
sub-resources, as Stripe does. No PATCH on a signature request; only `metadata` can change, through its own action.

**`POST /v1/signature_requests`** fields beyond api.md's example:

- `file`: a `file_` ID from `POST /v1/files`, or the PDF inline as
  multipart, or a URL we fetch once (HTTPS, public host, 20 MB cap). PDF
  only, at most 30 pages and 20 MB, content-sniffed. Encrypted PDFs fail
  with `pdf_encrypted`. The Worker's CPU limit is set explicitly, and a PDF
  that exceeds it fails with `pdf_unprocessable`; unit 0's spike includes
  pathological fixtures.
- `signature_fields`: where signatures go. Text tags in the PDF
  (`{{sign}}`, `{{sign:Witness}}`, `{{date}}`), anchor text (`{ "anchor":
  "Signature:", "offset_x": 0, "offset_y": -4 }`), or rectangles in PDF
  points. Omitted, a signature page is appended. Tags are found with
  pdfjs text extraction; a tag that cannot be found fails the create with
  `signature_field_not_found` and costs nothing. Resolved fields are shown
  in the response as rectangles, so callers can check them, and staff see
  the same rectangles at intake.
- `signer`: `name`; `address` (US only in v1) for the mail options;
  `email` only for `delivery: "email"`. Lob's US verification runs before the charge;
  `address_undeliverable` costs nothing.
- `delivery`: `link` (default: the caller gets `pdf_url` and
  `signer_url` and shares or embeds them), `mail`,
  `mail_with_return_envelope` (the signer adds a stamp), or `email` (we
  email the signer the link; enterprise accounts only, feature
  `email_delivery`, Rafael in chat, 2026-12-16 01:26 UTC: email brings
  deliverability problems, so it is not the default).
- `branding`: `standard` (default: small logo and QR on each page) or
  `unbranded` (pages untouched, text-only return sheet appended; paid
  line `unbranded`). See The stamped document.
- `attestation` (default false), `original` (`{ "disposition": "destroy" }`
  or `{ "disposition": "hold", "hold_days": 30..2555 }`), `expires_in_days`
  (7 to 180, default 60), `scan_retention_days` (30 to 2555, default 365),
  `keep_envelope_image` (default false). v1 destroys by in-house
  cross-cut shredding, logged; no "certified destruction"
  until a NAID AAA vendor is under contract (decision 8).
- `webhook_endpoint`: optional `we_` ID to route this request's events,
  which must be one of the account's registered endpoints. That keeps the
  briefing's per-request callback while stopping anyone from using us to
  send requests at arbitrary or internal hosts.
- `metadata`: any JSON object up to 4 KB serialized and 5 levels deep
  (Rafael, in chat, 2026-12-16 02:29 UTC). Stored with the request and
  returned untouched everywhere the request appears: create and GET
  responses, list and polling results, every event in `/v1/events`, and
  every webhook, rich and doorbell alike, so a handler never needs a
  lookup to route an event. Settable at create and changeable later with
  `POST /v1/signature_requests/{id}/metadata` (the one mutable field;
  changes fire no event). Filterable on top-level string values
  (`metadata[caller_ref]=...`). Never otherwise indexed. Documented as
  "no personal data", but classified `confidential` and encrypted like
  signer fields.

Response `201`: the `signature_request` object, with `signer_url` once and
`price` lines. Price: $0.50 a page with a $2.00 minimum (pricing thread), charged at create
from the page count, plus postage and option lines (decision 12). A create
the balance cannot cover fails with `402 balance_insufficient` and nothing
is stored.

**`POST /v1/quotes`** takes the same body (a page count may stand in for
the file) and returns the price with no side effects.

**`GET /v1/signature_requests/{id}`**: the object, with `status`,
`status_detail`, `result`, signature field results, attestation (if any),
postal data (postmark as keyed, postage kind, normalized return address,
IMb events with their type), original status and location code, the
custody timeline with corrections, and for `traceability` accounts the
event hashes and the signed receipt once final. Scans are `file_` objects
whose download links last five minutes, served from a separate files
origin, as OnlyHuman serves resumes.

**`POST /v1/signature_requests/{id}/cancel`**: revokes the signer link and
refunds the lines not yet performed (see Billing). Outbound mail already
handed to Lob cannot be recalled and is not refunded. A late envelope is
handled as expired.

**Statuses.** Internal states drive the staff console and the data
model: `mailing_out`, `awaiting_return`, `received`, `verified`,
`needs_attention`, `attested`, `attestation_failed`, `closed`, `expired`,
`canceled`. "The outcome" below means the first of `verified` (no
attestation ordered), `attested`, `attestation_failed`, `expired` or
`canceled`. A request in `needs_attention` stays open until
`expires_in_days`, so a signer can mail the missing page. The API shows six
public statuses:

| Public `status` | `status_detail` | Internal states |
|---|---|---|
| `awaiting_signer` | `printing`, `in_mail`, `delivered`, `return_in_mail` | mailing_out, awaiting_return |
| `processing` | `received`, `checking`, `attesting` | received, verified (attestation ordered) |
| `requires_action` | `content_mismatch`, `missing_page`, `blank_field`, `undeliverable`, `unreadable` | needs_attention |
| `completed` | none | verified (no attestation), attested, attestation_failed, closed |
| `canceled` | `by_caller`, `by_staff`, `lob_failure`, `account_closed` | canceled |
| `expired` | none | expired |

`completed` fills `result.outcome`: `signed`, `refused` (the signer wrote
a refusal or returned it blank) or `rejected` (content check or
attestation failed).

### Webhooks

Ten event types:

| Event | When |
|---|---|
| `signature_request.created` | Stored, stamped and paid |
| `signature_request.updated` | `status_detail` changed: printed, mailed, delivered to signer, returned to sender, first USPS scan of the return, received, a duplicate or late return logged |
| `signature_request.requires_action` | Something is missing or changed; `status_detail` says what |
| `signature_request.completed` | `result` is filled, whatever the outcome |
| `signature_request.corrected` | Staff corrected an entry that changed status, result or a field result; changed fields in the payload |
| `signature_request.canceled` | Canceled, with refund lines |
| `signature_request.expired` | No return by `expires_at` |
| `original.disposed` | Paper destroyed, filed for a hold, or released by tracked mail; `disposition` says which |
| `balance.low` | Balance fell below the account's threshold |
| `account.suspended` | Staff suspended the account |

The signer's leg never claims "mailed": we cannot know when a signer
mails something. The first USPS scan, often missing, shows as
`status_detail: return_in_mail`.

**Three delivery styles, all in v1** (Rafael, in chat, 2026-12-15 22:25
UTC). Each endpoint picks rich (default: the event with a snapshot of the
object, with no plain-text personal data and no scan links) or doorbell
(only `type`, `id`, `object_id`, `created` and the request's `metadata`). Polling reads the same event
log: `GET /v1/events?starting_after=evt_...` in order, or
`GET /v1/signature_requests?updated[gte]=...`. Polling is limited to 10
requests a second per account.

**Static IPs** are a paid add-on (priced in the pricing work). Deliveries
for those accounts go through one small fixed-IP relay, because Workers
have no static egress below Cloudflare Enterprise. The relay is built in
unit 4 but started only when the first customer buys the add-on, so it
costs nothing idle until then (rule 6).

Signing follows Standard Webhooks (`webhook-id`, `webhook-timestamp`,
`webhook-signature`, HMAC-SHA256). At-least-once delivery from a database
outbox through Cloudflare Queues, retried with backoff for 3 days, then
marked failed; the dashboard and CLI resend any event.

**Developer tools.** The CLI does `login`, `listen --forward-to`,
`trigger <event>`, `logs tail` and `events resend`. Docs ship `llms.txt`
and a markdown copy of every page. The MCP server exposes quote, create
and retrieve.

### The stamped document

Each page keeps its full size and layout. The only addition is a QR code
0.42 inch square in the bottom-right margin, 0.42 inch from both edges,
with a short grey hint beside it in 5.5 point type: the first 8
characters of the page code and `2/3` (Rafael, doc comment, 2026-12-16
01:14 UTC: the earlier strip took too much space). Placement checks the
page's content bounds (pdfjs text and drawing operators); if the corner is
taken it tries the other three corners, and only if all four are taken
does it shrink the content to 96%.

**Branding** (Rafael, in chat, 2026-12-16 01:23 UTC). Beside the QR sits
the paperfulpost logo, 0.64 inch wide in 50% grey, above the hint. The
cover sheet carries the logo too.

**Unbranded, a paid option.** `branding: "unbranded"` on create removes
the logo and the QR from every page, so the caller's pages print exactly
as sent. In their place we append one text-only return sheet: a heading,
the request's reference (128 bits, 26 Crockford base32 characters in
groups of four, so it can be typed or read by OCR), and a list of the
pages with the first words of each. The cover sheet keeps our address and
IMb but drops the logo. At intake, staff key or OCR the reference to find
the request, then each page is matched to our copy by a vision model (same
processor rule as below) or by eye, recorded as `match_method:
return_sheet`. A return with no sheet goes to the unmatched-mail search.
The price line is `unbranded`, priced in the pricing work. The sheet's
words are copy keys, placeholders until Rafael writes them.

**Page codes are random IDs, not checksums** (Rafael, in chat, 19:52 UTC).
Each page gets its own random ID: 128 bits, written as 26 base32
characters. The QR holds the ID with a one-letter mode (`PL` live, `PT`
test) in QR alphanumeric mode, which keeps the code at 25 by 25 modules,
about 5 scanner pixels per module at 300 dpi. The database maps it to
request, page number and mode. Nobody can guess an ID, so nobody can make
a page for a request they have not seen. A checksum would add only offline
checking, and we always have the database.

**When the QR is damaged.** Staff type the 8-character hint and the
signer's name, which narrows to a few open pages. The match is then
confirmed by comparing the scan with our stamped page using a vision model
(per compliance checklist section 6, once its provider is in
processors.md) or by eye. A typed match is recorded
as `manual_code` in the timeline, and the receipt says which pages were
matched by hand. No second person confirms it (Rafael, doc comment,
2026-12-16 01:07 UTC); a wrong match is fixed with a correction.

**Sanitizing.** The stamped PDF is built by drawing each original page
into a new `pdf-lib` document with `embedPage` (as a form XObject, not
`copyPages`, which would carry annotations and page actions across), which leaves behind the original's JavaScript,
open actions, embedded files, forms and link annotations. Only page
content and the stamp go to the signer. No antivirus scan: the output is
regenerated, not passed through (decision 17).

**A real page code on altered content is the real attack**, and no code
design stops it: the code identifies a page, not its words. The Content
check step at intake covers it.

The cover sheet carries our address in a window-envelope position, the
IMb above it (a fresh serial each time the cover sheet is generated, so
each envelope traces separately; every serial maps to the request) (if decision 6 gives us a Mailer ID), a cut line for taping
onto a plain envelope, and the instructions: #10 envelope, fold in thirds,
a Forever stamp, one request per envelope, print at 100% ("actual size",
not "fit to page", so the address sits in the window and the barcode
scans), and do not add other documents. The signer page repeats the
print-size instruction. Its text is copy keys. It carries the logo in black.

Mockup, rendered with pdf-lib and `embedPage` from a made-up sample
letter: [stamped-page-mockup.png](stamped-page-mockup.png), with a
print-size close-up of the corner in
[stamped-corner-closeup.png](stamped-corner-closeup.png). The unbranded return
sheet: [unbranded-return-sheet.png](unbranded-return-sheet.png).

### The signer page

The signer link is the only unauthenticated way to a caller's document,
so it is specified:

- **Token:** 256 bits random, in the URL **fragment** (after `#`), so
  browsers never send it to our server and it never reaches Workers logs,
  analytics, or most link scanners. The page's script posts it once to
  `/signer/session`, which sets a 30-minute session cookie scoped to the
  signer page path. Request logging also redacts any `/signer/` path
  segment as a backstop. Stored only as
  `computeTokenHMAC(SIGNER_LINK_PEPPER, 'signer_link', token)` in
  `requests.signer_token_hmac`, the OnlyHuman token pattern.
- **Lifetime:** valid until the request's `expires_at`. Revoked at cancel,
  at expiry, and at `verified` or `closed`. It stays valid through
  `received` and `needs_attention`, so a signer can reprint a missing page. A revoked or unknown token returns the same 404.
- **Where:** `app.paperfulpost.com/signer`.
- **What it shows:** the caller's account name and support contact (a
  `mailto:` or `https:` link each account must set before going live; no
  other scheme), the page count,
  instructions, an accommodation note (see Accessibility), and a download
  button. No signer name, email, address or status. No writes.
- **The PDF** is served from the separate files origin as a download, with
  a 5-minute signed link minted on click, as OnlyHuman serves resumes.
- **Rate limit:** the Workers rate limiter keyed by its connection key
  (not stored), so guessing costs the guesser. At 256 bits guessing is
  hopeless anyway; the limit is about load.
- **`pdf_url`** is a direct link to the stamped PDF, for callers that
  only want a download button. The token sits in the path
  (`files.paperfulpost.com/p/<token>.pdf`), because a PDF fetch cannot
  carry a fragment; request logging redacts that segment. Same lifetime
  and revocation as the signer link, separate token.
- **Embedding.** The signer page can be framed by origins the account
  registers in the dashboard (CSP `frame-ancestors`; none by default). In
  a frame the page keeps the token in memory and sends it with each call
  instead of using the session cookie, since browsers block third-party
  cookies. The SDKs ship a small embed helper. The page posts
  `paperful:downloaded` to the parent window so the caller can update its
  own UI.
- **`signer_url` and `pdf_url`** are returned once at create, like an API
  key. They are not in GET. A caller that loses them calls
  `POST /v1/signature_requests/{id}/signer_link`, which revokes the old
  tokens and returns new ones.
- **Pages** set `noindex`, `Referrer-Policy: no-referrer`, and the
  OnlyHuman security headers.

### Intake: modeling the manual steps (decision 4)

> **Amended 2026-12-29 by [plan 0011](../0011-simpler-intake/plan.md).** One
> role, `staff` (an `admin` holds it too), does every step under one claim.
> The pickup log, split review, crop hashes, postmark plant, postage kind,
> return address and ink checklist are gone. The content and signature block
> checks are one answer per document. Where the text below differs, plan
> 0011 wins.

A person does the physical work; the software makes each step a small
form that cannot be skipped and records who did it. Uploading and
confirming are separate roles, and one person may hold both.

| Step | Role | Console screen | Record |
|---|---|---|---|
| Pickup | receiver | "Log pickup": box, envelope count | `pickups` row; global custody chain |
| Open and scan | receiver | "New envelope": upload the envelope image (front and back) and the contents as separate files; key postmark date and plant as printed; pick postage kind; key return address (normalized to USPS format) | `intakes` row; both scan hashes in the custody log |
| Match | system | The browser renders pages (pdf.js), finds each QR, crops it, and sends the crop PNG and its location. The server decodes the crop itself, looks up the page code, and stores the crop's hash | `intake_pages` rows; unmatched pages listed |
| Split | system or verifier | If pages match requests at more than one account, or a test-mode code, the intake stops for a verifier. The server writes one derived scan per request holding only that request's pages; the envelope image stays a separate object on its own clock. Test-mode pages are logged and shredded | One derived scan per request |
| Content check | verifier | Each scanned page shown beside our stamped page. "Content matches" or "content differs" per page | Per-page result; who ticked it |
| Check signature blocks | verifier | The full page with each block's rectangle drawn approximately; signed / blank / unclear / alternative method | Per-block result |
| Attest (if ordered) | attester | Fixed checklist: pen impression visible under raking light; ink on the surface with no dot pattern under a 10x loupe; varying stroke pressure; no toner sheen. Outcomes: "no sign of printing", "printed or machine-applied", or "accepted alternative method" (a stamp, a mark, an assistive device). Then "I examined the original" | `attestations` row |
| Store or shred | custodian | "File in sleeve" with sleeve number, or "Shred" | Location code or destruction event |

**Why the server decodes crops.** Reading QR codes from a whole scanned
PDF is heavy on Workers. The browser finds them and sends small crops
(a few KB each). The server decodes those itself with `zxing-wasm`, so the
code is read from pixels we hold, and stores each crop's hash in the
custody event. A staff member who types a valid code for a page that does
not carry it fails, because the crop does not decode to it.

**Content check.** v1's check is a person comparing two images side by
side, about 30 seconds a page. It catches swapped paragraphs, changed
numbers, and missing or added clauses. It will not reliably catch a
one-character change in small print; Limits says so. Later, an automatic
comparison uses the corner marks to line the scan up with the original
and highlight differences for staff to confirm. A page marked "content
differs" sends the request to `needs_attention` with reason
`content_differs`.

**Signature blocks.** v1 does not line the scan up with the original, so
the drawn rectangle is approximate. Staff judge from the whole page.
Block coordinates honor the page's `/Rotate` and CropBox.

**Roles.** `receiver`, `verifier`, `attester`, `custodian`, `admin`. In v1
one person may hold every role, and the log records which role acted.

**Insider limit, stated openly.** A single staff member holding every role
can still swap paper or tick boxes falsely. Crop hashes make that visible
after the fact.

**Unmatched mail.** An envelope with no readable page code goes to an
"unmatched" list. A verifier opens one unmatched intake and searches from
inside it, by the exact full signer name printed on the page plus the page
count. The search covers requests awaiting return or in
`needs_attention`, returns at most 10 results showing request ID, caller
name and created date, and writes an audit event naming the intake. A
match found this way is a `manual_code` match. Unclaimed after 90 days, the
envelope is shredded and logged.

**Duplicates and corrected pages.** A page counts once it is
**accepted**: content matches and its blocks are signed. A page code that
arrives again for a page not yet accepted (missing, blank, unclear or
changed content) is a correction: matched and checked normally, and if
accepted it replaces the earlier copy, whose paper is shredded and
logged. This is how a `needs_attention` request is cured. A page code that
arrives again for a page already accepted is a duplicate: logged as
`duplicate_page`, kept only as a scan, its paper shredded within 14 days,
no staff checks, and the caller told with `signature_request.updated`. The
accepted papers are the held original. After 3 duplicate envelopes on one
request, staff scan only the first page of further ones (to identify the
request) and shred them.

**Intake sources.** The `intakes` table has a `source` (`staff_upload` in
v1). A virtual mailbox with an API (Stable, per plan 0005's research) can
later write intakes through the same path.

**Staff access to documents.** Staff see a caller's stamped pages only
inside an open intake task for a page that matched, and each view writes
an audit event. There is no browse-all view. The staff Worker reaches the
database only through `SECURITY DEFINER` functions that check role and
task, the pattern of OnlyHuman's `staff-functions.sql`.

**Frozen accounts.** While an account is frozen by a dispute, staff do
not work its envelopes beyond logging, scanning and storing them. Work
resumes if the dispute is won. If it is lost, after 30 days the envelopes
follow the request's `destroy` path and the requests close.

### Custody record (decision 8)

`custody_events` is append-only: no UPDATE or DELETE grant for the app
role; a separate `pfp_purge` role deletes chains past retention. Each row
holds: request ID (nullable for pickups), chain, `seq`, event type, actor
(staff ID or `system`), role, time, a JSON body (scan hashes, crop hashes,
sleeve number), `prev_hash`, and `hash = SHA-256(prev_hash ||
RFC 8785 canonical JSON of the row)`. `(chain, seq)` is unique, so two
appends racing on one chain cannot both win; the loser retries. One chain
per request, plus one global chain for pickups so a missing envelope
shows as a gap.

**Who sees what.** Every account gets the timeline in GET and the
dashboard: event type, time, staff role, and any correction. The chain is
built for every request, because one code path is cheaper to get right
than two. Accounts with the `traceability` flag (enterprise, enabled by
staff, priced per decision 21) also get each event's hash, the signed
receipt and addenda below, and the offline verification guide. Without
the flag, no receipt is built.

**Corrections.** Staff fix a mistake by appending a `correction` event:
it names the `seq` it corrects, the field and the new value, a reason
from a short list (`miskeyed`, `wrong_page_match`, `wrong_block_result`,
`wrong_postmark`, `other` with text), and who made it. The original entry
stays. The timeline shows the corrected value with the original struck
through beside it. A correction that changes `status`, `result` or a
block result fires `signature_request.corrected` with the fields changed. If an
enterprise receipt already exists, the correction gets a signed addendum
like any later event. Corrections are listed in the staff console so
repeated mistakes show up.

**States.** Outcome states are `verified` (no attestation ordered),
`attested`, `expired` and `canceled`. A request moves to `closed` once its
outcome is set and its paper has a disposition: shredded, or filed in a
sleeve for a hold. The receipt is built at `closed`. Events after that
(hold expiry, release, duplicates, deletion) extend the chain, and each
gets a short signed addendum that references the receipt's final hash, so
the chain can still be checked end to end.

For `traceability` accounts, when a request reaches `closed`, the server builds a receipt: the
request ID, `livemode`, the outcome, every event, every scan's SHA-256,
and the final hash, signed as a JWS with an Ed25519 key. Live public keys
are published at `/.well-known/paperfulpost-keys.json`. Test keys are
published only at `/.well-known/paperfulpost-test-keys.json` and are never
in the live set, so a test receipt never verifies as live. Verifiers are
told to check `livemode` too. The private keys are Workers secrets. Key
rotation keeps old public keys published.

Rejected: a public timestamping service or blockchain anchor. It adds an
external dependency for a guarantee callers do not need yet.

### Audit log

Separate from custody (physical steps), `audit_events` records security
events, copied from OnlyHuman's table and audit library in unit 0 so it is
one library call. Append-only, 7 years, purged by `pfp_purge`. It records:
signups, logins and failed logins, MFA changes, API key create and revoke,
webhook endpoint and secret changes, legal acceptances, account
suspensions, staff role grants and removals, every staff view of a document
or scan, unmatched-mail searches, ledger adjustments, legal hold set and
cleared, data deletions and exports, and account close. 

### Retention and physical handling

| Item | v1 rule |
|---|---|
| Original paper, `destroy` | Shredded within 14 days of the outcome, cross-cut, logged |
| Original paper, `hold` | Numbered sleeve in a locked cabinet until `hold_days` after receipt, then shredded and logged. A caller may extend before expiry |
| Original, legal hold | An admin can flag a request; no automatic destruction or deletion while flagged. Set and clear are audit events |
| Page scans (R2, encrypted) | `scan_retention_days` from the request (30 to 2555, default 365), then deleted by the daily job. Independent of `hold_days`, which is about paper |
| Envelope image | Shows the signer's return address. Classified with signer data: served to the caller, deleted 90 days after the outcome unless the caller sets `keep_envelope_image: true`, in which case it follows the page scans |
| Caller's PDF and stamped PDF | Deleted 90 days after the outcome |
| Custody log, audit log and receipt | 7 years. Hashes and events only; no scan content |
| Signer name, email, postal address | Deleted 90 days after the outcome. The receipt keeps an HMAC of the email under the caller's own key, so receipts cannot be linked across callers |
| Return address | Signer data: deleted 90 days after the outcome |
| Unmatched envelopes | Scan and paper destroyed after 90 days |
| IMb events | With the request |
| Test-mode data | 30 days |
| Backups | Neon point-in-time restore window as set on the project, at most 7 days, so a deletion is gone from backups within that window. R2 has no versioning on these buckets |

**Release of a held original** is in v1, because the briefing sells the
original as "available for handwriting examination or legal use".
`POST /v1/signature_requests/{id}/release_original` with a US address (verified by
Lob) creates a pending release. It goes ahead only after the account's
user confirms it in the dashboard with MFA, because it sends a signed
legal original to a new address. The account is emailed either way.
Confirmed, it charges the `release` line (a fee plus postage). A custodian mails it by USPS
Priority Mail with tracking, records the tracking number, and the custody
chain ends with `original.released`. The tracking number goes in GET. A
release under legal hold needs an admin.

### Deletion, export and account close

- **Caller deletes a request's data:** `POST /v1/signature_requests/{id}/delete_data`
  deletes scans, the envelope image, the PDFs and signer fields at once.
  Only for canceled or final requests; an open request returns `409`, so
  the caller cancels first. It
  also shreds a held original at the next custodian pass (logged), and keeps
  the custody chain and receipt as hashes. Blocked while on legal hold.
  Refunds follow the Billing table.
- **A signer contacts us directly:** we are the caller's processor, so
  staff tell the caller within 5 business days (an admin console action
  that emails the account) and act on the caller's instruction. Counsel
  point 8 covers the wording.
- **Export:** the dashboard's CSV export and GET cover a caller's own
  data. A full account export (all requests, ledger, receipts) is a
  dashboard button producing a zip on the files origin.
- **Account close:** open requests are canceled with refunds; data of
  finished requests is deleted as above unless on legal hold; held
  originals are shredded, or mailed to the caller by tracked mail if they
  ask and pay; the remaining balance is refunded; the audit log, custody
  chains, receipts and ledger stay for 7 years.
  > Note, 2026-12-17: an account close cancel keeps the creation fee
  > (`account_closed`); see plan 0004 (`docs/plans/0004-unreturned-refund/plan.md`).

### Document encryption

Callers' documents may hold anything, including `restricted` data (SSNs,
health answers), and a terms-of-service ban is not a control. So every
caller PDF, stamped PDF, page scan, envelope image and derived scan is
encrypted as an object before it reaches R2: AES-256-GCM with a random
data key. Requests have a per-request key. Intake uploads, which arrive
before anything is matched, get a per-intake key; the split step decrypts
them and writes derived scans under each matched request's key, and
unmatched mail keeps its intake key until it is destroyed. Keys are
stored wrapped by `DOCUMENT_KEK`, a Workers secret, so there is no managed
key service and no idle cost.

**Key escrow and rotation.** Workers secrets cannot be read back, so a
mistaken overwrite would lose every document. Each key-encrypting key
(`DOCUMENT_KEK`, `ACCOUNT_SECRET_KEK`, `ACCOUNT_KEY_KEK`, `WEBHOOK_SECRET_KEK`) is generated
offline by Rafael, set as a secret, and kept in his password manager as
the escrow copy (decision 19). Every wrapped key stores the version of the
key that wrapped it. Rotation adds the new key as a second secret
(`DOCUMENT_KEK_V2`), a job re-wraps every data key (small rows, no
re-encryption of objects), and the old secret is removed once none
remain. A test re-wraps fixture keys and reads documents across the
change.

**One private Worker does all document crypto.** A `vault` Worker alone
holds `DOCUMENT_KEK` and `ACCOUNT_SECRET_KEK`. It has no route, no custom
domain and `workers_dev` off, so it is reachable only through service
bindings from our own Workers; there is no public URL to call. The api,
staff, jobs and files Workers call it to store, read, split or render a
document. The files Worker is the public one: it serves only GETs that
carry a valid 5-minute link signed by `FILES_LINK_SIGNING_KEY`, which the
api and staff Workers mint after their own checks (the caller's token, or
the staff member's role and open task). It checks signature and expiry,
then asks the vault for that one object. A Worker split, rather than RPC
classes, keeps to conventions rule 19 (classes only for errors). A bucket leak
alone exposes nothing readable. These objects are classified
`restricted`.

### Postal data (decision 6)

Summarized from [postal-data.md](postal-data.md). The receipt reports:

- **Postmark** as keyed by staff from the envelope scan (date, plant), or
  "not legible".
- **Postage kind**: stamp, PC Postage, meter, permit imprint.
- **IMb events**, if any: time, facility ZIP, operation, and whether it was
  a physical scan or an assumed or logical event. The first physical scan
  is reported as the origin plant.

The daily job pulls IV-MTR data for open requests (query-based API; no
push confirmed). If IV-MTR proves unworkable, the IMb on the cover sheet
does no harm and the feature waits.

### Outbound mail and the return envelope (decision 7)

**Vendor: Lob**, on its Developer plan: no monthly fee, up to 500 mailings
a month, about $1.07 per black and white First-Class letter, about $0.10
per extra page, and $0.04 for a standard return envelope (Lob pricing
details page, checked 2026-12-15). The Startup plan ($260 a month) only
pays off near 1,500 letters a month. Lob has test API keys that accept
letters without printing, which test mode uses. Alternatives looked at:
PostGrid and Click2Mail. Lob has the clearest API, webhooks for tracking,
and the return envelope feature; both others stay as fallbacks.

**What we send.** One Lob letter: page 1 is Lob's address page (signer's
address in the window), then the QR-stamped pages, then our cover sheet as
Lob's `perforated_page`. With `mail_with_return_envelope`, Lob adds its #9
return envelope; the signer tears off the cover sheet strip, which shows
our address and IMb through the return envelope's window.

**The return envelope is Courtesy Reply Mail: the signer adds a stamp.**
Lob's prepaid option, Business Reply Mail, is for Lob Enterprise customers
only and needs our own USPS BRM permit, which has an annual fee (DMM 505)
and is an idle cost. USPS's IV-MTR single-piece query also does not return
BRM pieces, so prepaid envelopes would lose the barcode tracing. And the
stamp is part of the friction the product sells. A true stamped SASE
would mean a person stuffing stamps by hand, which does not fit an API.
So v1 names the option "return envelope (signer adds a stamp)", not SASE.

**Caps.** Lob's Developer plan includes up to 500 letters a month. A
global monthly counter stops mail-option creates at 450 with
`outbound_capacity` before anything is charged, and emails Rafael at
400. No single account may use more than 100 of those letters a month
(a platform setting), so one caller cannot exhaust the month for all. Address verification is a separate Lob product with its own price,
to confirm at signup; a global monthly counter stops verification at a
limit set from that price, and each account has its own monthly share of
it. Quotes never verify addresses; only creates
do, after the body validates and the balance covers the price.

**Tracking.** Lob webhooks (signature checked) for `letter.mailed`,
in-transit, delivered and returned events become
`signature_request.updated` with `status_detail` `in_mail`, `delivered` or
`undeliverable` (the last also fires `requires_action`). Each is a
custody event.

**Failure.** If Lob rejects the letter after we charged (a rendering
error, an address Lob's verification passed but its print step refuses),
the request goes to `canceled` with a full refund and
`outbound_failed`.

**Processor.** Lob receives the signer's name, postal address and the
document. It needs a row in paperfulpost's processor register, a DPA, and
its SOC 2 report before real data (decision 7, blocking for live mode).

### Accounts, self-serve and test mode (decision 11)

**Signup.** Email, password and a verified email link, as OnlyHuman's
auth (copied in unit 0). MFA is offered to callers and required for
staff. Signup is behind OnlyHuman's bot check
and rate limited. One user per account in v1.

**Test mode first.** Every new account gets test keys
(`pfp_test_...`) at once. Test requests run the whole API with no money,
no Lob printing (Lob test keys) and no staff: pages are watermarked
"TEST: DO NOT MAIL", and `POST /v1/test_helpers/signature_requests/{id}/advance` with a target
status and outcome fires the same webhooks a real request would. Magic
signer addresses trigger create errors, as Stripe's test cards do. The
test helpers accept only a test key and a test request; anything
else returns `404`, so no live receipt can be simulated. A
fixture scan and a receipt signed with the test key come back, so callers
can build against the real shapes. Test data is deleted after 30 days.

Test mode cannot reach strangers:

- **No email to the named signer.** With `delivery: "email"`, a test request's signer email goes
  only to the account's own verified address, marked as a test.
- **Test signer pages** open only for the logged-in account user, carry a
  test banner and `noindex`.
- **Test receipts say `livemode: false` inside the signed payload**, carry
  `livemode: false` on every object, and are signed by a key that is never in the live key
  set.
- **Test page codes** carry the test prefix. A test page mailed to the box
  is logged and shredded at intake with no further work.
- Mode lives on `api_keys.mode` and is set as a transaction-local setting
  beside the account. The RLS policy on every caller table checks both, so
  test and live separation is enforced in one place.

**Going live.** Live keys (`pfp_live_...`) need all of:

1. Accepted terms of service, DPA and acceptable use policy (counsel's
   text, versioned, acceptance recorded).
2. A business name, website and support contact.
3. One completed top-up.

Live keys are then issued at once, with no manual review. Staff can
suspend an account afterwards if its use breaks the acceptable use
policy; suspension is an audit event.

**Accessibility.** The signer page, signer email and cover sheet meet
WCAG 2.2 AA, the standard OnlyHuman uses. Signer copy says that someone
who cannot sign by hand may use a stamp, a mark or help, and should
contact the caller at the support contact shown on the page; attestation
reports that as "accepted alternative
method" rather than failing it. When OnlyHuman is the caller, its
accommodation path (plan 0005) is that contact.

**Origins.** The dashboard and API live on `app.paperfulpost.com`, the
staff console on its own host (`staff.paperfulpost.com`), and documents
on a files host, so a session cookie for one never reaches another. CSRF
protection, CSP, HSTS and frame options are copied from OnlyHuman's
`http-security.ts`.

**Dashboard** (a React SPA on the paperfulpost origin):

- API keys: create, name, reveal once, revoke. Test and live separate.
- Webhook endpoints: add, rotate secret, see recent deliveries and resend.
- Requests: list and detail, including scans (short-lived links), postal
  data, custody log and receipt download.
- Balance: current balance, top-up, low-balance threshold, ledger history
  as CSV. Stripe emails the card receipt.
- Account: profile, MFA, legal acceptances, close account (export first).

### Billing (decisions 12 and 13)

**Prepaid balance, charged at create.** The briefing's price shape is
kept: a base price plus add-ons for original handling, attestation and
outbound mail. The numbers are Rafael's (decision 12). They live in a
`price_list` table with an effective date, and each request stores the
lines it was charged, so a price change never rewrites history.

| Line | Charged | Refunded when |
|---|---|---|
| Base | At create | Canceled before any envelope arrives: refunded minus a creation fee (Rafael sets it, may be 0). Expired with no return: not refunded |
| Attestation | At create | Request ends without an attestation being done |
| Hold, by term | At create; more at extend | Never for time already held. Early destruction on request does not refund |
| Release of the original | When the release is confirmed | Lob or USPS rejects the address before mailing |
| Certified destruction | Not offered in v1 | |
| Outbound mail, by page count | At create | Lob rejects the letter. Not after Lob accepts it, including returned to sender |
| Return envelope | At create, with outbound | As outbound |

> Note, 2026-12-17: the Base row is superseded by plan 0004 (`docs/plans/0004-unreturned-refund/plan.md`).
> Base is split into a 5 cent creation fee and a pages line. Cancel and
> expiry with no return refund all but the fee; a cancel we cause refunds
> the fee too. Launch gate: an outbound mail line is priced (decision 12)
> before live mode opens.

**Cleared versus refundable** (Rafael, pricing thread, 2026-12-15 23:54
UTC: the money must show a really clear line between what has cleared and
what is still refundable). Every charged line has a state: `refundable`
from create until the event in the table's last column can no longer
happen, then `settled` (cleared, ours) or `refunded`. A line settles when
its work is done: the base when the first envelope is received or the
request expires, attestation when the attestation is done, outbound and
return envelope when Lob accepts the letter, release when Lob accepts it.
Hold settles at create, since it is never refunded. Each change writes a
ledger entry (`settle` or `refund`), so the state is in the ledger, not
inferred.

> Note, 2026-12-17: the base no longer settles on expiry; see plan 0004
> (`docs/plans/0004-unreturned-refund/plan.md`).

The account balance is then three numbers, shown side by side at the top
of the dashboard and in `GET /v1/balance`:

| Number | Meaning |
|---|---|
| `available` | Spendable on new requests; refunded to the card on close |
| `refundable` | Charged to open requests, comes back to `available` if the work is not done |
| `settled` | Cleared for work done; never comes back. Shown for the current month and all time |

Each request's `price.lines[]` carries `state` and `settles_on` (what
event clears it), and the dashboard's request page shows the same split.
`balance.low` watches `available` only. A test in unit 10 checks that
`available + refundable + settled` always equals top-ups minus refunds to
card, and that no line is ever both settled and refunded.

**Why prepaid, not invoiced.** Staff spend real time and we spend real
postage before the caller sees a result. Invoicing after the fact means
unpaid invoices are unpaid staff hours. A balance also caps a caller's
spend, and gives staff a cap on incoming work. Invoicing for large callers
is a later plan.

**Stripe.** Top-ups use Stripe Checkout (Stripe hosts the card page, so
card data never touches us). Fixed amounts ($25, $100, $500, and a custom
amount with a minimum). A `checkout.session.completed` webhook, signature
checked and idempotent on Stripe's event ID, writes a ledger credit. Card
fees are 2.9% plus $0.30 per US card payment, no monthly fee (Stripe
pricing page, checked 2026-12-15); the $0.30 is why there is a minimum
top-up. Rejected: Stripe Billing with usage meters (monthly invoices, the
unpaid-work problem, and a percentage fee on top), and storing cards for
auto top-up (more PCI scope for convenience; a v2 option through Stripe's
saved payment methods).

**Ledger.** `ledger_entries` is append-only: top-up, charge, refund,
adjustment (admin, with reason). The balance is the sum, cached on the
account row and updated in the same transaction, with the row locked, as
OnlyHuman's credit balance does. Concurrent creates cannot overspend.

**Chargebacks.** Stripe's `charge.dispute.created` writes a ledger entry
for the disputed amount, which may take the balance negative, and freezes
the account: no new creates, live keys refuse with
`account_frozen`. Requests already received are finished; requests
still awaiting return stay open but nothing new is mailed. A won dispute
(`charge.dispute.closed`, won) reverses the entry and unfreezes.

**Refunds to card.** On account close, the remaining balance goes back to
the card through Stripe refunds against the original top-ups, where
Stripe still allows a refund on them; an admin handles any rest. Unused balance
otherwise does not expire (decision 13; state law on stored value and
unclaimed property is a counsel question).

**Sales tax.** Whether a mail-handling and verification service is taxable
depends on the state. v1 is built so Stripe Tax can be switched on, but
that is an accountant's call before live mode (decision 13).

**Cost floor for pricing** (for decision 12, not a recommendation): staff
time 5 to 10 minutes per envelope plus 2 to 3 for attestation; Lob about
$1.07 plus $0.10 per extra page plus $0.04 return envelope; Stripe 2.9%
plus $0.30 per top-up, spread over the requests it funds; Stripe's dispute
fee (about $15 per dispute, to confirm) on any chargeback, charged to the
disputing account's balance as a ledger line; Priority Mail
postage for releases; PO box and cabinet fixed.

### Limits v1 states openly

- The content check is a person comparing images. It catches visible
  changes, not a one-character edit in small print.
- Does not verify identity.
- Postal data is partial and plant-level.
- One person may do every staff step.

### v1 scope (decision 2, decided)

Rafael chose v1 with billing and self-serve (decision card, 2026-12-15
19:18 UTC) and added outbound mail ("Also outbound", 19:18 UTC). v1:

- API: create, quote, get, cancel, extend; signed webhooks.
- Self-serve accounts, test mode, dashboard, live-key approval.
- Prepaid balance with Stripe Checkout; ledger; refunds.
- Outbound mail with Lob, with or without a return envelope.
- Stamped PDF and cover sheet; signer page, PDF link and embedding;
  signer email for enterprise accounts.
- Staff console: pickup, intake, QR match, block check, attestation,
  store, shred, unmatched list, account suspension.
- Custody chain and timeline with corrections; signed receipt for
  `traceability` accounts.
- Retention jobs.
- Release of held originals by tracked mail.
- IMb on the cover sheet and IV-MTR pull, if decision 6 lands in time;
  otherwise v1.1.

Later: invoicing, team accounts, auto top-up, pixel-count signature
pre-fill, scan to original comparison, certified
destruction vendor, virtual-mailbox intake,
international.

## Work units

Large overall. After approval, execution runs as three plans, each with
its own ASR: **A** (units 0 to 4 and 16: core API, developer tools, stamping, signer page,
webhooks, test mode), **B** (units 5 to 8: staff console, custody,
receipts, retention, IMb), **C** (units 9 to 12: accounts, billing,
outbound). A goes first; B and C can run in parallel after it.

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 0 | Repo bootstrap: new repo, process docs copied, lint, CI, Workers and Neon config, OnlyHuman auth and audit library copied, library spike on Workers (pdf-lib, QR encoder, zxing-wasm, pathological PDFs) | Sonnet | Copies an existing, working setup | 170k |
| 1 | Schema, RLS per account and mode, custody chain functions, audit events, document encryption, generators, scenario | Opus | First tamper-evident log and first envelope encryption; RLS and append-only grants are easy to get subtly wrong | 260k |
| 2 | Public API per api.md, including test-only email routing and the test helper guard: keys with mode, dated versions, idempotency, files, create, quote, get, list, cancel, extend, release, signer link, data delete, errors, validation, rate limits, endpoint matching | Opus | Authn and tenant isolation on a public API | 340k |
| 2b | Signature fields: text tags, anchor text, rectangles, appended page; resolved rectangles in the response and the staff console | Opus | A misplaced field means a wrong outcome | 150k |
| 3 | Stamping, page codes, signer page, PDF link, embedding, enterprise signer email | Opus | The one unauthenticated document route | 150k |
| 4 | Event log, webhook outbox with rich and doorbell styles, polling, Standard Webhooks signing, retries, static IP relay (built, not started); test mode screens and test helpers (the guard is in unit 2) | Sonnet | Follows a published spec with test vectors; the isolation rules live in units 1 and 2 | 190k |
| 5a | Staff authz: roles, task-scoped document access, crop decoding, mixed-envelope split, account suspension | Opus | Permission logic and the insider controls | 150k |
| 5b | Staff console screens: pickup, intake, content check, block check, attestation, store, shred, unmatched | Sonnet | Forms over 5a's functions | 200k |
| 6 | Receipts (JWS, live and test keys), retention jobs, deletion, account close, legal hold, release of originals | Opus | Retention, deletion and signing keys | 170k |
| 7 | IMb encoder from USPS-B-3200 and IV-MTR pull | Opus | Checksum and codeword math where a bug prints barcodes that silently never scan | 110k |
| 8 | Dropped: plan 0005 revision 2 (PR 5) already treats OnlyHuman as a plain paperfulpost caller | | | 0 |
| 9a | Caller auth: signup, MFA, legal acceptance, key and endpoint management, account freeze | Opus | Auth and permission logic (model-tiers.md) | 150k |
| 9b | Dashboard screens: requests, exports, balance, account | Sonnet | Pages over 9a's functions | 150k |
| 10 | Billing: price list, quotes, ledger with locking, Stripe Checkout, disputes, refunds, low-balance event, and every spend counter (email, letters, verification, per account and global) | Opus | Money and concurrency | 230k |
| 11 | Outbound mail: Lob letter build, address verification, Lob webhooks, failure refunds | Sonnet | One vendor API with a test mode; refunds and counters are unit 10's | 130k |
| 12 | ASR rounds on this spec (5 expected, about 120k each, per this repo's history) | Opus | External data flows, personal data, payments, retention | 600k |
| 13 | ASR rounds on execution plans A, B and C (2 each) | Opus | Same triggers | 660k |
| 14 | Author revisions across all ASR rounds | Opus | Same | 250k |
| 15 | Verification, three rounds (one per execution plan) | Opus | Same triggers | 180k |
| 16 | Developer tools from one OpenAPI 3.1 spec: TypeScript and Python SDKs, CLI (`listen`, `trigger`, `logs tail`, `events resend`), MCP server, docs site with `llms.txt` | Sonnet | Generated from the spec; no auth or data logic of its own | 600k |
| | **Total** | | | 4.84M |

The review lines are over half the total. That matches this repo's
record (plans 0002b and 0004), and is the honest price of a plan touching
money, documents and auth.

## Data model changes

All in paperfulpost's own database if decision 1 picks its own repo. Every
table with caller data has `account_id` and an RLS policy on it.

| Table | Key fields | Generator |
|---|---|---|
| `accounts` | id, name, mode flags, balance_cents (cache of the ledger), low_balance_cents, features (`traceability`, `email_delivery`), embed_origins, stripe_customer_id, created_at, closed_at, support_contact, frozen_at, frozen_reason | `generate-account.ts` |
| `api_keys` | id, account_id, mode, name, key_hmac, created_at, revoked_at | `generate-api-key.ts` |
| `requests` | id, account_id, mode, status, signer_token_hmac, data_key_wrapped, key_version, scan_retention_days, keep_envelope_image, legal_hold, signer_name, signer_email, delivery, attestation, disposition, hold_days, expires_at, webhook_endpoint_id, metadata, page_count, document_key, stamped_key, imb_serial, outcome, closed_at | `generate-request.ts`, every status |
| `signature_blocks` | id, request_id, page, rect, label, result (`signed`, `blank`, `unclear`, null), checked_by | with requests |
| `pickups` | id, box, picked_up_at, count, staff_id | `generate-pickup.ts` |
| `intakes` | id, pickup_id, source, scan_key, scan_sha256, envelope_key, return_address, postmark_date, postmark_text, postage_kind, received_by, created_at, status (`matched`, `unmatched`, `expired_return`), data_key_wrapped, key_version | `generate-intake.ts` |
| `page_codes` | code (unique), request_id, page, mode | with requests |
| `intake_pages` | intake_id, request_id, page, crop_sha256, content_result, derived_scan_key, match_method (`qr_crop`, `manual_code`, `return_sheet`), duplicate (bool) | with intakes |
| `attestations` | request_id, staff_id, checklist, outcome (`no_sign_of_printing`, `printed`, `alternative_method`), attested_at | `generate-attestation.ts` |
| `originals` | request_id, status (`held`, `destroyed`, `released`), sleeve, hold_until, legal_hold, destroyed_at, release_address (encrypted), release_status, release_confirmed_at, tracking_number | `generate-original.ts` |
| `postal_events` | request_id, occurred_at, facility_zip, operation, kind (`scan`, `assumed`, `logical`) | `generate-postal-event.ts` |
| `custody_events` | id, request_id, chain, seq, type, actor, role, body, prev_hash, hash, created_at | built by the functions under test, not inserted raw |
| `account_users` | id, account_id, email, password hash, MFA secret (encrypted), verified_at | `generate-account-user.ts` |
| `legal_acceptances` | account_id, user_id, document (`terms`, `dpa`, `aup`), version, accepted_at | with accounts |
| `webhook_endpoints` | id, account_id, url, secret (encrypted), is_default, payload_style (`rich`, `doorbell`), enabled_events, static_ip (bool), created_at |
| `files` | id, account_id, mode, purpose (`document`, `scan`), r2_key, sha256, pages, bytes, created_at | `generate-file.ts` |
| `events` | id, account_id, mode, type, object_id, snapshot (no plain-text personal data), api_version, created_at; kept 30 days | `generate-event.ts` | `generate-webhook-endpoint.ts` |
| `price_list` | line, cents, effective_from | seeded defaults |
| `request_charges` | request_id, line, cents, state (`refundable`, `settled`, `refunded`), settles_on, settled_at | with requests |
| `ledger_entries` | id, account_id, kind (`top_up`, `charge`, `settle`, `refund`, `adjustment`), cents, request_id, stripe_event_id (unique), reason, created_at | `generate-ledger-entry.ts` |
| `outbound_letters` | request_id, lob_letter_id, status, events, signer address (encrypted, deleted at 90 days) | `generate-outbound-letter.ts`, every status |
| `idempotency_keys` | account_id, mode, key, request_sha256 (method, path, body), response (classified `confidential`, never holds `signer_url`), expires_at; unique (account_id, mode, key) | `generate-idempotency-key.ts` |
| `audit_events` | copied from OnlyHuman | copied generator |
| `webhook_deliveries` | id, account_id, event, request_id, attempts, next_at, status | `generate-webhook-delivery.ts` |
| `staff` and `staff_roles` | as OnlyHuman's staff, plus the five roles | `generate-staff.ts` |

Migrations start at `0000_initial_schema` in the new repo, each with a down
file, as OnlyHuman does.

## Tests

All vitest integration unless noted. One line each: the test, then the
breakage it alarms on.

- Create, then GET as another account's key returns not found. Alarms on
  tenant isolation.
- Two creates with one idempotency key return one request. Alarms on
  duplicate forms on paper.
- A crop that decodes to a different page code than the one submitted is
  rejected. Alarms on staff or browser claiming a page the paper does not
  carry.
- An unknown page code never matches. Alarms on guessed codes.
- An intake with pages for two accounts produces one derived scan per
  request, and neither account's GET or scan link returns the other's
  page. Alarms on cross-caller leaks from one envelope.
- A page marked "content differs" sends the request to `needs_attention`.
  Alarms on altered documents being verified.
- A test-mode page code at intake is logged and closed with no staff work.
  Alarms on unpaid work from mailed test pages.
- A test-key create with `delivery: "email"` sends nothing to the signer address,
  only to the account's own. Alarms on test mode as an email relay.
- A test receipt fails verification against the live key set, and its
  payload says `livemode: false`. Alarms on test receipts passing as real.
- A revoked, expired or unknown signer token returns 404, and a token for
  request A never serves request B's PDF. Alarms on the public document
  route.
- Two accounts using the same idempotency key get two requests; one key
  with a different body returns 409. Alarms on cross-tenant collisions.
- One table-driven cross-account test hits every caller endpoint (GET,
  cancel, extend, signer link, data delete, scan links, dashboard views,
  export, endpoints, deliveries) with another account's credentials and
  expects not found. Alarms on tenant isolation anywhere.
- Each staff custody action called by a user without that role fails, and
  a document view outside an open task fails. Alarms on authz regressions.
- Objects in R2 are not readable without the data key. Alarms on
  plaintext documents at rest.
- `delete_data` removes scans and signer fields and
  keeps the chain; it fails under legal hold. Alarms on deletion gaps.
- A Lob webhook with a bad signature is rejected. Alarms on forged mail
  events.
- A dispute freezes the account and writes the ledger entry; a won
  dispute reverses it. Alarms on unpaid work after chargebacks.
- Simulate with a live key, or on a live request, returns 404. Alarms on
  forged live receipts.
- A replayed create returns `signer_url: null`, and no stored row holds a
  raw signer token. Alarms on tokens at rest.
- A page matched by a typed code is recorded as `manual_code` in the
  timeline and the receipt. Alarms on hand matches passing as QR reads.
- A file link with a changed signature, a changed object key or a past
  expiry returns 403, and the vault Worker has no route in its config.
  Alarms on anonymous access to decryption.
- A corrected page for a blank block in `needs_attention` is matched,
  checked and can move the request to `verified`. Alarms on uncurable
  requests.
- Every status change and every caller-visible event in the table emits
  its webhook. Alarms on callers missing outcomes.
- An unauthenticated browser gets 404 on a test-mode signer page. Alarms
  on test documents reaching strangers.
- A staff view of a document writes an audit event. Alarms on unaudited
  access to `restricted` data.
- The global and per-account email, letter and verification counters stop
  at their limits. Alarms on spend caps not holding.
- A catalog test lists every staff `SECURITY DEFINER` function and fails
  if one lacks the role and task check. Alarms on a staff function
  skipping authz.
- The derived scan for a request holds no envelope image, and the envelope
  image is deleted at 90 days unless kept. Alarms on return addresses
  outliving signer data.
- Intake uploads are encrypted before any match. Alarms on plaintext
  unmatched mail.
- The unmatched search needs the verifier role, an exact name and page
  count, and returns at most 10 rows. Alarms on cross-caller browsing.
- A release ends the custody chain with `original.released` and a
  tracking number. Alarms on originals leaving without a record.
- The signer link carries the token only after `#`, and request
  logs for `/signer/` and `/p/` paths never contain a token.
- An embedded signer page loads only inside a registered origin, and
  `delivery: "email"` fails for an account without `email_delivery`.
  Alarms on framing by strangers and on email leaking out of enterprise. Alarms on tokens in
  logs.
- After a key rotation job, every document still decrypts and no wrapped
  key names the old version. Alarms on lost or stuck keys.
- A page code arriving after `verified` is marked duplicate, gets no
  staff checks, and leaves the receipt unchanged. Alarms on unpaid work
  and shifting results.
- A frozen account's envelopes are logged and stored with no further
  work, and its creates fail. Alarms on work for disputed money.
- An account at its monthly letter share is refused while others are not.
  Alarms on one caller exhausting the shared Lob plan.
- A release under legal hold fails without an admin, and a release is not
  mailed until the account user confirms it. Alarms on originals leaving
  on a leaked API key.
- The hostile-PDF fixture (JavaScript, open action, embedded file, page
  annotations and page actions) produces a stamped PDF with none of them.
  Alarms on active content reaching signers.
- A catalog test lists every caller-data table and fails if one lacks the
  account-and-mode RLS policy. Alarms on a new table skipping isolation.
- The monthly letter counter refuses at 450 before charging. Alarms on
  Lob plan overrun.
- A request with one block marked blank goes to `needs_attention`, not
  `verified`. Alarms on a wrong `verified`.
- Altering any `custody_events` row makes chain verification fail, and the
  app role cannot UPDATE or DELETE the table. Alarms on an editable log.
- A receipt verifies against the published key, and fails after one byte
  changes. Alarms on unverifiable receipts.
- A correction leaves the original event in place, appears in GET beside
  it, and fires `signature_request.corrected` when it changes the result. Alarms on
  corrections that rewrite history or go unnoticed by callers.
- An account without `traceability` gets no hashes and no receipt; one
  with it gets both. Alarms on the enterprise feature leaking or missing.
- Webhook signature matches the Standard Webhooks reference test vectors.
  Alarms on callers rejecting every webhook.
- Retries stop at 24 hours and mark the delivery failed. Alarms on
  unbounded retries.
- Retention job deletes expired scans and signer email, keeps the custody
  log, and skips anything on legal hold. Alarms on early or missing
  deletion.
- IMb encoder matches the USPS-B-3200 published examples. Alarms on
  barcodes that never scan.
- An envelope arriving after expiry is logged and reported as
  `expired_return`, never verified. Alarms on stale forms counting.
- Two concurrent creates whose total exceeds the balance: exactly one
  succeeds. Alarms on overspending a balance (concurrency suite).
- The same Stripe event delivered twice credits once. Alarms on double
  top-ups.
- A Stripe webhook with a bad signature is rejected and credits nothing.
  Alarms on forged payments.
- A canceled request refunds exactly its unperformed lines; an expired one
  refunds attestation only. Alarms on refund rules drifting from the table.
  > Note, 2026-12-17: an expired one now refunds as a cancel does,
  > keeping only the creation fee; see plan 0004 (`docs/plans/0004-unreturned-refund/plan.md`).
- A changed price list does not change an existing request's charges.
  Alarms on rewritten history.
- A test key cannot read or create live requests, and a live request never
  appears to a test key. Alarms on test and live mixing.
- Live key creation fails until terms and a top-up are done. Alarms on
  unpaid accounts sending mail work.
- A `webhook_endpoint` that is not one of the account's registered endpoints is rejected. Alarms
  on server-side request forgery.
- A Lob letter-rejected webhook cancels and fully refunds the request.
  Alarms on callers paying for mail never sent.
- One Playwright critical-path test: sign up, top up with Stripe's test
  card, create a request by API, open the signer page, upload a fixture
  scan in the console, see `verified` and the balance charged. Alarms on the
  pieces not fitting together.

## Security and privacy

paperfulpost is a processor for its callers: the caller decides why a
document is signed; we handle it on their instruction. Signers are not our
customers but are the people whose data we hold.

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Caller's PDF and stamped PDF | `restricted` (may hold anything); encrypted per request | System; staff only inside an open intake task, audited | Caller via API | Object key only | 90 days after the outcome |
| Page scans and derived scans | `restricted`; encrypted per request | Owning caller (5-minute link), staff in task, audited | Staff | Object key and hash | `scan_retention_days` |
| Envelope image (shows return address) | `confidential` signer data; encrypted | Owning caller, staff in task, audited | Staff | Object key and hash | 90 days, or with scans if `keep_envelope_image` |
| Signer name, email, postal address | `confidential` | Owning caller, staff in task, Lob (address, mail options) | Caller | No | 90 days after the outcome |
| Signer link token | HMAC only, `restricted` | System | System | No | Until revoked |
| Return address | `confidential` signer data; encrypted | Owning caller, staff in task | Staff | No | 90 days after the outcome |
| Postmark, postage kind, IMb events | `internal` | Owning caller, staff | Staff, system | Yes | With request |
| Attestations, custody log, receipts | `internal` (IDs and hashes) | Owning caller, staff | System, staff | Yes | 7 years |
| Audit log | `internal` | Admin | System | Is the log | 7 years |
| Paper originals | `restricted`, physical | Custodian role | Staff | Location logged | Per disposition |
| Account user email, business name, website, use case | `confidential` | The user, admin | User | IDs only | Life of account plus 1 year |
| Password hash, MFA secret | `restricted` | System only | User | Never | Life of account |
| API key HMACs, webhook endpoint secrets | `restricted` | System only | Caller in dashboard | Never | Until revoked |
| Ledger, charges, Stripe customer and event IDs | `confidential` | Owning account, admin | System | IDs only | 7 years (tax records) |
| Card data | Never touches us | Stripe | | | |

**Secrets, by config key and Worker:**

| Key | Purpose | Worker |
|---|---|---|
| `API_KEY_PEPPER` | HMAC of API keys | api |
| `SESSION_PEPPER` | Sessions, email tokens (OnlyHuman pattern) | api, staff |
| `SIGNER_LINK_PEPPER` | HMAC of signer link tokens | api, files |
| `DOCUMENT_KEK` | Wraps per-request and per-intake document keys | vault only |
| `ACCOUNT_SECRET_KEK` | Wraps MFA secrets, release addresses and outbound signer addresses | vault only |
| `FILES_LINK_SIGNING_KEY` | Signs 5-minute file links | api, staff (mint); files (verify) |
| `ACCOUNT_KEY_KEK` | Wraps per-caller HMAC keys (signer email) | api, staff, jobs |
| `WEBHOOK_SECRET_KEK` | Wraps webhook endpoint secrets | api (create, rotate), jobs (sign deliveries) |
| `RECEIPT_SIGNING_KEY_LIVE`, `RECEIPT_SIGNING_KEY_TEST` | Ed25519 receipt keys | jobs |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Payments | api, webhook |
| `LOB_API_KEY_LIVE`, `LOB_API_KEY_TEST`, `LOB_WEBHOOK_SECRET` | Outbound mail and address verification. The jobs Worker gets the document from the files Worker to build the letter | api (verify), jobs (letters), webhook |
| `IV_MTR_CREDENTIALS` | USPS scan pull | jobs |

- **Authn.** API keys (HMAC stored, shown once, `mode` and `name`
  columns, prefix says test or live). Dashboard users and staff: OnlyHuman's
  own auth design, copied, with MFA required for both, on separate hosts.
- **Tenant and mode isolation** in one place: RLS on every caller table
  checks the transaction-local account and mode.
- **Self-serve abuse.** Signup behind the bot check (Cloudflare Turnstile,
  as OnlyHuman) and rate limited. Test mode emails only the account's own
  address. Live mode needs payment and a person's approval, and the
  balance caps how much mail work one account can queue. A global daily
  email counter stops sends at a set limit and alerts Rafael.
- **Inbound vendor webhooks.** Stripe and Lob signatures checked against
  their secrets; events deduplicated by vendor event ID.
- **Inputs.** PDF sniffed, page and size caps, encrypted PDFs rejected,
  explicit CPU limit. Callback URLs must match a registered endpoint,
  which must be HTTPS on a public host. Metadata size cap. Postal
  addresses verified by Lob before charging. QR crops size-capped and
  decoded server-side.
- **Rate limits** on every API route per account and mode; on the signer
  page and signup by the Workers rate limiter's connection key (not
  stored).
- **Outbound calls.** Webhooks to registered endpoints; Stripe; Lob;
  IV-MTR; email. No other.
- **Breach detection and response.** As OnlyHuman follow-up 10, for the
  new Neon project and buckets. OnlyHuman's breach runbook
  (`docs/runbooks/breach.md`) is copied in unit 0 and adapted: as a
  processor, paperfulpost (Rafael, as operator) notifies affected callers
  within 72 hours of confirming a breach, and the DPA says so; callers
  notify signers. Before live mode, a restore test of the Neon project and
  an R2 object, including recovering a key-encrypting key from the escrow
  copy and decrypting with it, as OnlyHuman follow-up 8. Physical: the cabinet log and the pickup chain show
  a missing envelope or sleeve. Encryption means a bucket leak alone is
  not readable.

## Compliance impact

- **Section 1 and 3 (classification, privacy).** Processor role for
  callers. Needs a DPA template for callers and a signer notice reachable
  from the signer page and cover sheet (counsel, decision 9). Signer data
  minimized and deleted at 90 days.
- **Section 3, processors.** paperfulpost gets its own processor
  register. Its first rows (Cloudflare: Workers, R2, Email Service,
  Queues, Turnstile, rate limiting; Neon) need Rafael's approval
  (decision 14). For OnlyHuman, paperfulpost is a new processor of
  candidate data (a signed form, a resume) and needs its own row and a
  DPA between the two businesses if they are separate entities, even
  though Rafael owns both (decision 15). New for
  paperfulpost: **Stripe** (account holders' names, emails and payment
  metadata; card data stays at Stripe) and **Lob** (signers' names,
  addresses and documents). Each needs Rafael's approval, a DPA and a SOC
  2 report on file before live mode (decisions 7 and 12). USPS is a
  carrier, not a processor, as in plan 0005.
- **Section 4 (HR law).** paperfulpost does not decide anything about
  candidates. OnlyHuman's use stays under plan 0005's analysis. The
  signer surfaces this plan adds meet WCAG 2.2 AA and carry an
  accommodation note; attestation reports alternative signing methods
  instead of failing them.
- **Section 3, subject rights.** See Deletion, export and account close.
- **Section 5 (SOC2).** Audit log for security events (see Audit log).
  Backups: Neon restore window and R2 settings named in Retention. The custody chain and role log are the evidence.
  paperfulpost will need its own SOC 2 for business customers; nothing in
  v1 blocks that, and the separate repo and stores make the audit scope
  small.
- **Section 6 (AI).** No LLM calls.
- **Legally sensitive points for counsel** (decision 9):
  1. The attestation's exact wording and the liability if it is wrong.
     It must not read as a notarization or as identity verification.
  2. "Independent third party": when OnlyHuman, under the same owner, is
     the caller, the custody record is not independent. Receipts name the
     operator, and OnlyHuman's terms disclose the affiliation. Counsel to
     confirm the wording paperfulpost may use about independence at all.
  3. Holding originals "for legal use" makes us a custodian: subpoenas,
     legal holds that override a caller's destroy instruction, and whether
     our records qualify as business records with a custodian declaration.
  4. Marketing claims about stopping AI agents, given the Threat model, so
     they do not overstate (FTC Act section 5 deception risk).
  5. Signature images kept as images, never turned into templates or
     compared by software (BIPA and similar).
  6. An acceptable use policy: no documents that are themselves unlawful,
     and caller vetting before keys are issued.
  7. IV-MTR terms: whether scan data on our Mailer ID may be passed to our
     callers. Not found in the pages read.
  8. Terms of service, DPA and acceptable use policy for self-serve
     callers, including what caller vetting we promise.
  9. Prepaid balances: refund duty, expiry, and state stored-value and
     unclaimed property rules. Sales tax on the service (an accountant's
     question too).
  10. Citing OnlyHuman as a customer when Rafael owns both: what
     disclosure the FTC's endorsement guides and state law require next to
     the citation and next to OnlyHuman's "free human verification through
     paperfulpost" promise, and whether arm's length pricing is needed for
     the citation to be fair.

## Cost impact

- **Idle cost.** Domain `paperfulpost.com` (allowed category, but new
  spend, decision 10). PO box: the same box plan 0005 needs, about $82 to
  $450 a year by location (USPS Notice 123 as researched for 0005);
  decision 4. Workers: $0 extra in OnlyHuman's account (decision 1).
  Neon, R2, Queues and Email: $0 idle at this size. Stripe: no monthly
  fee. Lob Developer plan: no monthly fee. A locking cabinet and a
  cross-cut shredder: one-time, under $300.
- **Marginal per request.** Staff time is the real cost: about 5 to 10
  minutes per envelope, plus 2 to 3 for attestation. Outbound: about $1.07
  per Lob letter, $0.10 per extra page, $0.04 per return envelope, all
  prepaid by the caller. Stripe: 2.9% plus $0.30 per top-up. Compute,
  storage and email round to cents. Fan-out per create: 1 stored PDF, 1
  stamped PDF, at most 1 email (enterprise only), at most 1 Lob letter, at most 1 address
  verification, and a bounded number of webhooks (at most 10 event types,
  each retried within 24 hours). IV-MTR pulls are one batched query per
  night.
- **Caps.** The prepaid balance caps each caller's paid work. A per-account
  live create limit per day (default 50) caps staff load even for a rich
  caller. A global daily email counter stops signer and account emails at
  a set limit and alerts Rafael; each account has its own daily email
  share, so one caller cannot use it all up. Lob letters stop at 450 a month and address verification at its own
  global limit (see Outbound mail).

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| 1 | Where it lives | decided: own private repo and data stores, same Cloudflare account (Rafael, 2026-12-15 19:13 UTC, decision card "Where should paperfulpost live?") | | | |
| 2 | v1 scope | decided: v1 adds billing and self-serve (Rafael, 2026-12-15 19:18 UTC, decision card "Approve 'one box' as paperfulpost v1 scope?") and outbound mail (Rafael, 19:18 UTC, "Also outbound") | | | |
| 3 | What receipts and marketing may claim | decided: the briefing's claim stands for marketing (Rafael, doc comment, 2026-12-15 19:46 UTC); receipts assert only the four points in Threat model | | | |
| 4 | Mail intake: one USPS PO box, staff do every physical step in the console; also answers plan 0005 decision 2 | blocking (idle cost) | Yes; vendor intake when staff time passes about two hours a week | Cheapest and no new processor; someone must visit the box | 5 on real mail |
| 5 | API and webhook shape | decided: api.md approved (Rafael, chat, 2026-12-15 23:35 UTC); rich, doorbell and polling in v1 with static IPs as an add-on (22:25 UTC) | As in api.md | Stripe conventions developers already know; adds 0.91M tokens for SDKs, CLI, MCP, placement and delivery styles | none |
| 6 | Register a USPS Mailer ID and IV-MTR (Business Customer Gateway account in Rafael's name or the company's) | blocking (outward-facing account) | Yes, now | Only source of scan-level origin data; an account to keep, and data is partial | 7 |
| 7 | Lob as outbound processor, Developer plan, return envelope that the signer stamps (not a prepaid SASE) | blocking (new processor) | Yes | No idle cost, test keys, tracking webhooks. Signer still buys a stamp; a prepaid SASE needs Lob Enterprise and a BRM permit with an annual fee | 11 on live data |
| 8 | Custody and destruction: hash chain for every request, Ed25519-signed receipt for `traceability` accounts (decision 21); in-house shredding, logged; no "certified destruction" until a NAID AAA vendor | default-proceeds | As specified | Cheap and verifiable offline; in-house shredding is not a certificate a lawyer will accept | none |
| 9 | Send the ten legal points in Compliance impact to counsel with the plan 0004 and 0005 questions | blocking for go-live only | Yes, one packet | Delays go-live, not build | Go-live |
| 10 | Register paperfulpost.com | blocking (spend) | Yes | About the price of any .com; check availability first | Go-live |
| 11 | Live keys issue automatically after terms and a top-up; staff can suspend afterwards. MFA optional for callers | default-proceeds | As specified (revision 7: manual approval and a 7-day outbound hold removed as friction Rafael did not ask for) | Fastest self-serve; misuse is handled after the fact | none |
| 12 | Stripe as payment processor; prepaid balance via Checkout; the price list numbers | blocking (new processor; prices are Rafael's) | Stripe, prepaid. Prices: Rafael sets them from the cost floor in Billing | Prepaid means no unpaid physical work and a natural cap; some callers will want invoices | 10 on live mode |
| 13 | Refund and expiry rules as in the Billing table; balances never expire; Stripe Tax off until an accountant says otherwise | default-proceeds, with counsel point 9 | As specified | Never-expiring balances are simplest and kindest; they sit as a liability on the books | none |
| 14 | Approve paperfulpost's first processor rows: Cloudflare (Workers, R2, Email Service, Queues, Turnstile, rate limiting) and Neon | blocking (processor approvals) | Yes, same vendors and DPAs as OnlyHuman | No new vendors; still needs his approval under the register rule | Real data in any unit |
| 15 | Add paperfulpost as a processor in OnlyHuman's register, with a DPA between the two if they are separate entities | blocking (new processor) | Yes, before OnlyHuman sends real candidate forms | Same owner, but a separate system holding candidate data | 8 on real data |
| 16 | Page codes are random IDs, and staff check each returned page's content against what we sent | decided (Rafael, chat, 2026-12-15 19:53 UTC: "No, that's correct") | | | |
| 17 | No antivirus scan of caller PDFs: the signer gets a regenerated PDF with no scripts, actions or attachments, and staff render PDFs with eval off in a sandbox | default-proceeds | As specified | Scanning would add a vendor or a paid service; regenerating removes the active content a scanner looks for, but not a hostile image parser bug | none |
| 18 | Release of held originals is in v1, by USPS Priority Mail with tracking, caller pays a fee plus postage | default-proceeds | As specified | The briefing sells the original for legal use, so selling holds without release would be selling a promise we cannot keep | none |
| 19 | Key escrow: Rafael generates the four key-encrypting keys offline and keeps the escrow copy in his password manager | blocking (Rafael holds secrets; agent secret access is limited to what the plan names) | Yes | One person holds the recovery copy; without any copy, an overwrite loses every document | 1 on real data |
| 20 | A data protection impact assessment before live mode, and data stored in the US (Neon US region, R2 with a US jurisdiction setting) | blocking for live mode (DPIA trigger: restricted data from strangers) | Yes; agent drafts, counsel reviews with the packet | Delays live mode, not build | Live mode |
| 21 | Tamper-evident traceability (hashes, signed receipt, verification) as an enterprise feature, enabled per account by staff | default-proceeds (Rafael, doc comment, 2026-12-15 21:18 UTC) | Per-request add-on price set with decision 12; every caller gets the plain timeline and corrections | Simpler product for most callers; same build cost, since the chain runs under the hood anyway | none |

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | CHANGES REQUIRED (4 blockers, 15 majors, 11 minors) |
| 2 | [asr-02.md](asr-02.md) | CHANGES REQUIRED (0 blockers, 9 majors, 11 minors) |
| 3 | [asr-03.md](asr-03.md) | CHANGES REQUIRED (0 blockers, 3 majors, 10 minors) |
| 4 | [asr-04.md](asr-04.md) | CHANGES REQUIRED (0 blockers, 3 majors, 12 minors) |

Revision 3 answered every round 1 finding. Revision 4 answered round 2,
and revision 5 answers round 3 (including the carried R2-16 and R2-18
tests). Revision 6 answers round 4; no rebuttals. Four rounds have passed
without approval, so per asr.md the open findings went to Rafael. No
blockers have been open since round 1; each round's majors were fixed in
the next revision.

Rafael approved revision 8 on 2026-12-16 at 03:20 UTC, on a decision card
in the project thread, after the escalation above.

### Rebuttals

_None yet._

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

_None raised._

## Deviations

_Filled during execution._

## Token actuals

Estimate and ratio use input (incl. cache writes) plus output. Cache reads are
recorded separately. See `docs/process/planning.md`.

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|

## Retrospective

_Required if any ratio exceeds 1.5. See `docs/process/token-retrospective.md`._
