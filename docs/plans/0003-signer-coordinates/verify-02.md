# Verification 02: Plan 0003 Signer coordinates

| Field | Value |
|---|---|
| Plan | `docs/plans/0003-signer-coordinates/plan.md` |
| Commits | `26e6ac8..03412ac` (fixes: `a659f96`, `d616b66`; responses: `03412ac`) |
| Verifier | Claude Code, Opus 5.5 |
| Date | 2026-12-17 |
| Verdict | PASS |

Runs on `03412ac`: `pnpm typecheck` exit 0; `pnpm lint` exit 0 (em-dash
check clean); `pnpm test` 441 passed in 63 files, exit 0;
`pnpm test:python` 12 passed; `pnpm test:rust` exit 0. `drizzle-kit
generate` on a clean export of the commit reports no schema changes, so
`0009_snapshot.json` matches the schema with the new `route` column.

## V1 findings

| Finding | Status | Evidence |
|---|---|---|
| V1-1 city leak test cannot fail | Fixed | The test sets `signer_city` and `signer_state` on a test-mode row, cancels, drains webhooks and checks the cancel response, retrieve, list, `/v1/events` and webhook payloads. Mutation run here: `signerCity` added to `requestColumns` and the serialized `signer` object turned it red on the assertion (not on a schema error). |
| V1-2 cross-route replay after deletion | Fixed | Route kept per key; sentinel is `'deleted:' \|\| route`; `replay` matches the full sentinel. Mutations run here: prefix-only check in `replay` turned the cross-route test red; `'deleted:'` without the route in `request_delete_data` turned the same-route test red; storing an empty route on claim turned it red too. |
| V1-3 sealed signer columns not opened | Fixed | The test opens `signer_name` and `signer_address` with the test vault and includes them in the check. Mutation run here: appending the whole `signer` object to the sealed address turned it red. |
| V1-4 approval recorded after the work | Answered | Record order only; token actuals still empty, to be filled before `Done` (plan status is `Approved`, not `Done`). |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | All pass. The three changed or new tests each fail under a targeted mutation (above). The test-mode null check split out of the old city test is a real alarm for `readSignerPlace` wiring. |
| 2 | Security and privacy controls implemented | Pass | `route` is `${method} ${path}`; every idempotent route's `{id}` is validated by `idParamsSchema` (prefixed ID) before the handler runs, and a claim whose work fails is deleted, so the column can only hold fixed paths and well-formed IDs. Classified `internal`, like `request_id`. It lives and expires with the row (24 hours, cleanup on claim). |
| 3 | Migration, rollback, generator changes | Pass | 0009 adds `route text not null` with a temporary `''` default dropped in the same migration; snapshot has `notNull: true` and no default, matching the schema; down/0009 drops it; `generateIdempotencyKey` sets a constant route (no extra rng draw, so other seeded values are unchanged); `generator-validity.test.ts` and `cross-account-access.test.ts` insert it. 0009 is not on `origin/main`, so editing it in place is safe. `pfp_app` has table-level grants on `idempotency_keys`. |
| 4 | Non-lint conventions | Pass | Comments cite plan and finding IDs; no em-dashes. One stale comment line (V2-1). |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | No new dependency or processor. `docs-site/guides/conventions.md` is the public API guide, not `docs/architecture/conventions.md`; no policy files changed. |
| 6 | Deviations listed | Pass | Deviation 5 now names the route sentinel, the remaining same-route case, the cross-route 409 and pre-migration rows; the plan's data model table is updated. |
| 7 | `Plan:` trailers present | Pass | `a659f96`, `d616b66`, `03412ac`. |

### Fresh review of the V1-2 fix

- `replay`: the deleted branch fires only when `request_sha256` equals
  `'deleted:'` plus the current route and the row has an object; any other
  deleted row falls to the fingerprint check, which a real SHA-256 hex
  never equals, so it answers `409 idempotency_key_reused`. A cancel of
  another request has another path, so it is refused (tested).
- Pre-migration rows get `''`, so their sentinel is `'deleted:'`, which no
  live route matches: 409 everywhere, as Deviation 5 says. The earlier
  bare `'deleted'` sentinel never shipped (0009 and the function change
  are not on `origin/main`), so no rows carry it.
- `request_delete_data` builds the sentinel from the row's own route in
  SQL; no personal data enters it.
- File keys (`POST /v1/files`) replay the file as it is now on the same
  route; other routes answer 409. Not separately tested, but the code
  path is the same branch.

## Findings

### V2-1: Stale comment line on `requestSHA256`

- Severity: minor
- Finding: The old comment was kept above the new one, so the column has
  two comments, the first now incomplete.
- Evidence: `src/idempotency/idempotency-schema.ts` lines 16 and 17:
  `// SHA-256 of the method, path and body.` followed by
  `// SHA-256 of the method, path and body; after delete_data, 'deleted:'`.
- Fix: Delete line 16.

### V2-2: Docs say "the request" where a file key returns the file

- Severity: minor
- Finding: `request_delete_data` also sets the sentinel on keys bound to
  the request's file and scan file. A same-route reuse of such a key
  (`POST /v1/files`) returns the file as it is now, not the request. The
  `idempotency_key_reused` entry and the conventions guide say "returns
  the request as it is now". Deviation 5 correctly says "object".
- Evidence: `docs/api/errors.md`, the added paragraph under
  `idempotency_key_reused`; `docs-site/guides/conventions.md`,
  Idempotency section; `requests-functions.sql`, `where i.request_id in
  (v_request.id, v_request.file_id, v_request.result_scan_file_id)`.
- Fix: Say "returns the request or file as it is now" (or "the object"),
  or list it in Deviations and leave it.
