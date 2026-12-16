# Verification 30: Plan 0002 paperfulpost exec A (verify-29 fixes, name-matched edges, font caps)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Revision: streaming upload and incremental stamping", Security analysis item 4 ("The execution graph", "Cost", "Accepted residual risk"), Execution "Verify-29 fixes" |
| Commits | `bf3653f`, `8a6eef2` on `claude/streaming-pdf`, PR 9 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write these commits) |
| Date | 2026-12-16 |
| Verdict | FAIL (0 blockers, 2 majors, 0 minors) |

Scope, as briefed: check that each V29-1 to V29-5 fix closes its finding
and goes red when reverted; try to make the name-matched `Do` and `gs`
edges disagree with pdf.js 6.5.438; compare `is-kept-tiling-cell.ts` with
`getTilingPatternIR` and `handleColorN`; check the font caps against
realistic heavy files and look for font costs the caps do not bound;
confirm the real-shaped files and the dense 30-page timing.

## Runs

On `8a6eef2`, tree clean:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 48 files, 366 tests, 54.4 s |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 6 of 6 `@critical` |

Probes ran in throwaway worktrees of `8a6eef2`, `c8e8c5e` and `main`
under `/tmp/v32` (generators and harnesses in `/tmp/v32/scripts`, files
in `/tmp/v32/gen` and `/tmp/v32/lo`), all removed after; `git status` was
clean before this file was written. No wrangler, workerd,
webhook-receiver, vite, LibreOffice or Chromium process was left
running. Cost runs use verify-29's `survey.mjs` and `inspect.mjs` in a
child Node process held to `--max-old-space-size=128`; stamps are dark
pixels in the 150 x 80 pt bottom-right corner in pdf.js on
`@napi-rs/canvas`, PDFium (`pypdfium2`) and poppler 24.02.

## Fix verification

All of `bf3653f`'s source changes reverted (tests kept): 4 of 34 tests in
`check-stamp-order.test.ts`, `stamp-incremental.test.ts` and
`stamp-pdf.test.ts` go red (the LibreOffice shape, the heap alarm, the
rejected cells, the font caps). Single mutations, each restored:

| Finding | Mutation | Result |
|---|---|---|
| V29-1 | `isKeptTilingCell` check removed (`build-execution-graph.ts:295`) | red, 2 tests (heap alarm after 64 s, rejected cells) |
| V29-2 | Page font cap removed (`:428`) | red, font cap test |
| V29-2 | Document font cap removed (`:389`) | red, font cap test |
| V29-3 | `Do` matching off (`scan-content.ts:118`) | red, LibreOffice test |
| V29-3 | `gs` matching off (`scan-content.ts:119`) | red, LibreOffice test |
| V29-3 | `#xx` decoding off (`read-content-token.ts:111`) | red, heap alarm (`/#46` form) |
| V29-4 a | Graphics state fonts left out (`build-execution-graph.ts:382`) | red, routed probe |
| V29-4 b | Cell pages not packed (`build-stamp-probe.ts:227`) | red, 30-page cell test |

Verify-29's own files (`/tmp/v31/gen`): the 900 KiB rejected cell is
`too_complex` in 0.16 to 0.19 s at 200 and 1,000 selections; the valid
600 KiB control stays incremental; 5,000 to 20,000 Type 1 fonts are
refused in 0.65 to 1.6 s within 128 MB. V29-5's text changes are in the
plan and the `chargeDocument` comment. V29-1 to V29-5 are closed.

## Name matching against pdf.js 6.5.438

Read in `EvaluatorPreprocessor.read`, `Lexer.getName`, `Parser.getObj`,
`makeDict` and `paintXObject`: a `Do` or `gs` with at least one operand
always uses the last, extra operands in front are shifted into
`nonProcessedArgs`, and only an operator with too few operands takes one
left over. A name token directly before the operator is always the last
operand: arrays, dictionaries and inline image dictionaries that swallow
it also swallow the operator, so they can only make the scan match more
than pdf.js runs. Unknown commands (`{`, `foo`) and `null` keep the
operand stack in pdf.js, but the scan treats the token before the
operator as not a name and falls back to "any in reach". `decodeNameBytes`
matches `getName` case by case (`#` at the end, `#` and one hex digit,
`#` and a non-hex byte, `#4#41`, lower-case hex, `#00`). A page's
`/Contents` parts are joined with a line feed in the graph, the probe and
the tail alike, so a split name is read the same way everywhere.

Differential fuzz (`/tmp/v32/scripts/zz/zz-fuzz.test.ts`): random content
built from names (escaped, lower-case, broken escapes), `Do`, `gs`,
comments, brackets, strings, `null`, glued operators and NUL, CR, FF
separators, run through pdf.js's `getOperatorList` on a page with four
forms; a form pdf.js begins must be a matched name or covered by an
unmatched `Do`. 25,000 cases, 1,500 of them relying on a matched name:
0 misses. With `#xx` decoding turned off the same harness finds 26 misses
in 800 cases, so it can see one.

Resource map keys: the survey's own parser decodes `#xx` in either case
and keeps the last of duplicate keys, as pdf.js does, and the skeleton
writes keys in canonical form, so the probe's key and pdf.js's key on the
original agree. Probed with a harmless and a popping form under keys that
collide only after lower-case decoding (`/Xo` and `/X#6f`, in both orders,
with 2, 3 and 42 entries): the popping one, when pdf.js picks it, goes to
the rewrite (`content_unbalanced`); otherwise the file is incremental and
stamped in pdf.js (507 to 516), PDFium (479 to 491) and poppler (482 to
495). No mismatch found.

## Tiling cells against pdf.js 6.5.438

`getTilingPatternIR` throws on a `/BBox` that `lookupNormalRect` does not
read as four numbers or that has zero width or height, an `/XStep` or
`/YStep` that is not a number, or a `/PaintType` or `/TilingType` that is
not an integer; `handleTilingType` caches under the pattern dict's
`objId`, and `handleColorN` looks up only when the map entry is a
reference. `isKeptTilingCell` checks the same, and additionally refuses
non-finite numbers (pdf.js accepts `Infinity`), which only refuses more.
Number parsing differences between pdf-lib and pdf.js (`.`, `--5`, `5-`)
make pdf-lib read a non-number, so they also only refuse more. No cell
pdf.js rejects is accepted.

## Findings

### V30-1: Font dictionaries under the caps can still cost pdf.js unbounded heap: an 88 KB upload runs the survey and `/inspect` out of 128 MB

- Severity: major (a regression against `main`; also at `c8e8c5e`, so it
  predates `bf3653f`: the caps of V29-2 count fonts but not what each
  costs)
- Finding: pdf.js translates every font the probe sets and keeps it for
  the document. `extractDataStructures` builds a `Map` from the font's
  `/Encoding /Differences`, `_simpleFontToUnicode` walks it and keeps a
  ToUnicode map, and `extractWidths` builds an array from `/Widths`, each
  once per font dictionary. The probe keeps `/Encoding` and `/Widths`
  (`build-stamp-probe.ts:119`, only `/FontDescriptor`, `/ToUnicode` and
  `/CIDToGIDMap` are dropped), and nothing charges their length per font
  (`build-execution-graph.ts:381`, `addFonts` counts fonts only). One
  `/Differences` or `/Widths` array, stored once and named by reference
  from many fonts, is read again by each. The analysis copy's entry cap
  bounds the array once, not once per font that names it; a single large
  array alone (250,000 names, 10 M widths) is already refused.
- Evidence (one page, F Type 1 fonts sharing one `/Encoding` object with
  N `/Differences` names, each set by `Tf`; `/tmp/v32/scripts/genE.py`,
  `genWid.py`):

  | Upload | Branch, 128 MB | Branch, larger heap | `main` `/inspect` |
  |---|---|---|---|
  | N 250,000, F 1, 751 KB | incremental, 0.87 s | | |
  | N 20,000, F 50 | incremental, 1.0 s | | |
  | N 250,000, F 10, 752 KB | **out of heap** after 1.3 s (survey) | | |
  | N 50,000, F 50, 157 KB | **out of heap** (survey and `/inspect`) | 1.3 to 1.6 s, 507 to 898 MB peak | ok, 0.14 s |
  | N 20,000, F 199, **88 KB** | **out of heap** (survey and `/inspect`) | 2.6 to 3.0 s, 507 to 695 MB peak | ok, 0.14 s |
  | `/Widths` of 100,000, F 199, 433 KB | **out of heap** | | ok, 0.31 s |

  The survey's out of heap refuses nothing cleanly: the Worker dies, on
  both paths, for a file `main` reads in 0.14 s.
- Fix: charge each distinct font the probe may load by the resolved
  lengths of its `/Encoding /Differences`, `/Widths`, `/W` and `/W2`
  (counted per font, even when the array is shared) against a document
  budget, for example the 262,144 entry cap, and refuse past it as
  `too_complex`; or have the probe drop `/Widths`, `/W`, `/W2` (they move
  no graphics state) and give fonts other than Type 3 a named encoding,
  charging `/Differences` only for Type 3 fonts, whose glyph choice it
  sets. Add the 88 KB file to the heap alarm in
  `check-stamp-order.test.ts`.

### V30-2: A Type 3 glyph that draws an image fails the probe: Chrome's "Save as PDF" of a letter with an emoji is refused at upload

- Severity: major (realistic file wrongly refused; a regression against
  `main`, also at `c8e8c5e`, so it predates `bf3653f`)
- Finding: the probe opens pdf.js with `maxImageSize: 0`
  (`check-stamp-order.ts:341`). For an image larger than that,
  `buildPaintImageXObject` warns and skips it only when errors are
  ignored; otherwise it throws "Image exceeded maximum allowed size and
  was removed." Type 3 glyphs are built by an evaluator cloned with
  `ignoreErrors: false` (`loadType3Data`), so the throw empties the whole
  glyph, its sentinel is missing, and the page fails as
  `content_unbalanced` on both paths. In a viewer the glyph draws its
  image. Chrome (Skia) and LibreOffice write colour emoji as Type 3 fonts
  whose glyph procedures draw an image XObject from the font's own
  `/Resources` (`/Xg17D Do`), so any such letter is refused. The same
  glyph drawing a form instead of an image is accepted.
- Evidence (`/tmp/v32/lo`, `/tmp/v32/gen`):

  | File | Survey | Rewrite | `main` `/inspect` |
  |---|---|---|---|
  | `chrome-emoji.pdf`: Chrome headless "Save as PDF" of a two-sentence letter with two emoji | `content_unbalanced` | **refused** `ERR_PDF_UNPROCESSABLE` | ok |
  | `emoji.pdf`: the same letter from LibreOffice Writer | `active_content` | **refused** | ok |
  | `t3-img.pdf`: one Type 3 glyph `q ... cm /I Do Q`, 1 x 1 gray image | `content_unbalanced` | **refused** | |
  | `t3-rgbimg.pdf`: the same with a 2 x 2 RGB image | `content_unbalanced` | **refused** | |
  | `t3-form.pdf`: the same glyph drawing a form | incremental | accepted, pushes `[0]` | |

- Fix: let images through the glyph evaluator without throwing: in the
  probe, rewrite every image XObject as a 1 x 1 `/DeviceGray` 8-bit image
  with one byte of data and open pdf.js with `maxImageSize: 1` (an image
  moves no graphics state, and its data is already emptied), or replace
  image XObjects with an empty form of the same name. Add
  `chrome-emoji.pdf`'s shape (Type 3 font with own `/Resources`, glyph
  drawing an image) to `stamp-incremental.test.ts` as incremental and
  stamped, and as accepted on the rewrite.

## Other checks (no finding)

- Font caps on a realistic heavy file: a 28-page LibreOffice Writer
  document in 30 font families with bold and italic, Latin, Chinese and
  Japanese text (75 fonts, all in the one shared resources dict, so every
  page reaches all 75) is accepted on the rewrite and stamped on all 28
  pages (482 to 807). A 30-page file would need over 33 fonts a page on
  average to reach the document cap of 1,000; the cap is reasonable,
  though scanned files run through OCR that synthesizes fonts per page
  were not measured.
- Real-shaped files (`/tmp/v26/corpus15`): 13 of 15 incremental and
  stamped on both paths (chrome, LibreOffice, matplotlib, reportlab,
  `unbalanced`, both dense files); the two `spike-out-unbalanced` files
  `content_unbalanced` and stamped through the rewrite (pushes `[0,3,0]`,
  `[0,3]`). `/tmp/v31/lo` `header.pdf`, `offer.pdf`, `trans.pdf` go to the
  rewrite (`/OpenAction`) and are stamped there (pushes `[0,0,0,0]`,
  `[0]`, `[0,0]`). Dense 30-page survey, three runs each: `dense-30` 2.61
  to 2.67 s wall, 3.42 to 3.62 s CPU; `dense-30-objstm` 2.38 to 2.41 s
  wall, 2.86 to 2.97 s CPU. The plan's Execution note says "2.5 to 2.9 s"
  for the survey, which matches wall time, not CPU. (A harness that
  passes one page code more than the page count is refused by
  `stampSkeleton` and `stampPDF` for the 30-page files; with 30 codes
  both paths stamp all 30 pages, 539 to 613. A harness detail, not a
  finding.)
- `/W` and `/W2` ranges (`/W [0 2000000000 500]`, which pdf.js would loop
  over) are refused in under 0.05 s by the analysis copy's mapped code
  charge; a single 3 M name `/Differences` or 10 M entry `/Widths` is
  `too_complex`.
- Accepted residual risk: the statement now names the Type 3 first
  loader cache, the all or nothing glyph and the self-drawing form, and
  its acceptance is reasonable: each case refuses or draws less. V30-2 is
  the other side of the same "a cut empties the whole glyph" rule: it is
  safe, but it is not limited to hostile files.

## Verdict

FAIL: two majors, both introduced by the probe before `bf3653f` and
absent on `main`. The verify-29 fixes close their findings and each goes
red when reverted; name-matched `Do` and `gs` edges agree with pdf.js
6.5.438 under review and 25,000 fuzzed streams; the kept-cell check
matches `getTilingPatternIR`. But fonts under the new caps can still each
carry a large shared `/Differences` or `/Widths`, so an 88 KB upload runs
the Worker out of 128 MB on both paths (V30-1); and the probe's
`maxImageSize: 0` empties every Type 3 glyph that draws an image, so a
Chrome or LibreOffice letter with an emoji is refused at upload (V30-2).

## Response

Fixed in `85cd05d` on `claude/streaming-pdf`. Both majors are closed;
one related case is left refused (below).

### V30-1

Read in pdf.js 6.5.438 (`preEvaluateFont`, `translateFont`,
`extractDataStructures`, `_simpleFontToUnicode`, `extractWidths`,
`Dict.getArray`): per font dictionary it builds a map from the
encoding's `/Differences` and a Unicode map over it, an array from
`/Widths` or from `/W` and `/W2` (ranges looped), and copies
`/FontMatrix`, `/FontBBox`, `/DW2` and a descriptor's `/FontBBox` on each
read (`getArray` slices). `/ToUnicode`, CMaps and `/CIDToGIDMap` were
already dropped by the probe and charged or dropped by the analysis copy.
A shared `/FontMatrix` of 400,000 entries named by 199 Type 3 fonts took
the rewrite 3.7 s of CPU before; a shared descriptor `/FontBBox` 1.5 s.

- Probe (`build-stamp-probe.ts`, `isDroppedFontKey`): a font other than
  Type 3 (own `/Subtype` not `/Type3` and no `/CharProcs`) loses
  `/Widths`, an `/Encoding` dict, `/FontMatrix` and `/FontBBox`, keeping
  a named encoding; every font loses `/W`, `/W2` and `/DW2`. None chooses
  an operator. A Type 3 font keeps its encoding, widths, matrix and box.
- Graph (`build-execution-graph.ts`, `chargeFontEntries`): each distinct
  font is charged, once, the lengths of its encoding's `/Differences`,
  `/Widths`, `/W`, `/W2`, `/DW2`, `/FontMatrix`, `/FontBBox` and its
  descriptor's `/FontBBox`, and the same for its first descendant,
  against the 262,144 entry cap. On the probe only Type 3 fonts still
  carry them. On the analysis copy (`chargeDocument`) every font does:
  the verifier's out-of-heap was in `readPDFLayout` on the analysis copy
  as much as in the probe (with the probe fixed alone, the 88 KB file
  still ran out of heap there), so the same charge now refuses it there
  before pdf.js reads the copy.

Verifier's files and new ones, child Node at `--max-old-space-size=128`,
survey and rewrite (`inspectPDF` then `resolvePDFFields`):

| File | Before | After, survey | After, rewrite |
|---|---|---|---|
| `e-20000-199` (88 KB, Type 1) | out of heap | refused, 0.16 s | refused, 0.09 s |
| `wid-100000-199` (433 KB, Type 1) | out of heap | refused, 0.45 s | refused, 0.30 s |
| `e-50000-50`, `e-250000-3`, `enc-*`, `wid-20000-199` | out of heap | refused, under 0.4 s | refused, under 0.2 s |
| `e-250000-1`, `e-100000-1`, `e-50000-1` (one font) | incremental | incremental, 0.4 to 0.7 s | accepted |
| 199 Type 3 fonts sharing 20,000 names or 100,000 widths | out of heap | refused, under 0.4 s | refused |
| 199 Type 3 fonts sharing a 400,000 entry `/FontMatrix` or `/FontBBox` | 3.7 s on the rewrite | `too_complex`, 0.2 s | refused, 0.9 s |
| 199 TrueType fonts sharing a descriptor with a 400,000 entry `/FontBBox` | 1.5 s | refused, 1.3 s | refused, 0.9 s |
| 199 Type 1 fonts sharing 1,300 names or 1,300 widths (just under the cap) | | incremental, 1.0 s | accepted, 1.5 s |

Refused means `ERR_PDF_UNPROCESSABLE` (the analysis copy's graph); a
file the skeleton sends to the rewrite first is `too_complex` there.
Real fonts measured: the 15 real-shaped files and the LibreOffice and
Chrome exports have at most 128 `/Differences` names and 127 widths a
font, and 2,152 widths in all (75 fonts).

Tests (`check-stamp-order.test.ts`): "surveys fonts sharing one large
/Differences or /Widths within 128 MB of heap and 2 s" (the 88 KB and
433 KB files, their Type 3 forms, and the two just under the cap, in a
128 MB child) and "refuses in the probe Type 3 fonts sharing one large
/Differences or /Widths, and leaves them out of other fonts" (the probe
directly, so the analysis copy cannot stand in for it). On `4a02bbd`
both are red (child out of heap; the probe returns `[0]` for all four).
Single mutations, each restored: charge call removed (2 red),
`/Differences` term removed (2 red), array keys emptied (2 red), probe
drop off (1 red: the Type 1 fonts are then charged and refused).

### V30-2

Read in pdf.js 6.5.438 `buildPaintImageXObject`: the size check
(`W * H > maxImageSize`) comes before anything else and throws when
errors are not ignored, which the Type 3 glyph evaluator never does; an
image mask then goes to `createMask` (one opaque pixel is
`paintSolidColorImageMask`, others `compileType3Glyph`), any other image
to `paintImageXObject`, with a soft mask or mask adding a balanced
`save`, `setGState`, `restore`, and optional content a marked-content
pair. Replacing images with empty forms would add form frames and graph
nodes; a one-pixel image keeps the operator shape pdf.js emits.

- `build-stamp-probe.ts` (`copyImage`): an XObject whose `/Subtype`
  resolves to `/Image` becomes `<< /Type /XObject /Subtype /Image /Width
  1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 >>` with one
  byte, or, when `/IM` or `/ImageMask` is true, a 1 x 1 stencil mask
  with `/BitsPerComponent 1`. `/SMask`, `/Mask`, `/OC`, `/Decode` and the
  colour space are left out (none moves a graphics state).
- `check-stamp-order.ts`: `maxImageSize` 1, so pdf.js accepts and draws
  the pixel, in pages and glyphs alike.

| File | Before | After, survey | After, rewrite |
|---|---|---|---|
| `chrome-emoji.pdf` | `content_unbalanced`, refused | incremental, stamped (477) | accepted `[0]`, stamped (504) |
| `emoji.pdf` (LibreOffice, `/OpenAction`) | refused | `active_content` | accepted `[0]`, stamped (495) |
| `t3-img`, `t3-rgbimg` | `content_unbalanced`, refused | incremental | accepted `[0]` |
| Glyph drawing an `/ImageMask true` XObject | | incremental | accepted `[0]` |
| Glyph drawing an RGB XObject with `/SMask` | | incremental | accepted `[0]` |
| Glyph with a 1 x 1 inline image | | incremental | accepted `[0]` |
| Glyph with an 8 x 2 inline image mask | | `content_unbalanced` | refused |

Test (`stamp-incremental.test.ts`, "stamps a letter whose Type 3 colour
emoji glyphs draw images, as Chrome and LibreOffice write them"):
synthetic Chrome shape (flipped font matrix, descriptor, `/ToUnicode`,
`/CIDToGIDMap`, a `d1` empty glyph and a `d0` glyph `cm /Xg17D Do`
drawing a 2 x 2 RGB image with a soft mask), the same with a stencil
mask, and the LibreOffice shape (`q ... cm /Im19 Do Q`, codes from 1)
are stamped in the tail in pdf.js's canvas; the LibreOffice shape with
`/OpenAction` goes to the rewrite as `active_content`, gets pushes `[0]`
and is stamped there. Red on `4a02bbd` (`content_unbalanced`), red with
`maxImageSize` back at 0, red with the image replacement removed.

Left refused: a Type 3 glyph with an inline image of more than one
pixel (dvips's TeX bitmap fonts). Inline image bytes are the caller's
content; replacing them in the probe means finding `EI` as pdf.js does,
which is the kind of second reading rounds 21 to 25 removed, and a
larger `maxImageSize` would let pdf.js decode inline images in page
content that the charge does not count. The file is refused on both
paths, never stamped wrongly. Stated in the plan's accepted residual
risk.

### Dense 30-page timing

The plan's Execution note now gives both: the dense 30-page files survey
in 2.3 to 2.7 s of wall time and about 2.8 to 3.6 s of CPU (this round:
`dense-30` 2.56 to 2.59 s wall, 3.39 to 3.41 s CPU; `dense-30-objstm`
2.32 to 2.48 s wall, 2.79 to 3.00 s CPU, three runs each, 128 MB heap).

### Real files and regressions

All through the contract client, stamps as dark pixels in the corner box
in pdf.js on `@napi-rs/canvas`, 128 MB heap:

- `/tmp/v26/corpus15`: as before, 13 of 15 incremental and stamped on
  both paths (475 to 3,928), the two `spike-out-unbalanced` files
  `content_unbalanced` and stamped through the rewrite (pushes
  `[0,3,0]`, `[0,3]`).
- `/tmp/v31/lo`: `header`, `offer`, `trans` go to the rewrite
  (`/OpenAction`) and are stamped (pushes `[0,0,0,0]`, `[0]`, `[0,0]`).
- `/tmp/v32/lo`: `chrome-emoji` incremental and stamped on both paths;
  `emoji`, `heavy`, `heavy2`, `heavy3` (`active_content`) and
  `heavy-noaction`, `heavy3-noaction` (`broken_structure`) accepted on
  the rewrite with all-zero pushes and stamped on every page (28 pages
  each). `emoji`, `heavy`, `heavy2` and `heavy-noaction` were refused on
  `4a02bbd` (a Type 3 emoji glyph). On some pages of `heavy` the stamp is
  in the top right corner (the bottom right is text), so the bottom box
  counts 154 to 284 there; checked by eye.
- Verify-25 to verify-29 probe sets: 190 files from `/tmp/v26` to
  `/tmp/v31` (originals only), each in its own 128 MB process, survey
  (with the tail stamped when incremental) and rewrite (stamped when
  accepted): the verdicts and stamp presence are identical on
  `4a02bbd` and `85cd05d` for all 190, none crashed or timed out. The
  only incremental file without a bottom-right stamp
  (`shared_cell_10p_40k`, pages filled at the bottom) is the same on
  both.

### Runs

On `85cd05d`: `pnpm typecheck` exit 0; `pnpm lint` exit 0; `pnpm test`
48 files, 369 tests, exit 0; `pnpm test:concurrency` 5 files, 5 tests,
exit 0; `pnpm test:e2e --trace off` (headless shell 1243) 6 of 6
`@critical`, exit 0. No wrangler, workerd, webhook-receiver or vite
process left running.
