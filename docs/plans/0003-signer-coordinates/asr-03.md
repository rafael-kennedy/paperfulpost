# ASR 03: Plan 0003 Signer coordinates

| Field | Value |
|---|---|
| Plan | `docs/plans/0003-signer-coordinates/plan.md` at commit `31ef8e3` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-17 |
| Verdict | CHANGES REQUIRED |

Note: D1 is answered ("Accept, check, don't store"). D2 is pending; this
review assumes the plan's recommended option (anonymous monthly counts), as
the plan does. The open blocker is a design gap the author can fix or put
honestly to Rafael inside D2, so the verdict is not ESCALATE.

Method: claims were checked in code: `src/requests/signature-request-schemas.ts`
(`numberParam`, `addressSchema`), `src/requests/create-signature-request.ts`
(`writeRequest`), `src/requests/requests-functions.sql`
(`request_delete_data`), `src/idempotency/idempotency-contract.ts` and
`idempotency-schema.ts`, `src/webhooks/webhooks-worker.ts` and
`sweep-outbox.ts`, `workers/webhooks/wrangler.jsonc`,
`src/database/apply-database.ts`, `definitions-registry.ts`,
`base-policies.sql`, `account-policies.sql`, `create-roles.sql`,
`function-grants.json`, `database-catalog.test.ts`,
`src/server/respond-to-api-error.ts`, `src/seed/fake-people.ts`,
`packages/rust/codegen/src/main.rs`, `openapi.json`,
`.dependency-cruiser.cjs`. Nothing in the repo was changed.

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | Still moot: no coordinates stored. Forward path keeps the area-test note. |
| R1-2 | Resolved | Purpose, role and minimization now stated (see R2-1). |
| R1-3 | Resolved | No CLI work; Non-goals names the real command set. |
| R1-4 | Open (recurs) | Settled for `request_delete_data` (canonical file only). The same mistake returns for the new function: the plan has the migration create `count_signer_place` and grant it, and also puts it in a canonical file. See R3-4. |
| R2-1 | Resolved, one residual | Role (service provider), purpose (validation now, routing later), notice owner (the account) and caller minimization text are in. The right-to-limit assertion was dropped rather than cited, which is acceptable now that nothing is stored. Item 4 (worldwide range while addresses are US only) is still unanswered, and now matters more because a grid cell derived from worldwide coordinates is stored; carried into R3-2. |

Minors: R2-2 partly resolved (per-property bounds are right; the Rust
claim is now false in a new way, R3-6). R2-3 resolved (Schema bullet says
reference pages are generated from descriptions). R2-4 addressed by new
scope, which brings new problems (R3-3, R3-5). R2-5 resolved (opened sealed
copies, open-ocean values). R2-6 resolved (exponent pattern). R2-7 partly
resolved (MCP bounds and test in; the partial-pair code mechanism is
unstated, R3-7). R2-8 resolved.

## Findings

### R3-1: Place counts are not de-identified as designed, yet the plan exempts them from deletion and keeps them forever

- Severity: blocker
- Category: privacy
- Finding: The plan's legal pivot is that a count row is "Not personal data
  once aggregated without a link", so it is kept indefinitely and is not
  touched by `request_delete_data`. Three things undercut that:
  1. **Free-text keys.** `addressSchema.city` is
     `z.string().trim().min(1).max(100)`: any text, up to 100 characters.
     `state` is any two capital letters. The key is that text uppercased.
     Whatever a caller puts in the city field (a unit number, a care-of
     name, a typo unique to one person) is copied out of a `confidential`
     sealed field into a plaintext `internal` table, forever, and survives
     the signer's deletion request.
  2. **Cells of one at launch volume.** Most US places are small. In the
     first months nearly every `city` and `grid` row will have a count of
     1 or 2, so the table is close to a list of each live signer's city
     by month.
  3. **Linkable by month to rows that stay.** After `request_delete_data`
     the `requests` row keeps `account_id`, `mode`, `delivery`,
     `created_at` and status in plaintext. With a handful of live requests
     a month, the month key narrows a deleted request's signer to one of
     a few cities, often one. The CCPA de-identified definition
     (1798.140(m)) requires that the data "cannot reasonably be used to
     infer information about, or otherwise be linked to, a particular
     consumer" plus technical safeguards, not only a public commitment.
     The plan offers only the commitment (D3) and an export threshold
     that does not apply to the SQL reads it actually plans.
  Checklist section 3 ("Data subject rights ... derived data") and
  "No 'forever' without a reason" both turn on this claim.
- Evidence: Approach, Place counts: "key `STATE/CITY`, city uppercased with
  whitespace collapsed"; "Not personal data once aggregated without a link
  ... so it is kept indefinitely and is not touched by
  `request_delete_data`". Non-goals: "Rafael reads them by SQL for now; any
  export later applies a minimum count."
- Suggested fix: Make the key a closed set and the stored grain coarse
  enough to hold the claim, then say so. For example: key by state plus
  the first three digits of `postal_code` (a closed, already validated
  value; ZIP3 is the unit HIPAA Safe Harbor treats as de-identified above
  20,000 people), or match the city against a bundled list of Census place
  names for the state and count non-matches as `STATE/(unlisted)`. Add
  technical safeguards: Rafael reads through a view that suppresses cells
  under a stated minimum (for example 11), and the table grant goes to no
  role but the definer owner. If Rafael wants raw city names at monthly
  grain anyway, D2 must say plainly that the rows are then personal data
  that cannot be removed on deletion, and that is his call with the
  provision named (escalation Case A), not the plan's.

### R3-2: The grid cell stores something derived from coordinates, against D1 and the plan's own goal

- Severity: major
- Category: scope
- Finding: Rafael answered D1 "Accept, check, don't store". His second
  message asks to store city and state, not map cells. The plan's Goals
  say "Nothing derived from them is stored", then the place counts store a
  0.5 degree cell computed from `signer.coordinates`, kept forever. That
  is the "store a coarsened form" option D1 declined, in another table.
  Because coordinates are accepted worldwide (R2-1 item 4, still
  unanswered) the cells also cover non-US signers, which reopens the
  cross-border question for a stored artifact. A 55 by 40 km rural or
  remote cell with a count of 1 has the same small-cell problem as R3-1.
- Evidence: Goals: "Coordinates range-checked, then discarded. Nothing
  derived from them is stored"; Approach: "`grid`: key `floor(lat * 2) /
  2, floor(lon * 2) / 2` ... from coordinates alone."
- Suggested fix: Drop `grid`. Count a coordinates-only request under a
  locationless kind (for example `coordinates_only`) so the denominator
  stays right. If the author thinks cells are worth it, add them to D2 as
  a separate option that names its conflict with the D1 answer, and state
  the accepted coordinate region either way.

### R3-3: Deleting the idempotency row on data deletion reopens duplicate creates

- Severity: major
- Category: correctness
- Finding: `idempotency-contract.ts` guarantees that a create's bound
  claim "is never taken over or deleted" within its 24 hours, so a retry
  replays instead of creating again. A request can be canceled and its
  data deleted minutes after creation (`request_delete_data` needs only
  `completed`, `canceled` or `expired`). If the row is deleted, a client
  retrying the original create with the same key inside 24 hours claims
  the key afresh and creates a second request: a second charge and, for
  mailed delivery, a second letter to the same person. Today the function
  already nulls `response_sealed`, and `replay` handles that by rendering
  the current object, so the row is load-bearing. Note also that today's
  update matches three IDs (`request_id in (v_request.id,
  v_request.file_id, v_request.result_scan_file_id)`), not "the request's
  idempotency row".
- Evidence: Goals: "deleting a request's data deletes its idempotency
  row"; Approach: "`request_delete_data` deletes the request's
  idempotency row."
- Suggested fix: Keep the row and erase only the fingerprint: set
  `request_sha256` to a fixed sentinel (for example the hash of the empty
  string, or a literal `deleted`) on the same three-ID match. A replay
  then fails the fingerprint compare with `idempotency_key_reused`, or add
  an explicit sentinel branch in `replay` that renders the current
  (deleted) object as today. Add the regression test: create with a key,
  cancel, delete data, retry the create with the same key and body, and
  assert one request exists and one charge.

### R3-4: The new definer function is defined twice and its grant is lost

- Severity: major
- Category: conventions
- Finding: `applyDefinitions` drops every public function after
  migrations and recreates only those in `DEFINITION_FILES`, then revokes
  execute from public. A function created and granted in
  `0009_signer_place_counts.sql` is a second definition (the R1-4 grep
  rule), and its `grant execute ... to pfp_app` disappears on the next
  apply, so every live create would fail once the flag is on, unless the
  canonical file repeats the grant. The plan says both "creates both and
  grants execute" (migration) and "lives in the module's canonical `.sql`
  file". There is no such file yet for the new module: it needs a new
  `src/<feature>/<feature>-functions.sql` registered in
  `src/database/definitions-registry.ts`, the grant in that file, and an
  entry in `src/database/function-grants.json` (the catalog test fails
  without it). Rollback has the R1-4 ordering problem again: `down/0009`
  drops the table, the canonical file still defines a function that
  references it, and plpgsql fails only at call time.
- Evidence: Data model changes, first row: "`0009_signer_place_counts.sql`
  creates both and grants execute to the api role ... The function lives
  in the module's canonical `.sql` file".
- Suggested fix: Migration creates the table only (plus Drizzle schema,
  snapshot and journal). Function and grant live only in the new
  definitions file, registered in the registry; `function-grants.json`
  gains `"count_signer_place": "pfp_app"`. State that rolling back 0009
  means reverting the code commit with it. Put the live-mode check inside
  the function (`app_current_mode() = 'live'`) so it is structural, not
  only in TypeScript.

### R3-5: The idempotency sweep has no role, owner or idle gate

- Severity: major
- Category: cost
- Finding: The only cron in the repo is the webhooks Worker's every-minute
  `scheduled` handler. It connects as `pfp_queue_webhooks`, which "has no
  table grants, only the outbox and delivery functions", and it touches
  the database only inside the 15-minute window after an outbox marker
  write, because "a sweeper that queried on every tick would keep [Neon]
  awake and billing forever" (`sweep-outbox.ts`). The plan says only "the
  existing webhooks cron sweeper deletes expired idempotency rows in
  batches. No new schedule or cost." It does not say:
  - that the sweep runs behind the same KV gate. Run on every tick it
    breaks scale to zero (principles.md section 1), which is a blocker if
    built that way;
  - which definer function it calls and where that lives. It must be an
    idempotency-owned function (no idempotency functions file exists
    today), granted to `pfp_queue_webhooks`, listed in
    `function-grants.json`, and called from the webhooks feature through
    `idempotency-contract.ts` (rule 12, `one-door-per-feature`);
  - the real retention bound. Inside the gate, expired rows go only after
    the next event anywhere opens the window, so "kept 24 hours" becomes
    "24 hours, or until the next activity after that". Quotes and file
    uploads record no event and never open the gate themselves.
  - a batch size and a max run time (principles.md section 2).
- Evidence: Approach, Discard, idempotency bullet; Work unit 3; Tests:
  "expired rows are swept by the cron handler".
- Suggested fix: Name the function (for example
  `idempotency_sweep_expired(p_limit integer)` in a new
  `src/idempotency/idempotency-functions.sql`), its grant and its caller;
  call it from the `scheduled` handler only after the gate check, in its
  own transaction so a sweep failure does not block outbox re-enqueue;
  state the bound and batch size; add a test that a tick with the gate
  closed opens no connection (extend the existing sweep test).

### R3-6: The Rust "existing rename config" does not exist

- Severity: minor
- Category: correctness
- Finding: `packages/rust/codegen/src/main.rs` renames one thing: the
  `"*"` enum member to `All`. Nothing renames `Variant0`/`Variant1`. The
  rectangle fields get `Number`/`String` because their spec has no
  `minimum`/`maximum` (checked in `openapi.json`); the coordinates
  properties will carry bounds (R2-2), which is what made typify emit
  `Variant0`/`Variant1` in asr-02's check.
- Evidence: Approach, SDKs: "through the generator's existing rename
  config".
- Suggested fix: Add `minimum` and `maximum` to the constraints `rewrite`
  already strips (beside `pattern`, `minLength`, `maxLength`), which gives
  the rectangle shape with no new code path, and say so; or add a real
  rename step and its estimate.

### R3-7: Partial-pair error code needs a mechanism, and it may change rectangle errors

- Severity: minor
- Category: correctness
- Finding: `throwValidationError` maps only `invalid_type` with
  "received undefined" to `ERR_PARAMETER_MISSING`. A missing member of a
  `numberParam` union fails as `invalid_union`, so it is
  `parameter_invalid` today, for rectangle `x` as much as for latitude.
  The plan promises the missing-property code but not how. Changing the
  mapper changes the code for missing rectangle fields too, an API
  behavior change the plan does not mention.
- Evidence: Approach, Partial coordinates.
- Suggested fix: Say which change (mapper or schema), and whether
  rectangle fields change with it; pin both.

### R3-8: Increment placement holds a hot row lock across vault calls

- Severity: minor
- Category: correctness
- Finding: `writeRequest` makes vault round trips inside its transaction
  (`serializeSignatureRequest`, `recordEvent` sealing). The `none` row for
  the month is one row shared by every live account; an upsert early in
  the transaction holds its lock across those calls, serializing all
  live creates without an address.
- Evidence: Approach: "in the same transaction that inserts the request".
- Suggested fix: Make the increment the last statement before commit, and
  say so.

### R3-9: Module, flag and admin reader are unspecified

- Severity: minor
- Category: conventions
- Finding: The generator path implies a new `src/analytics/` feature, with
  no contract, schema file or classification named. Apply the deletion
  test: one table and one function called only by requests may belong in
  `src/requests/`. `PLACE_COUNTS_ENABLED` has no defined home (rule 9
  constant, env read only through `env-contract.ts`, a `vars` entry in
  `workers/api/wrangler.jsonc`) and no test that it defaults off in
  production. "Only the admin role reads it": the only admin role,
  `pfp_admin_dev`, is local only; production reads would be as the
  database owner. `CITIES` in `src/seed/fake-people.ts` is not exported;
  the generator would use `pickFakeAddress(rng).city`.
- Evidence: Data model changes; Compliance impact; Approach, Place counts.
- Suggested fix: Name the folder, contract, schema and classification;
  define the flag; name the reader.

### R3-10: D3 wording and inventory draft

- Severity: minor
- Category: compliance
- Finding: A service provider's permitted internal use (CCPA regs
  7050(a)(3)) has to be allowed by its written contract with the business
  (regs 7051), and the de-identified commitment in 1798.140(m) must be
  public and bind any recipient. "a line in Rafael's terms or privacy
  notice" allows the privacy notice alone, which reaches neither the
  contract nor the recipients. The plan says the data inventory entry "is
  drafted in this plan"; no draft is in the plan and no inventory file
  exists under `docs/compliance/`.
- Evidence: Compliance impact, place counts and inventory bullets.
- Suggested fix: D3 asks for the customer terms (or DPA) line and the
  public commitment, both. Include the inventory draft text, or name the
  file it will create.

### R3-11: Estimate omits new work

- Severity: minor
- Category: estimate
- Finding: Units 2 and 3 now include a new definitions file, registry and
  grants entries, a flag, a codegen change (R3-6), a gated sweep and its
  test, and the R3-3 sentinel and duplicate-create test. 90k and 40k look
  low for an Opus migration plus privilege boundary plus retention logic.
- Evidence: Work units table.
- Suggested fix: Re-estimate after the fixes.

## Compliance checklist coverage

- 1 Data classification: applies. Coordinates transient, covered. Place
  counts classified `internal` on the assumption R3-1 disputes.
- 2 Security: applies. Default-deny RLS and grants in `base-policies.sql`
  hold for the new table; definer function shape is right but defined
  twice (R3-4). Sweep role not named (R3-5).
- 3 Privacy: applies. Purpose, role and minimization now covered. Retention
  "indefinite" and the deletion exemption rest on a de-identification
  claim that fails for small and free-text cells (R3-1). Cross-border for
  stored grid cells (R3-2).
- 4 HR and employment law: CCPA covers applicants and employees; same as
  R3-1. Place counts drive no decision about a person, so no
  anti-discrimination or automated-decision duty. Deletion change: the
  retention conflict is not affected.
- 5 SOC2: CC8 through plan and ASR. C1/P depend on R3-1. A1 and cost:
  sweep gate (R3-5).
- 6 AI-specific: no product LLM call. MCP description carries the
  minimization line.

## Out of scope

- The idempotency fingerprint is an unkeyed SHA-256 of a body that holds
  name and address. Keying it with an HMAC would make the sweep and
  deletion fixes matter less. A later plan could do that.
- The PO box plan should decide whether a chosen box ID in a response is
  itself location data (carried from asr-01 and asr-02).

## Verdict rationale

The prior round's major (R2-1) is resolved apart from the coordinate
region, and the coordinate field itself is sound. The new place-count
feature claims de-identification it does not structurally achieve, then
uses that claim to keep rows forever past deletion (R3-1, blocker), and its
grid cell stores data derived from coordinates against the D1 answer (R3-2).
The R2-4 fix would reopen duplicate creates (R3-3), and both the new
function and the sweep miss the repo's definition, grant and idle-gate
patterns (R3-4, R3-5).
