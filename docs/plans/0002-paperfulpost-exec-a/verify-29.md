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
