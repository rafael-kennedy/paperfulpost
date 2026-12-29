# MCP server

`paperfulpost-mcp` is an MCP server on stdio for agents that need to hand a document to a human signer and follow it. It works with test keys only, and can create one.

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

In Claude Code:

```bash
claude mcp add paperfulpost \
  -e PAPERFUL_MCP_FILES_DIR=/path/to/pdfs-for-the-agent \
  -- npx -y paperfulpost-mcp@0.1.0
```

To use a local stack, also set `PAPERFUL_API_URL=http://localhost:8787`.

## Getting a key

Ask your agent for a paperfulpost key. It gives you a link. Open it, sign in or sign up, and approve the key. The link works once, for 30 minutes.

The agent then gets the key, so it can set `PAPERFUL_KEY` in your project. The server saves the key to `~/.config/paperful/config.json`, the file `paperfulpost login` uses, and uses it from then on.

If you already have a key, set `PAPERFUL_KEY` in the server's `env`. It takes precedence over the saved key. You can see and revoke every key in the [dashboard](https://app.paperfulpost.com/keys). If you approved a key by mistake, also remove any [webhook endpoint](https://app.paperfulpost.com/webhooks) you did not add.

## Tools

| Tool | Input | Output |
| --- | --- | --- |
| `create_api_key` | `name`, shown to you in the dashboard | `approval_url`, to give to the person, and the key's last four characters |
| `get_api_key` | None | The key once approved, or `pending` after 40 seconds |
| `create_quote` | `signer`, and `file`, `file_path` or `page_count`; optional `delivery`, `branding` | The quote with price lines. Charges nothing. |
| `create_signature_request` | `signer`, and `file` (a `file_` ID or `https` URL) or `file_path`; optional `delivery`, `branding`, `metadata` | The request, with `signer_url` and `pdf_url` once. Give `signer_url` to the person. |
| `get_signature_request` | `id` | Status, `status_detail`, price and, when completed, the `result`. |

API refusals come back as tool errors with the error `code`, `param` and documentation link.

## What `file_path` can read

The model chooses `file_path`, and text the model has read (a web page, an email, a document) can steer that choice. The server therefore reads only:

- files inside one directory, `PAPERFUL_MCP_FILES_DIR`. A relative `file_path` is resolved against it. The path is resolved with `realpath` first, so `..` and symbolic links that lead out of the directory are refused;
- regular files: directories, devices, FIFOs and sockets are refused;
- files with one hard link: a second link could be a name outside the directory;
- files of at most 100 MB whose first bytes are `%PDF-`.

`file_path` is off until `PAPERFUL_MCP_FILES_DIR` is set. There is no default: desktop MCP clients start servers in `/` or the home directory. With it unset, every `file_path` is a tool error that names the variable; the server still starts, and `file` (a `file_` ID or `https` URL), `page_count` and `get_signature_request` work as usual. A directory that is a filesystem root, the home directory or a folder that holds it (or a link to one of these) is refused the same way.

A refused path, or a missing file, is a tool error and nothing is sent to the API. An accepted file is streamed to the API from the handle that was checked, and only as many bytes as it had when it was checked.

After opening a file, the server checks where the open handle is, not only where the path pointed: on Linux the handle must be inside the directory. On macOS and Windows there is no such check, so `file_path` must name a file directly in the directory, not in a folder inside it.

Set `PAPERFUL_MCP_FILES_DIR` to a directory that holds only the PDFs the agent should send. Any PDF in it can be uploaded to your account if the model is told to. The directory and its parent folders must not be writable by processes you do not trust: a process that can write there can put any file it can read in front of the server.

## What the results contain

`create_signature_request` returns `signer_url` and `pdf_url`. Each is a bearer link: whoever has it can open the signer page or the PDF. The links enter the model's context and can be passed on through any other tool the agent has. In test mode nothing is mailed or charged.
