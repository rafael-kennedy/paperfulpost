# Plan 0006: Loosen coupling so one fix needs one file's context

| Field | Value |
|---|---|
| Status | In ASR |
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
import map of `src/` found five places where a small fix needs wide
context: one folder that is both the API shell and everyone's toolbox;
business logic that takes the web framework's request object and a
14-field dependency bag; a 427-line files contract doing four jobs; an
"enqueue after commit" step repeated by hand at seven call sites; and
1,306 plan and review IDs in comments that need the plan archive to read.
Each gets a structural fix, a lint rule that keeps it fixed, and a
walkthrough document. No user-facing behavior, schema, SQL function or
wire format changes. Idle and marginal cost: none. Estimate: 2.3M tokens.
Risk: a slip while moving sealing code; the moves are verbatim and a new
test pins every sealing binding first.

## Goals

1. `src/server/` becomes three things with honest names: shared logging,
   shared HTTP hardening, and the API (its Worker shell and the kit its
   route files build from). No Worker other than the API imports API code.
2. Request operations take an explicit scope that names the dependencies
   they use. Only `*-routes.ts` files and the API kit import Hono types.
3. Sealed document storage (object keys, seal, open, remove) is one
   feature, `src/documents/`. `files-contract.ts` keeps the upload
   pipeline, file rows and download links.
4. Recording events and queueing them after commit is one call.
5. Comments explain themselves without plan or review IDs; the IDs move
   to one generated index (decision D1).
6. dependency-cruiser and ESLint enforce goals 1 and 2, so the structure
   cannot drift back.
7. A walkthrough, `docs/lessons/request-walkthrough.md`, follows one
   create request through the code, and a second part of the lessons
   document records what this plan found.
8. Keep green: typecheck, lint, `pnpm test`, `pnpm test:concurrency`.
   `pnpm test:python` and `pnpm test:rust` run once at the end (no
   package code changes are planned). e2e as plan 0005 ran it.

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
- Policy text. Proposed policy changes are listed for Rafael; the one
  policy edit this plan needs is decision D2.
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
- The object key format `documents/<mode>/<account>/<id>` is built in
  three functions in `files-contract.ts`.
- `enqueueOutboxRows(deps.queue, ...)` follows a transaction at seven
  sites (create twice, cancel, advance, intake three times).
- "plan 0006" appears in 24 files and means the product plan, which was
  renumbered to 0001. It would now point at this plan.

### Unit 1: split `src/server/`

| Today | After | Kind |
|---|---|---|
| `server/log-event.ts` | `src/logging/logging-contract.ts` | feature with a contract |
| `server/http-security.ts` | `src/http/http-contract.ts` | feature with a contract |
| `server/api-context.ts`, `api-schemas.ts`, `create-route-app.ts`, `fetch-page.ts`, `run-idempotent-route.ts`, `read-upload-body.ts`, `read-upload-stream.ts`, `respond-to-api-error.ts` | `src/api-kit/`, same file names | not a feature, like `src/ui/`: route files may import any of it |
| `server/create-api-app.ts`, `api-worker.ts`, `authenticate-api-key.ts` | `src/api/`, same file names | the API Worker's shell; imports every feature's routes; nothing imports it but tests, scripts and `workers/api/wrangler.jsonc` |

Tests move with their source. `git mv`, then import paths. ESLint blocks
that name the old paths are updated and checked with `eslint
--print-config` before and after, as plan 0005 did.

`run-idempotent-route.ts` loses its default `readSealing` (the import of
`requests-contract.ts`). The request routes pass it, as the file and
endpoint routes already pass theirs. `API_VERSION` moves to
`api-kit/api-schemas.ts`'s neighbor that already holds wire constants, so
`requests-contract.ts` no longer imports the context module.

Also in this unit, because the plan number collides: every "plan 0006"
in a comment becomes "plan 0001" (the same document, renumbered), in its
own commit.

Rejected: one `src/platform/` folder for logging, HTTP and the kit. It
would be `src/server/` again under a new name.

### Unit 2: operations take a scope, not the request object

The kit gains one type and one reader:

```ts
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

`cancelSignatureRequest(c, id, bind)` becomes
`cancelSignatureRequest(scope: AccountScope<'vault' | 'queue' |
'outboxMarker'>, id, bind)`. The route calls `readAccountScope(c)` once.
A full scope is assignable to any narrower one, so routes pass it
unchanged and the compiler refuses an operation that touches a
dependency it did not name. Functions that need no key take
`Pick<APIDeps, ...>` directly, as `sealAndStoreScan` does today.

Applies to: the eight request operations, `issue-signer-links.ts`,
`issue-page-codes.ts`, the `APIDeps`-taking functions in
`files-contract.ts`, `readPDFUploadBody` (stays in the kit's terms: it
reads an HTTP body, so it keeps `c`), `authenticate-api-key.ts`. Routes
in billing, events, request-logs, webhooks and signer keep `c` in their
route files; any helper they call outside a route file takes a scope.

Enforcement: ESLint `no-restricted-imports` for `hono` and
`@hono/zod-openapi` outside `*-routes.ts`, `create-*-app.ts`,
`src/api-kit/`, `src/api/`, `src/http/` and tests. The current importers
outside that list are found by the rule itself and fixed or, where a
file is an app factory under another name, listed with a reason.

Rejected: one positional parameter per dependency (breaks the 3-parameter
lint and reorders on every change); a per-operation hand-written deps
type (seven near-identical types, and routes would build each by hand);
leaving `c` and only documenting what each operation reads (comments
drift, types do not).

### Unit 3: `src/documents/`

A new feature holding what is true of every sealed object in R2,
whoever owns it:

- the object key forms (original, skeleton, stamped, scan), each once;
- `sealAndStoreStampedPDF`, `sealAndStoreScan`, the original and
  skeleton seal used by the upload pipeline, `openOriginalPDF`,
  `openStampedPDF`, `loadStoredPDF`, `loadSkeletonBundle`,
  `removeStoredObjects`;
- their deps type: `{ vault, blobs }`.

`files-contract.ts` keeps `readPDFSource`, the upload pipeline
(`receivePDFFromURL`, `readPDFUploadBody`, `runWithUpload`,
`listUploadObjects`), file rows (`toStoredFile`, `insertStoredFile`,
`findAttachableFile`, `rethrowFileAlreadyUsed`) and download links.

Function bodies move verbatim. In particular every sealing context
(account, mode, subject, kind, object ID) keeps the exact values it has
today: plan 0005's review (R1-8) noted that a consistent change to those
bindings would pass every test. So before the move, a new test pins them
(see Tests), and it must pass unchanged after.

`documents` imports vault, blobs, bytes, crypto and errors. It does not
import files; files imports it. Callers that today import these names
from `files-contract.ts` (requests, intake, mail, signer, the files
Worker) import them from `documents-contract.ts`.

Rejected: keeping one contract and splitting it into internal files.
Rule 12 says a contract defines what other features call, so the
functions cannot leave the contract without leaving the feature.

### Unit 4: one call for "commit, then queue the events"

`events-contract.ts` gains:

```ts
// Runs one transaction whose work returns the events it recorded, and
// queues them once it has committed. A failed send is logged; the
// sweeper sends the rows within about five minutes.
export async function runEventTransaction<T>(
  queue: WebhookQueue,
  transact: <R>(work: (tx: AppTransaction) => Promise<R>) => Promise<R>,
  work: (tx: AppTransaction) => Promise<{ readonly result: T; readonly recorded: readonly RecordedEvent[] }>,
): Promise<T>;
```

The seven sites use it. The work's return type makes the compiler ask
for the recorded events, so they cannot be dropped silently.
`enqueueOutboxRows` stops being exported from `webhooks-contract.ts` to
other features if no site still needs it directly.

Each site is converted only if its enqueue directly follows its commit
today with nothing between. `create-signature-request.ts` has two
transactions with the mail send between them; each becomes its own
`runEventTransaction`, so the first event is queued before the mail
send, as now. If a site does not fit, it stays as it is and Deviations
says why.

Rejected: a recorder object that collects outbox IDs and publishes at
the end. It is mutable state passed through every layer, and "publish at
the end" would skip the queue when post-commit work throws.

### Unit 5: comments without IDs (decision D1)

1. A script (`scripts/list-finding-references.mjs`, kept and run in
   lint as a check that the count stays zero outside the index) reads
   every source comment and writes
   `docs/traceability/findings-by-file.md`: for each file as of the
   commit before stripping, the plan, unit, ASR and verification IDs its
   comments cited, with the comment line. Generated, with a header
   saying so and naming the commit.
2. The IDs are then removed from comments. Where the ID was the whole
   reason ("(R1-17)"), the sentence already carries the reason and only
   the parenthesis goes. Where the comment reads "unit 4" as a noun
   ("unit 4's fixture"), it is reworded to name the thing. Where a
   comment is only a pointer, the pointed-to reason is written in one
   line from the plan or report it cites.
3. References to documents that say what the product does stay as
   paths: `api.md`, decision records.

SQL files and `wrangler.jsonc` comments are included. Comment-only
diffs: typecheck, lint and the generated SQL (`apply-database` hash) are
the checks; the test database snapshot key changes with the SQL text, so
the full suite runs once after the SQL files.

### Unit 6: enforcement, walkthrough, lessons

- `.dependency-cruiser.cjs`: `src/api/` is imported only by tests,
  `scripts/` and itself; `src/api-kit/` is imported only by
  `*-routes.ts`, operation files of features that mount `/v1` routes,
  `src/api/` and tests, and never by `src/pdf-worker/`, `src/vault/`,
  `src/relay/` or `src/webhooks/` queue code; `NOT_FEATURES` names
  `api` and `api-kit` in place of `server`.
- `docs/lessons/request-walkthrough.md`: one create request from the
  Worker entry to the queued event, naming each file and the one thing it
  decides. Documentation, linked from the README.
- `docs/lessons/code-structure.md` gains a part 2: the five patterns,
  why each grew, what was done, and proposed policy changes for Rafael.

Rejected for the whole plan:

- A services layer or dependency injection container: rule 19 bans it,
  and plain parameters do the job.
- Renaming features or regrouping `src/` by layer: rule 11.
- Doing it in one commit: unreviewable and unrevertable.

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 0 | Import map and reading (done before the plan) | Fable | Whole-design view | 250k (spent) |
| 1 | Split `src/server/` | Fable | About 150 import sites across every feature, with lint and Worker config in step | 300k |
| 2 | Account scope | Fable | First instance of a new pattern (model-tiers: Opus or above); touches the path every authenticated call takes | 400k |
| 3 | `src/documents/` | Fable | Sealing bindings: a small slip is costly and hard to spot | 300k |
| 4 | `runEventTransaction` | Fable | Commit and queue ordering | 150k |
| 5 | Comment IDs and index | Sonnet-level work done in the orchestrator session | Mechanical after the script; run in sequence because it touches files units 1 to 4 moved | 450k |
| 6 | Enforcement, walkthrough, lessons | Fable | Rules must match the structure exactly | 150k |
| 7 | ASR rounds (3 expected) | Opus or above | Touches auth path and sealing | 300k |
| 8 | Verification (1 to 2 rounds) | Opus or above | Same triggers | 200k |
| | **Total** (excluding unit 0) | | | **2.25M** |

Units run in sequence in the orchestrator's session: each one moves
files the next one edits.

## Data model changes

None. No table, column, function, policy or migration changes. Unit 5
edits comments in SQL files only; `applyDefinitions` recreates functions
on every run. Generators are unaffected.

## Tests

- New, before unit 3 (vitest, integration): for one upload stamped both
  ways, a scan and a skeleton, the stored object keys match the four
  key forms, and each object opens only under its own kind and object ID
  (opening a stamped object as `original`, or under another request's
  ID, fails with the vault's error). Alarms on any drift of a sealing
  binding during the move. Green before the move and unchanged after.
- New, unit 4 (vitest, integration): a transaction that throws inside
  `runEventTransaction` queues nothing; one that commits queues exactly
  its events. Alarms on queueing uncommitted rows.
- Unit 2 adds no tests: the compiler is the check, and the existing
  route tests cover behavior.
- `openapi.json` regenerated and compared byte for byte after units 1
  and 2 (`pnpm` script that emits it; CI already fails on a diff).
- Existing suites as in goal 8, the full vitest suite once per unit.
- No Playwright tests added.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Sealed documents in R2 | restricted | unchanged | unchanged (code moves to `src/documents/`) | No | unchanged |

- authn/authz: `authenticate-api-key.ts` moves folders and takes a
  narrower deps type; its logic is untouched. The order of checks in
  `create-api-app.ts` is untouched.
- Inputs, external calls, secrets: none added or changed. Narrower
  scopes mean fewer functions can reach secrets; nothing gains access.
- Tenant isolation: unchanged. `runAccountTransaction` still sets the
  role and key HMAC in the one place.
- The pdf Worker egress and parser fences in dependency-cruiser stay,
  and unit 6 adds fences.
- Unit 5 keeps traceability: every removed ID is in the index with its
  file and line as of the last commit that had it.

## Compliance impact

Checklist items on access control, encryption and audit evidence apply
only in that code implementing them moves; none changes. The findings
index preserves the evidence trail from control to review finding that
inline IDs gave. No personal data, processors, logging or retention
change. Development uses generated fixtures only.

## Cost impact

- Idle cost: $0. No infrastructure changes.
- Marginal cost: none.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| D1 | Move plan and review IDs from comments to one index | default-proceeds (asked on a card, 2026-12-20) | Move | Code reads alone; an auditor follows one more hop | 5 |
| D2 | `AGENTS.md` one-test-file example path changes from `src/server/http-security.test.ts` to `src/http/http-contract.test.ts` | blocking (policy file) | Approve | Without it the example names a file that moved | that one line only |
| D3 | Policy changes proposed in lessons part 2 | blocking | Listed, not committed | Rafael decides each | none |

## ASR history

| Round | File | Verdict |
|---|---|---|

### Rebuttals

None yet.

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

None raised.

## Deviations

_Filled during execution._

## Token actuals

_Appended after completion._

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|

## Retrospective

_Required if any ratio exceeds 1.5._
