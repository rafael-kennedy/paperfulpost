# paperfulpost-mcp

An MCP server (stdio) that lets an agent ask a person to sign a PDF on paper and follow the request. It works with test keys only: nothing is printed, mailed or charged.

```json
{
  "mcpServers": {
    "paperfulpost": {
      "command": "npx",
      "args": ["-y", "paperfulpost-mcp@0.1.0"],
      "env": {
        "PAPERFUL_MCP_FILES_DIR": "/path/to/pdfs-for-the-agent"
      }
    }
  }
}
```

You don't need a key to start. The agent asks for one with `create_api_key` and gives you a link to approve in the browser. The server saves the key to `~/.config/paperful/config.json` and uses it from then on. To use a key you already have, set `PAPERFUL_KEY` in `env`.

| Tool | What it does |
| --- | --- |
| `create_api_key` | Asks for a test key and returns the link to approve it. |
| `get_api_key` | Waits for the approval, then returns the key. |
| `create_quote` | Prices a request. Charges nothing. |
| `create_signature_request` | Creates a request and returns `signer_url` to give to the person. |
| `get_signature_request` | Status and, when completed, the result. |

## Files and links

`file_path` reads only PDFs inside `PAPERFUL_MCP_FILES_DIR`, and is off when that is unset. Point it at a directory that holds only the PDFs the agent should send, and that untrusted processes cannot write to: any PDF in it can be uploaded if the model is told to.

`signer_url` and `pdf_url` are bearer links: whoever has one can open the signer page or the PDF. They enter the model's context.

`PAPERFUL_API_URL` points the server at another API, such as a local stack.

## Docs

Full documentation: https://app.paperfulpost.com/docs (for agents: https://app.paperfulpost.com/docs/llms.txt).

## License

MIT
