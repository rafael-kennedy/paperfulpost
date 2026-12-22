# CLI

`paperfulpost` ships in the `paperfulpost` package, which is not published yet. Run it from the repository root with `pnpm -s paperfulpost COMMAND` (the same as `node packages/paperful/src/cli-main.ts COMMAND`). It works with test keys only.

| Command | What it does |
| --- | --- |
| `paperfulpost login [--key pfp_test_...] [--api-url URL]` | Checks the key with one call, then stores it in `~/.config/paperful/config.json` (mode 0600). With no `--key` it asks, without echo. A key given as a plain argument is refused and not printed. |
| `paperfulpost listen --forward-to http://localhost:PORT/path` | Polls `/v1/events` and replays each new event to your local handler, signed with a local secret. |
| `paperfulpost trigger EVENT [--request sr_...] [--outcome signed\|refused\|rejected]` | Makes a test request (or uses `--request`) and fires `EVENT`. |
| `paperfulpost logs tail [--follow] [--limit N]` | Recent API calls: time, method, path, status, request ID. `--follow` polls on the `listen` schedule below; its own polls do not count as calls. |
| `paperfulpost events resend evt_...` | Sends an event again to every endpoint that would get it now. |

Every command takes `--api-key` and `--api-url`; `PAPERFUL_KEY`, `PAPERFUL_API_URL` and `PAPERFUL_CONFIG_DIR` also work. The API URL must be `https`, or `http` to `localhost`, `127.0.0.1` or `[::1]`: the key is not sent in the clear. Exit codes: 0 done; 1 the API refused, did not answer, or the command failed; 2 usage.

## listen

`listen` prints a local signing secret (`whsec_local...`) at start. It is not your endpoint's secret: put it in your handler while you develop. At start it reads to the newest event and forwards nothing from before; after that it forwards every event in the order `/v1/events` lists them, following the event ID cursor, and never compares event times with your clock. The forward target must be `localhost`, `127.0.0.1` or `[::1]`. A redirect from your handler is printed and not followed. It polls every 2 seconds, every 30 seconds after 5 minutes with no events, back to 2 seconds on the next event, and exits after 8 hours with none.

## trigger

`signature_request.created`, `.updated`, `.requires_action`, `.completed` (with `--outcome`), `.canceled` and `.expired`. The other event types have no test helper yet.
