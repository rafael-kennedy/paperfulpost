# Lessons learned: code structure and complexity

Plan 0005 read the whole codebase looking for bugs, dead code, copies and
over-built parts, then fixed what it found. This document records what
was found, why each pattern grew, and what was done, with file references
a reader can follow. It is not policy. Proposed policy changes are at the
end, for Rafael to accept or reject.

Outside `docs/` the branch changed 136 files for a net 67 fewer lines
(111 files and 78 fewer lines in `src/` alone). That number
is small on purpose: most of the work was removing a second way of doing
something, not removing features. The plan, its four review rounds and
its verification are in `docs/plans/0005-teachable-codebase/`.

## 1. Bugs hide where two paths almost agree

Five bugs were real. Four now have a test that failed before the fix;
the dev runner fix (B5) has none, since it only changes a local script.

| Bug | Where | The shape of the mistake |
|---|---|---|
| A canceled mailed request at the magic 00001 address became undeliverable instead of canceled | `src/requests/plan-advance-walk.ts` | A rule for forward walks also ran for the two targets that end a request in place. |
| A client hanging up mid-body crashed the relay process; an over-size body got 401 | `src/relay/relay-server.ts` | `void (async () => ...)()` with no catch. A fire-and-forget promise has no one to report to. |
| `signer_resolve` returned six columns no caller read to the public role | `src/signer/signer-functions.sql` | A function result grew with each feature and nothing pinned it. |
| One crashed dev session let the others overwrite its exit code with 0 | `scripts/run-dev.mjs` | Shutdown handlers all wrote the same variable. |
| `Retry-After: nan` crashed the Python SDK's sleep | `packages/python/src/paperful/_transport.py` | The TypeScript SDK had the guard; the port did not. |

Lesson: the bugs were not in the hard code (the pdf parsers, the vault).
They were where one path was a near copy of another, or where an
asynchronous call had nowhere to send its failure. Review the seams.

One proposed fix was withdrawn. Retrying a deadlock that an inner call
had wrapped in another error looked right: walk the cause chain and
retry. But transactions nest. An inner `runInTransaction` that had already
used up its retries would be retried again by the outer one, so the
change would have multiplied attempts. Two plausible fixes can disagree;
the review loop caught it before code was written.

## 2. Dead code that the tool could not see

Knip ran in CI and passed, yet about 56 exported names were unused
outside their own file. Knip's `ignoreExportsUsedInFile` setting hid
them: an export used only inside its own module counted as used. With it
off (`knip.json`), each of those became a plain local or was deleted.

Other dead code had no export to flag:

- Options no production caller sets. `securityHeaders` took
  `extraScriptSources`, `frameAncestors` and `connectSources`; only tests
  passed them. The relay guard could follow redirects; its one caller
  refuses them. `safeFetch` took a `timeoutMs` nobody gave.
- Parameters every caller sets to the same value. Six pdf Worker
  functions took a `param` that was always `PDF_PARAM`.
- Fields written and never read. `check-stamp-order.ts` tracked a full
  transform matrix it never consulted; `AnalysisCopy.pageCount` was set
  and ignored.
- SQL result columns. `outbox_targets` returned six columns; callers read
  one.
- Runtime flags made obsolete by the platform. Node 22.18 strips
  TypeScript types by default, so `--experimental-strip-types
  --no-warnings` was noise in many package scripts, docs and a Dockerfile.

Why it grew: each option was added for a reasonable future need. The need
never came, and nothing reports an option that every caller leaves at its
default. Lesson: when a feature lands, delete the options it did not
use. "We might need it" is cheaper to re-add than to carry.

One case pulled the other way. Un-exporting the `RL_*` rate-limit codes
dropped `check-codes` from 55 codes to 50, because rule 9's check counts
exported constants. Two tools disagreed on what "used" means, so the codes
stay exported and Knip ignores that one file
(`src/rate-limits/rate-limits-contract.ts`). Write such exceptions down
where both tools can see them.

## 3. Copied scaffolding

The same small helper was written many times, each a few lines, each
slightly different:

| Helper | Copies | Now |
|---|---|---|
| Join byte arrays | about 15 | `concatBytes` in `src/bytes/bytes-contract.ts` |
| Read a stream to bytes, bytes to a stream | 4 `collectStream` copies, 8 inline idioms | `readStreamBytes`, `streamBytes`; `sealBytes` and `openBytes` in the vault contract |
| base64 and base64url | several | `encodeBase64`, `decodeBase64` in the crypto contract |
| Run as the queue role | 4 | `runAsQueue` in `src/webhooks/webhook-deps.ts` |
| One day in milliseconds | 8 | `DAY` in the clock contract |
| "Is this request mailed?" | 3 | `isMailedDelivery` in `requests-shared.ts` |
| Cover, closing sheets, shrink and white-out for stamping | 2 (whole and incremental) | `stamp-pdf.ts`, used by `stamp-incremental.ts` |
| SDK list methods | 4 closures | `listAt` in `paperful-client.ts` |
| Loopback URL check | a regex and an inline test | `isLoopbackURL` in `cli-client.ts` |
| ESLint boundary filter | 3 | `boundarySyntax` in `eslint.config.mjs` |

Why it grew: each feature was built by a separate plan, and the
cheapest path for each was to write the three lines it needed. No single
copy was worth extracting. The cost showed only in aggregate: a reader
meeting `concatBytes` for the fifteenth time cannot tell whether this
copy differs.

Lesson: the second copy is the moment to extract, not the fifth. A
shared helper earns its place when its name says more than its body.

The jscpd duplication report (`pnpm report:duplication`) did not catch
most of these: three-line copies fall under any sensible token
threshold. Grep for the idiom, not just the tool's report.

## 4. Duplication that should stay

Not every copy is a mistake. The pdf Worker reads untrusted PDFs, and
several of its parsers look alike:

- four readers that list a page's content streams, decode and join them;
- two refusal helpers;
- the cmap parsers;
- two PDF name decoders, which treat a malformed `#xx` escape
  differently.

Each copy has its own limits and its own refusal behavior, tuned to what
that reader feeds. Merging them would mean one set of limits for all, or
a helper with options that recreate the differences. Either way a change
made for one reader silently changes the others, on the code an attacker
controls the input to. The plan kept them apart. The same goes for the
checks in `survey-pdf.ts` and `SkeletonPage.contents` that look
redundant: "the tests stay green without it" is not evidence that a
defense in depth is unneeded.

Lesson: on a security boundary, duplication is a firewall. Deduplicate
your own output freely (the stamping code above); deduplicate parsers of
hostile input only when the copies are identical in limits and failure.

## 5. Shapes that move complexity instead of removing it

- `createSignatureRequest` cleaned up stored objects with three
  mechanisms: a mutable `Cleanup` object created by the caller, pushed to
  by the callee, and emptied after commit. Now one list of stored keys
  and one `try` that ends at the commit
  (`src/requests/create-signature-request.ts`). Two tests pinned the old
  behavior first, so the refactor had to keep it.
- `chooseCorners` passed a callback to `findDrawnCorners` that was always
  `listStampRegions`, then computed "free" and inverted it to "taken" for
  `chooseStampCorner`. It now computes "occupied" once.
- `findCursor` returned a row so the caller could read the ID it had
  just passed in. It is now `cursorExists`, a boolean.
- `planAdvanceWalk` used path indexes `1` and `3.5`. They are now named
  from the path itself, so they cannot drift.
- `isValidTarget` re-checked what the route had already validated.
- `definitions-registry.ts` and `sql-runner.ts` held one constant and one
  type for one consumer. Folding them into `apply-database.ts` also fixed
  a latent cache bug: the test database snapshot is keyed on a hash of
  `apply-database.ts`, not the registry, so reordering definitions would
  have reused a stale snapshot.
- `run-dev.mjs` guarded each of seven start lines with `if (!stopping)`.
  A list of sessions and one loop say the same thing once.

Lesson: an abstraction with one caller and one implementation is a
detour. Inline it until a second caller arrives.

## 6. Template code that was never wired

`src/server/serve-cached.ts`, its test and the `EdgeCache` type came from
the template this repo started from and were never called. The test kept
them alive twice over: it passed, and `AGENTS.md` named it as the example
for running one test file. Deleting the code meant editing that policy
file, with Rafael's approval (plan decision D2). The example now points
at `src/server/http-security.test.ts`, which covers live code.

Lesson: a passing test proves only that the code it tests works, not
that anything uses it. Point examples at code on a production path.

## 7. Comments that outlived their code

- Headers carried trails of plan, unit and review IDs ("plan 0002, unit
  5p, R4-7"). The history is in git and in `docs/plans/`; a header should
  say what the file does and why. Trails were trimmed where they
  explained nothing. Finding IDs that justify a security or privacy
  control stay, because they let an auditor trace the control to its
  reason.
- Comments named files that no longer exist (`store-upload-stream.ts`)
  or sat above the wrong declaration after a later insert
  (`vault-contract.ts`, `generate-request.ts`).
- `OH_DEBUG` survived from the template this repo started from. It is
  now `PFP_DEBUG`.

Note, 2026-12-20: plan 0006 went further. No IDs stay in comments, not
even for security controls; `git blame` and the commit's `Plan:` trailer
carry the trace. See part 2, section 12.

Lesson: a comment is code that no test runs. Keep it short enough that
the person changing the code below it will also change it.

## 8. Process notes

- The performance check (`pnpm measure:pdf`) failed once on the branch
  with `pdf_unprocessable`, then passed on the same commit and on the
  base. It was a cold start of the local stack, not the change. Peak
  memory for a 20 MB upload went from about 236 to 210 MB; 100 MB was
  unchanged at about 338 MB. A one-off failure is worth a rerun on the
  base before any conclusion.
- Pipe a gate into `grep` and you lose its exit code. A Knip failure
  from the dev runner change went unnoticed for two commits that way.
  The same change shows the cost of indirection to tools: once the spawn
  arguments came from a helper, Knip could no longer see `wrangler` in
  use, and it now needs an ignore entry.
- Every config dedupe was checked by its effect, not its text: `eslint
  --print-config` for 21 sample files resolved identically before and
  after.

# Part 2: coupling and context

Plan 0006 asked a different question of the same code: how much must a
developer hold in their head to make one fix? Part 1 removed second ways
of doing things. Part 2 moved boundaries. Behavior, the schema and
`openapi.json` did not change. `docs/lessons/request-walkthrough.md`
follows one request through the result.

## 9. A folder named for a layer collects everything

`src/server/` held 18 files: the API's entry point, helpers only route
files use, security headers every Worker needs, and the log call
everything needs. Any Worker that wanted headers imported from the same
folder as the API's middleware, so nothing could say "the webhooks
Worker must not pull in the API".

It grew because "server" is true of all of it. A name that is true of
everything decides nothing.

What was done: four folders by who may import them. `src/api/` (the
shell, a leaf), `src/api-kit/` (for route files), `src/http/` and
`src/logging/` (shared). Three lint rules hold the lines, and one of
them runs on the graph a bundler sees, with type-only imports erased.

Lesson: name a folder for its importers, then make the tool check it.

## 10. Passing the request object passes everything

Operations such as `createSignatureRequest` took Hono's context `c`.
Through it they could reach every dependency, every header and the
response. To learn what an operation used, you read all of it. To test
one, you built a web request.

It grew because `c` is what a route handler is given, and forwarding it
is one word.

What was done: operations take an `AccountScope<K>`. `K` lists the
dependencies the file uses, in one line near its top. The key inside the
scope is a branded type only `authenticateAPIKey` is meant to produce
(a literal does not type-check, and lint refuses a cast), so "this
caller was authenticated" is a fact the type checker carries. Lint keeps
Hono types and the whole dependency bag out of operation files.

Tradeoff: one more type to learn, and a `Scope` line to edit when an
operation gains a dependency. In return the signature is the
documentation, and it cannot go stale.

Lesson: a parameter that can reach everything documents nothing.

## 11. One contract, two jobs

`files-contract.ts` was 434 lines doing two things: receiving a PDF as a
stream, and reading stored files back. They share a table and little
else. A fix to download links meant scrolling past the stream meter.

What was done: `src/uploads/` owns receiving, `src/files/` owns files at
rest. A test written first pins the storage key and sealing context of
every document a request stores, from literals, so the split could not
quietly change where bytes live or what key opens them.

Two ideas were dropped in review, and the reasons are worth more than
the ideas:

- A helper for "commit, then queue the events". Seven sites looked
  alike. Only three were. At the other four a cleanup step sits between
  the commit and the enqueue on purpose. A helper would have left two
  patterns or reordered steps after a commit.
- A `src/documents/` feature for sealing. The sealing calls are written
  inline with their contexts, and could not move without rewriting them,
  which is the one thing a move must not do to cryptographic bindings.

Lesson: before extracting, read every site. "Looks the same" is a
hypothesis.

## 12. Comments addressed to the wrong reader

About 870 comment lines in about 250 files cited a plan, unit, review
finding or decision ("plan 0002, unit 4, R1-25"; "not in plan A").
Each told an auditor where a line came from. None told a maintainer
anything without the plan archive open, and phrases like "plan B" meant
"not built yet" only to someone who knew the roadmap.

They grew because agents wrote the code from plans and cited their
source, and part 1 kept the ones on security controls.

What was done, at Rafael's direction: all of them are gone or rewritten
as the reason in words. The trace survives in `git blame` and each
commit's `Plan:` trailer. Moves and comment rewrites are separate
commits listed in `.git-blame-ignore-revs`, so blame skips them. A lint
check refuses new IDs. The comment-only commit was checked by comparing
the code tokens of every file before and after.

Lesson: write a comment for the person changing the code under it. The
audit trail belongs to version control, which keeps it without anyone
maintaining it.

## 13. Process notes, part 2

- The plan took four review rounds. Round 1 found eight major problems,
  mostly claims of "these N sites are the same" that reading the sites
  disproved. The design that shipped is smaller than the first draft.
- Each move was two commits: one that only moves, one that follows with
  imports. The first is ignorable in blame; the second is reviewable.
- dependency-cruiser cannot filter a reachability rule by dependency
  type, so the bundle rule lives in a second small config.

## Follow-ups, not done here

- Dead columns: `webhook_deliveries.payload_sealed` and its index,
  `accounts.frozen_at` and `frozen_reason`. Dropping them needs
  migrations, and plan C may still use the frozen columns.
- The e2e suites each read the seeded test key and build a sample PDF.
  The PDFs differ on purpose (one page versus two), and the key reader is
  one line, so they stay.
- Unifying the two PDF name decoders changes the analysis copy; see
  section 4.

## Proposed policy changes

For Rafael. None of these are in effect. Item 3 is superseded by
the proposed conventions rule 24 (plan 0006), once approved, which bans
the IDs outright.

1. `docs/architecture/conventions.md`: "Extract on the second copy of a
   helper, except in parsers of untrusted input, where copies stay
   separate unless identical in limits and failure behavior."
2. `docs/process/README.md`: "When a feature lands, remove options,
   parameters and result columns that no production caller uses."
3. `docs/architecture/conventions.md`, comments: "File headers say what
   and why. Plan and review IDs only where they justify a security or
   privacy control."
4. `docs/architecture/conventions.md` (from part 2): "Operations take an
   `AccountScope` naming their dependencies. Hono types stay in route
   files." Lint already enforces it; the rule text would say why.
5. `docs/architecture/conventions.md` (from part 2): "Before extracting
   a helper from N similar sites, list the N sites and what sits between
   their steps in the plan."
6. `docs/process/README.md` (from part 2): "A move is two commits: move
   only, then imports. Move-only commits go in `.git-blame-ignore-revs`."
