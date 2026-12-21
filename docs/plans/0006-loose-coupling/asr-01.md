# ASR 01: Plan 0006 Loosen coupling so one fix needs one file's context

| Field | Value |
|---|---|
| Plan | `docs/plans/0006-loose-coupling/plan.md` at commit `867ccba` |
| Reviewer | Claude Code subagent, Fable (fresh context, did not write the plan) |
| Date | 2026-12-20 |
| Verdict | CHANGES REQUIRED |

## Prior findings

None. This is round 1.

## Findings

Every claim below was checked against the code at `867ccba`. No blocker:
nothing in the plan opens a hole as written. Eight majors: the two units
that touch sealing and commit ordering lean on tests that would not catch
the slip they are meant to catch, three goals are not delivered or not
enforced as stated, and unit 5 reverses a recorded lesson on audit
traceability without a blocking decision.

### R1-1: `runEventTransaction` pulls the queue send inside create's cleanup `try`, and no test covers that

- Severity: major
- Category: correctness
- Finding: In `createSignatureRequest` the cleanup `try` deliberately ends
  at the commit. The enqueue sits after it. If `writeRequest`'s
  transaction becomes a `runEventTransaction`, the queue send runs inside
  that `try`, whose `catch` deletes the sealed objects of the request.
  Today that is safe only because `enqueueOutboxRows` swallows every
  error. The new helper makes "never throws after commit" a load-bearing
  property of a function in another feature: one later change (a schema
  parse, a rethrow, an unguarded log call) and a committed, charged
  request loses its stamped PDF and original. The plan does not mention
  this `try`, and its unit 4 test covers a throwing transaction and a
  committing one, not a failing send. The same shape exists at
  `matchCrops` (enqueue outside a `try` whose `catch` discards the
  intake).
- Evidence: `src/requests/create-signature-request.ts:286-289`: "The try
  ends at the commit: from then on a charged request points at them, so
  nothing after it may remove them." Lines 292 to 301: `recorded = await
  writeRequest(...)` inside the `try`, `await enqueueOutboxRows(...)`
  after it. Plan, Unit 4: "Each site is converted only if its enqueue
  directly follows its commit today with nothing between." Plan, Tests:
  "a transaction that throws inside `runEventTransaction` queues nothing;
  one that commits queues exactly its events."
- Suggested fix: State the invariant in the plan and the helper's
  comment: once the transaction has committed, the helper resolves with
  the result whatever the queue does. Add a third case to the unit 4
  test: the queue's `sendBatch` rejects, the helper resolves, and (through
  the API) the create still answers 201 with its objects present in the
  blob store. Alternatively have the helper return the recorded events and
  keep the enqueue outside the `try` at the two sites that have one.

### R1-2: By its own conversion rule, about half of the seven sites do not fit, so goal 4 is not delivered and the helper may not pass the deletion test

- Severity: major
- Category: scope
- Finding: The plan says seven sites use the helper, then says a site is
  converted only when the enqueue directly follows the commit. Reading the
  seven: `cancel`, `mailLetter` and `matchHint` fit. `advance` removes an
  unused scan between commit and enqueue. `completeIntake` removes the
  unused result object between them. `createSignatureRequest` and
  `matchCrops` have the `try` boundary of R1-1 between them. So either
  three or four sites keep `enqueueOutboxRows` (it stays exported, two
  patterns coexist, rule 14), or the order of post-commit steps changes,
  which the plan calls "never a change in what the code does". The helper
  replaces two lines at each site (`await transact(work)`; `await
  enqueueOutboxRows(queue, ids)`) with a three-argument call taking a
  transaction runner as a callback, and the "compiler asks for the events"
  claim is satisfied by `recorded: []`. Lessons section 5: "an abstraction
  with one caller and one implementation is a detour"; this one has three
  sure callers and moves two lines.
  Also, placing it in `events-contract.ts` makes events import
  `enqueueOutboxRows` from `webhooks-contract.ts` at runtime, while
  `src/webhooks/` already imports `events-contract.ts` at runtime
  (`sweep-outbox.ts:14`, `deliver-webhook.ts:16`, `webhooks-worker.ts:14`).
  No module cycle, so lint passes, but two features now depend on each
  other, in a plan whose goal is the opposite.
- Evidence: `src/requests/advance-signature-request.ts:98-100`;
  `src/intake/complete-intake.ts:112-113`; `src/intake/match-intake.ts:108-116`;
  Plan, Goal 4: "Recording events and queueing them after commit is one
  call." Plan, Unit 4: "The seven sites use it."
- Suggested fix: List the seven sites in the plan with a verdict each
  (converts as is, converts with a stated reorder and why the reorder is
  safe, stays). If fewer than five convert, drop the helper and say so, or
  restate goal 4. Decide the home: `webhooks-contract.ts` already owns the
  queue type and the send, and taking `recordEvent`'s result there adds no
  new feature edge.

### R1-3: The sealing pin test, as described, does not pin the bindings

- Severity: major
- Category: security
- Finding: The plan cites plan 0005 R1-8 ("a consistent change to those
  bindings would pass every test") and answers with a test in which
  "each object opens only under its own kind and object ID (opening a
  stamped object as `original`, or under another request's ID, fails)".
  Those are negative cases. If the test opens through the production
  helpers (`openStampedPDF`, `openOriginalPDF`), a consistent change
  during the move (kind renamed in seal and open, `objectID` switched from
  file ID to object key in both) still passes: wrong kind still fails,
  right kind still opens. It also makes every object already stored
  unopenable. Second, it is scheduled "before unit 3", but unit 2 has
  already rewritten the signatures and the owner plumbing of the same
  sealing functions (`sealAndStoreScan(deps, key, ...)`, `loadStoredPDF`,
  `sealAndStoreStampedPDF`) with "no tests: the compiler is the check".
  The compiler cannot tell one `{ accountID, mode }` from another. Third,
  the test names four forms and omits two bindings that must agree with
  them: the letter (`mail-contract.ts`) and the intake's own hand-built
  `result_scan` context.
- Evidence: Plan, Tests: "New, before unit 3". Plan, Unit 2: "Unit 2 adds
  no tests". `src/files/files-contract.ts:81` (`kind: 'result_scan',
  objectID: fileID`), `:159` (`kind: 'stamped', objectID: objectKey`),
  `:318` and `:342` (`original`, `skeleton`, `objectID: pending.fileID`);
  `src/intake/complete-intake.ts:127-130` builds `{ kind: 'result_scan',
  objectID: row.file_id }` by hand to open what `sealAndStoreScan` sealed;
  `src/mail/mail-contract.ts:34` (`kind: 'letter'`).
- Suggested fix: The test builds each `DocumentSealingContext` from
  literals written in the test file (kind strings, which ID is the
  `objectID`, account, mode, subject) and opens the stored bytes with the
  vault client directly, a positive open, plus the cross-kind and
  cross-account negatives. Expected object keys are literal strings, not
  calls to the key functions. Land it as the first commit of the plan,
  before units 1 and 2. Include the letter and `readIntakeResult`, or say
  why they are out.

### R1-4: Unit 3's "verbatim move" is not possible for the upload seal, and its evidence about who owns sealed storage is wrong

- Severity: major
- Category: correctness
- Finding: "Function bodies move verbatim" holds for `sealAndStoreScan`,
  `sealAndStoreStampedPDF` and the open helpers. It does not hold for
  "the original and skeleton seal used by the upload pipeline": those are
  not functions today. The original's context is built inline inside
  `readDocument`'s `store` closure, the skeleton's inside `storeSkeleton`,
  and the cleanup list computes the same keys again in `receivePDF` and
  `finishStored` before anything is sealed. Moving them means designing
  new exported functions and key builders, which is the consolidation
  plan 0005 declined after R1-8 ("The three sealing-context builders are
  left alone", `asr-02.md`). The plan gives no signatures for them.
  The evidence is also off. The key format is not only "built in three
  functions in `files-contract.ts`": `mail-contract.ts:26` builds
  `documents/<mode>/<account>/<subject>/letter`. Mail does not import
  `files-contract.ts` at all, and signer imports only the download link
  names, which stay. So goal 3, "Sealed document storage (object keys,
  seal, open, remove) is one feature", and the unit's claim to hold "what
  is true of every sealed object in R2, whoever owns it" are not
  delivered: letter keys and seals stay in mail, intake scans in intake,
  and the `result_scan` open binding stays duplicated in intake.
- Evidence: Plan, Unit 3: "Function bodies move verbatim."; "Callers that
  today import these names from `files-contract.ts` (requests, intake,
  mail, signer, the files Worker)". `src/files/files-contract.ts:316-320`,
  `:340-345`, `:353`, `:371-374`. `grep "files-contract'" src` outside
  `src/files/`: requests, intake, signer only.
- Suggested fix: Give the signatures of the new documents functions the
  upload pipeline will call, and mark which bodies are new rather than
  moved. Either bring the letter key and seal and the intake's
  `result_scan` open into `src/documents/`, or narrow goal 3 and the unit's
  first sentence to "file and request documents" and list what stays
  elsewhere and why. Correct the caller list.

### R1-5: Goal 2 is not enforced by the rule the plan names

- Severity: major
- Category: conventions
- Finding: Goal 2: "Only `*-routes.ts` files and the API kit import Hono
  types." Goal 6 says lint enforces it "so the structure cannot drift
  back". The rule is `no-restricted-imports` on `hono` and
  `@hono/zod-openapi`. No operation file imports `hono` today: all eight
  import `APIContext` from `@/server/api-context`, and unit 6 lets
  "operation files of features that mount `/v1` routes" import
  `src/api-kit/`. So after the plan an operation can take `c` again by
  importing `APIContext` from the kit and no check fires. The plan itself
  keeps one: `readPDFUploadBody` stays in `files-contract.ts` and "keeps
  `c`". Separately, `src/requests/signature-request-schemas.ts` imports
  `z` from `@hono/zod-openapi`. It is not a routes file and not "an app
  factory under another name", and it cannot be "fixed" without touching
  the OpenAPI output the plan promises is byte-identical. The plan's two
  outcomes for rule hits do not cover it. Finally, "operation files of
  features that mount `/v1` routes" is not a path pattern;
  dependency-cruiser needs one.
- Evidence: Plan, Unit 2, Enforcement paragraph; Plan, Unit 6, first
  bullet. `src/requests/cancel-signature-request.ts:13`: `import {
  runAccountTransaction, type APIContext } from '@/server/api-context'`.
  `src/requests/signature-request-schemas.ts:4`.
  `src/files/files-contract.ts:404`.
- Suggested fix: Restrict the names, not only the packages:
  `no-restricted-imports` with `importNames: ['APIContext', 'APIHonoEnv',
  'readAPIKey', 'readAccountScope']` from the kit's context module outside
  `*-routes.ts`, `src/api-kit/` and `src/api/`. Move `readPDFUploadBody`
  into the kit or a files routes-side file so the contract holds no `c`.
  Name the schema-file exception (or a `*-schemas.ts` pattern) in the
  plan. Write the dependency-cruiser rule as actual `from` and `to`
  patterns.

### R1-6: `AccountScope` is a plain object anyone can build, on the path every authenticated call takes

- Severity: major
- Category: security
- Finding: Today `runAccountTransaction(c, ...)` takes the key from
  `c.var.apiKey`, which only the authentication middleware sets. After
  unit 2 it takes `scope.key`, and `AccountScope` is a structural type:
  any module can write `{ key: { keyHMAC, accountID, mode, keyID }, deps }`.
  RLS still follows the HMAC, so the database holds. But `key.accountID`
  and `key.mode` feed TypeScript-side bindings that the database does not
  re-derive: the sealing owner in `sealAndStoreScan(deps, key, ...)` and
  `loadStoredPDF(deps, key, ...)`, and the idempotency owner. A scope
  whose `accountID` does not belong to its `keyHMAC` seals or opens under
  the wrong account. No attacker reaches this today; the gap is that the
  plan introduces the type that carries identity without the property
  rule 18 asks for ("produced only by validators, so mixing up IDs or
  tenants is a compile error"). The Security section says "Tenant
  isolation: unchanged" and does not discuss it.
- Evidence: Plan, Unit 2 code block: `export type AccountScope<...> = {
  readonly key: AuthenticatedKey; readonly deps: ... }`.
  `src/server/api-context.ts:68-71`.
  `src/requests/advance-signature-request.ts:89`.
- Suggested fix: Brand the scope (or `AuthenticatedKey`) so that only
  `readAccountScope` and `authenticateAPIKey` can produce one, the same
  way branded IDs come only from validators. State in the plan how tests
  obtain a scope (through the app, not by literal).

### R1-7: D1 removes control-to-finding traceability by default, against the recorded lesson, and bans it by lint without a convention

- Severity: major
- Category: compliance
- Finding: Unit 5 strips every plan, ASR and verification ID from
  comments and adds a lint check that the count stays zero. Plan 0005's
  lessons, merged two commits ago, say the opposite for one class:
  "Finding IDs that justify a security or privacy control stay, because
  they let an auditor trace the control to its reason", and proposed
  policy change 3, still waiting for Rafael, reads "Plan and review IDs
  only where they justify a security or privacy control." The plan does
  not mention either. Its replacement, an index "for each file as of the
  commit before stripping ... with the comment line", is a snapshot keyed
  by path and line: it is wrong for a file the next time that file is
  edited or moved, and the code no longer carries any anchor to look up.
  For SOC2 CC6 and CC8 evidence that is a weaker trail than today's, and
  future fixes cannot cite their finding at all. A permanent lint rule
  that forbids what a pending policy proposal permits is a convention
  change in effect (conventions.md: each lint message "links the anchor
  here"; there is no anchor), and AGENTS.md rule 10 makes that Rafael's.
  D1 is marked `default-proceeds`.
- Evidence: Plan, Unit 5 steps 1 and 2; Plan, D1: "default-proceeds
  (asked on a card, 2026-12-20)". `docs/lessons/code-structure.md`
  section 7 and "Proposed policy changes" item 3.
- Suggested fix: Make D1 `blocking` for unit 5 (units 1 to 4 and 6 do not
  depend on it) and put the conflict with lessons section 7 in the
  tradeoff column. Offer the narrower default the lessons already
  recommend: strip trails, keep IDs on security and privacy controls. If
  Rafael chooses full removal, key the index by exported symbol or by a
  stable tag rather than by line, and add the comment rule to the proposed
  policy changes so the lint message has an anchor.

### R1-8: Unit 5 does not say which files or which patterns, touches applied migrations, and has no check that only comments changed

- Severity: major
- Category: correctness
- Finding: Three gaps in the largest unit (450k tokens, about 1,300
  edits).
  (a) Scope. "Every source comment", "SQL files and `wrangler.jsonc`
  comments are included". A rough count finds IDs in `src/` (about 1,295,
  403 of them in test files), `scripts/` (50), `packages/` (48, shipped
  code, while goal 8 says "no package code changes are planned"),
  `workers/` (25), `e2e/` (7), `.github/` (7), `.dependency-cruiser.cjs`
  (27, some inside rule `comment:` strings that lint prints),
  `eslint.config.mjs` (10), and `drizzle/` (35). The `drizzle/` files are
  applied migrations; the plan's Data model section says "No ...
  migration changes". Which of these the zero-count check covers is not
  stated.
  (b) Pattern. The script must tell `R2-3` (a finding) from `R2` (the
  object store), "unit 4" from "unit tests", and decide what "plan C"
  (a future plan, cited in `authenticate-api-key.ts:39`) is. No pattern
  is given, so the permanent lint check is unspecified.
  (c) Verification. "Comment-only diffs: typecheck, lint and the generated
  SQL ... are the checks." None of those proves a diff is comment-only.
  One stray code edit among 1,300 comment edits, in files that include
  RLS functions and the vault, passes typecheck.
- Evidence: Plan, Unit 5, steps 1 and 2 and the closing paragraph; Plan,
  Data model changes.
- Suggested fix: List included and excluded path globs (exclude
  `drizzle/` and say so). Put the regular expressions in the plan. Add a
  mechanical check per commit: for TypeScript, the token stream with
  comments removed is identical before and after (the TypeScript scanner
  does this in a few lines); for SQL, the text with comments stripped is
  identical. Run it in verification, not only by eye.

### R1-9: The scope's key list is a hand-maintained transitive closure, and a second deps pattern

- Severity: minor
- Category: scope
- Finding: `AccountScope<'vault' | 'queue' | 'outboxMarker'>` must name
  everything its callees need. Adding a dependency to a leaf such as
  `transitionSignatureRequest` then forces an edit to the key list of
  every caller up the chain, in requests and beyond, which is more
  context per fix, not less. For `createSignatureRequest` the list is
  most of the 14 fields. The plan rejects "a per-operation hand-written
  deps type", yet the codebase already has that pattern and the plan
  praises it: `EventDeps`, `MailDeps`, `IntakeDeps` ("Intake's operations
  already take a plain deps object"). Rule 14 asks for a reason when a
  later slice diverges from the first.
- Evidence: Plan, Unit 2, "Rejected" paragraph;
  `src/events/events-contract.ts:112`.
- Suggested fix: Let each contract export the key set its functions need
  (`type TransitionDeps = ...`) and compose scopes from those names, or
  say why intake keeps one pattern and requests gets another.

### R1-10: Tier labels that are not tiers

- Severity: minor
- Category: estimate
- Finding: Unit 5's tier is "Sonnet-level work done in the orchestrator
  session", which is Fable doing the plan's largest unit; the reason
  given is ordering, and ordering does not stop a Sonnet agent from
  running after unit 4. Units 7 and 8 say "Opus or above"; model-tiers
  sets the ASR reviewer at "at least the tier of the most capable author
  in the plan", which is Fable.
- Evidence: Plan, Work units table, rows 5, 7, 8.
  `docs/process/model-tiers.md`, "Reviewers and verifiers".
- Suggested fix: Name Sonnet for unit 5 (a subagent run after unit 4) or
  name Fable with a risk reason. Write Fable for the ASR row.

### R1-11: The number collision is fixed in comments only

- Severity: minor
- Category: conventions
- Finding: "plan 0006" meaning the product plan also appears in
  `docs/compliance/processors.md:3` (a policy file) and across the ASR
  and verification reports of plans 0001 and 0002, which are the audit
  trail and should not be rewritten. After this plan they read as
  pointing here. The comment rewrite in unit 1 is also redone by unit 5,
  which strips the same IDs.
- Evidence: Plan, Unit 1: "every 'plan 0006' in a comment becomes 'plan
  0001'". `grep -rl "plan 0006" docs` lists 15 files outside this plan.
- Suggested fix: Add one line to this plan's header and to the findings
  index saying that "plan 0006" in documents dated before 2026-12-20
  means `docs/plans/0001-paperfulpost/`. Do the renumbering inside the
  unit 5 script if D1 is approved, instead of as a separate pass.

### R1-12: Small gaps in unit 1

- Severity: minor
- Category: correctness
- Finding: (a) `readSealing` loses its default but the plan does not say
  the field becomes required; if it stays optional, a route that forgets
  it fails only on a replay of a sealed response. (b) `API_VERSION` moves
  to "`api-kit/api-schemas.ts`'s neighbor that already holds wire
  constants", which names no file. (c) `api-cross-account.test.ts` and
  `openapi.test.ts` have no same-named source, so "tests move with their
  source" does not place them. (d) "About 150 import sites": `grep -rn
  "@/server/" src` finds 84 lines. (e) `secrets` is one key of `APIDeps`,
  so a scope that names it still carries all five secrets; the Security
  section's "fewer functions can reach secrets" is true per bag, not per
  secret.
- Evidence: Plan, Unit 1; `src/server/run-idempotent-route.ts:21`;
  `src/server/api-context.ts:42-47`.
- Suggested fix: Make `readSealing` required in the type. Name the file.
  Place the two tests in `src/api/`. Correct the count.

### R1-13: The plan does not say which "problems identified" it took the request to mean

- Severity: minor
- Category: scope
- Finding: The request ends "Look at the problems identified in the
  codebase and address them proactively." The plan answers with its own
  import map. The problems already on record are the lessons document's
  follow-ups and its three proposed policy changes. One follow-up (dead
  columns) is a stated non-goal with a reason; the others and the
  relation to proposed change 3 (see R1-7) are not mentioned.
- Evidence: Plan, Request and Non-goals;
  `docs/lessons/code-structure.md`, "Follow-ups, not done here".
- Suggested fix: One sentence in the Approach saying how the phrase was
  read, and a line per recorded follow-up: addressed, or not and why.

## Compliance checklist coverage

- 1 Data classification: applies only in that restricted sealed
  documents move modules. No field changes. Covered.
- 2 Security: applies. Authentication and authorization logic is moved,
  not changed, but the new scope type needs the guard in R1-6, the
  sealing move needs a test that actually pins (R1-3, R1-4), and commit
  ordering needs R1-1. No new inputs, fetches, secrets, dependencies or
  endpoints. Logging: the one typed logger moves; the ESLint `console`
  ban names its old path (`eslint.config.mjs:156`) and the plan's
  `--print-config` check covers that.
- 3 Privacy: no personal data, purpose, retention or processor change.
  Covered.
- 4 HR and employment law: not applicable to a refactor with no behavior
  change.
- 5 SOC2 evidence: applies. CC8 is met by plan, ASR and verification in
  git. The traceability from control code to review finding is weakened
  by unit 5 as planned (R1-7). Policy edit D2 is correctly blocking.
- 6 AI-specific: not applicable. No product LLM call. Development uses
  generated fixtures only, as the plan states.

Cost: idle cost $0 and no marginal cost, as stated. No new infrastructure,
queue, job or paid path. Nothing to find.

## Out of scope

- `conventions.md` lists `src/ui/`, `src/web/`, `src/seed/` and
  `src/test-utils/` as non-features. `src/api/` and `src/api-kit/` join
  them only in `.dependency-cruiser.cjs`, as `src/server/` does today. A
  line in rule 12 would be a policy proposal for Rafael.
- `secrets` could be split per consumer so a scope names the one secret
  it uses.
- The intake's `readIntakeResult` rebuilding the `result_scan` context by
  hand predates this plan; R1-3 and R1-4 only ask that the plan account
  for it.

## Verdict rationale

The direction is sound and units 1 and 2 are mostly mechanical, but the
plan's two risky units rest on tests that would pass through the exact
slips they exist to catch (R1-1, R1-3), three goals are overstated against
the code (R1-2, R1-4, R1-5), and unit 5 removes audit anchors by default
against a lesson recorded two commits earlier (R1-7, R1-8). All eight
majors can be fixed in the plan text; none needs Rafael beyond making D1
blocking.
