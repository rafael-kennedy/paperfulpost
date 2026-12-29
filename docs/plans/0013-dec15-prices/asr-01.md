# ASR 01: Plan 0013 Build the December 15 price list into billing

| Field | Value |
|---|---|
| Plan | `docs/plans/0013-dec15-prices/plan.md` at commit `89d482f` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-29 |
| Verdict | APPROVED |

Severity counts: 0 blocker, 0 major, 6 minor.

## Prior findings

_Round 1: none._

## Findings

### R1-1: Existing tests that encode the old list or the mail enum are not named

- Severity: minor
- Category: testing
- Finding: The Tests section names only `billing-contract.test.ts`,
  `charging.test.ts` ("numbers only") and `originals.test.ts` (the hand
  `release` row). Several other tests and one typed fixture break with this
  change, and `charging.test.ts` changes lines, not just numbers.
- Evidence:
  - `src/billing/balance-invariant.test.ts:50` picks
    `mail: rng.pick(['none', 'letter', 'letter_with_return_envelope'])`, which
    stops typechecking once `PriceOptions.mail` is a boolean.
  - `src/billing/charging.test.ts:62-72` expects a `return_envelope` line and
    its settle entry, `hold` quantity 2 at 1000, and `outbound_page` quantity 2.
    Under the plan, `return_envelope` is gone, the 400-day hold becomes `hold`
    1 plus `hold_further_year` 1, and a 2-page letter has no `outbound_page`.
  - `src/mail/send-letter-task.test.ts:102,127` expect `return_envelope`
    settled.
  - `src/seed/scenarios/scenario-developer-account.test.ts:47-49` lists the
    old seeded rows exactly.
  - `src/originals/originals.test.ts:108,121` expect `hold` 500 and
    `hold_extension` 500 and 1000.
- Suggested fix: Name these files in Tests (or work unit 1) as updated with
  the list. No new tests are needed beyond the plan's five.

### R1-2: The release postage number is not in the plan

- Severity: minor
- Category: correctness
- Finding: The migration's `release_postage` cents are "option A's price",
  to be read by the executor from Notice 123. Notice 123 lists Priority Mail
  Flat Rate Envelope under more than one price column (Retail and
  Commercial), so the plan does not pin which number is "what staff pay",
  and neither this review nor verification can check the migration row.
- Evidence: Data model changes: "`release_postage` (option A's price)";
  Approach, option A: "at the Click-N-Ship rate staff pay".
- Suggested fix: State the cents and the Notice 123 column in the plan. If
  Notice 123 already shows a dated upcoming price for that envelope, insert
  it in the same migration as a second row with that `effective_from`; the
  table already supports future-dated rows, so this needs no code.

### R1-3: Option A depends on the envelope staff use, which nothing tells them

- Severity: minor
- Category: scope
- Finding: "At cost" is exact only if every release ships in the Flat Rate
  Envelope. The releases screen and its copy say only "USPS Priority Mail".
- Evidence: `src/originals/releases-screen.tsx:1`; plan Approach, option A.
- Suggested fix: If Rafael keeps option A, add "Flat Rate Envelope" to the
  existing staff release copy (`COPY_STAFF_RELEASE_ROW` or the screen
  comment). One wording change, no new staff action.

### R1-4: Go-live step 42 still says prices must be loaded

- Severity: minor
- Category: correctness
- Finding: The plan rewrites decision 5 and step 40 but not step 42, which
  says "once steps 8, 40 and 41 are done" and "Live requests need ... the
  prices and documents loaded". After this plan prices load at deploy.
- Evidence: `docs/runbooks/go-live.md:355-357`.
- Suggested fix: Add step 42 to the runbook edits: drop "the prices" from
  what live requests need.

### R1-5: The "no live letter until postage is priced" guard is now dead weight

- Severity: minor
- Category: scope
- Finding: `pushMailLines` refuses a live letter with
  `ERR_CONFIG_INVALID` when no `outbound_letter` row is in effect. Its own
  comment calls it "the launch gate: no live letter until postage is priced".
  Once the migration ships `outbound_letter`, the gate can only fire if
  someone deletes the row by hand. Keeping it is harmless; removing it is a
  simplification in line with dropping plan-added launch gates.
- Evidence: `src/billing/billing-contract.ts` `pushMailLines`;
  `src/billing/charging.test.ts:89-94` ("refuses a live letter while no
  outbound_letter price is in effect").
- Suggested fix: Author's call. If removed, delete the check, its comment
  and that test in the same commit.

### R1-6: Each extension is priced by the years it begins, not by where it lands

- Severity: minor
- Category: correctness
- Finding: A 30-day hold ($2.00) extended by 30 days pays another $1.50,
  although the whole 60-day hold is inside the first year. The December 15
  text says "$1.50 for each further year". This is the existing per-purchase
  rounding carried over, not new logic, and fixing it would need a lookup of
  earlier lines that the plan rightly avoids.
- Evidence: Approach table, `hold_extension` quantity `ceil(days / 365)`;
  "Hold extension years are always further years".
- Suggested fix: No code change. Say it plainly in the extend description the
  plan already edits: "each hold and each extension is priced by the years it
  begins".

## Checked and found correct

- Quote and create both go through `readPriceOptions` and `priceRequest`, so
  they agree on the new lines.
- `request_charges_line_unique` allows `hold` and `hold_further_year`, and
  `release` and `release_postage`, once each per request; a confirmed
  release cannot be created again (`original_release_create` refuses
  `confirmed` and `mailed`), so the pair is charged once.
- `outbound_page` is pushed only when `pageCount > 3`, which respects the
  `quantity >= 1` check.
- Settlement: `hold_further_year` settles with `hold` in
  `finishOriginalChange` and is refunded by `refundOpenCharges` if the request
  ends before filing; `release_postage` settles with `release` in
  `mailRelease`. Every move goes through the `request_charges_ledger`
  trigger, so ledger and balance invariants hold with no SQL change.
- `checkReleasable` prices through `priceRelease`, so the balance check
  includes postage.
- Requests created under old prices keep their stored lines;
  `readRequestPrices` reads `request_charges`, never `price_list`.
- Tests reset by truncating every table, so migrated rows do not collide with
  `seedPriceList`; the existing `apply-database.test.ts` round trip exercises
  the down file.

## Compliance checklist coverage

- 1 Data classification: applies; `price_list` public, new charge line names
  inherit `request_charges` classification. Covered.
- 2 Security: applies; no new route, input, secret or external call. Covered.
- 3 Privacy: does not apply; no personal data touched.
- 4 HR and employment law: does not apply.
- 5 SOC2 evidence: applies (CC8); plan, ASR and verification in git, tests
  before deploy. Covered.
- 6 AI-specific: does not apply.

## Out of scope

- The request line refund rule differs from the December 15 text; the plan
  records it as a non-goal resting on plan 0004.
- A confirmed release that cannot be mailed has no self-serve refund; the plan
  records it as open decision 3.

## Verdict rationale

Charges, quotes, settlement and refunds come out right for every line, ledger
and balance invariants are kept by the existing trigger, old requests are
untouched, and the migration is reversible and covered by the existing round
trip test. The findings are listing gaps and wording, none of which blocks
approval.
