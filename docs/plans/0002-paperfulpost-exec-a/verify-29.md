# Verification 29: Plan 0002 paperfulpost exec A (verify-28 fixes, one execution graph)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Revision: streaming upload and incremental stamping", Security analysis item 4 ("The execution graph", "Cost", "Accepted residual risk"), Execution "Verify-28 fixes" |
| Commits | `1369e12`, `3c9f7f6`, `b7c8744` on `claude/streaming-pdf`, PR 9 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write these commits) |
| Date | 2026-12-16 |
| Verdict | FAIL (0 blockers, 3 majors, 2 minors) |

Scope, as briefed: check that each V28-1 to V28-6 fix closes its finding
and goes red when reverted; check the execution graph against pdf.js
6.5.438 (edge kinds, the resources each node runs with, "content with no
solidus is one node"); check the cycle change (two or more refused, a
stream naming itself not) in pdf.js, PDFium and poppler; try the cost
caps with uploads up to 100 MB; confirm the real-shaped files; run the
suite twice for flakiness.

## Runs

On `b7c8744`, tree clean:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` (first run) | exit 0, 48 files, 362 tests, 57.8 s |
| `pnpm test` (second run) | exit 0, 48 files, 362 tests, 58.8 s |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 6 of 6 `@critical` |

No intermittent failure in the two runs, nor in the 14 mutation runs of
the three stamp test files below (each of those changed only the
expected tests).

Probes were throwaway test files and scripts under `/tmp/v31` (`zz`,
`scripts`), run in the tree and in throwaway worktrees of `b7c8744`,
`d80eb1e` and `main` under `/tmp/v31`; every mutation was restored with
`git checkout`, and `git status` was clean before this file was
written. No wrangler, workerd, webhook-receiver or vite process was
left running. Viewers: pdf.js 6.5.438 on `@napi-rs/canvas` (unpdf's
`countDarkPixels`; `/tmp/v31/scripts/png.mjs` for page order), PDFium
through `pypdfium2`, poppler 24.02 `pdftoppm`, 72 dpi; stamp counts are
dark pixels in the 150 x 80 pt bottom-right corner. Cost runs survey one
file in a child Node process held to `--max-old-space-size=128`
(`/tmp/v31/scripts/survey.mjs`); CPU is `process.cpuUsage`, peak is
`maxRSS`.

## Fix verification

Whole fix reverted (the `d80eb1e` sources of `3c9f7f6` and `1369e12`,
tests kept): 4 of 30 tests in `check-stamp-order.test.ts`,
`stamp-incremental.test.ts` and `stamp-pdf.test.ts` go red (the soft
mask Type 3 refusal, the routed probes, the 30-page shared cell, the
heap alarm). Single mutations (`/tmp/v31/scripts/mutate.py`), each run
against the same 30 tests and restored:

| Finding | Mutation | Result |
|---|---|---|
| V28-1, V28-2 | `gs` edge removed (`build-execution-graph.ts:309`) | red: heap alarm only (see note) |
| V28-2 | `gs` multiplicity 1 (`:309`) | red: heap alarm |
| V28-3 | `build-analysis-copy.ts` from `d80eb1e` | red: heap alarm |
| V28-5 | `Do` edge removed (`:307`) | red, 5 tests |
| V28-5 | Fonts not loaded (`:313`) | red, 4 tests |
| V28-5 | Cell merge replaced by own resources (`:299`) | red, routed probes |
| V28-5 | Cell edge removed (`:310`) | red, 3 tests |
| V27-2, V28-1 | Context rule off (`measure-content-streams.ts:352`) | red, 3 tests |
| V27-3 | `MAX_PATTERN_DEPTH` 1000 | red: heap alarm |
| V26-2 | Fonts named by a graphics state's `/Font` not loaded (`:311`) | **green** (V29-4) |
| V28-4 | Cell pages not packed: one page (`build-stamp-probe.ts:227`) | **green** (V29-4) |
| V28-3 | Costliest-of-list memo off (`measure-content-streams.ts:243`) | green; the 262,144 entry cap bounds it, no finding |
| V28-3 | Map memo in `readForms` off (`build-execution-graph.ts:198`) | green; nodes are memoized by key anyway, no finding |

Note on the `gs` edge: with it removed, `type3InSoftMaskGroup` and
`cellInSoftMaskGroupResources` stay refused, because a group with
resources of its own becomes a node when its graphics state map is
listed, whatever runs it (`sortStreams`, `:184`). A group without
resources of its own runs with its caller's, which is already a context,
so the edge adds charge, not contexts; the heap alarm pins the charge.
That is sound.

V28-1 to V28-6 are closed for the shapes verify-28 named. The verifier's
probes from `/tmp/v30` stay refused or stamped as verify-28's Response
says (soft mask Type 3 file refused on both paths; 30 pages sharing a
40 KiB cell incremental, stamp 240).

## The graph against pdf.js 6.5.438

Read in `pdf.worker.mjs` (`getOperatorList`, `buildFormXObject`,
`handleSMask`, `handleTilingType`, `handleColorN`, `setGState`,
`loadFont`, `loadType3Data`):

- Edge kinds: every stream `getOperatorList` runs inside a page comes
  from `paintXObject` (forms), `setGState` (`/SMask` groups and
  `/Font`), `handleColorN` (tiling cells, by `scn`/`SCN` and a pattern
  name) and `loadType3Data` (glyph procedures, Type 0 dict's own
  `/CharProcs` included). `sh` and shading patterns parse a shading and
  run no content; `/TR` and `/TR2` build a transfer map from a function,
  no content; inline images inside forms are one operator, and a bare
  `BI` or `ID` fails the page in the walk. Annotations are outside the
  tail. A Type 3 glyph in a cell in a soft mask group is reached: group
  node, cell node with resources merged over the group's, glyph nodes
  with that merged set as a context. No edge kind is missing.
- Resources: forms and groups `Resources instanceof Dict ? own :
  caller's` (graph `ownResources` with `lookupDict`, same); cells
  `Dict.merge([own, selector's])`, first wins per key
  (`mergePatternResources`, same); glyphs `font /Resources || context`
  (same; a non-dictionary `/Resources` is treated as absent by the graph,
  which can only refuse more). Pages: inheritable `/Resources`.
- No solidus: every operator that reaches a resource takes a `Name`
  operand (`Do`, `gs`, `Tf`, `sh`, `cs`/`CS`, `scn`/`SCN` via
  `patternName instanceof Name`, `BDC`/`DP`), and the lexer makes a
  `Name` only from `/`. State inherited from the caller (font, pattern
  colour) was built in the caller's list. The rule holds.
- Cycles: pdf.js's `seenRefs` is the whole ancestor chain, by object, so
  pdf.js cuts every cycle, not only a self-reference. Refusing cycles of
  two or more is conservative, but the graph's cycles are counted, not
  matched to names, and that refuses real files (V29-3).
- Per-document cache, beyond the context rule: a Type 3 font's glyph
  lists are built once with the first loader's ancestor chain
  (`prevRefs: seenRefs`), whether or not the font has resources of its
  own. The glyph evaluator has `ignoreErrors: false`, so a cut empties
  the whole glyph; a viewer that cuts draws nothing for it, and a probe
  that cuts fails the page on the missing sentinel. Probed: a font with
  its own resources whose glyph draws the form that first loads it is
  refused on both paths; the same font first loaded at page level is
  accepted and stamped (pdf.js 525 / 509). Harmless, but not in the
  residual risk statement (V29-5).

## Self-reference under the stamp

| Probe | Survey | Rewrite | pdf.js | PDFium / poppler |
|---|---|---|---|---|
| Control | incremental | accepted | 491 / 514 | 458, 484 / 456, 484 |
| Form drawing itself (inheriting, own resources, first or last, with `/Group`, popping) | refused | refused | | |
| Two forms drawing each other | refused (`too_complex`) | refused | | |
| Soft mask group setting its own state (inheriting, own resources) | `content_unbalanced` | accepted | 511, 517 | 477, 488 / 482, 494 |
| Tiling cell selecting itself | incremental | accepted | 521 / 537 | 472, 497 / 474, 502 |

The self-drawing form is still refused, not by the charge but by the
walk: `buildFormXObject` adds `paintFormXObjectBegin` before
`getOperatorList` throws the circular reference, so the begin has no
end and the frame fails. The exception in the charge takes effect for
soft mask groups and tiling cells only. Every accepted self-reference
keeps the stamp in all three viewers; none hangs.

## Findings

### V29-1: A tiling cell pdf.js rejects after building it is built again at every `scn`: a 2.6 KB upload costs 175 s of CPU

- Severity: major (it predates `3c9f7f6`: 32.2 s at `d80eb1e` for the
  200-selection file)
- Finding: `handleTilingType` builds the cell's operator list, then
  `getTilingPatternIR` throws on a missing or non-numeric `/XStep` or
  `/YStep`, a degenerate `/BBox` or a non-integer `/PaintType`; the
  error is ignored and the cell is not put in `localTilingPatternCache`,
  so each `scn` that selects it in the same list builds the whole cell
  again. The graph charges a cell once per run of a stream that may
  select patterns (`build-execution-graph.ts:310`, `mode: 'each', times:
  1`; `measure-content-streams.ts:260`), however many `scn` the stream
  holds. pdf.js never draws such a cell, so the stamp is not at risk;
  the Worker's CPU is.
- Evidence (one page, a 900 KiB cell of short path operators without
  `/XStep`, page content `/Pattern cs` then `/P scn 0 0 1 1 re f` K
  times; `/tmp/v31/scripts/genC.py`):

  | Upload | Verdict | CPU, wall, peak |
  |---|---|---|
  | 600 KiB cell, K 20, valid `/XStep` | incremental | 0.97 s |
  | 600 KiB cell, K 20, no `/XStep` | incremental | 2.6 s |
  | 900 KiB cell, K 200, 2.6 KB | incremental | 33.7 s, 19.1 s wall, 248 MB |
  | 900 KiB cell, K 1000, 2.6 KB | incremental | **174.7 s**, 99.2 s wall, 249 MB |

- Fix: in the graph, read each tiling cell's dictionary as
  `getTilingPatternIR` does; for a cell it would reject, either refuse
  the file as `too_complex` (pdf.js draws nothing for it, so no real file
  needs it) or charge it once per `scn`/`SCN` in the selecting stream
  (count them in `scan-content.ts` as `Do` and `gs` are). Add the K 200
  file to the heap alarm in `check-stamp-order.test.ts` with its time
  bound.

### V29-2: Fonts pdf.js loads for the probe are not charged: 10,000 font dictionaries run the survey out of 128 MB of heap

- Severity: major (a regression against `main`; present at `d80eb1e`)
- Finding: the probe keeps every font a resource map names, and pdf.js
  translates and keeps each one it sets (`loadFont`, cached for the
  document and not freed by `page.cleanup()`), about 20 KB of heap a
  font even with the font program emptied. The charge counts `Tf` as one
  operator and tracks only Type 3 fonts (`build-execution-graph.ts:250`,
  `readFonts` keeps fonts with `/CharProcs`); nothing bounds how many
  fonts pdf.js loads (`check-stamp-order.ts:341`).
- Evidence (one page whose content sets each of N Type 1 font
  dictionaries `<< /Type /Font /Subtype /Type1 /BaseFont /HelvN >>` and
  shows one character; `/tmp/v31/scripts/genF.py`):

  | Upload | 128 MB heap | Larger heap: CPU, peak |
  |---|---|---|
  | N 5,000, 549 KB | incremental, 3.8 s, 259 MB | |
  | N 10,000, 1.1 MB (190 KB with object streams) | **out of heap** after 3.5 s | 4.1 s, 540 MB, incremental |
  | N 20,000, 2.2 MB | **out of heap** | 14.2 s, 734 MB |

  `checkStampOrder` alone on N 10,000 ends with 246 MB of heap in use.
  On `main` the same file passes `/inspect` in 0.64 s with a 164 MB
  peak.
- Fix: count the distinct font dictionaries the execution graph reaches
  (every entry of every `/Font` map it lists, and graphics state
  `/Font` entries), refuse past a cap (real files measured here use a
  few dozen; 1,000 would leave room), or charge each against
  `heldOperators` at a fixed cost. Add the N 10,000 file to the heap
  alarm.

### V29-3: Counted `Do` edges make false cycles: a LibreOffice offer letter with a semi-transparent logo is refused at upload

- Severity: major (realistic file wrongly refused; it predates the
  branch: `main` refuses the same files at `/inspect`)
- Finding: LibreOffice writes one resources dictionary for every page
  and every form (`/Resources 17 0 R` on all of them), and a
  transparency group form `/TrN` around each semi-transparent image,
  whose content is `/ImN Do`. Since a `Do` may run any form its
  resources name (`build-execution-graph.ts:307`, `mode: 'any'`), each
  `/TrN` may run every other `/TrM`, and with two such forms the charge
  meets an open node and refuses (`measure-content-streams.ts:278`), so
  the file is `too_complex` on the incremental path and refused at
  `/inspect` on the rewrite. pdf.js never runs that cycle: the names
  are plain and point at images.
- Evidence (made with the installed LibreOffice from flat ODF,
  `/tmp/v31/lo`):

  | File | Survey | Rewrite |
  |---|---|---|
  | `header.pdf`: 4-page Writer letter, logo at 30% opacity in the page header (4 forms, each `/Im Do`) | `active_content` | **refused** `ERR_PDF_UNPROCESSABLE` |
  | `offer.pdf`: 1-page Writer letter, two images at 51% opacity | `active_content` | **refused** |
  | `trans.pdf`: Draw, semi-transparent shapes (forms with paths only) | `active_content` | accepted |
  | `header.pdf` with an open node treated as cut (mutation) | | accepted, pushes `[0,0,0,0]` |

  One transparent image passes (its form only reaches itself); two or
  more, or one repeated on several pages, fail.
- Fix: match a `Do` to its target when its operand is a plain name
  token directly before it (no `#` escape, comment or stream boundary
  between), which is how every producer measured writes it, and keep
  "any form in reach" only for a stream with a `Do` whose operand is
  not plain (V7-1's cases). True cycles stay refused. Alternatively
  treat a reached open node as cut, as pdf.js's `seenRefs` does, but do
  not memoize a value measured while an ancestor was open. Add
  `header.pdf`'s shape (a shared resources dict, several forms each
  drawing an image) to `stamp-incremental.test.ts` as accepted.

### V29-4: Two paths of the graph are not pinned by tests

- Severity: minor
- Finding: (a) with fonts named by a graphics state's `/Font` left out of
  the graph (`build-execution-graph.ts:311`, `...states.fonts`), all 30
  stamp tests pass, and the context rule is bypassed: a Type 3 font
  without resources set by `/GS1 gs` on two pages, with a popping `/X0`
  on page 2, becomes incremental and accepted, and pdf.js loses the stamp
  when page 2 is rendered first (stamp **0** on both paths; refused at
  `b7c8744`). (b) With the cell pages not packed
  (`build-stamp-probe.ts:227`), all tests pass: the V28-4 test's cell
  names no resource, so it is one node anyway. Thirty pages each with a
  distinct 40 KiB cell are incremental and stamped (240) at `b7c8744`
  and `too_complex` with the mutation.
- Fix: add the `/GS1 gs` two-page file to `ROUTED_PROBES`
  (`stamp-incremental.test.ts:219`) and the 30 distinct cells to the
  V28-4 test (`:329`).

### V29-5: The plan's graph and residual risk text misstate three details

- Severity: minor
- Finding: (a) "Resource maps are listed once each, however many
  contexts share them" (`plan.md:2742`): `listEntries`
  (`build-execution-graph.ts:176`) lists the map and adds its entries to
  the 262,144 cap on every call, before the per-map memo is consulted
  (`:198`, `:210`, `:236`, `:253`), and `readStates` and `readFonts` are
  called for every node with resources (`:308`, `:311`). The cap is
  therefore per context and map, so a shared map of M entries counts M
  times the nodes that read it; bounded, but not what the text says.
  (b) `chargeDocument`'s comment (`measure-content-streams.ts:325`)
  still says a stream that runs itself is refused. (c) "Accepted
  residual risk" (`plan.md:2836`) does not say that Type 3 glyph lists
  depend on the first loader's ancestor chain (`seenRefs`) for fonts
  with resources too, nor that this yields only a full or an empty
  glyph (glyph evaluator `ignoreErrors: false`), nor that a self-drawing
  form is still refused by the walk. The acceptance itself is
  reasonable: each case found is refused or draws less, never pops.
- Fix: memoize before listing and count each map once, or correct the
  sentence; fix the comment; add the three sentences.

## Other checks (no finding)

- Cost caps: the graph's node cap (8,192), entry cap (262,144), runs
  (60,000 and 300,000), nesting (64) and cell depth (4) refuse in under
  2 s on the shapes tried (2-cycles, self-selection, the verify-28 heap
  alarm set, a LibreOffice-shaped 40-page file with 400 groups:
  `ERR_PDF_TOO_MANY_PAGES` or `too_complex`). Charging and listing are
  bounded by the entry cap. Beyond V29-1 and V29-2 no upload up to
  100 MB was found that passes the caps and costs more than 30 s or
  128 MB.
- Real-shaped files (`/tmp/v26/corpus15`, child process, 128 MB of
  heap): 13 of 15 `incremental`, both matplotlib files included (their
  stamped pages render the QR in pdf.js, page 3 before page 2,
  `/tmp/v31/corpus`); the two `spike-out-unbalanced` files
  `content_unbalanced`. Dense 30-page files: 2.8 to 3.4 s wall, 3.0 to
  4.4 s CPU over four runs (`d80eb1e`: 3.1 to 3.6 s CPU), the rest under
  0.7 s.
- The soft mask group and cell probes of verify-28 and the Type 3
  `gs` `/Font` two-page probe are refused at `b7c8744`.

## Verdict

FAIL: three majors. The execution graph closes V28-1 to V28-6 for the
shapes verify-28 named, matches pdf.js 6.5.438's edge kinds and
resources, and every self-reference that is accepted keeps the stamp in
pdf.js, PDFium and poppler. But a tiling cell pdf.js rejects after
building it is charged once and built at every `scn` (V29-1, 175 s for
2.6 KB); fonts pdf.js loads for the probe are not charged at all
(V29-2, a 1.1 MB upload past 128 MB, which `main` reads in 0.64 s); and
the counted `Do` edges turn LibreOffice's shared resources into false
cycles that refuse an ordinary offer letter with a faded logo (V29-3).

## Response

Plan updated: Security analysis item 4 ("The execution graph", "Cost",
"Accepted residual risk") and Execution ("Verify-29 fixes"). One commit
for the code, tests and plan, and this Response in a second. Probes, harnesses and logs are in
`/tmp/v31/fix` (`real.mjs` stamps on both paths and counts the stamp's
dark pixels in pdf.js on `@napi-rs/canvas`; `mut.py` and `runmut.sh`
are the mutations below); verdicts and timings of single surveys use the
verifier's `/tmp/v31/scripts/survey.mjs` in a child Node process held to
`--max-old-space-size=128`.

### V29-1: cells pdf.js rejects after building them

`handleTilingType` builds the cell, then `getTilingPatternIR` throws
unless `/BBox` is four numbers enclosing an area (`lookupNormalRect`,
then a zero width or height), `/XStep` and `/YStep` are numbers, and
`/PaintType` and `/TilingType` are integers; `/Matrix` falls back to the
identity and never throws. Only a cell that passes is put in
`localTilingPatternCache`, and the cache is keyed by the reference the
pattern map names (`getByRef(rawPattern)`), so a cell named directly is
never cached either. `is-kept-tiling-cell.ts` reads a cell's dictionary
with exactly those conditions, plus "named by reference", and the graph
refuses (`too_complex`) any cell that fails them in a map read by a
stream that may select a pattern. The graph is the probe's on both
paths, so the incremental path routes such a file to the rewrite and the
rewrite refuses it at `/inspect` and `/fields`; the analysis copy keeps
no patterns, so it is unaffected. pdf.js draws nothing for such a cell,
so no stamp could depend on it.

| Upload | Before | After |
|---|---|---|
| 900 KiB cell, no `/XStep`, 1,000 `scn` (verifier's 2.6 KB file) | incremental, 174.7 s CPU | `too_complex`, 0.19 s CPU, 135 MB peak |
| same, 200 `scn` | incremental, 33.7 s | `too_complex`, 0.15 s |
| 600 KiB cell, valid, 20 `scn` (control) | incremental | incremental |

### V29-2: fonts pdf.js keeps

The graph now records every font dictionary a node's resources name,
of any type, directly or as a graphics state's `/Font` (pdf.js caches
by reference, or by the dictionary for a direct one, so distinct
dictionaries are what it translates). It refuses past 1,000 distinct
fonts in the document (`MAX_GRAPH_FONTS`), and past 200 that one page
may set through everything it may run, glyph procedures of its Type 3
fonts included (`MAX_PAGE_FONTS`, a walk from each page bounded by the
entry cap). The real-shaped files reach at most 4 a page and 4 in all
(15 files of `/tmp/v26/corpus15` and the three LibreOffice files; the
dense 30-page files 1). The analysis copy's graph applies the same caps,
so such a file is refused at upload on both paths.

| Upload | Before (128 MB heap) | After |
|---|---|---|
| 10,000 Type 1 fonts, 1.1 MB | out of heap | `ERR_PDF_UNPROCESSABLE`, 0.94 s CPU, 169 MB peak |
| the same with object streams, 190 KB | out of heap | `ERR_PDF_UNPROCESSABLE`, 1.09 s, 185 MB |
| 20,000 fonts, 2.2 MB | out of heap | `ERR_PDF_UNPROCESSABLE`, 1.72 s, 205 MB |
| 5,000 fonts | incremental, 3.8 s, 259 MB | `ERR_PDF_UNPROCESSABLE`, 0.68 s, 158 MB |

### V29-3: `Do` and `gs` matched by name

`scan-content.ts` now matches a `Do` or `gs` to its operand when the
operator is a token of its own right after a name token, with only
whitespace between: pdf.js's preprocessor then uses that name (with
more operands it drops those in front; with none it takes one left over
from an earlier operator, which is why every other case stays
unmatched). The name is decoded by `decodeNameBytes`
(`read-content-token.ts`), which follows pdf.js's `Lexer.getName` byte
for byte (`#xx`, a `#` before a non-hex byte, a `#x` before one, a `#`
at the end of the token). Resource map keys are decoded the same way
from the form pdf-lib writes (`PDFName.asString()`, where pdf-lib
escapes `#` itself), which is what pdf.js reads in the probe. A matched
`Do` is an edge to the form of that name (none for an image or a
missing name), a matched `gs` to the soft mask group of that state, run
with its own resources or the caller's, as many times as the name is
used. Every other `Do` or `gs` (glued to other bytes, after a comment,
number or bracket, or from an inline image on) keeps "any form or group
in reach". True cycles stay refused.

| File | Survey before | Survey after | Rewrite before | Rewrite after (pushes, stamp px in pdf.js) |
|---|---|---|---|---|
| `header.pdf` (4 pages, 30% logo) | `active_content` | `active_content` | refused | accepted, `[0,0,0,0]`, 491 / 484 / 529 / 528 |
| `offer.pdf` (two 51% images) | `active_content` | `active_content` | refused | accepted, `[0]`, 500 |
| `trans.pdf` (Draw) | `active_content` | `active_content` | accepted | accepted, `[0,0]`, 510 / 481 |

Both exports carry `/OpenAction`, so they go to the rewrite; the test
below builds the same shape without it, and it is incremental and
stamped. pdf.js's evaluator was read for both lookups: `paintXObject`
takes `xobjs.getRaw(name.name)`, `setGState` takes
`extGState.get(name)`, both on the running stream's resources.

### V29-4: tests

Added, each red on the old code or under the mutation named:

| Test | File | Red at `c8e8c5e` | Mutation (red) |
|---|---|---|---|
| a rejected cell 1,000 times, 10,000 fonts (both forms) and a form drawn 300 times as `/#46`, in 128 MB and under 2 s each | `check-stamp-order.test.ts` | yes (the child failed after 67 s) | cell check off; name decoding off |
| six rejected-cell dictionaries refused on both paths, a valid one accepted | `check-stamp-order.test.ts` | yes | cell check off |
| 200 / 201 fonts on a page, 5 / 6 pages of 199 | `check-stamp-order.test.ts` | yes | page cap off; document cap off |
| LibreOffice shape: shared resources, two groups drawing an image (one as `/Im#31`), and two soft masks setting a plain state; incremental, stamped (> 300 px on both pages), `/fields` pushes `[0, 0]` | `stamp-incremental.test.ts` | yes | `Do` matching off; `gs` matching off |
| `type3SharedByStateFont` in `ROUTED_PROBES`: the V27-2 font set by `/GS1 gs` on two pages | `stamp-incremental.test.ts` | no (the rule held) | graphics state fonts left out of the graph (V29-4 a) |
| 30 pages, each its own 40 KiB cell, beside the shared-cell case | `stamp-incremental.test.ts` | no | cell pages not packed (V29-4 b) |

Each mutation but the `gs` one (`/tmp/v31/fix/mut.txt`) failed exactly
the tests named and no other of the 34 in the three stamp test files;
the `gs` one was run against the LibreOffice test alone. Every file was
restored after.

### V29-5: text

(a) `listEntries` now reads each map once (`readListing`, which also
builds the by-name index), but still counts its entries against the
262,144 cap on each context that reads it, because that count is what
bounds the edges every node holds, and so the new per-page font walk;
the plan now says so instead of "listed once each". (b) The
`chargeDocument` comment says what it refuses: caps, undecodable
streams, a graph past its caps, and cycles of two or more; a stream
naming itself is charged without that edge. (c) "Accepted residual
risk" now names the Type 3 glyph cache built with the first loader's
`seenRefs` (fonts with resources too), that a cut empties the whole
glyph (`ignoreErrors: false`), so a viewer draws less and the probe
refuses, and that a self-drawing form is refused by the walk.

### Real-shaped files and timings

`/tmp/v26/corpus15`, survey in a 128 MB child, then stamped on both
paths (`/tmp/v31/fix/real-final.txt`, `real-dense.txt`):

| File | Survey | Incremental stamp px | Rewrite pushes, stamp px |
|---|---|---|---|
| chrome-agreement | incremental | 488 / 510 | `[0,0]`, 489 / 508 |
| chrome-offer | incremental | 507 to 540 | `[0 x5]`, 469 to 518 |
| dense-30, dense-30-objstm | incremental | 526 to 610 (30 pages each) | `[0 x30]`, 546 to 617 |
| libreoffice-draw, -offer, -writer (no action) | incremental | 509; 484 to 498; 532 | `[0]`; `[0 x5]`; `[0]` |
| matplotlib-multipage, -type3, -type42 | incremental | 1,300 to 2,344 (QR over plot) | `[0 ...]`, 1,305 to 2,337 |
| reportlab-contract, -shading | incremental | 501 to 528; 3,939 / 514 | `[0,0,0]`; `[0,0]` |
| unbalanced | incremental | 535 | `[3]`, 485 |
| spike-out-unbalanced.current, .form | `content_unbalanced` | | `[0,3,0]`, `[0,3]`, all stamped |

13 of 15 incremental, the other two stamped through the rewrite, and
the two LibreOffice files of `/tmp/v31/lo` stamped through the rewrite.
Dense 30-page survey, three runs each: `dense-30` 2.66 to 2.69 s wall,
3.48 to 3.50 s CPU; `dense-30-objstm` 2.39 to 2.54 s wall, 2.87 to 3.01
s CPU (verify-29: 2.8 to 3.4 s wall, 3.0 to 4.4 s CPU); every other
real-shaped file under 0.4 s CPU.

Checked and not a finding: pdf-lib decodes only upper-case `#XX` in
names, so a key spelled `/X#6f` is `X#6f` in the probe and `Xo` to
pdf.js in the original. Probed with a form that pops four states drawn
as `/Xo Do`: the probe's missing name fails the page, so the file goes
to the rewrite and is refused there (`/tmp/v31/fix/hex`); spelled
`/X#6F`, it is stamped through the rewrite with pushes `[4]`.

### Runs

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 48 files, 366 tests (362 before) |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 6 of 6 `@critical` |

No wrangler, workerd, webhook-receiver or vite process left running.
