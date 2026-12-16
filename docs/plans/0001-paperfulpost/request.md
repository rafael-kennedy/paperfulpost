# Request for plan 0006

## Rafael, project thread, 2026-12-15 18:58 UTC

> Ok I realized what's maybe the key thing here is the mail based human verification. That's something others will want. That's a new piece for us to build. Currently titled paperfulpost.com. here's a briefing:
>
> **paperfulpost: working summary**
>
> **What it is**
>
> An API that returns a physically signed, wet-ink document held by a third party. The caller makes one request and receives webhooks. A human does the printing, signing and mailing, and the system turns that into a predictable, machine-readable result.
>
> **Why it matters now**
>
> AI agents can now click, type, upload, pass CAPTCHAs and complete e-sign flows. A mailed ink signature needs paper, a pen, a stamp and a trip to a mailbox. That gives human verification a physical anchor that no software-only agent can complete. It adds useful friction against rogue agents and against agents designed to defeat verification.
>
> Postmarks and USPS barcode scans also show that the piece entered the US postal system. Coverage starts in the US, with international mail to follow.
>
> **How it works**
>
> 1. **Create.** The caller sends `POST /requests` with the document, the signer's details, the service options and a callback URL. Every page is stamped with a QR code carrying a unique request ID.
> 2. **Deliver.** By default, the signer gets an email link, prints the document, signs in ink, and mails it to a paperfulpost receiving address. Optionally, paperfulpost mails the printed document to the signer, with or without a self-addressed stamped envelope (SASE).
> 3. **Receive.** A virtual mailbox (once at scale, currently a single uspo box with staff opening mail) opens and scans the envelope and its contents, then fires a webhook.
> 4. **Match and verify.** paperfulpost decodes the QR codes, matches pages to the request, and confirms that every page is present and every signature block is filled.
> 5. **Attest (optional).** A person examines the physical page and attests that it was signed in ink by hand, not printed by a machine.
> 6. **Report.** The caller gets webhooks (`created`, `mailed`, `received`, `verified`, `attested`) and can poll `GET /requests/{id}`. Each completed request includes the scan, the postal origin data and a custody record.
> 7. **Hold or destroy.** The original is held for a chosen period or securely destroyed, as the caller instructs.
>
> **What the caller receives**
>
> - Confirmation that a physical document bearing this request's ID was signed and mailed from within the US postal system.
> - A scan and a timestamped chain of custody from an independent third party.
> - Optionally, a human attestation that the signature is real wet ink.
> - Optionally, a retained original, available for handwriting examination or legal use.
>
> **Pricing**
>
> The base price covers creating the request, receiving the return, scanning it, matching it and sending webhooks. Optional add-ons are priced separately:
>
> - **Original handling:** holding the original for a set term, with longer terms costing more, or certified destruction.
> - **Human signature verification:** a person physically inspects the paper and attests that it was signed in ink, not machine-printed.
> - **Outbound mail:** paperfulpost prints and mails the document to the signer, either without a return envelope or with a SASE.

## Coordinator brief, same thread, 2026-12-15 18:58 UTC (a Claude session, recorded as context)

> Rafael has decided the mail-based human verification is the key piece and
> wants it built as its own thing others can use, working title paperfulpost
> (paperfulpost.com). [...] produce a detailed technical plan from the
> briefing and bring him the decisions. Do not start implementation until he
> approves the plan. [...] the repo already has a mail-in free tier plan
> (docs/plans/0005-mail-in-free-tier on branch claude/project-thread-5rsd95,
> PR 5), including intake-options.md [...] paperfulpost generalizes that flow
> into an API, so reuse its findings [...] Say how the two relate: likely
> OnlyHuman's mail-in tier becomes the first customer of paperfulpost, but
> that is my inference, not something he said.
>
> Decisions I'd expect him to want a say in [...]: whether paperfulpost lives
> in the onlyhuman repo or its own repo and deployment; the API and webhook
> shape; how the manual steps (opening, scanning, attestation) are modeled
> while it is one PO box with staff; what postal origin data is actually
> obtainable from USPS (verify with current sources, don't assume); custody
> records and retention or destruction; outbound mail and SASE vendors; and
> what the thinnest first version is. Flag anything in the briefing that
> looks unachievable or legally sensitive.
