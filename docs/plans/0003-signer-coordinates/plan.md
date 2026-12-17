# Plan 0003: Signer coordinates

| Field | Value |
|---|---|
| Status | In ASR |
| Requested by | Rafael |
| Author | Claude Code, Opus 5.5 |
| Date | 2026-12-17 |
| ASR rounds | See ASR history |

## Request

Rafael, 2026-12-17, project chat:

> APIs should be able to accept an address or coordinate. At some point in
> the future we can dynamically assign local po boxes

> Let's also store the city and state, to identify places where a local
> franchise is justified

D1 answered on the decision card, 2026-12-17: "Accept, check, don't store".
D2 (how city and state are stored) is pending; this plan assumes its
recommended option.

## Executive summary

A caller can describe where a signer is with a postal address, with a
latitude and longitude, or with both. Mailing paper to the signer still
needs a postal address. Coordinates exist for the step Rafael named:
picking a PO box near the signer so the signed original travels a short way
back. That step does not exist yet, so this plan accepts coordinates,
checks them, and does not keep them. When local boxes ship, the router picks
a box at creation time and only the box is stored. The API shape is final
now, so callers and SDKs need no later change.

To show where a local franchise would pay, each live request adds one to a
monthly count for its signer's city and state (from the address), or for a
roughly 50 km map square (from coordinates alone). Counts carry no link to
any request or account. No vendor, no idle cost. Estimate: 380k tokens.

## Goals

- `signer.coordinates` (`latitude`, `longitude`) accepted on
  `POST /v1/signature_requests` and `POST /v1/quotes`, beside the existing
  optional `signer.address`. Either, both or neither may be given, except
  that mailed delivery still requires `signer.address`.
- Coordinates range-checked, then discarded. Nothing derived from them is
  stored, logged, returned or sent anywhere.
- Live-mode request creation increments one anonymous monthly count by
  place: city and state from `signer.address`, else a 0.5 degree grid cell
  from `signer.coordinates`, else a `none` bucket as the denominator.
- The TS, Python and Rust SDKs, the MCP server and the docs site accept and
  document the field, including that it is not stored yet.
- Close the idempotency fingerprint gap asr-02 found (R2-4), so "not
  stored" is true: expired idempotency rows are swept, and deleting a
  request's data deletes its idempotency row.

## Non-goals

- Assigning or operating more than one PO box. That plan decides how a box
  is chosen and what it stores.
- Reverse geocoding coordinates to a mailing address, or geocoding an
  address. Both need a vendor that receives personal data.
- Storing coordinates in any form, rounded or sealed. See D1.
- Reports, dashboards or exports of the place counts. Rafael reads them by
  SQL for now; any export later applies a minimum count.
- Counting quotes. A quote is not a request.
- A CLI flag: the CLI has no create command (`login`, `listen`, `trigger`,
  `logs tail`, `events resend` only).

## Approach

In plain terms: the signer section of a request gains a second, optional
way to say where the person is. A street address is what a letter carrier
needs. A map point is what a future router needs to pick the nearest drop
box. Until that router exists we check the point is a real latitude and
longitude and then forget it, because holding a location we cannot use is
risk with no benefit.

Engineering:

- **Schema** (`src/requests/signature-request-schemas.ts`):
  `coordinatesSchema = z.object({ latitude: numberParam(-90, 90),
  longitude: numberParam(-180, 180) })`, registered as the OpenAPI
  component `SignerCoordinates`. `minimum`, `maximum` and the description
  go in `.openapi()` on each property, not the object (asr-02 R2-2). The
  reference pages are generated from these descriptions (R2-3), so the
  field text, the mailed-delivery rule and the not-stored note live there.
  `numberParam` accepts numeric strings, so multipart
  `signer[coordinates][latitude]` works. Its string pattern widens to
  accept exponent notation (`5e-05`), because Python's `str(float)` and
  JavaScript's `String(number)` write small values that way (R2-6). This
  also fixes the same latent bug for rectangle fields.
- **Partial coordinates**: latitude without longitude gets the same error
  code the API gives today for a missing `signer.address.city`, naming
  the missing property; a test pins it (R2-7). Added to `signerSchema` as `coordinates: coordinatesSchema
  .optional()`. Quotes share `signerSchema` through `requestOptionsShape`
  (confirmed in asr-01).
- **Sibling fields, not a union.** A mailed request can send both: the
  address for the letter, coordinates for return routing. Rejected: a
  `location` union of `address | coordinates`, because it forbids that
  combination and breaks `signer.address` for no gain.
- **Discard.** `sealSignerAndMetadata` already builds its sealed fields from
  named properties (`name`, `address`), so coordinates are never sealed.
  The plan adds no code that reads `signer.coordinates` after validation.
  Every place a request body could persist was checked:
  - Request logs store no bodies.
  - Idempotency stores an unkeyed SHA-256 of the body (coordinates
    included, as name and address already are) and the sealed response,
    which does not echo coordinates. Today expired rows are removed only
    when the same key is reused, and `request_delete_data` leaves the
    fingerprint (R2-4). Fix: the existing webhooks cron sweeper deletes
    expired idempotency rows in batches, and `request_delete_data` deletes
    the request's idempotency row. No new schedule or cost.
  - Event snapshots and webhook payloads serialize the stored row, which
    has no coordinates.
  - Error responses name the parameter, never its value. A test pins this
    for an out-of-range latitude.
- **Mailed delivery**: unchanged. `delivery: mail` or
  `mail_with_return_envelope` without `signer.address` still fails with
  `parameter_missing` on `signer.address`, coordinates or not.
- **Response**: no new field. A `has_coordinates` flag would need storage
  to answer on later reads.
- **Place counts** (D2, recommended option). Table
  `signer_place_counts (month date, place_kind text, place_key text,
  count integer, primary key (month, place_kind, place_key))`, with
  `place_kind in ('city', 'grid', 'none')`.
  - `city`: key `STATE/CITY`, city uppercased with whitespace collapsed,
    from `signer.address`. Address wins when both are given.
  - `grid`: key `floor(lat * 2) / 2, floor(lon * 2) / 2`, a 0.5 degree cell
    (about 55 by 40 km in the US), from coordinates alone. No reverse
    geocoding, so no vendor.
  - `none`: neither given.
  - Incremented by `insert ... on conflict do update set count = count + 1`
    in the same transaction that inserts the request, so an idempotent
    replay never double counts and a failed create never counts.
  - Live mode only; test-mode signers are fake by rule.
  - No account ID, request ID or time finer than the month. Not tenant
    data, so no RLS tenant policy: the api role may only call a
    `security definer` function `count_signer_place(kind, key)` and has no
    select on the table. Only the admin role reads it.
  - Not personal data once aggregated without a link (CCPA 1798.140(m)
    de-identified, given the public commitment in D3), so it is kept
    indefinitely and is not touched by `request_delete_data`. Rejected:
    per-request sealed or plaintext city and state (D2 options), and city
    names from coordinates (needs a geocoding vendor or a large bundled
    gazetteer).
- **Forward path**: the PO box plan reads `signer.coordinates` at creation,
  picks a box, and stores the box. It then owns the compliance analysis for
  device-derived location (CPRA precise geolocation, Cal. Civ. Code
  1798.140(w), an area test of a 1,850 foot radius circle; asr-01 R1-1).
- **SDKs**: regenerate from `openapi.json`: TS types, Python models, Rust
  typify types. `numberParam` is a number or numeric string, so the Rust
  type is a union. Its variant names are set to match the rectangle
  fields' `Number` and `String` through the generator's existing rename
  config, not left as `Variant0`/`Variant1` (R2-2). SDK multipart encoders
  need no change once the API accepts exponent notation.
  The drift tests already fail if any SDK lags the spec.
- **MCP**: the `create_signature_request` and `create_quote` input schemas
  gain the same object with the same bounds; the description says
  coordinates do not replace an address for mailed delivery, are not stored
  yet, and should be sent only when the caller already has them.
- **Caller guidance** (R2-1): the field description and docs say to send
  coordinates only if the caller already holds them, never to prompt a
  signer for device location for this field.
- **Docs site**: signature requests and quotes reference pages, and the
  conventions guide, gain the field, the mailed-delivery rule and the
  not-stored note. Reference prose is technical documentation, not product
  copy.
- **Glossary**: "signer coordinates" and "place count" added to
  `docs/glossary.md`, with banned synonyms (`geo`, `latlng`, `position`)
  and matching cspell entries. "location" is not banned, because of the
  HTTP header (R2-8).

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Schema, OpenAPI bounds, exponent pattern, tests | Sonnet | Follows the address pattern | 50k |
| 2 | Place counts: table, migration 0009, definer function, grant, generator, increment in create, tests | Opus | Migration and a privilege boundary | 90k |
| 3 | Idempotency sweep and delete in `request_delete_data`, tests | Opus | Retention logic | 40k |
| 4 | Regenerate TS, Python, Rust SDKs; MCP schemas; docs; glossary | Sonnet | Follows existing patterns | 60k |
| 5 | ASR rounds (expect 2 more) | Opus | Review | 70k |
| 6 | Verification rounds (expect 1 to 2) | Opus | Review | 70k |
| | **Total** | | | **380k** |

## Data model changes

| Change | Generator change (same commit) | Migration and rollback |
|---|---|---|
| New table `signer_place_counts` and function `count_signer_place` | New `src/analytics/generate-place-counts.ts` producing rows with invented city names (from the fake-people word lists) and grid cells in open ocean | `0009_signer_place_counts.sql` creates both and grants execute to the api role; `down/0009` drops them. The function lives in the module's canonical `.sql` file, reapplied after migrations, like `requests-functions.sql` |
| `request_delete_data` also deletes the request's idempotency row | None (no schema change) | Edited in `requests-functions.sql`, the canonical definition; no migration body |

Signer coordinates themselves: no table, column or sealed field.

## Tests

All vitest integration tests, colocated.

- JSON create with distinctive fake coordinates in open ocean and link
  delivery succeeds; the stored row, the opened sealed event snapshot and
  the opened saved idempotent response contain neither value (R2-5).
  Alarms on: coordinates persisted anywhere.
- Multipart create with `5e-05` latitude succeeds. Alarms on: SDK float
  formatting refused again.
- Partial coordinates refused with the pinned code naming the missing
  property.
- Place counts: live create with an address increments `city`; with
  coordinates only increments the right `grid` cell; with neither
  increments `none`; an idempotent replay and a test-mode create do not
  increment. Alarms on: double counting or test data in counts.
- The api role cannot select from `signer_place_counts`. Alarms on: grant
  widened.
- Idempotency: expired rows are swept by the cron handler;
  `request_delete_data` removes the request's idempotency row. Alarms on:
  fingerprints outliving deletion.
- Generator test: generated place-count rows satisfy the table's checks.
- Multipart create with string coordinates succeeds. Alarms on: multipart
  regression.
- Latitude 90.01 and longitude -180.5 refused with `parameter_invalid`
  naming `signer.coordinates.latitude` / `.longitude`, and the error body
  does not contain the value. Alarms on: lost bounds or value echo.
- Mailed delivery with coordinates and no address refused with
  `parameter_missing` on `signer.address`. Alarms on: coordinates treated
  as a mailing destination.
- Quote with coordinates succeeds and prices the same as without. Alarms
  on: quotes schema diverging from create.
- MCP: `create_quote` with coordinates passes them through to the API
  call, and an out-of-range latitude is refused by the tool schema.
  Alarms on: MCP schema lagging.
- SDK drift tests (existing) for TS, Python and Rust.

No Playwright tests: no UI changes.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Signer coordinates (request body only) | confidential in transit | zod validation, place-count cell | Caller | No | None: discarded after validation |
| Place counts (month, city and state or 0.5 degree cell, count) | internal, de-identified aggregate | Admin role | `count_signer_place` | No | Indefinite |

- New input: two numbers, range-checked by zod.
- New privilege: api role gets execute on one definer function, no table
  access. No new external calls, secrets or roles.

## Compliance impact

- Role: paperfulpost is the account's service provider for signer data.
  Receiving coordinates is collection under the CCPA even if not stored,
  so the purpose is stated: validation now, return-box routing later
  (asr-02 R2-1). Notice to signers is the account's duty as the business;
  the field docs tell callers to send coordinates only if they already
  hold them and not to prompt signers for device location.
- Place counts: a service provider may use personal information to build
  or improve its services (CCPA regs 7050(a)(3)), and de-identified data
  needs a public commitment not to re-identify (1798.140(m)). Both need a
  line in Rafael's terms or privacy notice (D3). Counts are not written to
  production until that line exists; the code ships behind
  `PLACE_COUNTS_ENABLED`, off by default.
- Data inventory: one new de-identified table.
- `docs/compliance/`: the data inventory entry for place counts is drafted
  in this plan and committed only with an `Approved-by:` trailer.
  `processors.md`: unchanged.

## Cost impact

- Idle cost: $0.
- Marginal cost: none measurable.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| D1 | Store coordinates before local PO boxes exist | answered: accept, check, do not store | | | |
| D2 | City and state per request or as anonymous counts | blocking | Anonymous monthly counts | Per-request sealed data drops out on deletion and needs the vault to analyze; plaintext breaks the sealing rule | 2 |
| D3 | Terms or privacy notice line on place counts | default-proceeds | Flag stays off until Rafael writes the line | His wording; code can ship dark | turning the flag on |

"Local po boxes" has two readings: boxes near the signer for return mail
(this plan's reading), or boxes near the caller. Coordinates on the signer
serve the first. If Rafael meant the second, the field belongs on the
account, and D1's answer still holds.

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | asr-01.md | CHANGES REQUIRED |
| 2 | asr-02.md | CHANGES REQUIRED |

### Rebuttals

None. Every round-1 finding is fixed or made moot by not storing
coordinates (R1-1, R1-2, R1-4 and the storage minors), or fixed in text
(R1-3 CLI, glossary, tests for quotes and MCP, OpenAPI bounds, D1 readings).
Round 2: all findings fixed in text (R2-1 to R2-8). R2-4 is a
pre-existing gap for name and address too; fixing it here is in scope
because the plan's "not stored" claim depends on it.

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

## Deviations

## Token actuals

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|

## Retrospective
