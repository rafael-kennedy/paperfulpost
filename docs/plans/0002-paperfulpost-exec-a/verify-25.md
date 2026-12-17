# Verification 25: Plan 0002 paperfulpost exec A (verify-24 fixes, caller content in a form)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Revision: streaming upload and incremental stamping", Security analysis items 3 and 4, Execution "Verify-24 fixes" |
| Commit | `228fb58` on `claude/streaming-pdf`, PR 9 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write `228fb58`) |
| Date | 2026-12-16 |
| Verdict | FAIL (0 blockers, 4 majors, 3 minors) |

Scope, as briefed: check that each V24-1 to V24-6 fix closes its finding
and goes red when reverted; attack the surplus `Q` count
(`count-surplus-restores.ts`) for content where pdf.js pops more states
than S; confirm and grade the full rewrite's cap of 24 pushed states;
check the wrapper form (BBox, inlined resources, filter copy, join cost,
caps); look for anything else that hides the stamp now drawn outside the
form; and check create's CPU and memory.

## Runs

On `228fb58`, tree clean:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 47 files, 346 tests, 44.7 s |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 6 of 6 `@critical`, including the full prototype loop |

Probes were throwaway files (`src/pdf-worker/zz-*.test.ts`, scripts and
PDFs under `/tmp/v26`), removed after use. Every mutation was restored
with `git checkout`; `git status` was clean before this file was
written, and no wrangler, workerd, webhook-receiver or vite process was
left running. Viewers: pdf.js 6.5.438 with `@napi-rs/canvas`, PDFium
through `pypdfium2`, poppler `pdftoppm`, 72 dpi. Pixel counts are dark
pixels on the caller's page (page 2 of the stamped file): the 100 x 100
pt square every probe draws, then the bottom-right 150 x 80 pt stamp
corner (493 in pdf.js, 459 in PDFium, 465 in poppler on the control).
`pnpm measure:pdf` was not re-run; CPU figures below are Node
`process.cpuUsage` around the pdf Worker app called in-process.

## Fix verification

Each fix reverted alone by a scripted edit, the named test file run,
then restored.

| Finding | Revert | Result |
|---|---|---|
| V24-1, V24-2 | Old tail sources (`stamp-incremental.ts`, `survey-pdf.ts`, `build-skeleton.ts`, contract, `stamp-pdf.ts`, guard counter from `9110646`) under the new tests | red (probe, upload refusal and split-content cases) |
| V24-1 | No pushed `q` in the tail (`stamp-incremental.ts:112`) | red |
| V24-1 | Pops counted only for a whole-word `Q` | red |
| V24-1 | `Q` bytes in inline image data not counted | red |
| V24-1 | `q` counted inside arrays and dictionaries; `q` counted after an inline image (each alone) | red, both |
| V24-1 | Surplus of forms and glyphs not added (`drawn = 0`) | red |
| V24-1 | Full rewrite pushes nothing (`stamp-pdf.ts:146`) | red (`stamp-pdf.test.ts`) |
| V24-1 | Tail restores `Q` once instead of S + 1 (`stamp-incremental.ts:113`) | **green**, whole suite (V25-7) |
| V24-1 | Survey cap of 24 raised to 1000 (`survey-pdf.ts:47`) | **green**, whole suite (V25-7) |
| V24-1 | `fitsTail` (12 MiB wrapper cap) never refuses (`survey-pdf.ts:77`) | **green**, whole suite (V25-7) |
| V24-3 | Charge only the `pattern` and `mask_group` roles again | red |
| V24-4 | Drop the layout read from the survey | red |
| V24-5 | `read-byte-queue.ts` from `9110646` | red (95 MB case 22.4 s against its bound) |
| V24-6 (a) | `acceptsShape` true for every role | red |
| V24-6 (b) | Drop `regroupStream` from `readDocument` | red |

Also checked:

- V24-5: `findMarker` (Horspool) and `findAcrossBoundary` were fuzzed
  against `Buffer.indexOf`: 4,000 random inputs over the letters of
  `endstream`, random chunkings of 1 to 12 bytes and a random skipped
  prefix; length, kept bytes, last two bytes and the queue's offset
  matched every time.
- V24-3: a form drawn only by a pattern cell but also listed (not drawn)
  in the page's `/XObject` is first queued as non-side content. It is
  not a bypass: at 40 MiB decoded, and with five 3.9 MiB forms (19.5 MiB
  past the 16 MiB side total), the upload is refused
  (`ERR_PDF_UNPROCESSABLE`), since analysis decodes listed forms under
  its own caps; the cell-only variant is `too_complex` as intended.

V24-1 to V24-6 are closed for the cases they named. The new counting
rule that replaces the guard is not: see V25-1.

## Attacks on the surplus count

The tokenizer (`read-content-token.ts`) agrees with pdf.js's `Lexer`
on strings (escapes, nesting, `\` before an end of line), hex strings
(end at the first `>`, any other byte skipped), names (`#51` decodes to
a name, never a command; a `#` before a delimiter stops the name at the
same byte), comments (end at CR or LF) and `<<`/`>>`. Since every `Q`
byte in a regular token counts, `QQQ`, `1Q`, `Q(` and `)Q` are safe,
and a join of several streams is counted as written. Two things are not
modelled: where pdf.js ends an inline image, and how often a drawn
stream runs. Stamped incrementally (all four surveyed `incremental`,
S = 0 or 1), then rendered:

| Probe (after the square; `S` = `0.25 0 0 0.25 0 0 cm`) | pdf.js | PDFium | poppler |
|---|---|---|---|
| control | 10000/493 | 10000/459 | 10000/465 |
| `BI /W 4 /H 1 /CS /G /BPC 8 ID xxxEI % EI (` LF `Q Q Q \(x)` LF `S` | 10000/**0** | 10000/459 | 10000/465 |
| `BI ... ID x EI <16 bytes over 0x7F> ( EI Q Q Q \(x) S` | 10000/**0** | 10000/459 | 10000/465 |
| form `/Fm1` whose content is `Q`, page `/Fm1 Do` x4 `S` (and with a clip) | 10000/**0** | 10000/459 | 10000/465 |
| Type 3 glyph `0 0 d0 Q`, page `(aaaa) Tj` `S` | 10000/**0** | 10000/459 | 10000/465 |
| bare `ID % EI (` LF `Q Q Q \(x)` LF `S` (no `BI`) | 10000/**0**, render error | 10000/459 | 10000/465 |
| soft mask group whose content starts with `Q`, `/GS1 gs` x4 | not measured: `@napi-rs/canvas` lacks `_removeMirroring` | 10000/459 | 10000/465 |

The same files through the full rewrite (`stampPDF`): stamp 0 in pdf.js
on every probe row above, 459 and 465 in PDFium and poppler. The pdf.js
counts for the bare `ID` row keep the canvas pdf.js drew before it threw
(see V25-4).

## Findings

### V25-1: The surplus count is below pdf.js's after an inline image and for repeated forms and glyphs

- Severity: major
- Finding: the plan (Security analysis, item 4) and the counter's header
  say S "is never below pdf.js's". Two cases break it:
  (a) after an inline image, the counter ends the image at the first
  `EI` with a separator on each side (`count-surplus-restores.ts:54-59`)
  and then tokenizes on, skipping `Q` in strings and comments. pdf.js
  ends it elsewhere: at an `EI` with no separator before it, or past one
  followed by non-ASCII bytes (`findDefaultInlineStreamEnd`), or by the
  filter (`/DCT` scans for the JPEG end marker). From that point the two
  lexers are out of step, so a `(` or `%` the counter reads as starting a
  string or comment hides `Q` commands pdf.js executes. The `imageSeen`
  rule (`:73`) protects only `q`.
  (b) each form, Type 3 glyph and soft mask group adds its own surplus
  once (`:128-145`), but each `Do`, each glyph shown and each `gs` that
  sets the mask runs it again, and every run pops that many outer states
  in pdf.js. The header's "more than any one chain of nested forms can
  pop" does not hold for a chain that repeats.
- Evidence: the table above. Each probe is `incremental` with S at most
  1, and pdf.js draws the caller's square and no page code, watermark or
  tag white-out; PDFium and poppler are unaffected. The rewrite path has
  the same miss (shared counter).
- Fix: (a) after the first `ID` token (with or without `BI`), count
  every remaining `Q` byte as a pop, in strings, comments and names too;
  pdf.js cannot execute more `Q` than there are `Q` bytes. (b) any form,
  glyph or soft mask group with a surplus above 0 sends the file to the
  rewrite (`content_unbalanced`) and, on the rewrite path, to the
  refusal of V25-2, unless the count follows each `Do` with its
  multiplicity (glyph shows cannot be bounded cheaply, so treat a glyph
  surplus above 0 as over the cap). Add the four probes to
  "paints the stamp after content that ends inside ..." in
  `stamp-incremental.test.ts`, rendered with `countDarkPixels`.

### V25-2: The full rewrite still loses the stamp in pdf.js past 24 surplus pops

- Severity: major
- Finding: `stamp-pdf.ts:135` holds the pushed states at 24 and refuses
  nothing, so a page of the rewrite path (any file with scripts, a
  signature, broken structure, or the incremental path's own
  `content_unbalanced`, up to 15 MB) that pops more than 24 states it
  did not push still loses the stamp in pdf.js. The Response lists it
  under "Left open", but a stampless page reaches a signer, which is the
  defect V24-1 was failed for.
- Evidence: `Q ` x30 then `S` (and then a clip): `content_unbalanced` at
  the survey, and through `stampPDF` pdf.js draws the square (10000) and
  no stamp (0); PDFium 459, poppler 465.
- Fix: count on the rewrite path as on the incremental one and refuse
  over 24 (`ERR_PDF_UNPROCESSABLE` at upload, where the rewrite path
  already inspects the file, so the caller learns before create), with
  V25-1's corrected count. Add the 30-pop page to the unbalanced test in
  `stamp-pdf.test.ts`, rendered with `countDarkPixels`, expecting the
  refusal.

### V25-3: The surplus count is quadratic in a page's content

- Severity: major
- Finding: `countRestoreBytes` (`count-surplus-restores.ts:42-46`) calls
  `content.indexOf(0x51, start)` for every regular token, and
  `indexOf` scans to the end of the content, not to the token's end.
  On content with few `Q` bytes each token rescans the rest of the
  page. The survey runs it on every page and every drawn stream at
  upload, and `stamp-pdf.ts:135` at create on the rewrite path.
- Evidence: one page of `1 2 m 3 4 l S` repeated, no `Q`, Flate, the
  whole file 1.5 to 8.4 KB: survey CPU 1.3 s at 0.5 MiB decoded, 4.6 s
  at 1 MiB, 18.4 s at 2 MiB, **149.9 s at 3.9 MiB** (under the 4 MiB
  page cap); the pdf Worker's limit is 30 s (`workers/pdf/wrangler.jsonc:20`).
  A 30-page file of 12 MiB of operand-heavy content: survey 7.8 s, of
  which 6.4 s in `countPageSurplus`, against 1.2 s on `9110646`. Real
  vector drawings with few `q`/`Q` (plans, maps, plots) take this path,
  and an 8 KB upload burns a full CPU limit.
- Fix: bound the search to the token (`for (let at = start; at < end;
  at += 1)`, or `content.subarray(start, end)` before `indexOf`), and add
  a timing alarm with a 4 MiB page of content without `Q` to
  `survey-pdf-stream.test.ts`, next to the 95 MB search case.

### V25-4: A bare `ID` in the caller's content stops pdf.js before the stamp

- Severity: major
- Finding: pdf.js's evaluator passes an `ID` that does not follow a
  `BI` dictionary to the canvas as `beginImageData`, which throws
  ("Should not call beginImageData"), ending the page's render where it
  stands. The caller's content runs first, so whatever it drew stays on
  the canvas and the stamp, drawn last, never is. Neither the survey nor
  the analysis copy (pdf.js text read, which does not run the canvas)
  notices. It is the same on the full rewrite, and was before the form.
- Evidence: the bare `ID` row above, on both paths: pdf.js's render task
  rejects; the canvas holds the full square (10000) and no stamp.
  PDFium and poppler draw both.
- Fix: in the counter's walk (which already finds every `ID` token),
  refuse at upload, on both paths, content where an `ID` is not the end
  of a `BI` dictionary or an `EI` appears outside an inline image. Add
  the probe to the stamp tests with pdf.js's canvas.

### V25-5: Inlined resources can push the tail past its 16 MiB cap after an incremental verdict

- Severity: minor
- Finding: `fitsTail` (`survey-pdf.ts:35-43`) caps the wrapper content
  at 12 MiB, and `MAX_TAIL_BYTES` (`pdf-worker-contract.ts:272`) leaves
  4 MiB for everything else. But each wrapper form now carries its
  page's effective resources inline (`stamp-incremental.ts:84`), up to
  256 KiB of `resources` and 256 KiB of `xobjects` text a page by
  schema, so 30 pages that inherit one large `/Resources` add up to
  15 MiB. The survey says `incremental`, and create then fails.
- Evidence: 30 pages inheriting one 249 KB `/Resources` from `/Pages`,
  each page 320 KiB of plain content: `incremental`, tail 16,606,194
  bytes (just under 16 MiB); at 340 KiB a page: `incremental` at upload,
  `/skeleton/stamp` fails `ERR_PDF_UNPROCESSABLE` at create. The file
  never takes the rewrite it could have.
- Fix: in `fitsTail`, charge each page's `resources` and `xobjects`
  text with its content against the cap, or size `MAX_TAIL_BYTES` as
  the content cap plus 30 x 512 KiB plus the sheets.

### V25-6: Create re-compresses up to 12 MiB of joined content

- Severity: minor
- Finding: a page of several content streams is decoded, joined and
  deflated again at create (`stamp-incremental.ts:81`). The plan's
  target is create at most 1 s CPU; the measured synthetic file (one
  stream a page) is 0.26 s, but the cost scales with joined content.
- Evidence: 30 pages of two Flate streams each, 12 MiB decoded in all
  (random operands): `/skeleton/stamp` 3.6 and 4.2 s CPU against 1.7 and
  2.2 s on `9110646` (the rest is analysis that was already there);
  `pako.deflate` of 12 MiB of digits alone is 1.6 s. Within the 30 s
  limit, so not a denial of service; above the target.
- Fix: deflate the join at a low level (`{ level: 1 }`), or store it
  uncompressed (it is at most 12 MiB, within the tail cap), and add a
  multi-stream page to `measure:pdf`.

### V25-7: Three new rules no test pins

- Severity: minor
- Finding: each of these mutations leaves all 346 tests green:
  restoring `Q` once instead of S + 1 times (`stamp-incremental.ts:113`;
  on a shrunk page with S above 0 the stamp is then drawn inside the
  shrink); raising the survey's cap of 24 (`survey-pdf.ts:47`; nothing
  tests the `content_unbalanced` verdict at all); and dropping
  `fitsTail` (`survey-pdf.ts:77`; nothing tests the 12 MiB wrapper cap).
- Fix: a shrunk page (no free corner) with S of 3 whose stamp lands
  where the control's does; a page of 25 surplus pops that surveys
  `content_unbalanced`; a file just over 12 MiB of joined content that
  surveys `too_complex`.

## Other checks (no finding)

- Wrapper form: `/BBox` is the visible area (CropBox clipped to
  MediaBox), `/Matrix` identity, so rotation and shrink apply to the
  page's own content as before. Rotation was reviewed in the code, not
  re-probed; the Response's `/Rotate` 90 to 270 renders were not
  repeated.
- Filters: one stream is copied with its `/Filter` and `/DecodeParms`
  resolved and written directly. A predictor is refused by the analysis
  copy (`build-analysis-copy.ts:145-157`), `/Crypt`, `/DCT` and
  abbreviated names throw in pdf-lib's decoder and are refused, and LZW
  `/EarlyChange` is honoured by both our decoder and pdf.js, so the
  copied filter chain cannot make a viewer decode other bytes than we
  analysed.
- Outside the form: `/Annots` and `/AA` are not in the override,
  `/UserUnit` is refused, the catalog carries no `/OCProperties`, and
  the stamp uses no optional content. A page `/Group` cannot hide an
  opaque stamp drawn last. Wrapping the page form in a transparency
  group was tried as a cheaper fix for V25-1 and does not help: pdf.js
  still pops the outer states (stamp 0 on the same probes).
- Create memory and CPU on the measured synthetic file (plan, Execution,
  "Measured again"): +4 and +10 MB, 0.27 and 0.26 s at 100 MB; not
  re-run.

## Verdict

FAIL: four majors. The V24 fixes are in place and each goes red when
reverted, and the form wrapper does end every open string, inline
image, array and marked-content state in all three viewers. But the one
count that remains, for pdf.js's surplus `Q`, is still below pdf.js's
after an inline image and for repeated forms and glyphs (V25-1), the
full rewrite still loses the stamp past 24 pops (V25-2), a bare `ID`
ends pdf.js's render before the stamp on both paths (V25-4), and the
count itself is quadratic, so a one-page 8 KB upload runs the survey
past the pdf Worker's 30 s CPU limit (V25-3).

## Response

By the orchestrator's brief: stop predicting how pdf.js executes the
caller's content and use pdf.js's own interpretation of the stamped
page. Plan updated: Caps (rewrite reasons, survey caps), Incremental
stamp (the tail), Security analysis item 4, Open question IV, Execution
("Verify-25 fixes").

### V25-1, V25-2, V25-4: pdf.js decides

- `src/pdf-worker/count-surplus-restores.ts` is deleted, and with it our
  lexer's part in the stamp's placement.
- `src/pdf-worker/build-stamp-probe.ts` builds, from the skeleton
  (incremental) or the original (rewrite), one probe page per page: `q`,
  24 more `q`, the caller's content in a `/PfpPage` form, 25 `Q`, then a
  marker where the stamp goes (a transform and a line width of random
  value). The document's own objects are copied whole except font
  programs, CMaps, `/CIDToGIDMap` and image data, and every stream pdf.js
  runs in the page's stack (page content, forms, soft mask groups, Type 3
  glyph procedures, tiling pattern cells) ends with a sentinel line width
  of another random value.
- `src/pdf-worker/check-stamp-order.ts` runs pdf.js's
  `getOperatorList` on it (`maxImageSize` 0, errors ignored as in a
  viewer) and walks the page, glyph and pattern lists as pdf.js
  6.5.438's `CanvasGraphics` executes them (`save`, `restore` ignored on
  an empty stack, `transform`, `paintFormXObjectBegin/End`,
  `beginGroup/endGroup`). The page's S is how far below its form's save
  the caller's content went; a plain nested form pops through linearly
  and counts. A page fails on S over 24; on any pop past a transparency
  or soft mask group, a Type 3 glyph or a pattern cell (on the
  incremental path every nested form, since the skeleton drops
  `/Group`); on `beginInlineImage`, `beginImageData` or annotations; on a
  form, glyph or cell that does not end with the sentinel; or unless the
  marker comes once, at depth one, under exactly our transform.
- Where: the survey (`survey-pdf.ts`) uses S for the tail or sends the
  file to the rewrite (`content_unbalanced`, or `too_complex` past the
  probe's caps). The rewrite path refuses at upload in `/inspect` and
  `/fields` (`ERR_PDF_UNPROCESSABLE`), and `stampPDF` takes its pushes
  from the same check, so nothing accepted fails at create.

Probes from `/tmp/v26`, after the change (pdf.js 6.5.438 canvas through
`@napi-rs/canvas`, dark pixels in the stamp corner of page 2, control
518 incremental, 493 rewrite):

| Probe | Incremental (survey, then stamp) | Rewrite (`/inspect`, then `/stamp`) |
|---|---|---|
| control | incremental, 518 | accepted, 493 |
| `inline_early_string`, `inline_late_string` (V25-1 a) | incremental, S = 3, 518 | accepted, 493 |
| `form_repeat`, `form_repeat_clip` (V25-1 b) | `content_unbalanced` | accepted, 493 (plain form, pops counted) |
| `type3_repeat`, `smask_repeat` (V25-1 b) | `content_unbalanced` | refused at upload |
| `bare_id_comment`, `bare_id_comment_clip` (V25-4) | `content_unbalanced` | refused at upload |
| `surplus30`, `surplus30_clip` (V25-2) | `content_unbalanced` | refused at upload |

On `f1452fa` every incremental row above but control drew 0.

### V25-3: no quadratic scan

The lexer count is gone. pdf.js's work is bounded before it runs: the
probe is charged by `measure-content-streams.ts` with the page cap
lowered to 1 MiB (pdf.js keeps about 540 bytes of heap per operator;
the 3.9 MiB page of path operators held 157 MB, past the Worker's 128
MB), and the walk is linear and capped at 8 million operators. The 3.9
MiB single page now surveys in 0.57 s CPU as `too_complex` (149.9 s
before); 1000 KiB of the same is read by pdf.js in 0.83 s and stays
incremental. The 30-page dense file surveys in 2.3 s (5.1 s on
`f1452fa`).

### V25-5: inlined resources count against the tail cap

`fitsTail` charges each page's `resources` and `xobjects` text with its
content. The verifier's 30-page file (`/tmp/v26/res`) is now `rewrite
too_complex` at upload instead of failing at create.

### V25-6: create CPU

The join is deflated at level 1. On the verifier's adversarial file
(30 pages of two Flate streams, 12 MiB joined) `/skeleton/stamp` takes
2.3 and 2.6 s CPU (3.3 and 3.9 s on `f1452fa` in the same run). Storing
the join uncompressed measured the same, so the remainder is the
skeleton's inspection and text read, which was there before the form.

### V25-7: the three rules pinned

- `stamp-incremental.test.ts`, "draws the stamp in the same place on
  shrunk pages whatever their content pops": a shrunk page with S = 3
  against a shrunk page with none; restoring `Q` once instead of S + 1
  times turns it red (checked).
- "sends to the rewrite a page after which pdf.js would not draw the
  stamp where we draw it": includes 25 surplus restores, and
  "paints the stamp ..." includes exactly 24; raising the limit turns
  it red (checked).
- `survey-pdf-stream.test.ts`, "sends to the rewrite a file whose
  wrapper content and inlined resources pass the tail cap": 30 pages of
  230 KiB content each (7 MB, under the cap alone) inheriting 230 KB of
  resources; dropping `fitsTail` or its resources charge turns it red.

### Tests that go red on `f1452fa`

Run against `f1452fa`'s sources (a worktree), then removed:
`stamp-incremental.test.ts` "paints the stamp ..." (the V25-1 inline
probes draw no stamp) and "sends to the rewrite ..." (eight probes,
including the form, glyph, soft mask and bare `ID` ones, were
`incremental`); `stamp-pdf.test.ts` "paints the stamp after a form
pdf.js pops through, and refuses at upload ..."; `survey-pdf-stream.test.ts`
"surveys one page of path operators ..." (170 s) and "... pass the tail
cap" (`incremental 30`).

### Real-shaped files

Of the 15 incremental files of verify-23 and verify-24, 13 stay
incremental with the stamp drawn as on `f1452fa` (same pixel counts).
The spike's two stamped files with an unbalanced page inside a form go
to the rewrite (a nested form popping past itself, which the skeleton
cannot show is not a group); there pdf.js's check passes on the original
and the stamp is drawn (493).

### Runs

`pnpm typecheck`, `pnpm lint` exit 0; `pnpm test` 47 files, 351 tests;
`pnpm test:concurrency` 5 of 5; `pnpm test:e2e --trace off` 6 of 6
`@critical`. `pnpm measure:pdf` at 100 MB: upload +10 and +22 MB, 3.60
and 3.45 s CPU; create +1 and +5 MB, 0.24 and 0.21 s; download +98, +12
and +17 MB, 3.5 to 3.6 s.

### Left open

- Open question IV: pages over 1 MiB of content (forms drawn included),
  and pages whose content ends inside a string or an inline image, are
  now refused at upload on both paths; before they were accepted.
- The probe reads the skeleton on the incremental path. What the
  skeleton drops moves no graphics state, and where it stops pdf.js
  early the sentinel catches it; the remaining assumption is that a Type
  3 font loads alike from the skeleton and the original (its dict and
  glyph procedures are the same objects).
- Canvas exceptions in image painting cannot be checked: the probe has
  no image data.
