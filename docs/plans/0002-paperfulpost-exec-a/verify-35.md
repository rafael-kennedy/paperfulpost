# Verification 35: Plan 0002 paperfulpost exec A (verify-34 fixes)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, "Unit 16 execution (2026-12-17)", verify-34 follow-ups |
| Commit | `eed7781` on `claude/unit-16-devtools`, PR 10 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write this commit) |
| Date | 2026-12-17 |
| Verdict | FAIL (0 blockers, 1 major, 3 minors) |

Scope, as briefed: a narrow re-verification of V34-1 to V34-6 in
`eed7781`: each fix closes its finding, its test goes red when the fix is
reverted, and no new defect. Focus on the MCP `file_path` confinement,
`bound-login-sessions.sql` as run by `applyRoles`, the horizon metric
query, the V34-5 list bound (any skip is a major) and the V34-6 lint ban.

## Runs

On `eed7781`, tree clean, local Postgres 16.15 started for the runs and
stopped after:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 (the same two knip configuration hints) |
| `pnpm test` | exit 0, 62 files, 421 tests, 57.6 s |
| `pnpm test:concurrency` | exit 0, 6 files, 8 tests |
| `pnpm test:python` | exit 0, 11 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 7 of 7 |

Probes are in `/tmp/v35` (`tools/mut.py` with `tools/muts.json`,
`populate.sql`, `explain*.sql`, `testshape.sql`, `span.sql`,
`owner-probe.sql`). The scratch database `v35` was dropped, the
`auto_explain` role settings used once were reset (`pfp_app_login` is back
to exactly its two limits), and the owner probe ran in a transaction that
was rolled back. `git status` was clean after every mutation. No
wrangler, workerd, webhook-receiver or vite process was left running.

## Mutations

| Finding | Mutation (fix reverted or weakened) | Result |
|---|---|---|
| V34-1 | `mcp-main.ts` back to `?? process.cwd()` | green (V35-4) |
| | unset or empty check removed from `openConfinedPDF` | red |
| | filesystem root and home check off | red |
| | home check off (root check kept) | red |
| | filesystem root check off (home check kept) | green: on this host `HOME=/root`, so `/` holds home and the home check refuses it |
| | parent of home dropped (only `home === root`) | green: the parent of `/root` is `/`, refused as a root; on CI (`/home/runner`) or macOS this case is the one that goes red |
| V34-2 | `/proc/self/fd` check made a no-op | red (race probe, an outside read) |
| | `nlink > 1` check off | red |
| | read bound `end: Infinity` | red |
| | size cap doubled | red |
| | non-Linux branch forced on Linux (both platform tests) | the race test fails only on its `%PDF-inside` count: every nested path is refused, nothing outside is read; the other five MCP tests pass |
| V34-3 | both `set_config` timeouts removed from `runInTransaction` | red |
| V34-4 | `bound-login-sessions.sql` left out of `applyRoles` | red |
| | `logHeldEvents` call removed | red |
| V34-5 | `retained` removed from the list's where clause | red (573 blocks) |
| | `RETAINED_MARGIN_MS = -2 * DAY_MS` (bound two days inside the window) | green in `test:concurrency` and `src/events` (V35-3) |
| V34-6 | `stdout` and `stderr` dropped from the package ban | red |

## What holds

- **MCP `file_path`.** Unset or empty `PAPERFUL_MCP_FILES_DIR` refuses
  every `file_path` with the named message, and `file` still works. A
  directory whose real path is a filesystem root (`parse(root).root`,
  which also covers `C:\`), the home directory or a folder holding it is
  refused, through links too. On Linux the opened handle's
  `/proc/self/fd/N` target must be inside the root; a file renamed out
  after the open is refused, a deleted one still reads the in-root file
  it was, and a missing `/proc` makes `readlink` throw, which the
  `.catch` turns into a refusal (fails closed). Hard links are refused on
  the handle. Reads stop at the size checked at open; the 100 MB cap is
  on the handle's `stat`. Elsewhere, by reading: `checkDirectChild`
  requires `dirname(real) === rootReal` before the open, so the only
  folder on the path is the root itself; `O_NOFOLLOW` covers the last
  name on macOS; on Windows, where `O_NOFOLLOW` is 0, a last-name swap to
  a link is caught by the `lstat(real)` versus `handle.stat()` device and
  inode comparison. I found no remaining path from a model-supplied
  `file_path` to a file outside the directory, given a directory and
  parents not writable by an untrusted process (now documented).
- **Horizon metric.** As `pfp_app` under row security, 1.3 M events,
  the query is an Index Only Scan on `events_position_idx` with every
  predicate an Index Cond, 27 buffers, 0.3 ms, and it runs only when a
  page has no more rows. The log line is
  `{"level":"info","metric":"METRIC_EVENTS_HORIZON_HELD","seconds":N}`:
  no account, key, event or object ID.
- **Login limits on the request logins.** Idempotent (`ALTER ROLE ...
  SET` again is a no-op), `%I` and `%L` quote the names, settings are for
  all databases (`setdatabase = 0`), and on this cluster only the six
  `pfp_*_login` roles carry them. No path on those logins outside
  `runInTransaction` needs a statement over 30 s today. But see V35-1 for
  the production apply.
- **V34-5 correctness.** I tried each case briefed. A retained event's
  `created_at` is `greatest(app_now(), previous + 1 µs)` with `app_now()`
  the transaction's start, so it is at or before the moment its
  transaction takes its ID, and a bump only moves it later, behind
  another event that itself began inside the window. For a retained
  event to sit at or below the bound, either the bound event's
  transaction or the retained event's transaction must have stayed open
  for over a day. Worker and database clock skew would have to approach
  a day. An account with no event before the bound gets `'0'::xid8`,
  below every real ID. Row security keeps the bound per account and mode.
  The one case that does skip is a single transaction ID on both sides of
  the bound (V35-3), which no request path produces.
- **V34-6.** The ban flags `process.stdout` and `process.stderr` in SDK
  and MCP library files and not in the two binaries.

## Findings

### V35-1: `bound-login-sessions.sql` also limits the login that creates the roles, which in production is the owner that runs migrations

- Severity: major (over-broad `ALTER ROLE` on an admin login in the
  production apply the plan prescribes)
- Finding: `bound-login-sessions.sql:17-22` picks every login that is a
  member of any `pfp_` role without a login, from `pg_auth_members`,
  with no look at the kind of membership. On Postgres 16, when a role
  that is not a superuser but has `CREATEROLE` creates a role, it is
  granted that role `WITH ADMIN OPTION` (`inherit false, set false`)
  automatically. The plan says the first-deploy runbook runs this file
  "as a role with `CREATEROLE` and admin option on them", which is the
  Neon owner that also creates the roles and runs `applyMigrations`. That
  login matches, so it gets `statement_timeout = 30s` and
  `idle_in_transaction_session_timeout = 30s` on every later session: a
  migration statement over 30 s (an index build or column rewrite on a
  month of events) is cancelled and the deploy fails, and an operator's
  `psql` transaction is ended after 30 s idle. Locally the roles are
  created by the superuser, so no extra membership exists and
  `database-contract.test.ts` (which only lists `pfp\_%` logins, `:31`)
  cannot see it.
- Evidence (`/tmp/v35/owner-probe.sql`, rolled back): a login
  `v35_owner` with `CREATEROLE` creates `pfp_v35probe` and
  `pfp_v35probe_login`, holds admin option on the existing `pfp_` roles
  as the creator would, and runs the file. Afterwards both `v35_owner`
  and `pfp_v35probe_login` carry
  `{statement_timeout=30s,idle_in_transaction_session_timeout=30s}`.
- Fix: match only memberships a login uses and only plain logins: add
  `and (grant_row.set_option or grant_row.inherit_option)`,
  `and not grant_row.admin_option`, and
  `and not (member.rolsuper or member.rolcreaterole or member.rolbypassrls)`,
  or name the logins (`pfp\_%\_login`) and require the same. Add a test
  that creates a `CREATEROLE` login, has it create a `pfp_` role and a
  login, runs the file as it, and asserts the creator has no settings
  while the new login has both.

### V35-2: V34-5 is not closed: under row security the bound is a filter, and its test passes on a different plan

- Severity: minor (performance, as V34-5)
- Finding: `events-routes.ts:107-108` writes the bound as
  `transaction_id > coalesce((select ...), '0'::xid8)`. Postgres does not
  treat a `CoalesceExpr` as leakproof, so under `pfp_app`'s row security
  the qual cannot become an index condition on `events_position_idx`: it
  is applied as a Filter after the scan has walked every expired row of
  the account. The concurrency test (`events-poll-horizon.concurrency.test.ts:190`)
  stays under 100 position index blocks for another reason: with 2,000
  retained rows the bound's selectivity estimate tips the planner to
  `events_account_idx` plus a top-N sort, which reads no position index
  blocks at all. With more retained rows the planner returns to the
  position index and the bound does nothing.
- Evidence (Postgres 16.15, as `pfp_app` with a valid key, the prepared
  drizzle shape): 300 k expired and 30 k retained events for the account
  plus 1 M for others. With the bound: Index Only Scan on
  `events_position_idx`, `Filter: (transaction_id > COALESCE($0, '0'::xid8))`,
  5,636 buffers, 27 ms; without the bound 26 ms. As the owner (no row
  security) the same coalesce is an Index Cond. The test's own run,
  captured with `auto_explain`: `Sort` over `Index Scan using
  events_account_idx`, 2,000 rows, both horizon and bound in Filter.
- Fix: wrap the coalesce in a scalar subquery so the comparison is
  against a plain parameter:
  `transaction_id > (select coalesce((select older.transaction_id ...), '0'::xid8))`.
  Checked on the same data under row security: `Index Cond: (... AND
  (transaction_id > $1) AND ...)`, 66 buffers, 0.9 ms. Make the test hold
  the plan, not a side effect: assert from `EXPLAIN (FORMAT JSON)` as
  `pfp_app` that the bound is in the position index's Index Cond, or seed
  enough retained rows (tens of thousands) that the planner keeps the
  position index.

### V35-3: the bound drops retained events that share the bound event's transaction ID, and no test holds that retained events stay listable

- Severity: minor (no request path writes such rows; nothing is
  deployed and migration 0008 is not on `main`)
- Finding: the bound is strict (`>`, `events-routes.ts:107`), so every
  event written by the same transaction as the newest pre-margin event is
  excluded, retained or not. `recordEvent` cannot produce that (one
  `app_now()` per transaction, 30 s limits), but any write that stamps
  one transaction ID across the bound does: migration 0008's backfill
  gives every pre-existing row the migration's ID, so a database migrated
  with events both older than 31 days and younger than 30 would list none
  of the younger pre-migration events; a future data migration or bulk
  import would do the same. The concurrency test notes it inserts in
  separate transactions for this reason. Separately, moving the bound
  two days inside the retention window
  (`RETAINED_MARGIN_MS = -2 * DAY_MS`, `:33`) leaves every test green, so
  nothing alarms on a bound that hides listable events.
- Evidence (`/tmp/v35/span.sql`): 50,000 expired and 2,000 retained
  events of one account with one transaction ID: 2,000 retained, 0
  listable with the bound.
- Fix: make the bound inclusive (`>=`): the scan then also reads the
  bound event's own transaction, normally one row, and a shared ID can no
  longer hide anything. State in the comment that the bound assumes no
  transaction that writes events stays open for a day. Add a PGlite test
  with an event 31.5 days old and one 29.5 days old, written in separate
  transactions, that asserts the younger one is listed; it goes red with
  the margin negative.

### V35-4: no test holds that `mcp-main.ts` has no default files directory

- Severity: minor (tests as alarms)
- Finding: putting `?? process.cwd()` back on `mcp-main.ts:18`, the
  exact V34-1 default, leaves every test green; the tests call
  `createMCPServer` and `openConfinedPDF` with the directory already
  chosen. Under a client that starts the server in a project folder, the
  regression would pass the root and home checks.
- Fix: move the environment read into a small exported function (for
  example `readFilesDirectory(env)`) that `mcp-main.ts` calls, and test
  that an unset variable gives `undefined`; or spawn the binary in a test
  with the variable unset and assert the `file_path is off` refusal.

## Verdict

FAIL: one major. V34-1, V34-2, V34-3, V34-4 (as far as the request
logins and the metric go) and V34-6 are fixed, and each test goes red
with its fix reverted. I found no remaining route from a model-supplied
`file_path` to a file outside the directory, and the metric query is
cheap, under row security and logs no tenant data. But
`bound-login-sessions.sql` would also put the 30 s limits on the
`CREATEROLE` owner that the plan says runs it in production, which
breaks long migrations and operator sessions (V35-1). Three minors:
the V34-5 bound is a filter under row security, so V34-5 is not closed
and its test passes on another plan (V35-2); a strict bound drops
retained events that share the bound's transaction ID, with no test
alarming on a bound that hides listable events (V35-3); and the MCP
binary's no-default has no alarm (V35-4). I found no way for a request
path to make the bound skip a retained event.

## Response

Fixed in the commit after `925b374` on `claude/unit-16-devtools`, each as
suggested above. Every new test was confirmed red with its fix reverted,
then the fix restored.

- **V35-1 (major).** `bound-login-sessions.sql` now picks only logins
  named `pfp\_%\_login` that hold a membership without admin option in a
  `pfp_` role with no login, and are not superuser, `CREATEROLE` or
  `BYPASSRLS` logins. New test in `src/database/apply-database.test.ts`
  (PGlite, which expresses it): a `CREATEROLE` login, not a superuser,
  runs `applyRoles` itself, as the runbook's owner would; afterwards it
  has no role settings and each of the six `pfp_*_login` roles has both
  limits. Red on the old file (the owner gets both). The duplicate check
  of the logins' settings in `database-contract.test.ts` is removed: the
  new test fails for the same breakages and more. `/tmp/v35/owner-probe.sql`
  on Postgres 16 now leaves `v35_owner` with no settings.
- **V35-2 (minor).** The bound is `transaction_id >= (select
  coalesce((select ...), '0'::xid8))`. The concurrency test now seeds
  300,000 expired and 30,000 retained events, records the statement the
  route sends, runs `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` on it as
  `pfp_app_login` with `set local role pfp_app` and the account's key,
  and asserts one `events_position_idx` scan with `transaction_id >= $n`
  in its Index Cond and under 200 buffers. Measured: 40 buffers, 0.6 ms
  (the bound read from `events_account_idx` in 20 of them). With the
  bare `coalesce` the bound is a Filter and the page reads 3,516 buffers,
  18 ms: red. Red too on `925b374`'s query.
- **V35-3 (minor).** The bound is inclusive, and the comment and the
  plan (Deviations, "Event log position", verify-35 follow-ups) state the
  assumption that no transaction that writes events stays open for a
  day. Two PGlite tests in `src/events/events.test.ts`: events 29.5 and
  28.5 days old, each in its own transaction after one 31.5 days old,
  are both listed (red with `RETAINED_MARGIN_MS = -2 * DAY_MS`; the 28.5
  day event is there because an inclusive bound on the 29.5 day event
  alone would still list it); and a 31.5 and a 29.5 day old event
  written by one statement, so one transaction ID, list the younger one
  (red with `>`). `/tmp/v35/span.sql`'s case is the second test.
- **V35-4 (minor).** `readFilesDirectory(env)` is exported from
  `create-mcp-server.ts` and used by `mcp-main.ts`; unset or empty gives
  undefined. The MCP test's unset and empty cases are built with it, so
  they assert the `file_path is off` refusal through the binary's own
  read. Red with `?? process.cwd()` put back.

Runs, Postgres 16 started for them and stopped after: `pnpm typecheck`
and `pnpm lint` exit 0 (the same two knip hints); `pnpm test` 62 files,
423 tests; `pnpm test:concurrency` 6 files, 8 tests; `pnpm test:python`
11; `pnpm test:e2e --trace off` 7 of 7. No wrangler, workerd,
webhook-receiver or vite process left running.
