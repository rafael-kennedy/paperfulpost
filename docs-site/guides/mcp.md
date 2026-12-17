# MCP server

`@paperful/mcp` is an MCP server on stdio for agents that need to hand a document to a human signer and follow it. It takes a test key only.

```json
{
  "mcpServers": {
    "paperful": {
      "command": "node",
      "args": ["packages/paperful-mcp/dist/mcp-main.js"],
      "env": { "PAPERFUL_KEY": "pfp_test_...", "PAPERFUL_API_URL": "http://localhost:8787" }
    }
  }
}
```

Build it first with `pnpm --filter paperful build && pnpm --filter @paperful/mcp build`.

| Tool | Input | Output |
| --- | --- | --- |
| `create_quote` | `signer`, and `file`, `file_path` or `page_count`; optional `delivery`, `branding` | The quote with price lines. Charges nothing. |
| `create_signature_request` | `signer`, and `file` (a `file_` ID or `https` URL) or `file_path`; optional `delivery`, `branding`, `metadata` | The request, with `signer_url` and `pdf_url` once. Give `signer_url` to the person. |
| `get_signature_request` | `id` | Status, `status_detail`, price and, when completed, the `result`. |

`file_path` is a PDF on the machine running the server, streamed from disk. API refusals come back as tool errors with the error `code`, `param` and documentation link.
