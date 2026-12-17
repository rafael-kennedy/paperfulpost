# paperfulpost

Agents: read `AGENTS.md` first.

## Local development

```sh
pnpm install --frozen-lockfile
pnpm setup:local   # local database, roles and .dev.vars
pnpm db:seed       # developer account; its test key is in tmp/local-seed.json
pnpm dev           # API 8787, dev intake 8788, files 8789, webhook receiver 8790
```

## The prototype loop (plan 0002, unit 5p)

Everything here is local and test mode only; the dev intake Worker never
deploys.

1. Create a test request with `POST http://localhost:8787/v1/signature_requests`
   and the seed's test key. A `delivery: mail` request goes to the fake mail
   provider; its letter is listed at `http://localhost:8788/dev/intake`.
2. Download the stamped PDF from the request's `pdf_url` or signer page.
3. `pnpm simulate:scan stamped.pdf scan.pdf sr_... [seed]` prints, signs and
   scans it (Playwright's Chromium; set `PLAYWRIGHT_CHROMIUM_PATH` if needed).
4. Open `http://localhost:8788/dev/intake`, upload `scan.pdf`, and accept.
   Webhooks arrive at `http://localhost:8790/received`.

`pnpm test:e2e` runs the same loop (`e2e/prototype-loop.e2e.ts`).

## Developer tools (plan 0002, unit 16)

Not published to any registry; run from this checkout.

| Tool | Where | Try it |
|---|---|---|
| OpenAPI 3.1 | `openapi.json`, emitted from the routes | `pnpm openapi:emit` |
| TypeScript SDK and CLI, package `paperful` | `packages/paperful/` | `pnpm sdks:generate` rewrites its types; `node --experimental-strip-types --no-warnings packages/paperful/src/cli-main.ts --help` |
| Python SDK, package `paperful` | `packages/python/` (uv) | `pnpm test:python` |
| MCP server, package `@paperful/mcp` | `packages/paperful-mcp/` | `pnpm --filter paperful build && pnpm --filter @paperful/mcp build`, then run `dist/mcp-main.js` with `PAPERFUL_KEY` set |
| Docs site | `docs-site/` | `pnpm docs:build` (writes `dist-docs/`), `pnpm docs:dev` |

With `pnpm dev` running, `PAPERFUL_KEY=$(node -p "require('./tmp/local-seed.json').testKey") PAPERFUL_API_URL=http://localhost:8787` points the CLI and SDKs at the local stack. The quickstart in `docs-site/quickstart.md` walks through it.

## Manual path

To print, sign by hand and scan or photograph a test PDF, run the stack with
`pnpm manual` instead of `pnpm dev`. Its local R2 and KV state is kept in
`.wrangler/manual/`, and its requests in a database of its own,
`paperfulpost_manual`, apart from the state and database agents use. Each
start sets that database up and seeds it afresh, and prints its test API
key. Run `pnpm manual:wipe` when done, and always before any agent session in
this checkout: it deletes `.wrangler/manual/` and drops the manual database.
