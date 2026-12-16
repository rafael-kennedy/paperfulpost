# Verification 17: Plan 0002 paperfulpost exec A (unit 4, round 1)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `60376d0..72d2e7d` (one commit, `claude/unit-4-webhooks`, PR 6) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS (0 blockers, 2 majors, 4 minors) |

Scope, as briefed: commit 72d2e7d against the plan's Unit 4 section, its
Tests (Events and webhooks, the cross-tenant delivery test, the fetch and
relay guard tests, `advance`), the "Unit 4 choices" deviations, and
`docs/plans/0001-paperfulpost/api.md` on events and webhooks. Run in a
detached worktree at 72d2e7d (`/tmp/verify-u4`), since the branch is
checked out in the main checkout.

Runs on 72d2e7d: `pnpm typecheck` exit 0; `pnpm lint` exit 0 (ESLint,
dependency-cruiser, codes, em-dash, copy, glossary and Knip pass);
`pnpm test` 37 files, 261 tests pass; `pnpm test:concurrency` 4 files, 4
tests pass; `pnpm test:e2e --trace off` 5 of 5 pass (with
`PLAYWRIGHT_CHROMIUM_PATH` set to the 1243 headless shell; no port was in
use before the run and no process was left after it). `drizzle-kit
generate` reports no drift from migration 0005's snapshot.

Mutations and probes (all reverted; `git status` clean afterwards):

- `outbox_targets` without `w.mode = e.mode`: both cross-tenant tests
  fail (`webhook-delivery-functions.test.ts`, `webhook-delivery.test.ts`).
- `delivery_claim` without `for update`: the concurrency test fails 3 of 3
  runs (`expected [ 2, 1 ] to deeply equal [ 1, 1 ]`).
- `delivery_claim` without `claimed_at is null` in the first branch:
  survives, but it is an equivalent mutation (an attempt n + 1 message is
  only sent after attempt n finishes), so not a test gap.
- A file with `INSERT INTO public.event_outbox` passes `check-codes.mjs`;
  the same insert without `public.` is caught (V17-5).
- `relayFetch` with a connector answering 307 to another public host
  re-sends the POST, signature header and body to the second host (V17-2).
- The Standard Webhooks JSON vector recomputed independently with
  `openssl dgst -hmac`: `g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=`,
  as the test expects.

What holds, probed as briefed:

- Cross-account and cross-mode delivery. `outbox_targets`,
  `delivery_record` and `delivery_claim` each join on account and mode;
  `event_resend` checks the key's account and mode; the queue role has no
  table grant (tested). Mutation above is caught.
- Duplicate deliveries. The unique (outbox, endpoint) row and the
  `delivery_claim` row lock with an attempt number in the message give one
  send per attempt under three concurrent copies on real Postgres.
- Idle sweeper. `sweepOutbox` reads only the KV key and returns before
  `openDatabase` when the marker is absent or over 15 minutes old; the
  Worker opens the connection lazily, so a closed gate opens none. The
  test counts zero queries for absent and 16-minute-old markers.
- Fan-out bound. Judgement on 531 versus 211: the author's choice is
  sound. `message.retry({ delaySeconds })` would cost about 13 operations
  per endpoint instead of 33, a saving of roughly $0.0001 per worst-case
  event at Queues' per-operation price, but its `attempts` counter mixes
  crash redeliveries with scheduled attempts and the body cannot name the
  attempt, which is what lets `delivery_claim` refuse a late copy. The
  scheduled-send design also records the outcome and queues the next
  attempt in one transaction. The bound is listed under Deviations; see
  V17-4 for what it leaves out.
- SSRF on the Worker path. `safeFetch` checks the endpoint URL, follows no
  redirect (`redirects: 'refuse'`; a 3xx is a failed attempt), caps the
  read at 256 KB, and has the 10 second deadline. The local receiver
  rewrite is refused unless `APP_ENV` is `local`.
- Signatures. Signed in the vault, which alone unwraps the secret; the
  header value is `v1,` and base64 HMAC-SHA256 over `id.timestamp.body`
  as sent; `webhook-id` is the event ID. Both published vectors pass.
- Secrets never logged. New `logEvent` calls carry codes and the queue
  name only; `logDebugCause` is debug-flag gated; the local receiver logs
  type, event ID and a signature verdict, not the secret.
- `advance`. A live key on `/v1/test_helpers/` gets 404 before key lookup;
  a live request is refused by mode check and RLS; every step goes through
  `transitionSignatureRequest`, which enforces the lifecycle
  (`isAllowedStep`), so `advance` cannot cancel or expire a request in
  `processing`, and the walk inserts the mail and `received` steps the
  real path cannot skip. Tested.
- `recordEvent` is the only insert into `events` and `event_outbox` in
  `src` and `scripts` (grep), enforced by `check-codes.mjs` with the gap in
  V17-5.
- Settlement on `received` and refund on `canceled` match the parent's
  Billing table (cancel is allowed only before a return arrives or from
  `requires_action`, where already settled lines stay settled). Expiry
  does not: V17-1.
- Relay connector. It connects to the checked address with a lookup that
  refuses to run, sends the host name as SNI and Host, keeps Node's
  default certificate check against the SNI name (a wrong-name
  certificate is refused, tested), and caps the read at 256 KB.
- Migration 0005 adds `claimed_at` and a check; its down file is in the
  rollback test; the generator sets `claimed_at: null`; no schema drift.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | Every Events and webhooks test in the plan exists and passes, plus the cross-tenant delivery and `advance` refusal tests. No scaffolding found. |
| 2 | Security and privacy controls implemented | Findings | V17-2 (relay follows redirects), V17-5 (single-writer check bypass). |
| 3 | Migration, rollback, generator changes | Pass | 0005 with down file in the rollback test, generator and classification updated, no drift. |
| 4 | Non-lint conventions | Pass | `recordEvent` in the events contract is explained under Deviations (rule 12). |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | No new package; idle cost is the per-minute cron and one KV read, as the Cost impact says; no policy file touched. |
| 6 | Deviations listed | Findings | Listed, but V17-1's expiry refund contradicts an approved billing rule rather than being a free choice. |
| 7 | `Plan:` trailers present | Pass | 72d2e7d carries `Plan: docs/plans/0002-paperfulpost-exec-a/plan.md`. |

## Findings

### V17-1: Expiry refunds the `pages` line, against the parent's billing rule

- Severity: major
- Finding: The shared transition refunds every refundable line on
  `expired`. The parent's Billing table (decision 13, Rafael's) says the
  base is not refunded on expiry and settles then; its test says "an
  expired one refunds attestation only". Plan A's `pages` line is the
  base (`settles_on: first_return_received`). Plan B's expiry job and
  unit 5p will call this same function, and the deviation text ("refunds
  them on `canceled` and `expired`") does not say the rule was changed.
- Evidence: `src/requests/requests-contract.ts` `applyCharges`:
  `if (step.status === 'canceled' || step.status === 'expired') await refundOpenCharges(tx, requestID);`.
  `docs/plans/0001-paperfulpost/plan.md` Billing: "Base ... Expired with
  no return: not refunded" and "A line settles when its work is done: the
  base when the first envelope is received or the request expires";
  Tests: "an expired one refunds attestation only".
- Fix: On `expired`, settle the refundable `first_return_received` lines
  (`pages`, and `unbranded` unless Rafael says otherwise) and refund only
  lines whose work can no longer happen (attestation, when it exists).
  Add a test that `advance` to `expired` leaves `pages` settled and a
  cancel leaves it refunded. Or, if a refund on expiry is wanted, record
  it as a blocking open decision for Rafael instead of a deviation.

### V17-2: Static IP deliveries follow redirects

- Severity: major
- Finding: The deviation says "Deliveries follow no redirect (a 3xx is a
  failed attempt), so a signed body never reaches a host the account did
  not register." That holds for the Worker path only. A `static_ip`
  endpoint goes through the relay, and `relay-server.ts` calls
  `relayFetch`, which follows up to 3 redirects. A 307 or 308 makes the
  relay POST the signed body, with metadata and the `webhook-signature`
  header, to a host the account never registered. Each hop is still
  address-checked, so this is not SSRF, but the stated control is not
  built and no test covers it. Latent while `static_ip` cannot be set
  and the relay is not deployed, but unit 4 delivers the relay as written
  and tested.
- Evidence: `src/relay/relay-server.ts`:
  `relayFetch(delivery.url, { method: 'POST', ... }, { ownHosts, resolve, connect })`;
  `src/relay/relay-guard.ts` loops on `REDIRECT_STATUSES` up to
  `FETCH_MAX_REDIRECTS`. Probe: a connector answering 307 to
  `other-host.example-fixture.net` got a second POST with the same body
  and signature.
- Fix: Give `relayFetch` a `redirects: 'refuse'` option like `safeFetch`
  (return the 3xx as the answer), pass it from `createRelayServer`, and
  add a relay server test that a 307 is returned as status 307 with one
  connection made.

### V17-3: Relay deadline is an idle timeout, not a 10 second deadline

- Severity: minor
- Finding: `connect-pinned.ts` says "a 10 second deadline for the whole
  exchange" but passes `timeout` to `https.request`, which is a socket
  idle timeout; a server that drips a byte every few seconds holds the
  attempt indefinitely. `createRelayClient` in the Worker also has no
  timeout. An attempt over 2 minutes lets the redelivered message
  re-claim it and send a duplicate.
- Evidence: `src/relay/connect-pinned.ts`: `timeout: RELAY_TIMEOUT_MS`
  and `outgoing.on('timeout', ...)`; `src/relay/relay-contract.ts`
  `send` uses `options.fetcher` without a signal.
- Fix: Destroy the request on a 10 second timer covering connect through
  last byte (and across `relayFetch` hops), and pass an
  `AbortSignal.timeout` to the relay call in the Worker.

### V17-4: Crash retries are outside the stated bound and can strand a delivery

- Severity: minor
- Finding: A consumer exception retries the message after 150 seconds up
  to `max_retries: 100`, with no dead-letter queue. Each redelivery is a
  paid read the 531 figure omits (up to 101 reads per message). After the
  last retry the delivery stays `pending` with `claimed_at` set: nothing
  fails it and the sweeper only covers outbox rows. Separately, a resend
  whose `enqueueFirstAttempts` throws leaves its reset deliveries
  `pending` at attempt 0 with the outbox row already dispatched, so they
  are recovered only if the caller retries the 500.
- Evidence: `workers/webhooks/wrangler.jsonc` consumer
  `"max_retries": 100`; `src/webhooks/webhooks-worker.ts`
  `message.retry({ delaySeconds: RETRY_AFTER_CRASH_SECONDS })`;
  `src/events/events-routes.ts` resend sends after the transaction.
- Fix: Lower `max_retries` (5 at 150 seconds already spans the 2-minute
  claim window several times), add a dead-letter queue or mark the
  delivery failed on the last retry, and state the per-event bound with
  crash retries and resends counted.

### V17-5: Single-writer check misses schema-qualified inserts

- Severity: minor
- Finding: `check-codes.mjs` matches `insert into events` and
  `insert into "events"` but not `insert into public.events` (or
  `public.event_outbox`), so a later writer can skip the KV marker and
  pass lint.
- Evidence: Probe file with ``INSERT INTO public.event_outbox (id) values (1)``
  passes `node scripts/check-codes.mjs`; the unqualified form fails.
- Fix: Allow an optional `"?public"?\.` before the table name in
  `EVENT_INSERT`, or enforce in the database (no direct `INSERT` on the
  two tables for `pfp_app`, with `recordEvent` calling one security
  definer function).

### V17-6: Unit 4 body still states the 211-operation bound

- Severity: minor
- Finding: The Unit 4 section keeps "at most 3 + 16 x 13 = 211 Queues
  operations" while the build uses 531, given only under Deviations.
  Principles rule 2 asks the plan to state the number; a reader of the
  Unit 4 section gets the wrong one.
- Evidence: plan.md Unit 4, "Paid operations per event"; Deviations,
  "Paid operations per event, as built".
- Fix: Point the Unit 4 sentence at the deviation, or restate it with the
  built figure (and V17-4's retry count).

## Response

All six findings fixed in the commit that adds this Response, on
`claude/unit-4-webhooks`. No policy file changed; no data model change
(one new function in `webhooks-functions.sql`, no table or column, so no
migration or generator change). Runs on that commit: `pnpm typecheck`
exit 0; `pnpm lint` exit 0; `pnpm test` 38 files and 269 tests pass;
`pnpm test:concurrency` 4 files and 4 tests pass; `pnpm test:e2e --trace
off` with the 1243 headless shell, 5 of 5 pass.

- V17-1, fixed as proposed. `transitionSignatureRequest` refunds every
  open line on `canceled` only. On `expired` it calls
  `settleChargesOnExpiry`, which settles the lines that settle on first
  return or expiry (`settles_on first_return_received`: `pages`, the
  Base line, and `unbranded`, an add-on to the base whose work is done
  once mailed), then refunds the rest, which can only be lines whose
  work can no longer happen (attestation, once plan C prices it). The
  comment in `src/billing/billing-contract.ts` checks every line type
  against the parent's Billing table (decision 13, and its test "an
  expired one refunds attestation only"): Base, unbranded, Attestation,
  Hold, Outbound mail, Return envelope, Release. New test in
  `advance-signature-request.test.ts`: two unbranded requests with a
  synthetic attestation line; `advance` to `expired` leaves `pages` and
  `unbranded` settled and attestation refunded, and a cancel refunds all
  three. With the old rule the test fails.
- V17-2, fixed as proposed. `relayFetch` takes `redirects: 'refuse'`
  (the 3xx is the answer), and `createRelayServer` passes it.
  `createRelayServer` accepts an optional resolver and connector, so the
  new test in `relay-server.test.ts` runs a connector that answers 307 to
  another host: the relay answers `{ "status": 307 }` and exactly one
  connection was made. Without the option the test fails.
- V17-3, fixed as proposed. `relayFetch` holds one deadline
  (`RELAY_DEADLINE_MS`, 10 s) from the first lookup to the last byte,
  across hops, and passes its signal to the connector; the pinned
  connector destroys the request and the answer stream when it aborts,
  and no longer sets Node's idle `timeout`. The Worker's relay call
  carries `AbortSignal.timeout` (`RELAY_CLIENT_TIMEOUT_MS`, 15 s, well
  inside the 2-minute claim window). Tests: `relay-guard.test.ts`, a
  first hop that answers 307 after 150 ms and a second that never
  answers end at the 200 ms deadline (a per-hop timeout would take 350
  ms); `connect-pinned.test.ts`, a TLS server dripping a byte every 50
  ms is dropped when the signal aborts; new `relay-contract.test.ts`, a
  relay that never answers ends the client's call at its timeout.
- V17-4, fixed as proposed. The consumer's `max_retries` is 5 (150 s
  apart), with dead-letter queue `pfp-webhooks-dlq`, consumed by the same
  Worker (`workers/webhooks/wrangler.jsonc`, so `wrangler dev` runs it
  locally too; the runbook note lists the new queue). Its handler,
  `handle-dead-letter.ts`, calls the new `delivery_dead_letter`, which
  fails the delivery and clears `claimed_at` and `next_attempt_at` when
  it is still pending at the attempt the message named; a dead outbox
  message is logged and left to the sweeper. The test harness models the
  retry count and the dead-letter move. Resend now touches the KV marker
  before its transaction, `event_resend` puts the outbox row back to
  undispatched with `enqueued_at` now when it returns any delivery, and
  a failed send after commit is logged and still answers 202: the
  sweeper re-enqueues the row about 5 minutes later and the consumer
  sends the deliveries never attempted, then marks it dispatched. Tests:
  in `webhook-delivery.test.ts`, a delivery whose signing always crashes
  ends `failed` with no claim after one dead letter and nothing pending;
  a resend an hour after the create whose queue send is refused is
  delivered through the sweeper. `worker-config.test.ts` checks
  `max_retries` and the dead-letter queue against the constants. The
  operations ceiling is recomputed with crash retries and resends: at
  most 64 + 16 x 96 = 1,600 Queues operations and 1,056 fetches per
  event, and at most 1,600 more per resend (derivation under Deviations,
  "Paid operations per event, as built").
- V17-5, fixed as proposed. `EVENT_INSERT` in `check-codes.mjs` allows
  an optional schema, quoted or not, with spaces around the dot, and a
  Drizzle table interpolated into raw SQL (`insert into
  ${eventOutboxTable}`), and needs the name to end there. Probe (a file
  in `src/`, removed after): caught `INSERT INTO public.event_outbox`,
  `insert into public.events`, `insert into "public"."events"(`,
  `insert into "public" . "event_outbox"`, `insert into "events"`,
  `insert into events(`, `insert into ${eventOutboxTable}` and `insert
  into app.events`; not flagged: `insert into events_archive` and
  `insert into webhook_events`.
- V17-6, fixed. The Unit 4 section's "Paid operations per event" now
  states the built figure (1,600 operations, 1,056 fetches, 6 and 1
  typically) with its short derivation and points to the full one under
  Deviations, which is rewritten step by step with crash retries, the
  dead-letter queue, sweeper re-sends and resends counted.
