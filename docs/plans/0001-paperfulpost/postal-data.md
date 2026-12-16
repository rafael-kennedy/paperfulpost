# What the mail can prove (plan 0006 research)

Research done 2026-12-15 for the briefing's claim that "postmarks and USPS
barcode scans also show that the piece entered the US postal system." The
claim holds, with limits on what "origin" means. Sources at the end. Where a
USPS page did not state a fact, this note says so and marks it to confirm.

## Short answer

USPS can tell us, at best, **which mail processing plant first handled the
piece and when**. A plant serves a region, often several counties. Nothing
from USPS tells us the mailbox, the street, or who dropped the piece in.
The return address on the envelope is whatever the sender wrote.

## Sources of postal data, best first

### 1. IMb scans through Informed Visibility (IV-MTR)

An Intelligent Mail barcode (IMb) is the row of tall and short bars on
business mail. It encodes a Mailer ID (ours, issued by USPS) and a serial
number we choose. If every return piece carries an IMb whose serial maps to
one request, each time a USPS sorting machine reads it, USPS records a scan
event. Informed Visibility Mail Tracking & Reporting (IV-MTR) gives those
events to the Mailer ID owner.

- **What we get:** per scan, an operation code (what the machine was doing),
  the facility ZIP code, and a time. Confirmed on the IV-MTR page: operation
  codes, facility scan ZIP codes and logical delivery events. Exact field
  list: in the IV-MTR Data Dictionary, not yet read. **Confirm.**
- **The origin signal** is the first scan: the originating plant, on the
  day the piece entered the mailstream.
- **Access:** a Business Customer Gateway (BCG) account with the IV-MTR
  service added, and a Mailer ID. Delivery by API, data feeds, SFTP, or the
  web app. The pages read do not state a price. IV-MTR has long been offered
  without charge; **confirm at enrollment.**
- **Reply mail is supported in some form.** A September 2026 IV-MTR release
  note mentions IMb validation for "piece and/or reply mail API" requests,
  and USPS markets IV-MTR to election offices for tracking ballots on the
  way back. The IV-MTR API FAQ says the single-piece query does **not**
  return data for Business Reply Mail service types, so a reply design should
  use Courtesy Reply Mail (sender pays the stamp) with our IMb, not BRM.
- **Limits:**
  - Only pieces the machines can read. A home-printed barcode that is faint,
    skewed, hidden behind a fold, or on an envelope that goes to manual
    handling produces no scan. Treat IMb data as a bonus signal on some
    pieces, never as a requirement for `verified`.
  - Some events are "assumed" or "logical" (inferred from a container scan or
    a carrier's GPS), not physical reads. We must store the event type and
    only call physical machine reads "scans".
  - Letters, not flats. A full-size envelope with unfolded pages is a flat
    and scans less reliably. Instructions should ask for a #10 envelope with
    pages folded in thirds.
  - Uniqueness: a serial must not repeat within 45 days under IMb rules for
    the same Mailer ID. A 6-digit Mailer ID leaves a 9-digit serial, which
    is far more than enough.

### 2. The postmark

Stamped mail gets a cancellation printed at the originating plant. It
usually shows the date and the plant's name or 3-digit ZIP.

- **What we get:** whatever is legible on the envelope scan. Staff key it in
  v1; the envelope image is kept as the evidence.
- **Limits:** cancellation is not guaranteed. Pieces are missed, smeared, or
  hand-cancelled. Metered and PC Postage pieces carry the mailer's date, not
  the plant's. A postmark shows the plant region, not the mailbox.

### 3. The kind of postage

Not USPS data, but visible on every envelope and a useful signal for the
briefing's threat model:

| Postage on the envelope | What it suggests |
|---|---|
| Adhesive stamp, cancelled | A person bought a stamp and used a collection box or counter. The expected case |
| PC Postage indicia (Stamps.com, Click-N-Ship label) | Printed by software from an account. Can be human; also what an automated service would use |
| Permit imprint or meter | A business mailing house. A print-and-mail API (Lob and similar) mails this way |
| Our own reply indicia | Only if we ever pay return postage; see plan decision on SASE |

Staff record the postage kind at intake. A permit imprint on a return
envelope is strong evidence the "signer" used a mailing house.

### 4. Informed Delivery

USPS emails the addressee greyscale images of the fronts of incoming letters.
It tells us what is coming to our box, not where it came from. The FAQ page
did not load during research, so PO box eligibility is **unconfirmed**. Not
used in this plan.

### 5. Tracked services the signer buys

Certified Mail or Priority Mail give an acceptance scan at a named Post
Office. That is the most precise origin USPS sells, but the signer pays
(Certified Mail is several dollars on top of postage) and it defeats the
"just a stamp" simplicity. A later option: the caller can require it, and
the signer enters the tracking number on the signer page.

## What the mail cannot prove

- **Who signed.** The piece proves a physical document bearing this
  request's ID went through US mail. It does not prove the named signer
  touched it. Anyone holding the printed page can sign and mail it.
- **That no software was involved.** See the threat section in the plan:
  print-and-mail APIs and robot handwriting APIs exist and can be driven by
  an agent. The mail raises cost, time and traceability; it does not make
  automation impossible.
- **The exact sending location.** Plant-level only, from either source.

## Sources

- [IV-MTR on PostalPro](https://postalpro.usps.com/InformedVisibility):
  scan data, BCG requirement, delivery methods, September 2026 reply mail
  release note.
- [IV-MTR API FAQ v3.0](https://postalpro.usps.com/mnt/glusterfs/2024-05/FAQ_IV-MTR_API_v3.0_0.pdf):
  single-piece query excludes BRM service type IDs; assumed and logical
  events.
- [IMb Tracing fact sheet (election mail)](https://about.usps.com/election-mail/imb-tracing-fact-sheet.pdf):
  return-mail visibility, assumed handling events, logical delivery events.
- [DMM 505 Return Services](https://pe.usps.com/text/DMM300/505.htm):
  BRM permit and annual fees, QBRM, Courtesy Reply Mail (sender affixes
  postage).
- [SnailWorks white paper on IV](https://snailworks.com/Ext/docs/SnailWorks_WhitePaper_Informed_Visibility.pdf):
  about three scans per letter; assumed events may fall short as proof of
  mailing.
