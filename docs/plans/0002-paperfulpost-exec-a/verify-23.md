# Verification 23: Plan 0002 paperfulpost exec A (verify-21 fixes, after merging unit 5p)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Revision: streaming upload and incremental stamping" |
| Commits | `1f80a41` (fixes for V21-1 to V21-10), `95e7167` (merge of `origin/main` at `2ab6fa5`, unit 5p) on `claude/streaming-pdf`, PR 9 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write `1f80a41`; did write the merge) |
| Date | 2026-12-16 |
| Verdict | FAIL (0 blockers, 2 majors, 3 minors) |

Scope, as briefed: a narrow re-verification of verify-21's ten findings
against `1f80a41`, each fix reverted to see its test go red, a check that
no fix adds a defect, a re-run of verify-21's bypass families against the
new survey rules, and a review of the merge with unit 5p.

## Runs

On `95e7167` (the merge), after `pnpm install --frozen-lockfile`:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 (ESLint, dependency-cruiser, codes, em-dash, copy, glossary, Knip) |
| `pnpm test` | exit 0, 46 files, 336 tests |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 6 `@critical` tests, including the full prototype loop |
| `pnpm db:generate` | "No schema changes, nothing to migrate" |

Probes were throwaway files (`src/pdf-worker/zz-*.test.ts`, scripts under
`/tmp`), removed after use; every mutation was restored with `git
checkout`, and `git status` was clean before this file was written.
Viewers: pdf.js 6.5.438 (through `unpdf` and `@napi-rs/canvas`), PDFium
through `pypdfium2`, and poppler `pdftoppm`/`pdftotext`. Pixel counts are
dark pixels at 72 dpi on the caller's page (page 2 of the stamped file):
"glyph" is the 100 x 100 pt square at (100, 400) the probes draw, "stamp"
the bottom-right 150 x 80 pt where the page code is drawn (about 450 to
520 when present).

## Merge review (job 1)

| Area | Result |
|---|---|
| Migrations | Journal is 0000 to 0007 in order: `0006_prototype_loop` (5p), then `0007_streaming_pdf`. Snapshot chain 0005 `0a83dd6c` <- 0006 `982d3540` <- 0007 `5b4c05e2`; `drizzle-kit generate` finds no drift. `apply-database.test.ts` rolls back 0007 then 0006. The local `paperfulpost` database already had both tags in `__migrations` with the matching columns (`stamped_layout`, `letter_object_key`, `intakes`), so no local fix was needed. |
| Generators | `generator-validity.test.ts` covers both units: `generateRequestIncremental` (with a spare document file) and `generateRequestInMail`, `generateIntake`, `generateClosedIntake`, `generateIntakePage` (with an intake parent). |
| `request_delete_data` | Returns the files' objects, the skeleton, the stamped object, the letter and every discarded intake's scans; `request_object_removed` clears `skeleton_object_key` and `letter_object_key`. |
| Document kinds | `DOCUMENT_KINDS` holds both `skeleton` and `intake_scan`. |
| pdf Worker | Routes `/survey`, `/skeleton/fields`, `/skeleton/stamp`, `/scan/inspect`, `/scan/result`; the contract's `buildScanResult` uses the binary answer reader with the PDF type and the 40 MB result cap. |
| Fake mail | For an incremental request the stamped object is only the tail, so the letter is now the file's original followed by the tail (`readOriginalFile`, `create-signature-request.ts`), built inside `mailLetter`'s try so a failed read leaves the committed request at `printing` as any mail failure does. `intake.test.ts` now asserts `stamped_layout` is `incremental`, that the opened letter equals the bytes the files Worker serves at `pdf_url`, and that it is a 4-page PDF (cover, 2 pages, signature page). With the letter as the tail alone this test fails. |
| Full loop | The e2e request was stamped `incremental` and reached `completed` through the signer page, the scan simulator and the dev intake, so `/scan/result` and page-code matching work on the incremental layout. |
| Other | `api-worker.ts` checks `createMultipartUpload` on `DOCUMENTS`; the intake-dev Worker keeps 5p's check, since it never calls `putStream`. Two 5p tests counted stored objects and now allow for the skeleton. |

## Fix verification

Each fix reverted alone (a scripted edit of the fix site), the named test
run, then restored.

| Finding | Revert | Result |
|---|---|---|
| V21-1 | Stub any `/Subtype /Image` stream, whatever its role | red: "content stream says it is an image" |
| V21-1 | Remove the XObject/other conflict check | red: same test |
| V21-2 | Drop the `1 N` free-first check | red: "xref tables viewers repair" |
| V21-2 | Drop the duplicate-row check | red |
| V21-2 | Read rows as tokens instead of 20 bytes | red |
| V21-2 | Overlapping `/Index` ranges first-wins again | **green** (no test; V23-5) |
| V21-3 | Allow a zero second width | red: "degenerate xref streams" |
| V21-3 | Drop the chain row budget | red |
| V21-3 | Drop the per-pass table row cap | **green** (no test; V23-5) |
| V21-4 | Join the unread window on every chunk and buffer `take` whole | red: 11.5 s against the 2 s budget |
| V21-4 | Multipart appends reallocate and searches restart | red: "a byte at a time" |
| V21-5 | Remove the discard call | red: "removes the stored upload" |
| V21-6 | M4, M5, M6, M9, M10, M12, A1 each reapplied | red, all seven |
| V21-7 | Write the raw `/Rotate` | red: "rotated by other than" |
| V21-8 | Remove the 255-byte word cap | red: "degenerate xref streams" |
| V21-9 | n/a | Confirmed in the merge review above |
| V21-10 | n/a | Script parses; recorded in the plan, not a test |

V21-3, V21-4, V21-5, V21-7 and V21-8 are closed. The byte queue is now
linear: an 8 MiB skipped image costs 41 ms at 512-byte chunks, 0.8 s at 16,
and 13.4 s at 1 byte (see V23-4). V21-1 and V21-2 are closed for the cases
verify-21 gave, but their bypass families stay open (V23-1, V23-2).

## Bypass families against the new rules

| Probe | Survey | Viewers |
|---|---|---|
| One dict is both the page's `/XObject` map and a Type3 font's `/CharProcs`; the glyph stream says `/Subtype /Image` and draws a square (V23-1) | incremental | glyph 10,000 in pdf.js, PDFium and poppler; the skeleton held a 1 x 1 image stub |
| Same, glyph of 20.8 MB of `re f` | incremental | |
| Same glyph without `/Subtype /Image` (control) | `too_complex` (Type3 procedure cap) | |
| Same, glyph content `Q` x 10 then `1 0 0 1 4000 4000 cm` | incremental | stamp in place in all three (glyphs run in their own state) |
| Stream named in `/XObject` and in an indirect `/Contents` array | `too_complex` | |
| Form XObject whose own `/XObject` names the page content stream | `too_complex` | |
| Tiling pattern of 20 MB content; another with `Q` x 6 then a far `cm` (V23-3) | incremental, both | stamp in place in all three |
| xref stream `/Index [0 -1 1 6]` over rows written for 0 to 6 (V23-2) | incremental | pdf.js: "Bad (uncompressed) XRef entry: 4R", the page does not render; poppler: "Weird page contents", stamp 0; PDFium normal |
| Trailer `/Prev N 0 R` to an older table that alone lists object 5, a Type3 font (V23-2) | incremental | poppler draws the hidden glyph (10,000); pdf.js and PDFium do not follow it |
| Same, object 5 an ExtGState `/ca 0` | incremental | poppler hides the square (0); pdf.js and PDFium 10,000 |
| Same, object 5 a form XObject | incremental, then `pdf_unprocessable` at stamp | |
| `/Prev` integer to the older table (control) | incremental | |
| Table rows ending `\r\r`, 19-byte rows, overlapping subsections, a second subsection `1 N` free-first, header comment, `/Prev` to itself, `/Prev 9.5`, `/Prev -1`, in-use generation 65535 | `broken_structure` | |
| `/XRefStm` | `hybrid_xref` | |
| Rows ending `\r\n`, several subsections, header `0\t6` or ending `\r\n` | incremental | read alike |
| xref stream `/Index [0 3 3 4]`; `/Index [0 7 3 1]` | incremental; `broken_structure` | |
| 1 MiB dictionary in 1-byte chunks | incremental, 1.2 s | |
| 100,000 objects in 1-byte chunks (5 MB) | incremental, 4.4 s | |
| 8 MiB skipped image in 1-byte chunks | incremental, 13.4 s (2.9 s of it the test's own stream) | |

## Findings

### V23-1: A stream reached as an image through a shared `/XObject` map is stubbed while viewers draw it as a Type3 glyph

- Severity: major
- Finding: the V21-1 fix tracks roles per stream: `renumber`
  (`src/pdf-worker/build-skeleton.ts:159-163`) refuses a stream reached
  both as `xobject` and as anything else. But the role of a map's entries
  comes from the map: `childRole` (`build-skeleton.ts:191`) makes every
  entry of an `xobject_map` dict an `xobject`, and an indirect map is
  written once, in the role it was first reached with. A dict that is both
  the page's `/Resources /XObject` and a Type3 font's `/CharProcs` is
  reached first as `xobject_map` (the font is indirect, so it is queued
  and read later), so its entries are `xobject` only, and
  `writeQueued` (`build-skeleton.ts:213`) stubs one whose dictionary says
  `/Subtype /Image`. Viewers use the same stream as a glyph procedure and
  draw its data, which the survey dropped unread.
- Evidence: the probe above. The glyph is drawn in pdf.js, PDFium and
  poppler (10,000 dark pixels each) from a skeleton whose glyph is a 1 x 1
  stub. A 20.8 MB glyph procedure is accepted this way, while the same
  procedure without `/Subtype /Image` is `too_complex` under
  `MAX_TYPE3_PROCEDURE_BYTES` (2 MB), so the Type3 cap, and every content
  cap, is bypassed for content the signer's viewer runs: verify-21's
  V21-1 impact other than the guard. The guard held in all three viewers,
  since glyphs run in their own graphics state. The Response's claim "an
  image cannot also serve as content" does not hold.
- Fix: make the conflict check cover containers: record the role each
  original number is first reached with and refuse (`too_complex`) when
  the same number is reached again under a role of another class, at
  least whenever either role is `xobject_map` or `xobject`. Add the shared
  `/XObject` and `/CharProcs` dict, in both resource orders, to the V21-1
  test.

### V23-2: Malformed xref keys the survey silently replaces are read by viewers, so the survey's object graph differs from theirs

- Severity: major
- Finding: two keys are given a default when they are not what the survey
  expects, where viewers use them. (a) `readIndex`
  (`src/pdf-worker/survey-xref-view.ts:143-144`) falls back to `[0 Size]`
  when `/Index` is not an array of non-negative integers (`readNumbers`,
  `:51-54`), for example `[0 -1 1 6]` or a reference; pdf.js and poppler
  skip the negative pair and number the rows from 1, the V21-2 shift by
  another route. (b) `readChain` (`:207-208`) ends the chain when `/Prev`
  is not a number; poppler follows `/Prev N 0 R` as offset N (a repair for
  buggy writers), so objects listed only in that older section exist for
  poppler and are `null` for the survey, and the skeleton writes them as
  `null` (`build-skeleton.ts`, `writeQueued`, `resolved === null`) instead
  of refusing.
- Evidence: (a) is accepted incrementally; on the stamped file pdf.js
  fails the caller's page with "Bad (uncompressed) XRef entry: 4R" and
  poppler reports "Weird page contents" and draws no stamp (0 pixels);
  PDFium is normal. (b) with a hidden Type3 font is accepted and stamped;
  poppler draws the hidden glyph and applies a hidden ExtGState, content
  the analysis never saw. This is the class verify-21 graded major in
  V21-2 ("the survey should refuse any table quirk a major viewer
  repairs").
- Fix: refuse (`broken_structure`) an `/Index` that is present and not an
  array of non-negative integers with an even length, a `/Size` that is
  not one, and a `/Prev` that is present and not a non-negative integer
  (a reference included). In the skeleton, refuse a reference to an object
  the view does not resolve rather than writing `null`, which closes any
  route by which a viewer finds the object elsewhere. Add `[0 -1 1 6]`,
  an indirect `/Index` and `/Prev N 0 R` to the xref test.

### V23-3: Pattern, shading and other page resources are copied into the tail but never reach the skeleton

- Severity: minor
- Finding: the skeleton keeps only `/Font`, `/XObject` and `/ExtGState`
  of a page's resources (`build-skeleton.ts:44`), but the tail writes
  every original resource entry back (`formatEntries(resources,
  'XObject')`, `build-skeleton.ts:301`). Tiling pattern cells are content
  streams the viewer runs; on this path they are neither analyzed nor
  capped, and up to the 100 MB upload cap instead of the full rewrite's
  15 MB.
- Evidence: a 20 MB pattern cell is accepted incrementally; an unbalanced
  cell (`Q` x 6 then a far `cm`) leaves the stamp in place in all three
  viewers, which draw pattern cells in their own state. The full rewrite
  copies patterns by allowlist without charging them either, so this is
  a size difference, not a new class.
- Fix: either walk `/Pattern` (and the forms and fonts a pattern's own
  resources reach) into the skeleton and charge it like a form, or record
  in the plan that pattern cells are outside analysis on both paths and
  cap a tiling pattern's data in the survey.

### V23-4: Survey cost per chunk stays high at very small chunks

- Severity: minor
- Finding: the queue is linear now, but each chunk costs about 1.2
  microseconds of survey work: an 8 MiB skipped image takes 13.4 s at
  1-byte chunks (2.9 s of it draining the test stream), 0.8 s at 16 bytes.
  At 1-byte chunks a 100 MB upload would pass the pdf Worker's 30 s CPU
  limit. The multipart reader passes chunks on as they arrive
  (`src/server/read-upload-stream.ts`, `streamPart`), so the caller's
  framing reaches the survey.
- Fix: coalesce the upload into chunks of at least 16 to 64 KB before the
  fan-out (verify-21's alternative fix for V21-4), and add a survey case
  at 1-byte chunks under a time budget.

### V23-5: Two V21 checks that no test pins

- Severity: minor
- Finding: reverting the refusal of overlapping `/Index` ranges in an
  xref stream (`survey-xref-view.ts:175`) or the per-pass table row cap
  (`src/pdf-worker/survey-pdf-stream.ts:297`) leaves every test green.
  The Response lists both as fixed but names no test for either.
- Fix: add an xref stream with `/Index [0 7 3 1]` to the xref test, and a
  file with stray tables of more than 500,000 rows in all to the
  degenerate-input test.

## Verdict

FAIL: two majors. Every verify-21 fix is in place and every planned test
goes red when its fix is reverted, except the two checks in V23-5. The
merge with unit 5p is consistent: one migration chain, both generators,
`delete_data` removes skeletons, letters and discarded intake scans, and
the fake mail letter is the whole stamped PDF on the incremental layout,
proved by a unit test and the full-loop e2e. But V21-1's family remains
open through a shared `/XObject` map (V23-1), and V21-2's through xref
keys the survey defaults instead of refusing (V23-2): in both, a
survey-accepted file makes a real viewer draw content the analysis never
saw, and in one, poppler shows the page without its code.

## Response

Fixed on `claude/streaming-pdf` in one commit after `1d52dca`. As asked,
the two bypass families are closed by structure rather than case by
case: the survey and skeleton now fail closed on anything they do not
model. The plan's Security analysis, item 3, describes the rules.

| Finding | Fix | Test (red when the fix is reverted, then restored) |
|---|---|---|
| V23-1 | One role per object. The skeleton walk gives every dict, array and stream it reaches one role from a fixed schema (`src/pdf-worker/assign-skeleton-roles.ts`): a child's role comes from its parent's role and key, never from its own `/Type` or `/Subtype`. Roles are recorded by original object number in one map that the page tree walk, the page map and the writer share. A second, different role is `too_complex`, containers included. A value of a shape its role does not take (a `/Font` map that is an array, an XObject that is not a stream, or one whose `/Subtype` is neither `/Form` nor `/Image`) is refused. The old `asXObject`/`asOther` pair is gone. | `survey-pdf-stream.test.ts`, "sends an object reached in two roles, or in a shape its role does not take, to the rewrite": your probe (one dict as the page's `/XObject` map and a Type3 font's `/CharProcs`, glyph `/Subtype /Image`) in both resource orders, an array `/Font` map, an XObject with no `/Subtype`. Reverting the role conflict check: red. Reverting both shape checks: red. Reverting the subtype check: red. |
| V23-2 (keys) | Strict keys (`survey-xref-view.ts`): `/Size` required in every section, a direct non-negative integer, every row under it, never larger in an older section than a newer one; `/Prev` a direct non-negative integer if present; `/Index` a direct flat array of non-negative integer pairs if present; `/DecodeParms` a direct dict, `/Colors` 1, `/BitsPerComponent` 8, PNG `/Columns` equal to the row width; every `/Root` a reference, the newest trailer's present. Anything else is `broken_structure`. `/W` was already strict, and `/XRefStm` in any form is still `hybrid_xref`. | "sends unusual xref keys and unresolved references to the rewrite": `/Index [0 -1 1 6]`, an indirect `/Index`, an indirect `/DecodeParms`, no `/Size`, a `/Size` under the rows, `/Prev N 0 R` over a complete newest section, `/Prev N 0 R` with font 5 only in the older section (your probe), an older trailer whose `/Root` is a number. Each rule reverted alone: red. |
| V23-2 (nulls) | No silent nulls. `resolveRef` in `build-skeleton.ts` refuses (`broken_structure`) a reference the view does not resolve, one naming another generation, and one whose object is itself a reference (pdf.js follows one reference, not two). Every lookup the walk makes goes through it, so the skeleton never holds `null` for a caller's reference. | Same test: an `/Encoding` naming an object no section lists, `/F1 5 1 R` against generation 0, an `/Encoding` whose object is `7 0 R`. Each reverted alone: red. Your `/Prev` probe is closed by both rules. |
| V23-3 | `/Pattern` and `/Shading` maps are walked. A tiling pattern's cell and an ExtGState soft mask's `/G` group are written to the skeleton with the resources they reach (fonts, forms, nested patterns, all under one role each), must have been kept by the survey (8 MiB a stream), and are decoded under page content's caps: 4 MiB each and 16 MiB in all, Flate or no filter only. Shadings are walked as plain values. The stamp guard is unchanged: it counts the page's content only, and these run in their own graphics state. | "takes a small tiling pattern, and sends one past the survey or side-content caps to the rewrite": a small cell is `incremental`; your 20 MB cell and a 5 MiB Flate cell are `too_complex`. Not walking patterns: red. Not charging: red. |
| V23-4 | `src/files/regroup-stream.ts` regroups the upload into 64 KB chunks (the last may be shorter), copying each byte at most once and passing a large chunk through uncopied, before the meter and fan-out in `files-contract.ts`. It holds at most one chunk of read-ahead, so `fetch-contract.test.ts` "cuts off a body streaming past the cap" now allows 5 chunks of read-ahead instead of 4. | `src/files/regroup-stream.test.ts`: an 8 MiB file sent as 1-byte chunks reaches the survey in 64 KB chunks and is `incremental`. Removing the regrouping: red. |
| V23-5 | No code change. | Overlapping `/Index` (`[0 8 3 1]`, row 3 written twice with its correct offset, so overlap is the only fault): red without the check. Two stray tables of 250,001 rows each (`too_complex`, "sends a file whose stray xref tables pass the row cap together"): `incremental 1` without the cap. |

Two smaller changes came with these. First, a survey that hits a cap
during the pass now reports `too_complex` and not `broken_structure`:
`surveyPass` adds `broken_structure` only when no cap was reached, and
`survey-pdf.ts` ignores the cross-reference view's reason when the pass
has already failed, because that view is then incomplete. Second, a
real-world fix found while measuring fallback, below.

**V23-4 timing.** In this environment, the 1-byte source costs most of
the time on its own: draining 8 MiB of 1-byte chunks takes 1.8 to 7 s in
vitest, depending on how many chunks are enqueued per pull. Calling the
survey route directly (`surveyPDF`, which skips the in-process Request,
since that regroups on its own), the survey adds about 0.25 to 0.5 s
over that drain, with or without the regrouping. I could not reproduce
the 13.4 s. So the test does not measure a strict "under 2 s" from
start to finish. It times the regrouped survey minus a drain of the same
source (under 1 s), and the alarm that goes red on revert is the
chunk-size assertion. In production, the regrouping bounds the chunk
count that every stage after it sees (the meter, SHA-256, both fan-out
branches, the vault, and the pdf Worker request) at size / 64 KB.

**Fallback on real-world-shaped files.** I surveyed 26 synthetic files
in 4 KB chunks, before and after this change. They came from
`/tmp/stream-spike/data` and `/tmp/stream-spike/out`, reportlab
(contract, gradients), matplotlib (Type3, Type42, hatch patterns, a
5-page file with images and hatching), Chrome headless print (gradients,
SVG pattern, opacity, images, 5 pages), LibreOffice Writer and Draw
(gradients, hatching, transparency), and LibreOffice copies with
`/OpenAction` renamed to show the structural verdict:

| Verdict | Before (`1d52dca`) | After |
|---|---|---|
| incremental | 11 | 15 |
| rewrite `active_content` | 5 (`hostile` x3, LibreOffice x2) | 5 (the same) |
| rewrite `broken_structure` | 4 (LibreOffice x3 with `/OpenAction` renamed, matplotlib with images) | 0 |
| rewrite `content_unbalanced` | 1 (the spike's unbalanced page) | 1 |
| refused, more than 30 pages | 5 (spike outputs) | 5 |

None of the new rules sent a file to the rewrite. Every file that was
`incremental` before is still `incremental`. The four `broken_structure`
files were a separate defect that this work found: when the survey drops
a stream's data (a font program or image) and the stream has an
indirect `/Length`, the length was compared without the stream's end of
line. So every LibreOffice file (embedded fonts) and every matplotlib
file with an image went to the rewrite, and over 15 MB was refused. The
byte queue's `readUntil` now returns the last two bytes of the data even
when it drops the data. The new probe of a font program and an image
with indirect lengths in the first survey test goes red on revert. Each
of the 15 incremental files was stamped through `/skeleton/stamp` and
opens in pdf.js with its own pages, the cover sheet and, where it has no
signature tag, the appended signature page.

**Runs** on the fixed tree: `pnpm typecheck` exit 0; `pnpm lint` exit 0;
`pnpm test` exit 0, 47 files, 341 tests (336 before; new: the role,
xref-key, pattern and stray-table cases in `survey-pdf-stream.test.ts`,
and `regroup-stream.test.ts`); `pnpm test:concurrency` 5 of 5;
`pnpm test:e2e --trace off` (headless shell 1243) 6 of 6, including the
full prototype loop. No wrangler, workerd, webhook-receiver or vite
process was left running. Probes and mutation scripts were throwaway
files outside the repo or removed.

**Left open.**
- Every LibreOffice export carries `/OpenAction` (a destination array,
  not a script), which is on the active-content list. So all
  LibreOffice files take the rewrite, and those over 15 MB are refused.
  Allowing an `/OpenAction` that is a plain destination array is a
  policy change to the list, so it is for Rafael. I did not make it.
- The new rules were judged by survey verdict only. Every probe now goes
  to the rewrite, so I did not render them again in pdf.js, PDFium or
  poppler.
- Colour spaces, `/Properties`, functions and halftones are not walked
  (plan, Security analysis, item 3). Nothing in them is drawn as
  content, and the full rewrite copies them by allowlist too.
- The shape check is layered (once when a role is recorded and once when
  the value is rewritten), so reverting one layer alone stays green.
  Reverting both goes red.
