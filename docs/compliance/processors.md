# Approved processors of personal data

Every third party that receives personal data, one row each. Decisions 14
and 15 of plan 0006 (docs/plans/0001-paperfulpost/plan.md) govern what may
be added here. A row is added only with Rafael's approval, cited in the
Approval column.

The last two columns are records. Neither blocks launch; a vendor's data
processing terms are accepted when its terms require a separate step.

| Processor | Purpose | Data classes | Region | Plan | Approval | DPA in place | SOC 2 report on file |
|---|---|---|---|---|---|---|---|
| Cloudflare (Workers, R2, KV, Queues, Hyperdrive, Access, Email Service, rate limiting, Turnstile) | Compute, document storage, queues, database connection pooling, staff sign-in gate, transactional email, bot checks | confidential, restricted | Global edge; R2 location hint `enam` (eastern North America) | 0007, 0008 | Rafael, 2026-12-29 17:39 UTC, decision page: "Approve all five" | Vendor's standard terms | Not collected |
| Neon | Primary Postgres database | confidential, restricted | AWS US East (N. Virginia) | 0007 | Rafael, 2026-12-29 17:39 UTC, decision page: "Approve all five" | Vendor's standard terms | Not collected |
| GitHub | Staff sign-in identity provider only (staff usernames and emails) | confidential | US | 0007 | Rafael, 2026-12-29 17:39 UTC, decision page: "Approve all five" | Vendor's standard terms | Not collected |
| Stripe | Payments: Checkout, refunds, disputes. Sees payers' names, emails and cards | confidential, restricted | US | 0008 | Rafael, 2026-12-29 17:39 UTC, decision page: "Approve all five" | Vendor's standard terms | Not collected |
| Lob | Printing and mailing outbound letters. Sees signer names, addresses and documents, and keeps them 90 days, which `delete_data` does not reach | confidential, restricted | US | 0008 | Rafael, 2026-12-29 17:39 UTC, decision page: "Approve all five" | Vendor's standard terms | Not collected |
