# Verification 21: Plan 0002 paperfulpost exec A (streaming upload and incremental stamping)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Revision: streaming upload and incremental stamping" |
| Commits | `be55af1..4d58044` (`claude/streaming-pdf`, PR 9) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FAIL (0 blockers, 5 majors, 5 minors) |

Scope, as briefed: `git diff origin/main...claude/streaming-pdf`, security
first. The survey (`/survey`) is a second PDF parser over caller bytes, and
the signer now receives the caller's original bytes with our tail after
them, so the main question was whether a file the survey calls clean can
reach a viewer with active content, with pages other than the skeleton
shows, or exhaust our Workers. verify-05 to verify-12 were read for the
attacks found against the full rewrite (tokenizer splits, shadowed object
numbers, object streams, CMaps, font tables).

## Runs

On `4d58044` in a clean worktree, after `pnpm install --frozen-lockfile`:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 (ESLint, dependency-cruiser, codes, em-dash, copy, glossary, Knip) |
| `pnpm test` | exit 0, 40 files, 284 tests, 41.7 s |
| `pnpm test:concurrency` | exit 0, 4 files, 4 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 5 `@critical` tests |

Every probe below was a throwaway file (`src/pdf-worker/zz-*.test.ts`,
`src/files/zz-*.test.ts`, a copy of the measurement script, and a
separate wrangler session under `/tmp`), removed after use; `git status`
was clean before this file was written. Viewers: pdf.js through `unpdf`
(text content and operator lists), PDFium through `pypdfium2` 5.14 (the
engine Chromium's viewer uses; page text, rotation, JavaScript action
count, rendering), and poppler `pdftoppm`/`pdftotext`/`pdfinfo`. "Stamp
pixels" counts dark pixels in the bottom-right 150 x 80 pt of the rendered
caller page, where the page code and counter are drawn; the control file
has about 500.

## Survey and tail probes

Each file was surveyed through `createPDFApp()` in 997-byte chunks, then
stamped with `/skeleton/stamp`, and the original plus tail opened in all
three viewers.

| Probe | Survey | pdf.js | PDFium | poppler |
|---|---|---|---|---|
| Control: one page, Helvetica text | incremental | caller text and stamp | stamp pixels 512 | 512 |
| Page content stream with `/Subtype /Image` in its dictionary, content `Q Q Q 1 0 0 1 4000 4000 cm` then text (V21-1) | incremental | no text on the page; stamp drawn off the page | stamp pixels 0, caller text pixels 0 | 0 |
| Same content without `/Subtype /Image` | incremental, guards S = 3 | stamp in place | 447 | in place |
| Original xref table `1 N` whose first entry is free (V21-2) | incremental | page 2 has 0 operators: `Bad (uncompressed) XRef entry: 5R` | normal | normal after "Couldn't find trailer dictionary" (rebuilt) |
| As above, plus `5 0 obj` (the content stream number) written inside an unfiltered image's data | incremental | 0 operators | normal | renders the hidden object: stamp pixels 0, page blank |
| As above, plus a gen 1 catalog with `/OpenAction` and `/Names /JavaScript` inside image data | incremental | 0 operators | `FPDFDoc_GetJavaScriptActionCount` 0 | `pdfinfo -js`: JavaScript no; the catalog is read before the rebuild |
| Free-form xref entries (`9 0 n`, not 20 bytes) with the same hidden catalog | incremental | normal | 0 JavaScript actions, 3 pages | normal |
| No xref at all, hidden gen 1 catalog in image data (PDFium only) | n/a | n/a | 0 JavaScript actions, 1 page: PDFium's rebuild skips stream data by `/Length` | n/a |
| `/Rotate 135` on the page (V21-7) | incremental | page shown at 0 degrees | `get_rotation()` 90 | 0 |
| Inline image whose data contains ` EI Q ` after `q 1 0 0 1 4000 4000 cm` | incremental | stamp in place | stamp pixels 444 | 453 |

No probe reached a viewer with JavaScript, an action, an attachment or
XFA: names are checked in every top-level dictionary and object stream,
and PDFium (Chromium) does not read objects out of stream data even when
it rebuilds. But two survey-accepted files draw something other than the
skeleton in real viewers (V21-1, V21-2), and in poppler the bytes the
survey skipped become live page content after a rebuild. The catalog
override under every root number held in every probe.

## Resource probes

The survey alone, in Node 22 on this container, through the contract
client. CPU is wall time of a synchronous loop; memory is the peak RSS of
the vitest fork tree above a 420 MB control, and whether the run survives
`--max-old-space-size`.

| Input | Size | Verdict | Time | Memory |
|---|---|---|---|---|
| xref stream `/W [0 0 0] /Index [0 50000000]` (V21-3) | 249 bytes | rewrite (`broken_structure`, after the work) | 7.8 s | +1.27 GB; out of heap at 128 and 256 MB |
| xref stream `/W [1 0 0]`, 16 MB of zero rows, Flate | 16.5 KB | rewrite | 14.6 s | +1.9 GB; out of heap at 128 and 256 MB |
| Three 8 MiB kept content streams, 64 KB chunks (V21-4) | 25 MB | rewrite | 0.64 s | |
| Same, 4 KB chunks | 25 MB | rewrite | 5.9 s | |
| Same, 1 KB chunks | 25 MB | rewrite | 15.4 s | |
| At the survey caps: 4 x 8 MiB kept streams, 15 x 1 MiB strings, one valid page | 49 MB | incremental | 1.2 to 1.5 s | fits a 128 MB heap |
| 15 dictionaries of about 1 MiB of numbers, 1 KB chunks | 12 MB | rewrite | 0.5 s | |
| One 300 KB run of digits (V21-8) | 300 KB | `ERR_PDF_UNPROCESSABLE` from a thrown `RangeError` | 30 ms | |

The pdf Worker's limit is `cpu_ms: 30000` (`workers/pdf/wrangler.jsonc:19`)
and 128 MB.

## Upload pipeline probes

Raw multipart bodies sent to `POST /v1/files` through the test app (memory
blob store), counting stored objects and file rows after each:

| Body | Status | Objects left | File rows |
|---|---|---|---|
| File, then a second file part | 400 | +2 | 0 |
| File, then a field, body ends with no closing boundary | 400 | +2 | 0 |
| File, then a 300 KB field | 400 | +2 | 0 |
| File, then a part with no content-disposition | 400 | +2 | 0 |
| Valid | 201 | +2 (original, skeleton) | 1 |
| Idempotency-Key first use | 201 | +2 | 1 |
| Same key, same body (replay) | 201, same file | +0 | 0 |
| Same key, other body | 409 `idempotency_key_reused` | +0 | 0 |
| 101 MB file part, no content-length | 400 `file_too_large` | +0 | 0 |

The first four are V21-5. Replays, reused keys, the size cap mid-stream
and a schema refusal (the branch's own test) all clean up.

## Download memory: diagnosis

The branch's numbers were reproduced with a copy of
`scripts/measure-pdf-memory.mjs` that also splits RSS by wrangler session
and downloads each request three times:

| Step | api, vault, pdf session (peak / kept MB) | files session (peak / kept MB) |
|---|---|---|
| 20 MB upload | +117 / +117 | 0 |
| 20 MB download, then again, then again | 0 | +51, +29, +4 |
| 100 MB upload | +12 / +1 | 0 |
| 100 MB download, then again, then again | 0 | +97, +39, +4 |

All download growth is in the files session's workerd, and it stops
growing on repeats: it is a high-water mark the process keeps, not memory
held per download. That process runs the files Worker, its own vault copy
and the local R2 simulator. To separate them, a two-Worker wrangler
session (`/tmp`, not committed) served 100 and 200 MB in four ways:

| Path | 100 MB | again | 200 MB |
|---|---|---|---|
| Generated stream returned by a Worker | +4 MB | | |
| Generated stream through a service binding and an AES-GCM `TransformStream` (the vault's shape) | +65 MB (first large run) | +0 | +7 MB |
| Local R2 `get(key).body` returned directly, no code of ours | +54 MB | +8 to +14 | +162 MB, then +27 |
| Local R2 through the binding and the AES transform | +38 MB | +7 | +23 MB (after R2 was warm) |

So the growth that scales with the file comes from local R2's `get`
(miniflare's simulator inside workerd): 54 MB at 100 MB and 162 MB at 200
MB with nothing of ours on the path, while the service binding and the
AES transform are flat across sizes after their first run. The files
Worker's own code holds at most a chunk (`concatStreams`,
`src/files/create-files-app.ts:64`, pulls one read at a time). In
production R2 is a remote service whose `get` body streams from the
network and the simulator does not exist, so this growth would not happen
there; the 128 MB limit applies to the isolate, which these numbers do not
measure. The upload's 26 MB overshoot is the same kind of high-water mark
in the api session: the first large upload grows it 117 MB, the 100 MB
upload after it adds 12 MB; it includes local R2's multipart writes, the
kept copy of up to 15 MB (`src/files/files-contract.ts:242`) and one 8 MiB
part buffer. Open question III's default (measure on a deployed preview)
is sound; see V21-10 for the measurement itself.

## Mutations

Each applied alone, the named test files run, then reverted with `git
checkout`.

| # | Mutation | Result |
|---|---|---|
| M1 | Active-name check a no-op (`survey-pdf-stream.ts:37`) | fails: 3 tests |
| M2 | Object streams read without the name check (`survey-pdf.ts:352`) | fails: "active content anywhere ... in an object stream" |
| M3 | No surplus `q` in the tail (`stamp-incremental.ts:75`) | fails: both unbalanced-content tests |
| M4 | Closing `Q` written once instead of open + 1 (`stamp-incremental.ts:76`) | survives (V21-6); a `q cm q` page then puts the counter at `3 0 0 3 369 116` |
| M5 | Catalog written under the first root only (`stamp-incremental.ts:264`) | survives |
| M6 | `checkShadows` removed (`survey-xref-view.ts:304`) | survives |
| M7 | Indirect `/Length` check removed | fails |
| M8 | Hybrid check removed | fails |
| M9 | `startxref` window check removed (`survey-xref-view.ts:169`) | survives |
| M10 | Row-to-object check removed (`survey-xref-view.ts:254`) | survives (the shadow check still refuses the moved offset) |
| M11 | External stream data check removed | fails |
| M12 | Object stream container check removed (`survey-xref-view.ts:266`) | survives |
| A1 | API byte cap removed (`files-contract.ts:240`) | survives (the survey's own cap still refuses) |
| A2 | `runWithUpload` cleanup removed | fails: idempotency lease test |
| A3 | Skeleton dropped from `request_delete_data` | fails: 2 delete_data tests |
| A4 | Incremental download serves the tail alone | fails: 2 signer route tests |
| A5 | Upload buffered whole before the fan-out | fails: the 40 MB streaming alarm |
| A6 | Fan-out replaced by `tee()` | fails: the 40 MB streaming alarm |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass, with gaps | All listed tests exist. Gaps: V21-6. |
| 2 | Security and privacy controls implemented | Fail | V21-1 and V21-2 let what the viewer draws differ from what was analyzed; V21-3 and V21-4 exhaust the pdf Worker; V21-5 leaves sealed caller documents with no row. |
| 3 | Migration, rollback, generator changes | Pass, with a merge note | `0006_streaming_pdf` with its down file; the check constraint ties `incremental` to a file. `generateFile` sets a skeleton key on about half the documents and `generateRequestIncremental` exists, in the same commit. PR 8 (`claude/unit-5p-prototype`) adds `drizzle/0006_prototype_loop.sql` with journal idx 6: whichever merges second must be renumbered to 0007 (SQL, down file, snapshot with `prevId` of the other's 0006, journal entry). |
| 4 | Non-lint conventions | Pass | Plain functions and closures; comments say why; no em-dashes. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass, with V21-5 | No new processor or dependency. R2 multipart uploads are aborted on failure (`blobs-contract.ts`, `putMultipart`). Orphans from V21-5 cost storage while idle. |
| 6 | Deviations listed | Pass | See "Deviations" below. |
| 7 | `Plan:` trailers present | Pass | `be55af1`, `a0766ba`, `b70d20e`, `4d58044`. |

## Deviations

- Pipeline in `files-contract.ts`, the survey not resolving fields, the
  300 s survey wall time, the hardening list and measuring through the
  public API: sound and recorded.
- Storing before the Idempotency-Key check: sound, and the probe confirms
  replays and reused keys remove what was stored. The cleanup claim for
  "a multipart body whose fields are refused after the file" holds only
  for schema refusals (V21-5).
- Two former font-bomb cases now accepted on the incremental path (70 MB
  of zeros in a `/FontFile2`, nested zlib starts): accepted as reasoned.
  The inflate guard protected our pdfjs, which no longer reads font
  programs on this path (the survey skips them and the skeleton drops
  them, so the cost to our Workers is a pass over the bytes); the signer's
  viewer inflating a font is the same exposure as any font the full
  rewrite copied by allowlist. The claim that every inspectPDF cap
  applies to everything the viewer reads is false only through V21-1.
- Memory targets: upload and download are recorded as missing their
  targets locally; the diagnosis above shows the scaling part is the local
  R2 simulator, so the recorded open question III is the right place, with
  the measurement change in V21-10.

## Findings

### V21-1: A page content stream marked `/Subtype /Image` is stubbed in the skeleton, so the stamp guard and all analysis see an empty page

- Severity: major
- Finding: the survey drops the data of any stream whose dictionary says
  `/Subtype /Image` (`src/pdf-worker/survey-pdf-stream.ts:30`, `:151-157`),
  and the skeleton writes the 1 x 1 image stub for any such stream it is
  asked for (`src/pdf-worker/build-skeleton.ts:189-191`), including one
  that a page lists in `/Contents` (`build-skeleton.ts:245-254` only checks
  that each entry is a stream). Viewers ignore `/Subtype` on a content
  stream and draw it. So the q/Q count (`count-content-guards.ts`), the
  corner choice, field resolution and every inspectPDF content cap run on
  an empty page, while the signer's viewer runs the caller's real content
  between our guards.
- Evidence: one page whose content stream dictionary adds `/Subtype /Image
  /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8`, content
  `Q Q Q 1 0 0 1 4000 4000 cm` and a line of text: surveyed incremental,
  guards S = 0, O = 0. In the stamped file the caller's surplus `Q` pops
  our `q`, its `cm` stays in force, and the stamp form is drawn 4,000 pt
  off the page: stamp pixels 0 in PDFium and in poppler (control 512), no
  stamp text on the page in pdf.js. The same content without the key gets
  S = 3 and a correctly placed stamp. The caller can therefore deliver a
  page with no page code, or draw a code of its own, and can put content
  past every content cap in front of the signer.
- Fix: in `readContents` (`build-skeleton.ts:245`), refuse
  (`broken_structure`) any content stream whose dictionary has `/Subtype`,
  `/Type`, `/Length1` to `/Length3` or any other key that makes the survey
  drop its data, or more simply have `writeQueued` stub an image only when
  the reference came from a `/XObject` resource map, and send any other
  dropped stream the skeleton needs to `too_complex`. Add the case to
  `stamp-incremental.test.ts` beside the unbalanced pages.

### V21-2: An xref table that starts at 1 with a free first entry is read one way by the survey and another by pdf.js and poppler

- Severity: major
- Finding: `readTableRows` (`src/pdf-worker/survey-pdf-stream.ts:220-236`)
  numbers rows from the subsection header as written. pdf.js and poppler
  both apply a known repair: a subsection `1 N` whose first entry is free
  is renumbered from 0. Every in-use entry of such a table then points one
  object off. The survey's checks pass (each row matches the object it
  names under the survey's numbering), so the file is incremental. Our
  tail does not cover the caller's content and resources, so viewers
  resolve those through the shifted table.
- Evidence: a one-page file with objects 2 to 6 and `xref\n1 6\n0000000000
  65535 f ...`: surveyed incremental. pdf.js: the caller page has 0
  operators (`Bad (uncompressed) XRef entry: 5R`), so a Firefox signer
  sees a blank page with no stamp. poppler: rebuilds the table, and with
  `5 0 obj` (the content stream's number) written inside an unfiltered
  image's data, which the survey skips unread, it draws that hidden object
  as the page content (stamp pixels 0). PDFium does not shift and renders
  correctly. No active content was reachable: poppler reads the catalog
  before it rebuilds, and the old catalog is ours.
- Fix: in `readTableRows`, treat a subsection that starts at 1 with a free
  first entry as `broken_structure` (the full rewrite then serializes a
  clean table), and add it to the survey's damaged-structure test. More
  generally, the survey should refuse any table quirk a major viewer
  repairs: entries that are not 20 bytes are read by PDFium only through
  its own repair path, which today happens to agree.

### V21-3: Cross-reference stream rows are not capped, so a 249-byte upload costs seconds and gigabytes

- Severity: major
- Finding: `readXrefStream` (`src/pdf-worker/survey-xref-view.ts:140-155`)
  loops over every `/Index` count (or `/Size`) and adds a row object to a
  `Map` per entry. `readWidths` (`:133-138`) accepts `/W [0 0 0]`, so a
  row needs no bytes and `readStreamRow`'s bound (`:128`) never trips; with
  `/W [1 0 0]` the 16 MB decoded cap allows 16 million rows. The xref
  table path caps rows at 500,000 (`survey-pdf-stream.ts:227`); the stream
  path has no cap, and every section in the `/Prev` chain (32) is read.
- Evidence: a 249-byte file, `/W [0 0 0] /Index [0 50000000]`: 7.8 s and
  +1.27 GB RSS before the `Map` hits its size limit and the error becomes
  `broken_structure`; a 16.5 KB file, `/W [1 0 0]` over 16 MB of Flate
  zeros: 14.6 s and +1.9 GB. Both run out of heap at 128 and 256 MB. Each
  upload of either kills the pdf Worker's isolate.
- Fix: refuse (`too_complex`) a cross-reference stream whose total row
  count exceeds `SURVEY_CAPS.objects`, before the loop; refuse a `/W`
  whose widths sum to 0; and count rows across all sections against the
  same cap. Add the 249-byte file to the survey test.

### V21-4: The survey's byte queue copies its whole window on every chunk, so small chunks make kept streams quadratic

- Severity: major
- Finding: `pull` (`src/pdf-worker/read-byte-queue.ts:60-71`) joins the
  unread window with each new chunk, and `take` (`:128-133`) fills a kept
  stream (up to 8 MiB, 32 MiB in all) through it. Copy work is about the
  kept size squared over the chunk size. Chunk sizes come from the
  caller: the multipart reader passes chunks on as they arrive
  (`src/server/read-upload-stream.ts:84-107`), and a URL upload's chunks
  are whatever the caller's server flushes.
- Evidence: 25 MB with three 8 MiB content streams costs 0.64 s at 64 KB
  chunks, 5.9 s at 4 KB and 15.4 s at 1 KB; at the 32 MiB kept cap and
  512-byte chunks this passes the pdf Worker's 30 s CPU limit, on a file
  well under 100 MB.
- Fix: keep received chunks in a list and copy only when an item needs
  contiguous bytes, or let `take` copy straight into a preallocated buffer
  of the stream's length; alternatively rechunk the upload to at least 64
  KB before the fan-out. Add a survey test that feeds one 8 MiB kept
  stream in 1 KB chunks under a time budget.

### V21-5: A multipart body refused after its file part leaves the sealed original and skeleton stored, with no row

- Severity: major
- Finding: `readMultipartStream` (`src/server/read-upload-stream.ts:147-164`)
  calls `receiveFile`, which seals and stores the upload, and then keeps
  reading the body. Any framing error after that (a second file part,
  no closing boundary, a field past 256 KB, a part without
  content-disposition) throws out of `readMultipartStream`, and
  `readUploadBody` (`src/server/read-upload-body.ts:103-112`) discards the
  upload only when the schema check fails. The plan says "A multipart body
  whose fields are refused after the file removes them too."
- Evidence: each of those four bodies answers 400 and leaves two objects
  (sealed original and skeleton) in the blob store with no `files` row
  (probe above). Nothing deletes them: `delete_data` finds objects through
  rows. They are a caller's document, sealed under a key that is stored
  only in the wrapped form we never kept, so unreadable, but still retained
  personal data and idle storage cost.
- Fix: in `readMultipartStream`, wrap the loop after a file part was
  received so any error calls a discard handler, or have it return the
  received value through a `finally` that `readUploadBody` uses to call
  `discardFile` on every error. Add the four bodies to the "checks fields
  sent after the file" test with `app.blobs.objects.size` asserted 0.

### V21-6: Guard and structure checks that no test pins

- Severity: minor
- Finding: mutations M4, M5, M6, M9, M10, M12 and A1 survive. M4 is the
  closing count: the unbalanced test's page (`stamp-incremental.test.ts:88`)
  is `q q cm`, which one `Q` already undoes; a `q cm q` page under M4 puts
  the counter at `3 0 0 3 369 116`. M6 is verify-08's shadowed-object
  class (V8-2), the reason the check exists. A1 is defended only by the
  survey's own cap.
- Fix: add a `q skew q` page to the unbalanced test; a file with two
  revisions whose trailers name different roots, checked to show only our
  pages in pdf.js; and survey cases for an appended shadow object, a
  `startxref` far from the end, and a type 2 row naming the wrong
  container. One assertion each in the existing tests is enough.

### V21-7: `/Rotate` that is not a multiple of 90 is written raw into the override, and PDFium turns the page

- Severity: minor
- Finding: the skeleton keeps the raw value (`build-skeleton.ts:76-78`)
  and the tail writes it back (`stamp-incremental.ts:89`), while analysis
  reads it as pdfjs does (`page-frame.ts:52`: not a multiple of 90 counts
  as 0). PDFium computes `(rotate / 90) % 4`.
- Evidence: `/Rotate 135`: pdf.js shows the page at 0 degrees, PDFium's
  `get_rotation()` is 90 for the caller page, so a Chromium signer sees
  the page and its stamp turned a quarter.
- Fix: write the normalized rotation (the frame's `rotate`) in the
  override, or send any other value to the rewrite.

### V21-8: A long run of digits throws a `RangeError` in the survey

- Severity: minor
- Finding: `readWord` builds its string with `String.fromCharCode(...bytes)`
  (`src/pdf-worker/read-pdf-object.ts:77`); a run of a few hundred
  thousand digits (allowed up to the 1 MiB object cap) overflows the
  argument limit. The error is not a survey sentinel, so the pdf Worker
  fails and the API answers `pdf_unprocessable` instead of a rewrite
  verdict.
- Fix: cap a word at 64 bytes (`too_complex` past it) or decode with
  `TextDecoder('latin1')`.

### V21-9: Migration 0006 collides with PR 8's

- Severity: minor
- Finding: this branch adds `drizzle/0006_streaming_pdf.sql` (journal idx
  6); PR 8 adds `drizzle/0006_prototype_loop.sql`, also idx 6.
- Fix: at merge, renumber the second to land as 0007: SQL file, down
  file, `meta/0007_snapshot.json` regenerated with `prevId` of the other
  0006, and its journal entry.

### V21-10: The memory measurement cannot tell our Workers from the local R2 simulator

- Severity: minor
- Finding: `scripts/measure-pdf-memory.mjs` sums the RSS of every workerd
  process, which includes miniflare's R2 simulator; the diagnosis above
  shows that this is where the download's size-proportional growth comes
  from, and that it is a kept high-water mark, not per-request memory.
  The plan's reading names R2 and the service binding as suspects; the
  binding is flat.
- Fix: record the diagnosis in the plan's Measured paragraph; for the
  deployed preview, measure the files and pdf Workers' isolates (Workers
  observability or `performance.memory` style counters through a debug
  route that is not deployed), and repeat each step twice so a first-run
  high-water mark is not read as growth.

## Verdict

FAIL: five majors. No probe got active content to a viewer, the catalog
override held everywhere, the API computes hash and size itself, signed
links, revocation and `delete_data` are unchanged or extended correctly,
and the streaming alarm catches buffering. But a survey-accepted file can
make the signer's viewer draw content the analysis never saw (V21-1,
V21-2), two kinds of small upload exhaust the pdf Worker (V21-3, V21-4),
and refused multipart bodies leave stored documents behind (V21-5).

## Response

Fixes on `claude/streaming-pdf`, 2026-12-16. Each new test was run with
its fix reverted (a scripted revert of the one change, the named test
run, then restored) and failed; every row below says which assertion
went red.

| Finding | Fix | Test (red without the fix) |
|---|---|---|
| V21-1 | `build-skeleton.ts`: a stream's role comes from the reference that reaches it. Roles `xobject_map` and `xobject` follow `/Resources /XObject`; only a stream reached as an XObject whose `/Subtype` is `/Image` is stubbed. Any other stream the skeleton writes (page content, forms, Type3 glyphs) needs the data the survey kept, else `too_complex`. One object reached both as an XObject and any other way is refused (`too_complex`), so an image cannot also serve as content. | `survey-pdf-stream.test.ts`, "sends a page whose content stream says it is an image, or an image also used as content, to the rewrite": the verifier's `Q Q Q ... 4000 4000 cm` page with `/Subtype /Image`, and an image named in `/XObject` and in `/Contents`. Reverting the role check makes the first incremental; reverting the conflict check makes the second incremental. |
| V21-2 | `survey-pdf-stream.ts`: a table row must be exactly 20 bytes (`\d{10} \d{5} [fn]` and ` \r`, ` \n` or `\r\n`); a subsection header ends at its line; a subsection `1 N` whose first row is free (pdf.js and poppler renumber it, PDFium does not), object 0 in use, or a number listed twice in one table is `broken_structure`. Overlapping `/Index` ranges in an xref stream are refused too. | "sends xref tables viewers repair, shadowed, misnumbered and misplaced objects to the rewrite": `fromOneFreeFirst` (objects 2 to 6, table `1 6`), `freeForm` (`9 0 n` rows), `duplicate`; controls `controlFromTwo` (table `2 5`, accepted) and `controlObjectStream`. Each revert turns its case incremental. |
| V21-3 | `survey-xref-view.ts`: `/W` with a zero second width (so `[0 0 0]` and `[1 0 0]`) is `broken_structure`; an odd `/Index` is refused; rows of every section in the chain (tables and streams) count against `SURVEY_CAPS.objects` before any data is inflated, and the inflate is capped at the rows' size. `survey-pdf-stream.ts`: table rows count against the same cap across the pass. | "surveys degenerate xref streams, a long digit run and an 8 MiB kept stream in 512-byte chunks quickly and in little memory": the 249-byte `/W [0 0 0] /Index [0 50000000]` file (asserted under 250 bytes), the 16.5 KB `/W [1 0 0]` file over 16 MB of Flate zeros, and `/W [1 1 0]` over the same zeros (row cap alone: `too_complex`). All five inputs together must finish in 2 s and grow RSS under 256 MB. Reverting the width check changes the first two verdicts; reverting the row cap changes the third. |
| V21-4 | `read-byte-queue.ts` rewritten: received chunks stay in a list; a cursor reads the first chunk as it is, and an item that runs past it gets twice as many bytes joined (so each retry costs at most what was read before it); `take` copies straight into a buffer of the stream's length; `readUntil` joins at most twice a marker's length across a chunk edge. `read-upload-stream.ts`: fields append into a buffer with room to grow, and `readUntil` resumes its search where the last one stopped. | The same survey test feeds an 8 MiB kept stream in 512-byte chunks: 10.7 s with the old queue, so the 2 s budget fails. `files-routes.test.ts`, "reads a 200 KB field sent a byte at a time quickly": 0.3 s now, 3.1 s with the old appends; budget 1.5 s. |
| V21-5 | `readMultipartStream` takes `discardFile` and calls it for any error after the file part was received (second file, missing closing boundary, oversize field, bad part headers, and anything else in the loop); `readUploadBody` passes it. | "removes the stored upload when the body after the file part is refused": the four bodies from the probe, each 400 with `app.blobs.objects.size` 0 and no file row. |
| V21-6 | Tests only. | M4: a `q skew q` page in "draws the stamp in the same place on a page whose content leaves q or Q unbalanced" (red under M4). M5: "writes the catalog under every root a trailer names" (a second revision with a new root; pdf-lib, which reads every object in order, must find our catalog under both numbers). M6: `shadow` (an unnamed `4 0 obj` before the table). M9: `farStartxref` (2,000 bytes of comment after `%%EOF`). M10: `wrongGeneration` (`4 1 obj` under a row of generation 0). M12: `wrongContainer` (an xref stream whose type 2 row for 6 names an object stream holding 7). A1: "refuses an upload past 100 MB by its own count, whatever the pdf Worker reads" (a pdf Worker stand-in that reads everything and answers 503: `file_too_large` only through the API's count). Each mutation now fails its test. |
| V21-7 | `build-skeleton.ts`: `/Rotate` that is not an integer multiple of 90 is `broken_structure` (rewrite), since PDFium and pdf.js disagree on it; multiples are normalized to 0, 90, 180 or 270, which the page map and the tail's override carry. | `stamp-incremental.test.ts`, "sends a page rotated by other than a multiple of 90 to the rewrite and writes others as 0 to 270": `/Rotate 135` is a rewrite, `/Rotate -450` is written `/Rotate 270`. |
| V21-8 | `readWord` refuses a run past 255 bytes as malformed before it builds a string. | The degenerate-input survey test includes a 300,000-digit run: `broken_structure`, where the revert throws `pdf_unprocessable`. |
| V21-9 | Renamed to `drizzle/0007_streaming_pdf.sql` and `drizzle/down/0007_streaming_pdf.down.sql`; `meta/0007_snapshot.json` now has `prevId` of PR 8's 0006 snapshot (`982d3540-...`) and holds that snapshot plus this migration's two columns and check; the journal entry is idx 7. `apply-database.test.ts` also rolls 0007 back. origin/main had not moved (`64a2013`), so no merge was needed. A local database that applied the old tag needs its `__migrations` row renamed; the shared local one was. | `apply-database.test.ts` passes with the 0007 rollback. |
| V21-10 | `scripts/measure-pdf-memory.mjs` splits RSS and CPU by wrangler session (by the `workers/<name>/wrangler.jsonc` on a workerd's ancestors) and repeats each step (uploads and creates twice, downloads three times). The plan's Execution section records the diagnosis above (the size-scaling growth is local R2's `get`), the new numbers, and the deployed-preview measurement as the follow-up. | Not a test: one run, recorded in the plan. |

**Runs after the fixes** (commit after `8c2974b`):

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 40 files, 292 tests (8 new) |
| `pnpm test:concurrency` | exit 0, 4 files, 4 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 5 `@critical` tests |
| `pnpm measure:pdf` | create at 100 MB: +1 and +2 MB, 0.28 and 0.43 s CPU; upload at 100 MB: +0 and +13 MB per run, peak +224 MB; download at 100 MB: +108, +17, +29 MB per run, all in the files session (see the plan) |

**Left open.** The upload and download peaks are still over the plan's
local targets; the diagnosis attributes the download's size-scaling
part to the local R2 simulator, and open question III (measure on a
deployed preview) stands. Nothing else is unfixed.
