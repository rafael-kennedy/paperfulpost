# paperfulpost developer documentation

paperfulpost is an API whose result arrives in an envelope. You send a PDF. A person prints it, signs it in ink and mails it back. We open the envelope, scan the pages, match them to your request and send you a webhook.

An agent can now finish anything that happens on a screen, e-signing included. A mailed signature takes paper, a pen, a stamp and a trip to a mailbox. Put that step wherever your product should take a person a few minutes by hand: a page with every job application, a sign-off before an agent continues.

## Finish a request in three calls

Mail takes days. Test mode takes a minute. Test keys (`pfp_test_...`) never print, mail or charge, and one call stands in for the mailbox.

Get a test key from the dashboard at [app.paperfulpost.com](https://app.paperfulpost.com) or from the MCP server.

```bash
export PAPERFUL_KEY=pfp_test_...
```

**1. Create the request.** The only input is the PDF.

```bash
curl https://api.paperfulpost.com/v1/signature_requests \
  -H "Authorization: Bearer $PAPERFUL_KEY" \
  -F file=@agreement.pdf
```

The response has the request `id` (`sr_...`), `status: "awaiting_signer"` and a `signer_url`. The signer prints from `signer_url`. It is shown once, so pass it on. Put `{{sign}}` in the PDF where the signature goes, or leave it out and a signature page is appended.

**2. Mail it back, in test mode.**

```bash
export REQUEST_ID=sr_...

curl -X POST https://api.paperfulpost.com/v1/test_helpers/signature_requests/$REQUEST_ID/advance \
  -H "Authorization: Bearer $PAPERFUL_KEY" \
  -H "Content-Type: application/json" \
  -d '{"status":"completed","outcome":"signed"}'
```

This fires the same events a real envelope does. Swap `signed` for `refused` or `rejected` to build those branches too.

**3. Read the result.**

```bash
curl https://api.paperfulpost.com/v1/signature_requests/$REQUEST_ID \
  -H "Authorization: Bearer $PAPERFUL_KEY"
```

`status` is `completed`, and `result` holds the `outcome` and the `scan`. In your integration the `signature_request.completed` webhook delivers the same object.

The [quickstart](/quickstart) does this with each SDK and adds webhooks.

## Install

```sh
npm install paperfulpost   # TypeScript SDK and CLI, Node 22 or later
pip install paperfulpost   # Python 3.11 or later
cargo add paperfulpost     # Rust
```

The [CLI](/guides/cli) forwards webhooks to a handler on your machine and fires test events.

The [MCP server](/guides/mcp), `npx -y paperfulpost-mcp@0.1.0`, gives an agent tools to quote, create and follow a request.

## For agents

- [llms.txt](/llms.txt) lists every page, and every page has a `.md` twin at the same path.
- `POST /v1/quotes` prices a request before you create it.
- Every error has a `code`, a `param` and a `doc_url`. See [errors](/errors).
- Test mode allows 50 new requests per account per UTC day.

## Contents

- [Quickstart](/quickstart)
- [Conventions: authentication, versions, idempotency, pagination, uploads](/guides/conventions)
- [Webhooks](/guides/webhooks)
- [SDKs](/guides/sdks)
- [CLI](/guides/cli)
- [MCP server](/guides/mcp)
- [API reference](/reference/signature-requests)
- [Errors](/errors)
