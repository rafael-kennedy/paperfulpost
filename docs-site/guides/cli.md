# CLI

`paperful` ships in the `paperful` package (`npx paperful`, once published; from the repository, `node --experimental-strip-types packages/paperful/src/cli-main.ts`). It works with test keys only.

| Command | What it does |
| --- | --- |
| `paperful login [--key pfp_test_...] [--api-url URL]` | Checks the key with one call, then stores it in `~/.config/paperful/config.json` (mode 0600). With no `--key` it asks, without echo. |
| `paperful listen --forward-to http://localhost:PORT/path` | Polls `/v1/events` and replays each new event to your local handler, signed with a local secret. |
| `paperful trigger EVENT [--request sr_...] [--outcome signed\|refused\|rejected]` | Makes a test request (or uses `--request`) and fires `EVENT`. |
| `paperful logs tail [--follow] [--limit N]` | Recent API calls: time, method, path, status, request ID. |
| `paperful events resend evt_...` | Sends an event again to every endpoint that would get it now. |

Every command takes `--api-key` and `--api-url`; `PAPERFUL_KEY`, `PAPERFUL_API_URL` and `PAPERFUL_CONFIG_DIR` also work. Exit codes: 0 done, 1 the API refused, 2 usage.

## listen

`listen` prints a local signing secret (`whsec_local...`) at start. It is not your endpoint's secret: put it in your handler while you develop. Events from before `listen` started are skipped, and the forward target must be `localhost`. It polls every 2 seconds, every 30 seconds after 5 minutes with no events, back to 2 seconds on the next event, and exits after 8 hours with none.

## trigger

`signature_request.created`, `.updated`, `.requires_action`, `.completed` (with `--outcome`), `.canceled` and `.expired`. The other event types have no test helper yet.
