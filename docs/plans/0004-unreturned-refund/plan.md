# Plan 0004: Refund unreturned requests minus a creation fee

| Field | Value |
|---|---|
| Status | Done |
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
change it without code. No idle cost. Estimate: 170k tokens.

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
- A dated note in plan 0001 points to this plan at its Billing table,
  its unit 10 test line ("refunds attestation only") and its account
  close rule, and one in plan 0002, so plan C does not rebuild the old
  rule (R1-3, R2-4).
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
  unitAmount: fee, amount: fee, state: 'refundable', settlesOn:
  'caller_end' }` and reduce the pages line's `amount` by `fee`. Pages
  `unitAmount` stays the per-page price; `amount` already differs from
  `quantity * unitAmount` under the minimum (asr-02 R2-1).
- `priceRequest` returns lines in `line` order, matching how create
  reads them back, so quote and create agree (R1-5).
- Charge steps in `requests-contract.ts` (`applyCharges`):
  - first return received: settle `first_return_received` and
    `caller_end`;
  - completed: the same two settles, so a request that reaches
    `completed` without passing `received` never leaves lines open
    (R2-3);
  - every `canceled`, whatever the detail, ends with `refundOpenCharges`.
    Before it, `caller_end` is settled when the detail is `by_caller` or
    `account_closed` (the caller chose to close; R2-2), and not when it is
    `lob_failure` or `by_staff`;
  - expired: settle `caller_end`, then `refundOpenCharges`.
  - `by_staff` means staff ended the request for our own reason. A staff
    cancel made because the caller asked is recorded `by_caller` (R2-8).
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
| 3 | ASR rounds (expect 3) | Opus | Review | 50k |
| 4 | Verification (expect 1 to 2) | Opus | Review | 40k |
| | **Total** | | | **170k** |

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
- `lob_failure` and `by_staff` cancels: every line, the fee line
  included, ends `refunded`. Alarms on: keeping money when we failed.
- `account_closed` cancel: fee settled, everything else refunded.
  Alarms on: an end state that leaves lines `refundable`.
- Completed straight from `awaiting_signer` (through the shared
  transition): no line left `refundable`.
- Expiry with nothing returned: same result. Alarms on: expiry still
  settling the base.
- First return received then expiry: pages settled, not refunded. Alarms
  on: refunding work done.
- `/v1/balance`: after a caller cancel the fee is in
  `settled.current_month` and nothing is left refundable. Alarms on: sums
  missing the fee.
- Updated existing tests and seeds (R1-6): the advance expiry test, the
  price-list assertion in `scenario-developer-account.test.ts`, and seeded
  charges: `seedRequestChildren` inserts the pages line at 195 and an
  explicit 5 cent fee line, since `generateRequestCharge` never sees the
  price list (R2-5).
- Quote returns the fee line. Alarms on: quote and create diverging.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Fee charge line (line, cents, state) | confidential, as the other `request_charges` columns (R2-6) | Account via API; staff | API on create, request steps | No | As other charge lines |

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
| 2 | asr-02.md | CHANGES REQUIRED; all findings fixed in text |
| 3 | asr-03.md | APPROVED; minors R3-1 to R3-4 handled in execution |

### Rebuttals

## Verification

| Round | File | Verdict |
|---|---|---|
| 1 | verify-01.md | PASS; V1-1 fixed, V1-2 accepted |

## Concerns

## Deviations

Execution, 2026-12-17:

- R3-1: `generate-price-line.ts` gains `readTestPrice`, and
  `generateRequestCharge` reads its amounts from `TEST_PRICE_LINES`, with
  a comment saying so: `line: 'creation_fee'` gives quantity 1, 5 cents,
  `settles_on: 'caller_end'`; the pages default is `max(minimum, quantity
  * 50) - 5`, using `overrides.quantity` when given.
- R3-2: the fee settles through a new contract function,
  `settleCallerEndCharges`. `SETTLES_ON_EXPIRY` and
  `settleChargesOnExpiry` are both removed; the comments on
  `priceRequest`, `refundOpenCharges` and `applyCharges` cite this plan.
- R3-3: plan 0001 gets four dated notes (Billing table, "Cleared versus
  refundable", unit 10 test line, account close) and plan 0002 one (the
  shared transition bullet).
- R3-4 done: `seedRequest` seeds a `creation_fee` and a 195 cent pages
  line in the states the transition leaves: open statuses refundable;
  `processing` and `completed` settled; `expired` and caller-end cancels
  fee settled and pages refunded; other cancels both refunded.
  `requires_action` is seeded refundable, since it can sit before or after
  a return.
- Tests: "no `creation_fee` row" and "fee capped" are unit tests of
  `priceRequest` (pure logic, testing.md allows it). The `/v1/balance`
  check is folded into the caller cancel test, and `lob_failure` and
  `by_staff` share one test. Expiry with nothing returned is the rewritten
  advance test, which also checks a caller cancel gives the same states.
  The "completed without received" test puts the request at
  `processing` / `checking` directly, since the advance walk always passes
  `received`.
- The `Price` schema gains a description; its fields stay undescribed.

Verification: seeded charge states and the generator's fee carve-out have
no dedicated test (verify-01 V1-2, accepted). They shape fixtures only.

## Token actuals

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| 1 and 2 | Code, tests, notes, OpenAPI and SDK regeneration | 80k | about 70k | not metered | about 0.9 | Execution subagent's own estimate; no meter available in the session |
| 3 | ASR rounds 1 to 3 | 50k | ~330k | n/a | 6.6 | subagent usage reports (include cache reads) |
| 4 | Verification | 40k | ~110k | n/a | 2.7 | subagent usage report |

## Retrospective

Review ran far over estimate. Round 1 found real money gaps (staff and Lob
cancels, unpriced postage); round 2 found an Approach bullet left stale by
the round-1 edit. Lesson: after revising a plan, re-read every section that
states the changed rule, not only the one that triggered the finding.
Subagent figures include cache reads, so ratios overstate billable tokens.
