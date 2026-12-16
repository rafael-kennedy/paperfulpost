# Verification 28: Plan 0002 paperfulpost exec A (verify-27 fixes, every cell walked)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Revision: streaming upload and incremental stamping", Security analysis item 4 (including "Accepted residual risk"), Execution "Verify-27 fixes" |
| Commit | `b582429` on `claude/streaming-pdf`, PR 9 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write `b582429`) |
| Date | 2026-12-16 |
| Verdict | FAIL (0 blockers, 3 majors, 3 minors) |

Scope, as briefed: check that each V27-1 to V27-5 fix closes its finding
and goes red when reverted; check that the cell page
(`list-tiling-cells.ts`, `merge-pattern-resources.ts`) builds every cell
as pdf.js would in the signer's file and cannot be made expensive; look
for bypasses of the Type 3 context rule; try the cost limits with
uploads up to 100 MB; confirm the real-shaped files.

## Runs

On `b582429`, tree clean:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 48 files, 360 tests, 49.6 s |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 6 of 6 `@critical` |

Probes were throwaway test files (`src/pdf-worker/zz-v30*.test.ts`, kept
under `/tmp/v30/zz`) and scripts under `/tmp/v30/scripts`, removed from
the tree before the runs above. Every mutation was restored with
`git checkout`; a worktree of `bc53360` used for one comparison was
removed. `git status` was clean before this file was written, and no
wrangler, workerd, webhook-receiver or vite process was left running.
Viewers: pdf.js 6.5.438 on `@napi-rs/canvas` (unpdf's
`countDarkPixels`, a fresh document per page, and `pdfjs-dist`
rendering pages in a chosen order in one document,
`/tmp/v28/scripts/seq.mjs`, `/tmp/v30/scripts/png.mjs`), PDFium through
`pypdfium2`, poppler `pdftoppm`, 72 dpi. Pixel counts are dark pixels in
the 150 x 80 pt bottom-right stamp corner. Cost runs survey one file in a
child Node process held to `--max-old-space-size=128`, as the heap alarm
in `check-stamp-order.test.ts` does; CPU is `process.cpuUsage`, peak is
`maxRSS`. Where a run ran out of heap at 128 MB it was repeated with a
larger heap to measure the work.

## Fix verification

Each change mutated alone (`/tmp/v30/scripts/mutate.py`), then
`check-stamp-order.test.ts`, `stamp-incremental.test.ts` and
`stamp-pdf.test.ts` run (28 tests), then restored.

| Finding | Mutation | Result |
|---|---|---|
| V27-1 | Cell page not added (`build-stamp-probe.ts:192`) | red, 2 tests |
| V27-1 | Merge order reversed, selector's entry wins (`merge-pattern-resources.ts:170`) | red |
| V27-1 | Cell search skips forms (`list-tiling-cells.ts:98`) | **green** (V28-5) |
| V27-1 | Cell search skips soft mask groups (`:98`) | **green** (V28-5) |
| V27-1 | Cell search skips Type 3 fonts' own resources (`:100`) | **green** (V28-5) |
| V27-1 | Nested cells searched with the cell's own resources, not merged (`:74`) | **green** (V28-5) |
| V27-2 | Context rule off (`measure-content-streams.ts:427`) | red, 2 tests |
| V27-2 | Name exemption off (`:411`) | red, 2 tests |
| V27-3 | `WeakSet` off (`check-stamp-order.ts:170`) | red |
| V27-3 | `MAX_PATTERN_DEPTH` 1000 | red |
| V27-3 | Cells not charged in their selecting stream (`measure-content-streams.ts:303`) | red |
| V27-3 | Charge with the cell's own resources, not merged (`:291`) | green (charge only; no security effect found) |
| V27-4 | 5 s bound (`regroup-stream.test.ts:50`) | read: catches the 13 s regression; the chunk-size assertion stays the alarm |
| V27-5 | Marker count check off (`check-stamp-order.ts:262`) | red |

The search-through-forms mutation reopens V27-1 in practice: a cell
named only in a form's own resources, selected by `/CSP cs` with a bare
`ID`, is `content_unbalanced` and refused at `/inspect` on `b582429`,
and with the mutation is incremental and accepted by the rewrite, and
pdf.js's render throws "Should not call beginImageData" on both paths.
The verdict on the V27-5 removal of the transform check: the argument in
the header of `check-stamp-order.ts` holds (26 pops are needed and the
deficit check fails at 25).

V27-1 to V27-5 are closed for the shapes verify-27 named, and the
verifier's probes from `/tmp/v28` stay refused. But the Type 3 rule's
list of contexts and the cell search walk different content (V28-1).

## Probe against reality

Same harness as verify-27 (font A: Type 3, no `/Resources`, glyph
`1000 0 d0 /X0 Do`; a benign `/X0` and one that pops,
`Q Q Q Q 0 0 1 1 re W n`):

| Probe | Survey | Rewrite (`/inspect`, `/fields`, `/stamp`) | pdf.js | PDFium / poppler |
|---|---|---|---|---|
| Page 1: text in A, page `/X0` benign. Page 2: `q /GS0 gs 0 0 1 1 re f Q`, `/GS0` a soft mask whose group has its own `/Resources` naming A and the popping `/X0`, and shows text in A | incremental | accepted, pushes `[0,0]` | fresh document per page: page 2 blank, stamp **0**, both paths. One document, pages in order: 521 and 505 (rewrite 509, 504). Caller page 2 first: page 2 blank, then page 1 stamp **0** (the QR is not drawn), both paths | 465, 488 / 481 to 503 |
| Control: the same group without `/Resources` of its own (inherits page 2's, which name A) | `content_unbalanced` | refused at upload | | |
| Control: one page, page text in A before the group | incremental | accepted | 542 / 500 | |
| Type 0 with `/CharProcs` over a Type 3 descendant, two pages, different `/X0` | `content_unbalanced` | refused at upload | | |

Tried and not a finding:

- Names hidden from the "contains a /" test. pdf.js 6.5.438's lexer
  makes a name only from `/` (`Lexer.getObj`, case 0x2F), and every
  operator that reads resources (`Do`, `Tf`, `gs`, `sh`, `cs`/`CS`,
  `scn`/`SCN`, `BDC`/`DP`, inline image `/CS`) takes its key as a name;
  with a non-name operand `loadFont` and the `Do` lookup get no key and
  do not consult the context. The test is on the probe's decoded glyph
  bytes, which are the bytes pdf.js reads. Inline images in a glyph fail
  the page anyway.
- A font reached from one resource set whose glyphs are built in a cell:
  when the font is named in the page and the page selects a cell with
  resources of its own, the merged set is a second context and the file
  is refused; when it is named only inside the cell, both the probe and
  the viewer build it with the same merged set.
- Type 0 over a Type 3 descendant: pdf.js runs the Type 0 dict's
  `/CharProcs` and `/Resources`, and both the rule and the cell search
  read the Type 0 dict (table above).
- Type 3 fonts that set each other (A's glyph shows text in B, B's in
  A): pdf.js's `type3FontRefs` turns the inner one into an error font,
  which one depending on load order, but every glyph list either order
  builds is one the probe built and checked, with the same stack
  operators; the error font runs fewer.
- Cells reached through annotations: the stamped pages carry no
  `/Annots`, and the probe has none.
- Shading patterns: no operator list; `isTilingCell` (`:63`) matches
  pdf.js's `PatternType` 1 test.
- Merged dictionaries made by two mergers (`list-tiling-cells.ts` and
  `measure-content-streams.ts`) are different objects with the same
  entries; for a nested cell this adds a context to a font that already
  has two, so it refuses nothing more.

## Findings

### V28-1: Soft mask groups are not visited by the charge, so a Type 3 font loaded there escapes the context rule

- Severity: major
- Finding: the context rule (`measure-content-streams.ts:425`) counts the
  resources dicts that `collectType3Fonts` (`:238`) sees, and it is
  called only for the page (`:384`) and for streams the charge walks
  (`:323`): page content, forms reached by `Do`, tiling cells and Type 3
  glyphs. A soft mask group run by `gs` (pdf.js `setGState`, `SMask` to
  `handleSMask` to `buildFormXObject`, with the group's own `/Resources`
  or the caller's) is never charged (`chargeContent`, `:300`, counts
  only `Do` and `scn`), so a Type 3 font without `/Resources` named in a
  group's own resources has that context missed. The cell search walks
  the same groups (`list-tiling-cells.ts:86`, `:98`), so the two
  traversals of "where content runs" disagree. The probe loads pages in
  order and checks font A once, with page 1's `/X0`; a viewer that
  renders caller page 2 first (a `#page=` link, a restored position, or
  page 2 shown alone) builds A's glyphs with the group's `/X0`, and then
  the stamp is lost on that page and on page 1.
- Evidence: first row of the table above, on both paths; the inheriting
  control is refused, showing the rule works where it sees the context.
  This is the V27-2 class through a context the fix does not enumerate.
- Fix: charge soft mask groups in `chargeContent`: for each graphics
  state in the stream's resources whose `/SMask` names a group, charge
  the group (with its own resources or the stream's) once per `gs` in
  the content, as forms are charged once per `Do`; that records the
  group's resources as a context and fixes V28-2 too. Better, have the
  charge and `listTilingCells` share one traversal of every place
  content runs (page, form, soft mask group, cell, glyph), so a context
  added to one is in both. Add the two-page probe, rendered caller page
  2 first, to `stamp-incremental.test.ts` and `stamp-pdf.test.ts`.

### V28-2: Soft mask groups are rebuilt per `gs` and not charged: a 1 KB upload takes the survey past 128 MB

- Severity: major
- Finding: pdf.js does not cache a graphics state with an `SMask`
  (`isSimpleGState` false), so each `gs` that names it builds the group's
  operator list again. The charge counts the `gs` operator only
  (`measure-content-streams.ts:300`), not the group, and not a tiling
  cell the group selects. The decode caps bound the group's bytes, not
  how often pdf.js builds them.
- Evidence (survey, child process; all `incremental` unless stated):

  | Upload | 128 MB heap | Larger heap: CPU, peak |
  |---|---|---|
  | 1000 KiB group, one `gs`, 2.8 KB | passes, peak 221 MB RSS | |
  | 100 KiB group, `gs` 100 times, 1.0 KB | **out of heap** | 4.1 s, 817 MB |
  | 1000 KiB group, 30 times, 2.8 KB | | 13.0 s, 2,133 MB |
  | 1000 KiB group, 80 times, 2.8 KB | | 40.0 s, 5,279 MB, then `too_complex` (the walk cap, after pdf.js built it all) |
  | group selecting a 70 KiB cell, 100 times, 1.2 KB | **out of heap** | 3.5 s, 1,192 MB |
  | same, 300 times | | 11.2 s, 2,418 MB |

- Fix: as V28-1: charge each soft mask group (and what it draws and
  selects) inside the charge of the stream, once per `gs` that may name
  it, so the operator budget sees it before pdf.js runs. Add a 100-times
  group to the heap alarm in `check-stamp-order.test.ts`.

### V28-3: The analysis copy copies a shared resource map once per resources dict: 198 KB runs out of heap

- Severity: major (it predates `b582429`; measured the same at `bc53360`)
- Finding: `copyResources` (`build-analysis-copy.ts:314`) is memoized
  per resources dict, but the `/XObject`, `/Font` and `/ExtGState` maps
  inside it are copied entry by entry by `copyEntries` (`:308`) for each
  resources dict, so N forms whose own resources share one map of M
  entries produce N x M entries, which the survey then writes and parses
  again. `listTilingCells` repeats the walk of each shared map per
  resources set (`list-tiling-cells.ts:52`, `:94`), up to 1024 sets, so
  removing the first cost still leaves 1024 x M lookups there.
- Evidence (survey; `/tmp/v30/scripts/genD.py`: one page whose
  `/XObject` map D has M names, N forms each with `/Resources <<
  /XObject D >>`):

  | Upload | 128 MB heap | Larger heap: CPU, peak |
  |---|---|---|
  | N 300, M 10,000, 198 KB | **out of heap** | |
  | N 1000, M 10,000, 1.85 MB | **out of heap** | 15.3 s, 1,817 MB (at `bc53360`: 20.2 s, 1,834 MB) |
  | N 1000, M 30,000, 660 KB | | 53.5 s, 5,324 MB, `incremental` |

  A CPU profile of the 1.85 MB run puts the time in
  `copyResources`/`copyEntries` and pdf-lib parsing, with
  `listTilingCells` at 0.9 s. With the cell search disabled the run
  still takes 15.0 s; with pdf.js on the probe skipped, 14.1 s.
- Fix: copy each category map once per source dict (memoize
  `copyEntries` by the source `PDFDict` and share the copied map by
  reference) and cap the entries copied in all, refusing past it as
  `too_complex`; in `listTilingCells`, list each map's entries once per
  map. Add the N 1000, M 10,000 file to the heap alarm.

### V28-4: The cell page puts every cell use on one 1 MiB page, refusing files whose pages each draw one moderate pattern

- Severity: minor
- Finding: `addCellPage` (`build-stamp-probe.ts:190`) draws one form per
  cell use, all on one probe page, and that page is charged against
  `MAX_PROBED_PAGE_BYTES` (`check-stamp-order.ts:326`) like a caller
  page. Most producers write one resources dict per page, so a cell
  named by every page is one use per page, and the cell page charges
  pages x cell. A 30-page file whose pages each fill with one 40 KiB
  tiling pattern (each page 40 KiB, far under the cap) is
  `too_complex` and refused at upload on both paths; with the cell page
  off it is incremental and stamped. The same file with 10 pages, or an
  8 KiB cell, passes. Real hatch cells found are tiny, so this is a
  real-world shape at an uncommon size.
- Fix: split the cell page so each probe page stays under the page cap
  (the operator total still bounds the whole), or select a cell whose
  content names no resource (no `/`) once rather than once per context,
  since its list is the same everywhere.

### V28-5: The cell search's paths are not pinned by tests

- Severity: minor
- Finding: with the search through forms, through soft mask groups,
  through Type 3 fonts' own resources, or the merge for nested cells
  removed from `list-tiling-cells.ts` (`:74`, `:98`, `:100`), all 28
  tests pass. The forms mutation reopens V27-1 (Fix verification,
  above).
- Fix: add routed probes with a bare `ID` cell selected by a named
  colour space, reached only through a form's own resources, a soft mask
  group's, a Type 3 font's own, and a nested cell, to
  `stamp-incremental.test.ts`.

### V28-6: The residual risk statement misplaces what is left

- Severity: minor
- Finding: "Accepted residual risk" (`plan.md:2801`) says the cases
  left are those where a data stream's bytes or another per-document
  cache change the operators pdf.js emits. V28-1 is neither: the rule
  is sound, but its inputs come from a traversal that disagrees with
  pdf.js's (and with `listTilingCells`) about where content runs. The
  consequence analysis (a lost stamp is a correctness risk caught at
  intake, not a disclosure) is reasonable, but the statement would have
  let V28-1 pass as "known none".
- Fix: once V28-1 is fixed by one shared traversal, add to the
  statement that every rule takes its contexts from that traversal, and
  name the places content runs that it covers (page, form, soft mask
  group, tiling cell, Type 3 glyph), so a pdf.js upgrade checks that
  list.

## Other checks (no finding)

- Real-shaped files (`/tmp/v26/corpus15`): 13 of 15 surveyed
  `incremental` and stamped, both matplotlib files included (their
  stamped pages render the QR in pdf.js, also with page 3 rendered
  before page 2); `spike-out-unbalanced.current` and `.form` surveyed
  `content_unbalanced` and were stamped by the rewrite. Survey CPU: dense
  30-page files 3.19 and 3.06 s, the rest at most 0.36 s.
- Cell page cost: each use is charged as a `Do` of the largest form on
  that page, so many uses turn `too_complex` (V28-4 is the other side of
  this); `MAX_SEARCHED_RESOURCES` refuses past 1024 sets; merges are
  per top-level key, and the probe's closed `resources` role keeps only
  known keys, so a merge key stays short.
- The verify-27 cost shapes (nested cells, a cell in a repeated form)
  stay `too_complex` in under 2 s, as the alarm test shows.

## Verdict

FAIL: three majors. The verify-27 fixes do what they say for the shapes
verify-27 named, and most are pinned (the cell search's paths are not,
V28-5). But the Type 3 context rule takes its contexts from a charge
walk that never enters soft mask groups, so a font loaded first in a
group hides the stamp in pdf.js on both paths (V28-1); the same gap
lets a 1 KB upload build soft mask groups past the Worker's heap
(V28-2); and, older than this round, the analysis copy multiplies a
shared resource map by the forms that share it (V28-3).
