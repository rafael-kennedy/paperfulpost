# Verification 01: Plan 0013 Build the December 15 price list into billing

| Field | Value |
|---|---|
| Plan | `docs/plans/0013-dec15-prices/plan.md` |
| Commits | `c52a79a..938104f` (after `3972f6c`, the ASR round 1 approval) |
| Verifier | Claude Code, Opus 5.5, fresh agent |
| Date | 2026-12-29 |
| Verdict | PASS |

Severity counts: 0 blocker, 0 major, 1 minor.

## Runs on 938104f

| Command | Result |
|---|---|
| `pnpm typecheck` | pass |
| `pnpm lint` | pass (ESLint, dependency-cruiser, codes, em-dashes, comment ids, copy, glossary, Knip) |
| `pnpm test` | 118 files, 784 tests, all pass |
| `pnpm test:concurrency` | 8 files, 11 tests, all pass |
| `pnpm openapi:emit`, `pnpm sdks:generate` | no diff: `openapi.json` and the SDKs match the code |
| `node scripts/check-trailers.mjs 3972f6c..HEAD` | pass |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | Tests 1 to 4 are in `billing-contract.test.ts` and `originals.test.ts`; test 5's updates are in all five named files. The removed "refuses a live letter" test goes with its check (R1-5). |
| 2 | Security and privacy controls implemented | Pass | No authn, authz, input, secret or personal data change. `price_list` stays readable by every pricing role. |
| 3 | Migration, rollback, generator changes | Pass | `0025_dec15_prices.sql` inserts the eleven rows; the down file deletes exactly those; journal entry present; `0025_snapshot.json` equals `0024` apart from ids and key order (`jq -S`), with `prevId` chained. `TEST_PRICE_LINES` holds the same eleven rows. |
| 4 | Non-lint conventions | Pass | |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | No policy path touched; `docs/runbooks/go-live.md` is not a policy path. |
| 6 | Deviations listed | Pass | The receipts test precondition, the copy placement and the untracked docs-site reference pages are all listed. |
| 7 | `Plan:` trailers present | Pass | All three commits. |

## Break attempts

Every price below was computed by calling `priceRequest`, `priceHoldExtension`
and `priceRelease` with the shipped `TEST_PRICE_LINES`. Quote and create both
call `priceRequest(list, readPriceOptions(input, { pageCount: document.pageCount }))`
(`create-quote.ts:54`, `create-signature-request.ts:327`), so they price the
same lines; `charging.test.ts` confirms this end to end.

**Letters** (standard branding, no attestation, no hold; cents):

| Pages | No mail | Mail, with or without return envelope | Lines added by mail |
|---|---|---|---|
| 1 | 200 | 500 | `outbound_letter` 300 |
| 3 | 200 | 500 | `outbound_letter` 300 |
| 4 | 200 | 520 | `outbound_letter` 300, `outbound_page` x1 20 |
| 10 | 500 | 940 | `outbound_letter` 300, `outbound_page` x7 140 |

`mail` and `mail_with_return_envelope` produce one `PriceOptions.mail = true`,
so they cannot differ. A 4-page or 10-page `mail_with_return_envelope` is
still refused by `checkReturnEnvelopeFits` before pricing, as before.

**Holds** (on top of a 1-page request at 200): 1 day is refused by the schema
(`hold_days` 30 to 2555) at create and at extend. 30 and 365 days: `hold`
200. 366 and 730: `hold` 200 plus `hold_further_year` x1 150. 731: x2.
2555: `hold` 200 plus `hold_further_year` x6 900 (7 years, $11.00).
Extensions: 30 and 365 days 150; 366 and 730 days 300; 2555 days 1050. All
match the December 15 list. Extensions settle at once
(`extend-original.ts:35`).

**Release**: `release` 800 plus `release_postage` 1197, total 1997, both on
`release_accepted`; the pre-check at request time (`release-original.ts:44`)
uses the same total, so the balance check covers the postage.

**Settlement and refunds**: settling and refunding select on `settles_on`
only, never on line names (`settleCharges`, `refundChargesSettlingOn`,
`refundOpenCharges`). So `hold_further_year` settles with `hold` on
`hold_filed` and is refunded with it if the request ends before filing;
`release_postage` settles with `release`. This matches the plan's refund
table, with open decisions 2 and 3 as stated.

**Requests under old price rows**: each request stores its own lines with
their `settles_on`, so an in-flight request charged an old `return_envelope`
or a `hold` of quantity 2 at 500 still settles and refunds as charged. An
extension of such a request is priced from `hold_further_year` (150 a year),
as the plan says every extension is a further year.

**Migration up and down** (PGlite, through `applyDatabase` and
`rollbackMigration`): up gives the eleven rows at `2026-12-29T19:30:00Z`;
down leaves `price_list` empty. With two older rows inserted first (`hold`
500 and `return_envelope` 50 at 2026-12-01), up makes the new `hold` win in
`readPriceList` and leaves `return_envelope` readable but never pushed by the
code; down removes only the December 15 rows and leaves the older two. A
rolled-back database with no `pages` row refuses every create
(`ERR_CONFIG_INVALID`), so removing the live-letter check cannot mail a free
letter after a rollback.

Not checked: the $11.97 figure and the Notice 123 link, since `pe.usps.com`
is not reachable from this session.

## Findings

### V1-1: The release postage row will likely exceed cost after 2027-01-17

- Severity: minor
- Finding: `release_postage` 1197 comes from USPS's *Time-Limited* 2026
  Price Change (Notice 123), effective 2026-10-04 through 2027-01-17. A
  time-limited change is a seasonal increase that ends on its stated date,
  after which the earlier price applies unless USPS files a new change. So
  the price from 2027-01-18 is probably already known, not "not yet
  published" as the plan and runbook step 40 say. If no row is added by
  then, every release from 2027-01-18 is charged more than the label costs,
  which contradicts the December 15 list's "postage at cost". Go-live is not
  done yet, so no caller is charged today.
- Evidence: `drizzle/0025_dec15_prices.sql` header; plan Approach, option A;
  `docs/runbooks/go-live.md` step 40 note ("When it publishes that price,
  ask an agent for a migration"). `readPriceList` honors `effective_from <=
  app_now()`, so a future-dated row can be added now.
- Fix: confirm the Flat Rate Envelope Commercial price that applies from
  2027-01-18 and add it as a `release_postage` row effective that date in a
  new migration. Or, if it really is unknown, reword the runbook note to say
  that the seasonal price ends on 2027-01-17 and a row is due before then.
  Either may be listed in Deviations and left.
