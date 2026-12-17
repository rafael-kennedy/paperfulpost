# Plan 0003: Signer coordinates

| Field | Value |
|---|---|
| Status | Done |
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
City and state: Rafael's message is the direction. Two cards proposing
aggregate alternatives were withdrawn; the plan stores city and state on
each request as he asked.

## Executive summary

A caller can describe where a signer is with a postal address, with a
latitude and longitude, or with both. Mailing paper to the signer still
needs a postal address. Coordinates exist for the step Rafael named:
picking a PO box near the signer so the signed original travels a short way
back. That step does not exist yet, so this plan accepts coordinates,
checks them, and does not keep them. When local boxes ship, the router picks
a box at creation time and only the box is stored. The API shape is final
now, so callers and SDKs need no later change.

To show where a local franchise would pay, each request with a postal
address also keeps the signer's city and state in plain columns that can be
queried directly. They are erased with the rest of the request's personal
data. No vendor, no idle cost. Estimate: 410k tokens.

## Goals

- `signer.coordinates` (`latitude`, `longitude`) accepted on
  `POST /v1/signature_requests` and `POST /v1/quotes`, beside the existing
  optional `signer.address`. Either, both or neither may be given, except
  that mailed delivery still requires `signer.address`.
- Coordinates range-checked, then discarded. Nothing derived from them is
  stored, logged, returned or sent anywhere.
- Each request with `signer.address` stores `signer_city` and
  `signer_state` in plain columns, erased by `request_delete_data`.
  Coordinates never fill them (D1).
- The TS, Python and Rust SDKs, the MCP server and the docs site accept and
  document the field, including that it is not stored yet.
- Close the idempotency fingerprint gap asr-02 found (R2-4), so "not
  stored" holds: deleting a request's data overwrites its idempotency
  fingerprint, and expired idempotency rows are cleaned up.

## Non-goals

- Assigning or operating more than one PO box. That plan decides how a box
  is chosen and what it stores.
- Reverse geocoding coordinates to a mailing address, or geocoding an
  address. Both need a vendor that receives personal data.
- Storing coordinates in any form, rounded or sealed. See D1.
- Reports or dashboards over city and state. Rafael queries by SQL.
- City from coordinates (needs a geocoding vendor).
- Returning city or state in API responses.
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
  exactly `^-?\d+(\.\d+)?([eE][-+]?\d+)?$`, accepting exponent notation
  (`5e-05`, `1e-7`; R4-9), because Python's `str(float)` and
  JavaScript's `String(number)` write small values that way (R2-6). This
  also fixes the same latent bug for rectangle fields.
- **Partial coordinates**: latitude without longitude gets whatever the
  existing error mapper returns for a missing nested property (today
  `parameter_invalid`, naming the missing property). No mapper change, so
  rectangle-field errors stay as they are; a test pins it (R2-7, R3-7). Added to `signerSchema` as `coordinates: coordinatesSchema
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
    fingerprint (R2-4). Fix, with no cron (R3-5):
    - `request_delete_data` sets `request_sha256` to the fixed sentinel
      `'deleted'` on its existing three-ID match, keeping the row so a
      same-key retry still cannot create a second request (R3-3). `replay`
      gains an explicit sentinel branch: sentinel with `requestID` set
      renders the current (deleted) object, as a same-body retry gets
      today, so `docs/api/errors.md` stays true (R4-4).
    - Claiming a key first runs `delete from idempotency_keys where id in
      (select id from idempotency_keys where expires_at < now() limit
      20)`, in the claim's transaction, so RLS scopes it to the key's
      account and mode (R4-5). The existing `expires_at` index serves it;
      if none exists, migration 0009 adds `(account_id, mode,
      expires_at)`, with its down and snapshot. Cleanup runs only when the
      database is already awake, so scale to zero holds. Bound: expired
      rows of an account and mode go at that account and mode's next keyed
      request; an idle account keeps them until then or until account
      deletion. Those requests still hold the sealed name and address.
  - Event snapshots and webhook payloads serialize the stored row, which
    has no coordinates.
  - Error responses name the parameter, never its value. A test pins this
    for an out-of-range latitude.
- **Mailed delivery**: unchanged. `delivery: mail` or
  `mail_with_return_envelope` without `signer.address` still fails with
  `parameter_missing` on `signer.address`, coordinates or not.
- **Response**: no new field. A `has_coordinates` flag would need storage
  to answer on later reads.
- **City and state** (Rafael, 2026-12-17).
  - Columns `requests.signer_city text null` and `requests.signer_state
    char(2) null`, filled from `signer.address.city` (trimmed, as given)
    and `signer.address.state` when an address is sent, on live requests
    only (asr-04 R4-7). Test-mode signers are fake, so their rows hold
    nothing useful for planning.
  - Classification `confidential` (R4-1): the city is free caller text and
    sits on a row the account links to a named signer, matching the
    precedent of `signature_fields.label` and `anchor_text`. The
    confidential rules are met: tenant-scoped by the existing `requests`
    RLS policy; never in logs, URLs, events, webhooks, responses or error
    reports; read outside the tenant only by Rafael as owner. The
    `requests-schema.ts` header comment changes from "stored only sealed"
    to say the address is sealed and its city and state are kept in plain
    columns for planning.
  - The `signer.address` field description gains one sentence: city and
    state are kept with the request until its data is deleted (R4-7).
  - No backfill: existing rows stay null (R4-8).
  - Erasure: `request_delete_data` nulls both, and the
    `requests_deleted_data` check requires both null once
    `data_deleted_at` is set.
  - Query: Rafael reads them from the Neon SQL console as the owner role,
    for example counts by state and city over live requests.
  - Rejected after review and withdrawn: aggregate counts by ZIP3 or a
    coordinate grid (Rafael asked for city and state on requests).
- **Forward path**: the PO box plan reads `signer.coordinates` at creation,
  picks a box, and stores the box. It then owns the compliance analysis for
  device-derived location (CPRA precise geolocation, Cal. Civ. Code
  1798.140(w), an area test of a 1,850 foot radius circle; asr-01 R1-1).
- **SDKs**: regenerate from `openapi.json`: TS types, Python models, Rust
  typify types. `numberParam` is a number or numeric string, so the Rust
  type is a union. Its variant names match the rectangle fields' `Number`
  and `String` through a change to the generator's
  config, not left as `Variant0`/`Variant1` (R2-2). That config does not
  exist (R3-6): the Rust codegen's `rewrite()` strips `minimum` and
  `maximum` from number-or-string unions, so they generate as `Number` and
  `String` like rectangle fields. SDK multipart encoders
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
- **Glossary**: "signer coordinates" added to
  `docs/glossary.md`, with banned synonyms (`geo`, `latlng`, `position`)
  and matching cspell entries. "location" is not banned, because of the
  HTTP header (R2-8).

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Schema, OpenAPI bounds, exponent pattern, tests | Sonnet | Follows the address pattern | 50k |
| 2 | City and state: columns, migration 0009, check constraint, `request_delete_data`, generators, tests | Opus | Migration and erasure logic | 60k |
| 3 | Idempotency sentinel in `request_delete_data`, expired-row cleanup on claim, tests | Opus | Retention and replay logic | 40k |
| 4 | Regenerate TS, Python, Rust SDKs (codegen change); MCP schemas; docs; glossary | Sonnet | Follows existing patterns | 60k |
| 5 | ASR rounds (4 done, escalated to Rafael) | Opus | Review | 130k |
| 6 | Verification rounds (expect 1 to 2) | Opus | Review | 70k |
| | **Total** | | | **410k** |

## Data model changes

| Change | Generator change (same commit) | Migration and rollback |
|---|---|---|
| `requests.signer_city text null`, `requests.signer_state char(2) null`; `requests_deleted_data` check gains both null | `src/requests/generate-request.ts` fills both from `pickFakeAddress(rng)` on live rows with an address, including the in-mail variant; the draw happens after all existing draws so other fields keep their seeded values (R4-8); deleted rows null them. `src/seed/scenarios/scenario-builders.ts` stores the fake address's city and state | `0009_signer_city_state.sql` adds the columns and drops and re-adds the check, with the Drizzle snapshot `meta/0009_snapshot.json` and the `meta/_journal.json` entry (R4-8); `down/0009` restores the old check and drops the columns. `request_delete_data` changes only in `requests-functions.sql`; rolling back 0009 means reverting the code commit too |
| `request_delete_data` overwrites `request_sha256` with `'deleted:'` and the claim's route; `idempotency_keys.route text not null` (V1-2, Deviation 5) | `src/idempotency/generate-idempotency-key.ts` sets `route` | Added to `0009_signer_city_state.sql` and its snapshot; `down/0009` drops it. The function is edited in `requests-functions.sql`, the canonical definition |
| Expired idempotency cleanup on claim | None | Code change in the idempotency claim path |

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
- Create with an address stores its city and state; create with
  coordinates only stores neither. Alarms on: columns not filled, or
  filled from coordinates.
- `request_delete_data` nulls both, and the database refuses a deleted
  row that keeps either. Alarms on: city and state outliving erasure.
- With a distinctive fake city, the create response, a retrieve, the
  opened event snapshot and the webhook payload do not contain it (R4-6).
- Test-mode create with an address stores neither column.
- Hand-written deletion fixtures in `audit-triggers.test.ts`,
  `metadata-delete-race.concurrency.test.ts`, `signer-functions.test.ts`
  and `intake.test.ts` gain `signer_city = null, signer_state = null`
  where they set `data_deleted_at` directly (R4-2).
- Generator test: generated rows satisfy every check constraint.
- Idempotency: create with a key, cancel, delete data, retry the same
  create with the same key and body: one request, one charge, and the
  retry replays the current deleted object (R3-3, R4-4). The stored fingerprint is
  the sentinel after deletion. A claim deletes expired rows of the same
  account and leaves unexpired ones. Alarms on: fingerprints outliving
  deletion, or duplicate creates.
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
| Signer coordinates (request body only) | confidential in transit | zod validation | Caller | No | None: discarded after validation |
| Signer city and state (live requests) | confidential | Owner role (SQL console); tenant via RLS | API on create | No | Until the request's data is deleted |

- New input: two numbers, range-checked by zod.
- No new role, function or grant. `pfp_app` writes and reads the two
  columns through existing grants, held to its account and mode by RLS
  (R4-3). No new external calls or secrets.

## Compliance impact

- Role: paperfulpost is the account's service provider for signer data.
  Receiving coordinates is collection under the CCPA even if not stored,
  so the purpose is stated: validation now, return-box routing later
  (asr-02 R2-1). Notice to signers is the account's duty as the business;
  the field docs tell callers to send coordinates only if they already
  hold them and not to prompt signers for device location.
- City and state: paperfulpost holds signer data as the account's service
  provider. Using signer city and state for its own franchise planning
  needs a line in Rafael's terms; flagged to him once, 2026-12-17.
- Data inventory: no inventory file exists in `docs/compliance/` (R3-10);
  this plan's Security and privacy table is the record. `processors.md`:
  unchanged.

## Cost impact

- Idle cost: $0.
- Marginal cost: none measurable.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| D1 | Store coordinates before local PO boxes exist | answered: accept, check, do not store | | | |
| D2 | Terms line covering use of signer city and state for planning | default-proceeds | Rafael writes it; storage proceeds now | His wording | the live launch (plan C), not this plan (R4-7) |

"Local po boxes" has two readings: boxes near the signer for return mail
(this plan's reading), or boxes near the caller. Coordinates on the signer
serve the first. If Rafael meant the second, the field belongs on the
account, and D1's answer still holds.

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | asr-01.md | CHANGES REQUIRED |
| 2 | asr-02.md | CHANGES REQUIRED |
| 3 | asr-03.md | CHANGES REQUIRED |
| 4 | asr-04.md | CHANGES REQUIRED; escalated to Rafael per asr.md after 4 rounds; Rafael approved the revised plan on the decision card, 2026-12-17 |

### Rebuttals

None. Every round-1 finding is fixed or made moot by not storing
coordinates (R1-1, R1-2, R1-4 and the storage minors), or fixed in text
(R1-3 CLI, glossary, tests for quotes and MCP, OpenAPI bounds, D1 readings).
Round 2: all findings fixed in text (R2-1 to R2-8). R2-4 is a
pre-existing gap for name and address too; fixing it here is in scope
because the plan's "not stored" claim depends on it.
Round 3: R3-1 (aggregate counts not de-identified) is moot: the counts
table is replaced by per-request city and state, as Rafael asked, erased
with request data. R3-2 fixed by dropping the grid. R3-4, R3-8 and R3-9
are moot with the counts table gone. R3-3, R3-5, R3-6, R3-7, R3-10 and
R3-11 fixed in text.
Round 4: R4-1 fixed (confidential). R4-2 to R4-9 fixed in text. No
rebuttals. The reviewer noted fixing R4-1 alone suffices for approval. R2-1
item 4 (coordinates accepted worldwide): moot, since coordinates are
neither stored nor counted.

## Verification

| Round | File | Verdict |
|---|---|---|
| 1 | verify-01.md | FINDINGS; V1-1 to V1-3 fixed, V1-4 answered (see its Responses) |
| 2 | verify-02.md | PASS; minors V2-1 and V2-2 fixed after |

## Concerns

## Deviations

1. No live-mode create test: live API keys are refused at authentication
   until plan C. The column mapping `readSignerPlace` is tested directly;
   erasure is tested on a seeded live request.
2. Glossary: `position` is listed as a banned synonym but not linted, since
   `src` uses it for unrelated things. `geo`, `latlng` and `latLng` are
   linted.
3. `metadata-delete-race.concurrency.test.ts` needed no change: it deletes
   through the API.
4. Migration 0009 adds `idempotency_keys_expiry_idx (account_id, mode,
   expires_at)`; none existed. Cleanup filters on account and mode
   explicitly so the index serves it.
5. After a request's data is deleted, `request_delete_data` sets the
   fingerprint of each of its keys (the request's, its file's and its scan
   file's) to `'deleted:'` plus the method and path the key was claimed
   on, for example `deleted:POST /v1/signature_requests`. The route is
   kept in the new `idempotency_keys.route` column (migration 0009,
   generator updated; paths hold IDs only, no personal data). A reuse of
   the key with the same method and path replays the current (deleted)
   object even with a different body, because the body fingerprint is
   erased; this is the remaining case that no longer answers 409. A reuse
   with any other method or path, including the same route on another
   object (cancel of a different request), still answers
   `409 idempotency_key_reused` (verify-01, V1-2). Rows claimed before
   migration 0009 get an empty route, so after deletion they answer 409
   on every route. Documented in `docs/api/errors.md` and the conventions
   guide.
6. Reference pages are rendered at build time and gitignored; only
   `docs-site/guides/conventions.md` changed in git.
7. Rust signer types no longer derive `Eq`, `Hash` or `Ord` (they hold
   `f64`).

## Token actuals

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| 1-4 | Build (schema, columns, idempotency, SDKs, MCP, docs) | 260k | ~204k | n/a | 0.8 | subagent usage report |
| 5 | ASR rounds 1 to 4 | 130k | ~540k | n/a | 4.2 | subagent usage reports |
| 6 | Verification rounds 1 to 2 and fixes | 70k | ~360k | n/a | 5.1 | subagent usage reports |
| | **Total** | 410k (estimate 220k before scope grew) | ~1.1M | | 2.7 | |

## Retrospective

Over 1.5x, driven by review, not build. Four ASR rounds because the scope
changed twice mid-review (D1 answer, then city and state) and an early
privacy claim (rounding as CPRA-safe) was wrong; two verification rounds
because a planned leak test could not fail and the idempotency sentinel
dropped the route. Lessons: check legal claims in the first draft, not in
review; write each leak test against the mode where the data exists.
Subagent figures are totals including cache reads, so the ratio overstates
billable tokens.
