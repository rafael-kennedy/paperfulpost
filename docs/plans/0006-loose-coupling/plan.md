# Plan 0006: Loosen coupling so one fix needs one file's context

| Field | Value |
|---|---|
| Status | Verified; awaiting merge |
| Requested by | Rafael |
| Author | Claude Code, Fable 5.2 |
| Date | 2026-12-20 |
| ASR rounds | See ASR history |

## Request

Rafael, 2026-12-20, project thread:

> Ok, time for another pass. Look at a higher level. Improve code
> organization, encapsulation, loosen coupling, reduce the amount of
> context a developer needs to have in order to make an individual fix or
> update. Look at the problems identified in the codebase and address them
> proactively.

Standing goal from plan 0005: a codebase he can walk through in front of
a class.

## Executive summary

Plan 0005 cleaned inside files. This plan moves walls between them. An
import map of `src/` found four places where a small fix needs wide
context: one folder that is both the API shell and everyone's toolbox;
business logic that takes the web framework's request object and a
14-field dependency bag; a 427-line files contract doing several jobs;
and about 1,300 plan and review IDs in comments that need the plan
archive to read. Each gets a structural fix and a lint rule that keeps
it fixed, plus a walkthrough document. No user-facing behavior, schema,
SQL function or wire format changes. Idle and marginal cost: none.
Estimate: 2.25M tokens. Risk: a slip in owner plumbing on a sealing path;
a test that pins the five document sealing bindings from literals
lands first.

## Goals

1. `src/server/` becomes three things with honest names: shared logging,
   shared HTTP hardening, and the API (its Worker shell and the kit its
   route files build from). No Worker other than the API bundles a
   module of `src/api/` or `src/api-kit/` (runtime imports; a type-only
   import is erased and bundles nothing).
2. Request operations take an explicit, branded scope that names the
   dependencies they use. Hono's context type is importable only by
   route files, app factories, the kit and the listed exceptions.
3. Receiving a caller's PDF (the streaming upload pipeline) is its own
   feature, `src/uploads/`. `files-contract.ts` keeps files at rest:
   rows, stored objects and download links.
4. Comments explain themselves to a maintainer without plan or review
   IDs. Rafael's direction (D1): no index; git blame leads to the plan.
   The comment guidance in `conventions.md` says so.
5. dependency-cruiser and ESLint enforce goals 1, 2 and 4.
6. A walkthrough, `docs/lessons/request-walkthrough.md`, follows one
   create request through the code, and a second part of the lessons
   document records what this plan found.
7. Keep green: typecheck, lint, `pnpm test`, `pnpm test:concurrency`.
   `pnpm test:python` and `pnpm test:rust` run once at the end (no
   package behavior changes). e2e as plan 0005 ran it.

How the request's last sentence was read: "the problems identified" are
the structural ones this plan's import map found, plus what plan 0005
left on record. Of those: the comment trails it only partly trimmed are
goal 4; its three proposed policy changes are Rafael's (D3 lists them
again, with the comment one now answered); dead columns need migrations
and stay a follow-up; the e2e helpers and the two PDF name decoders stay
for the reasons plan 0005 gave.

## Non-goals

- Behavior, schema, SQL functions, RLS, roles, wire formats, the OpenAPI
  document, SDKs. `openapi.json` must be byte-identical after the plan.
- `pdf-worker-contract.ts` (554 lines). It is one wire protocol with one
  client; splitting it would put the two halves of each header in
  different files.
- The pdf Worker's internals and its deliberate parser duplication (plan
  0005, lessons section 4).
- Moving logic between TypeScript and SQL. The split is the security
  structure (principles section 4).
- Policy text. Proposed policy changes are listed for Rafael; the
  policy edits this plan needs are decisions D2 and D4.
- Dead columns (plan 0005 follow-up); they need migrations.

## Approach

In plain terms: the method is an import map. For every file, list the
files it reaches into. A room with doors into every other room cannot be
renovated alone. Each unit below closes doors that are not needed, then
adds a lint rule so they stay closed. Every unit is a move or a narrower
type, never a change in what the code does, and each is its own commit.

Evidence, from the branch at dcb4157:

- `src/server/log-event.ts` and `http-security.ts` are imported by the
  vault, pdf Worker, relay, files, intake and signer. `src/server/` is
  exempt from the one-door rule (`NOT_FEATURES` in
  `.dependency-cruiser.cjs`), so nothing limits what it holds.
- Eight files in `src/requests/` and `files-contract.ts` take
  `APIContext` (Hono's context). Four more take the whole `APIDeps`.
  Intake's operations already take a plain deps object.
- `run-idempotent-route.ts` (kit) imports `requests-contract.ts` (a
  feature) for a default, so the kit depends on a feature.
- `files-contract.ts` is 427 lines with a divider comment, "the upload
  pipeline", halfway down: two modules in one file.
- "plan 0006" appears in 24 source files and means the product plan,
  which was renumbered to 0001. It would now point at this plan. In
  documents dated before 2026-12-20 (15 files under `docs/`), "plan
  0006" still means `docs/plans/0001-paperfulpost/`; those are records
  and are not edited.

### Unit 1: split `src/server/`

| Today | After | Kind |
|---|---|---|
| `server/log-event.ts` | `src/logging/logging-contract.ts` | feature with a contract |
| `server/http-security.ts` | `src/http/http-contract.ts` | feature with a contract |
| `server/api-context.ts`, `api-schemas.ts`, `create-route-app.ts`, `fetch-page.ts`, `run-idempotent-route.ts`, `read-upload-body.ts`, `read-upload-stream.ts`, `respond-to-api-error.ts`, `authenticate-api-key.ts` | `src/api-kit/`, same file names | not a feature, like `src/ui/`: route files may import any of it |
| `server/create-api-app.ts`, `api-worker.ts` | `src/api/`, same file names | the API Worker's shell; imports every feature's routes; nothing imports it but tests, scripts and `workers/api/wrangler.jsonc` |

Tests move with their source. `git mv`, then import paths. ESLint blocks
that name the old paths are updated and checked with `eslint
--print-config` before and after, as plan 0005 did.

`run-idempotent-route.ts` loses its default `readSealing` (the import of
`requests-contract.ts`); the field becomes required in the type, so a
route that forgets it does not compile. The request routes pass one
shared reader. Two things other Workers reach through contracts leave
the kit: `API_VERSION` moves to `events-shared.ts` (every event row is
stamped with it, and any code may import a `-shared` file), and `toISO`
moves to `clock-contract.ts`. So `requests-contract.ts`, which the
intake Worker bundles, no longer reaches the kit at runtime. One
type-only path remains and is accepted: the contract and the serializer
import the type `SignatureRequestObject` from
`signature-request-schemas.ts`, a route-side schema file that builds on
the kit's `metadataSchema` and `prefixedIDSchema`. The intake does
produce that object (an event snapshot is the serialized request), so
the type edge is true to the design; nothing of the kit is bundled.
`authenticate-api-key.ts` goes to the kit, not the shell, because it is
the only producer of the branded key (unit 2). Tests of the whole app
go to `src/api/`: `api-cross-account.test.ts` (the cross-tenant test),
`openapi.test.ts`, and any other that builds the app through
`createAPIApp`; a test of one kit module moves with it.
`src/env/worker-config.test.ts` asserts the Worker's `main` path as a
string and is updated with the wrangler config. About 85 files change an import.

The "plan 0006" comments are handled in unit 4 with the other IDs.

Rejected: one `src/platform/` folder for logging, HTTP and the kit. It
would be `src/server/` again under a new name.

### Unit 0: pin the sealing bindings (first commit, before any move)

Unit 2 changes how account and mode reach the functions that seal
documents, and the compiler cannot tell one `{ accountID, mode }` from
another. Plan 0005's review noted that a consistent change to a sealing
binding passes every existing test. So first, one integration test:
through the API it uploads a file stamped incrementally and one stamped
whole, creates a mailed request, and advances one to completed. It then
reads the blob store and, for the original, skeleton, stamped PDF, scan
and letter, asserts the object key equals a literal string built in the
test, and opens the stored bytes with the vault client directly under a
`DocumentSealingContext` written as literals in the test (kind, which
ID is the object ID, account, mode, subject, with the wrapped key read
from the row). It adds one cross-kind and one cross-account open that
must fail. It never calls a production key builder or open helper. The
intake's own `result_scan` open is not touched by this plan and is out.
It also uploads one file by URL through the fake fetcher, since that
path enters the pipeline separately. File:
`src/files/sealing-bindings.test.ts`. The test stays green, unedited,
through every later unit.

### Unit 2: operations take a scope, not the request object

```ts
// api-kit/authenticate-api-key.ts: the only producer.
declare const authenticated: unique symbol;
export type AuthenticatedKey = {
  readonly keyID: string; readonly keyHMAC: string; readonly accountID: string; readonly mode: Mode;
  readonly [authenticated]: true;
};

// api-kit/api-context.ts
// What an operation acting for an authenticated key may use. K names the
// dependencies it touches; the database and clock are always there,
// because every account transaction needs them.
export type AccountScope<K extends keyof APIDeps = never> = {
  readonly key: AuthenticatedKey;
  readonly deps: Pick<APIDeps, K | 'database' | 'clock'>;
};
export function readAccountScope(c: APIContext): AccountScope<keyof APIDeps>;
export function runAccountTransaction<T>(scope: AccountScope, work): Promise<T>;
```

The brand (rule 18) means a scope's identity can only come from
`authenticateAPIKey`, the boundary validator that asked the database.
No literal can satisfy the type, so a test gets a scope through the app
like any caller, and no operation can be handed a made-up account.

`cancelSignatureRequest(c, id, bind)` becomes
`cancelSignatureRequest(scope: AccountScope<'vault' | 'queue' |
'outboxMarker'>, id, bind)`. The route calls `readAccountScope(c)` once.
A full scope is assignable to any narrower one, so routes pass it
unchanged and the compiler refuses an operation that touches a
dependency it did not name. Functions that need no key take
`Pick<APIDeps, ...>` directly, as `sealAndStoreScan` does today. Where a
contract already exports the deps its functions need (`EventDeps`,
`TransitionDeps`), a scope's key list is written as `keyof` that type,
so a leaf gaining a dependency changes one name. Intake and the
webhooks Worker keep their own deps objects: each is its own Worker with
its own bindings, and they already take plain deps.

Applies to: whatever the two lint rules below refuse. They are added
first, and their violation list is the unit's work list. Known today:
the eight request operations and the private functions of
`create-signature-request.ts`; `issue-signer-links.ts`
(`Pick<APIDeps, 'origins' | 'secrets' | 'clock'>`) and
`issue-page-codes.ts` (`Pick<APIDeps, 'secrets' | 'clock'>`); the
private functions in `signer-routes.ts` that take the whole `APIDeps`
(each gets a `Pick`); the upload pipeline's functions (one local
`UploadDeps = Pick<APIDeps, 'vault' | 'blobs' | 'pdf' | 'fetcher' |
'origins'>`); and every `runAccountTransaction(c, ...)` call in route
files and `run-idempotent-route.ts`, which pass a scope instead.

`files-contract.ts` stops naming `APIDeps` at all, because the files
Worker bundles it: its stored-object functions take
`StoredObjectDeps = { readonly vault: VaultClient; readonly blobs:
BlobStore }`, defined there from the vault and blobs contracts, and
`toStoredFile` (the one that needs the pdf client and a `ReceivedPDF`)
moves to the uploads contract in unit 3. Owners stay the plain
`{ accountID, mode }` they are today; routes pass `scope.key`.

What the brand does not cover: a function that takes a bare owner can
still be handed any account by its caller. The brand guarantees only
that the key at the top of each operation came from authentication; the
pin test covers that the owner reaching each seal is that key's.

`authenticate-api-key.ts` joins the ESLint boundary block (rule 20): it
validates the database's identity answer and is where the one `as` for
the brand sits.

Named exceptions, each with its reason in the ESLint config:

- `readPDFUploadBody` (after unit 3 in `uploads-contract.ts`) keeps
  `c`: it reads an HTTP body. Rule 12 puts it in the contract because
  two features' routes call it.
- `signature-request-schemas.ts` imports `z` from `@hono/zod-openapi`:
  the OpenAPI-aware schema library, no context.

Enforcement, ESLint `no-restricted-imports`: the names `APIContext`,
`APIHonoEnv`, `readAPIKey` and `readAccountScope` from
`@/api-kit/api-context`, and the packages `hono`, `hono/*`, `@hono/*`,
are refused outside `src/**/*-routes.ts`, `src/**/create-*-app.ts`,
`src/api-kit/**`, `src/api/**`, `src/http/**`, test files and the two
exceptions. A second rule, `no-restricted-syntax` on a type annotation
that is exactly `APIDeps` (not inside `Pick`), is refused outside
`src/api-kit/`, `src/api/` and tests, and so is
`AccountScope<keyof APIDeps>`, so "takes the whole bag" cannot come
back under either spelling.

Rejected: one positional parameter per dependency (breaks the 3-parameter
lint and reorders on every change); a per-operation hand-written deps
type (near-identical types the routes would build by hand); leaving `c`
and documenting what each operation reads (comments drift, types do
not).

### Unit 3: `src/uploads/`

`files-contract.ts` has a marked second half, "the upload pipeline": it
meters, hashes, surveys and seals a caller's PDF as it streams in, from
a multipart part or a URL. That half, with `fan-out-stream.ts` and
`regroup-stream.ts`, moves whole to a new feature:

- `uploads-contract.ts`: `ReceivedDocument`, `StoredUpload`,
  `ReceivedPDF`, `listUploadObjects`, `receivePDFFromURL`,
  `readPDFUploadBody`, `runWithUpload`, `PDFSource`, `readPDFSource`,
  and the pipeline's private functions, bodies unchanged, including the
  inline original and skeleton seals and their cleanup lists.
- `toStoredFile` moves too: it turns a `ReceivedPDF` into a file to
  insert.
- `files-contract.ts` keeps file rows (`insertStoredFile`, `findAttachableFile`, `rethrowFileAlreadyUsed`),
  stored objects (`sealAndStoreScan`, `sealAndStoreStampedPDF`,
  `loadStoredPDF`, `loadSkeletonBundle`, `openOriginalPDF`,
  `openStampedPDF`, `removeStoredObjects`) and download links.

uploads imports `files-shared.ts` (size caps) and the `StoredFile` type
from the files contract; the files contract imports nothing from
uploads. Importers of the moved names: the request
routes and create, the quote, and the files routes.

No sealing context is rebuilt or merged. An earlier draft of this unit
pulled every seal and object key into one `documents` feature; review
(R1-4) showed two of those seals are inline in the pipeline, so "moved
verbatim" was false, and the letter and intake seals would have stayed
outside anyway. Splitting along the seam the file already marks moves
whole functions and changes none.

### Unit 4: comments for maintainers (D1, answered)

Rafael, 2026-12-20 12:49 UTC: "We should update guidance to only include
comments where they are helpful to maintainers of the code. The
connection to the plan is still easily discoverable from the git blame".

Scope. Included: comments in `src/**`, `workers/**`, `scripts/**`,
`e2e/**`, hand-written `packages/*/src/**`, and root config files
(`.dependency-cruiser.cjs`, `eslint.config.mjs`, `knip.json`, vitest
and vite configs). Also, as whole-file text because their comment syntax differs:
`.github/workflows/**`, `containers/**`, `docs-site/.vitepress/config.mts`,
`.gitignore`, `scripts/*.sh`, `packages/rust/Cargo.toml` and
`packages/rust/examples/**`. Excluded: `drizzle/**` (applied migrations
are never edited), generated folders, lock files, everything under
`docs/`.

The check, `scripts/check-comment-ids.mjs`, run by lint. It joins each
run of consecutive comment lines into one string with leaders and line
breaks removed, so a reference wrapped over two lines is one match, and
tests it case-insensitively against:

```
\bplan \d{4}[a-z]?\b      \bplan [A-C]\b          \bunit \d+[a-z]?\b
\bR\d+-\d+\b              \bV\d+-\d+\b           \b(?:asr|verify)-\d+\b
\bdecision [A-Z]?\d+\b    \([^)]*\b[AD]\d{1,2}\)   \bDeviations\b
\bRevision:               \bplan [A-C]?\d+[a-z]?\b
```

"plan A, B, C" are future product plans; a comment that says "until
plan C" is reworded to say what is missing ("until live mode exists").
The same patterns are checked in string literals of the root config
files and in test titles. Those strings (dependency-cruiser `comment:`
fields, ESLint messages, `it(...)` names) are edited in a commit of
their own, which the token comparison below does not cover; its check
is `eslint --print-config` unchanged apart from message text, the
dependency-cruiser run, and the test suite.

Method: where the ID is a trailing parenthesis, the sentence already
gives the reason and the parenthesis goes. Where an ID is used as a
noun ("unit 4's fixture"), the comment names the thing. Where a comment
is only a pointer, the reason is written in a line from the document it
cited. A comment that then says nothing a maintainer needs is deleted.
References to living documents stay as paths (`api.md`, decision
records, `docs/api/errors.md`).

Check that only comments changed, run per commit and again by the
verifier: `scripts/compare-code-tokens.mjs` reads two git revisions
and, for each changed TypeScript or JavaScript file, compares the
TypeScript scanner's token stream with comments skipped; for SQL, the
text with `--` and `/* */` comments removed; for JSONC, the parsed
value. Any difference fails. Files in other languages (Python, Rust, TOML,
CSS, YAML, shell, Dockerfile, `.gitignore`; about a dozen) are not
covered by the script; the verifier reads those diffs in full and says
so in the report. The
script is deleted only after verification passes.

Keeping the trail. Rafael's answer rests on git blame, so the plan's own
commits must not cut it:

- Every file move (units 1 and 3) is a commit of `git mv` and nothing
  else; import edits follow in the next commit. Unit 3's
  `uploads-contract.ts` starts as a move-only copy step that
  `git blame -C -C` follows to `files-contract.ts`.
- `.git-blame-ignore-revs` lists this plan's move commits, import-path
  commits and comment commits. An ignore file cannot skip the commit
  that creates a file, so for `uploads-contract.ts` the command that
  reaches the origin is `git blame -C -C --ignore-revs-file
  .git-blame-ignore-revs <file>`. The README gains that command. On
  GitHub's blame view, lines of that one file stop at this plan's move
  commit, whose message names `files-contract.ts` as the source: one
  more click.
- Unit 2's signature edits are real changes and are not listed; they
  change the parameter line, not the sealing lines below it.
- Verification samples five security-relevant lines (the three inline
  seals, `runAccountTransaction`, `authenticateAPIKey`) with the command
  above and checks that each reaches a commit whose `Plan:` line names
  the plan that introduced the control.

SQL comment edits change the test database snapshot key, so the full
suite runs once after them.

Policy text. Rafael asked for the guidance change; the wording below is
a draft he has not seen, so its commit waits for his yes to the text
(D4). `conventions.md` rule 24 would become:

> 24. Comments say **why**, not what, and are written for the person
>     maintaining the code below them. If code needs a "what" comment,
>     rename or split it. No plan, unit, review or verification IDs in
>     comments: `git blame` leads to the commit, and its `Plan:` trailer
>     to the plan.

The Enforcement table gains a row for the script. Plan 0005's lessons
section 7, which kept finding IDs on security controls, gets a dated
note that this replaced it.

### Unit 6: enforcement, walkthrough, lessons

- `.dependency-cruiser.cjs`, three rules and one edit. All count
  type-only imports.
  `api-shell-is-a-leaf`: from `^src/` except `^src/api/`,
  `^src/test-utils/` and test files, to `^src/api/`.
  `api-kit-is-for-the-api`, an allowlist so a new folder is refused by
  default: from `^src/` except `^src/(api|api-kit|requests|uploads|test-utils)/`,
  `-routes\.ts$` and test files, to `^src/api-kit/`.
- `.dependency-cruiser.runtime.cjs`, a second small config that lint
  runs with `tsPreCompilationDeps: false`, so type-only imports are
  erased and the graph is what a bundler sees (dependency-cruiser cannot
  filter a `reachable` rule by dependency type; tried). One rule,
  `other-workers-never-bundle-the-api`: from every deployed Worker entry
  except the API's (the existing `DEPLOYED_WORKERS` list, which reads
  the wrangler configs) and from `src/intake/intake-dev-worker.ts`, to
  `^src/(api|api-kit)/`, `reachable: true`. This is goal 1 as stated,
  with no exceptions: the plan's known violations are `API_VERSION` and
  `toISO`, both moved in unit 1. If execution finds another, it is
  fixed or the plan is amended and reviewed; it is not waived in
  Deviations.
  `NOT_FEATURES` names `api` and `api-kit` in place of `server`.
- `docs/lessons/request-walkthrough.md`: one create request from the
  Worker entry to the queued event, naming each file and the one thing it
  decides. Documentation, linked from the README.
- `docs/lessons/code-structure.md` gains a part 2: the four patterns,
  why each grew, what was done, and proposed policy changes for Rafael.

Rejected for the whole plan:

- One call for "commit, then queue the events" (an earlier draft's unit).
  Review (R1-1, R1-2) read the seven sites: only three have the enqueue
  directly after the commit. At the others an object cleanup or the end
  of a cleanup `try` sits between, on purpose, so a helper would either
  leave two patterns or reorder post-commit steps. Two lines per site
  stay as they are.
- A services layer or dependency injection container: rule 19 bans it,
  and plain parameters do the job.
- Renaming features or regrouping `src/` by layer: rule 11.
- Doing it in one commit: unreviewable and unrevertable.

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| | Import map and reading (done before the plan) | Fable | Whole-design view | 250k (spent) |
| 0 | Sealing pin test | Fable | Sealing bindings; must be right before anything moves | 100k |
| 1 | Split `src/server/` | Fable | About 85 files across every feature, with lint and Worker config in step | 250k |
| 2 | Account scope | Fable | First instance of a new pattern on the path every authenticated call takes | 400k |
| 3 | `src/uploads/` | Fable | Moves the streaming seal path; depends on unit 2's signatures | 150k |
| 4 | Comment IDs and the rule 24 text | Fable | Policy text; and each pointer comment needs its reason read from the cited report and rewritten; a wrong reason on a security control misleads the next maintainer | 700k. Assumes about 280 files: a script removes trailing parentheticals (most matches), the rest are rewritten by hand, and cited reports are read by searching for the ID, not whole |
| 6 | Enforcement, walkthrough, lessons | Fable | Rules must match the structure exactly | 150k |
| 7 | ASR rounds (3 expected) | Fable | At least the author's tier; touches auth path | 300k |
| 8 | Verification (1 to 2 rounds) | Opus | Auth and sealing triggers | 200k |
| | **Total** (excluding reading) | | | **2.25M** |

Units run in sequence in the orchestrator's session: each one moves
files the next one edits.

## Data model changes

None. No table, column, function, policy or migration changes. Unit 4
edits comments in SQL files only; `applyDefinitions` recreates functions
on every run. Generators are unaffected.

## Tests

- Unit 0 (vitest, integration): described above. Alarms on any drift of
  a sealing binding or object key.
- Unit 2 adds no tests: the brand and the narrowed types are compiler
  checks, the pin test covers the owner plumbing into sealing, and the
  existing route tests cover behavior.
- `openapi.json` regenerated and compared byte for byte after units 1,
  2 and 3 (CI already fails on a diff).
- Unit 4: the token comparison script, per commit and in verification.
- Existing suites as in goal 7, the full vitest suite once per unit.
- No Playwright tests added.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Sealed documents in R2 | restricted | unchanged | unchanged (the upload pipeline moves to `src/uploads/`) | No | unchanged |

- authn/authz: `authenticate-api-key.ts` moves folders, takes a
  narrower deps type and brands its result; its logic is untouched. The order of checks in
  `create-api-app.ts` is untouched.
- Inputs, external calls, secrets: none added or changed. Narrower
  scopes mean fewer functions can reach secrets; nothing gains access.
- Tenant isolation: unchanged. `runAccountTransaction` still sets the
  role and key HMAC in the one place.
- The pdf Worker egress and parser fences in dependency-cruiser stay,
  and unit 6 adds fences.
- Unit 4 removes finding IDs from comments. The trail from a control to
  its review finding is then: `git blame` on the line, the commit's
  `Plan:` trailer, the plan's ASR and verification reports. Rafael chose
  this over an index.

## Compliance impact

Checklist items on access control, encryption and audit evidence apply
only in that code implementing them moves; none changes. Evidence that
a control was reviewed stays in `docs/plans/`, reached through git
history instead of inline IDs (D1). No personal data, processors, logging or retention
change. Development uses generated fixtures only.

## Cost impact

- Idle cost: $0. No infrastructure changes.
- Marginal cost: none.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| D1 | Plan and review IDs in comments | answered 2026-12-20 12:49 UTC | Remove them; no index; update the comment guidance | Code reads alone; the trail to a finding goes through git blame | 4 |
| D2 | `AGENTS.md` one-test-file example path changes from `src/server/http-security.test.ts` to `src/http/http-contract.test.ts` | answered 2026-12-21: approved | Approve | Without it the example names a file that moved | that one line only |
| D4 | The drafted wording of rule 24 (unit 4) | answered 2026-12-21: his own wording, not the draft | Approve as drafted | He asked for the change; this confirms the sentence | the `conventions.md` commit only; comment edits proceed on D1 |
| D3 | Policy changes proposed in lessons part 2, and plan 0005's two still open | blocking | Listed, not committed | Rafael decides each | none |

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | asr-01.md | CHANGES REQUIRED (0 blocker, 8 major, 5 minor) |
| 2 | asr-02.md | CHANGES REQUIRED (0 blocker, 3 major, 7 minor) |
| 3 | asr-03.md | CHANGES REQUIRED (0 blocker, 1 major, 6 minor) |
| 4 | asr-04.md | APPROVED (0 blocker, 0 major, 6 minor) |

### Rebuttals

None. All asr-01 findings are taken. R1-1 and R1-2: the event helper is
dropped. R1-3: the pin test is positive, built from literals, and lands
first. R1-4: the documents feature is replaced by the uploads split,
which moves whole functions. R1-5, R1-6: names restricted, scope
branded. R1-7: Rafael answered D1 in words. R1-8: paths, patterns and a
token comparison are in unit 4. R1-9 to R1-13: in the text.

All asr-02 findings are taken. R2-1: the check joins wrapped lines, is
case-insensitive, has four more patterns, and covers config strings and
test titles in a separate commit. R2-2: move-only commits, an ignore
file and a verification sample keep blame useful. R2-3: goal 1 is
restated as reachability and enforced that way; `API_VERSION`, `toISO`
and the `APIDeps` types leave the paths other Workers bundle. R2-4 to
R2-10: in the text. Token actuals (R2-8): reviewer and verifier agents
report their totals and those are recorded; the orchestrator session
has no counter, so it gets one combined row labeled `estimated`, as
`token-retrospective.md` requires. The reviewer's note on trailers is taken:
commits from here keep `Plan:` in the final trailer block with no blank
line before `Co-Authored-By:`.

All asr-03 findings are taken. R3-1: goal 1 is a statement about what a
Worker bundles, enforced on the runtime graph with no waiver; the
type-only edge to the response type is named and explained. R3-2 to
R3-7: in the text.

asr-04 minors, taken during execution: R4-1, a lint selector refuses
`as AuthenticatedKey` outside `authenticate-api-key.ts`, and the brand
is described as a guard against accident, not against a determined
author. R4-2, the blame samples are the two inline upload seals,
`sealAndStoreStampedPDF`'s context line and two lines unit 2 does not
rewrite; where unit 2 did rewrite a line, the reader runs blame again
from that commit's parent. R4-3, the new ESLint entries are appended to
the existing rule arrays of each block they apply to, checked with
`--print-config` on one file per block. R4-4, each new
dependency-cruiser rule is shown to fire once on a scratch violation,
and the `NOT_FEATURES` edit is in unit 1. R4-5, "the plan" alone joins
the patterns where it points at a plan document; D4 is a second policy
edit. R4-6, four rounds ran against three planned.

## Verification

| Round | File | Verdict |
|---|---|---|
| 1 | verify-01.md | FINDINGS (0 blocker, 0 major, 6 minor), all fixed or recorded |

## Concerns

None raised.

## Deviations

- Unit 2: `authenticate-api-key.ts` gets its own ESLint exemption block
  for the one `as AuthenticatedKey`, in place of an entry in the
  boundary-file list. The boundary list would have allowed every `as`
  in the file; the block allows one cast.
- Unit 2: `requests-routes.ts` gained `readSavedSealing`, because
  `readSealing` became required on `IdempotentRoute` and the request
  routes had relied on the default.
- Unit 4: `scripts/check-comment-ids.mjs` scans whole file text with
  wrapped lines joined, not comments only. IDs also sat in lint
  messages, package descriptions and test titles, and a text scan
  catches a wrapped "unit\n// 4". Cost: a string literal that needs
  such a token would have to be reworded. None does today.
- Unit 4: the scan also covers `workers/`, `e2e/`, `packages/`,
  `containers/`, `.github/`, `.githooks/` and root config files.
- Unit 4: two commits. `ffa4333` is comment text only (268 files
  token-identical by `scripts/compare-code-tokens.mjs`, 9 non-TS files
  read by eye). `d96017a` holds the string edits and the lint wiring and
  is not in `.git-blame-ignore-revs`. Eight files with both kinds of
  edit are whole in the second commit.
- Unit 4: `src/fetch/fetch-contract.ts`, `src/events/events-contract.ts`
  and `src/env/worker-config.test.ts` had "the plan names this file..."
  pointers with no ID. Reworded under R4-5.
- Unit 6: the runtime rule matches Worker entries by filename
  (`^src/(?!api/)[^/]+/[^/]+-worker\.ts$`), not the `DEPLOYED_WORKERS`
  list. A new Worker is covered without editing a list, and the dev
  intake Worker needs no special case. The dependency-cruiser rules
  landed in units 1 and 3, when each first passed, not in unit 6.
- Unit 6: `README.md` still has two headings with plan IDs ("plan 0002,
  unit 5p"). Rule 24 is about comments; headings may be link targets.
  Left for Rafael.
- `scripts/compare-code-tokens.mjs` is kept until verification passes,
  then deleted, as planned.
- D2 and D4 were answered on 2026-12-21, after verification. D2 as
  proposed. D4 not as drafted: Rafael reworded rule 24 to "comment only
  when important information is not clear from the code itself". The ID
  ban stays as a lint check with an Enforcement table row, not as rule
  text.
- e2e: 7 of 7 passed with the preinstalled Chromium
  (`PLAYWRIGHT_CHROMIUM_PATH`). `devtools.e2e.ts`, failing in plan
  0005's environment, passes here.
- `.git-blame-ignore-revs` leaves out the import-path commit `9eb46ab`.
  It also holds real changes (`readSealing`, `API_VERSION`, `toISO`, the
  runtime config), so blame should stop there.
- R4-5: "the plan" alone did not become a lint pattern. It matches too
  much ordinary prose ("the price plan"). The three pointers were
  reworded by hand.
- After verify-01: one more comment-only commit repaired and rewrapped
  what the ID removal left ragged (V1-1, V1-2). It is in
  `.git-blame-ignore-revs`. The other minors were fixed as proposed.
- ASR ran four rounds against three planned (R4-6).

## Token actuals

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| 0 to 6 | Plan writing, four revisions, and units 0, 1, 2, 3, 4, 6, in one orchestrator session | 1.75M | about 1.5M | not known | about 0.9 | `estimated` from context sizes and turn counts; the session has no counter |
| 7 | ASR rounds 1 to 4 | 300k | 613.6k (141.8k, 155.1k, 144.5k, 172.2k) | not reported apart | 2.05 | Harness usage per reviewer agent |
| 8 | Verification round 1 | 200k | 258.4k | not reported apart | 1.29 | Harness usage for the verifier agent |
| | **Total** | 2.25M | about 2.4M | | about 1.05 | Mixed; the first row is an estimate |

## Retrospective

Required: ASR ran at 2.05 times its estimate.

| Field | Value |
|---|---|
| Estimate | 300k for ASR; 2.25M total |
| Actual | 613.6k for ASR; about 2.4M total |
| Ratio | 2.05 for ASR; about 1.05 total |
| Units over 1.5x | 7 (ASR rounds) |

### Where the tokens went

For the ASR rows only, by the reviewers' own reports.

| Activity | Approx. share |
|---|---|
| Reading code and docs | 70% |
| Writing code and docs | 10% |
| Test runs and output | 5% |
| ASR rounds | (this row is the unit) |
| Rework after failure | 0% |
| Other | 15% |

### Root cause

Two causes. Each round cost about 150k, not the 100k assumed, because a
fresh reviewer must reread the process docs, the plan and the code it
cites; none of that carries over. And there were four rounds, not three,
because the first draft asserted that groups of call sites were alike
(seven commit-then-enqueue sites, the inline sealing calls) without
listing them. Reviewers disproved the claims by reading each site, which
is what the plan should have done.

### Estimate wrong, or work wrong?

Both. The per-round figure was low for a plan that touches about 300
files. The extra round was the plan's fault.

### Proposed process change

1. `docs/process/planning.md` calibration table (policy, needs Rafael):
   an ASR round on a cross-cutting plan is 150k, not 100k.
2. `docs/process/templates/plan.md` (policy, needs Rafael): where a plan
   says "N sites share this shape", it lists the N sites and what sits
   between their steps. This is lessons proposal 5 seen from the
   planning side.
