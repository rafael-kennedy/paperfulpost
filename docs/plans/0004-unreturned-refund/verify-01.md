# Verification 01: Plan 0004 Refund unreturned requests minus a creation fee

| Field | Value |
|---|---|
| Plan | `docs/plans/0004-unreturned-refund/plan.md` |
| Commits | `4d49936..6e0eb83` (approval `e988b86`, work `6e0eb83`) |
| Verifier | Claude Code subagent, Opus 5.5, fresh context |
| Date | 2026-12-17 |
| Verdict | PASS |

## Runs on `6e0eb83`

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 (ESLint, dependency-cruiser, codes, em-dashes, copy, glossary, Knip; two Knip configuration hints, not errors) |
| `pnpm test` | exit 0, 64 files, 448 tests passed |
| `pnpm test:python` | exit 0, 12 passed |
| `pnpm test:rust` | exit 0, tests, clippy `-D warnings` and fmt clean |
| `pnpm openapi:emit` then `pnpm sdks:generate` in a `/tmp` copy | no drift: `openapi.json`, TypeScript, Python and Rust generated files unchanged |

## Money walk

Read against `priceRequest`, `insertRequestCharges`, `readRequestPrices`
(`src/billing/billing-contract.ts`), `applyCharges` and `isCallerEnd`
(`src/requests/requests-contract.ts`), `NEXT_STATUSES`,
`REQUEST_STATUS_DETAILS` and every caller of `transitionSignatureRequest`
(cancel, advance helper, create's mail step, `match-intake.ts`,
`complete-intake.ts`).

- Carve-out and cap: `pagesAmount = max(perPage * pages, minimum)`,
  `fee = min(creation_fee ?? 0, pagesAmount)`, pages `amount =
  pagesAmount - fee`, fee line pushed only when `fee > 0`. Total is
  unchanged; a capped fee leaves a 0 cent pages line, which
  `request_charges_amounts` (`cents >= 0`) allows. `price_list_cents >= 0`
  rules out a negative fee inflating pages.
- Quote equals create: both call `priceRequest`; lines are sorted by code,
  and `readRequestPrices` orders by `created_at, line`, so quote, create
  and later reads list `creation_fee` before `pages` before `unbranded`.
  The test compares the quote with the created request's `price`
  exactly.
- Every end, for `creation_fee`, `pages`, `unbranded`:

| End | Fee | Pages and unbranded |
|---|---|---|
| `processing`/`received` (first return) | settled | settled |
| `completed` (with or without `received`) | settled | settled |
| `canceled`/`by_caller`, `account_closed` | settled | refunded, or already settled at receipt |
| `canceled`/`by_staff`, `lob_failure` | refunded, or settled if a return came first | refunded, or already settled |
| `expired` | settled | refunded, or already settled at receipt |

  No terminal step leaves a line `refundable`. Settles and refunds filter
  on `state = 'refundable'`, so repeats are harmless.
- `/v1/balance` sums by state only (`billing-routes.ts`), so the fee
  counts with no change; the caller cancel test asserts `refundable` 0 and
  `settled` 5 this month and all time.
- Idempotent replay: create and cancel replay the saved response or render
  the request from `readRequestPrices`; ordering is the same either way.
  `idempotency.test.ts` (including the one-set-of-charges replay) passes.
- Test mode: no live price list row is added anywhere (only
  `TEST_PRICE_LINES` and its seed); live mode stays refused; the advance
  helper stays test only.
- Generators and seeds: `generateRequestCharge` gives the fee as quantity
  1, 5 cents, `caller_end`, and pages as `max(200, quantity * 50) - 5`;
  `seedRequest` seeds both lines in the states the transition leaves for
  each status and cancel detail, matching the table above.
- OpenAPI: the cancel operation description and the new `Price`
  description state the rule; SDKs and reference pages regenerate from
  them (drift tests and the manual regeneration agree).
- Plan notes: plan 0001 has four dated notes (Billing table with the
  launch gate, "Cleared versus refundable", unit 10 test line, account
  close) and plan 0002 one, all pointing to this plan.

## Mutation check

Each mutation was applied in a `/tmp` copy of `HEAD` and the three
affected test files (or the whole suite) run; the copy was reset after
each.

| # | Mutation | Caught by |
|---|---|---|
| M1 | Pages not reduced by the fee | quote test, cap test |
| M2 | Fee not capped | cap test |
| M3 | Lines not sorted | quote test, cap test |
| M4 | Every cancel treated as a caller end | `lob_failure`/`by_staff` test |
| M5 | `account_closed` not a caller end | account close test |
| M6 | `completed` does not settle | completed without `received` test |
| M7 | Expiry not a caller end (fee refunded) | advance expiry test |
| M8 | Old rule: expiry settles pages | advance expiry test |
| M9 | `completed` settles pages but not the fee | completed without `received` test |
| M10 | `received` settles nothing | expires after first return test |
| M11 | Fee born `settled` | 19 tests |
| M12 | `received` settles pages but not the fee | not caught (V1-1) |
| M13 | `by_caller` not a caller end | caller cancel test, advance expiry test |
| M14 | Seeded `expired` request keeps pages settled | not caught, full suite (V1-2) |
| M15 | Generator pages amount without the carve-out | not caught, full suite (V1-2) |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | Every listed test exists, folded as the Deviations say. Each fails on the mutation it names. V1-1, V1-2 are gaps beyond the listed tests. |
| 2 | Security and privacy controls implemented | Pass | No new inputs, routes, roles or external calls. Fee rows use the existing `request_charges` columns and RLS. The intake path's new settle on `completed` runs under the intake role, which already updates `request_charges`; the intake tests pass. |
| 3 | Migration, rollback, generator changes | Pass | No migration needed (free text columns, confirmed). `TEST_PRICE_LINES`, `generateRequestCharge` and `seedRequest` change in the same commit as the logic. |
| 4 | Non-lint conventions | Pass | Comments on `priceRequest`, `refundOpenCharges`, `settleCallerEndCharges` and `applyCharges` cite plan 0004; old `SETTLES_ON_EXPIRY` and `settleChargesOnExpiry` removed. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | No change to `docs/process/`, `docs/architecture/`, `docs/compliance/`, `AGENTS.md`, `CLAUDE.md`, `package.json` or the lockfile. Plan 0001 and 0002 notes are plan text, as the plan states. |
| 6 | Deviations listed | Pass | R3-1 to R3-4 and the test foldings are listed and match the code. |
| 7 | `Plan:` trailers present | Pass | All six commits from `4d49936` to `6e0eb83` carry `Plan: docs/plans/0004-unreturned-refund/plan.md`. |

Token actuals record units 1 and 2 only; ASR and verification rows are
still to be filled when the plan is marked Done.

## Findings

### V1-1: No test alarms if a first return stops settling the fee

- Severity: minor
- Finding: Goals say the fee settles on first return received. If
  `applyCharges` settled only `first_return_received` at `received`
  (mutation M12), every test still passes, because the only test after a
  return ends in expiry, which settles the fee anyway. The money effect of
  that regression: a request that got a return, went to
  `requires_action`, and was then canceled `by_staff` would refund the 5
  cent fee.
- Evidence: M12 above; `src/billing/billing-contract.test.ts`, "keeps
  work done when a request expires after its first return".
- Fix: in that test, assert the fee is `settled` right after the
  `requires_action` step, or add a `by_staff` cancel after a return and
  assert the fee stays `settled`.

### V1-2: Seeded and generated charge amounts and states have no alarm

- Severity: minor
- Finding: The seed state mapping and the generator's carve-out are
  correct today, but breaking either (M14: seeded `expired` keeps pages
  settled; M15: generated pages line without the 5 cent carve-out) passes
  the full suite. Also, `generateRequestCharge` given any `line` other
  than `pages` or `creation_fee` (for example `unbranded`) produces
  pages-sized amounts and `settles_on: 'first_return_received'`; no caller
  does this today.
- Evidence: M14, M15 above; `src/seed/scenarios/scenario-builders.ts`
  `pickSeededChargeStates`; `src/billing/generate-request-charge.ts`
  `pickLineAmounts`.
- Fix: optional. One assertion in `scenario-developer-account.test.ts`
  that the seeded `completed` request's charges are `creation_fee` 5 and
  `pages` 195, both `settled`, would cover both; or list as accepted in
  Deviations.

## Verdict rationale

The fee carve-out, cap, ordering, and every end of a request match the
approved plan, its Deviations and asr-01 to asr-03. Every terminal step
leaves each line settled or refunded with the fee in the right state; the
balance, replay, test-mode, generator, seed, OpenAPI and SDK work is
consistent and regenerates with no drift. All five required commands
pass, and 13 of 15 mutations are caught by the new or updated tests.
Two minors remain, both test gaps, neither a money error in the shipped
code.

## Responses

- V1-1: fixed. The "expires after its first return" test now asserts the fee is settled right after the first return, before expiry. Removing the settle at receipt turns it red (checked).
- V1-2: accepted as a deviation in the plan. Seeds and generator amounts feed fixtures only; the money paths they mirror are covered by the integration tests.
