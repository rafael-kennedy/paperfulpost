# ASR 02: Plan 0004 Refund unreturned requests minus a creation fee

| Field | Value |
|---|---|
| Plan | `docs/plans/0004-unreturned-refund/plan.md` at commit `40de0da` |
| Reviewer | Claude Code subagent, Opus 5.5, fresh context |
| Date | 2026-12-17 |
| Verdict | CHANGES REQUIRED |

## Prior findings

Settled by Rafael and not reopened: a 5 cent fee carved out of the base,
refund on caller cancel and on expiry when nothing was returned.

| ID | Status | Note |
|---|---|---|
| R1-1 | Open (moved to R2-1) | Goals now insert the fee `refundable` with `settles_on: 'caller_end'` and refund it on `lob_failure` and `by_staff`, which fixes the finding. But the Approach's `priceRequest` bullet still builds the fee `state: 'settled', settlesOn: 'create'`, which is the round 1 design. An implementer following the Approach reintroduces R1-1. |
| R1-2 | Resolved | Summary now says postage is not priced; launch gate recorded as a plan 0001 note. Live mode is refused in `authenticate-api-key.ts` (`ERR_LIVE_MODE_UNAVAILABLE`), so no money moves before the gate. |
| R1-3 | Resolved | Dated notes in plans 0001 and 0002 and the `applyCharges` comment are in Goals and Approach. One plan 0001 line still needs it, see R2-4 (minor). |
| R1-4 | Resolved | "No migration" stated. Moot for `settled_at` at insert, since the fee is now born `refundable`. |
| R1-5 | Resolved | Lines in `line` order match `readRequestPrices` (`orderBy(createdAt, line)`, one `createdAt` per create). |
| R1-6 | Resolved, with a gap | Tests and seeds named; the seed mechanism is wrong, see R2-5 (minor). |
| R1-7 | Resolved | Cancel operation description (`requests-routes.ts` `cancelRoute`) and a `Price` schema description; reference pages regenerate. |
| R1-8 | Moot | The fee is `refundable` at create, so a quote no longer shows a `settled` line. |
| R1-9 | Moot | The fee now changes state by transition like every other line. |
| R1-10 | Resolved | Accepted in Approach. |
| R1-11 | Resolved, with a gap | Table added; its classification is wrong, see R2-6 (minor). |

## Findings

Walked against `applyCharges`, `isAllowedStep` and `NEXT_STATUSES`
(`src/requests/requests-contract.ts`), `REQUEST_STATUS_DETAILS`
(`requests-shared.ts`), `cancel-signature-request.ts`, the advance helper
and `plan-advance-walk.ts`. Every way a request ends, under the plan's new
rules:

| End | Reached by today | Plan's charge step | Fee ends |
|---|---|---|---|
| `processing`/`received` (first return) | intake (plan B), advance walk | settle `first_return_received` and `caller_end` | settled |
| `canceled`/`by_caller` | `POST .../cancel` | settle `caller_end`, refund rest | settled |
| `canceled`/`by_staff` | advance helper default, staff (plan B) | refund | refunded |
| `canceled`/`lob_failure` | advance helper, Lob webhook (plan B) | refund | refunded |
| `canceled`/`account_closed` | advance helper, account close (plan 0001) | **not stated** | depends on how the branch is written, see R2-2 |
| `expired`, no return | advance helper, expiry job (plan B) | settle `caller_end`, refund rest | settled |
| `expired` from `requires_action` after a return | same | fee already settled at receipt | settled |
| `completed` | advance walk (always through `received`) | none | settled at receipt; see R2-3 for the gap in the shared transition |

There is no `needs_attention` status in code; `requires_action` is
non-terminal and leads only to the ends above. `delete_data` refuses an
open request (`request_open`) and chargebacks leave requests open, so
neither ends a request.

### R2-1: Approach still specifies the round 1 fee design

- Severity: major
- Category: correctness
- Finding: Goals and Approach disagree on the fee line's state. Goals
  insert it `refundable` with `settles_on: 'caller_end'`; the Approach's
  engineering bullet, which is the one an implementer copies into
  `priceRequest`, pushes it `settled` with `settlesOn: 'create'`. Built
  that way, `refundOpenCharges` (which filters on `state = 'refundable'`)
  never touches the fee, so `lob_failure` and `by_staff` keep 5 cents,
  plan 0001's "Lob letter-rejected webhook cancels and fully refunds" is
  broken again, `settle caller_end` on cancel and expiry is a no-op, and
  the quote shows a `settled` line (R1-8). The data model row and the
  "No migration" bullet follow Goals, so the plan contradicts itself in
  three places.
- Evidence: Approach, "push `{ code: 'creation_fee', quantity: 1,
  unitAmount: fee, amount: fee, state: 'settled', settlesOn: 'create' }`";
  Goals, "`refundable` with `settles_on: 'caller_end'`"; Approach, "the fee
  is inserted `refundable` like other lines".
- Suggested fix: Change the bullet to `state: 'refundable', settlesOn:
  'caller_end'`. Add to the `lob_failure` and `by_staff` test that the fee
  line's state is `refunded` (not only that money came back), so the
  wrong build fails a test.

### R2-2: `account_closed` cancel has no stated charge step

- Severity: major
- Category: correctness
- Finding: `canceled` has four details. The plan assigns `by_caller`
  (settle fee, then refund) and `lob_failure` and `by_staff` (refund
  only), and says nothing about `account_closed`. It is reachable now
  through the advance helper (`status_detail: 'account_closed'`) and is
  the path plan 0001's account close takes ("open requests are canceled
  with refunds"). Whether that keeps or refunds the fee depends on how
  the branch is written: `if by_caller settle` refunds it; `if lob_failure
  or by_staff refund only, else settle` keeps it; a branch that lists the
  three named details and has no default leaves every line, fee
  included, `refundable` on a terminal request, so `/v1/balance` shows it
  as refundable forever. Close can be the caller's choice or ours (a
  frozen or terminated account), so neither answer is obvious, and plan
  C will need it for the close-time balance refund.
- Evidence: plan Approach, the three charge-step bullets;
  `REQUEST_STATUS_DETAILS.canceled = ['by_caller', 'by_staff',
  'lob_failure', 'account_closed']`; plan 0001 "Deletion, export and
  account close".
- Suggested fix: Name `account_closed` in the charge-step list (the
  closest reading of Rafael's rule is with `by_caller`: the caller ended
  the account; if closing for cause should refund it, that is a D4
  default-proceeds row). Write the step so `refundOpenCharges` runs on
  every `canceled` regardless of detail, with only the settle conditional,
  and add `account_closed` to the cancel test so an unhandled detail
  fails.

### R2-3: `completed` and `processing` past `received` have no charge step in the shared transition

- Severity: minor
- Category: correctness
- Finding: The fee (and, already today, the pages line) settles only on
  the step to `processing`/`received`. `isAllowedStep` allows
  `awaiting_signer` to `processing`/`checking`, `requires_action` to
  `processing`/`checking`, and `requires_action` to `completed`, none
  through `received`. The advance walk always inserts `received`, so no
  current caller hits this, but plan B's intake and staff code call
  `transitionSignatureRequest` directly. A request that completes by such
  a step ends with every line `refundable`. This is pre-existing for
  pages; the plan adds a line with the same gap and states the fee's
  settle events as a closed list.
- Evidence: `requests-contract.ts` `NEXT_STATUSES` and `applyCharges`;
  plan Goals, "first return received, caller cancel, or expiry".
- Suggested fix: Either settle `first_return_received` and `caller_end`
  on the step to `completed` as well (idempotent), or have the new tests
  assert "no line is `refundable` after any terminal step" across the
  end table above, which plan 0001's unit 10 invariant needs anyway.

### R2-4: Plan 0001 notes miss the unit 10 test line and account close

- Severity: minor
- Category: scope
- Finding: The note goes in plan 0001's "Billing section". The old rule
  also lives in plan 0001's unit 10 tests ("an expired one refunds
  attestation only. Alarms on refund rules drifting from the table"),
  which is in the work-unit tests, not Billing, and is what R1-3 named.
- Evidence: plan Goals, "A dated note in plan 0001's Billing section and
  in plan 0002"; plan 0001 line near "refunds attestation only".
- Suggested fix: Add the note at the unit 10 test line too, and at
  account close once R2-2 is decided.

### R2-5: Seed change names a mechanism the generator cannot do

- Severity: minor
- Category: testing
- Finding: "the generator adds a fee line where the price list has one":
  `generateRequestCharge` returns one row and never sees the price list,
  and `seedRequestChildren` passes `cents: 200` explicitly. The
  generator's own default `cents: Math.max(200, quantity * 50)` also
  ignores the carve-out.
- Evidence: plan Tests, last-but-one bullet; `scenario-builders.ts`
  `seedRequestChildren`; `generate-request-charge.ts`.
- Suggested fix: State it directly: `seedRequestChildren` inserts a 195
  cent pages line and a 5 cent `creation_fee` line (`refundable`,
  `caller_end`); the generator's pages default subtracts 5.

### R2-6: Security table classifies the fee columns as internal

- Severity: minor
- Category: conventions
- Finding: `request_charges.line`, `cents` and `state` are
  `confidential` in `requestChargesClassified`; the plan's table says
  `internal`.
- Evidence: plan Security table, "Fee charge line (cents, state) |
  internal"; `billing-schema.ts`.
- Suggested fix: Say `confidential`, covered by the existing
  classification and RLS.

### R2-7: Estimate stated twice with different totals

- Severity: minor
- Category: estimate
- Finding: Executive summary says 150k; the Work units total is 160k.
  Token actuals and the 1.5x retrospective trigger need one number.
- Evidence: "Estimate: 150k tokens."; "**Total** | **160k**".
- Suggested fix: Make the summary 160k.

### R2-8: `by_staff` needs a meaning, not just a name

- Severity: minor
- Category: correctness
- Finding: `by_staff` now means "we ended it, refund the fee". A staff
  cancel made because the caller asked support to cancel is a caller end
  under Rafael's rule but would refund the fee. The advance helper also
  defaults `canceled` to `by_staff`, so test-mode callers who advance to
  canceled see the full-refund path, not the `/cancel` path.
- Evidence: Goals, "refunded ... when we end the request (`canceled` with
  detail `lob_failure` or `by_staff`)"; `ADVANCE_DEFAULT_DETAILS`.
- Suggested fix: One sentence in the plan 0001 note for plan B: staff
  cancel at the caller's request records `by_caller`. The advance helper
  default can stay; mention it in the advance route description if the
  docs pass touches it.

## Compliance checklist coverage

- 1 Data classification: applies lightly; existing classified columns.
  Table mislabels them (R2-6).
- 2 Security: no new routes, inputs, roles or external calls. Cheap
  refunds on mailed requests are gated on live mode (R1-2 resolved).
- 3 Privacy: does not apply; no personal data.
- 4 HR and employment law: does not apply.
- 5 SOC2: CC8 via plan, ASR and `Plan:` trailers; covered. No policy file
  touched.
- 6 AI-specific: does not apply.

## Out of scope

- Customer-facing terms must state the fee and the refund rule; the plan
  flags it to Rafael.
- The completed-without-received gap (R2-3) for pages predates this plan;
  tightening `isAllowedStep` so `processing` is entered only at
  `received` from outside `processing` would close it for every line and
  belongs with plan B's intake work.

## Verdict rationale

The revised design is sound: a `refundable` fee on `caller_end`, settled
on first return, caller cancel and expiry and refunded on our failures,
keeps totals unchanged and never leaves money stranded on the paths that
exist today. Two majors remain: the Approach still spells out the round 1
`settled` at create build, which would silently undo R1-1, and the
`account_closed` cancel detail has no rule. Both are one-line plan fixes
plus a test assertion each.
