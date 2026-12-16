# Verification 11: Plan 0002 paperfulpost exec A (unit 2b, round 6)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `c8783b7..d4e6fd1` (this round reviews `a6cde02`, the fixes for verify-10, and `9767b6b`, the pdf Worker; `d4e6fd1` adds verify-10 and its Response) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS |

Scope, as briefed: (1) confirm V10-1 to V10-3 by re-running the
report's shapes; (2) review the `pfp-pdf` Worker as a security
boundary: reachability, how far the API trusts its answer, failure
mapping, nothing stored or charged on failure, idempotency claims
released, the API bundle free of pdf-lib and pdfjs; (3) the
`scripts/run-dev.mjs` change. Per the brief, remaining hostile-PDF cost
inside the pdf Worker that ends as `pdf_unprocessable` with nothing
stored or charged is at most minor, and parser gaps were not hunted.

Runs on `d4e6fd1`: `pnpm typecheck` exit 0, `pnpm lint` clean (ESLint,
dependency-cruiser 171 modules, codes, em-dashes, glossary, Knip),
`pnpm test` 27 files and 209 tests pass, `pnpm test:concurrency` 3 files
and 3 tests pass.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | `memory caps`, `font data caps`, `pdf Worker failure` and the worker-config cases are real alarms. Gaps in V11-4. |
| 2 | Security and privacy controls implemented | Findings | The API stores the pdf Worker's `sha256` and `byteSize` (V11-1) and its resolved fields (V11-2) on schema shape alone. |
| 3 | Migration, rollback, generator changes | Pass | None in these commits. |
| 4 | Non-lint conventions | Pass | The second pdf-lib subclass (`CountingObjectStreamParser`) sits under the rule 19 waiver, recorded in the file and Deviations. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | A new Worker with no route, no bindings, no secrets; service binding calls carry no request fee and an idle Worker costs nothing. No new dependency, no policy file changed. |
| 6 | Deviations listed | Pass | "Memory caps" updated; "PDF analysis in its own Worker" records design, failure mapping, cost, local dev, what is not verified and the unit 3 seam. |
| 7 | `Plan:` trailers present | Pass | `a6cde02`, `9767b6b`, `d4e6fd1` all carry it. |

## V10-1 to V10-3 confirmed

Each shape rebuilt from the report's description by a probe outside the
repo, `inspectPDF` then `readPDFLayout` in a fresh Node 22 process, on
`d4e6fd1` and, for contrast, on `2260a6e` (a temporary detached
worktree, removed afterwards):

| Shape | `2260a6e` | `d4e6fd1` |
|---|---|---|
| V10-1 (a), 100 numbers at offset 0 onto 200,000 numbers | accepted, 4.8 s, 1,089 MB | refused `pdf_unprocessable`, 117 ms, 27 MB |
| V10-1 (b), nested, Flate | not re-run | refused, 133 ms, 28 MB |
| V10-1 (a) with N = 1,000 | not re-run | refused, 113 ms, 26 MB |
| 4 pointers at 100,000 numbers (should pass) | | accepted, 241 ms, 60 MB |
| V10-2, 2 MiB `bfchar` destination, two fonts | not re-run | refused, 54 ms, under 1 MB |
| V10-2, `bfrange` and 700,000 empty strings | accepted, 1.1 s, 283 MB | refused, 33 ms, 7 MB |
| One-code ToUnicode CMap (should pass) | | accepted, 88 ms, 18 MB |
| V10-3, 49 Flate object streams of 4 MiB | accepted, 3.4 s, 55 MB | refused, 629 ms, 60 MB |

The counting walk in `BoundedPDFParser` mirrors pdf-lib 1.17.1's
`PDFObjectStreamParser` (pairs read first, then one `parseObject` at
`First + offset` each, through the shared counter), so repeated and
overlapping offsets are charged as built. The CMap rewriter's 512-byte
string cap, per-range value cap, codespace charging and `copy.data`
charging match the V10-2 fix. The parser's own 16 MiB total closes
V10-3. The tests in `files-routes.test.ts` carry all five shapes.

## The pdf Worker as a boundary

Reachability: sound. `workers/pdf/wrangler.jsonc` has no route, no
custom domain, `workers_dev` and `preview_urls` false at top level and
in `env.production`, no services, vars or storage bindings. The
worker-config test checks both, and that the API binds exactly `VAULT`
and `PDF`. The API's `env.production` lists no bindings yet, as for the
vault; plan B's runbook must add `PDF` beside `VAULT`.

API bundle: confirmed clean. `wrangler deploy --dry-run` of
`workers/api` gives a 1.5 MB bundle whose source map holds pg, drizzle,
zod, hono and our `src/` only: no pdf-lib, unpdf, pdfjs or pako; the only
`src/pdf-worker/` module in it is `pdf-worker-contract.ts`. The pdf
Worker bundle (4.0 MB) holds pdf-lib, unpdf and pako. Nothing keeps it
so (V11-3).

Failure mapping: sound. `fetchAnswer` returns null on any throw
(binding throw, abort, the 60 s `AbortSignal.timeout`, a body cut off,
the 1 MiB `readBounded` cap, non-JSON); `callPDFWorker` accepts only a
200 that matches the answer schema, or a 4xx whose body is one of seven
refusal codes with a param matching a narrow regex, and maps everything
else (5xx, 3xx, 404, wrong shape) to `pdf_unprocessable` on the caller's
param, logged by code and path only. The "pdf Worker failure" test
covers throw, abort, cut-off and 503 for an upload and a create.

Nothing stored or charged on failure: confirmed by reading. Upload
(`createFile`): `preparePDF` runs before `sealAndStorePDF` and the insert.
Create: `resolveDocument` runs before pricing, sealing, the blob put and
`writeRequest`. Quote: read only. The test checks no file, request,
charge or blob after each failure.

Idempotency: confirmed by reading `runIdempotent`. Every pdf Worker
call precedes the route's `bind`, which runs inside the commit
transaction, so a pdf failure throws out of `work` with the claim
unbound and the catch deletes it (`request_id is null`); a retry with
the same key runs afresh. A pdf call near its 60 s limit can outlive the
60 s claim lease; the designed outcome holds (a retry takes the claim
over, the first attempt fails at its bind and rolls back).

Trust in the answer: not sound, V11-1 and V11-2. A compromised or
confused pdf Worker (it parses hostile input with pdf-lib and pdfjs,
which is why it is isolated) can make the API store values that do not
describe the bytes it stored, and fields the request did not ask for or
that cannot exist on the document. The page count of a new file is
necessarily trusted (only the pdf Worker parses), bounded 1 to 30 by the
schema and the `requests_page_count` check; for an attached file it is
compared with the stored count. That is acceptable and not a finding.

Egress: the pdf Worker has no bindings, but a Worker's global `fetch`
and `connect` reach the internet. Code that subverted the parser could
send the PDFs in flight in its isolate out. This is strictly better
than before (the same code ran in the API isolate, beside the database
and the vault), so it is noted, not a finding beyond V11-5.

## `scripts/run-dev.mjs`

Sound. The pdf config joins the one `wrangler dev` session as the vault
does; started here, wrangler listed `env.PDF (pfp-pdf)` beside
`env.VAULT` and reported ready on 8787 (`/v1/files` answered 401 without
a key). Skipping intake-dev until `workers/intake-dev/wrangler.jsonc`
exists fixes a real problem (its immediate exit stopped the whole stack
through the `exit` handler). The header comment still says "Ctrl-C
stops all three" and describes intake-dev as running; harmless.

## Findings

### V11-1: The API stores the pdf Worker's sha256 and byte size instead of computing them

- Severity: major
- Finding: `insertStoredFile` writes `sha256` and `byteSize` from
  `stored.inspected`, which is the pdf Worker's answer
  (`inspectedPDFSchema`: any 64 hex characters, any positive integer).
  The API already holds the exact bytes it seals and stores. A
  compromised or buggy pdf Worker can therefore record a hash and size
  that do not describe the stored original, which is the value a
  custody record and any later integrity check rely on.
- Evidence: `src/files/files-contract.ts` line 99;
  `src/pdf-worker/pdf-worker-contract.ts` line 39; `inspect-pdf.ts`
  line 331 computes them in the pdf Worker.
- Fix: compute both in the API from the bytes it stores
  (`computeSHA256Hex(bytes)`, `bytes.length`) in `preparePDF` and
  `preparePDFWithFields`, and drop them from the pdf Worker's answer (or
  refuse an answer whose values differ). Add an interceptor case to
  "pdf Worker failure" that rewrites `sha256` and checks the stored row
  carries the true hash.

### V11-2: Resolved fields from the pdf Worker are stored on schema shape alone

- Severity: major
- Finding: `fieldsAnswerSchema` checks types and counts (1 to 100
  fields, 200 tag boxes each, `page >= 1`), and the database checks
  `page >= 1`, `x, y >= 0`, `width, height > 0`. Nothing checks the
  answer against the document or the request, so a confused or
  compromised pdf Worker can make the API store and return, and unit 3
  stamp: a field on page 25 of a 3-page document, an `appended` field
  not on page `pageCount + 1` or beside other fields, rectangles at any
  coordinate (1e300 passes), `label` and `anchor_text` of any length up
  to the 1 MiB answer (the pdf Worker caps tag labels at 100, the
  answer schema does not), labels or anchors the caller never sent, and
  `rect` fields that differ from or omit the caller's rectangles. The
  create is priced and charged with those fields; a stamping failure
  would come only after the charge.
- Evidence: `src/pdf-worker/pdf-worker-contract.ts` lines 51 to 65;
  `buildFieldRows` in `src/requests/create-signature-request.ts` writes
  each field verbatim; `src/requests/requests-schema.ts` line 157.
- Fix: in the API, after the schema, check each field against what the
  API knows: `page` in 1 to `pageCount`, or exactly `pageCount + 1` for
  a single `appended` field and only when no field was requested;
  coordinates and sizes finite and at most 14,400 (the largest page ISO
  32000-1 Annex C allows); `label` at most 100 characters; for `rect`,
  exactly one field per requested rectangle, in order, with its page,
  kind and label, and its rectangle equal to the request after the same
  fit (or at least on that page and within 0.01 of it); for `anchor`,
  `anchorText` equal to one requested anchor and kind and label equal to
  that request's; `tagBoxes` empty unless `source` is `tag`. Anything
  else is `pdf_unprocessable`, logged as a pdf Worker failure. Add
  interceptor cases for a page past the count and an unrequested label.

### V11-3: Nothing keeps pdf-lib and pdfjs out of the API bundle

- Severity: minor
- Finding: the API bundle is clean today, but no dependency-cruiser
  rule forbids API code from importing `pdf-lib`, `unpdf`, `pako` or a
  `src/pdf-worker/` module other than `pdf-worker-contract.ts`. One
  convenience import (for example of `inspect-pdf.ts` from
  `files-contract.ts`) would put the parsers back in the API isolate
  with every check still green.
- Evidence: `.dependency-cruiser.cjs` has no rule naming them; the
  bundle contents above.
- Fix: add a forbidden rule: from `src/` outside `src/pdf-worker/` and
  `src/test-utils/` (and test files), no path to `pdf-lib`, `unpdf`,
  `pako`, or `src/pdf-worker/` other than `pdf-worker-contract.ts`.

### V11-4: "pdf Worker failure" covers four of the mapped forms

- Severity: minor
- Finding: the Deviations and the client claim an answer over 1 MiB, a
  200 that is not JSON or not the schema, and an unknown 4xx code map to
  `pdf_unprocessable`; the test covers throw, abort, cut-off and 503
  only. The code is right, but a change to `readBounded` or to the 200
  branch would not be caught.
- Evidence: `src/files/files-routes.test.ts` lines 60 to 79.
- Fix: add three interceptor entries: a 200 of 1 MiB plus one byte, a
  200 `{"inspected":{}}`, and a 400 `{"error":"ERR_INTERNAL","param":"file"}`.
  The V11-1 and V11-2 cases belong beside them.

### V11-5: The isolation section does not say the pdf Worker can reach the internet

- Severity: minor
- Finding: "no secrets and no bindings" reads as no egress, but a
  Worker's global `fetch` and `connect` are open. If parser code is ever
  subverted, PDFs in flight in that isolate can be sent out.
- Evidence: `workers/pdf/wrangler.jsonc`; plan Deviations, "PDF
  analysis in its own Worker", "Isolation, and what it does not give".
- Fix: state it in that Deviations entry. Optionally, at module start in
  `pdf-worker.ts`, replace `globalThis.fetch` with a function that
  throws and do not import `cloudflare:sockets`, as defence in depth
  (not a hard boundary).

## Response

All five fixed as proposed, in one commit with this Response.

- V11-1, fixed. The pdf Worker's answer carries only `pageCount`
  (`inspectedPDFSchema`); `inspect-pdf.ts` no longer hashes. The API
  computes `sha256` and `byteSize` from the bytes it seals and stores, in
  `describePDF`, called by `preparePDF` and `preparePDFWithFields`
  (`src/files/files-contract.ts`). "pdf Worker answers" in
  `files-routes.test.ts` rewrites the answer to carry `sha256` of all
  `f` and `byteSize` 1 for an upload and an inline create, and checks
  both stored rows carry the true hash and size.
- V11-2, fixed in `pdf-worker-contract.ts`. The answer schema now bounds
  `x` and `y` to 0 to 14,400, `width` and `height` above 0 and at most
  14,400 (fields and tag boxes), `label` to 100 characters and
  `anchorText` to 200; then `checkFieldsAnswer` requires: no tag boxes
  except on `tag` fields; an `appended` field only alone, with nothing
  requested, on page `pageCount + 1`, with no label or anchor text;
  every other field on a page from 1 to `pageCount`; exactly one `rect`
  field per requested rectangle, in request order, with its page, kind
  and label and no anchor text; each `anchor` field's `anchorText`, kind
  and label equal to one requested anchor's; `tag` fields with no anchor
  text. Anything else is `pdf_unprocessable` on the caller's param,
  logged as a pdf Worker failure. One deviation from "within 0.01": the
  tolerance is 0.02 points, because the pdf Worker's fit may move a
  rectangle by up to its 0.01 edge tolerance and then rounds to 0.01, so
  a valid request can come back 0.015 away. "pdf Worker answers" has 14
  interceptor cases, one per rule (page past the count, appended page not
  after the last, appended with fields requested, appended beside another
  field, a coordinate past 14,400, a label over 100 characters, a rect
  moved, left out, out of order or with an unrequested label, an anchor's
  text, kind or label not requested, tag boxes on a rect); each is
  `pdf_unprocessable` with no file, request, charge or blob, and the same
  request with its answer untouched is accepted. With the checks and new
  schema bounds removed, all 14 were accepted (checked, then restored).
  A real page wider than 14,400 points (outside ISO 32000-1) now gives
  `pdf_unprocessable` when a field lies past 14,400; that is intended.
- V11-3, fixed. `.dependency-cruiser.cjs` adds
  `pdf-parsers-only-in-pdf-worker` (no module in `src/` outside
  `src/pdf-worker/`, `src/test-utils/` and tests imports pdf-lib,
  `@pdf-lib/*`, unpdf, pdfjs-dist, pako or a `src/pdf-worker/` module
  other than `pdf-worker-contract.ts`) and `pdf-worker-contract-stays-api-code`
  (the contract itself imports none of them). Proven with temporary
  imports of `inspect-pdf.ts`, pdf-lib, pako and unpdf in
  `files-contract.ts` and of pdf-lib and `read-pdf-layout.ts` in the
  contract: all six reported, then removed.
- V11-4, fixed. "pdf Worker failure" adds a 200 that is a true answer
  padded to 1 MiB plus one byte (accepted when the cap is raised to
  2 MiB, checked), a 200 `{"inspected":{}}` and a 400
  `{"error":"ERR_INTERNAL","param":"file"}`, each for an upload and a
  create.
- V11-5, fixed. The plan's Deviations entry, "Isolation, and what it
  does not give", now says the pdf Worker's global `fetch` and `connect`
  reach the internet. `src/pdf-worker/disable-egress.ts`, imported first
  in `pdf-worker.ts`, replaces `globalThis.fetch` with a function that
  throws, before pdf-lib or pdfjs load; a dependency-cruiser rule,
  `pdf-worker-sends-nothing`, forbids `src/pdf-worker/` from importing
  `cloudflare:sockets` (proven with a temporary import). The plan calls
  both defence in depth, not a boundary. `pdf-worker.test.ts` loads the
  entry module, checks `fetch` throws and that `/inspect` still answers;
  it fails without the import (checked).

The plan's Deviations entry also records the trust rules, the new
dependency-cruiser rules and the new test cases.

Runs after the fixes: `pnpm typecheck` exit 0, `pnpm lint` exit 0
(dependency-cruiser 173 modules), `pnpm test` 28 files and 212 tests
pass, `pnpm test:concurrency` 3 files and 3 tests pass.
