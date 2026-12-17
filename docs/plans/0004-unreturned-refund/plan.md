# Plan 0004: Refund unreturned requests minus a creation fee

| Field | Value |
|---|---|
| Status | In ASR |
| Requested by | Rafael |
| Author | Claude Code, Opus 5.5 |
| Date | 2026-12-17 |
| ASR rounds | See ASR history |

## Request

Rafael, 2026-12-17, this thread:

> Let's consider refunding forms that never get mailed. What do we
> currently offer? What could we offer? All but 10 cents to cover compute?

> Should we make it 5 cents?

He took the recommended card option ("Refund all but 10 cents": split the
base into a fee kept at create and a pages line refunded on cancel or
expiry if nothing came back; postage stays non-refundable), and set the fee
at 5 cents.

## Executive summary

Today a request that expires with nothing returned keeps its whole base
price ($0.50 a page, $2.00 minimum); only attestation comes back. A cancel
refunds the base, and the creation fee the parent plan allowed was never
set. After this plan, both cancel and expiry with nothing returned refund
everything except a 5 cent creation fee. When we end a request ourselves
(Lob rejected the letter, or staff canceled it), the fee comes back too.
Postage is not priced yet, so mailed requests are covered by a launch gate
below.
The caller's total at create does not change: the fee is carved out of the
pages line, not added on top. The fee is a price list row, so Rafael can
change it without code. No idle cost. Estimate: 150k tokens.

## Goals

- A `creation_fee` price list line. When present, `priceRequest` charges it
  as its own line, `refundable` with `settles_on: 'caller_end'`, and the
  pages line is reduced by the same amount, so the total is unchanged.
  The fee never exceeds the pages amount.
- The fee settles when the request reaches an end the caller caused or
  accepted: first return received, caller cancel, or expiry. It is
  refunded with everything else when we end the request (`canceled` with
  detail `lob_failure` or `by_staff`), keeping plan 0001's "Lob-rejected
  letter cancels and fully refunds" (asr-01 R1-1).
- Expiry with no return refunds every line still refundable (pages and
  unbranded), the same as cancel. `SETTLES_ON_EXPIRY` becomes empty, and
  `settleChargesOnExpiry` is removed.
- Test price list rows gain `creation_fee: 5`.
- Docs: the cancel operation description and a `Price` schema
  description in the OpenAPI source state the rule; reference pages
  regenerate from them (R1-7).
- A dated note in plan 0001's Billing section and in plan 0002 points to
  this plan, so plan C does not rebuild the old rule (R1-3).
- Launch gate (R1-2): no postage, outbound or return-envelope line is
  priced yet, so a mailed request that expires keeps only 5 cents while
  we paid Lob. Live mode is refused today. The plan 0001 note adds: an
  outbound mail line is priced (decision 12) before live mode opens.

## Non-goals

- Refunding postage, return envelopes or holds. Unchanged.
- Setting production prices: decision 12 and plan C own the live price
  list. This plan only adds the line and its test value.
- Refunding once any envelope has arrived. The pages line settles on first
  return, as today.

## Approach

In plain terms: the receipt gets one more line, a 5 cent "creation fee",
taken out of the per-page charge so the caller pays the same. That nickel is
ours the moment the request exists. Everything else on the base waits: if
the signed paper comes back we keep it, and if it never does, whether the
caller cancels or the deadline passes, it goes back to their balance.

Engineering:

- `priceRequest`: read `creation_fee` (default 0). `fee = min(fee,
  pagesAmount)`. If `fee > 0`, push `{ code: 'creation_fee', quantity: 1,
  unitAmount: fee, amount: fee, state: 'settled', settlesOn: 'create' }`
  and reduce the pages line's `amount` by `fee`. `unitAmount` of pages
  stays the per-page price, so `amount` no longer equals `quantity *
  unitAmount` when a fee or minimum applies; that is already true for the
  minimum.
- `priceRequest` returns lines in `line` order, matching how create
  reads them back, so quote and create agree (R1-5).
- Charge steps in `requests-contract.ts` (`applyCharges`):
  - first return received: settle `first_return_received` and
    `caller_end`;
  - canceled by the caller, or expired: settle `caller_end`, then
    `refundOpenCharges`;
  - canceled with `lob_failure` or `by_staff`: `refundOpenCharges` only.
  `settleChargesOnExpiry` and its comment block are replaced by this list,
  citing this plan, and the `applyCharges` comment is updated (R1-3).
- No migration: `line`, `settles_on` and `price_list.line` are free text,
  and the fee is inserted `refundable` like other lines (R1-4, R1-8).
- A late envelope after expiry is now handled with only the fee kept.
  Accepted: it is rare and staff handle it as expired (R1-10).
- Plan C's ledger writes `settle` and `refund` entries for the fee line
  like any other line (R1-9).
- Unbranded: refunded on expiry with the base. Its work (an unbranded
  render) costs no more than the base's, and one rule is simpler to state.
- Quotes: return the same lines, so callers see the fee before creating.
- Rejected: an added fee on top of the price (raises every total for a
  rule about abandoned requests); a fee only on expiry (two rules).

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Pricing split, charge steps, generator values, tests, plan notes | Opus | Money logic | 60k |
| 2 | OpenAPI descriptions, docs regeneration, SDK drift | Sonnet | Follows existing patterns | 20k |
| 3 | ASR rounds (expect 2) | Opus | Review | 40k |
| 4 | Verification (expect 1 to 2) | Opus | Review | 40k |
| | **Total** | | | **160k** |

## Data model changes

| Change | Generator change (same commit) | Migration and rollback |
|---|---|---|
| New price list line value `creation_fee`; new `settles_on` value `caller_end` | `TEST_PRICE_LINES` gains `{ line: 'creation_fee', cents: 5 }`; `generate-request-charge.ts` produces `creation_fee` lines in each state | None: all three columns are free text (asr-01 confirmed) |

## Tests

All vitest integration tests, colocated.

- Price with the fee: 3 pages gives pages 195 and creation_fee 5, total
  200; 10 pages gives 495 and 5, total 500. Alarms on: total changed or
  fee double charged.
- No `creation_fee` row: no fee line, pages as today. Alarms on: a
  missing row breaking create.
- Fee larger than the pages amount is capped. Alarms on: negative pages.
- Caller cancel with nothing returned: pages and unbranded refunded, fee
  settled. Alarms on: fee refunded.
- `lob_failure` and `by_staff` cancels: everything refunded, fee included.
  Alarms on: keeping money when we failed.
- Expiry with nothing returned: same result. Alarms on: expiry still
  settling the base.
- First return received then expiry: pages settled, not refunded. Alarms
  on: refunding work done.
- `/v1/balance`: after a caller cancel the fee is in
  `settled.current_month` and nothing is left refundable. Alarms on: sums
  missing the fee.
- Updated existing tests and seeds (R1-6): the advance expiry test, the
  price-list assertion in `scenario-developer-account.test.ts`, and seeded
  pages lines (the generator adds a fee line where the price list has one).
- Quote returns the fee line. Alarms on: quote and create diverging.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Fee charge line (cents, state) | internal | Account via API; staff | API on create, request steps | No | As other charge lines |

No personal data touched. No new inputs, roles or external calls (R1-11).

## Compliance impact

None apply: pricing logic only, no personal data, no processor change.
Refund terms in Rafael's published terms must match; flagged to him.

## Cost impact

- Idle cost: $0.
- Revenue: abandoned requests keep 5 cents instead of the full base.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| D1 | Fee amount | answered: 5 cents | | | |
| D2 | Refund unbranded on expiry too | default-proceeds | Yes | One rule; a dollar less kept on abandoned unbranded requests | 1 |
| D3 | Fee refunded when we end the request (Lob rejection, staff cancel) | default-proceeds | Yes | Keeps plan 0001's full refund on our failures | 1 |

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | asr-01.md | CHANGES REQUIRED; all findings fixed in text |

### Rebuttals

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

## Deviations

## Token actuals

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|

## Retrospective
