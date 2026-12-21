# ASR 01: Plan 0003 Signer coordinates

| Field | Value |
|---|---|
| Plan | `docs/plans/0003-signer-coordinates/plan.md` at commit `19f08b9` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-17 |
| Verdict | CHANGES REQUIRED |

Note: D1 is a blocking decision still pending with Rafael. This review
assumes the plan's recommended option, as the plan does. Nothing below
needs a legal judgment beyond the checklist, so the verdict is not
ESCALATE; R1-1 is a factual and geometric error the author can fix.

## Prior findings

None (round 1).

## Findings

### R1-1: Rounding to 0.01 degrees does not keep coordinates out of CPRA "precise geolocation"

- Severity: blocker
- Category: compliance
- Finding: The plan's central privacy claim is wrong on two counts.
  1. It reads the CPRA test as a distance test. Cal. Civ. Code
     1798.140(w) (the subsection letter is correct) defines precise
     geolocation as data "derived from a device" used or intended to be
     used to locate a consumer within a geographic area "equal to or less
     than the area of a circle with a radius of 1,850 feet". The test is
     the area the data pins the person to, not how far the stored point is
     from the true one. A 1,850 foot circle is about 0.999 km².
  2. A 0.01 by 0.01 degree cell is about 1.112 km by 1.112 x cos(lat) km,
     so about 1.239 x cos(lat) km². It is smaller than the CPRA circle
     everywhere north of about 36.1 N. Worked values: 38.0 N (Kentucky)
     0.974 km²; 37.8 N (San Francisco) about 0.98 km²; 40.7 N 0.937 km²;
     47.6 N 0.834 km²; 64.8 N 0.526 km². So for most of the continental
     US, including northern California and Rafael's own state, the stored
     cell locates the signer within an area smaller than the statutory
     circle, which is exactly what the definition covers (when the
     "derived from a device" prong is met).
  The plan's supporting number is also the wrong statistic: "within
  roughly 0.6 to 0.8 km" is the worst-case error at a cell corner
  (0.58 to 0.77 km across US latitudes); a true point near a grid node is
  stored almost exactly. Other state laws (for example Virginia,
  Colorado, Connecticut) use a 1,750 foot radius (0.894 km²); 0.01 degree
  cells fall under that north of about 43.7 N. The plan cites only
  California, and does not address the "derived from a device" prong at
  all, which matters because callers will often get coordinates from the
  signer's phone.
- Evidence: Approach, Rounding: "The true point is then within roughly 0.6
  to 0.8 km of the stored one, more than the 1,850 foot (564 m) radius in
  the CPRA definition of precise geolocation". Executive summary: "keeps
  them out of the 'precise geolocation' category of California privacy
  law". Compliance impact: "rounded coordinates fall outside 'precise
  geolocation'".
- Suggested fix: Restate the test as an area test and pick a grid whose
  smallest cell, at the northernmost latitude the API accepts, exceeds the
  circle with margin. Options: a 0.02 degree step on both axes (smallest
  US cell about 1.58 km² at 71.3 N; about 3.8 km² at 38 N, still fine for
  picking a local box), or a latitude-scaled longitude step. Since D3
  accepts the whole globe, either bound the guarantee to the latitudes
  where it holds or scale the step so it holds everywhere (near the poles
  any fixed degree step collapses). Add a test that computes the cell area
  at the highest accepted latitude and asserts it exceeds the 1,850 foot
  circle, so a later change of step trips an alarm. Cite the statute text
  and its source in the plan, per checklist preamble, and mention the
  1,750 foot state definitions. Correct the D1 tradeoff text accordingly.

### R1-2: Storing a value no code reads; purpose, lawful basis and notice are missing

- Severity: major
- Category: privacy
- Finding: Checklist section 3 asks for purpose, minimum collection,
  lawful basis, and what the person was told. The plan stores a new
  confidential field that "no code path opens", for a feature that does
  not exist. Its future benefit is also thin: a return box is chosen when
  the letter is printed, shortly after create, so requests created before
  the routing plan ships will already have gone out with the single box.
  Stored coordinates help only requests still in flight on the day routing
  ships, while every stored value is liability until erasure. The plan has
  no lawful basis line, does not say whether paperfulpost acts as a
  service provider/processor for the caller (which decides who owes the
  CPRA "right to limit" and notice duties), and says nothing about what
  the signer is told.
- Evidence: Security and privacy table: "Read by: Vault only; no code path
  opens it in this plan". Approach: "Forward room for PO boxes: none
  built." Compliance impact has no purpose, lawful basis or notice lines.
- Suggested fix: Add to D1 an explicit option "accept and validate
  coordinates, do not store them until the routing plan", with its
  tradeoff (callers can integrate now; nothing to erase; `has_coordinates`
  would then be dropped or mean "accepted"). If storing stays the
  recommendation, state the concrete in-flight benefit that justifies it,
  plus purpose, lawful basis, role (service provider/processor for the
  caller) and notice, as checklist section 3 requires.

### R1-3: The CLI command the plan extends does not exist

- Severity: major
- Category: correctness
- Finding: There is no `paperful requests create` command. The CLI's
  command table in `packages/paperful/src/run-cli.ts` has `login`,
  `listen`, `trigger`, `logs tail` and `events resend` only;
  `docs-site/guides/cli.md` documents no create command either. Adding the
  flags means building a whole new command (file input, signer fields,
  delivery, address flags, output), which is new scope, needs its own test
  and is not in the estimate.
- Evidence: Approach, CLI: "`paperful requests create` gains
  `--signer-latitude` and `--signer-longitude`". Tests: "CLI: one test
  that the two flags must be given together."
- Suggested fix: Drop the CLI bullet and test (the CLI creates requests
  only inside `trigger`, with a fixed signer name), or scope and estimate
  a new `requests create` command as its own work unit.

### R1-4: Erasure function change put in the migration, against the canonical definitions pattern

- Severity: major
- Category: conventions
- Finding: SQL functions are not changed by migrations in this repo.
  `src/database/apply-database.ts` drops every public function and
  recreates them from the files in `src/database/definitions-registry.ts`
  after every migration run, "so a grep for a function name finds one
  definition". A `create or replace function request_delete_data` in
  `0009` would be a second definition, overwritten on the next run, and a
  "down restores the previous body" step is meaningless. Rollback has a
  real ordering issue the plan misses instead: `down/0009` drops the
  column, but `requests-functions.sql` (reapplied afterwards) still sets
  `signer_coordinates_sealed = null`; plpgsql only fails at call time, so a
  rolled-back database with the new code breaks every data deletion.
- Evidence: Data model changes, third row: "`create or replace` in the
  migration; down restores the previous body".
- Suggested fix: Change `request_delete_data` in
  `src/requests/requests-functions.sql` only. State that rollback of 0009
  requires reverting the code commit (definitions file included) together,
  and follow the hand-written down pattern of
  `drizzle/down/0004_signer_link_id.down.sql` for the check constraint.
  Remember `drizzle/meta/0009_snapshot.json` and the journal entry.

### R1-5: Generator claim about deleted rows is false

- Severity: minor
- Category: correctness
- Finding: `generateRequestWithDeletedData` in
  `src/requests/generate-request.ts` nulls a fixed list of fields over
  `generateRequest`'s output. If `generateRequest` fills
  `signerCoordinatesSealed` on half of rows, deleted rows keep it and
  violate the new constraint. The generator validity test would catch it,
  but the plan states the opposite.
- Evidence: Data model changes, second row: "Deleted generated rows
  already null every sealed field".
- Suggested fix: Say that `generateRequestWithDeletedData` gains
  `signerCoordinatesSealed: null`, and that `seedRequest` in
  `src/seed/scenarios/scenario-builders.ts` seals the coordinates through
  `sealSignerFields`.

### R1-6: Logging claim is wrong and the leak test aims at the wrong surface

- Severity: minor
- Category: testing
- Finding: Request logs do not "redact `signer`"; they store no bodies at
  all (`src/request-logs/request-logs-contract.ts`: method, path, status,
  ref, time). Asserting that coordinates are absent from request logs
  cannot fail. The surfaces that do persist request-derived data are the
  saved idempotent response, event snapshots and webhook payloads (all of
  which embed the serialized request), and the 5xx log path in
  `respond-to-api-error.ts`.
- Evidence: Security table: "No; request logs already redact `signer`".
  Tests: "no coordinate value anywhere in the response body or request
  logs".
- Suggested fix: Correct the table. Point the alarm at the
  `signature_request.created` event snapshot or webhook payload (opened)
  and the saved idempotent response, asserting neither raw nor rounded
  values appear.

### R1-7: Round in the schema, not the handler

- Severity: minor
- Category: privacy
- Finding: Rounding "in the request handler before sealing" leaves the raw
  value in every other consumer of the parsed body: the idempotency
  fingerprint (`fingerprintRequest` hashes the parsed body, which is
  persisted), the quote path, and any future reader. The claim "The raw
  value lives only in request memory" is therefore not strictly true.
- Evidence: Approach, Rounding; Security and privacy: "The raw value lives
  only in request memory."
- Suggested fix: Put the rounding in `coordinatesSchema` as a zod
  transform after the range check, so no code ever sees the unrounded
  value. The pinning tests stay as written.

### R1-8: SDK and spec claims do not match what `numberParam` emits

- Severity: minor
- Category: correctness
- Finding: `numberParam` emits `anyOf: [number, string with pattern]` in
  `openapi.json` with no `minimum` or `maximum` (see
  `SignatureFieldRect.x`). typify turns that into wrapper types (as with
  `SignatureFieldRectHeight` in
  `packages/rust/src/generated/api_types.rs`), not `f64`. The bounds will
  not appear in the spec or any SDK type.
- Evidence: Approach, SDKs: "Rust gains `SignerCoordinates { latitude:
  f64, longitude: f64 }`."
- Suggested fix: Correct the Rust line; put the ranges and the rounding in
  the `.openapi({ description })` of each property so SDK docs carry them.

### R1-9: Geometry figures are off

- Severity: minor
- Category: correctness
- Finding: 0.01 degree of longitude spans about 0.36 km (71.3 N, northern
  Alaska) to 1.05 km (18.9 N, Hawaii), not "0.47 to 1.0 km"; 0.47 km is
  about 65 N. Worst-case error is 0.58 to 0.77 km, and it is a maximum,
  not a floor (see R1-1).
- Evidence: Approach, Rounding: "0.47 to 1.0 km of longitude across US
  latitudes (Alaska to Hawaii)".
- Suggested fix: Replace with the area figures used in R1-1's fix.

### R1-10: Fixed-format storage and rounding edge cases

- Severity: minor
- Category: correctness
- Finding: `JSON.stringify([lat, lon])` varies in length (`[38.1,-84.5]`
  versus `[38.12,-84.49]`), and AES-GCM ciphertext length follows
  plaintext length, so the sealed column leaks trailing-zero digits.
  `Math.round(x * 100) / 100` also has float artifacts
  (`1.005` stores `1`) and rounds halves toward positive infinity
  (`-84.495` stores `-84.49`).
- Evidence: Approach, Sealing and Rounding.
- Suggested fix: Store fixed-width strings (`toFixed` at the chosen step)
  and document half-up behaviour; add one pin for a half case.

### R1-11: Fake coordinates need a defined, land-free box

- Severity: minor
- Category: testing
- Finding: "points in the ocean off the US coast" is not specific; a
  loose box can include islands (inhabited ones too). Generators must not
  produce real places.
- Evidence: Data model changes, first row.
- Suggested fix: Name the exact box in `fake-people.ts` with a comment
  saying why it holds no land, as that file does for ZIP codes 000xx.

### R1-12: Glossary entry missing

- Severity: minor
- Category: conventions
- Finding: Conventions rule 4 needs one word per domain concept with
  banned synonyms. The plan introduces "coordinates" and also writes
  "location", "map point" and "geolocation".
- Evidence: No `docs/glossary.md` change in the plan.
- Suggested fix: Add **coordinates** to the glossary with banned synonyms
  (for example location, geolocation, latlng).

### R1-13: Quote and MCP paths untested

- Severity: minor
- Category: testing
- Finding: Quotes do share `signerSchema` (through `requestOptionsShape`
  in `signature-request-schemas.ts`) and call `checkRequestOptions`, so
  behaviour carries over, but the goal names `POST /v1/quotes` and no test
  covers it. The MCP signer schema in
  `packages/paperful-mcp/src/create-mcp-server.ts` is hand-written, not
  generated, so drift tests will not catch a mismatch.
- Evidence: Goals; Tests list.
- Suggested fix: One quote test (coordinates accepted; mailed with
  coordinates and no address refused). One MCP test that the tool input
  schema accepts the object and rejects out-of-range values.

### R1-14: Reading of the request is presented as settled

- Severity: minor
- Category: scope
- Finding: Rafael said "dynamically assign local po boxes", not return
  boxes. An equally plausible reading is that a signer known only by
  coordinates receives mail at a PO box near them, which would later
  relax the mailed-delivery rule. The design survives either reading
  (relaxing a validation is not breaking), but D1 should state both. The
  plan also cites "the decision card answer", which is not in the plan.
- Evidence: Executive summary: "picking a PO box near the signer, so the
  signed original travels a short way back". Non-goals: "see the decision
  card answer".
- Suggested fix: Put both readings in D1 and quote or link the decision
  card answer in the Request section.

## Compliance checklist coverage

- 1 Data classification: applies; covered (`confidential`, with a
  `classifyTable` entry implied). Add the entry explicitly to the plan.
- 2 Security: applies; no new endpoint, role or external call; RLS covers
  the column. Covered, apart from the logging claim (R1-6).
- 3 Privacy: applies; purpose, lawful basis, notice and role missing
  (R1-2); retention and erasure covered.
- 4 HR and employment law: CCPA/CPRA applies to applicants and employees;
  analysis wrong (R1-1). Address-as-proxy concerns do not apply: the value
  is never shown or used in any decision.
- 5 SOC2: CC8 evidence through plan, ASR and trailers; C1/P depend on
  R1-1 and R1-2. A1: no new data store.
- 6 AI-specific: no product LLM call; does not apply.

## Out of scope

- If coordinates are ever opened for routing, the routing plan should
  decide whether the chosen box is itself location data in responses
  (a box ID near the signer reveals the area).
- The API accepts coordinates worldwide (D3) while addresses are US only;
  the routing plan should settle the supported region.

## Verdict rationale

The plan's main privacy guarantee fails: 0.01 degree cells are smaller
than the CPRA circle across most of the US, so R1-1 blocks. The plan also
extends a CLI command that does not exist (R1-3), changes a SQL function
in the wrong place (R1-4), and stores a field with no stated purpose,
lawful basis or notice (R1-2). All are fixable without a decision from
Rafael beyond D1, which is already with him.
