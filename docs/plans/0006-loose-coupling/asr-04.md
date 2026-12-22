# ASR 04: Plan 0006 Loosen coupling so one fix needs one file's context

| Field | Value |
|---|---|
| Plan | `docs/plans/0006-loose-coupling/plan.md` at commit `fa2e476` |
| Reviewer | Claude Code subagent, Fable (fresh context, did not write the plan) |
| Date | 2026-12-20 |
| Verdict | APPROVED |

## Prior findings

Checked against the revised plan and the code at `fa2e476`. Majors from
rounds 1 and 2 were closed in asr-02 and asr-03; I rechecked the three
that touch security or the audit trail (R1-3, R1-6, R2-2) while reading
and note what is left of them as minors below.

| ID | Status | Note |
|---|---|---|
| R3-1 | Resolved | Goal 1 now reads "No Worker other than the API bundles a module of `src/api/` or `src/api-kit/` (runtime imports; a type-only import is erased and bundles nothing)", the rule runs on a runtime graph with no waiver, and the type edge through `signature-request-schemas.ts` is named and explained. I walked value imports from each non-API Worker entry. The only edges into files that unit 1 puts in the kit are `requests-contract.ts` to `api-context.ts` (`API_VERSION`), `serialize-signature-request.ts` to `api-schemas.ts` (`toISO`), and `files-contract.ts` to `api-context.ts` and `read-upload-body.ts` (`readAPIKey`, `readOwnHosts`, `readUploadBody`, used only at lines 383, 406 and 407, all below the "upload pipeline" divider that unit 3 moves). The pdf, vault and webhooks Workers have none. So the plan's list of known violations is complete. No import in `src/` has only inline `type` specifiers, which `verbatimModuleSyntax` would keep as a side-effect import, so "type-only is erased" holds today. |
| R2-2 | Resolved, one gap | The blame command is now the one that works. Two of the five verification samples sit on lines unit 2 rewrites: R4-2, minor. |
| R1-6 | Resolved, one gap | The scope is branded. The brand can be forged with a lint-legal `as` in 45 production files: R4-1, minor. |

Round 3 minors: R3-2, R3-4, R3-5, R3-6 and R3-7 are taken in the text.
R3-3 is taken except for the comment leaders of the non-TypeScript
files under `src/` and `packages/` (R4-5). The plan was right not to
take asr-03's suggested bare pattern `\b[AD]\d{1,2}\b`: `d0` and `d1`
are PDF operators and appear in comments
(`src/pdf-worker/stamp-incremental.test.ts:404`, "an empty d1 glyph
beside the emoji's d0 glyph").

## Findings

No blocker and no major.

What I tried, as an unauthenticated browser, a candidate (signer) and a
key at another account: nothing in the plan adds or changes a route, a
schema, a role, a policy, a SQL function, a wire format or an external
call. `runAccountTransaction` still hands the database only the key's
HMAC, and RLS derives account and mode from it, so a wrong owner in
TypeScript cannot read another account's rows. The signer routes keep
their own `pfp_public` connection and never get a scope. The SSRF guard
call (`safeFetchStream` with `readOwnHosts`) moves inside a whole
function. Every current importer of `hono`, `hono/*` and `@hono/*`
(22 files) falls inside the globs unit 2 allows, so the confinement
rule starts with the work list the plan names and no surprise
exceptions. The split seam in `files-contract.ts` is clean: everything
below line 209 uses only helpers defined below it (`objectKeyFor`,
`fileSealing`, `sealInto`), and `toStoredFile` is the one function
above it that takes a `ReceivedPDF`. Operations read nothing from the
request object except `c.var.deps` and the key (only
`run-idempotent-route.ts`, which stays in the kit, reads `c.req`), so
a scope of key and deps is enough. The ten ID patterns match 949 lines
in 264 files of the stated scope, in line with the estimate's "about
280 files", and no directive comment (`eslint-disable`,
`@ts-expect-error`) carries an ID, so comment edits cannot change lint
or compiler behavior behind the token comparison.

### R4-1: The brand is forgeable where lint already allows `as`, so "can only come from `authenticateAPIKey`" overstates it

- Severity: minor
- Category: security
- Finding: Unit 2 says "The brand (rule 18) means a scope's identity can
  only come from `authenticateAPIKey` ... No literal can satisfy the
  type ... no operation can be handed a made-up account." A literal
  cannot, but a variable with an assertion can. I compiled this under
  `--strict` with no error:
  `const made = { keyID, keyHMAC, accountID, mode }; made as AuthenticatedKey`.
  `eslint.config.mjs:92` turns the `TSAsExpression` ban off for every
  `*-contract.ts`, `*-shared.ts`, `*-worker.ts`, `src/env/**` and
  `src/database/**` file: 45 production files today, and
  `uploads-contract.ts`, `logging-contract.ts` and `http-contract.ts`
  after the plan. The plan itself adds `authenticate-api-key.ts` to that
  block for "the one `as` for the brand". Nothing makes it the one.
  This does not open a hole today: before the plan the key sits on the
  context where any holder of `c` could set it, and the database still
  derives the tenant from the HMAC. But after unit 2 the key travels by
  value, the owner used for sealing is `scope.key`, and the stated
  guarantee is the reason the plan gives for not testing the scope.
- Evidence: Plan, Unit 2, the paragraph after the code block, and
  "`authenticate-api-key.ts` joins the ESLint boundary block (rule 20)".
  `eslint.config.mjs:24` (the `TSAsExpression` selector), `:28`
  (`boundarySyntax` drops it), `:92`.
- Suggested fix: Add one selector to both `restrictedSyntax` and
  `boundarySyntax`, exempting only `authenticate-api-key.ts`:
  `TSAsExpression[typeAnnotation.typeName.name='AuthenticatedKey']`,
  and the same for `AccountScope`. Then the sentence is true of
  production code. Say that tests can still assert, and that no test
  should.

### R4-2: Two of the five blame samples are lines unit 2 rewrites, so the check fails as worded for the tenant isolation line

- Severity: minor
- Category: compliance
- Finding: Verification "samples five security-relevant lines (the three
  inline seals, `runAccountTransaction`, `authenticateAPIKey`) ... and
  checks that each reaches a commit whose `Plan:` line names the plan
  that introduced the control." The plan also says "Unit 2's signature
  edits are real changes and are not listed; they change the parameter
  line, not the sealing lines below it." That holds for the seals. It
  does not hold for the other two. The body of `runAccountTransaction`
  is one line,
  `return runInTransaction(deps.database, { role: 'pfp_app', apiKeyHMAC: readAPIKey(c).keyHMAC, ... }, work);`
  (`src/server/api-context.ts:72`), and it must change when `c` becomes
  a scope. The `return { keyID: ..., keyHMAC, accountID: ..., mode: ... }`
  line of `authenticateAPIKey` (`authenticate-api-key.ts:44`) gains the
  brand. Both will blame to plan 0006, correctly, and the check as
  worded reports a failure. More to the point for D1: the header comment
  of `api-context.ts` cites "(R1-2)" for "Identity is never passed to
  the database", unit 4 removes it, and for that line blame then stops
  at this plan. The trail Rafael chose still exists, one hop further
  back, but the plan does not say how a reader takes that hop. Also,
  "the three inline seals": the pipeline has two (original at line 318,
  skeleton at 342); the third is not named.
- Evidence: Plan, Unit 4, "Keeping the trail", bullets 3 and 4.
- Suggested fix: Name the five lines by file and content. For lines a
  real change of this plan touches, state the expected result (this
  plan) and the next hop: `git blame <unit 2 commit>^ -- <file>` or
  `git log -L`, and put that second command in the README next to the
  first. Unit 2's commit message for `api-context.ts` can name the plan
  that introduced the control.

### R4-3: How the two new ESLint rules join the existing blocks is not stated, and getting it wrong silently drops other rules

- Severity: minor
- Category: conventions
- Finding: ESLint flat config does not merge a rule's options across
  blocks: the last matching block replaces them. `no-restricted-imports`
  already carries rule 8's `../*` ban in the base block
  (`eslint.config.mjs:52`), and `no-restricted-syntax` carries rules 6,
  7, 17, 19, 20 and 22 through `restrictedSyntax`, replaced by
  `boundarySyntax` in contract files, by other lists in `.tsx`,
  `src/errors/**`, tests and packages. A new block that sets either rule
  for "everything outside the allowed globs" with only the new entries
  turns the old ones off for most of `src/`, and lint stays green. The
  other failure is the reverse: the `APIDeps` selector added to
  `restrictedSyntax` only is not applied in `*-contract.ts`, which is
  where 17 of today's bare `APIDeps` annotations sit
  (`files-contract.ts`), so the "violation list is the unit's work
  list" would miss them. The plan runs `eslint --print-config` before
  and after for unit 1's path edits and for unit 4's message edits, not
  for unit 2's new rules.
- Evidence: Plan, Unit 2, "Enforcement"; Unit 1, "checked with `eslint
  --print-config` before and after". `eslint.config.mjs:45`, `:52`,
  `:86`, `:92`, `:109`, `:136`.
- Suggested fix: One sentence in unit 2: the import restriction repeats
  the `../*` pattern in its options, the `APIDeps` and `AccountScope`
  selectors are appended to both shared arrays, and `--print-config`
  for one sample file per block (an operation, a contract, a route, a
  test, a `.tsx`) shows additions only.

### R4-4: Nothing shows that the three dependency-cruiser rules fire

- Severity: minor
- Category: testing
- Finding: Unit 2 adds its ESLint rules first, so their violation list
  proves they match. The dependency-cruiser rules are the opposite: they
  arrive in unit 6, after unit 1 has moved `API_VERSION` and `toISO` and
  after units 2 and 3 have cleared `files-contract.ts`, so all three
  have zero violations on the day they are written. A wrong path
  pattern, or a second config that does not load the way the first
  does, passes forever. This matters most for
  `other-workers-never-bundle-the-api`, which is goal 1 and lives in a
  new config file with a different `tsPreCompilationDeps` setting. A
  second point of order: `NOT_FEATURES` is listed under unit 6, but
  `src/api/create-api-app.ts` imports every feature's `-routes.ts`, so
  `one-door-per-feature` fails from unit 1 until `api` and `api-kit`
  are in that constant. Lint would say so at once; the plan should not
  list it five units late.
- Evidence: Plan, Unit 6, first two bullets; Goal 7 ("Keep green: ...
  lint"). `.dependency-cruiser.cjs:9`, `:44`.
- Suggested fix: Write `.dependency-cruiser.runtime.cjs` and its rule
  before unit 1's two moves and record that it reports exactly the four
  known edges, then goes quiet. For the other two rules, verification
  plants one violating import each and records the failure. Move the
  `NOT_FEATURES` edit to unit 1.

### R4-5: Small gaps in unit 4

- Severity: minor
- Category: scope
- Finding: (a) Five comments point at a plan with no ID, so the check
  passes them and they still need the archive, with less to go on:
  `src/events/events-contract.ts:6` and `src/fetch/fetch-contract.ts:9`
  ("The plan names this ..."), `src/pdf-worker/stamp-sheets.ts:5`
  ("whose text the plan fixes"), `src/env/worker-config.test.ts:118`
  ("the plan's figure"), `.dependency-cruiser.cjs:10` ("recorded in the
  plan's Deviations", caught by another pattern). Goal 4 is "Comments
  explain themselves to a maintainer". (b) The check's comment syntax is
  stated for TypeScript (comment runs) and for seven listed paths
  (whole-file text). It is not stated for the SQL and CSS under `src/`
  or the Python and Rust under `packages/*/src/`, which are in scope.
  (c) Non-goals still says "the one policy edit this plan needs is
  decision D2"; D4 is a second.
- Evidence: Plan, Unit 4, Scope and pattern block; Non-goals, "Policy
  text".
- Suggested fix: Add `\bthe plan('s)?\b` to the patterns, or list the
  five as hand edits. Say non-TypeScript files are matched as whole-file
  text. Correct the Non-goals sentence.

### R4-6: The ASR row is already over its stated assumption

- Severity: minor
- Category: estimate
- Finding: Row 7 is "ASR rounds (3 expected) ... 300k". This is the
  fourth round. Each reviewer reads about 115k tokens of policy, plan
  and prior report before touching code.
- Evidence: Plan, Work units, row 7; ASR history.
- Suggested fix: Record four rounds and the reviewers' reported totals
  in Token actuals. If the row passes 450k, the retrospective is due
  for that row.

## Compliance checklist coverage

- 1 Data classification: applies only in that code handling `restricted`
  sealed documents moves. No field is added or reclassified. Covered.
- 2 Security: applies. Authentication moves folders and brands its
  result; the lookup and the middleware order in `create-api-app.ts` are
  untouched. Authorization and tenant isolation stay in RLS behind one
  function. The cross-tenant test (`api-cross-account.test.ts`) has a
  named destination. No new route, input, fetch, secret or dependency.
  File upload limits and the SSRF guard move inside whole functions.
  Logging keeps one typed logger; its `console` exemption is a path
  edit that fails lint if missed. Covered, with R4-1 on the strength of
  the new brand.
- 3 Privacy: no personal data, purpose, retention, processor or transfer
  change. Covered.
- 4 HR and employment law: not applicable. No behavior change.
- 5 SOC2 evidence: applies. CC8: plan, ASR and verification in git; the
  two policy edits wait for Rafael (D2, D4) and carry `Approved-by:`;
  the branch merges with merge commits, which the ignore file and the
  move-only commits depend on. The control-to-finding trail moves to
  git blame by Rafael's decision and holds, with the extra hop in R4-2.
  CC6: access tests unchanged and the sealing pin test is added first.
- 6 AI-specific: not applicable. No product LLM call. Development uses
  generated fixtures only.

Cost: idle $0, no marginal cost, no new infrastructure or paid path.
Lint runs dependency-cruiser a second time; that is CI seconds, not
spend.

Model tiers: Fable for the cross-cutting refactor units matches
`model-tiers.md`; the verifier at Opus is right because the plan touches
the auth path.

## Out of scope

- The new lint messages cannot "link the anchor" in `conventions.md`
  as its preamble asks, because no rule there says "operations take a
  scope" or "the request object stays in route files", and rule 12's
  list of non-feature folders does not name `src/api/` or
  `src/api-kit/`. These belong in the policy proposals of lessons part 2
  (D3).
- `README.md` headings ("The prototype loop (plan 0002, unit 5p)") and
  the two `package.json` descriptions ("(plan 0002, Non-goals)") carry
  IDs. They are not comments and the plan rightly leaves them, but a
  reader will meet them after rule 24 says IDs are gone.
- `.git-blame-ignore-revs` holds commit IDs, so a squash or rebase merge
  of this branch would void it. `asr.md` already says not to squash;
  the pull request description could repeat it.
- The SQL half of the comment-only comparison strips `--` to end of
  line, which would also hide an edit inside a string literal that
  contains `--`. No such literal turned up in a quick search; a real SQL
  tokenizer is not worth adding for this.
- Carried from asr-03: `API_VERSION` in `events-shared.ts` wants a
  one-line comment saying why the API's version lives with events.

## Verdict rationale

The one major from round 3 is fixed and I could confirm it from the
import graph: after the listed moves no Worker but the API bundles a
kit module, and the remaining type edge is named. Nothing in the plan
widens what any caller can read or change, and the risky step, owner
plumbing into document seals, is pinned by a test that lands first. The
six minors tighten claims and checks (the brand, the blame samples, the
lint wiring, proof that the new rules fire) and can be taken during
execution without changing the design.
