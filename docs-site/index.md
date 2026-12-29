# paperfulpost developer documentation

[Placeholder: landing page copy, to be written by Rafael. Nothing on this page is approved text.]

This site is reference material: endpoints, parameters, error codes, examples and quickstart steps. Every reference page is generated from the API's own route definitions.

- [Quickstart](/quickstart)
- [Conventions: authentication, versions, idempotency, pagination, uploads](/guides/conventions)
- [Webhooks](/guides/webhooks)
- [SDKs](/guides/sdks)
- [CLI](/guides/cli)
- [MCP server](/guides/mcp)
- [API reference](/reference/signature-requests)
- [Errors](/errors)

Agents: [llms.txt](/llms.txt) lists every page, and every page has a `.md` twin at the same path.

## For agents

Install an SDK:

```sh
npm install paperfulpost   # TypeScript SDK and CLI, Node 22 or later
pip install paperfulpost   # Python 3.11 or later
cargo add paperfulpost     # Rust
```

Or add the MCP server, `npx -y paperfulpost-mcp@0.1.0`: see [MCP server](/guides/mcp).

Set `PAPERFUL_KEY` to a test key (`pfp_test_...`). Keys come from the paperfulpost dashboard at app.paperfulpost.com. Hosted test keys arrive with launch.

Create a signature request:

```bash
curl "${PAPERFUL_API_URL:-https://api.paperfulpost.com}/v1/signature_requests" -H "Authorization: Bearer $PAPERFUL_KEY" \
  -H "Idempotency-Key: $(uuidgen)" \
  -F file=@agreement.pdf \
  -F "signer[name]=Example Holdings Test Co"
```

Give the response's `signer_url` (shown once) to the person who signs, and follow the request with `GET /v1/signature_requests/{id}`.
