# Approved processors of personal data

Decisions 14 and 15 of plan 0006 (docs/plans/0001-paperfulpost/plan.md) govern what may be added here. A row is added only with Rafael's approval, cited in the Approval column.

| Processor | Purpose | Data classes | Region | Plan | Approval | DPA in place | SOC2 report on file |
|---|---|---|---|---|---|---|---|
| Cloudflare (Workers, static assets, R2, Email Service, Queues, Turnstile, rate limiting) | Serving the marketing site, docs and API; request logs; file storage; email; queues; bot checks | public, confidential, restricted | Global edge; R2 US jurisdiction (decision 20) | 0006 decision 14; 0003 | Rafael, 2026-12-18 04:38 UTC, marketing site thread: "Porkbun, yes" (answering "Approve Cloudflare as a data processor") | Not yet; required before real data | Not yet; required before real data |
