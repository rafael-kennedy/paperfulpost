# Verification 33: Plan 0002 paperfulpost exec A (unit 16, developer tools)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Unit 16: developer tools" and Execution "Unit 16 execution (2026-12-17)" |
| Commits | `53339b5`, `1fc3a9a`, `262b4c9`, `29e2e87` on `claude/unit-16-devtools`, PR 10 (`git diff origin/main...claude/unit-16-devtools`) |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write these commits) |
| Date | 2026-12-17 |
| Verdict | FAIL (0 blockers, 4 majors, 6 minors) |

Scope, as briefed: security first. Secrets in the CLI, MCP server and
SDKs; webhook verification in both SDKs; streamed uploads and the MCP
`file_path`; retries and idempotency; `listen`; drift checks and the
Python generation workaround; docs copy and examples; the lint
exceptions for `packages/*/src/**`; the `/u` spec patterns; and whether
the tests go red when key paths break.

## Runs

On `29e2e87`, tree clean, local Postgres 16 started for the runs and
stopped after:

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | exit 0 (one warning: the `paperful` bin link points at an unbuilt `dist/cli-main.js`) |
| `pnpm typecheck` | exit 0 (root, `packages/paperful`, `packages/paperful-mcp`) |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 56 files, 394 tests, 57.9 s |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:python` | exit 0, 10 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 7 of 7, including `@critical @devtools` |

Probes are in `/tmp/v33` and the repository's ignored `tmp/v33`
(`listen.mts`, `mcp.probe.ts`, `xlang.mts`, `render.mts`, `wh.mts`,
`mutate.sh`, `pymutate.sh`). No wrangler, workerd, webhook-receiver or
vite process was left running.

## What holds

- **Key storage.** `login` writes `config.json` with mode 0600 (and
  `chmod`s an existing file) in a 0700 directory under
  `$XDG_CONFIG_HOME` or `~/.config`; the prompt does not echo; `pfp_live_`
  is refused (also by the test-key pattern, so the explicit check is
  belt and braces); the key is never printed. The SDKs, CLI and MCP
  server have no logging call; error text is the API's code and message
  or a fixed sentence. The MCP server reads the key from `PAPERFUL_KEY`
  only and refuses anything but `pfp_test_`.
- **Webhook verification**, TypeScript and Python: HMAC-SHA256 over
  `id.timestamp.body`, `whsec_` base64 decoded, every `v1,` entry tried
  against every secret with a constant-time compare (a hand loop in
  TypeScript, `hmac.compare_digest` in Python), 300 s tolerance both
  ways, the Standard Webhooks published vector signed and verified.
  Malformed secrets (`whsec_` alone, an `undefined` override) fail
  closed. The local secret `whsec_local` plus 31 characters is valid
  base64: 200 secrets made by `createLocalSecret` and signed in
  TypeScript all verify in Python (`xlang.mts`). The deviation is sound.
- **Streaming.** Both SDKs build multipart from a pull stream or
  generator; a path is read in chunks; a one-shot stream is sent once;
  the 100 MB tests break when the body is buffered (below).
- **Retries.** One `Idempotency-Key` per call on every non-GET, reused on
  every attempt; network failures, 408, 429, 5xx and
  `idempotency_key_in_use` retry; other refusals do not; backoff is
  `min(0.5 s x 2^n, 8 s)` with 25 percent jitter, `Retry-After` capped
  at 30 s; two retries by default.
- **`listen` target.** `--forward-to` must match
  `^https?://(localhost|127.0.0.1|[::1])(:port)?(/|$)`; `localhost.evil`,
  `localhost@evil` and `127.0.0.1:80@evil` are refused. The schedule
  (2 s, 30 s after 5 idle minutes, exit after 8 hours) matches R3-10.
- **Drift checks fail on drift.** A one-word change to a description in
  `openapi.json` turns both the TypeScript and the Python check red; a
  space in `paperful-api.ts`, a line added to a generated Python model
  and a deleted generated endpoint file each turn their check red. The
  Python workaround cannot drop an endpoint silently: a `oneOf` default
  the workaround does not strip (a string on `QuoteCreate.original`)
  makes the generator print `WARNING parsing POST /v1/quotes ...
  Endpoint will not be generated`, and `renderPythonClient` exits 1.
- **Docs copy.** The landing page is a marked placeholder; the guides
  are reference text (headers, options, limits, retry schedule); no
  em-dash in any prose added (the only ones in the diff are in
  `openapi-python-client`'s template text in `_generated/client.py`).
- **Lint for Workers code** is unchanged: a probe file with a class and
  `console.log` is refused in `src/devtools/` and accepted in
  `packages/paperful/src/`.

## Mutations

Each applied alone, the named tests run, then restored (`git status`
clean after every one):

| Mutation | Result |
|---|---|
| TS: a new idempotency key per attempt | red, `paperful-client.test.ts` |
| TS: a one-shot stream retried | red |
| TS: every 4xx retried | red |
| TS: `Retry-After` ignored | red |
| TS: compare always true; compare first character only | red, `verify-webhook.test.ts` |
| TS: tolerance off; only the first signature tried; secret not base64 decoded | red |
| TS: multipart buffers the whole file | red, `multipart-stream.test.ts` |
| TS: no 8 hour exit | red, `poll-schedule.test.ts` |
| CLI: config written 0644 | red, `devtools-end-to-end.test.ts` |
| MCP: `file` and `file_path` both accepted | red |
| Python: key per attempt, one-shot retried, compare always true, tolerance off, secret not decoded, body buffered, 4xx retried | each red |
| CLI: the localhost rule on `--forward-to` removed | **green** (V33-7) |
| CLI: the "skip events from before start" line removed | **green** (V33-7) |
| CLI: the `pfp_live_` check removed | green, but the test-key pattern still refuses live keys: no gap |

## Findings

### V33-1: `listen` silently skips events created before the last forwarded one

- Severity: major (a developer tool that drops events without a word,
  in the flow it exists for)
- Finding: `listen-command.ts:46` skips an event when
  `Date.parse(event.created) < startedAt`, and `startedAt` is
  `state.lastEventAt` (`:42`), which `:47` moves to the local clock at
  every forwarded event. The comment says only events from before the
  command started are skipped; the code skips every event whose
  server-side `created` is earlier than the local time of the previous
  forward, and moves the cursor past it. `created` is Postgres `now()`,
  the transaction start (`events-schema.ts:24`), so an event whose
  transaction began before a forward and committed after the poll is
  dropped even with synchronized clocks (for example `trigger
  signature_request.completed`, which creates and then advances within
  milliseconds), and any local clock ahead of the server widens the
  window by the skew.
- Evidence (`/tmp/v33/probe/listen.mts`, a fake API and handler; a
  second event created 100 ms after the first was forwarded): local
  clock 0 or 50 ms ahead forwards both; 150 ms or 1 s ahead forwards
  `["first"]` only, and nothing is printed for the second. Behind the
  server, nothing is lost.
- Fix: decide the start once. At start, list to the end (or take the
  newest event's id) and set the cursor there, forwarding nothing; after
  that forward every event the cursor yields, with no time comparison.
  Keep `lastEventAt` for the idle schedule only. Add a test where an
  event's `created` is before the previous forward and it is still
  delivered.

### V33-2: the MCP `file_path` reads any file the server can read and uploads it, undocumented

- Severity: major (a prompt-injection path from the model to local
  files; not documented, no confinement, cheap to fix)
- Finding: `create-mcp-server.ts:45` passes `file_path` straight to
  `uploadFromPath` (`createReadStream`): any path, symlinks followed,
  special files read, no extension, type or size check before the
  upload. A model steered by injected text can call
  `create_signature_request` with `~/Documents/anything.pdf` and get
  back `pdf_url` and `signer_url` (bearer links) in its context, then
  pass them on through any other tool; with live keys later, `delivery:
  mail` to an address in the injected text would post the file. The
  guide (`docs-site/guides/mcp.md:25`) and the plan say only that the
  file is "streamed from disk"; the threat is not named.
- Evidence (`tmp/v33/mcp.probe.ts`, real MCP client and server over an
  in-memory transport, a fake API): a `.env`-style file and a symlink
  named `looks-like.pdf` pointing at it are both sent whole (the secret
  string is in the multipart body), refused only by the API; `/dev/zero`
  streams 150 MB until the fake API cuts it; a FIFO with no writer would
  hang until the 10 minute upload timeout; a missing path is tried three
  times and reported as "The request failed before the API answered."
- Fix: confine `file_path` to a directory the user configures
  (`PAPERFUL_MCP_FILES_DIR`, or the client's MCP roots), `realpath` it
  and require the result inside that directory; `lstat`/`fstat` the
  opened handle and require a regular file of at most 100 MB with a
  `%PDF-` header before sending; report ENOENT as a tool error, not a
  connection failure; and document the boundary in `mcp.md` (what the
  tool can read, that results carry bearer links).

### V33-3: the Python SDK reads any string that is not `file_...` or `https://...` as a local path

- Severity: major (type confusion that turns untrusted input into a
  local file upload)
- Finding: `client.py:42` sends `file` as JSON only when it is a string
  starting with `file_` or `https://`; every other string goes to
  `to_upload_source` (`_multipart.py:45`), which opens it as a path. An
  integrator who passes a user-supplied document URL to `file=` (the
  documented `https` URL case) lets that user name `/app/.env` or
  `/etc/...` and have the server's file uploaded to the integrator's
  account; `http://...` is opened as a path too. The TypeScript SDK sends
  every string as JSON and needs `uploadFromPath` for a path, so the two
  SDKs differ on the one input where it matters.
- Evidence: `file="/tmp/v33/probe/files/dot-env"` is uploaded as
  multipart with its contents; `file="http://example.test/doc.pdf"`
  raises a bare `FileNotFoundError`.
- Fix: treat every `str` as an ID or URL (JSON), as TypeScript does, and
  accept a path only as `os.PathLike` (`pathlib.Path`, which every doc
  example already uses). Add a test that a `str` path is sent as JSON.

### V33-4: every `pattern` in `openapi.json` ends in `/u` and matches nothing

- Severity: major (34 unsatisfiable constraints in the contract this
  unit ships SDKs and docs from; wider than the execution note records)
- Finding: confirmed and wider. All 34 patterns end in `/u`, on `main`
  as on this branch: `state`, `postal_code`, the integer and decimal
  strings, and every ID path parameter (`sr_`, `we_`, `file_`, `evt_`).
  The cause is `@asteasolutions/zod-to-openapi` 9.3.0
  (`dist/index.mjs:847`), which writes `regex.toString()` with
  `.replace(/^\/|\/$/g, '')`: with a flag, the trailing `/u` stays. In
  ECMAScript, and in Python's `re`, `$` then `/u` can never match, so
  `^sr_[A-Za-z0-9]{1,64}$/u` refuses `sr_abc`, `^\d{5}(-\d{4})?$/u`
  refuses `12345` and `^[A-Z]{2}$/u` refuses `CA`: not only strict
  validators but every validator, mock server or generator that honors
  `pattern` (Prism, Schemathesis, pydantic-based generators) rejects every
  valid request. The note's reason to leave it ("alters unit 2's emitted
  contract") does not hold: the fix makes the spec say what the routes
  already enforce. Nothing shipped here reads `pattern` today
  (openapi-typescript, openapi-python-client and the reference renderer
  ignore it), which is why nothing failed.
- Fix: in `renderOpenAPISpec`, walk the document and strip a trailing
  `/[dgimsuvy]*` from every `pattern` (keep the `u` flag in the zod
  sources, which the lint requires), or set `.openapi({ pattern })` in
  the ID helper (`api-schemas.ts:33`) and the address schemas. Add to
  `openapi.test.ts`: every `pattern` compiles with `new RegExp(p, 'u')`
  and accepts one example (`sr_abc`, `12345`, `CA`, `-1`, `1.5`).
  Regenerate both SDKs.

### V33-5: the lint exceptions for packages are wider than recorded

- Severity: minor (no effect on Workers code; loses alarms in the shipped
  SDK)
- Finding: `eslint.config.mjs:95-100` applies to `packages/*/src/**` only
  and leaves `src/` untouched (checked above). But it lifts
  `ClassDeclaration` for every package file, where the deviation records
  classes for `paperful-error.ts` only, and turns
  `no-restricted-properties` off (a no-op today, since the console rule
  is scoped to `src/**`), so nothing stops a `console.log` of a key or
  webhook secret in the SDK library files that ship to customers. The
  new root `tsconfig.json` paths (`@scripts/*`, `@sdk/*`, `@mcp/*`,
  `paperful*`) are also importable from Workers code under `src/` with
  no lint or dependency-cruiser rule.
- Fix: allow `ClassDeclaration` in `packages/paperful/src/paperful-error.ts`
  only; ban `console.*` in `packages/*/src/**` except `cli-main.ts` and
  `mcp-main.ts` (the CLI already writes through `environment.out`); add a
  dependency-cruiser rule that only `src/devtools/**` and tests may import
  `packages/` or `scripts/`.

### V33-6: the quickstart tells readers to type their key into `npx paperful`

- Severity: minor (docs not served yet; test keys only)
- Finding: `docs-site/quickstart.md:69-70` and `:80` run `npx paperful
  login` and `npx paperful trigger`, while the page itself (`:3`) and the
  CLI guide say the package is not published. From the repository root
  `npx` finds no local `paperful` bin (the root does not depend on it)
  and fetches whatever package of that name the npm registry holds, into
  which the reader then types a key.
- Fix: until publication, use the repository command the CLI guide gives
  (`node --experimental-strip-types packages/paperful/src/cli-main.ts`),
  or a `pnpm paperful` script; switch to `npx` only once the name is
  owned and published.

### V33-7: no test holds `listen`'s localhost rule or its start-time skip

- Severity: minor (tests as alarms)
- Finding: removing the localhost check (`listen-command.ts:62`) or the
  skip line (`:46`) leaves every test green. The first is the only guard
  that keeps signed event bodies on the machine.
- Fix: in `devtools-end-to-end.test.ts`, assert that `listen
  --forward-to https://example.com/x` and `http://localhost.example.com`
  exit 2, and (with V33-1's fix) that an event from before start is not
  forwarded and one created just before a forward is.

### V33-8: `listen` follows redirects from the local handler

- Severity: minor
- Finding: `listen-command.ts:30` calls `forwardFetch` with the default
  `redirect: 'follow'`, so a local handler answering 307 or 308 has the
  signed event body re-posted to any host, past the localhost rule.
- Fix: `redirect: 'manual'`, and print the 3xx status like any other.

### V33-9: examples and claims that are wrong as written

- Severity: minor
- Finding:
  - Python examples use `os` and `Path` without importing them
    (`quickstart.md:48`, `guides/sdks.md:41`,
    `scripts/docs-examples.ts:25`).
  - `quickstart.md:76` passes `{ secret: process.env.PAPERFUL_LOCAL_SECRET }`;
    when the variable is unset this overrides `webhookSecret` with
    `undefined` and `verify` throws a `TypeError`, not
    `PaperfulWebhookError` (`paperful-client.ts:146`; `wh.mts`).
  - `guides/sdks.md:7` says the TypeScript SDK runs in browsers; every
    upload is a streamed request body (`duplex: 'half'`), which Firefox
    and Safari do not send and Chrome sends only over HTTP/2.
- Fix: add the imports; ignore `undefined` overrides (spread only
  defined keys); say uploads need Node, Deno, Workers or a
  streaming-capable browser, or fall back to a `Blob` body in browsers.

### V33-10: CLI rough edges

- Severity: minor
- Finding: a connection failure exits 2, the usage code, because
  `guardAPI` (`cli-client.ts:34`) catches only `PaperfulError`;
  `paperful login pfp_test_...` (key as a positional) echoes the key in
  Node's "Unexpected argument" message; `logs tail --follow`
  (`logs-command.ts:30`) polls every 2 s forever with no idle backoff or
  exit, unlike `listen` (R3-10); `login --api-url http://remote` sends
  the key over plain HTTP.
- Fix: map `PaperfulConnectionError` to exit 1; take
  `allowPositionals: true` in `login` and refuse a positional with a
  fixed message; give `--follow` the `decidePoll` schedule; refuse
  `http:` URLs other than localhost for the API.

## Verdict

FAIL: four majors. The secrets handling, webhook verification, retry
and idempotency logic, streaming and drift checks hold, and their tests
go red when broken. But `listen` drops events depending on transaction
timing and clock skew (V33-1), the MCP `file_path` uploads any readable
file with no confinement or documentation (V33-2), the Python SDK opens
untrusted strings as local paths (V33-3), and the spec's 34 patterns
are unsatisfiable (V33-4). Six minors: lint scope (V33-5), `npx` in the
quickstart (V33-6), missing alarms on `listen` (V33-7), redirects in
`listen` (V33-8), example and claim errors (V33-9) and CLI edges
(V33-10).

## Response

All ten fixed, each as suggested. Each new or changed test was run
against the code before the fix (fix reverted, test red) and after it
(green).

| Finding | Fix | Test |
|---|---|---|
| V33-1 | `listen` reads to the newest event once at start, forwarding nothing, and prints `Ready.` after that; every later pass forwards each event after the event ID cursor in the API's list order. `created` is never compared with the local clock; `lastEventAt` paces polling only. | `packages/paperful/src/listen-command.test.ts`, over a fake `/v1/events`: local clock 1 s ahead, equal, and 1 s behind; two events from before start are not forwarded; an event whose `created` is earlier than the local time of the previous forward but which sorts after the cursor (a late commit) is forwarded. |
| V33-2 | `open-confined-pdf.ts` in the MCP package: `file_path` is resolved against `PAPERFUL_MCP_FILES_DIR` (default the server's working directory), `realpath`ed and required inside it; opened with `O_NOFOLLOW` and `O_NONBLOCK`; the open handle must be a regular file of at most 100 MB whose first bytes are `%PDF-`; the upload streams from that handle, bounded by the checked size. A refusal or a missing file is a tool error and nothing is sent. `docs-site/guides/mcp.md` states what `file_path` can read, the prompt-injection risk, and that results carry bearer links. | `packages/paperful-mcp/src/create-mcp-server.test.ts`, a real MCP client and a fake API: absolute, relative and in-directory link paths are sent; a path outside, `../`, a symlink out, `/dev/zero`, `/etc/hostname`, a FIFO, a directory, a non-PDF, a 100 MB + 1 byte file and a missing file are refused with no request. |
| V33-3 | `_create` sends every `str` as JSON; `to_upload_source` takes `os.PathLike`, not `str`, and raises on a `str`. | `test_a_str_file_is_always_sent_as_json_never_read_as_a_path`: a real file path as `str`, `http://`, `file_` and `https://` are all JSON and the file's contents are not sent. |
| V33-4 | `renderOpenAPISpec` strips a trailing `/flags` from every `pattern`; `openapi.json` re-emitted (34 patterns); both SDKs regenerated (no change: neither generator reads `pattern`). Recorded in the plan's Deviations. | `openapi.test.ts`: every pattern compiles with and without the `u` flag and accepts one example (`sr_abc`, `12345`, `CA`, `-1`, `1.5`, and so on); a new pattern without an example fails. |
| V33-5 | `ClassDeclaration` allowed in `packages/paperful/src/paperful-error.ts` only; `console.*` banned in `packages/*/src/**` except `cli-main.ts` and `mcp-main.ts`; dependency-cruiser rule `packages-and-scripts-stay-out-of-src`: under `src/`, only `src/devtools/` and test files may import `packages/` or `scripts/`. | `src/devtools/package-lint-rules.test.ts`: ESLint on probe sources at package paths, and dependency-cruiser with the rule on a probe tree. |
| V33-6 | Root script `pnpm -s paperful` runs the CLI from source; the quickstart and CLI guide use it. | `docs-site.test.ts`, "has examples that run as written": no `npx paperful` in any guide or reference page while `packages/paperful` is private. |
| V33-7 | Tests added. | `listen-command.test.ts`: `https://example.com/x`, `http://localhost.example.com/x`, `http://localhost@example.com/x` and `http://127.0.0.1:80@example.com/` exit 2 and forward nothing; the pre-start case above. `devtools-end-to-end.test.ts` now triggers an event before `listen` starts, so its "not replayed" check is no longer empty. |
| V33-8 | `forwardFetch` is called with `redirect: 'manual'`; a 3xx is printed as `answered 307 (a redirect, not followed)`. | `listen-command.test.ts`: a fake handler that redirects unless told `manual`; the redirect target is never reached. |
| V33-9 | Python examples import `os` and `Path` (quickstart, SDK guide, `scripts/docs-examples.ts`); `webhooks.verify` ignores an override that is `undefined`, falling back to `webhookSecret`, and with neither throws `PaperfulWebhookError`; the SDK guide says uploads need a runtime that sends streamed request bodies and names the browsers that do not. | `paperful-client.test.ts`, "ignores an undefined secret override"; `docs-site.test.ts` checks that every complete Python example imports `os` and `Path` when it uses them. The browser sentence has no test. |
| V33-10 | `guardAPI` maps `PaperfulConnectionError` to exit 1, and any other run-time error exits 1; `parseArgs` errors never print a positional and redact `pfp_` keys; `login` refuses a positional key with a fixed message; `logs tail --follow` uses `decidePoll` (its own `GET /v1/request_logs` polls are not activity) and stops after 8 idle hours; `login` and every command refuse an `http:` API URL other than `localhost`, `127.0.0.1` or `[::1]`. The CLI's API retries now sleep through the CLI environment, so Ctrl-C ends them. | `packages/paperful/src/run-cli.test.ts`. |

Left, outside this unit: `/v1/events` pages by `(created, id)`, and
`created` is the transaction start. An event whose transaction starts
before another event's and commits after a poll has already passed that
other event sorts before the cursor, so `starting_after` never returns
it. This affects every poller of the API, not only `listen`; `listen` now
forwards everything the cursor yields. Fixing it needs an ordering key
assigned at commit (unit 4's events route), so it is a finding for the
events API rather than for unit 16.

Runs after the fixes, Postgres 16 started for the runs and stopped after:
`pnpm typecheck` exit 0; `pnpm lint` exit 0; `pnpm test` 60 files, 414
tests, all pass; `pnpm test:concurrency` 5 of 5; `pnpm test:python` 11
of 11; `pnpm test:e2e --trace off` (headless shell 1243) 7 of 7. No
wrangler, workerd, webhook-receiver or vite process left running.
