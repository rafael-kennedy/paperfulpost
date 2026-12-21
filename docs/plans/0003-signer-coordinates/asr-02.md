# ASR 02: Plan 0003 Signer coordinates

| Field | Value |
|---|---|
| Plan | `docs/plans/0003-signer-coordinates/plan.md` at commit `7a0270d` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-17 |
| Verdict | CHANGES REQUIRED |

Note: D1 is still pending with Rafael. This review assumes the plan's
recommended option (accept, check, do not store), as the plan does. The
open major (R2-1) is a gap in the plan's own analysis that the author can
fix from the checklist, so the verdict is not ESCALATE.

Method: every path the parsed body reaches was traced in code
(`requests-routes.ts`, `create-signature-request.ts`, `create-quote.ts`,
`seal-signer-and-metadata.ts`, `run-idempotent-route.ts`,
`idempotency-contract.ts`, `respond-to-api-error.ts`, `log-event.ts`,
`read-upload-body.ts`, `requests-functions.sql`, `src/audit/`). The OpenAPI,
typify and openapi-python-client claims were checked by emitting a scratch
spec with `@hono/zod-openapi` and running the repo's own Rust codegen and
Python generator against a copy of `openapi.json` with the new component
added, outside the repo (`/tmp`). Nothing in the repo was changed.

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | Moot: nothing is rounded or stored. The forward-path bullet now states the CPRA test as an area test and hands the analysis to the PO box plan. |
| R1-2 | Resolved | The storage half is gone: D1 now offers and recommends accept, check, do not store. The purpose, role and notice half is not moot for transient processing and is raised again as R2-1 against the new Compliance text, which is new evidence. |
| R1-3 | Resolved | CLI bullet and test dropped; Non-goals names the real command set, which matches `packages/paperful/src/run-cli.ts`. |
| R1-4 | Resolved | Moot: no migration, column or SQL function change. |

Minors: R1-5, R1-7, R1-9, R1-10 moot (no storage, no rounding). R1-6
resolved in the table; the test half carries on as R2-5. R1-8 partly
resolved; see R2-2. R1-11 carries on in R2-5 (tests still need valid fake
coordinates). R1-12 partly resolved; see R2-8. R1-13 partly resolved; see
R2-7. R1-14 resolved (both readings stated under D1, decision card
reference removed).

## Findings

### R2-1: Compliance section rests on "not stored, so no duty"; checklist section 3 items for transient processing are missing

- Severity: major
- Category: compliance
- Finding: The plan treats storage as the trigger for privacy duties. It is
  not. Under the CCPA as amended by the CPRA, "collects" includes
  "receiving ... any personal information pertaining to a consumer by any
  means" (Cal. Civ. Code 1798.140, definition of "collects"), and notice at
  collection (1798.100(a)) attaches to collection, not retention. A
  signer's coordinates sent by an account are received and processed by
  paperfulpost whether or not they are kept. Separately:
  1. "Disclosed in the API docs" reaches the account, not the signer. The
     consumer is the signer. The plan never states paperfulpost's role
     (service provider/processor acting for the account, which is the
     business/controller and owes notice), which is what actually shifts
     the notice duty. Checklist section 3 asks for purpose, lawful basis
     and notice; the plan gives none for the transient processing.
  2. The right-to-limit conclusion is asserted without the provision that
     supports it (1798.121, including the exemption for sensitive personal
     information processed without the purpose of inferring
     characteristics, and the service-provider uses permitted by
     regulation). The checklist preamble requires the author to check and
     cite current text when the plan depends on a legal requirement.
  3. Minimum collection: today no code uses the value. Public docs and an
     MCP tool description that advertise a coordinates field will lead
     integrators (and AI agents using the MCP server) to ask candidates and
     employees for their device location to fill it, which is exactly the
     "derived from a device" precise geolocation the forward-path bullet
     warns about. The plan's docs and MCP text say only "not stored yet";
     they do not tell callers to send it only if they already hold it.
  4. Coordinates are accepted worldwide (-90..90, -180..180) while
     addresses are US only. That widens the cross-border and GDPR
     question (checklist section 3, cross-border transfer) for a field
     whose only planned use is US return routing. Either bound the
     accepted range or say why worldwide acceptance is fine while
     nothing is kept.
- Evidence: Compliance impact: "CPRA sensitive personal information: not
  stored, so no notice or right-to-limit duty arises from storage.
  Processing in memory for validation only is disclosed in the API docs
  ('not stored')." Security and privacy table has no purpose, lawful basis
  or role. Approach, MCP: description says only that coordinates "are not
  stored yet".
- Suggested fix: Rewrite Compliance impact with: role (service
  provider/processor for the account; the account owes notice to the
  signer); purpose (validation now, return routing later); lawful basis
  (the account's, processed on its instructions); right to limit (cite
  1798.121 and the exemption relied on, after checking current text); and
  a minimization line. Put that line in the field's OpenAPI description
  and the MCP description, for example "Send only if you already have it
  for this signer. Do not ask the signer for their device location for
  this field; nothing uses it yet." State the accepted region decision.
  If any of this needs a legal judgment beyond the checklist, raise it as
  an open decision naming the provision, per `escalation.md`.

### R2-2: OpenAPI bounds on the component object are wrong; the Rust type does not match the rectangle fields

- Severity: minor
- Category: correctness
- Finding: The plan puts `minimum` and `maximum` "in its `.openapi()`
  metadata", where "its" is the `SignerCoordinates` component. With
  `@hono/zod-openapi` 1.6, `.openapi('SignerCoordinates', { minimum,
  maximum })` on the object emits one `minimum`/`maximum` pair on the
  object schema itself, next to `type: object`. That is meaningless in
  JSON Schema, can carry only one range for two fields, and the reference
  renderer (`scripts/render-reference-docs.ts`, `noteFor`) would print
  "Range -90 to 90." on the `signer.coordinates` row and nothing on
  `longitude`. Set per property
  (`numberParam(-90, 90).openapi({ minimum: -90, maximum: 90, description })`),
  the bounds are emitted beside the `anyOf` and render correctly; this was
  checked. With property-level bounds the repo's typify codegen produces
  `enum SignerCoordinatesLatitude { Variant0(f64), Variant1(String) }`,
  not the `Number`/`String` variants the rectangle fields have, so "matching
  existing rectangle fields" is not true (`From<f64>` still exists, so
  `.into()` works). openapi-python-client generates `float | str` with no
  warning once `dropOneOfDefaults` runs, as `generate-sdks` does.
- Evidence: Approach, Schema: "with `minimum` and `maximum` set in its
  `.openapi()` metadata". Approach, SDKs: "matching existing rectangle
  fields".
- Suggested fix: State per-property bounds and descriptions. Correct the
  Rust sentence (variant names differ; construction through `From<f64>`).

### R2-3: Reference pages are generated; the plan describes hand edits

- Severity: minor
- Category: correctness
- Finding: `docs-site/reference/signature-requests.md` and `quotes.md`
  start with "Generated by pnpm docs:build from openapi.json ... Do not
  edit by hand", and the docs site test compares them with a fresh render.
  The field rows, the mailed-delivery rule and the not-stored note reach
  those pages only through the schema's `.openapi({ description })` text.
  The same descriptions become the Python docstrings and Rust doc
  comments, so they are where the SDK documentation goal is met.
- Evidence: Approach, Docs site: "signature requests and quotes reference
  pages, and the conventions guide, gain the field, the mailed-delivery
  rule and the not-stored note."
- Suggested fix: Say that the component and property descriptions carry
  the text and that `pnpm openapi:emit`, `pnpm sdks:generate` and
  `pnpm docs:build` regenerate the spec, SDKs and reference pages; only
  `docs-site/guides/conventions.md` (and `guides/mcp.md` if it lists tool
  fields) is edited by hand.

### R2-4: "Nothing derived from them is stored" is false: the idempotency fingerprint

- Severity: minor
- Category: privacy
- Finding: `fingerprintRequest` stores an unkeyed SHA-256 of the canonical
  parsed body, coordinates included, in `idempotency_keys.request_sha256`.
  Expired rows are deleted only when the same key is reused
  (`idempotency-contract.ts`, the delete on `expiresAt` in the claim), and
  `request_delete_data` nulls `response_sealed` but not the fingerprint, so
  the hash outlives both the 24 hours and a data deletion. The address and
  name are in the same hash today, and recovering coordinates from it
  requires knowing every other field, so the risk is small, but the plan's
  goal and the public "not stored" claim are literally untrue.
- Evidence: Goals: "Nothing derived from them is stored, logged, returned
  or sent anywhere." Approach: "The hash is one-way and already covers the
  address".
- Suggested fix: Reword the goal and the public note to match (for
  example "not stored; like every field of the request, it is part of a
  one-way fingerprint kept for idempotency"), or leave coordinates out of
  the fingerprint and say what that changes for key reuse. See Out of
  scope for the pre-existing retention gap.

### R2-5: The leak test must open sealed copies and use distinctive fake values

- Severity: minor
- Category: testing
- Finding: The event snapshot (`events.snapshot_sealed`) and the saved
  idempotent response (`idempotency_keys.response_sealed`) are sealed. A
  "contains neither coordinate value" check on the stored bytes cannot
  fail. R1-6 asked for the opened copies; the revised test text dropped
  "opened". The plan also names no valid test coordinates; a short value
  such as `38.1` could match unrelated digits and give false failures, and
  test data must not point at a real home.
- Evidence: Tests, first bullet: "the stored row, the
  `signature_request.created` event payload and the saved idempotent
  response contain neither coordinate value."
- Suggested fix: Open both through the vault (or assert on the webhook
  payload as delivered) before the check. Use fixed, many-digit values at
  an open-ocean point, named in the test with a comment saying why it
  holds no land or address.

### R2-6: SDK multipart number text can be rejected by the API pattern

- Severity: minor
- Category: correctness
- Finding: `numberParam`'s text form is `^-?\d+(\.\d+)?$`. The Python
  SDK's `flatten_fields` uses `str(value)`, which gives `5e-05` for any
  magnitude below 1e-4; the TS SDK's `String(value)` gives exponent form
  below 1e-6. Valid coordinates within about 11 m of the equator or the
  prime meridian sent through the Python SDK with a PDF upload are refused
  with `parameter_invalid` (checked: zod 4 rejects `"5e-05"` with
  `invalid_union`). The Rust SDK's `format_number` passes non-integers to
  `serde_json`'s formatter; whether it emits exponent form here was not
  checked. Rectangle fields never hit this; coordinates can.
- Evidence: Approach, Schema: "`numberParam` accepts numeric strings, so
  multipart `signer[coordinates][latitude]` works."
- Suggested fix: Accept an exponent in the text pattern
  (`^-?\d+(\.\d+)?([eE][-+]?\d+)?$`) or format numbers in fixed notation in
  all three SDK flatteners. Add one multipart pin with a value such as
  `0.00005`.

### R2-7: Partial coordinates and MCP bounds are unspecified

- Severity: minor
- Category: testing
- Finding: A body with `latitude` and no `longitude` fails with
  `parameter_invalid`, not `parameter_missing`: zod 4 reports the missing
  member of the `numberParam` union as `invalid_union`, and
  `throwValidationError` maps only `invalid_type` to missing (checked).
  The plan does not say which code callers get. The MCP schema is
  hand-written; the plan says it gains "the same object" but not the
  bounds, and the R1-13 suggestion of an out-of-range MCP test was dropped.
- Evidence: Tests list; Approach, MCP.
- Suggested fix: State the code for a half-given pair and pin it in the
  bounds test. Give the MCP object `z.number().min(-90).max(90)` and
  `min(-180).max(180)` and add the out-of-range case to the MCP test.

### R2-8: Glossary entry without banned synonyms or enforcement

- Severity: minor
- Category: conventions
- Finding: Conventions rule 4 and the glossary header say banned synonyms
  go in the "Not" column and are enforced by `cspell.json` `flagWords` and
  `id-denylist`. The plan adds "signer coordinates" with no "Not" entry,
  and its own prose uses "map point" and "where the person is". Banning
  "location" outright would hit the HTTP `Location` header and
  `window.location`.
- Evidence: Approach, Glossary.
- Suggested fix: Add the term as **coordinates** (or **signer
  coordinates**) with "Not: geolocation, latlng, geo point" and the
  matching `flagWords` entries; leave "location" alone for the reason
  above.

## Compliance checklist coverage

- 1 Data classification: applies to a transient input; the table gives
  "confidential in transit". Covered; no stored field to classify in code.
- 2 Security: applies. No new route, role, secret or external call. Input
  validated by schema before use. Error bodies use registry messages and
  the param path only (`respond-to-api-error.ts`); 5xx logs carry codes
  only (`log-event.ts`); request logs keep no bodies; audit triggers do not
  record bodies. Covered.
- 3 Privacy: applies. Purpose, lawful basis, role, notice, minimization
  and cross-border not stated for transient processing (R2-1). Retention
  and erasure: nothing kept apart from the fingerprint (R2-4).
- 4 HR and employment law: CCPA/CPRA covers applicants and employees; the
  analysis needs R2-1. No decision is made from the value, so
  anti-discrimination proxy concerns do not apply.
- 5 SOC2: CC8 through plan, ASR and trailers. C1/P depend on R2-1. A1: no
  new data store.
- 6 AI-specific: no product LLM call. The MCP server is a caller-side tool
  under test keys; its description is in R2-1 item 3.

## Out of scope

- Idempotency fingerprints are never swept: expired rows go only when
  their key is reused, and `request_delete_data` leaves `request_sha256`
  in place. This predates the plan and covers name and address too. A
  later plan could sweep expired rows and null the fingerprint on delete,
  or key the hash.
- The PO box plan should decide whether a chosen box ID shown in a
  response is itself location data (carried from asr-01).

## Verdict rationale

Every round-1 blocker and major is resolved or made moot by not storing
coordinates, and the persistence trace holds apart from the idempotency
fingerprint (R2-4, minor). The compliance section, however, reasons from
storage instead of collection and leaves out role, notice, lawful basis
and minimization for data the API now invites callers to send (R2-1,
major). The remaining findings are minors the author can fix in text.
