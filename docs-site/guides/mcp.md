# MCP server

`@paperful/mcp` is an MCP server on stdio for agents that need to hand a document to a human signer and follow it. It takes a test key only.

```json
{
  "mcpServers": {
    "paperful": {
      "command": "node",
      "args": ["packages/paperful-mcp/dist/mcp-main.js"],
      "env": {
        "PAPERFUL_KEY": "pfp_test_...",
        "PAPERFUL_API_URL": "http://localhost:8787",
        "PAPERFUL_MCP_FILES_DIR": "/path/to/pdfs-for-the-agent"
      }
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

API refusals come back as tool errors with the error `code`, `param` and documentation link.

## What `file_path` can read

The model chooses `file_path`, and text the model has read (a web page, an email, a document) can steer that choice. The server therefore reads only:

- files inside one directory: `PAPERFUL_MCP_FILES_DIR`, or the directory the server was started in when it is unset. A relative `file_path` is resolved against it. The path is resolved with `realpath` first, so `..` and symbolic links that lead out of the directory are refused;
- regular files: directories, devices, FIFOs and sockets are refused;
- files of at most 100 MB whose first bytes are `%PDF-`.

A refused path, or a missing file, is a tool error and nothing is sent to the API. An accepted file is streamed to the API from the handle that was checked.

Set `PAPERFUL_MCP_FILES_DIR` to a directory that holds only the PDFs the agent should send. Any PDF in it can be uploaded to your account if the model is told to.

## What the results contain

`create_signature_request` returns `signer_url` and `pdf_url`. Each is a bearer link: whoever has it can open the signer page or the PDF. The links enter the model's context and can be passed on through any other tool the agent has. In test mode nothing is mailed or charged.
