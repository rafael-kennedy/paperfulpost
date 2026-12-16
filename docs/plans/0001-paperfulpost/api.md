# paperfulpost API design

Approved by Rafael in chat, 2026-12-15 23:35 UTC ("API design looks good."). Part of [plan 0006](plan.md); this file wins over plan.md on the public API.

The API should feel like Stripe's: one call to start, one webhook to finish, and objects you can guess without reading docs.

## Hello world

The target: a developer gets a wet-ink signature with one create call and one webhook handler, and test mode finishes the whole flow in seconds.

```typescript
import Paperful from "paperful";
const pf = new Paperful(process.env.PAPERFUL_KEY); // pfp_test_... or pfp_live_...

const sr = await pf.signatureRequests.create({
  file: fs.createReadStream("offer.pdf"),   // or file: "file_9xK..." from pf.files.create
  signer: { name: "Ada Lovelace", address: { line1: "12 Elm St", city: "Berea", state: "KY", postal_code: "40403" } },
  metadata: { caller_ref: "offer-4411" },
});
// sr.id = "sr_2Mq...", sr.status = "awaiting_signer", sr.price = { total: 315, currency: "usd", lines: [...] }
```

```typescript
app.post("/webhooks/paperful", async (req, res) => {
  const event = pf.webhooks.verify(req.rawBody, req.headers); // throws on bad signature
  if (event.type === "signature_request.completed") {
    const sr = event.data.object;          // snapshot, no personal data
    await markSigned(sr.metadata.caller_ref, sr.result);
  }
  res.sendStatus(200);
});
```

The same flow with curl, no SDK:

```bash
curl https://api.paperfulpost.com/v1/signature_requests \
  -u pfp_test_...: \
  -F file=@offer.pdf \
  -F "signer[name]=Ada Lovelace" -F "signer[address][line1]=12 Elm St" \
  -F "signer[address][city]=Berea" -F "signer[address][state]=KY" -F "signer[address][postal_code]=40403"
```

In test mode, `pf.testHelpers.signatureRequests.advance(sr.id, { to: "completed" })` fires every webhook in order. No mail moves and no money is charged.

## Where the plan 0006 API falls short

The revision 7 API is correct but reads like our internals. Eleven gaps against the APIs developers praise most, each with a proposed fix.

| Area | Plan 0006 today | Who does it best | Proposal |
| --- | --- | --- | --- |
| Resource name | `/v1/requests` (collides with HTTP "request") | Lob `/v1/letters`, Stripe `/v1/payment_intents` | `/v1/signature_requests` |
| IDs | UUIDs | Stripe `pi_`, Resend `re_` | Typed prefixes: `sr_`, `file_`, `evt_`, `we_`, `qt_` |
| Document upload | PDF inline in create only | Stripe Files, Lob accepts URL or file | `POST /v1/files`, plus multipart or URL inline in create |
| Signature placement | Signer page appended, no field control | Dropbox Sign text tags, DocuSign anchors | Text tags `{{sign}}`, anchor text, coordinates, or default appended page |
| Statuses | 10 internal states | Stripe PaymentIntent: 7 states, one `next_action` | 6 public states plus `status_detail` (section 3) |
| Webhook body | Event type plus request id | Stripe snapshot of the object | Rich or doorbell webhooks per endpoint, plus polling on the event log; static IPs as a paid add-on |
| Event log | None | Stripe `/v1/events`, Twilio debugger | `GET /v1/events` kept 30 days, replay from dashboard and CLI |
| Errors | Status code plus message | Stripe `type`, `code`, `param`, `doc_url` | Same shape, every code documented |
| Versioning | `/v1` path only | Stripe date versions pinned per account | `Paperful-Version: 2027-01-15` header, pinned at signup |
| Local dev | Test mode only | Stripe CLI `listen --forward-to` | CLI with `listen`, `trigger`, `logs tail` |
| Docs for agents | None | Resend and Stripe `llms.txt`, MCP servers | `llms.txt`, OpenAPI 3.1, MCP server |

What already matches the best: test and live keys with separate data, scoped idempotency keys, Standard Webhooks signing, quotes before create, and price lines on every response.

## Resources, objects and statuses

Six resources cover v1. Every object carries `id`, `object`, `livemode`, `created` (ISO 8601 UTC) and `metadata` (any JSON object up to 4 KB, returned with the object everywhere, including every webhook and poll result).

| Resource | Endpoints | Notes |
| --- | --- | --- |
| `signature_request` | create, retrieve, list, cancel, `extend_original`, `release_original`, `signer_link`, `delete_data` | The core object |
| `file` | create, retrieve | PDF up to 20 MB and 30 pages, kept until its request is closed |
| `quote` | create | Same body as a create; returns price lines, no side effects |
| `event` | retrieve, list | 30 days; the same object every webhook delivers |
| `webhook_endpoint` | create, retrieve, update, list, delete | Secret shown once; `enabled_events` filter |
| `balance` | retrieve | `available`, `refundable` and `settled` in cents; see plan.md Billing |

Actions are sub-resources with verbs, as Stripe does (`POST /v1/signature_requests/sr_.../cancel`). No PATCH on a signature request; only `metadata` changes, via `POST ./metadata`. Nothing else changes once mail is printed.

### The signature request object

```json
{
  "id": "sr_2MqT8wY4hFz",
  "object": "signature_request",
  "livemode": false,
  "status": "awaiting_signer",
  "status_detail": "delivered",
  "file": "file_9xKc2Lp",
  "signer": { "name_hmac": "b64...", "address_hmac": "b64..." },
  "options": { "branding": "standard", "delivery": "link", "attestation": false, "original": "destroy", "scan_retention_days": 30 },
  "tracking": { "outbound": { "carrier": "usps", "expected_delivery": "2027-01-21", "events": [] } },
  "price": {
    "currency": "usd",
    "total": 315,
    "lines": [
      { "code": "pages", "quantity": 3, "unit_amount": 50, "amount": 150, "state": "refundable", "settles_on": "first_return_received" },
      { "code": "outbound_letter", "amount": 125, "state": "settled", "settles_on": "lob_accepted" },
      { "code": "return_envelope", "amount": 40, "state": "settled", "settles_on": "lob_accepted" }
    ]
  },
  "result": null,
  "expires_at": "2027-03-15T00:00:00Z",
  "metadata": { "caller_ref": "offer-4411" }
}
```

Prices are integer cents with a currency, as Stripe does. The base is $0.50 a page with a $2.00 minimum, charged at create from the PDF's page count; postage lines follow. Line amounts above are examples until decision 12 sets the list. Personal data never comes back in plain text: name and address return as per-account HMACs so callers can match without us echoing PII.

### Public statuses

Ten internal states collapse to six public ones. `status` says whose move it is; `status_detail` gives the fine grain for anyone who wants it.

| Status | Whose move | `status_detail` values | Internal states |
| --- | --- | --- | --- |
| `awaiting_signer` | Signer | `printing`, `in_mail`, `delivered`, `return_in_mail` | mailing\_out, awaiting\_return |
| `processing` | Us | `received`, `checking`, `attesting` | received, verified |
| `requires_action` | Caller | `content_mismatch`, `undeliverable`, `unreadable` | needs\_attention |
| `completed` | Nobody | none | attested, attestation\_failed, closed |
| `canceled` | Nobody | `by_caller`, `by_staff` | canceled |
| `expired` | Nobody | none | expired |

`completed` always fills `result`, which says what happened, not just that it ended:

```json
"result": {
  "outcome": "signed",
  "received_at": "2027-02-02T15:04:00Z",
  "postmark": { "date": "2027-01-29", "zip3": "404" },
  "scan": "file_Rt8...",
  "receipt": "eyJhbGciOiJFZERTQSJ9...",
  "original": { "disposition": "destroy", "held_until": "2027-03-04" }
}
```

`outcome` is `signed`, `refused` (signer wrote refusal or returned it blank) or `rejected` (content check or attestation failed). A failed outcome is still `completed`: the job ended and the caller has an answer. That is how Stripe treats a declined payment on a finished PaymentIntent, and it keeps `failed` from meaning both "we broke" and "the signer said no".

## Webhooks, errors, idempotency, versioning, pagination

Each of these copies the Stripe convention unless there is a reason not to, because most developers already know it.

### Webhooks

Nineteen event types become nine. One event per public status change, plus `.updated` for every `status_detail` change, so a caller who wants only outcomes subscribes to `signature_request.completed` and nothing else.

| Event | Fires when |
| --- | --- |
| `signature_request.created` | Create succeeded and the price was charged |
| `signature_request.updated` | `status_detail` changed (printing, in mail, delivered, return in mail, received) |
| `signature_request.requires_action` | The caller must act; `status_detail` says why |
| `signature_request.completed` | `result` is filled, whatever the outcome |
| `signature_request.canceled` | Canceled by caller or staff, with refund lines |
| `signature_request.expired` | No return by `expires_at` |
| `original.disposed` | The paper was destroyed or shipped back |
| `balance.low` | Prepaid balance fell under the account's threshold |
| `account.suspended` | Staff suspended the account |

The body is an `event` object with `data.object` as a snapshot of the signature request at that moment, carrying HMACs and IDs but never plain-text personal data. Callers who want the freshest state GET it. Every event is stored and listable at `/v1/events` for 30 days. Delivery retries with backoff for 3 days; the dashboard and CLI resend any event. Signing follows Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`), so any Standard Webhooks library verifies it without our SDK.

### Three ways to hear about changes

All three ship in v1. Each webhook endpoint picks its payload style; polling needs no setup.

| Style | What the caller gets | Best for |
| --- | --- | --- |
| Rich webhook (default) | The event with a full snapshot of the signature request, no plain-text personal data | Most callers: one handler, no follow-up call |
| Doorbell webhook | `{ "type", "id", "object_id", "created", "metadata" }` and nothing else; the caller GETs the object if it needs more | Strict networks or compliance teams that want no data in inbound posts; stays valid across API versions |
| Polling | `GET /v1/events?starting_after=evt_...` returns every event since the last one seen, in order; `GET /v1/signature_requests?updated[gte]=...` for state | Callers who cannot accept inbound traffic at all, batch jobs, and recovery after an outage |

The event log behind polling is the same one webhooks deliver from, so a caller can mix styles or switch without missing anything. Polling has a rate limit of 10 requests per second per account; the docs suggest every 30 seconds or slower.

**Static IPs.** Webhooks normally come from Cloudflare's shared address ranges, which we publish. Callers who must allowlist fixed addresses can buy static egress as an add-on: deliveries for that account go out through a small fixed-IP relay. Cloudflare Workers have no static egress below their Enterprise plan, so the relay is one small server that runs only once the first customer buys the add-on. Until then it costs nothing.

### Errors

```json
{
  "error": {
    "type": "invalid_request_error",
    "code": "address_undeliverable",
    "message": "USPS cannot deliver to signer.address. Check line1 and postal_code.",
    "param": "signer.address.line1",
    "doc_url": "https://paperfulpost.com/docs/errors#address_undeliverable",
    "request_id": "req_7Hd..."
  }
}
```

Four `type` values: `invalid_request_error` (400, 404, 409), `authentication_error` (401, 403), `balance_error` (402, top up), `api_error` (500, safe to retry). Every `code` has a docs anchor. Messages say what to change, not just what went wrong. Every response carries `Request-Id`.

### Idempotency

`Idempotency-Key` is optional on the wire and always set by the SDKs, which generate one per call and reuse it on retry. Keys last 24 hours, scoped to account and mode. A replay with a different body returns `409 idempotency_key_reused`. The tradeoff: making it mandatory would block duplicate mail for curl users too, but it adds a step to the first call, which is where ergonomics matter most. Create already costs money, so the docs show the header in every curl example.

### Versioning

The path stays `/v1`. Behaviour is pinned by a dated version, `Paperful-Version: 2027-01-15`, set on the account at signup and overridable per call. Breaking changes ship as a new date with a changelog entry and an upgrade button in the dashboard. Additive changes (new fields, new events) need no new date, and the docs say clients must ignore unknown fields.

### Pagination

Cursor based: `limit` (1 to 100, default 10), `starting_after`, `ending_before`. Lists return `{ "object": "list", "data": [...], "has_more": true }`. The SDKs auto-paginate with `for await (const sr of pf.signatureRequests.list())`. Filters: `status`, `created[gte]`, `created[lte]`, `metadata[caller_ref]`.

## SDKs, docs, CLI and test mode

One OpenAPI 3.1 spec is the source of truth: the API's request validation, the docs, the SDKs and the MCP server all generate from it, so they cannot drift.

| Tool | v1 scope | Why |
| --- | --- | --- |
| TypeScript SDK | Typed client, auto-pagination, retries with idempotency, `webhooks.verify`, test helpers | Our stack, and most of the likely first callers |
| Python SDK | Same surface, generated | Second-largest API audience; cheap once the spec exists |
| Other languages | Not in v1 | Curl and the spec cover them |
| CLI | `login`, `listen --forward-to`, `trigger <event>`, `logs tail`, `events resend` | Webhook work without a public URL is the top pain in every webhook API |
| Docs site | Three-column reference with curl, TypeScript and Python per endpoint; a quickstart under 5 minutes | The Stripe layout developers expect |
| Agent docs | `llms.txt`, a markdown copy of every page, an MCP server exposing quote, create, retrieve | Agents are a real audience for this product; they need to hand off to a human signer |
| Dashboard | Request list, event log with resend, webhook endpoint setup, API keys, balance | Debugging without code |

### Test mode

Test keys (`pfp_test_...`) see only test data and never print, mail or charge. Test mode is complete, not a stub:

- Every status and outcome is reachable with `POST /v1/test_helpers/signature_requests/{id}/advance` and a target such as `completed` with `outcome: "refused"`.
- Magic signer addresses trigger errors on create, as Stripe's test cards do: `postal_code: "00000"` returns `address_undeliverable`.
- Test receipts are signed with a published test key so verification code runs end to end.
- The CLI's `trigger signature_request.completed` creates a test request and advances it in one command.

The `simulate` endpoint in plan 0006 becomes `test_helpers`, the name Stripe uses, which tells a reader at a glance it is test-only.

## Decisions

All eight were approved as recommended, with A3 widened by Rafael to rich, doorbell and polling.

| # | Choice | Recommended | Alternative | Tradeoff |
| --- | --- | --- | --- | --- |
| A1 | Resource name | `signature_requests` | `letters` (Lob), `requests` | Names the outcome the caller buys. Longer to type, but SDKs hide it |
| A2 | Status model | 6 public states plus `status_detail` and `result` | Expose all 10 internal states | Fewer states means simpler caller code; detail is still there for those who want it |
| A3 | Webhook body | Rich, doorbell and polling all in v1, rich by default; static IPs as a paid add-on | One style only | Decided by Rafael. About 40k tokens over rich alone, since all three read one event log |
| A4 | Signature placement | Text tags, anchors, coordinates, default appended page | Appended page only | Placement lets callers sign their own forms in place. Costs about 0.15M tokens and a staff check that tags were found |
| A5 | File upload | `POST /v1/files` plus inline multipart or URL in create | Inline only | Files allow reuse and large uploads. Inline alone is one fewer concept |
| A6 | Idempotency | Optional on the wire, always set by SDKs | Required on create | Optional keeps the first curl call short. Required makes duplicate mail impossible even for careless callers |
| A7 | Versioning | `/v1` plus dated header pinned per account | Path versions only (`/v2`) | Dated versions let us fix mistakes without a big-bang v2. Costs a version layer in the API code |
| A8 | Tooling scope | TypeScript and Python SDKs, CLI, MCP server, `llms.txt` | TypeScript SDK only | Full set costs about 0.6M more tokens. The CLI and MCP server are the parts developers and agents notice first |

The token cost of the recommended set is about 0.9M on top of plan 0006's 3.93M, mostly the Python SDK, the CLI and placement. Once these are settled, revision 8 of the plan carries them, including the per-page price ($0.50 a page, $2.00 minimum) in the price list.
