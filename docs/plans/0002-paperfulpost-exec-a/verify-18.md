# Verification 18: Plan 0002 paperfulpost exec A (unit 4, round 2)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `72d2e7d..1f46db3` (one commit, `claude/unit-4-webhooks`, PR 6) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | PASS (0 blockers, 0 majors, 1 minor) |

Scope, as briefed: a narrow re-verification of V17-1 to V17-6 against
the diff of 1f46db3 (fix closes the finding, a test fails without it, no
new defect), and a judgement on three behaviour changes the fixer
flagged: (a) `unbranded` settles on expiry; (b) every resend costs one
extra sweeper pass; (c) a dead-lettered outbox message is only logged
and left to the sweeper. Not a full re-audit of unit 4.

Runs on 1f46db3 (main checkout, clean tree): `pnpm typecheck` exit 0;
`pnpm lint` exit 0 (ESLint, dependency-cruiser, codes, em-dash, copy,
glossary and Knip pass); `pnpm test` 38 files, 269 tests pass;
`pnpm test:concurrency` 4 files, 4 tests pass; `pnpm test:e2e --trace
off` 5 of 5 pass (with `PLAYWRIGHT_CHROMIUM_PATH` set to the 1243
headless shell).

Mutations (each reverted with `git checkout -- src`; `git status` clean
afterwards), run against the named test file:

| # | Mutation | Result |
|---|---|---|
| M1 | `expired` refunds every open line again (old rule) | `advance-signature-request.test.ts` fails |
| M1b | Expiry settles only the `pages` line, so `unbranded` is refunded | same test fails |
| M2 | `createRelayServer` without `redirects: 'refuse'` | `relay-server.test.ts` 307 test fails |
| M3a | A fresh 10 s deadline per hop instead of one across hops, no race | `relay-guard.test.ts` deadline test fails |
| M3b | Pinned connector ignores the signal | `connect-pinned.test.ts` drip test times out |
| M3c | Pinned connector without the response-side abort listener only | survives: equivalent, since destroying the request destroys the socket the response reads from, and the promise is already rejected |
| M3d | Relay client without `AbortSignal.timeout` | `relay-contract.test.ts` times out |
| M4a | `delivery_dead_letter` updates nothing | dead-letter test in `webhook-delivery.test.ts` fails |
| M4b | `event_resend` leaves the outbox row dispatched | resend-through-sweeper test fails |
| M4c | Resend does not touch the KV marker | resend-through-sweeper test fails (gate closed) |
| M4d | Harness retries crashes 1,000 times (no dead letter) | dead-letter test fails |

V17-5 probe (a throwaway file in `src/`, removed after): `check-codes.mjs`
now fails on `INSERT INTO public.event_outbox`, `insert into
"public"."events"(`, `insert into  public . events`, `insert into
"public".event_outbox`, `insert into pg_temp.events`, `insert into
"Events"`, `insert into ${eventOutboxTable}`, `insert into ${ eventsTable
}` and `tx.insert(eventOutboxTable)`; it passes `insert into
events_archive` and `insert into webhook_events`. Only a comment between
`insert` and `into` (`insert/**/into events`) slips through, which is
contrived; not a finding.

Probe for (c), a throwaway test in `src/webhooks/` (removed after): a
request with one endpoint, then the outbox message's pass fails its send
6 times (`queue.failNext(6)`), so Queues' model moves it to the
dead-letter consumer. Inside the window: dead letters hold the outbox
message, the row is undispatched and its delivery pending at attempt 0;
one `sweep()` returns 1 and the drain delivers it (delivery `succeeded`,
row dispatched). Past the window (3 hours later): `sweep()` returns null
and the row stays undispatched; the next request create reopens the
window, the sweep after it returns 1 and the first event is delivered
too.

## Prior findings

- V17-1, fixed. `applyCharges` (`src/requests/requests-contract.ts:104`)
  refunds open lines on `canceled` only; on `expired` it calls
  `settleChargesOnExpiry` (`src/billing/billing-contract.ts:120`), which
  settles `settles_on first_return_received` lines, then refunds the
  rest. The new `advance` test asserts expiry leaves `pages` and
  `unbranded` settled and a synthetic attestation refunded, and cancel
  refunds all three; M1 and M1b fail it.
- V17-2, fixed. `relayHops` returns the 3xx as the answer when
  `redirects` is `refuse`, and `createRelayServer` passes it
  (`src/relay/relay-server.ts:63`). The new test makes one connection
  and gets `{ "status": 307 }`; M2 fails it.
- V17-3, fixed. `relayFetch` holds one `AbortController` from the first
  lookup to the last byte, across hops, raced against the deadline and
  aborted in `finally`; the race subscribes to the deadline promise, so
  its later rejection is handled. The pinned connector no longer sets
  Node's idle `timeout` and destroys the request on abort; the Worker's
  relay call carries `AbortSignal.timeout(15 s)`. Tests for each part;
  M3a, M3b and M3d fail them. The relay-guard test asserts under 320 ms
  for a 200 ms deadline, a narrow margin on a loaded runner, but it
  passed every run here.
- V17-4, fixed, with V18-1 below on what the shorter retry budget leaves.
  `max_retries` is 5 with dead-letter queue `pfp-webhooks-dlq`, consumed
  by the same Worker (`workers/webhooks/wrangler.jsonc:72-79`), and a
  config test pins both to the constants. `delivery_dead_letter` fails
  the named attempt and clears the claim. Resend touches the marker
  before its transaction (`src/events/events-routes.ts:115`),
  `event_resend` sets the outbox row back to undispatched with
  `enqueued_at` now, and a send failing after commit is logged and
  answered 202. The operations ceiling is restated with crash retries
  and resends. M4a to M4d fail the new tests.
- V17-5, fixed. Probe above.
- V17-6, fixed. The Unit 4 section's "Paid operations per event" states
  1,600 operations and 1,056 fetches with a short derivation and points
  to the full one under Deviations; the arithmetic checks out (3 per
  message, 8 with 5 crash retries, 16 when dead-lettered; 4 x 16 + 16 x
  (10 x 8 + 16)).

## Judgements on the flagged behaviour changes

(a) `unbranded` settles on expiry: agrees with the parent. The Billing
table (decision 13, identical in `docs/plans/0001-paperfulpost/plan.md`
and the sibling `docs/plans/0006-paperfulpost/plan.md`) has no
`unbranded` row, so this is an inference, but two rules settle it: "A
line settles when its work is done: the base when the first envelope is
received or the request expires", and the test line "an expired one
refunds attestation only" (0006 plan, line 1251). Refunding `unbranded`
on expiry would break that test line. Its work (the unbranded print) is
done at create, like the base it modifies. The plan's Unit 4 text and
the comment in `billing-contract.ts` say this openly, so Rafael can see
and overturn it; it does not need to block.

(b) One extra sweeper pass per resend: acceptable and bounded. The pass
is one outbox message (3 operations) and two short transactions that
find nothing to send when the resend's own send worked. The larger cost
is that the marker touch keeps the sweeper querying the database for 15
minutes, so an isolated resend keeps Neon awake about 20 minutes instead
of about 5. That is the same as any other state change, is
traffic-driven rather than idle cost, and the resend route is
authenticated and rate limited. One observation: the marker is touched
before `event_resend` runs, so a resend of an unknown event ID (404) also
opens the window. A caller could keep the database awake with one such
call every 15 minutes, but any authenticated GET every 5 minutes already
does that, so this adds no new class of cost.

(c) A dead-lettered outbox message is recovered, and nothing is lost.
`outbox_pending` selects any undispatched row whose `enqueued_at` is more
than 5 minutes old, with no age limit. The dead-lettered pass changes
neither `dispatched_at` nor `enqueued_at`. Deliveries recorded but never
sent are picked up by `outbox_unsent_deliveries` on the next pass. The
probe confirms both cases above. The only limit is timing: once the
15-minute window after the last state change closes, the row waits for
the next state change anywhere (the marker is global) before it is
swept. Meanwhile the event can still be polled and resent. This trade-off
was already in the approved idle-sweeper design (R2-1).

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | Each fix has a test that fails under its mutation (table above). The new tests would catch real regressions. |
| 2 | Security and privacy controls implemented | Pass | Relay refuses redirects and has one deadline across hops; single-writer check covers qualified and interpolated names. New logs carry codes and queue names only. |
| 3 | Migration, rollback, generator changes | N/A | No table or column change. One new function, granted to `pfp_queue_webhooks` and listed in `function-grants.json`. |
| 4 | Non-lint conventions | Pass | Comments cite the findings; no em-dashes. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | The dead-letter queue costs nothing idle. No new package, no policy file touched. |
| 6 | Deviations listed | Pass | Billing on expiry, relay redirects and deadline, crash retries and dead letter, resend recovery and the recomputed bound are all in the Unit 4 text or Deviations. |
| 7 | `Plan:` trailers present | Pass | 1f46db3 carries `Plan: docs/plans/0002-paperfulpost-exec-a/plan.md`. |

## Findings

### V18-1: The dead-letter consumer has no fallback, so a database outage over about 25 minutes still strands deliveries

- Severity: minor
- Finding: V17-4's fix ends a crashing delivery chain in the dead-letter
  consumer, which needs the database to run `delivery_dead_letter`. The
  likeliest reason a chain crashes six times is that the database
  (Neon or Hyperdrive) is unreachable. When that happens, the
  dead-letter message also fails 6 times, 150 seconds apart. The
  dead-letter consumer has no dead-letter queue of its own, so Queues
  then deletes the message. The delivery is left `pending` at attempt
  n - 1 (or claimed at n), and nothing re-sends it:
  `outbox_unsent_deliveries` only covers attempt 0 of an undispatched
  row. Before this commit, a chain survived about 4 hours of outage
  (`max_retries: 100`). Now it survives about 12.5 minutes before the
  delivery is marked `failed` without the receiver being tried, and
  about 25 minutes before it is stranded. That is the outcome V17-4 set
  out to prevent, now on a shorter outage. Resend still recovers it by
  hand. Polling is unaffected.
- Evidence: `workers/webhooks/wrangler.jsonc:76-79` (the
  `pfp-webhooks-dlq` consumer: `max_retries: 5`, no
  `dead_letter_queue`); `src/webhooks/webhooks-worker.ts:101` (a failed
  dead-letter message is retried like any other);
  `src/webhooks/handle-dead-letter.ts:24` (the only recovery is a
  database call). By reading; the test harness does not model a failing
  dead-letter consumer (`setup-app.ts` awaits `handleDeadLetter`
  directly).
- Fix: Give the dead-letter consumer a long retry budget (for example
  `max_retries: 100` at 150 seconds, about 4 hours, the old tolerance).
  Its reads happen only while the database is failing. Count them in the
  operations bound. Alternatively, let the sweeper, while its window is
  open, also re-enqueue pending deliveries whose `next_attempt_at` or
  `claimed_at` is long past. That would recover them after any outage
  once the next state change opens the window.

Observations, not findings:

- The Worker's queue handler picks `handleDeadLetter` by `batch.queue`
  (`src/webhooks/webhooks-worker.ts`). No test covers that branch. The
  code is correct, and the config test pins the queue names.
- The bound's "at most 3 more [sweeper re-sends] after the last state
  change" (plan.md line 1197) counts from the last state change
  anywhere, since the marker is global. If an outbox pass keeps failing
  while other accounts keep writing, the sweeper keeps re-sending that
  row every 5 minutes, at 16 operations each, driven by traffic. No such
  persistent failure is reachable in the code today, because
  `outbox_targets` and `delivery_record` agree within one transaction.
- `delivery_dead_letter` also fails a delivery claimed by a duplicate
  copy of the same attempt less than 2 minutes earlier. That copy's
  `delivery_finish` then does nothing, so a sent attempt can be recorded
  `failed`. This needs a duplicate first-attempt message to be in flight
  at the moment its sibling dead-letters, which is very unlikely; a
  resend corrects it.

## Verdict

PASS. V17-1 to V17-6 are closed, each with a test that fails without
the fix. The three flagged behaviour changes are sound: (a) matches the
parent's Billing rule and its test line, (b) is bounded and
traffic-driven, and (c) loses nothing, which the probe confirms. V18-1
is a minor follow-up on the dead-letter consumer's retry budget and does
not block the merge of unit 4.

## Response

- **V18-1:** fixed. The dead-letter consumer now retries up to 100 times,
  150 seconds apart, about 4 hours (`WEBHOOK_DEAD_LETTER_MAX_RETRIES` in
  `src/webhooks/webhooks-contract.ts`, `workers/webhooks/wrangler.jsonc`,
  pinned by `src/env/worker-config.test.ts`). The operations bound is
  recomputed in the plan: at most 3,100 Queues operations per event (was
  1,600), with the extra only reachable during an outage. Fetches are
  unchanged at 1,056.
