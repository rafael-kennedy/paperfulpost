# ASR 03: Plan 0004 Refund unreturned requests minus a creation fee

| Field | Value |
|---|---|
| Plan | `docs/plans/0004-unreturned-refund/plan.md` at commit `38184b7` |
| Reviewer | Claude Code subagent, Opus 5.5, fresh context |
| Date | 2026-12-17 |
| Verdict | APPROVED |

## Prior findings

Settled by Rafael and not reopened: a 5 cent fee carved out of the base,
refund on caller cancel and on expiry when nothing was returned.

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | Fee is born `refundable` with `settles_on: 'caller_end'` in Goals, Approach and the data model row alike; `lob_failure` and `by_staff` refund it, and a test asserts the fee line ends `refunded`. |
| R1-2 | Resolved | Summary says postage is not priced; launch gate recorded for the plan 0001 note. Live mode is still refused, so no money moves before the gate. |
| R1-3 | Resolved | Notes at plan 0001's Billing table, unit 10 test line and account close rule, and in plan 0002; `applyCharges` comment updated. See R3-3 for one adjacent paragraph. |
| R2-1 | Resolved | Approach bullet now pushes `state: 'refundable', settlesOn: 'caller_end'`. No remaining `settled`/`create` text in the plan. |
| R2-2 | Resolved | `account_closed` named with `by_caller` (settle fee, then refund); `refundOpenCharges` runs on every `canceled` whatever the detail; `account_closed` test added. |
| R2-3 (minor) | Resolved | `completed` now settles `first_return_received` and `caller_end`, with a test for completing without passing `received`. |
| R2-4 (minor) | Resolved | Unit 10 test line and account close rule are named. |
| R2-5 (minor) | Resolved, with a gap | Seed mechanism stated directly; generator text still loose, see R3-1. |
| R2-6 (minor) | Resolved | Table says `confidential`. |
| R2-7 (minor) | Resolved | Summary and Work units both say 170k (60 + 20 + 50 + 40). |
| R2-8 (minor) | Resolved | `by_staff` is defined as our own reason; a staff cancel at the caller's request records `by_caller`. |

## Findings

Walked every way a request ends against `NEXT_STATUSES`, `isAllowedStep`
and `applyCharges` (`src/requests/requests-contract.ts`),
`REQUEST_STATUS_DETAILS` (`requests-shared.ts`) and every caller of
`transitionSignatureRequest` (cancel, advance helper, create's mail step,
`match-intake.ts`, `complete-intake.ts`), under the plan's new rules:

| Terminal step | Allowed from | Plan's charge step | Fee ends | Other lines end |
|---|---|---|---|---|
| `completed` | `processing`, `requires_action` | settle `first_return_received`, `caller_end` | settled | settled |
| `canceled`/`by_caller` | `awaiting_signer`, `requires_action` | settle `caller_end`, refund rest | settled | refunded, or already settled at receipt |
| `canceled`/`account_closed` | same | same as `by_caller` | settled | same |
| `canceled`/`by_staff` | same | refund rest | refunded | refunded, or already settled |
| `canceled`/`lob_failure` | same | refund rest | refunded | refunded, or already settled |
| `expired` | `awaiting_signer`, `requires_action` | settle `caller_end`, refund rest | settled | refunded, or already settled at receipt |

Every terminal step now leaves the fee either `settled` or `refunded`, and
no line Plan A charges (`creation_fee`, `pages`, `unbranded`) is left
`refundable`. Settling is idempotent (`settleLines` filters on
`state = 'refundable'`), so `completed` after `received` is harmless.
The intake role (`pfp_intake_dev`) already has `update` on
`request_charges`, so the new settle on `completed` works on the intake
path. `request_charges_amounts` allows a 0 cent pages line (cap case),
`request_charges_line_unique` allows one fee line, `/v1/balance` sums by
state, and `readRequestPrices` orders by `created_at, line`, which puts
`creation_fee` first, matching a `line`-sorted `priceRequest`. Only two
existing tests assert the old prices or states
(`advance-signature-request.test.ts`, `scenario-developer-account.test.ts`),
both named. No hand-written docs page states the old expiry rule.

### R3-1: Generator change text is loose and contradicts the seed bullet

- Severity: minor
- Category: testing
- Finding: The data model row says `generate-request-charge.ts` "produces
  `creation_fee` lines in each state", while the Tests section says
  "`generateRequestCharge` never sees the price list" and the seed inserts
  the fee explicitly. The generator today hard-codes `line: 'pages'`,
  `settlesOn: 'first_return_received'` and `cents: Math.max(200, quantity
  * 50)`; a `creation_fee` override alone would give a fee line with a
  random quantity of 1 to 30 and a pages-sized amount. The pages default
  also still ignores the carve-out (R2-5 asked for it to subtract 5).
- Evidence: plan Data model row; plan Tests, "since `generateRequestCharge`
  never sees the price list (R2-5)"; `src/billing/generate-request-charge.ts`.
- Suggested fix: Say exactly what changes: the pages default becomes
  `Math.max(200, quantity * 50) - 5`, and the generator gives
  `quantity: 1, unitCents: 5, cents: 5, settlesOn: 'caller_end'` when
  `line: 'creation_fee'` is passed (or drop the generator claim and keep
  only the explicit seed).

### R3-2: Goals still list the fee's settle events as a closed list without `completed` and `account_closed`

- Severity: minor
- Category: correctness
- Finding: Goals say the fee settles on "first return received, caller
  cancel, or expiry". The Approach adds `completed` and `account_closed`.
  Goals also say "`SETTLES_ON_EXPIRY` becomes empty, and
  `settleChargesOnExpiry` is removed", which reads as keeping an empty
  constant beside a removed function (Knip would flag the constant).
  The Approach is right; Goals lag it. Also unnamed in the comment update:
  `refundOpenCharges`' comment ("Plan A has no creation fee", "after
  settleChargesOnExpiry") and `priceRequest`'s header comment ("as one
  pages line") will be wrong after the change.
- Evidence: plan Goals bullets 2 and 3; `src/billing/billing-contract.ts`
  comments on `priceRequest` and `refundOpenCharges`.
- Suggested fix: Make the Goals list "first return received, completed,
  caller cancel, account close, or expiry"; say `SETTLES_ON_EXPIRY` and
  `settleChargesOnExpiry` are both removed; add those two comments to the
  comment update.

### R3-3: Plan 0001's "Cleared versus refundable" paragraph also states the old expiry rule

- Severity: minor
- Category: scope
- Finding: Besides the Billing table row, plan 0001's next paragraph says
  "A line settles when its work is done: the base when the first envelope
  is received or the request expires". A note placed only at the table
  row may be missed by a plan C author reading the paragraph that defines
  settlement.
- Evidence: `docs/plans/0001-paperfulpost/plan.md`, "Cleared versus
  refundable".
- Suggested fix: Put the dated note at that sentence too, or place the
  table note so it clearly covers the paragraph.

### R3-4: Seeded terminal requests keep every line `refundable`

- Severity: minor
- Category: testing
- Finding: `seedRequest` seeds any status (the developer scenario seeds a
  `completed` request) but `seedRequestChildren` always inserts the charge
  `refundable`. With the fee added the same way, seeded data breaks the
  invariant this plan's tests now assert ("no line left `refundable`" at
  an end). Pre-existing for pages; the plan extends it to a second line.
- Evidence: `src/seed/scenarios/scenario-builders.ts` `seedRequest`,
  `seedRequestChildren`; `scenario-developer-account.ts` seeds
  `status: 'completed'`.
- Suggested fix: Pass the status into `seedRequestChildren` and seed the
  states the transition would leave (settled for `completed`; fee settled
  and pages refunded for `expired` and `by_caller`). Cheap now, and plan C
  will need it.

## Compliance checklist coverage

- 1 Data classification: applies lightly; new rows use existing
  `confidential` columns under existing RLS. Covered.
- 2 Security: no new routes, inputs, roles or external calls. Cheaper
  abandoned mailed requests are gated on live mode by the launch gate.
  Covered.
- 3 Privacy: does not apply; no personal data.
- 4 HR and employment law: does not apply.
- 5 SOC2: CC8 via plan, ASR and `Plan:` trailers. Plan notes in 0001 and
  0002 are plans, not policy files, so no `Approved-by:` is needed.
  Covered.
- 6 AI-specific: does not apply.

## Out of scope

- Create's mail step leaves a request at `printing` when the provider or
  the transition fails ("the request stays at printing and the failure is
  logged"). Such a request now expires keeping the 5 cent fee although we
  never mailed it. It kept the whole base before this plan, so this is an
  improvement; a full refund there belongs with plan B's `lob_failure`
  handling.
- The advance helper defaults `canceled` to `by_staff`, so a test-mode
  caller who advances to canceled sees the full refund, not the
  `/cancel` result. Mentioning it in the advance route description would
  help developers; not required.
- `isAllowedStep` lets a request enter `processing` at `checking` without
  passing `received`; such a request then canceled or expired refunds
  pages after a return. Pre-existing, for plan B's intake work.
- Customer-facing terms must state the fee and the refund rule; flagged
  to Rafael in the plan.

## Verdict rationale

All round 1 and round 2 blockers and majors are fixed in the text, and
the plan is now consistent between Goals, Approach, data model and tests
on the fee's state and settle points. Walked against the code, every
terminal step leaves the fee settled or refunded and leaves no Plan A
line refundable. Four minors remain, all wording or seed fidelity, none
blocking.
