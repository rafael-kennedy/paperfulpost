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
everything except a 5 cent creation fee and postage Lob already charged.
The caller's total at create does not change: the fee is carved out of the
pages line, not added on top. The fee is a price list row, so Rafael can
change it without code. No idle cost. Estimate: 150k tokens.

## Goals

- A `creation_fee` price list line. When present, `priceRequest` charges it
  as its own line, `settled` at create (`settles_on: 'create'`), and the
  pages line is reduced by the same amount, so the total is unchanged.
  The fee never exceeds the pages amount.
- Expiry with no return refunds every line still refundable (pages and
  unbranded), the same as cancel. `SETTLES_ON_EXPIRY` becomes empty, and
  `settleChargesOnExpiry` is removed.
- Test price list rows gain `creation_fee: 5`.
- Docs (generated reference descriptions and the billing section of the
  conventions guide) state the rule.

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
- `insertRequestCharges` writes `settled_at` for lines created settled.
  Check that `request_charges` allows `state = 'settled'` at insert with
  `settled_at` set, and that the ledger and `/v1/balance` sums treat it as
  settled this month.
- Expiry: `requests-contract.ts` calls only `refundOpenCharges` for
  expired requests. The comment block in `billing-contract.ts` is
  rewritten to cite this plan instead of the parent plan's "Expired with no
  return: not refunded".
- Unbranded: refunded on expiry with the base. Its work (an unbranded
  render) costs no more than the base's, and one rule is simpler to state.
- Quotes: return the same lines, so callers see the fee before creating.
- Rejected: an added fee on top of the price (raises every total for a
  rule about abandoned requests); a fee only on expiry (two rules).

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Pricing split, expiry refund, generator values, tests | Opus | Money logic | 50k |
| 2 | OpenAPI descriptions, docs regeneration, SDK drift | Sonnet | Follows existing patterns | 20k |
| 3 | ASR rounds (expect 2) | Opus | Review | 40k |
| 4 | Verification (expect 1 to 2) | Opus | Review | 40k |
| | **Total** | | | **150k** |

## Data model changes

| Change | Generator change (same commit) | Migration and rollback |
|---|---|---|
| New price list line value `creation_fee` | `TEST_PRICE_LINES` in `src/billing/generate-price-line.ts` gains `{ line: 'creation_fee', cents: 5 }`; `generate-request-charge.ts` can produce `creation_fee` lines in state `settled` | None if `price_list.line` and `request_charges.line` / `settles_on` are free text; otherwise migration 0010 widens their check and `down/0010` narrows it |

## Tests

All vitest integration tests, colocated.

- Price with the fee: 3 pages gives pages 195 and creation_fee 5, total
  200; 10 pages gives 495 and 5, total 500. Alarms on: total changed or
  fee double charged.
- No `creation_fee` row: no fee line, pages as today. Alarms on: a
  missing row breaking create.
- Fee larger than the pages amount is capped. Alarms on: negative pages.
- Cancel with nothing returned: pages and unbranded refunded, fee settled.
  Alarms on: fee refunded.
- Expiry with nothing returned: same result. Alarms on: expiry still
  settling the base.
- First return received then expiry: pages settled, not refunded. Alarms
  on: refunding work done.
- `/v1/balance`: the fee shows in `settled.current_month` right after
  create. Alarms on: settled-at-create lines missed by the sums.
- Quote returns the fee line. Alarms on: quote and create diverging.

## Security and privacy

No personal data touched. No new inputs, roles or external calls.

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

## ASR history

| Round | File | Verdict |
|---|---|---|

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
