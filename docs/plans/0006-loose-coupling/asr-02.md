# ASR 02: Plan 0006 Loosen coupling so one fix needs one file's context

| Field | Value |
|---|---|
| Plan | `docs/plans/0006-loose-coupling/plan.md` at commit `432bd96` |
| Reviewer | Claude Code subagent, Fable (fresh context, did not write the plan) |
| Date | 2026-12-20 |
| Verdict | CHANGES REQUIRED |

## Prior findings

Each row was checked against the revised plan and the code at `432bd96`.

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | The event helper is dropped; the two lines per site stay. |
| R1-2 | Resolved | Same. The plan records why under "Rejected for the whole plan". |
| R1-3 | Resolved | Unit 0 is the first commit, builds contexts and object keys from literals, opens with the vault client directly, and includes the letter. The intake's own open is excluded with a reason that holds: `sealAndStoreScan` already takes `Pick<APIDeps, 'vault' \| 'blobs'>` and a plain owner, and intake keeps its deps. |
| R1-4 | Resolved | The documents feature is replaced by `src/uploads/`. Checked in `files-contract.ts`: everything below the divider at line 209 uses only its own private helpers (`objectKeyFor`, `fileSealing`, `sealInto`), and nothing above the divider calls them, so whole functions move. |
| R1-5 | Resolved | Names are restricted, the two exceptions are named, and the dependency-cruiser rules are written as patterns. One pattern is wrong (R2-4) and one half of goal 2 is still unenforced (R2-6), both minor. |
| R1-6 | Resolved | `AuthenticatedKey` is branded and produced only by `authenticateAPIKey`. No test or production file builds a key by literal today (checked by grep), so nothing breaks. See R2-5 for what the brand does not cover. |
| R1-7 | Resolved | Rafael answered D1 in words, quoted in the plan. The decision is his and is not re-raised. R2-2 is a new finding: the plan's own commits weaken the trail his answer relies on. |
| R1-8 | Open in part | Paths, patterns and a token comparison are now in the plan. The patterns miss a measurable share of what goal 4 bans, and the comparison skips three file types the unit edits. See R2-1 and R2-7. |

Minors R1-9 to R1-13 are addressed in the text. R1-12(b) named a file for
`API_VERSION`; the file chosen has a side effect, covered in R2-3.

## Findings

No blocker. Nothing in the plan changes what an unauthenticated browser,
a candidate account or a key at another account can read or write: no
route, schema, policy, role or wire format changes, RLS still follows the
key HMAC in one place, and the pin test covers the TypeScript-side owner
plumbing into sealing. Three majors, all in whether the plan delivers and
enforces its own goals 1, 4 and 5 and its stated audit trail.

### R2-1: The comment patterns let through the IDs goal 4 and the new rule 24 ban, including the "plan 0006" collision

- Severity: major
- Category: correctness
- Finding: Unit 4's lint is six regular expressions. Run against the
  included paths, they leave several classes of reference in place while
  lint passes, so goal 4 ("Comments explain themselves to a maintainer
  without plan or review IDs") and goal 5 ("enforce goals 1, 2 and 4") are
  not met as written.
  (a) Case. The patterns are lower case and the plan does not say the
  match is case-insensitive. 864 lines match as written, 888 without
  case. The 24 missed include `// Plan 0002 adds Stripe's caps`
  (`src/server/api-schemas.ts:57`), `// Plan 0006, Custody record`
  (`src/custody/custody-append.concurrency.test.ts:1`), `Unit 5p's dev
  intake` (`src/intake/intake-schema.ts:11`) and `// Decision A4`
  (`src/requests/create-signature-request.ts:40`).
  (b) Wrapped references. The script matches per line, but comments wrap.
  `src/requests/update-request-metadata.ts:1-2` reads "(plan" then
  "// 0006, API)". `src/requests/requests-shared.ts:2` reads "// 0006 adds
  missing_page". Neither line matches. These are two of the stale
  "plan 0006" pointers that the plan says "would now point at this plan"
  and that "are handled in unit 4". Same shape:
  `src/vault/vault-contract.ts:22` ("// 0002, Revision: streaming
  upload"), `src/seed/scenarios/scenario-builders.ts:179` ("// 0004):"),
  `packages/rust/src/lib.rs:8`.
  (c) Bare decision and section pointers. `(D1)` in
  `src/requests/seal-signer-and-metadata.ts:36` and
  `signature-request-schemas.ts:29`, `(A8)` in
  `src/crypto/crypto-contract.ts:1` and `src/test-utils/block-network.ts:1`,
  "decision 12" in `src/billing/billing-contract.ts:45`, "(Deviations)" in
  `src/pdf-worker/create-pdf-app.ts:8`, and about ten "Revision: streaming
  upload and incremental stamping, Security analysis" headers. All need
  the plan archive to read, which is the problem the Executive summary
  names. `\bdecision [A-Z]\d+\b` catches none of them.
  (d) "plan A", "plan B", "plan C": 47 lines. R1-8(b) asked the plan to
  decide what these are. It does not say. They may well stay (they name
  roadmap stages, not documents), but then the plan should say so and say
  where a maintainer finds the definition.
  (e) Strings. The scope lists `.dependency-cruiser.cjs` and
  `eslint.config.mjs` as included, but the script fails only "on a match
  in a comment". The IDs a developer actually sees there are in string
  literals: rule `comment:` fields ("verify-11, V11-3", "verify-33,
  V33-5", "Plan 0002, unit 5p (R4-4)") and ESLint `message:` text, plus
  test titles (`src/webhooks/webhook-endpoints.test.ts:84` "(R1-25)",
  `src/webhooks/webhook-delivery.test.ts:102`,
  `src/signer/signer-routes.test.ts:187`) and two `package.json`
  descriptions. The token comparison forbids changing any of them, so the
  plan cannot remove them even by hand.
- Evidence: Plan, Unit 4, the pattern block and "fails on a match in a
  comment in the included paths". Plan, Approach: "'plan 0006' appears in
  24 source files and means the product plan ... It would now point at
  this plan." Counts from `grep -rnE` and `grep -rniE` of the six patterns
  over `src workers scripts e2e packages` and the root configs.
- Suggested fix: State case-insensitive matching. Have the script join
  each run of consecutive comment lines into one string before matching,
  so a wrapped reference is found. Add patterns for a bare four-digit plan
  number in a comment, parenthesised decision IDs (`\([AD]\d+\)`),
  `decision \d+`, and the words "Deviations" and "Revision:" used as
  pointers. Say in one sentence whether "plan A/B/C" stays and why. For
  strings, either list the string literals that may change and have the
  token comparison allow exactly those, or say that strings are out of
  goal 4 and why lint messages that cite "V33-5" are acceptable.

### R2-2: The audit trail the plan puts in place of inline IDs is broken by the plan's own commits, for the sealing code it moves

- Severity: major
- Category: compliance
- Finding: The Security section gives the replacement trail from a
  control to its review finding: "`git blame` on the line, the commit's
  `Plan:` trailer, the plan's ASR and verification reports." That works
  today: 146 of 174 commits carry a `Plan:` line and the rest are merges.
  It stops working for exactly the lines this plan touches, and the plan
  does not say how it is kept.
  (a) Unit 3 moves the streaming original and skeleton seals
  (`files-contract.ts:302-377`) into a new file,
  `src/uploads/uploads-contract.ts`. Plain `git blame` on a new file
  attributes every line to the commit that created it, so the seal
  binding `kind: 'original', objectID: pending.fileID` will lead to plan
  0006, a refactor, not to the plan 0002 revision and the reports that
  reviewed it. Only `git blame -C` finds the origin, and only if the move
  commit does not also rewrite the lines.
  (b) Unit 2 rewrites the signature lines of `loadStoredPDF`,
  `sealAndStoreStampedPDF`, `receivePDFFromURL` and the eight operations
  in the same pass. Unit 3 "depends on unit 2's signatures", so moved
  lines are also edited lines.
  (c) Unit 4 rewrites roughly 860 to 890 comment lines. Blame on a comment
  then leads here. That is acceptable only if the reader knows to blame
  the code line beneath it, which nothing tells them.
  This is the evidence path for checklist section 5, CC8, on the controls
  the plan itself classes as its risk ("a slip in owner plumbing on a
  sealing path"). Rafael's answer rests on "The connection to the plan is
  still easily discoverable from the git blame"; the plan should keep that
  true.
- Evidence: Plan, Security and privacy, last bullet. Plan, Unit 3: "moves
  whole to a new feature". `git log --format='%(trailers:key=Plan)'`. No
  `.git-blame-ignore-revs` exists in the repository.
- Suggested fix: Three lines in the plan. (1) Unit 3's move is one commit
  that only moves text (and fixes import paths), with no edits inside the
  moved functions, so `git blame -C` follows it. (2) The plan adds
  `.git-blame-ignore-revs` listing its move and comment-only commits, and
  the new rule 24 text or the lessons part 2 names the command
  (`git blame -C --ignore-revs-file .git-blame-ignore-revs`). (3)
  Verification samples one control, for example the `kind: 'original'`
  seal line in `uploads-contract.ts`, and confirms that command lands on a
  commit whose `Plan:` line names plan 0002.

### R2-3: Goal 1's second sentence is false after the plan for two Workers, and the rule does not test it

- Severity: major
- Category: conventions
- Finding: Goal 1: "No Worker other than the API imports API code."
  Goal 5 says dependency-cruiser enforces it. The rule
  `api-kit-only-for-api-features` checks direct imports from a list of 16
  folders. Two Workers that are not the API still reach `src/api-kit/`
  after the plan, and the rule passes.
  (a) The files Worker. `src/files/create-files-app.ts:25` imports
  `openOriginalPDF`, `openStampedPDF` and `readDownloadPath` from
  `files-contract.ts`, which types their deps from `APIDeps`
  (`files-contract.ts:149`, `:203`) and, after unit 2, will import
  `AccountScope` or `APIDeps` from the kit for the functions that stay.
  `src/files/` is not in the rule's `from` list because the same folder
  holds `/v1/files` routes, so the one Worker that shares a folder with an
  API feature is unchecked.
  (b) The intake Worker. `src/intake/complete-intake.ts:23` and
  `match-intake.ts:23` import `requests-contract.ts`. Unit 1 moves
  `API_VERSION` to `api-kit/api-schemas.ts`, and
  `requests-contract.ts:16` imports it as a value. `api-schemas.ts` line 3
  is `import { z } from '@hono/zod-openapi'`. So the move turns the
  requests contract's kit import from a module with only a type import of
  Hono (`api-context.ts`) into a runtime import of the OpenAPI schema
  module, in a plan whose goal 2 is to confine Hono, and intake carries it.
  (c) The rule is a denylist. A new folder under `src/` is allowed to
  import the kit by default, so the door is closed only for folders that
  exist today.
- Evidence: Plan, Goal 1; Plan, Unit 6, first bullet; Plan, Unit 1:
  "`API_VERSION` moves to `api-kit/api-schemas.ts`".
  `workers/files/wrangler.jsonc:11` (`main` is `src/files/files-worker.ts`).
  `src/requests/requests-contract.ts:16`, `:174`.
- Suggested fix: Type the deps of the three files functions the files
  Worker calls from the owning contracts (`VaultClient`, `BlobStore`), as
  `openStampedPDF` nearly does already, so `create-files-app.ts` reaches
  no kit module. Put `API_VERSION` in a module with no Hono import (its
  own kit file, or a `-shared.ts` of the feature that stamps it on events).
  Write the rule as reachability from each Worker entry other than the
  API to `^src/api-kit/` (the config already computes `DEPLOYED_WORKERS`
  from the wrangler files; `dev-intake-never-deployed` is the template),
  or list the folders that may import the kit instead of those that may
  not. If direct imports are all that is meant, reword goal 1 to say so.

### R2-4: `api-shell-is-a-leaf` fails on `src/test-utils/setup-app.ts` as written

- Severity: minor
- Category: correctness
- Finding: The rule forbids imports of `^src/api/` from `^src/` "except
  `^src/api/` and test files". `src/test-utils/setup-app.ts:15` imports
  `createAPIApp` and is not a test file by name.
- Evidence: Plan, Unit 6; Plan, Unit 1 table: "nothing imports it but
  tests, scripts and `workers/api/wrangler.jsonc`".
- Suggested fix: Add `^src/test-utils/` to the rule's `pathNot`, as the
  other rules in the config do.

### R2-5: What the brand covers, and how it is produced, is not stated

- Severity: minor
- Category: security
- Finding: (a) The brand needs one `as` in `authenticate-api-key.ts`.
  Rule 20 allows `as` only in boundary validators, and the ESLint block
  that grants it (`eslint.config.mjs:92`) lists `*-contract.ts`,
  `*-shared.ts`, `*-worker.ts` and a few paths; this file is none of
  them. The plan should name the config edit, or use the schema library's
  brand so no assertion is needed. (b) "no operation can be handed a
  made-up account" is true of the scope. The sealing functions still take
  a plain `owner: { accountID, mode }` (they must: intake calls
  `sealAndStoreScan` with no key, `complete-intake.ts:76`). The plan
  gives one example signature and "applies to every `APIDeps`- or
  `APIContext`-taking function in `files-contract.ts`" without saying,
  per function, whether it takes the scope or keeps deps plus owner. Unit
  2 is the 400k unit on the sealing path; a seven-row table would remove
  the guesswork. (c) No branded type exists in `src/` today, so this is
  the template for rule 18. Worth one sentence on why a symbol brand
  rather than the schema library's.
- Evidence: Plan, Unit 2, code block and "Applies to".
- Suggested fix: As above.

### R2-6: The whole-bag half of goal 2 has no check

- Severity: minor
- Category: conventions
- Finding: Goal 2 has two halves: no request object, and a scope "that
  names the dependencies they use". The ESLint rule covers the first. An
  operation typed `AccountScope<keyof APIDeps>` or taking `APIDeps` whole,
  as four files do today, passes every check, and goal 5 says goal 2 is
  enforced.
- Evidence: Plan, Unit 2, Enforcement paragraph.
- Suggested fix: Either a `no-restricted-syntax` selector on
  `AccountScope<keyof APIDeps>` and on a parameter typed `APIDeps` outside
  routes, the kit and the shell, or one line saying this half is checked
  at verification by grep.

### R2-7: The comment-only check skips file types unit 4 edits, and is deleted before verification can run it

- Severity: minor
- Category: testing
- Finding: `compare-code-tokens.mjs` handles TypeScript, JavaScript, SQL
  and JSONC. The patterns also match in `packages/rust/src/lib.rs`,
  `upload.rs`, `examples/devtools_end_to_end.rs`,
  `packages/rust/Cargo.toml` and `src/ui/tokens.css`. "For each changed
  TypeScript or JavaScript file" reads as skipping the rest in silence,
  and the Rust SDK is shipped code. The SQL branch must not strip `--`
  inside a string literal. The script "is deleted in the plan's last
  commit" but must run "again in verification", which comes after.
- Evidence: Plan, Unit 4, "Check that only comments changed".
- Suggested fix: The script fails on a changed file whose type it does
  not know. Add Rust (or list the five files as hand-reviewed in the
  plan). Delete the script after verification passes, or have the
  verifier run it from the commit before deletion.

### R2-8: Token actuals will be unmeasurable again, and the unit list does not match the Approach

- Severity: minor
- Category: estimate
- Finding: "Units run in sequence in the orchestrator's session." Plan
  0005 ran the same way and recorded "not measured ... The orchestrator
  session exposes no token counter", then "Likely over 1.5x, unmeasured".
  This plan estimates 2.02M with a single 450k unit of about 870 edits
  and says nothing about how AGENTS.md rule 9 will be met. Separately,
  the table has a unit 5 ("Policy text for rule 24") with no Approach
  section; its content sits under unit 4, and D1 "gates units 4, 5".
- Evidence: Plan, Work units, last line and row 5.
  `docs/plans/0005-teachable-codebase/plan.md`, Token actuals.
- Suggested fix: Say how actuals are taken (a subagent per unit reports
  usage, as plan 0005's audits did, or one combined row labeled
  `estimated`, per `token-retrospective.md`). Give unit 5 its own heading
  or fold the row into unit 4.

### R2-9: The `Approved-by:` for rule 24 cites a message that predates the text

- Severity: minor
- Category: compliance
- Finding: Rafael's message asks to "update guidance to only include
  comments where they are helpful to maintainers". The plan drafts the
  sentence, adds a flat ban ("No plan, unit, review or verification IDs in
  comments") and an Enforcement table row, and commits them "with
  `Approved-by:` citing the message above". He has approved the
  direction, not these words; AGENTS.md says agents propose edits to
  policy. The risk is small but the trailer is audit evidence.
- Evidence: Plan, Unit 4, "Policy text"; Plan, D1 row "answered".
- Suggested fix: Keep D1 answered for unit 4. Put the drafted rule 24
  text and table row in front of Rafael as a one-line confirm that gates
  only the policy commit, as D2 does for `AGENTS.md`.

### R2-10: Small gaps in unit 0

- Severity: minor
- Category: testing
- Finding: The pin test's file and folder are not named (rule 4:
  colocated). It covers a multipart upload; the by-URL source in create
  reaches the same seal through `receivePDFFromURL` with the owner passed
  on a different path (`at.owner`), which unit 2 also rewrites.
- Evidence: Plan, Unit 0.
- Suggested fix: Name the file. Add one create by URL (the test fetcher
  already exists for the URL tests) to the objects whose key and context
  are pinned, or say why the multipart case stands for both.

## Compliance checklist coverage

- 1 Data classification: applies only in that code handling restricted
  sealed documents moves. No field changes. Covered.
- 2 Security: applies. Authentication logic is moved and its result
  branded; authorization and tenant isolation stay in
  `runAccountTransaction` and RLS. No new routes, inputs, fetches,
  secrets or dependencies. The SSRF guard call (`safeFetchStream` with
  own hosts) moves inside a whole function. The one logger moves; the
  ESLint `console` ban names its old path (`eslint.config.mjs:156`, `:160`)
  and the `--print-config` check covers that. Sealing bindings are pinned
  by unit 0. Covered, with R2-5 on the brand.
- 3 Privacy: no personal data, purpose, retention or processor change.
  Covered.
- 4 HR and employment law: not applicable; no behavior change.
- 5 SOC2 evidence: applies. CC8 is met by plan, ASR and verification in
  git. The control-to-finding trail moves from inline IDs to git blame by
  Rafael's decision; the plan must keep blame usable across its own
  commits (R2-2). Policy edits carry `Approved-by:` (R2-9 on the wording).
- 6 AI-specific: not applicable. No product LLM call. Development uses
  generated fixtures only.

Cost: idle $0, no marginal cost, no new infrastructure or paid path.
Nothing to find.

## Out of scope

- Since plan 0005, commit messages put a blank line between `Plan:` and
  `Co-Authored-By:`, so git no longer parses `Plan:` as a trailer
  (`git log --format='%(trailers:key=Plan)'` is empty for the last 13
  commits). `check-trailers.mjs` matches by text and still passes. Worth
  fixing in the commit template, since the blame trail now leans on it.
- `conventions.md` rule 12 lists the non-feature folders. `src/api/` and
  `src/api-kit/` join them only in the dependency-cruiser config. A line
  in rule 12 would be a policy proposal for Rafael (carried over from
  asr-01).
- `secrets` is one key of `APIDeps`, so a scope that names it carries all
  five. Splitting it per consumer would make the narrowing real for
  secrets.
- `uploads-contract.ts` will hold the pipeline's private functions as
  well as its exports, as `files-contract.ts` does today. Rule 12 says a
  function lives in the contract only if another feature calls it.

## Verdict rationale

The revision took every round 1 finding and the two risky units are now
sound: the pin test pins, and the uploads split moves whole functions. Three
majors remain, all fixable in the plan text without Rafael: the comment
lint misses the references it exists to ban, including two of the stale
"plan 0006" pointers (R2-1); the blame trail that replaces inline IDs
breaks on the sealing code the plan moves (R2-2); and goal 1's claim about
other Workers is false for the files and intake Workers while its rule
passes (R2-3).
