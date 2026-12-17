# Plan 0003: Signer coordinates

| Field | Value |
|---|---|
| Status | Draft |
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
latitude and longitude, or with both. Today the only use of a location is
mailing the paper to the signer, which needs a postal address, so that rule
stays. Coordinates are kept for the next step Rafael named: picking a PO box
near the signer, so the signed original travels a short way back. v1 still
runs one PO box, so coordinates change nothing about routing yet.
Coordinates are rounded to two decimal places (about 1 km) before they are
sealed, which is enough to pick a nearby box and keeps them out of the
"precise geolocation" category of California privacy law. No vendor, no new
processor of personal data, no idle cost. Estimate: 420k tokens.

## Goals

- `signer.coordinates` (`latitude`, `longitude`) accepted on
  `POST /v1/signature_requests` and `POST /v1/quotes`, beside the existing
  optional `signer.address`. Either, both or neither may be given, except
  that mailed delivery still requires `signer.address`.
- Coordinates rounded to 2 decimal places, then sealed like the address,
  and deleted with the rest of the signer's data.
- The TS, Python and Rust SDKs, the CLI, the MCP server and the docs site
  accept and document the new field.
- The design leaves room for a later `return_po_box` chosen from
  coordinates without another breaking change.

## Non-goals

- Assigning or operating more than one PO box.
- Turning coordinates into a mailing address (reverse geocoding), or an
  address into coordinates (geocoding). Both need a vendor that receives
  personal data; see the decision card answer and Open decisions.
- Any non-US address format.
- Returning coordinates, rounded or not, in any response.

## Approach

In plain terms: the signer section of a request gains a second, optional
way to say where the person is. A street address is what a letter carrier
needs. A map point is what a router needs to pick the nearest drop box. We
store the map point blurred to roughly a neighborhood, locked the same way
we lock the address, so even our own staff cannot read it without the
vault.

Engineering:

- **Schema** (`src/requests/signature-request-schemas.ts`):
  `coordinatesSchema = z.object({ latitude: numberParam(-90, 90),
  longitude: numberParam(-180, 180) })`, registered as the OpenAPI
  component `SignerCoordinates`. `numberParam` already accepts numeric
  strings, so multipart works unchanged. Added to `signerSchema` as
  `coordinates: coordinatesSchema.optional()`. Quotes share `signerSchema`.
- **Sibling fields, not a union.** `signer.address` and
  `signer.coordinates` sit side by side. A caller mailing the paper can
  send both: the address for the letter, coordinates for return routing.
  Rejected: a `location` union of `address | coordinates`, because it forbids
  that combination and is a breaking change to `signer.address` for no gain.
- **Rounding** happens in the request handler before sealing:
  `Math.round(value * 100) / 100`, then normalized so `-0` becomes `0`.
  0.01 degrees is about 1.1 km of latitude and 0.47 to 1.0 km of longitude
  across US latitudes (Alaska to Hawaii). The true point is then within
  roughly 0.6 to 0.8 km of the stored one, more than the 1,850 foot (564 m)
  radius in the CPRA definition of precise geolocation (Cal. Civ. Code
  1798.140(w)). Rejected: rounding at 0.001 (110 m), which is precise
  geolocation; and 0.1 (11 km), which is coarser than a dense city's PO box
  spacing.
- **Sealing**: a new vault field name `signer_coordinates`, sealed under the
  request's data key with its associated data like the other fields, as
  `JSON.stringify([latitude, longitude])`. No index HMAC: nothing searches
  by coordinates, and an HMAC of a 1 km cell would be a linkable location
  token across requests.
- **Storage**: column `requests.signer_coordinates_sealed text null`.
  Classified `confidential`, like the address.
- **Deletion**: the request erasure function in `requests-functions.sql`
  nulls the new column, and the `requests_deleted_data` check constraint
  requires it null once `data_deleted_at` is set.
- **Response**: `signer` gains `has_coordinates: boolean`, so a caller can
  confirm the field arrived without the value coming back. The existing
  `address_hmac` stays as it is.
- **Mailed delivery**: unchanged. `delivery: mail` or
  `mail_with_return_envelope` without `signer.address` still fails with
  `parameter_missing` on `signer.address`, coordinates or not. The error
  docs say so.
- **Test mode**: no magic coordinates. The undeliverable test address stays
  address-only.
- **Forward room for PO boxes**: none built. The later plan adds a response
  field such as `return_po_box` and reads the sealed coordinates in the
  vault; this plan only stores them in a form that plan can open.
- **SDKs**: regenerate from `openapi.json` (TS types, Python models, Rust
  typify types). The drift tests already fail if any SDK lags the spec.
  Rust gains `SignerCoordinates { latitude: f64, longitude: f64 }`.
- **CLI**: `paperful requests create` gains `--signer-latitude` and
  `--signer-longitude`, which must be given together.
- **MCP**: the `create_signature_request` and `create_quote` tool input
  schemas gain the same object; the tool descriptions say coordinates do not
  replace an address for mailed delivery.
- **Docs site**: the signature requests and quotes reference pages and the
  conventions guide gain the field, the rounding, and the mailed-delivery
  rule. Reference prose is technical documentation, not product copy.

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Schema, rounding, sealing, column, migration 0009, erasure and constraint, generators, response field, tests | Opus | Migration plus retention logic | 160k |
| 2 | Regenerate TS, Python, Rust SDKs; CLI flags; MCP schemas; docs pages; drift tests | Sonnet | Follows existing patterns | 120k |
| 3 | ASR rounds (expect 2) | Opus | Review | 60k |
| 4 | Verification rounds (expect 2) | Opus | Review | 80k |
| | **Total** | | | **420k** |

## Data model changes

| Change | Generator change (same commit) | Migration and rollback |
|---|---|---|
| `requests.signer_coordinates_sealed text null` | `src/requests/generate-request.ts` fills it on about half of generated requests (sealed opaque text in fixtures, null on deleted rows); `src/seed/fake-people.ts` gains `pickFakeCoordinates(rng)` returning points in the ocean off the US coast (no real place), used by `scenario-builders.ts` | `0009_signer_coordinates.sql` adds the column; `down/0009` drops it |
| `requests_deleted_data` check gains `signer_coordinates_sealed is null` | Deleted generated rows already null every sealed field | Constraint dropped and re-added in the same migration; down restores the old one |
| Erasure function nulls the new column | None | `create or replace` in the migration; down restores the previous body |

## Tests

All vitest integration tests, colocated.

- Create with coordinates stores a sealed value that opens to the rounded
  pair. Alarms on: rounding skipped, or raw value stored.
- Rounding pins: 38.12345 stores 38.12, -84.4999 stores -84.5, -0.004
  stores 0. Alarms on: precision drift or a `-0` in storage.
- Out of range latitude 90.01 and longitude -180.5 refused with
  `parameter_invalid` naming the field. Alarms on: lost bounds.
- Mailed delivery with coordinates and no address still refused with
  `parameter_missing` on `signer.address`. Alarms on: coordinates
  accepted as a mailing destination.
- Multipart create with string coordinates succeeds. Alarms on: multipart
  regression.
- Request deletion nulls the column, and the database refuses a deleted
  row that keeps it. Alarms on: coordinates outliving erasure.
- Response `signer.has_coordinates` true and no coordinate value anywhere
  in the response body or request logs. Alarms on: leak in a response or log.
- Generator test: generated rows satisfy every check constraint (existing
  test, now covering the new column).
- SDK drift tests (existing) for TS, Python and Rust.
- CLI: one test that the two flags must be given together.

No Playwright tests: no UI changes.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Signer coordinates, rounded to 0.01 degrees | confidential (sealed) | Vault only; no code path opens it in this plan | API on create | No; request logs already redact `signer` | Deleted with the request's personal data, same schedule as the address |

- New input: two numbers, range-checked by zod, rounded before sealing.
  The raw value lives only in request memory.
- No new external calls, secrets, roles or tenant boundaries. The column
  sits behind the existing `requests` RLS policy.

## Compliance impact

- Checklist section on personal data inventory: one new field, classified
  confidential, minimized by rounding, deleted with the request.
- CPRA sensitive personal information: rounded coordinates fall outside
  "precise geolocation" (see Approach). If Rafael chooses exact storage,
  they fall inside it, and the privacy notice must list it and offer the
  right to limit use; that is a `docs/compliance/` change needing his
  approval.
- `docs/compliance/processors.md`: unchanged; no new processor.
- Data inventory docs under `docs/compliance/`, if they list request
  fields, get a one-line addition, committed only with an `Approved-by:`
  trailer.

## Cost impact

- Idle cost: $0.
- Marginal cost: one more sealed field per request; negligible CPU and
  storage.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| D1 | What coordinates do before local PO boxes exist | blocking | Return routing only, rounded to about 1 km, mailing still needs an address | Geocoding adds a processor, a fee and misdelivery risk; exact storage adds CPRA weight for no current use | 1, 2 |
| D2 | `signer.has_coordinates` in responses | default-proceeds | Add it | Lets callers confirm receipt; one more field to keep stable | 1 |
| D3 | Restrict coordinates to US bounds | default-proceeds | No check now; the routing plan refuses points it cannot serve | A bounds check today would encode a box network that does not exist yet | 1 |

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
