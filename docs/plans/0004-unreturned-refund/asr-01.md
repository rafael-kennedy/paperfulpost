# ASR 01: Plan 0004 Refund unreturned requests minus a creation fee

| Field | Value |
|---|---|
| Plan | `docs/plans/0004-unreturned-refund/plan.md` at commit `4d49936` |
| Reviewer | Claude Code subagent, Opus 5.5, fresh context |
| Date | 2026-12-17 |
| Verdict | CHANGES REQUIRED |

## Prior findings

_None: round 1._

## Findings

Settled by Rafael and not reopened here: a 5 cent fee carved out of the
base, refund on caller cancel and on expiry when nothing was returned,
postage not refunded, unbranded refunded on expiry (D2, default-proceeds).

What checks out against the code, so the author can stop hedging:

- `request_charges.line`, `settles_on` and `price_list.line` are plain
  `text` with no check (`billing-schema.ts`, `drizzle/0000_initial.sql`).
  No migration is needed.
- The `request_charges_state` check accepts `state = 'settled'` at insert
  when `settled_at` is set and `refunded_at` is null. `request_charges_amounts`
  accepts a 0 cent pages line (the cap case).
- `request_charges_line_unique (request_id, line)` allows one fee line per
  request.
- `/v1/balance` (`billing-routes.ts`) sums by `state` and `settled_at`, not
  by transition, so a line born settled is counted in `settled.current_month`
  and `all_time` provided `settled_at` is written.
- `readRequestPrices` totals every non-refunded line, so after an expiry
  refund the request's `price.total` becomes the fee (plus any settled
  lines), which is right.
- `settleChargesOnReceipt` filters on `settles_on = 'first_return_received'`
  and `refundOpenCharges` on `state = 'refundable'`, so neither touches a
  fee line born settled. Idempotent replay of create and cancel returns the
  saved body and does not re-price. Test mode prices the same lines.
- Minimum interaction: 3 pages is `max(150, 200) = 200`, minus 5 gives 195;
  the total is unchanged, as the plan's test states.

### R1-1: Fee settled at create cannot be refunded on cancels that are our fault

- Severity: major
- Category: correctness
- Finding: The plan makes the fee `settled` at insert. `settled` is
  terminal ("Cleared for work done; never comes back", parent Billing), and
  no code path moves a settled line back. But the parent plan requires a
  full refund on some cancels that are not the caller's choice, and the
  status model already has them: `canceled: ['by_caller', 'by_staff',
  'lob_failure', 'account_closed']` (`src/requests/requests-shared.ts`).
  After this plan every one of them keeps the 5 cents, including
  `lob_failure`, which the parent says refunds in full. Rafael's decision
  covers caller cancel and expiry, not cancels caused by us or by Lob.
- Evidence: plan Goals, "`settled` at create (`settles_on: 'create'`)";
  parent plan 0001 unit 10 tests, "A Lob letter-rejected webhook cancels and
  fully refunds the request. Alarms on callers paying for mail never sent."
  `applyCharges` in `requests-contract.ts` treats every `canceled` the same.
- Suggested fix: State the rule for `lob_failure` and `by_staff` in the
  plan. Either (a) keep the fee and amend the parent test text to "refunds
  all but the creation fee", recording that as part of Rafael's decision if
  he agrees it applies, or (b) state that a full refund on those details is
  done by an admin `adjustment` ledger entry in plan C and say so in the
  `billing-contract.ts` comment, or (c) insert the fee `refundable` with a
  distinct `settles_on` and settle it in the same transaction on every
  terminal step except `lob_failure`. Pick one and test it, so plan B and C
  do not each guess.

### R1-2: "Postage Lob already charged" is not a priced line today, so expiry refunds mailed work in full

- Severity: major
- Category: correctness
- Finding: The plan's premise is that postage stays with us when the base
  is refunded. No postage, outbound or return envelope line exists:
  `priceRequest` ignores `delivery`, its comment says "Lines missing from
  the price list (postage, attestation and hold until decision 12 and plan
  C) are not charged", and `TEST_PRICE_LINES` has only `pages`, `minimum`
  and `unbranded`. Today the settled-on-expiry base is the only money that
  covers a mailed letter. After this plan an expired or canceled mailed
  request keeps 5 cents while Lob printing and postage were spent. Live mode
  is refused (`ERR_LIVE_MODE_UNAVAILABLE`), so no real money moves yet, but
  nothing in this plan or the code stops live launch with the new refund
  rule and no outbound line, and the cheap refund also lowers the cost of
  mailing arbitrary addresses at volume.
- Evidence: plan Executive summary, "refund everything except a 5 cent
  creation fee and postage Lob already charged"; plan Non-goals, "Refunding
  postage, return envelopes or holds. Unchanged."
  `src/billing/billing-contract.ts` `priceRequest`.
- Suggested fix: Correct the summary to say postage is not priced yet. Add
  a gate that plan C (or decision 12) must satisfy before live: mailed
  delivery cannot be priced without an outbound line, for example
  `priceRequest` throws `ERR_CONFIG_INVALID` for `mail` and
  `mail_with_return_envelope` in live mode when no outbound line exists,
  with a test. At minimum record it as a blocking item in plan C's inputs
  and in the `billing-contract.ts` comment.

### R1-3: The parent plan's expiry rule and its unit 10 test are superseded with no record plan C will read

- Severity: major
- Category: scope
- Finding: Plan 0001's Billing table ("Expired with no return: not
  refunded"; "the base when the first envelope is received or the request
  expires") and its unit 10 test ("an expired one refunds attestation only.
  Alarms on refund rules drifting from the table") are the spec plan C
  executes from. This plan rewrites only a code comment. A plan C author
  following 0001 will re-implement expiry settlement or write the old test,
  undoing Rafael's decision.
- Evidence: plan Approach, "The comment block in `billing-contract.ts` is
  rewritten to cite this plan instead of the parent plan's"; no mention of
  plan 0001 in Goals or Work units.
- Suggested fix: Add a work item that appends a dated note to plan 0001's
  Billing table and its unit 10 test line, pointing to plan 0004 and
  Rafael's decision (plans are not policy files, so no `Approved-by:` is
  needed). Also update the comment in `applyCharges`
  (`requests-contract.ts`, "Expiry settles the base and refunds only what
  can no longer happen"), and plan 0002's text if it is read as spec.

### R1-4: Conditional migration row is resolvable now

- Severity: minor
- Category: correctness
- Finding: The Data model row and the Approach both leave open whether a
  migration is needed. The constraints are verified above: none is.
- Evidence: "None if `price_list.line` and `request_charges.line` /
  `settles_on` are free text; otherwise migration 0010"; "Check that
  `request_charges` allows `state = 'settled'` at insert".
- Suggested fix: State "no migration" and drop the conditional. Name the
  insert change exactly: `settledAt: line.state === 'settled' ? owner.now :
  null`, else the state check rejects every create.

### R1-5: Quote and create will list lines in different orders

- Severity: minor
- Category: correctness
- Finding: Create's 201 and GET read lines from the database ordered by
  `created_at, line`, so all lines with the same timestamp sort
  alphabetically: `creation_fee`, `pages`, `unbranded`. Quote serializes
  `priceRequest`'s array as built; the plan "pushes" the fee, giving
  `pages`, (`unbranded`,) `creation_fee`. The plan's own "Quote returns the
  fee line" test, if it compares arrays, fails; if it does not, callers see
  two orders.
- Evidence: `readRequestPrices` `.orderBy(requestChargesTable.createdAt,
  requestChargesTable.line)`; plan Approach "push `{ code: 'creation_fee'
  ... }`".
- Suggested fix: Sort `priceRequest`'s lines by code, or build them in that
  order, and have the test compare quote lines to create lines with
  `toEqual`.

### R1-6: Existing tests and seeds that will break are not listed

- Severity: minor
- Category: testing
- Finding: The plan lists new tests but not the ones it must rewrite or
  update: `advance-signature-request.test.ts` "settles pages and unbranded
  on expiry and refunds only attestation" (now wrong by design);
  `scenario-developer-account.test.ts`, which asserts the exact price list
  rows; and `seedRequestChildren` in `scenario-builders.ts`, which seeds a
  200 cent pages line with no fee while the seeded price list will carry a
  fee.
- Evidence: plan Tests section; `src/seed/scenarios/scenario-builders.ts`
  `seedRequestChildren`.
- Suggested fix: Name these in unit 1. Rewrite the advance test into the
  new expiry test rather than adding a parallel one (rule 4). Seed a fee
  line beside a 195 cent pages line so seeded data matches the rule.

### R1-7: Docs targets are vague or do not exist

- Severity: minor
- Category: scope
- Finding: `docs-site/guides/conventions.md` has no billing section
  (sections: Authentication, Versions, Idempotency, Signer address,
  Pagination, Uploads, Errors, Test mode). The `Price` schema in
  `signature-request-schemas.ts` has no field descriptions to amend.
- Evidence: plan Goals, "Docs (generated reference descriptions and the
  billing section of the conventions guide) state the rule."
- Suggested fix: Say which schema fields gain descriptions (`settles_on`
  values `create` and `first_return_received`; `amount` is authoritative and
  need not equal `quantity * unit_amount`) and that a new "Prices and
  refunds" section is added to the guide.

### R1-8: A quote shows a line as `settled` before anything is charged

- Severity: minor
- Category: correctness
- Finding: Quote reuses `priceRequest`, so its fee line has `state:
  'settled'` though nothing was charged. Existing quote lines show
  `refundable`, which is equally a forecast, but `settled` reads as money
  already taken.
- Evidence: `create-quote.ts` calls `toPriceObject(priceRequest(...))`.
- Suggested fix: Accept and document "a quote shows the state each line
  will have at create", or omit `state` on quotes. Either is fine; say
  which.

### R1-9: Plan C's ledger needs to know a line can be born settled

- Severity: minor
- Category: correctness
- Finding: The parent says "Each change writes a ledger entry (`settle` or
  `refund`), so the state is in the ledger, not inferred." A fee line never
  changes state, so a transition-driven ledger would write a `charge` and
  miss the `settle`, and the `available + refundable + settled` check would
  then rely on `request_charges` rather than the ledger.
- Evidence: parent Billing, "Cleared versus refundable".
- Suggested fix: One sentence in the `billing-contract.ts` comment and the
  note from R1-3: a line created settled writes its `settle` entry in the
  create transaction. The parent's hold line (settles at create) has the
  same need, so share the `settles_on: 'create'` value.

### R1-10: A late envelope after expiry is now handled for free

- Severity: minor
- Category: correctness
- Finding: Parent: "A late envelope is handled as expired" and is logged as
  `expired_return`. Before this plan the base had settled, so that handling
  was paid. Now it has been refunded and staff still open, log and dispose
  of the envelope.
- Evidence: plan 0001 unit 10 tests, "An envelope arriving after expiry is
  logged and reported as `expired_return`".
- Suggested fix: State in the plan that this is accepted under Rafael's
  rule (nothing returned by the deadline means refund), so plan B does not
  try to re-charge.

### R1-11: Security section does not follow the template

- Severity: minor
- Category: conventions
- Finding: The template asks for the data table and isolation notes. The
  new rows go in `request_charges`, already classified (`line`, `cents`
  `confidential`) and RLS-scoped, which the plan could say in one line.
- Evidence: plan "No personal data touched. No new inputs, roles or
  external calls."
- Suggested fix: Add the one-row table and note that existing RLS and
  classification cover the new line.

## Compliance checklist coverage

- 1 Data classification: applies lightly; fee rows use existing classified
  columns. Plan does not say so (R1-11).
- 2 Security: applies; no new routes, inputs or external calls. Abuse cost
  of cheap refunds on mailed requests is R1-2.
- 3 Privacy: does not apply; no personal data.
- 4 HR and employment law: does not apply.
- 5 SOC2: CC8 applies via plan, ASR and `Plan:` trailers; covered. The
  plan touches no policy file, so no `Approved-by:` is needed.
- 6 AI-specific: does not apply.

## Out of scope

- Customer-facing terms must state the fee and the expiry refund; the plan
  flags this to Rafael, which is enough here.
- A minimum top-up or per-account spend cap on mailed requests would
  bound the abuse cost in R1-2 independently of pricing; that is plan C's
  spend counters.

## Verdict rationale

The schema, balance sums, replay and test mode all accept a fee line born
settled, and the carve-out keeps totals unchanged. Three majors remain: the
fee cannot follow the parent's full refund on `lob_failure` and staff
cancels, the plan rests on a postage line that does not exist yet, and the
parent spec plan C will build from still states the old expiry rule.
