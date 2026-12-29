# Verification 01: Plan 0012 The signer's name is optional when the signer prints

| Field | Value |
|---|---|
| Plan | `docs/plans/0012-optional-signer-name/plan.md` |
| Commits | `48998cd` (one commit on `994accf`) |
| Verifier | Claude Code subagent, Opus 5.6 |
| Date | 2026-12-29 |
| Verdict | PASS |

Two minor findings, neither blocking. The full runs are the builder's report,
not repeated here. I re-ran eight test files: the new test, admin, OpenAPI,
SDK drift, docs site, generator validity, letter task and live mail create.
All 42 tests passed.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | All seven are present. The create, address-only, mail refusal and blank name tests assert the stored row or the exact error. The mail test covers both deliveries on create and quote, with no request or ledger row. |
| 2 | Security and privacy controls implemented | Pass | Only what was sent is sealed and indexed. No new route, access, secret or log. |
| 3 | Migration, rollback, generator changes | Pass | No schema change; both columns were already nullable. `generateRequestWithoutSignerName` is in the validity test. |
| 4 | Non-lint conventions | Pass | One rule in `checkRequestOptions`, shared by create and quote. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | None in the diff. |
| 6 | Deviations listed | Pass | No unlisted deviation from the approach found. |
| 7 | `Plan:` trailers present | Pass | On the one commit. |

## Points examined

- **No letter without a name.** `checkRequestOptions` runs before the document
  is stored from a URL, stamped or charged
  (`src/requests/create-signature-request.ts:314`) and in the quote
  (`src/requests/create-quote.ts:45`). `sendLetter` has one production caller,
  and it refuses a null name (`src/mail/send-letter-task.ts:76`). The
  `release_original` address still requires its own name
  (`src/requests/signature-request-schemas.ts:122`).
- **Null readers.** The response field is nullable
  (`src/requests/signature-request-schemas.ts:151`). The unmatched search skips a
  null (`src/admin/admin-functions.sql:287`), and its join cannot match one
  (line 319). The signer email does not use the name.
- **Generated files.** The OpenAPI, SDK drift and docs site tests compare them
  with fresh renders, and pass.
- **Docs and examples.** No public page or README still sends the placeholder
  name. The reference marks `signer` and `signer.name` as not required and says
  when the name is needed.

## Findings

### V1-1: No Python test calls create without a signer

- Severity: minor
- Finding: The hand-written `_signer` helper is new logic behind the first call
  in the Python README, but every Python test still passes a signer. The plan
  did not list such a test.
- Evidence: `packages/python/src/paperfulpost/client.py:68`;
  `packages/python/tests/test_client.py:40`, 53, 89, 100 and 141. I called
  `signature_requests.create` with a file ID and with bytes, and
  `quotes.create` with a page count, against a mock transport. All three sent
  no signer field, so the code is right today.
- Fix: Drop the signer from one existing call and assert the body has none.

### V1-2: The Python docstring was not rewrapped

- Severity: minor
- Finding: One docstring line runs well past the lines around it.
- Evidence: `packages/python/src/paperfulpost/client.py:84`.
- Fix: Rewrap the paragraph.
