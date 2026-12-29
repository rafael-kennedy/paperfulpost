# Plan 0013: Build the December 15 price list into billing

| Field | Value |
|---|---|
| Status | Approved |
| Requested by | Rafael |
| Author | Claude Code, Opus 5.5 |
| Date | 2026-12-29 |
| ASR rounds | See ASR history |

## Request

Rafael, Decision desk, 2026-12-29 19:30 UTC, option "dec15": use his
December 15 price list. It replaces the list in go-live decision 5 and plan
0008 C1. The lines this plan builds, as the decision record summarizes them:

> - Page $0.50, minimum $2.00, unbranded $1.00, creation fee $0.05: unchanged.
> - Attestation $5.00 (full refund if no attestation is performed).
> - Outbound letter $3.00, return envelope included, up to 3 printed pages,
>   then $0.20 per page (refunded only if Lob rejects the letter).
> - Hold $2.00 for the first year, $1.50 for each further year (not refunded
>   for time held).
> - Release of a held original: $8.00 plus USPS postage at cost (refunded if
>   USPS or Lob rejects the address).

The orchestrator's brief adds: the caller still chooses whether a return
envelope is enclosed; extension years are further years when a first year
was already paid; production rows come by migration; the "PENDING RAFAEL'S
PRICE DECISION" comment goes; go-live decision 5 and step 40 follow the new
list.

## Executive summary

Callers pay the December 15 prices: attestation $5.00; a mailed letter $3.00
with the return envelope at no extra charge and 3 pages included, then $0.20
a page; a hold $2.00 for the first year and $1.50 for each further year,
extensions included; and a new release fee of $8.00 plus USPS postage for
mailing back a held original. Page prices do not change. The prices load into
production by a database migration, so go-live step 40 no longer pastes a
price file. Postage is charged as one fixed number, the published price of a
USPS Priority Mail Flat Rate Envelope, which is what staff pay; it must be
updated when USPS changes prices. No idle cost. Estimate 510k tokens. Risk:
a wrong amount charged to a live caller, caught by the pricing tests.

## Goals

1. `price_list` in production holds the December 15 list, loaded by
   migration `0025_dec15_prices` with a down file.
2. `priceRequest`, `priceHoldExtension` and `priceRelease` charge the new
   lines as described in Approach.
3. `TEST_PRICE_LINES` equals the production rows, and the pending comment
   is gone.
4. The API reference, OpenAPI descriptions, copy draft and go-live runbook
   name the new lines.

## Non-goals

- The request line's refund rule. The December 15 text says "not refunded
  once created, unless we fail"; plan 0004 (December 17, later) chose to
  refund cancels and expiries with nothing returned, minus the 5 cent
  creation fee. That stands; this plan does not touch the pages lines.
- The "witness logged" destruction wording in the December 15 text: stale
  (plan 0010). Nothing here mentions a witness.
- Lob postage by weight or zone, and any new staff action for releases.

## Approach

**In plain terms.** Every price lives as a row in one price table, and the
code reads the rows to build a bill of named lines. We change the numbers,
add four line names (a first hold year, a further hold year, the release,
the release postage), drop one (return envelope), and change how the letter
counts pages so the first 3 are included.

**Lines and how each is computed** (`src/billing/billing-contract.ts`):

| Line | Cents | Charged | Settles on |
|---|---|---|---|
| `attestation` | 500 | once, when asked | `attestation_done` (unchanged) |
| `outbound_letter` | 300 | once per mailed request, with or without return envelope | `lob_accepted` (unchanged) |
| `outbound_page` | 20 | quantity `pageCount - 3`, only when `pageCount > 3` | `lob_accepted` (unchanged) |
| `hold` | 200 | quantity 1 at create when a hold is asked | `hold_filed` (unchanged) |
| `hold_further_year` | 150 | at create, quantity `ceil(hold_days / 365) - 1`, only when above 0 | `hold_filed` |
| `hold_extension` (row name kept) | unit read from `hold_further_year` | quantity `ceil(days / 365)` | `hold_filed`, settled at once (unchanged) |
| `release` | 800 | on confirm | `release_accepted` (unchanged) |
| `release_postage` | USPS Flat Rate Envelope price | on confirm, with `release` | `release_accepted` |

`return_envelope` leaves the list and the code. `PriceOptions.mail` becomes
`mail: boolean`, since the two mail deliveries now price the same; the
delivery still decides whether Lob encloses the envelope (`send-letter-task.ts`
is unchanged), and `checkReturnEnvelopeFits` still limits its pages.

**What "printed pages" counts.** The pages of the caller's document:
`pageCount`, the same number the `pages` line charges and that both the quote
and the create know. Not counted: Lob's address page, our cover sheet, the
signature page we append when no field is placed, and the unbranded return
sheet. Those are ours, so the $3.00 covers them, and the quote (which does
not know whether a signature page will be appended) agrees with the create.
Rejected: counting every sheet Lob prints, which would make a 1-page
document cost more than "3 included" suggests and make quotes disagree with
creates.

**Hold extension years are always further years.** `original_extend` takes
only an original with `status = 'held'` and a `hold_until`, which exists only
when the request was created with `disposition: "hold"`, which charged the
first year. So an extension never pays the first-year price, and no lookup of
earlier lines is needed.

**Release postage.** Today a release is not sent through Lob: staff mail it
by USPS Priority Mail with tracking (`staff_release_mail` records the
tracking number), and the charge is made when the account user confirms, before
anyone buys a label. So Lob's reported cost does not exist for a release, and
the label's real price is only known after the charge. Options:

- A, recommended: staff always use the Priority Mail Flat Rate Envelope,
  whose price is the same for every US address. The `release_postage` row is
  that price at the Click-N-Ship rate staff pay, so "at cost" is exact:
  $11.97 (1197 cents), the Priority Mail Flat Rate Envelope Commercial price
  in USPS's Time-Limited 2026 Price Change Notice 123, effective 2026-10-04
  through 2027-01-17
  (https://pe.usps.com/resources/PriceChange/Time-Limited%20OCT%202026%20Price%20Change%20-%20Notice123%20PDF%20-%20Final.pdf).
  The price from 2027-01-17 is not yet published; when USPS publishes it,
  `release_postage` gets a new dated price_list row (a new migration), and
  until then we charge the old price. The staff release copy names the Flat
  Rate Envelope (R1-3). Tradeoff: every USPS price change (usually January
  and July) needs such a row.
- B, rejected: staff enter the label's price at mailing and we charge it
  then. A second live charge after confirm can fail on the balance, and the
  original would be stuck between confirmed and mailed.

**Refund rules, December 15 versus today:**

| Line | December 15 | Today | Difference |
|---|---|---|---|
| Attestation | Full refund if not performed | Refunded on cancel, expiry, or completion without attestation | None |
| Outbound | Refunded only if Lob rejects | Settles when Lob accepts; refunded on Lob rejection, and also on any cancel or expiry before Lob accepts | A letter canceled before it reached Lob is refunded today. See open decision 2. |
| Hold | Not refunded for time held | Settles when filed; refunded only if the request ends before the paper is filed. Extensions settle at once | None: nothing is refunded once time is held |
| Release | Refunded if USPS or Lob rejects the address | A live address is checked with Lob's US verification (USPS data) before the release is created and before anything is charged; a rejected address is never charged | None for verification. No path refunds a confirmed release that staff later cannot mail. See open decision 3. |

**Engineering detail.**

- `pushMailLines`: one `outbound_letter`; `outbound_page` only when
  `pageCount > 3`, quantity `pageCount - 3`. Remove the return envelope push.
- `priceRequest`: hold pushes `hold` quantity 1 and, for more than one year,
  `hold_further_year`.
- `priceHoldExtension`: unit from `hold_further_year`; empty price when the
  list has none (as today when `hold` is missing).
- `priceRelease`: pushes `release` then `release_postage`.
- `read-price-options.ts`: `mail: isMailedDelivery(delivery)`.
- `generate-price-line.ts`: `TEST_PRICE_LINES` is the production list; the
  comment says so and names the migration. The pending comment goes.
- `generate-request-charge.ts` reads the same list, so needs no logic change.
- `originals.test.ts` drops its hand-inserted `release` row (700 cents), now
  in the seeded list.
- Docs, then `pnpm openapi:emit` and `pnpm sdks:generate`: the `price`
  lines description (`signature-request-schemas.ts`, drop `return_envelope`,
  add `hold_further_year`, `release`, `release_postage`); the extend
  description (`requests-routes.ts`, docs-site `signature-requests.md`:
  "by the year begun at the further-year price; each hold and each
  extension is priced by the years it begins", R1-6); the release descriptions
  (`requests-routes.ts`, `original-release-routes.ts`: "charges the release
  fee and its postage"); copy draft `COPY_DASH_RELEASE_BODY` the same, and
  `COPY_STAFF_RELEASE_ROW` plus the releases screen comment name the
  Priority Mail Flat Rate Envelope (R1-3).
- `pushMailLines` loses its live-mode "no live letter until postage is
  priced" check and its comment, and `charging.test.ts` loses the test for
  it (R1-5): the migration ships `outbound_letter`.
  `docs-site/errors.md` has no prices and is unchanged.
- `docs/runbooks/go-live.md`: decision 5 lists the new prices and says they
  load by migration at deploy; step 40 becomes legal documents only, with a
  note that `release_postage` needs a new dated row when USPS publishes its
  2027-01-17 price; step 42 drops "the prices" from what live requests need
  (R1-4).
- Rejected: one `hold` line with a computed amount (amount no longer equals
  quantity times unit, and the caller cannot see the first-year split).

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Billing code, migration and down file, generators, tests, OpenAPI emit and SDK regeneration, docs-site, copy draft, go-live runbook | Opus | Money charged to live callers; one session, run as its own agent (subagent floor 120k) | 150k |
| 2 | ASR, 2 rounds expected | Opus | Same risk | 240k (2 x 120k floor) |
| 3 | Verification, 1 round | Opus | Same risk | 120k (floor) |
| | **Total** | | | 510k |

The calibration table puts ASR at 40k to 100k and verification at 30k to
80k, but plan 0012's actuals (each fresh reviewer near 100k to 120k on a
small change) say the per-agent floor is the real cost, so each agent run
is budgeted at the 120k floor.

## Data model changes

- No schema change. `price_list.line` and `request_charges.line` are free
  text, and the unique line index allows `hold` and `hold_further_year` on one
  request.
- Migration `drizzle/0025_dec15_prices.sql` (`pnpm db:generate --custom`,
  journal entry, snapshot copied unchanged): inserts `pages` 50, `minimum`
  200, `unbranded` 100, `creation_fee` 5, `attestation` 500, `hold` 200,
  `hold_further_year` 150, `outbound_letter` 300, `outbound_page` 20,
  `release` 800, `release_postage` 1197 (Notice 123, Commercial column), all with
  `effective_from = '2026-12-29T19:30:00Z'`.
- Rollback `drizzle/down/0025_dec15_prices.down.sql`: deletes those rows by
  line and that `effective_from`.
- Generator: `TEST_PRICE_LINES` in `src/billing/generate-price-line.ts`
  holds the same eleven rows; `seedPriceList` and `generatePriceLine` use it
  unchanged. Request rows already charged keep their own lines.

## Tests

All integration (vitest), in `src/billing/billing-contract.test.ts` unless
named. No Playwright.

1. A freshly migrated database (`buildSnapshot` then `openSnapshot`, before
   any reset) holds exactly `TEST_PRICE_LINES`: alarms when the shipped
   prices drift from the ones every other test exercises.
2. Letter pricing: a 3-page mailed request has one `outbound_letter` and no
   `outbound_page`; a 5-page one has `outbound_page` quantity 2; `mail` and
   `mail_with_return_envelope` give the same total. Alarms on the included
   pages or a return envelope charge coming back.
3. Hold pricing: 365 days is `hold` only; 400 days adds
   `hold_further_year` quantity 1; an extension of 400 days is
   `hold_extension` quantity 2 at 150. Replaces the current per-year test.
4. Release: `priceRelease` charges `release` and `release_postage`, and
   the existing originals test settles both when staff mail it
   (`src/originals/originals.test.ts`).
5. Existing tests updated to the new list, lines and numbers (R1-1):
   `src/billing/charging.test.ts` (no `return_envelope`, a 400-day hold is
   `hold` plus `hold_further_year`, a 2-page letter has no `outbound_page`,
   and the "refuses a live letter" test goes with the check, R1-5),
   `src/billing/balance-invariant.test.ts` (`mail` boolean),
   `src/mail/send-letter-task.test.ts` (no `return_envelope`),
   `src/seed/scenarios/scenario-developer-account.test.ts` (seeded rows),
   `src/originals/originals.test.ts` (hold and extension amounts).

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| `price_list` rows | public | every role that prices | migration | no | kept |
| `request_charges` new line names | confidential (unchanged) | account, staff | `chargeAccount` | no | as today |

No authn or authz change, no new input, no new external call, no secret,
no personal data. Tenant isolation unchanged.

## Compliance impact

None apply beyond accuracy of charges: no personal data is added, read or
logged, and no processor changes. Price display in the API is the existing
`price` object.

## Cost impact

- Idle cost: $0.
- Marginal cost: none new. Release postage is passed through at the flat
  rate price.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| 1 | How release postage is known at charge time | default-proceeds | Option A: always ship releases in a Priority Mail Flat Rate Envelope and charge its published Click-N-Ship price as `release_postage` | Exact today; needs a new price_list row when USPS changes prices. Option B (charge the label after mailing) can fail on the balance and strand the original | None |
| 2 | A letter canceled before Lob accepts it | default-proceeds | Keep refunding it, as today. Nothing was printed or mailed, and Lob sends the letter seconds after create, so the window is tiny | Literal December 15 text keeps the $3.00 on a cancel in that window | None |
| 3 | A confirmed release staff cannot mail | default-proceeds | Build nothing now. The address passed Lob's USPS check before the charge; a rare counter refusal is refunded by an admin ledger adjustment | No self-serve path; the release stays confirmed until handled by hand | None |

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | Approved, 6 minors, all applied |

### Rebuttals

_Per finding ID, for blockers and majors not fixed. A reason, not just disagreement._

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

_Concern entries (`docs/concerns/`) raised during this plan. Mark those not yet
reviewed. Filled before `Done`._

## Deviations

- `src/receipts/receipts.test.ts` "the custody timeline" now clears the
  account's features before it starts. Its "no hashes without
  traceability" check relied on seed 711 drawing an account without
  `traceability` (a 10% chance in `generateAccount`); the two added price
  rows shift the scenario's random sequence and that account drew it. The
  test now states its precondition instead of depending on the draw.
- The Flat Rate Envelope instruction sits after the bracket in
  `COPY_STAFF_RELEASE_ROW` ("... confirmed {confirmed}] Ship in a Priority
  Mail Flat Rate Envelope."), so it survives when the placeholder part is
  rewritten.
- Docs-site reference pages are rendered from `openapi.json` at
  `pnpm docs:build` and are not tracked, so only the OpenAPI descriptions
  changed for them.

## Token actuals

_Appended after completion._

Estimate and ratio use input (incl. cache writes) plus output. Cache reads are
recorded separately. See `docs/process/planning.md`.

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| 0 | Plan writing | not estimated | 125.0k | not recorded | n/a | orchestrator report |
| 2 | ASR round 1 | 120k (one round of 240k) | 129.6k | not recorded | 1.08 | orchestrator report |
| 1 | Build, one session | 150k | about 120k | not recorded | 0.80 | executor's own estimate, no meter in session |

## Retrospective

_Required if any ratio exceeds 1.5. See `docs/process/token-retrospective.md`._
