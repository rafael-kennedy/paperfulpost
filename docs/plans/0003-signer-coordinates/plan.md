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

## Executive summary

A caller can describe where a signer is with a postal address, with a
latitude and longitude, or with both. Mailing paper to the signer still
needs a postal address. Coordinates exist for the step Rafael named:
picking a PO box near the signer so the signed original travels a short way
back. That step does not exist yet, so this plan accepts coordinates,
checks them, and does not keep them. When local boxes ship, the router picks
a box at creation time and only the box is stored. The API shape is final
now, so callers and SDKs need no later change. No vendor, no new stored
personal data, no idle cost. Estimate: 220k tokens.

## Goals

- `signer.coordinates` (`latitude`, `longitude`) accepted on
  `POST /v1/signature_requests` and `POST /v1/quotes`, beside the existing
  optional `signer.address`. Either, both or neither may be given, except
  that mailed delivery still requires `signer.address`.
- Coordinates range-checked, then discarded. Nothing derived from them is
  stored, logged, returned or sent anywhere.
- The TS, Python and Rust SDKs, the MCP server and the docs site accept and
  document the field, including that it is not stored yet.

## Non-goals

- Assigning or operating more than one PO box. That plan decides how a box
  is chosen and what it stores.
- Reverse geocoding coordinates to a mailing address, or geocoding an
  address. Both need a vendor that receives personal data.
- Storing coordinates in any form, rounded or sealed. See D1.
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
  component `SignerCoordinates`, with `minimum` and `maximum` set in its
  `.openapi()` metadata so the spec shows the bounds. `numberParam`
  accepts numeric strings, so multipart `signer[coordinates][latitude]`
  works. Added to `signerSchema` as `coordinates: coordinatesSchema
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
  - Idempotency stores a hash of the body and the response. The hash is
    one-way and already covers the address; the response does not echo
    `signer`.
  - Event snapshots and webhook payloads serialize the stored row, which
    has no coordinates.
  - Error responses name the parameter, never its value. A test pins this
    for an out-of-range latitude.
- **Mailed delivery**: unchanged. `delivery: mail` or
  `mail_with_return_envelope` without `signer.address` still fails with
  `parameter_missing` on `signer.address`, coordinates or not.
- **Response**: no new field. A `has_coordinates` flag would need storage
  to answer on later reads.
- **Forward path**: the PO box plan reads `signer.coordinates` at creation,
  picks a box, and stores the box. It then owns the compliance analysis for
  device-derived location (CPRA precise geolocation, Cal. Civ. Code
  1798.140(w), an area test of a 1,850 foot radius circle; asr-01 R1-1).
- **SDKs**: regenerate from `openapi.json`: TS types, Python models, Rust
  typify types. `numberParam` is a number or numeric string, so the Rust
  type is generated as that union, matching existing rectangle fields.
  The drift tests already fail if any SDK lags the spec.
- **MCP**: the `create_signature_request` and `create_quote` input schemas
  gain the same object; the description says coordinates do not replace an
  address for mailed delivery and are not stored yet.
- **Docs site**: signature requests and quotes reference pages, and the
  conventions guide, gain the field, the mailed-delivery rule and the
  not-stored note. Reference prose is technical documentation, not product
  copy.
- **Glossary**: "signer coordinates" added to `docs/glossary.md`.

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Schema, OpenAPI bounds, tests | Sonnet | Follows the address pattern | 50k |
| 2 | Regenerate TS, Python, Rust SDKs; MCP schemas; docs pages; glossary | Sonnet | Follows existing patterns | 60k |
| 3 | ASR rounds (expect 2 more) | Opus | Review | 60k |
| 4 | Verification rounds (expect 1 to 2) | Opus | Review | 50k |
| | **Total** | | | **220k** |

## Data model changes

None. No table, column, sealed field or generator changes. Rule 5
(generators) does not apply.

## Tests

All vitest integration tests, colocated.

- JSON create with coordinates and link delivery succeeds; the stored row,
  the `signature_request.created` event payload and the saved idempotent
  response contain neither coordinate value. Alarms on: coordinates
  persisted anywhere.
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
  call. Alarms on: MCP schema lagging.
- SDK drift tests (existing) for TS, Python and Rust.

No Playwright tests: no UI changes.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Signer coordinates (request body only) | confidential in transit | zod validation | Caller | No | None: discarded after validation |

- New input: two numbers, range-checked by zod.
- No new external calls, secrets, roles, tables or tenant boundaries.

## Compliance impact

- Data inventory: no new stored field.
- CPRA sensitive personal information: not stored, so no notice or
  right-to-limit duty arises from storage. Processing in memory for
  validation only is disclosed in the API docs ("not stored").
- `docs/compliance/`: unchanged. `processors.md`: unchanged.

## Cost impact

- Idle cost: $0.
- Marginal cost: none measurable.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| D1 | Store coordinates before local PO boxes exist | blocking | Accept, check, do not store | Storing coarsened (0.02 degrees) is ready for re-routing old requests but holds sensitive data with no use; geocoding adds a processor, a fee and misdelivery risk | 1, 2 |

"Local po boxes" has two readings: boxes near the signer for return mail
(this plan's reading), or boxes near the caller. Coordinates on the signer
serve the first. If Rafael meant the second, the field belongs on the
account, and D1's answer still holds.

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | asr-01.md | CHANGES REQUIRED |

### Rebuttals

None. Every round-1 finding is fixed or made moot by not storing
coordinates (R1-1, R1-2, R1-4 and the storage minors), or fixed in text
(R1-3 CLI, glossary, tests for quotes and MCP, OpenAPI bounds, D1 readings).

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

## Deviations

## Token actuals

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|

## Retrospective
