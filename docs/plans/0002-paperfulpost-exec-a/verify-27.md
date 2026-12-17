# Verification 27: Plan 0002 paperfulpost exec A (verify-26 fixes, probe by role)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Revision: streaming upload and incremental stamping", Caps, Security analysis item 4, Open question IV, Execution "Verify-26 fixes" |
| Commit | `2243d3c` on `claude/streaming-pdf`, PR 9 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write `2243d3c`) |
| Date | 2026-12-16 |
| Verdict | FAIL (0 blockers, 3 majors, 2 minors) |

Scope, as briefed: check that each V26-1 to V26-4 fix closes its finding
and goes red when reverted; look for any remaining way pdf.js 6.5.438
reads the probe (`build-stamp-probe.ts`) differently from the file the
signer gets, so the probe passes and the signer's pdf.js loses the stamp;
check the font set paths; assess the new `pushes` contract between
`/fields`, the API and `/stamp`; try to exceed the probe's cost bounds
with small uploads; judge the `regroup-stream.test.ts` timing; confirm the
real-shaped files.

## Runs

On `2243d3c`, tree clean:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 48 files, 357 tests, 50.2 s |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 6 of 6 `@critical` |

Probes were throwaway test files (`src/pdf-worker/zz-v28*.test.ts`, kept
under `/tmp/v28/zz`) and scripts under `/tmp/v28/scripts`, removed from
the tree before the runs above and before the mutation runs. Every
mutation was restored with `git checkout`; `git status` was clean before
this file was written, and no wrangler, workerd, webhook-receiver or vite
process was left running. Viewers: pdf.js 6.5.438 on `@napi-rs/canvas`
(through unpdf as `countDarkPixels`, which opens a fresh document per
page, and through `pdfjs-dist` with `cMapUrl` and `standardFontDataUrl`
set, rendering pages in a chosen order in one document,
`/tmp/v28/scripts/seq.mjs`), PDFium through `pypdfium2`, poppler
`pdftoppm`, 72 dpi. Pixel counts are dark pixels in the 150 x 80 pt
bottom-right stamp corner of a stamped caller page. CPU is Node
`process.cpuUsage` around the pdf Worker app called in process; peak RSS
is the test process's `ru_maxrss` (vitest `--pool=forks`, baseline 214
MB for a trivial probe).

## Fix verification

Each change reverted or mutated alone by a scripted edit
(`/tmp/v28/scripts/mutate.py`), then `check-stamp-order.test.ts`,
`stamp-incremental.test.ts`, `stamp-pdf.test.ts`,
`survey-pdf-stream.test.ts` and `pdf-worker.test.ts` run (40 tests), then
restored.

| Finding | Mutation | Result |
|---|---|---|
| V26-1 | `copyDict` drops `/FontDescriptor`, `/ToUnicode`, `/CIDToGIDMap`, `/FontFile*` in every dict, as `ba96942` did | red, 2 tests |
| V26-1 | A stream `/Encoding` replaced in every role | red, 2 tests |
| V26-1 | Font descriptor kept (the aliasing hole) | red |
| V26-1 | Data streams copied with their bytes | red |
| V26-2 | `setGState` fonts not walked (`check-stamp-order.ts:212`) | red, 2 tests |
| V26-3 | No `page.cleanup()` | red (heap alarm) |
| V26-3 | Operator budget off; total cap x1000; held cap x1000; cells not charged | red, each |
| V26-3 | `/stamp` ignores the pushes; `/fields` answers all 0; `/fields` without the check | red, 3 tests each |
| V26-4 | Glyph and cell sentinel not checked; cells not queued; probe decode cap x1000 | red, each |
| V26-4 | Marker transform and count checks both removed (`check-stamp-order.ts:137`, `:240`) | **green** (V27-5) |

V26-1, V26-2 and V26-4's other rules are closed and pinned. V26-3 is
closed for the shapes verify-26 named (the alarm reproduces), but two new
shapes pass the budget (V27-3).

## Probe against reality

Same harness as verify-26: each probe draws a square, and its hostile
part pops past its glyph or throws in pdf.js's canvas. Same file, stamped
both ways, pdf.js stamp corner (control: 484 incremental, 521 rewrite):

| Probe | Survey | Rewrite (`/inspect`, `/fields`, `/stamp`) | pdf.js | PDFium / poppler |
|---|---|---|---|---|
| Tiling cell selected by `/CSP cs` with `/ColorSpace << /CSP /Pattern >>`, cell holds `0 0 1 1 re f ID` | incremental | accepted, pushes `[0]` | **render throws** "Should not call beginImageData", both paths | 476 / 490, 484 / 484 |
| Same, cell sets Type 3 font A (no `/Resources`) with the cell's `/X0` (`Q Q Q Q 0 0 1 1 re W n`); page text in A with a benign page `/X0` | incremental | accepted | **0**, both paths | 455 / 456, 488 / 491 |
| Same with `/CSP [/Pattern]` | incremental | accepted | **0**, both paths | 489 / 493, 472 / 478 |
| Control: same cells selected by `/Pattern cs` directly | `content_unbalanced` | refused at upload | | |
| Two caller pages share Type 3 font A (no `/Resources`); page 1's `/X0` benign, page 2's pops | incremental | accepted, pushes `[0,0]` | pages in order 1, 2, 3: drawn (491, 512); page 3 first: **0 on both pages**, both paths | 477, 461 / 487, 459 |

Tried and not a finding:

- Fonts without a descriptor. In 6.5.438 `translateFont` gives a Type 3
  or composite font without one `Dict.empty`, and a simple font loads its
  standard metrics; only Type 3 fonts (and Type 0 fonts with a Type 3
  descendant) run glyph procedures, and `preEvaluateFont` hashes only
  fonts with a descriptor, so the probe aliases nothing. A Type 3 font's
  descriptor in the real file can only make its load fail (`invalid font
  name`), which runs fewer glyphs than the probe.
- Type 0 with a Type 3 descendant and `/CharProcs` on the Type 0 dict:
  with `/Identity-H` and with an embedded CMap (probe: `/Identity-H`) the
  popping glyph is caught (`content_unbalanced`, refused at upload). With
  predefined CMaps the probe cannot load (`/H`, `/90ms-RKSJ-H`,
  `/UniJIS-UCS2-H`), pdf.js with CMaps loaded still draws the stamp (478
  to 528): the glyph is chosen by the code, not the CID, and those codes
  name no glyph.
- Emptied function streams: axial shadings with a Type 4 or Type 0
  function, by `sh` and as a shading pattern, stay incremental and draw
  the stamp (494 to 519). Where emptied data makes pdf.js stop a stream,
  the sentinel fails the page (fails closed).
- A form whose `/Subtype` is an indirect `/Form`: the probe empties it as
  data, pdf.js runs it as a form with no sentinel, the page fails closed.
- Image masks, soft mask `/TR` and group `/CS`: `maxImageSize` 0 removes
  every image op in the probe and the real paint paths balance their
  saves; `/TR` and a group's colour space change no operator, and a real
  file that fails to parse them stops its stream early, which only pops
  less.
- Font set paths (item 3): in 6.5.438 the canvas sets a font only in
  `setFont`, reached from the `setFont` operator and from `setGState`'s
  `Font` entry, and both are walked, inside glyphs and cells too. The gap
  is not where a font is set but which resources its glyph lists are built
  with (V27-1, V27-2).

## The pushes contract (item 4)

`/fields` returns `pushes` (`create-pdf-app.ts:106`), the API checks
them with the fields answer (`pdf-worker-contract.ts:503`: one a page,
integers 0 to 24, page count matching) and sends them back in
`x-pdf-pushes` (`:537`), which `/stamp` parses with the same schema and
`stampPDF` checks against the page count (`stamp-pdf.ts:132`). No new
trust: the values come from the pdf Worker and are consumed by the pdf
Worker, on the same bytes, in one create call (`ResolvedDocument` to
`stampDocument`, `create-signature-request.ts:258`); a compromised pdf
Worker could already return any stamp. The header cannot be set by a
caller: the pdf Worker has no route (`workers_dev` and `preview_urls`
false), it is reached only through the `PDF` service bindings of the API
and dev intake Workers, and the only code that builds the header is
`createPDFWorkerClient.stampPDF`, from a validated answer. Not a finding.

## Findings

### V27-1: The probe drops named colour spaces, so tiling patterns selected through them never run there

- Severity: major
- Finding: the probe copies resources under the skeleton's closed
  `resources` role (`build-stamp-probe.ts:102`,
  `assign-skeleton-roles.ts:37`, `:50`), which keeps no `/ColorSpace`.
  In pdf.js 6.5.438 a missing named colour space parses as gray
  (`ColorSpaceUtils.#parse`, "Unrecognized ColorSpace"), so `/CSP cs /P0
  scn` becomes `setFillTransparent` and the tiling pattern is never
  built: its cell is never queued and nothing it loads is loaded. In the
  signer's file `/CSP` is `/Pattern`, the cell is built (`handleColorN`),
  and its content runs. Two consequences: a cell operator the canvas
  throws on ends the render before the stamp, and a Type 3 font without
  `/Resources` first loaded inside the cell gets the cell's resources for
  its glyph lists (`loadType3Data`, `dict.get("Resources") || resources`,
  cached per font for the document), so the page's later text in that
  font runs glyphs the probe never built. Both paths are affected; the
  plan's "what the probe drops (... the skeleton's unwalked colour
  spaces ...) moves no graphics state" (Security analysis item 4,
  Fidelity) does not hold for pattern selection.
- Evidence: first three rows of the table above (stamp 0 or a thrown
  render in pdf.js, drawn in PDFium and poppler), and the `/Pattern cs`
  control, which the check refuses.
- Fix: copy `/ColorSpace` into the probe's resource dicts by value (data
  streams emptied, as for every other data stream), so pdf.js selects the
  same patterns; and, independent of colour, queue every tiling pattern
  listed in a reachable `/Pattern` map for `checkIsolated` so a cell
  never runs unchecked. Add both cell probes to the routed probes in
  `stamp-incremental.test.ts` and the rewrite test in
  `stamp-pdf.test.ts`. The font half is closed by V27-2's fix.

### V27-2: A Type 3 font without its own resources is checked with only the first context the probe loads it in

- Severity: major
- Finding: pdf.js builds a Type 3 font's glyph lists once per document,
  with the resources of wherever it is first loaded when the font has no
  `/Resources`. The probe loads pages in order and checks each font once
  (`check-stamp-order.ts:265-275`, `checkedFonts`); a viewer loads pages
  in the order it shows them. pdf.js's viewer restores the last page a
  reader viewed, follows `#page=` links and renders where the reader
  scrolls, so a font shared by two pages, whose glyph draws `/X0` and
  each page names a different `/X0`, is checked with page 1's and drawn
  with page 2's whenever page 2 is rendered first. Then the stamp is lost
  on every page in that font, including page 1. `measure-content-streams.ts`
  already charges such glyphs once per context (`chargeInContexts`); the
  probe does not check them per context.
- Evidence: last row of the table above: incremental and rewrite
  accepted; pdf.js rendering pages 1, 2, 3 in order draws both stamps,
  rendering page 3 first draws neither (0 and 0).
- Fix: send to the rewrite and refuse there (`content_unbalanced`) any
  Type 3 font (or Type 0 font with `/CharProcs`) without `/Resources` that
  is reached from more than one resources dict, pattern cells included; or
  give the probe one copy of such a font per context, with that context
  written in as its `/Resources`, so every list a viewer could build is
  checked. Add the two-page probe, rendered page 3 first.

### V27-3: Two shapes still pass the operator budget: nested patterns and a cell inside a repeated form

- Severity: major
- Finding: (a) pdf.js caches a tiling pattern's operator list per stream
  (`LocalTilingPatternCache`), so a cell that uses a nested pattern ten
  times holds ten references to one list. `queuePattern`
  (`check-stamp-order.ts:159-160`) pushes the list once per reference and
  `checkIsolated` walks each, so nesting d deep with fan-out f costs f to
  the power d-1 walks in our walker, from a few kilobytes. (b) Cells are
  charged once per page (`measure-content-streams.ts:341`, `:389`), but
  pdf.js builds a cell's operator list again in every
  `getOperatorList` call, and each form draw is one: a small form naming
  a cell, drawn N times, makes pdf.js build and hold the cell N times
  while the budget counts it once.
- Evidence (survey, in process; all `incremental`):

  | Upload | CPU (wall) | Peak RSS |
  |---|---|---|
  | Nested patterns, depth 8, fan-out 10, 3.7 KB | 2.4 s | |
  | depth 9, 4.1 KB | 24.2 s | |
  | depth 10, 4.6 KB | 233 s (234 s) | |
  | 70 KiB cell of path operators named by a form drawn 10 times, 1.1 KB | 0.65 s | 214 MB |
  | same, drawn 100 times, 1.6 KB | 4.8 s (3.1 s) | |
  | same, drawn 300 times, 2.8 KB | 9.8 s (6.9 s) | 3,067 MB |

  The Worker's limits are 30 s of CPU and 128 MB of heap; each upload
  above 24 s or 128 MB ends the isolate. The rewrite path runs the same
  check at `/inspect` and `/fields`.
- Fix: walk each distinct operator list once (a `WeakSet` of lists
  already checked; the check of a cell's list does not depend on where it
  is used). Charge a cell inside the charge of each stream whose resources
  name it (in `chargeStreamWith`, so a form's draws multiply it, as they
  multiply the form), not once per page. Extend the heap alarm in
  `check-stamp-order.test.ts` with the depth-10 nest and the 300-draw
  file.

### V27-4: The regrouping test's 1 s margin measures load, not the regression

- Severity: minor
- Finding: `regroup-stream.test.ts:48` subtracts two wall timings of an
  8 MiB byte-at-a-time stream and requires the difference under 1 s; under
  the child-process heap alarm it measured 1.12 s once (Response,
  verify-26). The regression it guards (V23-4) cost 13 s, and the chunk
  size assertion on the line above already goes red if regrouping is
  removed.
- Fix: loosen the bound to 5 s, which still catches 13 s, or keep the
  chunk-size assertion as the alarm and drop the timing.

### V27-5: The marker test does not pin the transform or the count

- Severity: minor
- Finding: with both the transform check (`check-stamp-order.ts:137`) and
  the count check (`:240`) removed, all 40 tests pass. The marker test
  (`check-stamp-order.test.ts:146`) draws the marker inside the caller's
  form, which `frames.length !== 0` refuses before either check, so the
  Response's "Marker transform and count not checked (together)" red is
  the frame check's. The count is what notices pdf.js not reaching our
  page content's marker at all.
- Fix: a test whose probe page never reaches the marker (for example the
  marker's count asserted on a list with the marker op removed, through a
  test seam on `checkPage`), or drop the transform check as unreachable
  and say so in the comment.

## Other checks (no finding)

- Real-shaped files (`/tmp/v26/corpus15`): 13 of 15 surveyed
  `incremental` and stamped; `spike-out-unbalanced.current` and `.form`
  surveyed `content_unbalanced`, were accepted by `/inspect` and
  `/fields` and stamped by the rewrite with `/fields`'s pushes. Each
  stamped caller page differs from its original in pdf.js by 687 to 745
  pixels on unshrunk pages and about 122,000 on the shrunk dense pages,
  so the stamp is drawn. Survey CPU: dense 30-page files 3.2 and 3.4 s,
  the rest at most 0.4 s.
- Cost of the verify-26 shapes: the alarm test in
  `check-stamp-order.test.ts` passes and goes red under each budget
  mutation; I found no way past the per-page byte cap or the held cap
  other than V27-3.

## Verdict

FAIL: three majors. The verify-26 fixes are in place and pinned by tests
(one minor gap, V27-5), the pushes contract grants no new trust, and 13
of 15 real-shaped files stay incremental. But the probe still differs
from the signer's file where pdf.js decides what to load: a pattern
selected through a named colour space never runs in the probe (V27-1),
and a Type 3 font without resources is checked in one context while a
viewer may build it in another (V27-2); either hides the stamp in pdf.js
on both paths. And two shapes of a few kilobytes take the survey past
the Worker's CPU or memory limit (V27-3).

## Response

Plan updated: Security analysis item 4 (the probe, the walk, what fails a
page, fidelity, cost, and a new "Accepted residual risk" paragraph) and
Execution ("Verify-27 fixes"). As briefed, rare constructs are refused
rather than simulated more closely, and every rule runs in
`checkStampOrder`, so it applies on both paths: an incremental file goes
to the rewrite, and the rewrite refuses it at `/inspect` and `/fields`
(`ERR_PDF_UNPROCESSABLE`).

### V27-1: every tiling cell is built and walked, however it is selected

- Colour spaces are not copied into the probe. On the incremental path
  the probe is built from the skeleton, whose resources keep none, so a
  copy would exist on the rewrite path only; and even copied, an emptied
  Type 4 tint function makes a `[/Pattern [/Separation ...]]` space fail
  to parse in the probe while it parses in the signer's file. Instead
  the probe selects every cell itself: after the caller's pages it has
  one more page (`addCellPage`, `build-stamp-probe.ts`) of forms that
  select each tiling cell in reach (`list-tiling-cells.ts`) by `/Pattern
  cs /Name scn`, each form under the resources the cell would be
  selected with: a page's, a form's, a soft mask group's, a Type 3
  font's own, and a cell's own merged over its selector's as pdf.js's
  `Dict.merge` does (`merge-pattern-resources.ts`: per top-level key, the
  cell's entry wins). `check-stamp-order.ts` walks that page as an
  isolated list, so each cell's operators (inline images, bare `ID`,
  surplus restores, Type 3 text and its glyphs) are checked whether or
  not the page's flow builds it. This is the "simpler acceptable"
  rule, applied by pdf.js itself.
- Tests: `tilingCellByNamedSpace` (bare `ID` in a cell selected by `/CSP
  cs`) and `tilingCellPoppingByNamedSpace` routed in
  `stamp-incremental.test.ts`; both refused at `/inspect` in
  `stamp-pdf.test.ts`. Red on `bc53360` (incremental, accepted) and red
  with the cell page turned off.

### V27-2: Type 3 fonts whose glyphs depend on the first context are refused

- `measure-content-streams.ts` already records, for each Type 3 font,
  every resources dictionary it is named in; tiling cells are now charged
  with their merged resources, so a font reached inside a cell records
  that merged set as a context of its own. `chargeStampProbe` reports a
  font without `/Resources` whose glyph procedures contain a `/` (every
  operator that reads a resource takes a name) and that has two or more
  contexts; `checkStampOrder` answers `content_unbalanced`. A glyph
  without a name cannot read resources, so its lists are the same in
  every context: matplotlib's fonts (no `/Resources`, no names, shared by
  pages that draw a hatch cell) stay incremental.
- Other per-document caches, read in pdf.js 6.5.438's evaluator:
  `fontCache` (Type 3 glyph lists: this rule), `globalColorSpaceCache`
  (a colour space cached by reference: colours only; whether `scn`
  builds a pattern is decided from the `cs` operand, a name parsed per
  operator list), `globalImageCache` and the function cache (no
  operators). Forms, tiling cells (`LocalTilingPatternCache`), graphics
  states and shadings are cached per operator list only. None other
  builds operators whose result depends on the first context.
- Tests: `type3SharedByPages` (the verifier's two-page file) and
  `type3InPageAndCell` routed; the two-page file refused at `/inspect`;
  the same shape with a glyph that names nothing stays incremental and
  is stamped by the rewrite (over 300 dark pixels), and with a hatch
  cell whose text uses the font stays incremental. Red on `bc53360`,
  red with the rule off, and the plain cases red with the name
  exemption off.

### V27-3: each list walked once, cells charged per selecting stream, depth capped

- `queuePattern` keeps a `WeakSet` of lists already queued: pdf.js names
  one cached cell list wherever a cell is selected again, and the check
  of a list does not depend on where it is named. Our walk of pdf.js's
  lists is also capped at 3 million operators in all (`too_complex`), a
  backstop to the charge.
- A tiling cell is charged inside the charge of each stream whose
  content may select it (`scn` or `SCN` anywhere in its bytes), with the
  cell's resources merged over that stream's. Since a form's charge is
  counted once per draw, its cells are too, as pdf.js builds them once
  per operator list; nested cells are charged inside their parent's
  build, so fan-out multiplies. Merged dictionaries are made once per
  distinct set of entries, so charges are memoized and the computation
  stays bounded. A cell selected inside its own build is skipped, as
  pdf.js skips the circular reference.
- Tiling cells nested more than 4 deep are refused (`too_complex`) by
  both the cell search and the charge. Forms are not depth-capped: their
  charge was already multiplicative (largest form per `Do`, times the
  draws) and pdf.js inlines their lists, so our walk is linear in what
  pdf.js produced.
- Measured in process (survey CPU): nested cells, fan-out 10, depth 3
  and 4 `incremental` 0.08 and 0.11 s; depth 5, 9 and 10 `too_complex`
  0.07 to 0.08 s (before: 24.2 s and 233 s at 9 and 10); depth 5 fan-out
  40 0.08 s. The 70 KiB cell in a form drawn 10 times `incremental` 0.67
  s, 100 and 300 times `too_complex` 0.14 and 0.13 s (before: 4.8 s and
  9.8 s, 3,067 MB).
- Tests: the heap alarm in `check-stamp-order.test.ts` (child process,
  128 MB of heap) now also surveys a four-deep nest whose innermost cell
  holds 2,000 lines of path operators (`incremental`), the depth-9 and
  depth-10 nests and the cell in a form drawn 300 times (`too_complex`),
  each under 2 s of CPU. Red on `bc53360` (the child timed out at 120 s),
  and red with each of: the `WeakSet` off (the four-deep nest turns
  `too_complex` on the walk cap), the depth cap at 1000, cells not
  charged per stream.

### V27-4: the regrouping timing

- `regroup-stream.test.ts` now allows 5 s, which still catches the
  13 s regression; the chunk-size assertion above it stays the alarm.

### V27-5: the marker transform check removed, the count pinned

- The transform check is gone, with the reason in the header of
  `check-stamp-order.ts`: the page's 25 restores bring the transform back
  to the identity our first `q` saved unless the caller pops past it,
  and that is 26 pops, past `MAX_SURPLUS_RESTORES`, which the deficit
  check fails first. The marker must still be seen outside the caller's
  form (the existing marker test) and exactly once.
- `checkPageList` exposes the page check on a given list for its test:
  a hand-built list of our scaffold passes with the marker once and
  fails with it absent or twice. Red with the count check removed.

### Real-shaped files

`/tmp/v26/corpus15`, survey then stamp: unchanged. 13 of 15
`incremental` (both matplotlib files, which use Type 3 fonts without
resources and a hatch cell, included: their probes now have the cell
page, 2 and 6 pages, and pass); the two spike files `content_unbalanced`
and stamped by the rewrite. Survey CPU: dense 30-page files 3.38 and
3.50 s, the rest at most 0.37 s.

### The verifier's probes

Rerun from `/tmp/v28/zz/zz-v28.test.ts`: all five cell and font probes
of the table above are now `content_unbalanced` and refused at
`/inspect`; the control and the probes listed as not a finding
(shadings with emptied functions, Type 0 with predefined CMaps) stay
incremental and draw the stamp on both paths (484 to 543 dark pixels),
and the two Type 0 probes with `/CharProcs` and an embedded or Identity
CMap stay routed.

### Runs

`pnpm typecheck` and `pnpm lint` pass; `pnpm test` 360 of 360;
`pnpm test:concurrency` 5 of 5; `pnpm test:e2e --trace off` 6 of 6. No
wrangler, workerd, webhook-receiver or vite process left running.
