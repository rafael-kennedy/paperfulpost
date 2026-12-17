# Verification 34: Plan 0002 paperfulpost exec A (verify-33 fixes, event log position)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, "Unit 16 execution (2026-12-17)" and Deviations "Event log position" |
| Commits | `9c806ec`, `5c702d7` (verify-33 fixes and response), `c92108b` (event log position) on `claude/unit-16-devtools`, PR 10 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write these commits) |
| Date | 2026-12-17 |
| Verdict | FAIL (0 blockers, 1 major, 5 minors) |

Scope, as briefed: (A) a narrow re-verification of V33-1 to V33-10, each
fix closing its finding with a test that goes red when the fix is
reverted, and no new defect, with attention to the MCP confinement, the
CLI key handling and http refusal, and `listen`'s cursor; (B) a full
review of `c92108b`: migration 0008 and its down file, generators,
column grants, the horizon query and three-column cursor, the
correctness argument, the new transaction timeouts, cross-tenant denial
of service, and index use on Postgres 16.

## Runs

On `c92108b`, tree clean, local Postgres 16.15 started for the runs and
stopped after:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 (root, `packages/paperful`, `packages/paperful-mcp`) |
| `pnpm lint` | exit 0 (two knip configuration hints, not errors) |
| `pnpm test` | exit 0, 60 files, 414 tests, 57.7 s |
| `pnpm test:concurrency` | exit 0, 6 files, 7 tests |
| `pnpm test:python` | exit 0, 11 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 7 of 7, including `@critical @devtools` |
| `pnpm db:generate` | "No schema changes, nothing to migrate" (snapshot 0008 matches the schema) |

The full suite ran after the late `run-cli.ts` change (it is in
`9c806ec`, which is what ran). Probes are in `/tmp/v34`
(`tools/mut.py`, `tools/probe.mts`, `populate.sql`, `explain.sql`). No
wrangler, workerd, webhook-receiver or vite process was left running.
`git status` was clean after every mutation.

## Part A: verify-33 fixes

| Finding | Closed? | Mutation (fix reverted or weakened) | Result |
|---|---|---|---|
| V33-1 `listen` cursor | yes | forward on the first pass too | red (3 tests) |
| | | the old clock comparison put back | red (2) |
| | | cursor never advanced | red (3) |
| V33-2 MCP `file_path` | partly, see V34-1 | containment check removed | red |
| | | `realpath` removed | red |
| | | `isFile` check removed; size check removed; `%PDF-` check removed | each red |
| | | `O_NONBLOCK` removed (FIFO) | red (hangs, test times out) |
| | | `O_NOFOLLOW` removed | green: `realpath` already resolved the last component, so the flag only matters in a race (V34-2) |
| | | read bound `end` set to `Infinity` | green: no test grows the file after the check (V34-2) |
| V33-3 Python `str` | yes | `str` starting with `file_` or `https://` only as JSON (the old rule) | red |
| V33-4 patterns | yes | `stripRegexFlags` returns the value unchanged | red (2) |
| V33-5 lint scope | yes | package console ban off | red |
| | | classes allowed in every package file | red |
| | | dependency-cruiser rule target emptied | red |
| V33-6 `npx` | yes | `pnpm -s paperful login` back to `npx paperful login` | red |
| V33-7 `listen` alarms | yes | localhost check removed | red (4) |
| | | `(\/|$)` anchor dropped (`localhost.example.com`) | red (3) |
| V33-8 redirects | yes | `redirect: 'manual'` removed | red |
| V33-9 examples | yes | `import os` removed from the quickstart | red |
| | | `undefined` secret override honoured again | red |
| V33-10 CLI edges | yes | login positional refused, removed | red |
| | | http to any host allowed; login's URL check removed | each red |
| | | `logs tail --follow` stop removed; own polls counted as activity | each red |
| | | `hideKeys` and the positional message both removed | red |
| | | `hideKeys` alone, or the positional message alone, removed | green: each covers the other, as designed |
| | | `PaperfulConnectionError` branch in `guardAPI` removed | green: `runCLI`'s catch-all still exits 1, only the message changes |
| | | retries sleeping through `environment.sleep` removed | green: no test interrupts a retry with Ctrl-C |

The last two greens are redundant paths, not gaps that lose a property.

What holds, beyond the table:

- **`listen`** (`listen-command.ts:53-62`): the first pass only moves the
  cursor and sets `skippedToNewest` after the whole list; a failure in
  the middle keeps the cursor and resumes; later passes forward every
  event the cursor yields; no clock is compared with `created`. With
  `c92108b` the cursor is sound against late commits too (Part B). The
  first pass walks the whole retained log; test mode is capped at 50
  creates a day and `RL_API_POLLING` allows 100 calls in 10 s, so this is
  seconds.
- **CLI keys and http** (`cli-client.ts:32-42`, `login-command.ts:96-100`):
  `checkAPIURL` runs for `login` and for every command, after the URL is
  picked from flag, environment or config, so a config written with a
  remote `http:` URL is refused too. WHATWG URL normalises `0x7f.0.0.1`
  and friends to `127.0.0.1` (loopback anyway); `localhost.`, `127.0.0.2`
  and `localhost@host` are refused. Parse errors never print a key
  (`run-cli.ts:57-81`).
- **MCP refusals** are tool errors with nothing sent; the handle is
  closed in `finally`; Windows has no `O_NOFOLLOW` or `O_NONBLOCK`
  (Node gives `undefined`, OR-ed as 0, no throw), and a path on another
  drive makes `relative` absolute, which is refused. On a
  case-insensitive filesystem both the root and the target go through
  `realpath`, and a case mismatch can only produce `..` (refused), so it
  fails closed.
- **Python** sends every `str` as JSON; `to_upload_source` raises on a
  `str`.

## Part B: event log position (`c92108b`)

### Correctness argument

The argument in Deviations holds. I tried to construct a skip in each
case briefed, against PG 16 `GetSnapshotData`:

- **Late writer with an early ID.** A transaction that takes its ID
  early (any write) and writes its event late has the lowest ID, so it is
  the horizon until it ends; nothing above it is listed meanwhile.
  Covered by the concurrency test's "writes late" case.
- **Savepoints and subtransactions.** `pg_current_xact_id()` returns the
  top-level ID inside a subtransaction, and a subtransaction ID is
  assigned only after its parent's, so it can never be below a running
  parent. Snapshot `xmin` is computed from top-level IDs; subxid
  overflow does not change it.
- **SECURITY DEFINER functions** run in the caller's transaction and
  stamp its ID. No function inserts events; only `definer_owner` (no
  login) may update `transaction_id`, and the one definer update of
  `events` (`requests-functions.sql:79`) touches `snapshot_sealed` only.
  A write from another transaction context (dblink, a background worker)
  would stamp that transaction's own ID, which is the one that commits.
- **Two-phase commit.** A prepared transaction stays in the proc array
  with its ID, so it holds the horizon (stalls, not skips). Not used.
- **Snapshot exclusions.** `GetSnapshotData` leaves out the caller's own
  ID and those of backends in VACUUM or logical decoding. Neither writes
  events, and the polling transaction writes none, so none of these can
  hide an event writer.
- **Equal `created_at` and equal `transaction_id`.** Only rows of one
  transaction share an ID; they commit together and `id` breaks ties.
  `recordEvent` still makes `created_at` strictly increase per account
  and mode, reading `events_account_idx`, which is therefore still used.
- **`ending_before`.** From a listed cursor C, every row before C has an
  ID at most C's, below the horizon when C was listed, so the backward
  page is already settled. From an unlisted cursor (an ID from a webhook)
  `starting_after` can skip whatever sorts before it; the new list
  description and the webhooks guide's Polling section say to use a
  cursor the list returned. The same was true under the old order.
- **Pre-migration rows** all take the migration's ID (stable default,
  fast default, no rewrite); `ADD COLUMN` takes an access exclusive lock,
  so any earlier writer of `events` has ended, and a transaction with an
  earlier ID that writes after the lock is released holds the horizon
  below the migration's rows until it ends.

The concurrency test's two cases each go red with their part removed
(horizon dropped; order back to `created_at`; `xmin` swapped for `xmax`;
the cursor compares only the last position column). The horizon is
computed from `pg_current_snapshot()`, the active snapshot of the same
statement that reads the rows.

### Grants and generators

As `pfp_app` with a valid key: an insert naming `transaction_id` and an
update of it are both refused (`permission denied for table events`);
the insert without it succeeds. `pfp_intake_dev` cannot update it.
`has_column_privilege` for `UPDATE` or `INSERT` on the column is false
for every `pfp_*` role and login, true only for `definer_owner` and the
owner. Widening either grant back to the table turns
`database-catalog.test.ts` red. `generateEvent` omits the column, so
seeded rows take the seeding transaction's ID. The down file drops the
index and column; the rollback test runs it.

### Index use (Postgres 16.15)

3 M events over 30 days and 1,000 accounts (about 260 k in the queried
account and test mode), `ANALYZE`d, queried as `pfp_app` under its row security, the query shape drizzle
emits:

| Query | Plan | Time |
|---|---|---|
| poll, `starting_after` | Index Scan on `events_position_idx`, every predicate (RLS, horizon, row compare, retention) an Index Cond, cursor via `events_pkey` InitPlan | 0.8 ms, 78 buffers |
| `ending_before` | Index Scan Backward, same | 0.7 ms, 80 buffers |
| first page, no cursor | Index Scan on `events_position_idx` | 0.4 ms, 49 buffers |
| first page, 300 k rows older than 30 days present | same plan | 25 ms, 5,479 buffers (V34-5) |

`xid8lt`, `xid8gt`, `timestamptz` and `text` comparisons are leakproof,
and the horizon function has no column argument, so row security does
not stop them being index conditions.

### Timeouts in `runInTransaction`

`set_config(..., true)` works for both: on PG 16 a `pg_sleep` past a
local `statement_timeout` is cancelled, and a transaction idle past a
local `idle_in_transaction_session_timeout` is ended with `FATAL`
(the connection is dropped); neither setting outlives the transaction.
No legitimate path holds a transaction for 30 s: streamed uploads, the
PDF survey and stamping (in the PDF Worker, no database), mail, the
intake's result build and webhook sends all run between transactions
(`create-signature-request.ts:293-345`, `files-routes.ts:114-133`,
`deliver-webhook.ts:48-92`, `complete-intake.ts:41-111`); inside a
transaction there are only statements, vault calls and a queue send.
There is no purge job yet. No test fails when the timeouts are removed
(V34-3).

## Findings

### V34-1: unset, the MCP files directory is the working directory, which desktop clients set to `/`

- Severity: major (V33-2's exfiltration path stays open in a common
  default configuration)
- Finding: `mcp-main.ts:17` falls back to `process.cwd()` when
  `PAPERFUL_MCP_FILES_DIR` is unset. Desktop MCP clients start stdio
  servers with an arbitrary working directory, `/` on macOS for Claude
  Desktop (the MCP debugging guide warns about this), and a coding agent
  starts it in the project or home directory. With a root of `/`,
  `relative()` never yields `..`, so the confinement accepts every path
  on the machine; only the regular-file, 100 MB and `%PDF-` checks
  remain. PDFs are exactly the sensitive files here (contracts, tax
  returns, medical letters), which is V33-2's own example
  (`~/Documents/anything.pdf`). The guide's sample sets the variable,
  but leaving it out fails open with no warning.
- Evidence (`/tmp/v34/tools/probe.mts`): `openConfinedPDF('/',
  '/tmp/v34/mcp/outside/h.pdf')` opens and streams the file.
- Fix: no default. Refuse `file_path` with a tool error naming
  `PAPERFUL_MCP_FILES_DIR` when it is unset (or refuse to start when it is
  unset), and refuse a root that is a filesystem root or the user's home
  directory. Add a test for each, and say in `mcp.md` that `file_path`
  is off until the variable is set.

### V34-2: the confinement is racy against a local writer, and two of its guards have no alarm

- Severity: minor (needs a process that can write inside the files
  directory, which could read the file anyway in most setups)
- Finding: `open-confined-pdf.ts:32` resolves the path with `realpath`
  and `:61` opens that string later. `O_NOFOLLOW` covers only the last
  component, so swapping an intermediate directory for a symlink between
  the two calls opens a file outside the root. A hardlink inside the root
  to a file outside is accepted (it is a file in the directory). Removing
  `O_NOFOLLOW`, or the size bound on reads (`:72`), leaves every test
  green.
- Evidence: a same-process swapper flipping `root/sub` between a
  directory and a symlink to `outside/sub` got
  `%PDF-SECRET-OUTSIDE` back once in 3,000 calls (2,801 refused, 198
  inside).
- Fix: after the open, check the handle, not the name: on Linux
  `readlink('/proc/self/fd/N')` and require it inside the root; elsewhere
  `realpath` again and require the same `dev` and `ino` as
  `handle.stat()`. Say in `mcp.md` that the directory must not be
  writable by other processes, and that a hardlink in it counts as a file
  in it. Add a test that a file grown after the check sends only the
  checked size.

### V34-3: no test holds the transaction timeouts the horizon bound relies on

- Severity: minor (tests as alarms)
- Finding: deleting both `set_config` timeout calls
  (`database-contract.ts:62`) leaves `pnpm test` and the concurrency
  suite green. Deviations names these timeouts as what bounds how long
  an app transaction holds every tenant's event list.
- Fix: in a database test, inside `runInTransaction`, assert
  `current_setting('statement_timeout')` and
  `current_setting('idle_in_transaction_session_timeout')` are `30s`, or
  in the concurrency suite, with the limit injected small, that an idle
  `pfp_app` transaction is ended and a later poll lists past it.

### V34-4: the horizon is instance-wide, with no measure or alert, and only app transactions are bounded

- Severity: minor (a stall, never a skip; recorded in Deviations)
- Finding: any transaction holding an ID anywhere on the Postgres
  instance (any database on the compute) holds every tenant's
  `GET /v1/events`. App transactions are bounded only per statement and
  per idle gap, so one tenant can hold the horizon for about
  (statements in a transaction) x 30 s, for example creates queued on
  the per-account `pg_advisory_xact_lock` (`create-signature-request.ts:52`)
  each waiting up to 30 s. Sessions outside `runInTransaction` (an
  operator's `psql`, a migration, `CREATE INDEX CONCURRENTLY`, a future
  purge job, a forgotten prepared transaction) are not bounded at all,
  and nothing reports the lag, so a stuck session silently stops
  polling for every account while webhooks keep flowing.
- Fix: set `idle_in_transaction_session_timeout` (and
  `statement_timeout`) on the login roles with `ALTER ROLE`, so a path
  that skips `runInTransaction` is bounded too; record the horizon's age
  (`max(age(backend_xid))` from `pg_stat_activity`, plus
  `pg_prepared_xacts`) and alert past a minute in plan B's monitoring;
  move to `transaction_timeout` once on Postgres 17, which Neon offers.

### V34-5: a page from the start of the log scans every expired event of the account

- Severity: minor (performance, until a purge exists)
- Finding: `events_position_idx` (`events-schema.ts:37`) puts
  `transaction_id` before `created_at`, so the 30-day filter
  (`events-routes.ts:99`) can no longer bound the scan: a list with no
  cursor, or a cursor near the start, walks every older row of the
  account and mode in the index. Events are never deleted today (no
  purge job), so the cost grows with the account's lifetime. `listen`'s
  first pass and any new poller start there.
- Evidence: with 300 k rows older than 30 days for the account, the
  first page took 25 ms and 5,479 buffers, against 0.4 ms and 49 without
  them.
- Fix: the events purge after 30 days (plan B's purge jobs), or until
  then start a cursorless list from the oldest retained position
  (`transaction_id >= (select min(transaction_id) from events where
  created_at >= since)` per account and mode, which `events_account_idx`
  answers).

### V34-6: package library code may still write to the process directly

- Severity: minor
- Finding: the V33-5 rule (`eslint.config.mjs:103-111`) bans `console.*`
  in package library code, but `process.stdout.write` and
  `process.stderr.write` pass, so a key or webhook secret can still be
  written to an integrator's terminal or logs from the SDK. Only
  `cli-main.ts` uses them today.
- Fix: add `{ object: 'process', property: 'stdout' }` and `stderr` to
  the same `no-restricted-properties` list (the binaries already have it
  off), and a probe line in `package-lint-rules.test.ts`.

## Verdict

FAIL: one major. The ten verify-33 fixes are in and their tests go red
when the fixes are reverted. But with `PAPERFUL_MCP_FILES_DIR` unset the
MCP server is confined to its working directory, which is `/` under a
desktop client, so V33-2's path to any PDF on the machine stays open by
default (V34-1). The event log position change is correct: I found no
way to make a poll skip an event, the grants hold, generators and the
down file are in place, and the list uses its index. Five minors: the
confinement race and two silent guards (V34-2), no alarm on the
transaction timeouts (V34-3), the unmeasured instance-wide horizon
(V34-4), expired rows scanned from the start of the log (V34-5) and
`process` writes in package code (V34-6).

## Response

All six findings are fixed. Each fix has a test that went red with the
fix reverted and green with it restored. Postgres 16 was started for
the runs and stopped after.

| Finding | Fix | Test, and the mutation that turns it red |
|---|---|---|
| V34-1 | `mcp-main.ts` has no default: `filesDirectory` is the variable or undefined. `openConfinedPDF` refuses every `file_path` when it is unset or empty (`file_path is off: PAPERFUL_MCP_FILES_DIR is not set ...`), and refuses a directory whose real path is a filesystem root, the home directory or a folder that holds it (so a link to one of them too). The server still starts; `file` and `get_signature_request` work. `docs-site/guides/mcp.md` says `file_path` is off until the variable is set. | `create-mcp-server.test.ts`, "refuses every file_path with no files directory, or one that is a filesystem root, the home directory or holds it, and still sends file" (unset, empty, `/`, home, its parent, a link to home): red with the old `open-confined-pdf.ts`, and red with only the root and home check disabled. |
| V34-2 | After the open, on Linux the handle's `/proc/self/fd/N` link must be inside the directory. Elsewhere Node has neither that nor `openat`, and a re-`realpath` plus `stat` comparison can be raced the same way (forced on Linux, it leaked 1 in a few hundred tries), so `file_path` must name a file directly in the directory, whose only folder is then the directory itself, and the handle's device and inode must match `lstat` of that name. A file with `nlink > 1` is refused. Reads stop at the size checked at open (as before, now tested). The guide and the module comment say the directory and its parents must not be writable by untrusted processes. | `open-confined-pdf.test.ts`: the race probe, with the swapper in a child process and at most 4,000 attempts (red within about 100 attempts with the handle check removed, three runs out of three; green in about 0.5 s with it); the hard link (red with the link count check off); a file grown after the check (red with `end: Infinity`). `/tmp/v34/tools/probe.mts` now prints refusals for the hard link and for `/`, and no outside read in 3,000 swaps. The non-Linux branch is not run by CI; forced on Linux by hand it refused every nested path and passed the other MCP tests. |
| V34-3 | No code change. | `src/database/database-contract.test.ts`: inside `runInTransaction`, for every request role, `statement_timeout` and `idle_in_transaction_session_timeout` are `30s`, and the session's own value is back to `0` after. Red with the two `set_config` calls removed. |
| V34-4 | New `src/database/bound-login-sessions.sql`, run by `applyRoles` after the role files: `ALTER ROLE ... SET statement_timeout = '30s'` and `idle_in_transaction_session_timeout = '30s'` on every login that is a member of a `pfp_` role without a login. That is cluster-level role setup, so no migration. Role settings apply to the login that connects, not to a role it switches to. Checked on Postgres 16: a `pfp_app_login` session shows both at `30s`. The list logs `{"level":"info","metric":"METRIC_EVENTS_HORIZON_HELD","seconds":N}` through `logEvent` when a caught-up list finds a committed event of the account that has waited above the horizon for a minute or more. That is one indexed query, only when there are no more pages, and no new service. `pg_stat_activity`'s instance-wide age is hidden from the request roles without `pg_read_all_stats`, which they should not get. The plan records `transaction_timeout` on Postgres 17, the runbook step for production logins, and the alert in plan B's monitoring. | `database-contract.test.ts`: every `pfp_*_login` has exactly both settings (red with the file left out of `applyRoles`). `events.test.ts`, "logs how long an event has waited above the horizon, past a minute" (red with the log call removed). |
| V34-5 | Every list is bounded below in log order: `transaction_id >` the ID of the account's newest event created a day before the retention window (one row from `events_account_idx` under row security; `'0'` when there is none). That transaction took its ID before it ended, so before the window opened; a retained event's transaction began inside the window and took its ID later. The argument assumes no event-writing transaction lasts a day. The plan records that the 30-day purge stays plan B's fix. | Concurrency suite (Postgres 16), "starts near the retention window": 50,000 expired and 2,000 retained events, `ANALYZE`d. The first page lists the 10 oldest retained events and reads under 100 blocks of `events_position_idx` (`pg_statio_user_indexes`, flushed when its own pool closes): 1 with the bound, 573 without (red). There is no EXPLAIN and no timing. The PGlite suite cannot show it: PGlite's newer index scans skip ahead over the expired range (`Index Searches: 2`), so the test is on Postgres 16 only. |
| V34-6 | `process.stdout` and `process.stderr` join the console in the package `no-restricted-properties` list. The two binaries keep the rule off. | `package-lint-rules.test.ts`: a probe writing to both is clean in `cli-main.ts` and `mcp-main.ts`, and flagged twice in `verify-webhook.ts`, a new SDK file and `create-mcp-server.ts`. Red with the old `eslint.config.mjs`. |

Runs on the fix commit:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 (the same two knip configuration hints) |
| `pnpm test` | exit 0, 62 files, 421 tests, 57.8 s |
| `pnpm test:concurrency` | exit 0, 6 files, 8 tests |
| `pnpm test:python` | exit 0, 11 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 7 of 7 |

Left as recorded in the plan: `transaction_timeout` waits for Postgres
17 on every server; the events purge after 30 days stays plan B's work;
production logins get the session limits when the runbook runs
`bound-login-sessions.sql` after creating them.
