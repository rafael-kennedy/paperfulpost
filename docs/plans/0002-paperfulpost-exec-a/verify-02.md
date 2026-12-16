# Verification 02: Plan 0002 paperfulpost core API (execution plan A), unit 1

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `41ee684..baa6706` (5 commits, `claude/unit-0-bootstrap..claude/unit-1-schema`, PR 2) |
| Verifier | Claude Code verifier subagent, Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS (0 blockers, 0 majors, 9 minors) |

Scope: unit 1 only: the plan's Unit 1 section, the role table, Data model
changes, Security and privacy (including the secrets table), the unit 1
tests under "Tenant and identity" and "Data handling", the "Vault document
sealing" deviation and the unit 1 deviations the author added. Route-level
tests (the per-route 404 table, `delete_data`, idempotency replay) belong
to unit 2 and are out of scope.

Runs on the final commit `baa6706`:

- `pnpm typecheck`: exit 0.
- `pnpm lint`: exit 0. dependency-cruiser "no dependency violations found
  (91 modules, 328 dependencies cruised)"; check-codes "19 codes, each
  unique and equal to its name"; check-em-dashes "none found"; Knip clean
  with 4 configuration hints (entry patterns for files later units add).
- `pnpm test`: exit 0, 14 files, 47 tests.
- `pnpm test:concurrency` against local Postgres 16: exit 0, 1 file, 1 test
  (20 parallel `custody_append` calls on one chain, as the real login
  roles).
- `node scripts/check-trailers.mjs claude/unit-0-bootstrap..claude/unit-1-schema`:
  all commits carry their trailers.

Mutations tried (each reverted with `git checkout`):

- `outbox_targets` without `w.mode = e.mode`: the webhook delivery test
  fails. Real alarm.
- Vault chunk associated data without the final flag: the chunk test fails
  on `droppedFinal`. Real alarm.

Attacker checks, read from the SQL and confirmed where noted:

- Identity: `app_current_api_key_id()` resolves only an unrevoked key of an
  open account, test mode unless `live_mode_enabled`. No setting names an
  account or mode. Garbage, empty, revoked, live, closed-account, raw-key,
  signer-token-HMAC and PDF-token-HMAC values see zero rows (test).
- Isolation: every account-and-mode table has exactly the `ALL` policy
  comparing both `account_id` and `mode`, checked by the catalog test;
  RLS is forced on every table; default deny otherwise.
- Signer and PDF tokens reach the database only as arguments to
  `signer_resolve` and `pdf_resolve` (`pfp_public`'s only grants), each
  returning one request's row under the lifetime rule. No path widens to an
  account.
- No request role can select `api_keys.key_hmac` or
  `webhook_endpoints.secret_wrapped` (column grants, catalog test).
  `outbox_targets` returns `secret_wrapped` to the queue role, which the
  plan's design needs for signing. Wrapped data and index keys are readable
  by the roles that must pass them to the vault, as plan 0006 accepts.
- Append-only: `definer_owner` loses update, delete and truncate on
  `custody_events` and `audit_events`; `pfp_app` has select only on custody
  and nothing on audit; only `pfp_purge` deletes. Altering or removing a
  custody row makes `app_custody_first_broken_seq` report it (test).
- Vault: data keys wrapped with associated data naming account, mode and
  subject; each 64 KB chunk carries account, mode, subject, index and a
  final flag; reordering, dropping a middle or final chunk, cutting mid
  record and altering a byte all fail (test); a short final record without
  the final flag fails at flush. The vault config has no route, no
  `workers_dev`, no preview URL (test).
- Queue functions: `delivery_record` refuses an endpoint of another account
  or the other mode (test); `(outbox_id, endpoint_id)` is unique and a
  second call returns null; `outbox_targets` joins the request only within
  the event's account and mode.
- Migration `0000_initial` has `drizzle/down/0000_initial.down.sql`, and
  `apply-database.test.ts` rolls back and reapplies.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass with minors | Unit 1 tests present and passing; two mutations caught. Coverage gaps V2-1, V2-3 |
| 2 | Security and privacy controls implemented | Pass with minors | Identity, RLS, column grants, append-only, vault binding all in place. V2-2, V2-6, V2-7, V2-8 |
| 3 | Migration, rollback, generator changes | Pass with minor | Down file and rollback test present; generators for 18 of 19 tables in the schema commit `41871fc`. V2-5 |
| 4 | Non-lint conventions | Pass | Classification per column checked by `classification.test.ts`; definer functions pinned `search_path`, owned by `definer_owner`, defined once |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass with minor | No policy file touched; no idle cost; local scripts refuse non-local hosts. New dependencies not listed: V2-4 |
| 6 | Deviations listed | Pass with minors | Listed, but the webhook routing entry misdescribes the code (V2-1); token actuals empty (V2-9) |
| 7 | `Plan:` trailers present | Pass | All 5 commits |

### Assessment of the author's deviations

- **`outbox_targets` routing.** The code is right, the deviation text is
  wrong. The function returns every non-deleted endpoint of the event's
  account and mode subscribed to the event type (`enabled_events`, empty
  meaning all), narrowed to the request's `webhook_endpoint_id` when one is
  set. That matches api.md ("`enabled_events` filter" per endpoint),
  plan 0006's per-request `webhook_endpoint` ("route this request's
  events") and unit 4's "the event's endpoints". The Deviations entry says
  it returns "the request's own `webhook_endpoint_id` only ... not every
  enabled endpoint", which is not what the SQL does. See V2-1.
- **Deleting copied UI, React and contract files.** Acceptable. Knip would
  otherwise need ignores, the files are recoverable from unit 0's commit
  or the pinned OnlyHuman commit, and the deviation names every file and
  package. Units 2, 3 and 4 must restore them before use, and unit 3 must
  keep R3-3's fetch-boundary rule when it brings back `src/ui/*.tsx`.
- **Audit rows via triggers.** Sound and stronger than call-site audit: no
  writer can skip a row, and rows hold IDs and codes only (test). The actor
  detection has one gap, V2-2.
- **Queue functions complete in unit 1, live keys refused, vault subjects,
  vault errors as 500, first chunk opened before answering.** All
  reasonable readings of the plan, and tested where the plan asks.
- **Vault document sealing (chunked).** Implemented as described and
  tested.

## Findings

### V2-1: Webhook routing deviation misdescribes the code, and fan-out is untested

- Severity: minor
- Finding: The Deviations entry "Webhook routing" says `outbox_targets`
  returns only the request's `webhook_endpoint_id`. The SQL returns all of
  the account-and-mode endpoints filtered by `enabled_events`, narrowed to
  the request's named endpoint when set (the correct reading of api.md and
  plan 0006). The test seeds one endpoint per account and mode and a
  request with no `webhook_endpoint_id`, so neither the fan-out to several
  endpoints nor the narrowing branch is exercised; a mutation to `limit 1`
  or dropping the `r.webhook_endpoint_id` clause would pass.
- Evidence: `src/webhooks/webhooks-functions.sql` (`outbox_targets`);
  plan.md Deviations "Webhook routing"; `src/webhooks/webhook-delivery-functions.test.ts`
  first test; `src/requests/generate-request.ts` sets `webhookEndpointID: null`.
- Fix: Rewrite the deviation to describe the actual behavior (or drop it,
  since it then matches the plan). Add a second test-mode endpoint for
  account A and a request naming one of them, asserting both targets for
  the first and one for the second.

### V2-2: Audit actor is `system`, not `admin_dev`, for the admin login role

- Severity: minor
- Finding: `app_audit` decides `admin_dev` by `current_setting('role') =
  'pfp_admin_dev'`, which holds only after an explicit `SET ROLE
  pfp_admin_dev`. A connection as `pfp_admin_dev_login` (which inherits the
  role) records `system`.
- Evidence: On local Postgres, `set local role pfp_admin_dev_login; select
  admin_create_api_key(...)` wrote an `AUDIT_API_KEY_CREATED` row with
  `actor_kind = 'system'`. The audit test passes only because the harness
  does `set local role pfp_admin_dev`.
- Fix: Use `pg_has_role(session_user, 'pfp_admin_dev', 'member')` (or
  `current_user` captured before definer context via `session_user`), or
  have `pnpm admin` (unit 2) always `SET ROLE pfp_admin_dev`, and test
  through the login role.

### V2-3: Cross-account row test skips `api_keys` and `webhook_endpoints`

- Severity: minor
- Finding: `listScopedTables` keeps tables where
  `has_table_privilege('pfp_app', t, 'select')`, which is false for tables
  with column-only grants, so the two tables holding key HMACs and endpoint
  secrets are not in the per-table leak or no-identity loops. The catalog
  test still requires the exact isolation policy on both, so this is a
  coverage gap, not a hole.
- Evidence: `select has_table_privilege('pfp_app','public.api_keys','select')`
  returns `f` (same for `webhook_endpoints`);
  `src/database/cross-account-access.test.ts` `listScopedTables`.
- Fix: Use `has_any_column_privilege` and `count(id)` in `countVisible`.

### V2-4: New dependencies not in the plan's table or Deviations

- Severity: minor
- Finding: Unit 1 adds `drizzle-orm` and `pg` (dependencies),
  `@electric-sql/pglite` and `@types/pg` (dev). They are OnlyHuman's stack
  and the plan names PGlite under Tests, but the New dependencies table
  does not list them and no deviation records them.
- Evidence: `package.json` diff; plan.md "New dependencies".
- Fix: Add them to Deviations (or the table).

### V2-5: `platform_settings` has no generator

- Severity: minor
- Finding: Every other table has a `generate-*.ts` in `41871fc`;
  `platform_settings` (a single-row table) has none, and no deviation says
  why. Rule 5 asks for a generator per table.
- Evidence: `src/platform-settings/` holds only the schema; seeds insert it
  by raw SQL (`concurrency-database.ts`).
- Fix: Add a small generator or record the singleton exception.

### V2-6: Single-column foreign keys let a row reference another account's object

- Severity: minor
- Finding: `metadata_index`, `page_codes`, `signature_fields`,
  `request_charges`, `events.request_id`, `requests.file_id` and
  `requests.webhook_endpoint_id` reference by ID alone, so `pfp_app` can
  insert its own-account row pointing at another account's request, file
  or endpoint if it knows the ID. IDs are random and RLS hides the target,
  and `outbox_targets` already re-checks account and mode, so this is not
  exploitable in unit 1. It matters once a definer path looks up by these
  references without re-checking (unit 5p's page-code match is the likely
  one).
- Evidence: `drizzle/0000_initial.sql` foreign keys (lines 333 to 358).
- Fix: Composite foreign keys on `(request_id, account_id, mode)` with a
  matching unique key on `requests`, or a note in unit 5p's text that its
  lookups must re-check account and mode.

### V2-7: Vault associated data does not name the document or field row

- Severity: minor
- Finding: Chunk and field associated data bind account, mode, subject,
  chunk index and final flag (and field name), as the plan asks. They do
  not name which object or row, so within one request the stored original
  and stamped PDFs, or two stored copies of `metadata` under the same field
  name, can be swapped by someone with write access to storage, and open
  cleanly.
- Evidence: `src/vault/vault-crypto.ts` `chunkAAD` and `sealFields`.
- Fix: Add the object key (or a document kind) to `chunkAAD`, and the
  table and row ID to field associated data, before unit 3 stores stamped
  PDFs.

### V2-8: `pfp_app` can read signer and PDF token HMACs

- Severity: minor
- Finding: The Security table lists signer and PDF token HMACs as read by
  System only, but `pfp_app` has select on every `requests` column. Impact
  is low: the public routes take raw tokens and hash them, so an HMAC alone
  opens nothing.
- Evidence: `src/database/account-policies.sql`
  (`grant select, insert, update on requests ... to pfp_app`).
- Fix: Column-grant select on `requests` without `signer_token_hmac` and
  `pdf_token_hmac`, or note the exception in the Security table.

### V2-9: Token actuals for unit 1 not recorded

- Severity: minor
- Finding: The Token actuals table is empty after unit 1 (AGENTS.md rule
  9).
- Evidence: plan.md "Token actuals".
- Fix: Record unit 1's input plus output and cache reads.

## Response

Fixed on `claude/unit-1-schema` after this report. `pnpm typecheck`,
`pnpm lint`, `pnpm test` (14 files, 50 tests) and `pnpm test:concurrency`
(2 files, 2 tests, local Postgres 16) pass.

- V2-1: the plan's "Webhook routing" entry now describes the SQL. New
  delivery test: two test-mode endpoints of one account both get an
  unnamed request's event, and a request naming one gets only that one.
  Dropping the `r.webhook_endpoint_id` clause, or adding `limit 1`, fails
  it.
- V2-2: `app_audit` takes the caller as the SET ROLE target, else
  `session_user`, and records `admin_dev` when that role is a
  non-superuser member of `pfp_admin_dev`. Tests: PGlite as
  `pfp_admin_dev_login` (the test snapshot now creates the local login
  roles), and a real `pfp_admin_dev_login` session with and without
  `SET ROLE pfp_admin_dev` in the Postgres suite
  (`src/audit/audit-login-actor.concurrency.test.ts`). The old check fails
  the PGlite test.
- V2-3: the cross-account test lists every `account_id` table with
  `has_any_column_privilege`, asserts the only unreadable one is
  `audit_events`, and asserts `api_keys`, `webhook_endpoints` and
  `requests` are in the loop. `count(*)` works under column grants, and a
  permission error counts as a failure, so no table is skipped silently.
- V2-4: `drizzle-orm`, `pg`, `@electric-sql/pglite` and `@types/pg` added
  to the plan's New dependencies table. All four are in OnlyHuman's
  `package.json` at the same ranges, and none (nor `pg`'s `pg-*`
  dependencies) has a preinstall, install or postinstall script.
- V2-5: `generatePlatformSettings` in
  `src/platform-settings/generate-platform-settings.ts`, in the generator
  validity test (deleting the seeded row inside the rolled-back
  transaction), and used by the test baseline, the concurrency database
  and `pnpm db:seed`. generators.md allows no exemption.
- V2-6: recorded under unit 5p: page-code lookup and any definer path
  following an ID-only reference must re-check account and mode, with a
  test. No code change.
- V2-7: chunk associated data now names the document kind (`original`,
  `stamped`, `result_scan`, `letter`) and object ID; document routes
  require them in the context header. New vault test: a request's
  original and stamped documents each fail to open as the other, and as
  another file of the same kind. Field associated data is unchanged
  (subject and field name); the plan notes that units storing copies of a
  field under one request name the field per row.
- V2-8: `pfp_app` gets column-level select on `requests` for every column
  except `signer_token_hmac` and `pdf_token_hmac` (insert and update stay,
  for issue and rotation). The catalog test now fails if any request role
  can read those two columns.
- V2-9: unit 1's Token actuals row added with the 400k estimate and "not
  measured"; source "subagent, no counter available".
