# Verification 26: Plan 0002 paperfulpost exec A (verify-25 fixes, pdf.js decides)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Revision: streaming upload and incremental stamping", Caps, Security analysis item 4, Open question IV, Execution "Verify-25 fixes" |
| Commit | `680e5e0` on `claude/streaming-pdf`, PR 9 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write `680e5e0`) |
| Date | 2026-12-16 |
| Verdict | FAIL (0 blockers, 3 majors, 1 minor) |

Scope, as briefed: check that each V25-1 to V25-7 fix closes its finding
and goes red when reverted; look for any way pdf.js renders the real
stamped file differently from the probe (`build-stamp-probe.ts`), so the
probe passes and the signer's pdf.js loses the stamp; compare the
simulator (`check-stamp-order.ts`) with pdf.js 6.5.438's
`CanvasGraphics`; measure what the probe costs at upload; confirm the
real-shaped files; render the stamped output of the verify-25 probes.

## Runs

On `680e5e0`, tree clean:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 47 files, 351 tests, 44.8 s |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 6 of 6 `@critical`, including the full prototype loop |

Probes were throwaway test files (`src/pdf-worker/zz-v27*.test.ts`) and
scripts under `/tmp/v27`, removed from the tree before the runs above.
Every mutation was restored with `git checkout`; `git status` was clean
before this file was written, and no wrangler, workerd, webhook-receiver
or vite process was left running. Viewers: pdf.js 6.5.438 on
`@napi-rs/canvas` (through unpdf as `countDarkPixels`, and through
`pdfjs-dist` with `cMapUrl` and `standardFontDataUrl` set, as a viewer
has them), PDFium through `pypdfium2`, poppler `pdftoppm`, 72 dpi. Pixel
counts are dark pixels on page 2 of the stamped file: the 100 x 100 pt
square each probe draws, then the 150 x 80 pt bottom-right stamp corner.
CPU is Node `process.cpuUsage` around the pdf Worker app called in
process (it includes V8's helper threads; wall time is given too); RSS
peaks were sampled every 5 ms from a worker thread.

## Fix verification

Each change reverted or mutated alone by a scripted edit, then
`stamp-incremental.test.ts`, `stamp-pdf.test.ts`,
`survey-pdf-stream.test.ts` and `pdf-worker.test.ts` run (34 tests), then
restored.

| Finding | Mutation | Result |
|---|---|---|
| V25-1, V25-2 | Deficit ignored, pushes always 0 (`check-stamp-order.ts:232`) | red, 3 tests |
| V25-2 | Cap of 24 not applied (`:231`) | red |
| V25-1 | Form sentinel not checked (`:129`) | red |
| V25-4 | Throwing operators ignored (`:203`) | red |
| V25-1 (b) | Pops past a group, glyph or cell allowed (`:114`); empty-stack pop inside one allowed (`:109`) | red, both |
| V25-1 (b) | `formsMayBeGroups` ignored (`:122`) | red |
| V25-1 (b) | Type 3 glyph lists not read (`:238`) | red |
| V25-1 | Probe without the sentinel ending (`build-stamp-probe.ts:130`) | red, 24 tests |
| V25-2 | `/inspect` does not run the check (`create-pdf-app.ts:95`) | red |
| V25-2 | Rewrite pushes always 0 (`stamp-pdf.ts:127`) | red |
| V25-1 | Survey pushes always 0 (`survey-pdf.ts:54`) | red |
| V25-7 | Tail restores once (`stamp-incremental.ts:117`) | red |
| V25-3 | Probed page cap 1 MiB raised to 4 MiB (`check-stamp-order.ts:270`) | red (time bound) |
| V25-5 | `fitsTail` does not charge resources (`survey-pdf.ts:43`) | red |
| (new rules) | Glyph and cell sentinel not checked (`:221`); cells not queued (`:149`); marker transform and count not checked (`:139`, `:229`); `/fields` does not run the check (`create-pdf-app.ts:102`); probe total cap x1000 (`build-stamp-probe.ts:43`); walk cap 8M to 8 billion (`:47`); images not stubbed (`build-stamp-probe.ts:139`) | **green**, each alone (V26-4) |

V25-6 (level 1 deflate) was read, not re-measured. The verify-25 probes
from `/tmp/v26/in`, stamped and rendered on all three viewers (stamp
corner, pdf.js / PDFium / poppler):

| Probe | Incremental | Rewrite |
|---|---|---|
| control | incremental, 533 / 481 / 486 | accepted, 496 / 459 / 464 |
| `inline_early_string`, `inline_late_string` | incremental, 510 and 490 / 479 and 455 / 487 and 459 | accepted, 491 and 511 / 458 and 470 / 458 and 474 |
| `form_repeat`, `form_repeat_clip` | `content_unbalanced` | accepted, 464 and 493 / 436 and 452 / 437 and 454 |
| `type3_repeat`, `smask_repeat`, `bare_id_comment(_clip)`, `surplus30(_clip)` | `content_unbalanced` | refused at upload |

V25-1 to V25-7 are closed for the cases they named: the Response's table
reproduces, and every probe that verify-25 lost now either draws the
stamp in all three viewers or is refused. The probe itself is not the
file the signer gets, though, in two ways that matter (V26-1, V26-2), and
pdf.js's work on it is not bounded as the plan says (V26-3).

## Probe against reality

Each probe draws the square, then hides the stamp in pdf.js by a form,
glyph or state that pops past the caller's form and clips the page state
to 1 pt (`Q Q Q Q 0 0 1 1 re W n`). Same file, stamped both ways, live
mode (control: 513 incremental, 511 rewrite in this run):

| Probe | Incremental | Rewrite | PDFium / poppler |
|---|---|---|---|
| XObject named `/ToUnicode`, drawn by `/ToUnicode Do` | incremental, 10000 / **0** | accepted, 10000 / **0** | 10000 / 485, 10000 / 480 |
| XObject named `/FontFile2` (also `/FontFile`, `/FontFile3`) | incremental, **0** | accepted, **0** | 459, 469 |
| XObject named `/CIDToGIDMap` | incremental, **0** | accepted, **0** | 488, 495 |
| XObject named `/Encoding` (a stream, so replaced by a name) | incremental, **0** | accepted, **0** | 464, 473 |
| Type 3 font named `/FontFile`, glyph pops | incremental, **0** | accepted, **0** | 463, 465 |
| Type 3 font set by `/G1 gs` (`/Font [5 0 R 12]`), glyph pops | incremental, **0** | accepted, **0** | 468, 473 |

pdf.js through `pdfjs-dist` with CMaps and standard fonts gives the same
0 on every bold row. PDFium and poppler draw the stamp on every row.

Tried and not a finding:

- Fonts and CMaps: a Type 0 font with a Type 3 descendant and a
  predefined CMap (`/UniJIS-UCS2-H`), whose CMap the probe cannot load:
  pdf.js with CMaps loaded does not run the glyph either (stamp drawn).
  Other fonts emit the same operators with or without their programs.
- Text clip left open (`BT 7 Tr ... Tj`, no `ET`, plain and Type 3
  fonts): pdf.js keeps `pendingTextPaths` across restores and applies it
  at the next `ET`, which is the stamp's hint text; pdf-lib wraps that
  text in `q ... Q`, so the clip is dropped before anything else is drawn
  (stamp 479 and 501, drawn).
- Duplicate keys in an `/XObject` map, in both orders: the probe and the
  real file agree (one is `content_unbalanced`, the other draws).
- Decoding: pdf.js 6.5 reads content Flate through `DecompressionStream`
  and falls back to its own decoder on any error; the probe's content is
  decoded by pako. Every difference found (truncated data, checksum,
  trailing bytes) makes pdf.js read a prefix of what pako read, which
  pops no more states. `/BrotliDecode`, which pdf.js 6.5 reads, is
  refused by our decoder.
- Optional content: the stamped file's catalog has no `/OCProperties`,
  so pdf.js's `isVisible` is true for every group and the canvas's
  `contentVisible` guard on forms and groups never applies.
- Sentinel and marker: both are nine-digit values drawn per run, and the
  ending only changes how pdf.js reads content that ends inside a string,
  inline image, array or dictionary, all of which fail the check.
- Image painting: with `maxImageSize` 0 the probe has no image
  operators, and pdf.js 6.5's paint paths balance their own saves; a
  canvas exception in painting is still unchecked (Response, "Left
  open"), not probed further here.

## Simulator against CanvasGraphics

Read against `pdfjs-dist/build/pdf.mjs` 6.5.438 (unpdf bundles the same
version): `save`, `restore` (ignored on an empty stack, except that in
soft mask mode it ends the mode), `paintFormXObjectBegin/End`,
`beginGroup/endGroup` (a soft mask group's end also restores),
`showType3Text` (a `save`/`restore` around each glyph's list), tiling
patterns (each cell runs on a new `CanvasGraphics`, so the simulator's
edge rule there is only conservative), and the two
`unreachable("Should not call ...")` operators. The simulator matches
for every list it walks. What it does not walk is the gap in V26-2:
glyph lists are gathered only from `setFont`, while pdf.js's canvas also
sets a font from `setGState`'s `Font` entry (`pdf.mjs:10316`).

## Findings

### V26-1: The probe drops any key named like a font program, so a caller resource by that name is missing only in the probe

- Severity: major
- Finding: `copyDict` (`build-stamp-probe.ts:98-107`) removes
  `/FontFile`, `/FontFile2`, `/FontFile3`, `/CIDToGIDMap` and
  `/ToUnicode` (`:70`) from every dictionary it copies, and replaces any
  `/Encoding` whose value is a stream with `/Identity-H`, whatever the
  dictionary's role. In a resource map these are ordinary resource
  names. A form XObject, Type 3 font, graphics state or pattern by one of
  those names is absent from the probe (pdf.js skips the `Do` or loads a
  fallback font), so the check sees nothing pop; the signer's pdf.js
  runs it from the real file. Both paths are affected.
- Evidence: the first five rows of the table above: `incremental` and
  rewrite `accepted`, then no stamp in pdf.js (0 of 513 and 511 dark
  pixels), drawn in PDFium and poppler.
- Fix: drop font programs by role, not by key: only `/FontFile*` in a
  font descriptor, `/ToUnicode` and `/CIDToGIDMap` in a font, `/Encoding`
  in a Type 0 font (track the reach as `copyDict` already does for
  glyph maps), or replace their stream values with empty streams instead
  of removing keys; never rewrite a key inside a resource map. Add the
  `/ToUnicode` XObject and the `/FontFile` Type 3 font to
  `ROUTED_PROBES` or `DRAWN_PROBES` (`stamp-incremental.test.ts`) and to
  the rewrite test in `stamp-pdf.test.ts`, rendered with
  `countDarkPixels`.

### V26-2: Glyphs of a Type 3 font set by a graphics state are never checked

- Severity: major
- Finding: `walk.fonts` collects only `setFont` operands
  (`check-stamp-order.ts:200`), and `readGlyphLists` (`:237-245`) reads
  glyph lists for those fonts alone. pdf.js also sets a font from an
  ExtGState's `/Font` entry: the evaluator loads it and emits
  `setGState` with `["Font", [loadedName, size]]`, and the canvas calls
  `setFont` from it. A Type 3 font set that way runs its glyphs, between
  pdf.js's own save and restore, and a glyph that pops past them reaches
  the page's states, unchecked.
- Evidence: last row of the table above: `/ExtGState << /G1 << /Font [5
  0 R 12] >> >>`, content `BT /G1 gs 10 10 Td (a) Tj ET`, glyph `0 0 d0
  Q Q Q Q 0 0 1 1 re W n`: `incremental` and rewrite `accepted`, stamp 0
  in pdf.js, 468 and 473 in PDFium and poppler.
- Fix: also add the loaded name of every `setGState` entry whose key is
  `Font` to `walk.fonts` (or walk every font object in `commonObjs` that
  has `charProcOperatorList`), and add this probe to the routed probes.

### V26-3: pdf.js's work on the probe is not bounded: gigabytes of heap from uploads of kilobytes

- Severity: major
- Finding: three gaps, each enough alone to pass the pdf Worker's 128 MB:
  (a) `walkProbe` (`check-stamp-order.ts:250-252`) asks each page for
  its operator list and never calls `page.cleanup()`, so pdf.js keeps
  every page's list (in the page proxy's intent state) until the
  document is destroyed. The 1 MiB page cap bounds one page (about 36
  MB of list for path operators, as the plan says), not their sum, and
  the document cap allows 16 such pages. (b) `chargeDocument`
  (`measure-content-streams.ts:263-275`, called at
  `check-stamp-order.ts:277`) charges page content and the forms it
  draws, not tiling pattern cells, which the probe decodes up to 4 MiB
  each (`build-stamp-probe.ts:118`) and pdf.js turns into operator lists
  like page content. (c) Shading data (mesh shadings, ShadingType 4 to
  7) is copied into the probe as is (`:143-144`) and is charged by no
  cap; pdf.js decodes and parses all of it at `sh` or at a shading
  pattern. Text extraction, the only pdf.js read before verify-25, did
  neither (b) nor (c). The rewrite path runs the same check at `/inspect`
  and `/fields`, and again in `stampPDF` at create.
- Evidence (survey, in process):

  | Upload | Verdict | CPU (wall) | RSS peak |
  |---|---|---|---|
  | 16 pages of 1000 KiB of `1 2 m 3 4 l S`, Flate, 36 KB | incremental | 9.0 s (7.1 s) | +1151 MB |
  | same, list kept after each page, measured | | | heap 170, 313, 456, 599 MB after 4, 8, 12, 16 pages; 62 MB flat with `page.cleanup()` |
  | one tiling cell of 3.9 MiB of path operators, 8 KB | incremental | 2.3 s | +631 MB |
  | four such cells, 32 KB | incremental | 8.1 to 10.0 s | +1796 to +2354 MB |
  | one Type 4 mesh shading, 8 MiB of data, 8.9 KB | incremental | 1.1 s | +354 MB (+39 MB with the check stubbed out) |
  | the same, 32 MiB of data, 33 KB | incremental | 2.9 s | +963 MB (+29 MB stubbed) |
  | 16 pages above, plus four cells and three 30 MiB meshes on page 1, 158 KB | incremental | 31.9 s (18.9 s) | +3318 MB |

  The 16-page file through the rewrite path (`/OpenAction` added):
  `/inspect` accepted, 7.4 s CPU, and `stampPDF` repeats the check at
  create. In workerd each of these ends the isolate, and with it every
  request it was serving.
- Fix: call `page.cleanup()` after each page's walk; charge tiling cells
  and Type 3 glyph procedures against the probe's page cap (or a probe
  total of a few MiB of operator-dense content); stub shadings in the
  probe as images are stubbed (a shading moves no graphics state; keep a
  minimal valid shading of the same type, or a `/ShadingType 2` with a
  constant function); and put a whole-probe operator budget in front of
  pdf.js rather than after it (`MAX_WALKED_OPERATIONS` is checked only
  once a list exists). Add an alarm to `survey-pdf-stream.test.ts` with
  the 16-page file, one 3.9 MiB cell and one 32 MiB mesh, checking
  `process.memoryUsage().heapUsed` after a forced GC and the time bound.
  The plan's "1 MiB holds at most about 40 MB" (Open question IV,
  `check-stamp-order.ts:265-269`) should say per page, retained or not.

### V26-4: Seven of the new rules have no test

- Severity: minor
- Finding: each mutation in the last row of the fix table leaves all 34
  tests of the four PDF test files green: the sentinel at the end of a
  glyph or cell (`check-stamp-order.ts:221`), queuing pattern cells
  (`:149`), the marker's transform and count (`:139`, `:229`), the
  rewrite check at `/fields` (`create-pdf-app.ts:102`), the probe's total
  decode cap (`build-stamp-probe.ts:43`), the walk cap (`:47`), and the
  image stub (`build-stamp-probe.ts:139`).
- Fix: a Type 3 glyph whose last operator pdf.js cannot read (a missing
  resource in its own `/Resources`) routed to the rewrite; a page that
  draws the marker's line width under another transform (with a known
  nonce injected for the test) failing; `/fields` refusing the 25-pop
  page as `/inspect` does; and V26-3's alarm for the caps and the stub.

## Other checks (no finding)

- Real-shaped files (`/tmp/v26/corpus15`): 13 of 15 surveyed
  `incremental` and stamped; `spike-out-unbalanced.current` and `.form`
  surveyed `content_unbalanced`, were accepted by `/inspect` and stamped
  by the rewrite. Each stamped caller page differs from its original by
  a similar count in pdf.js, PDFium and poppler (624 to 745 pixels on
  unshrunk pages, about 129,000 to 146,000 on the shrunk dense pages),
  so the stamp is drawn in all three.
- The two spike files are the only real-shaped files the change moves,
  as the Response says.
- pdf.js version: unpdf 3.1.0 bundles pdf.js 6.5.438, the same as
  `pdfjs-dist`; the simulator is tied to that version. A signer's
  viewer may run another pdf.js (Firefox's built-in one changes with
  each release); noted, not graded.

## Verdict

FAIL: three majors. The verify-25 fixes are in place, go red when
reverted, and the verify-25 probes now draw the stamp or are refused on
both paths; 13 of 15 real-shaped files stay incremental. But the probe
pdf.js reads is not the file the signer gets: any form, Type 3 font or
graphics state named `/ToUnicode`, `/FontFile*`, `/CIDToGIDMap` or
`/Encoding` vanishes from it (V26-1), and a Type 3 font set through a
graphics state is never walked (V26-2); either hides the stamp in pdf.js
on both paths. And pdf.js's reading of the probe, at upload, keeps every
page's operator list and reads pattern cells and shading data no cap
charges, so a 36 KB upload takes the survey past 1 GB of heap (V26-3).

## Response

Plan updated: Caps ("Too large to survey"), Security analysis item 4
(the probe, what fails a page, fidelity, cost), Open question IV,
Execution ("Verify-26 fixes").

### V26-1: the probe is copied by role, not by key

- `build-stamp-probe.ts` now walks the copy with the skeleton's role
  schema (`assign-skeleton-roles.ts`, which gains `assignDrawnRole` and
  `isClosedRole`): every object is copied under the role it is reached
  in, and a key is dropped only by role. A resource map's entries are
  always kept, whatever their names; in a font, `/FontDescriptor`,
  `/ToUnicode` and `/CIDToGIDMap` are dropped and a stream `/Encoding`
  becomes `/Identity-H`; keys of closed roles the skeleton does not walk
  are dropped as there.
- Data streams are emptied, not dropped: every stream that is not run as
  content (images, font programs, CMaps, colour profiles, functions,
  mesh shading data) keeps its dictionary and gets zero bytes. Content
  streams (page, forms, soft mask groups, glyph procedures, tiling
  cells) are decoded and get the sentinel.
- Found on the way, same class: in pdf.js a font with a descriptor is
  aliased to an earlier one whose hash matches, and the hash includes
  the `/ToUnicode` bytes. Dropping `/ToUnicode` alone made two Type 3
  fonts that differ only there (and in their `/Resources`) one font in
  the probe, so the second font's popping glyph was never run there.
  On `ba96942` such a file was incremental and drew 0 in pdf.js, 446 in
  poppler. The probe now drops the descriptor, which turns aliasing off.
- Tests: six forms named `/ToUnicode`, `/FontFile`, `/FontFile2`,
  `/FontFile3`, `/CIDToGIDMap` and `/Encoding` routed on the incremental
  path, and stamped (over 300 dark pixels each) by the rewrite; a Type 3
  font named `/FontFile` refused at upload; the aliased pair
  (`type3NotAliased`) routed. All red on `ba96942`'s probe builder (the
  pair red with the descriptor kept).

### V26-2: fonts set by a graphics state are walked

- `check-stamp-order.ts` adds the loaded name of every `setGState`
  entry with key `Font` to the fonts whose glyph lists are walked. In
  pdf.js 6.5.438 the canvas sets its font only in `setFont`, reached
  from the `setFont` operator and from that `setGState` entry; a Type 0
  font with a Type 3 descendant is a Type 3 font there (its glyphs come
  from the Type 0 dictionary's `/CharProcs`), and is charged and walked
  as one (`measure-content-streams.ts` charges any font with a
  `/CharProcs` dictionary). Tiling cells were already walked.
- Tests: `type3ByGraphicsState` routed and refused at upload, and a
  glyph that ends inside a string (`type3GlyphUnended`) routed. Red with
  the `setGState` case removed.

### V26-3: pdf.js's work is bounded before and while it runs

- `page.cleanup()` after each page's walk, so pdf.js holds one page's
  list at a time.
- An operator budget in front of pdf.js: `measure-content-streams.ts`
  counts the operators of each probed stream as pdf.js would read them
  (numbers and literals free, each known operator 1, any other run
  charged by length, everything after the first inline image by bytes).
  The probe is refused as `too_complex` past 1.5 million operators in
  all (about 2.5 s of pdf.js a million) or past 500,000 held at once
  (the largest page plus twice the document's glyph procedures, which
  pdf.js keeps for the document). The page cap of 1 MiB now applies
  per page with its tiling cells; cells are charged once per page that
  draws them, glyph procedures once per font with each resource context.
  The walk's own cap (`MAX_WALKED_OPERATIONS`) is gone.
- Shadings: emptying data streams leaves pdf.js nothing to parse (the
  mesh probe went from +963 MB to +34 MB); a stub of a valid shading was
  tried and dropped, as mutation showed it caught nothing the emptying
  did not.
- The rewrite path runs the check twice, at `/inspect` (upload) and
  `/fields` (create), not three times: `/fields` returns the pushes,
  the API validates them (integers 0 to 24, one a page, as for every
  pdf Worker answer) and passes them to `/stamp` in a header, and
  `stampPDF` refuses pushes that do not match the page count.
- Measured in a child Node process held to 128 MB of heap, the alarm
  test's probes (CPU per survey): 3.9 MiB tiling cell `too_complex` 0.58
  s; 6 pages of 1000 KiB of path operators `incremental` 4.6 s; 16 such
  pages `too_complex` 3.1 s; 32 MiB Type 4 mesh `incremental` 0.17 s;
  Type 3 glyphs of 900 KiB beside a 280 KiB page `incremental` 1.3 s,
  of 1500 KiB `too_complex` 0.7 s; peak resident size 333 MB for the
  process. On `ba96942` the same child ran out of heap at the first
  probe; in process the mesh took 9.1 s and +2909 MB, the 16 pages 8.7 s
  and 634 MB of heap.
- The 6-page survey's 4.6 s is mostly the survey's text read, which
  predates the probe; the target of a few seconds is met per page, not
  for six pages of 1000 KiB each, which no real file approaches (the
  dense 30-page file surveys in 3.4 s, 839,000 operators charged).

### V26-4: the seven rules have tests

New `check-stamp-order.test.ts`, plus cases in `stamp-incremental.test.ts`
and `stamp-pdf.test.ts`. Each mutation below was applied alone and turns
at least one test red:

| Mutation | Red test |
|---|---|
| Glyph and cell sentinel not checked | `type3GlyphUnended`, `tilingCellPopping` |
| Cells not queued | `tilingCellPopping` |
| Marker transform and count not checked (together) | the marker test, with a known nonce injected |
| `/fields` without the check | three `/fields` and stamp tests (30-pop page) |
| Probe total cap x1000 | nine undrawn 4 MiB forms |
| Data streams copied (the old image stub) | the probe carries none of the caller's data (under 16 KiB) |
| Operator budget, held cap, page cleanup, cell charge off | the heap alarm (and the budget test) |

The transform check and the count check alone each stay green: each
catches the other's case (a marker under another transform is never at
our transform, and the count fails a repeat under ours). They are kept
as a pair and noted so in the code.

### Runs

`pnpm typecheck`, `pnpm lint` pass; `pnpm test` 357 of 357 twice (one
earlier full run failed `regroup-stream.test.ts` on its 1 s timing,
1.12 s, under the load of the new child-process alarm; it passes alone
and in both reruns); `pnpm test:concurrency` 5 of 5; `pnpm test:e2e` 6
of 6. The 15 real-shaped files: 13 incremental, the two spike files
`content_unbalanced`, as before. The verifier's verify-26 probes: every
one that lost the stamp is now routed and either stamped (rewrite,
480 to 520 dark pixels in pdf.js) or refused at upload; the incremental
controls draw 496 to 536. `pnpm measure:pdf` at 100 MB: upload +8 and
+35 MB, 3.79 and 3.77 s CPU; create +7 and +1 MB, 0.24 and 0.23 s;
download +93, +17 and +20 MB, 3.8 to 4.4 s. At 20 MB: upload +122 and +10
MB, 0.88 and 0.84 s; create +3 and +1 MB, 0.25 and 0.23 s.
