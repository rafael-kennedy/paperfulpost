# Verification 36: Plan 0002 paperfulpost exec A (Unit 16 addendum, Rust SDK)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, Deviations, "Unit 16 addendum: Rust SDK" |
| Commits | `83761f3`, `60ac962` on `claude/rust-sdk`, PR 11 (`git diff origin/main...claude/rust-sdk`) |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write these commits) |
| Date | 2026-12-17 |
| Verdict | FAIL (0 blockers, 1 major, 5 minors) |

Scope, as briefed: security first. Webhook verification, secrets in
Debug, Display, errors and logs, `SecretText` coverage, streamed uploads,
retries and idempotency, what the generator drops from the spec and
whether that changes what the API is asked to do, the drift test,
dependencies, docs examples and copy, and whether the tests go red when
key paths break.

## Runs

On `60ac962`, tree clean, local Postgres 16 started for the runs and
stopped after, rustc and cargo 1.97.0:

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | exit 0 (the known `paperful` bin link warning) |
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test:rust` | exit 0: 7 unit tests, 4 fake-server tests, 1 doctest; clippy `-D warnings` and `fmt --check` clean |
| `pnpm test` | exit 0 on the second run, 62 files, 426 tests, 85.6 s. The first run had one failure, see below |
| `pnpm test:concurrency` | exit 0, 6 files, 8 tests |
| `pnpm test:python` | exit 0, 11 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 7 of 7, including `@critical @devtools` |
| `cargo audit` (cargo-audit installed for this run) | exit 0, 244 crates, no advisories, no warnings with `-D warnings` |

The first `pnpm test` run failed one assertion in
`src/files/files-routes.test.ts:673` (`memory caps`, refused file 8
took over 1 s) while a cargo build of my probe ran beside it. The file
passed alone and in the full second run. No file under `src/files` or
the PDF code is in this diff, so I record it as load-dependent timing,
not a finding here. The Rust tests add about 1.2 s to `pnpm test`
(`sdk-drift` 0.3 s, the in-process end-to-end test 0.9 s, the docs check
under 0.01 s) once `pnpm test:rust` has built the programs.

Probes are in `/tmp/v36` (`probe/` a crate depending on
`packages/rust` by path with `src/main.rs` and `src/bin/wh.rs`,
`tools/mut.py` with `tools/muts.json` and `tools/muts2.json`). The
TypeScript cross-check script ran from the ignored `tmp/v36` and was
removed. `git status` was clean after every mutation. No wrangler,
workerd, webhook-receiver or vite process was left running.

## Mutations

Each applied alone, `cargo test` (or the named vitest file) run, file
restored.

| Area | Mutation | Result |
|---|---|---|
| Webhooks | compare always matches | red |
| | `ct_eq` replaced by `==` | green, as expected: no test can see timing; checked by reading |
| | tolerance checked for past timestamps only | red |
| | tolerance checked for future timestamps only | red |
| | default tolerance 600 s | red |
| | only the first secret tried (rotation) | red |
| | only the first signature in the header tried | red |
| | secret decoding refuses padding | red |
| | empty secret list check removed | red |
| | one extra byte in the signed content | red (`devtools-end-to-end.test.ts`, Rust case) |
| Retries | a new Idempotency-Key per attempt | red |
| | no default Idempotency-Key | red |
| | Retry-After cap 60 s; backoff cap 16 s | each red |
| | 408 and 504 dropped, 400 retried | red |
| | `idempotency_key_in_use` not retried | green (V36-4) |
| | network failures not retried | green (V36-4) |
| | the handle's `.idempotency_key(...)` ignored | green (V36-4) |
| | path segments joined, ID not encoded | red |
| Uploads | a reader treated as replayable | red |
| | a reader buffered whole in `open` | green (V36-3) |
| | a path buffered whole in `open` | green (V36-3) |
| | the transport collects the multipart body before sending | green (V36-3) |
| | `file` plus an upload not refused | red |
| Secrets | `SecretText` Debug prints the text | red |
| | `WebhookEndpoint.secret` typed `String` | red (the end-to-end example stops compiling) |
| Drift | codegen stops marking `secret` | red (`sdk-drift.test.ts`) |
| | one line added to `api_types.rs` by hand | red (`sdk-drift.test.ts`) |
| Docs | the guide's Rust block changed so it no longer compiles, snippets not re-rendered | red (`docs-site.test.ts`) |

## What holds

- **Webhook verification** (`webhooks.rs`). HMAC-SHA256 over
  `id.timestamp.body`, every secret against every `v1,` signature with
  `subtle::ConstantTimeEq` and `|=` into a `Choice`, no early exit on a
  match. A length mismatch returns early, which reveals only the length.
  Tolerance is `abs_diff`, so 300 s either way, with 300 itself accepted
  as in TypeScript. The timestamp must be 1 to 12 ASCII digits: `""`,
  `-5`, `+1700000000`, `1700000000.0`, a leading space and 14 digits are
  all `timestamp_invalid`. Empty, `v1`, `v1,`, `v1,===`, a `v2,` entry and
  a trailing `,extra` are `no_matching_signature`; an undecodable
  signature decodes to empty bytes and cannot match. Two
  `webhook-signature` headers in an `http::HeaderMap` are joined with a
  space and either can match. `whsec_` with and without padding decodes;
  the `whsec_local` plus 31 characters format decodes (36 characters,
  no padding needed). The Standard Webhooks vector signs and verifies.
  I re-ran the TypeScript SDK's `signWebhook` on the test's local secret
  and body and got the committed `v1,+z7jUiIS1...`, and on a fresh random
  `whsec_` secret and a body with non-ASCII text, which Rust verified and
  re-signed byte for byte. Differences from the other SDKs, none of them
  a weakness: Rust compares decoded bytes, so it also accepts an
  unpadded signature that TypeScript (text compare) refuses; Rust refuses
  a secret with a trailing newline, as Python (`validate=True`) does and
  TypeScript (`atob`) does not; one malformed secret in a rotation list
  refuses every delivery in all three.
- **Secrets.** The client, builder, every handle and `Webhooks` print
  neither the key nor any secret (`Paperful` shows `SecretText([redacted])`
  and a count of webhook secrets). `Error`'s `Display` never includes the
  URL or a header; `Error::Connection`'s `Debug` and source chain do
  include the request URL with its query (IDs, cursors, filter values),
  never the key, which is a header, and reqwest strips userinfo from the
  base URL. In the spec, the only credential properties are
  `SignatureRequest.signer_url`, `SignatureRequest.pdf_url` and
  `WebhookEndpoint.secret`, all three `SecretText`; `Event.data.object`
  is untyped JSON, and the API's descriptions say the links are never
  stored or replayed into events. Builders hold the same `SecretText`.
- **Uploads.** `from_path` is reopened per attempt with
  `ReaderStream::with_capacity(.., 64 KB)`, `from_reader` is taken once
  and `replayable()` is false, so a reader is sent once and a second
  `open` fails with an `Upload` error. The multipart body is a lazy
  stream (head, file chunks, tail) given to `reqwest::Body::wrap_stream`,
  so it is sent chunked without a `Content-Length`, which the API's
  `readMultipartBody` accepts (it only refuses a declared length past
  the cap). Fields come before the file, names and the file name are
  quoted as in TypeScript and Python, and the in-process end-to-end test
  creates a request from a file on disk through the real route.
- **Retries.** One key per non-GET call, kept across attempts; GETs
  carry none. Statuses and caps equal TypeScript and Python (408, 429,
  500, 502, 503, 504 and `idempotency_key_in_use`; 0.5 s doubling to 8 s,
  0.75 to 1.25 jitter; numeric `Retry-After` up to 30 s).
- **Generated types.** Dropping `pattern`, `minLength`, `maxLength` and
  `format` only removes client-side checks the API repeats. Every request
  property with a `default` is optional and not nullable, so `None` is
  omitted and the API applies the documented default, as from the
  TypeScript SDK. One array is the exception, V36-1. The drift test goes
  red on a hand edit and on a generator change.
- **Dependencies.** `reqwest` 0.13 with `rustls` (aws-lc-rs provider,
  platform verifier); `cargo tree` shows no `openssl-sys` or
  `native-tls` (only `openssl-probe`, a pure Rust certificate path
  finder). `json-serde` is Oxide's typify runtime crate. `Cargo.lock` is
  committed and every cargo call uses `--locked`. `cargo audit` is clean.
- **Docs.** Every Rust block in the guides and every reference example
  is in `docs_snippets.rs`, which clippy builds, and the docs test fails
  when it is stale. `pnpm lint`'s em-dash and copy checks pass; I found
  no marketing copy in the README line, the guide section or the
  quickstart snippet.

## Findings

### V36-1: an empty `enabled_events` is sent as no field, so a create subscribes to every event type

- Severity: major (the SDK sends a request the API reads as the opposite
  of what the caller wrote: the API documents an empty list as refused,
  the Rust SDK turns it into `["*"]`)
- Finding: typify renders the optional array as
  `#[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]`
  (`packages/rust/src/generated/api_types.rs:3510-3511` for
  `WebhookEndpointCreate`, `:3862-3863` for `WebhookEndpointUpdate`).
  The spec says "An empty list is refused" (`minItems: 1`) and gives
  create a default of `["*"]`. So a caller whose list of event types
  comes out empty (a filter, a config that lists none) gets, on create,
  an endpoint that receives every event type, rich payloads included,
  with no error; on update the field is left as it was instead of being
  refused. The TypeScript and Python SDKs send `[]` and get the API's
  refusal. The generator's removal of `default` (codegen
  `main.rs:43`) is why the field is a plain `Vec` rather than a
  defaulted one; nothing in the plan's note on dropped keywords covers
  arrays.
- Evidence (`/tmp/v36/probe/src/main.rs`):
  `WebhookEndpointCreate::builder().url(..).enabled_events(vec![])`
  serializes to `{"url":"https://example.test/h"}`, and the update to
  `{}`.
- Fix: in `codegen/src/main.rs`, render every optional array of a
  request schema as `Option<Vec<T>>` (for example, rewrite a non-required
  array property to `anyOf: [<array>]` before typify, or post-process the
  attribute to `skip_serializing_if = "Option::is_none"`), so `Some(vec![])`
  is sent as `[]` and refused by the API; or, at the least, refuse an
  empty `enabled_events` in `WebhookEndpoints::create` and `update`
  (`resources.rs:403-427`) with `Error::InvalidParams`. Add a fake-server
  test that an empty list is sent as `[]` (or refused before sending) and
  never reaches the server as an absent field.

### V36-2: the IDs `.` and `..` are dropped from the path, so an update can become a create

- Severity: minor (needs an untrusted ID of exactly `.` or `..`; the
  plan states that an ID cannot change the route)
- Finding: `build_url` (`transport.rs:127-137`) appends segments with
  `url::PathSegmentsMut::extend`, which percent-encodes `/`, `?` and
  `%` but skips `.` and `..` entirely. With `..` or `.` as the ID:
  `retrieve` becomes `GET /v1/signature_requests` (the list),
  `cancel` becomes `POST /v1/signature_requests/cancel`,
  `webhook_endpoints().delete` becomes `DELETE /v1/webhook_endpoints`,
  and `webhook_endpoints().update(id, params)` becomes
  `POST /v1/webhook_endpoints`, a create, whose response has the same
  type, so a caller sees a new endpoint (default `["*"]`, a new secret)
  as a successful update. An empty ID gives a trailing or double slash.
  The plan (`plan.md:1516-1517`) says "Path IDs are encoded as single
  path segments, so an ID cannot change the route".
- Evidence (`/tmp/v36/probe/src/main.rs`, raw TCP server printing the
  request line): `update("..")` arrives as `POST /v1/webhook_endpoints
  HTTP/1.1`; `retrieve("sr_1/../x")` arrives as
  `/v1/signature_requests/sr_1%2F..%2Fx` (correct).
- Fix: refuse an empty, `.` or `..` ID with `Error::InvalidParams`
  before building the URL (one check in `build_url` for every segment
  that came from a caller, or in each resource method), and extend
  `a_refusal_is_not_retried_and_maps_the_error_code` with `..` and `""`.
- Outside this diff, for a follow-up: the TypeScript client interpolates
  IDs with no encoding at all (`paperful-client.ts:58`, `:81`, `:100`,
  `:128`, `:141`) and so does Python (`client.py:69-86`, `:102`), so
  `webhookEndpoints.update('../signature_requests/sr_1/metadata', ...)`
  reaches another route there. That code merged with PR 10.

### V36-3: the streaming test cannot see a file read whole, so no test holds that uploads stream

- Severity: minor (tests as alarms; the code streams today)
- Finding: `a_100_mb_upload_is_read_no_more_than_two_chunks_ahead`
  (`multipart.rs:118-141`) measures `produced - consumed` after each
  chunk is taken (`:136-137`). If the reader is read to its end and
  handed over as one 100 MB chunk, `produced - consumed` is 0 after that
  chunk and the test passes. It also covers only `from_reader` and only
  `create_multipart_body`, not `from_path` or the transport. All three
  buffering mutations stay green: reader read whole in `open`
  (`upload.rs:94-99`), path read whole with `tokio::fs::read`
  (`upload.rs:89-92`), and the multipart stream collected in
  `build_request` before `Body::from` (`transport.rs:154-162`). The plan
  (`plan.md:1532-1537`) presents this test as the guarantee.
- Fix: assert on each chunk's size as well (no chunk over `CHUNK_SIZE`
  apart from the head and tail), and measure how far the source is ahead
  before taking each chunk. Add one fake-server test that uploads a large
  `from_path` file (sparse, a few hundred MB, or a counting reader behind
  a slow server) and asserts the source is never more than a few chunks
  ahead of what the server has received, which also covers the
  transport.

### V36-4: three retry and idempotency paths have no alarm

- Severity: minor (tests as alarms)
- Finding: each of these leaves `pnpm test:rust` and `pnpm test` green:
  - `Handle::send` ignoring the caller's key (remove
    `call.idempotency_key.clone_from(&self.idempotency_key)`,
    `resources.rs:143`). This is the key the docs tell a caller to reuse
    when a reader upload fails (`upload.rs:48-50`, guide "Uploads
    stream"), so losing it double-creates and double-charges on the
    documented recovery path.
  - `idempotency_key_in_use` not retried (`transport.rs:113`).
  - network failures not retried (`transport.rs:176`).
- Fix: in `client_against_fake_server.rs`, set
  `.idempotency_key("order-42")` on one create and assert the header;
  answer one call with 409 `idempotency_key_in_use` then 201 and assert
  two requests; and point one call at a server that closes the first
  connection without answering, then answers 201, and assert a retry
  with the same key.

### V36-5: the `"*"` event type is the variant `X`

- Severity: minor (API ergonomics; a caller cannot guess the name)
- Finding: typify names the `"*"` member of both enabled-events enums
  `X` (`api_types.rs:3545-3546` and `:3902-3903`). The docs never name
  it; the end-to-end example avoids it with
  `"*".parse::<WebhookEndpointCreateEnabledEventsItem>()?`
  (`examples/devtools_end_to_end.rs:39`).
- Fix: in `codegen/src/main.rs`, rename the variant whose
  `#[serde(rename = "*")]` is `"*"` to `All` on the parsed `syn::File`
  before `prettyplease::unparse` (the serde rename keeps the wire value),
  and name it in the guide.

### V36-6: reference examples compile only inside the harness, and one guide example is mislabeled

- Severity: minor (docs)
- Finding: `render-rust-snippets.ts:28` adds
  `use paperful::TryStreamExt as _;` to every snippet, so the reference
  examples at `scripts/docs-examples.ts:157`, `:189` and `:216` call
  `try_next()` without importing the trait and do not compile when
  pasted (the other list examples import it). The check that "an example
  that does not compile cannot ship" therefore passes them. In the SDK
  guide (`docs-site/guides/sdks.md:72`), `let mut completed =
  pf.signature_requests().list(Default::default())` lists every request,
  not completed ones.
- Fix: drop the injected import from the harness and add
  `use paperful::TryStreamExt;` to the three examples; in the guide,
  filter on `status: Some(SignatureRequestStatus::Completed)` or rename
  the variable.

## Verdict

FAIL: one major. The webhook verifier is sound: constant-time compare
across every secret and signature, 300 s either way, rotation, both
`whsec_` forms, malformed headers refused, the standard's vector and
TypeScript signatures (the committed one and a fresh one) verified, and
the in-process test checks the Rust signature against the API's own. No
key or secret reaches Debug, Display or an error, and the three
credential fields are all `SecretText`. Uploads stream and a reader is
never retried; retries, the idempotency key and the caps match the
TypeScript and Python SDKs; the drift and docs checks go red; the
dependency tree has no OpenSSL and `cargo audit` is clean. But an empty
`enabled_events` is silently sent as an absent field, so a create the
API would refuse makes an endpoint that receives every event type
(V36-1). Five minors: `.` and `..` IDs reroute calls, including an
update into a create (V36-2); the streaming test cannot detect a file
read whole (V36-3); the per-call idempotency key, `idempotency_key_in_use`
and network retries have no alarm (V36-4); `"*"` is the variant `X`
(V36-5); and three reference examples depend on an import the harness
adds (V36-6).

## Response

All six fixed on `claude/rust-sdk`. Each new or changed test was
confirmed red with the fix reverted (or the named mutation applied
alone) and green with it restored; mutation scripts in `/tmp/v36fix`.

| Finding | Fix | Test | Red without the fix |
|---|---|---|---|
| V36-1 | `codegen/src/main.rs` types every optional array `["array", "null"]` before typify, so it renders as `Option<Vec<T>>` with `skip_serializing_if = "Option::is_none"`. Audited: the spec's only optional arrays are `enabled_events` (webhook endpoint create and update) and `signature_fields` (signature request and quote create); all four change. Regenerated. | `an_empty_event_list_is_sent_as_an_empty_list_and_the_refusal_surfaces` (fake server: create and update send `"enabled_events": []` and return the 400; an unset list is not sent). The end-to-end example now has an empty list refused by the real API on create and update (`400 parameter_invalid`, param `enabled_events`). | Fake-server test red. End-to-end test red: the create returned a new endpoint with `enabled_events: ["*"]` and the update succeeded. |
| V36-2 | Rust: `check_id` in `transport.rs` refuses, for every path segment, an empty, `.` or `..` ID or one holding `/`, `?`, `#`, `%` or whitespace with `Error::InvalidParams`; segments are still percent-encoded. TypeScript (`paperful-client.ts`, `idSegment`): the same rule, `TypeError`, then `encodeURIComponent`. Python (`client.py`, `_id`): the same rule, `ValueError`, then `quote(id, safe="")`. `plan.md` corrected. | `an_id_cannot_change_the_route` (Rust), `refuses an ID that could change the route and encodes the rest` (TypeScript), `test_an_id_cannot_change_the_route` (Python): nine refused IDs on `update` and `retrieve` with no request sent, and `sr_1\cancel` sent as `sr_1%5Ccancel` (a URL parser reads `\` as `/`). | Each language red with the check removed, and red with the encoding removed (Rust: segments joined unencoded; TypeScript: `sr_1/cancel` arrived; Python: raw `\`). Rust also red with only the `.` and `..` check removed. |
| V36-3 | Test only. The unit test that measured after each chunk is replaced. | `an_upload_from_a_reader_or_a_path_streams_to_the_socket`: 64 MB through `create_with_upload` to a raw socket server (64 KB receive buffer, waits 200 ms before reading) from a counting reader and from `from_path` on a named pipe fed by a counting writer; the source may run at most 16 MB ahead of the bytes the server has read. Measured green gap about 4.5 MB. | Red for a reader read whole in `open`, a path read whole with `tokio::fs::read`, and the multipart stream collected in `build_request` before `Body::from` (each 64 MB ahead). |
| V36-4 | Test only. The fake server can now close a connection without answering. | `the_callers_key_is_sent_on_every_attempt_through_a_network_failure_and_a_key_in_use`: `.idempotency_key("order-42")`, answered by a dropped connection, a 409 `idempotency_key_in_use`, then 201; three requests, each with `order-42`, two waits. | Red for the handle's key ignored, `idempotency_key_in_use` not retried, and network failures not retried. |
| V36-5 | The codegen renames the variant whose `#[serde(rename = "*")]` is `"*"` to `All` on the parsed file, with `Self::X` in that enum's impls; the wire value stays `"*"`. The guide names `All`; the end-to-end example and the update reference example use it. | The V36-1 fake-server test sends `All` and asserts `["*"]` on the wire; the example and docs snippets use `All`. | Codegen rename removed: the tests and examples stop compiling. |
| V36-6 | `render-rust-snippets.ts` injects nothing; the three list examples (`webhook_endpoints`, `events`, `request_logs`) import `paperful::TryStreamExt`. The guide's `completed` stream now filters on `status: Some(SignatureRequestStatus::Completed)`. | `pnpm test:rust` compiles `docs_snippets.rs`; the docs test fails when it is stale. | The `use` line removed from the events example and snippets re-rendered: `docs_snippets` fails to compile (`no method named try_next`). Before this change the same edit compiled. |

Runs on the final tree, local Postgres 16 started for the runs and
stopped after:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test:rust` | exit 0: 6 unit tests, 8 fake-server tests (4 before), 1 doctest; clippy and fmt clean |
| `pnpm test` | exit 0, 62 files, 427 tests. One earlier run failed two timing bounds (`survey-pdf-stream.test.ts` 2,373 ms against 2,000 ms; `files-routes.test.ts` memory caps), files this change does not touch; the survey test also failed once on a clean checkout of `1b32335` and passes alone, so it is load-dependent timing. |
| `pnpm test:concurrency` | exit 0, 6 files, 8 tests |
| `pnpm test:python` | exit 0, 12 tests (11 before) |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 7 of 7 |

No wrangler, workerd, webhook-receiver or vite process was left running.
