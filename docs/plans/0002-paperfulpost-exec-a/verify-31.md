# Verification 31: Plan 0002 paperfulpost exec A (verify-30 fixes, font arrays, images in the probe)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Revision: streaming upload and incremental stamping", Security analysis item 4 ("The execution graph", "Accepted residual risk"), Execution "Verify-30 fixes" |
| Commits | `85cd05d`, `580a81a` on `claude/streaming-pdf`, PR 9 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write these commits) |
| Date | 2026-12-16 |
| Verdict | FAIL (0 blockers, 1 major, 0 minors) |

Scope, as briefed: check that the V30-1 and V30-2 fixes close their
findings and go red when reverted; whether dropping font keys or
replacing images in the probe changes what pdf.js 6.5.438 emits or runs;
whether `maxImageSize: 1` lets pdf.js decode inline images at a cost
nothing charges; judge the new accepted residual risk (dvips bitmap
fonts); run small files from the producers available here; confirm the
real-shaped files.

## Runs

On `580a81a`, tree clean:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 48 files, 369 tests, 51.9 s |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 6 of 6 `@critical` |

Probes ran from `tmp/v33` (git-ignored) and throwaway worktrees of
`4a02bbd` and `main` under `/tmp/v33` (removed after); generators are in
`/tmp/v33/scripts`, files in `/tmp/v33/g10` and `/tmp/v33/prod`. Cost
runs call the contract client in a child Node process at
`--max-old-space-size=128` and print CPU time, peak RSS and
`ArrayBuffer` bytes. Stamps are dark pixels in the 150 x 80 pt
bottom-right box in pdf.js on `@napi-rs/canvas`. No wrangler, workerd,
webhook-receiver, vite, LibreOffice or Chromium process was left
running.

## Fix verification

All of `85cd05d`'s source changes reverted to `4a02bbd` (tests kept): 3
of 27 tests in `check-stamp-order.test.ts` and
`stamp-incremental.test.ts` go red (the emoji letter, both font array
tests). Single mutations, each restored:

| Mutation | Result |
|---|---|
| `maxImageSize` back to 0 (`check-stamp-order.ts:346`) | red, 1 test |
| Image replacement off (`build-stamp-probe.ts:252`) | red, 1 test |
| `chargeFontEntries` call off (`build-execution-graph.ts`, `addFonts`) | red, 2 tests |
| `isDroppedFontKey` off (`build-stamp-probe.ts`, `copyDict`) | red, 1 test |

Verify-30's files (`/tmp/v32/gen`): `e-20000-199` (88 KB),
`wid-100000-199`, `e-50000-50` and `enc-50k-995` are refused on both
paths in 0.13 to 0.46 s of CPU within 128 MB; `e-250000-1` (one font)
stays incremental; `t3-img`, `t3-rgbimg` and `t3-form` are incremental
and accepted on the rewrite with pushes `[0]`. A composite font whose
`/W` names one shared 50,000 entry array 2,000 or 20,000 times (so the
outer count the new charge reads is small) is refused on both paths in
under 0.25 s by the analysis copy's mapped code charge, and the probe
drops `/W` anyway. V30-1 and V30-2 are closed.

## Font keys and images against pdf.js 6.5.438

- Type 3 detection: pdf.js (`preEvaluateFont`, `translateFont`) treats a
  font as Type 3 exactly when its own `/Subtype`, or its first
  descendant's for a `Type0`, is `/Type3`. `isType3Font` keeps the keys
  for that and also for any dict with `/CharProcs`, so it keeps more,
  never less. A `Type0` parent losing `/Widths`, `/FontMatrix` or an
  `/Encoding` dict changes nothing pdf.js reads for a Type 3 descendant
  (matrix, encoding and procedures come from the descendant), and a
  `Type0` with an `/Encoding` dict fails `CMapFactory.create` in the
  original and in the probe alike. `loadType3Data` builds a list for
  every `/CharProcs` key whatever the encoding, so the encoding changes
  which glyph a code shows, not which lists exist or are walked.
- Non-Type 3 fonts (Type 1 with standard names or `/Differences`,
  symbolic TrueType, CID with CMaps): with the descriptor already gone
  pdf.js has no font data, so `handleText` emits the same text operators
  whatever the encoding, widths or matrix; none is a save, restore,
  transform, form or group operator. No glyph procedure runs.
- Images: `addImageOps` wraps an image with a `/SMask` or `/Mask` in a
  balanced save, `setGState`, restore, and one with `/OC` in a
  marked-content pair; leaving them out changes no stack depth. An
  image's `/SMask` that is a form is read as image data by pdf.js,
  PDFium and poppler, never run as content. `/Decode`, `/Interpolate`
  and JPX or JBIG2 filters change only pixels; a decode or `/OC` error
  inside a Type 3 glyph empties the glyph in the viewer, so the viewer
  draws less than the probe, never pops more.
- Inline images: see V31-1.

## Findings

### V31-1: `maxImageSize: 1` lets pdf.js decode any inline image declared 1 x 1 at its real size: a 4 KB upload allocates 490 MB, a 1.1 MB upload costs 64 s of CPU, both accepted

- Severity: major (Worker memory and CPU past 128 MB and 30 s; a
  regression introduced by `85cd05d`, not on `4a02bbd`, not on `main`)
- Finding: pdf.js checks an image's size only from its dictionary
  (`buildPaintImageXObject`: `W * H > maxImageSize`). The probe now opens
  pdf.js with `maxImageSize: 1` (`check-stamp-order.ts:346`) and replaces
  only image XObjects (`build-stamp-probe.ts:244`, `:252`); inline images
  stay the caller's bytes. An inline image with `/W 1 /H 1 /F /DCT`
  passes the check, takes the small inline path (`createImageData`
  during `getOperatorList`) and `JpegStream` parses the whole JPEG at the
  frame size in its own header: a progressive frame of 16,000 x 16,000
  allocates 512 MB of coefficients from a 3.6 KB stream, and each
  repeated AC scan of a 7,000 x 7,000 frame (75 bytes, one EOBRUN per
  32,767 blocks) walks all 765,000 blocks again. The probe's charge
  counts those bytes as operators (about 375 KB a page fits under the
  500,000 held cap, 1.5 million in all), not the decode. With
  `maxImageSize: 0` every such image was skipped. The rewrite path runs
  the probe at `/inspect` and again at `/fields`, so it pays twice.
- Evidence (`/tmp/v33/scripts/gen-scanbomb.py`, `gen-scanbomb3.py`;
  `/tmp/v33/g10`):

  | Upload | Survey (85cd05d) | Rewrite (85cd05d) | Survey `4a02bbd` | `main` rewrite |
  |---|---|---|---|---|
  | `sb16k-10`, 4 KB, one page | incremental, 1.3 s, **490 MB** `ArrayBuffer`, 619 MB RSS | accepted `[0]`, 2.5 s, 490 MB | incremental, 0.13 s, 3 MB | ok, 0.12 s |
  | `sb12k-50`, 11 KB | incremental, **276 MB** | accepted, 276 MB | | |
  | `sb7k-1000`, 76 KB | incremental, 4.6 s CPU, 95 MB | accepted, 8.9 s CPU | incremental, 0.14 s | ok, 0.13 s |
  | `sb7k-5000`, 376 KB | incremental, **21.4 s** CPU | accepted, **42.9 s** CPU | | |
  | `sb7k-5000-p3`, 1.1 MB, three pages | incremental, **64.2 s** CPU | | | |
  | `sb7k-5000-p4`, 1.5 MB | `too_complex` (operator cap), 0.18 s | | | |

  A plain baseline JPEG inline (`dct7k`, 575 KB) is already
  `too_complex`; a 192 KB progressive one (`dct7k-prog`) is incremental
  at 96 MB. Inline JPX declared 1 x 1 was cheap here (not pursued).
- Fix: do not let pdf.js decode inline images in the probe. Either go
  back to `maxImageSize: 0` and make image XObjects in the probe empty
  forms with the sentinel (V30's alternative; a Type 3 glyph's `Do` then
  never throws), or keep 1 and refuse in the probe's content charge
  (`measure-content-streams.ts`) any inline image whose `/F` or
  `/Filter` names `DCTDecode`, `DCT`, `JPXDecode` or `JBIG2Decode`, read
  as pdf.js reads the inline dictionary. Add `sb16k-10` and `sb7k-1000`
  to the heap and CPU alarm in `check-stamp-order.test.ts`.

## Accepted residual risk: dvips bitmap fonts

The refused case is a Type 3 glyph that draws an inline image of more
than one pixel. Its main source is TeX run through dvips with PK bitmap
fonts and then Ghostscript; Ghostscript writes the same shape for any
bitmap Type 3 font in PostScript (old printer drivers set to send fonts
as bitmaps). pdfTeX, XeTeX and LuaTeX, and dvips with the Type 1
Computer Modern fonts TeX Live has shipped for two decades, write Type 1
or OpenType fonts, never bitmaps; Word, Google Docs, Chrome, LibreOffice,
Quartz, reportlab, matplotlib and Adobe write none either. In a
recruiting product the documents are offer letters, contracts and forms,
and the file is refused at upload, never stamped wrongly, so the caller
can export again. The acceptance is reasonable. No TeX was available in
this container, so this was not measured.

## Producer coverage

Generated here (`/tmp/v33/prod`), each through the survey (tail stamped
when incremental) and the rewrite (stamped when accepted), 128 MB heap:

| File | Survey | Rewrite |
|---|---|---|
| Chrome headless print, Letter, emoji, SVG, opacity, gradient, JPEG | incremental, stamped 504 to 513 | accepted `[0,0,0]`, stamped |
| Chrome headless print, A4, tagged, outline | incremental | accepted `[0,0,0]` |
| LibreOffice Writer from `.docx` (CJK, emoji, table, image, footnotes) | `active_content` | accepted `[0,0,0]`, stamped 471 to 503 |
| LibreOffice Writer, PDF/A-2 | `active_content` | accepted, stamped |
| LibreOffice Calc; Impress from `.pptx` (8 pages) | `active_content` | accepted, all zeros, stamped |
| reportlab Platypus (TTF, PNG with alpha, rotated alpha watermark) | incremental, stamped | accepted, stamped |
| matplotlib, `pdf.fonttype` 3 and 42 (mathtext, `imshow`, hatch, alpha) | incremental, stamped | accepted, stamped |
| fpdf2 2.9 (TTF, PNG with alpha, table, opacity, rotation, link) | `active_content` | accepted `[0,0,0]`, stamped |
| pycairo 1.29 (alpha image, gradient, group with alpha, clip) | incremental, stamped | accepted, stamped |
| Pillow scan-like image PDF; ImageMagick JPEG and PNG | incremental, stamped | accepted, stamped |

None was refused. On page 1 of the tagged A4 file the stamp sits in the
top right corner (text fills the bottom), so the bottom box counts 99;
checked by eye in the render. No pdfTeX, Ghostscript, Quartz, Word or
Adobe producer was available here.

## Real files

- `/tmp/v26/corpus15`: 13 of 15 incremental and stamped on both paths
  (475 to 3,919); the two `spike-out-unbalanced` files
  `content_unbalanced` and stamped through the rewrite (pushes
  `[0,3,0]`, `[0,3]`). The dense 30-page files (with 30 codes) are
  incremental and stamped on all pages.
- `/tmp/v31/lo`: `header`, `offer`, `trans` go to the rewrite
  (`active_content`) and are stamped (pushes `[0,0,0,0]`, `[0]`,
  `[0,0]`).
- `/tmp/v32/lo`: `chrome-emoji` incremental and stamped on both paths;
  `emoji`, `heavy`, `heavy2`, `heavy3` (`active_content`) and
  `heavy-noaction`, `heavy3-noaction` (`broken_structure`) accepted on
  the rewrite with all-zero pushes and stamped on every page (the low
  counts on some `heavy` pages are the top-right placement verify-30
  checked by eye).

## Verdict

FAIL: one major. V30-1 and V30-2 are closed and each part of the fix
goes red when reverted; dropping font keys and replacing image XObjects
leave pdf.js's stack operators and glyph procedures unchanged for every
font type; every producer available here is incremental or stamped
through the rewrite. But `maxImageSize: 1` lets pdf.js decode inline
images declared 1 x 1 at the size their JPEG data claims, which nothing
charges: a 4 KB upload takes 490 MB and a 1.1 MB upload 64 s of CPU, and
both are accepted (V31-1). The dvips residual risk is reasonably
accepted.

## Response

Fixed in `dbb953b` on `claude/streaming-pdf`. V31-1 is
closed; reading pdf.js for it found a second way past the image size
check, which is closed too.

### V31-1

- `check-stamp-order.ts`: the probe is read with `maxImageSize` 0 again,
  so `buildPaintImageXObject` drops every image whose width times height
  is above 0 before it reads any data.
- `build-stamp-probe.ts` (`copyImage`): every image XObject, image masks
  and images with a soft mask or mask included, becomes one shared empty
  form `<< /Type /XObject /Subtype /Form /BBox [0 0 1 1] >>` whose
  content is the sentinel. A Type 3 glyph that draws it runs a form,
  which pdf.js accepts (V30-2's `t3-form`), so Chrome's and LibreOffice's
  emoji glyphs are still read to their end; nothing of the caller's image
  (data, `/SMask`, `/Mask`, `/OC`, colour space) reaches pdf.js. The form
  names no resource, so it is one node of the execution graph however
  many images or contexts name it.

Reading pdf.js 6.5.438 for the second option found that `maxImageSize` 0
alone is not enough. The size check is `W * H > maxImageSize`, so a
negative width or height (or two tiny ones whose product is 0) passes
it, and then:

- an image mask goes to `PDFImage.createMask`, which asks for
  `((W + 7) >> 3) * H` bytes: 0 for a width of -1 to -7, and
  `DecodeStream.getBytes(0)` reads the whole stream through every filter;
- a JPX image takes its size from the codestream header, not the
  dictionary, and is decoded;
- a value may be a reference, which pdf.js resolves in the probe's own
  objects.

Measured on `f371147` with only `maxImageSize` set back to 0, 128 MB
heap: `/IM true /W -1 /H 1 /F /DCT` over `sb16k-10`'s JPEG, 4 KB, took
616 MB RSS on the survey and 621 MB on the rewrite, both accepted; the
same mask over 256 MB of zeros in 300 KB of Flate took 743 MB. Neither
needs an image codec, so refusing codec filters alone would not have
closed it.

So the charge now reads inline image dictionaries
(`find-decodable-image.ts`, through `scan-content.ts`, refused in the
probe's charge in `measure-content-streams.ts`; the analysis copy's text
extraction builds no image and is not changed). From the first `BI` of a
stream on, pdf.js finds each image's end by heuristics the scan does not
follow, so every `BI` byte pair is read as a dictionary pdf.js could
parse there, token by token as its `makeInlineImage` does (comments
skipped, names `#xx` decoded, arrays and dictionaries to their matching
bracket, up to `ID`). The stream is refused when any such dictionary:

- has a `/W`, `/Width`, `/H` or `/Height` that is not a plain number of
  at least 1 (a sign, a fraction below 1, a split `-` and number, an
  escaped key such as `/#57` are all caught by reading the decoded key
  and the value token);
- holds a reference, or a value pdf.js may read differently (an `R`,
  `BI` or `ID` token as a value, a key that is not a name after the
  first entry, unbalanced brackets);
- names `DCT`, `DCTDecode`, `JPX`, `JPXDecode` or `JBIG2Decode`
  anywhere, as a name or in a filter array.

A `BI` whose first token is not a name is let go: pdf.js refuses such a
key (`FormatError`), which ends the stream, so nothing is decoded. That
keeps "BI" inside image data or later text from refusing a file, except
in the rare case where a name follows it. The bytes read for all
candidates of a stream are capped at 4 times its length plus 64 KiB;
past that the stream is refused.

The codec rule is kept as defence in depth. With the dimension and
reference rules in place pdf.js with `maxImageSize` 0 never reaches a
codec for an inline image, so the codec rule only refuses more; it is
kept because the codecs are where a small upload grows most (a
progressive frame's coefficients, a JPX tile), and because its cost is
small: no producer or real file measured here writes an inline JPEG,
JPEG 2000 or JBIG2 image, and a file refused at upload can be exported
again. Stated in the plan's accepted residual risk.

| Upload | `f371147` survey | Fix, survey | Fix, rewrite |
|---|---|---|---|
| `sb16k-10`, 4 KB | incremental, 619 MB RSS | `too_complex`, 0.10 s CPU, 137 MB | refused, 0.04 s |
| `sb7k-1000`, 76 KB | incremental, 4.6 s CPU | `too_complex`, 0.11 s, 138 MB | refused, 0.05 s |
| `sb7k-5000-p3`, 1.1 MB, three pages | incremental, 64 s CPU | `too_complex`, 0.14 s, 142 MB | refused, 0.05 s |
| `dct7k-prog`, 192 KB | incremental, 96 MB | `too_complex`, 0.11 s | refused |
| Mask `/W -1`, `sb16k-10`'s JPEG | incremental, 617 MB | `too_complex`, 0.10 s, 129 MB | refused |
| Mask `/W -1`, 256 MB of zeros in Flate (300 KB) | incremental, 740 MB | `too_complex`, 0.11 s, 137 MB | refused |
| Mask `/W 1 /H 1`, the same Flate | incremental, 743 MB | incremental, 0.15 s, 140 MB | accepted `[0]` |
| `/W -1` JPX, image or mask | incremental or refused | `too_complex` | refused |

The last but one row is the case `maxImageSize` 1 decoded and 0 drops
unread, so it stays incremental.

Changed by intent: a Type 3 glyph with a 1 x 1 inline image (V30-2's
table: incremental) is refused again (`content_unbalanced`), since at
`maxImageSize` 0 the image throws in the glyph (checked: incremental and
accepted on `f371147`, `content_unbalanced` and refused on the fix); it
joins the dvips case in the accepted residual risk.

Tests:

- `check-stamp-order.test.ts`, "surveys inline images pdf.js would
  decode past their declared size within 128 MB of heap and 2 s":
  `sb16k-10`, `sb7k-1000` and the 1.1 MB three-page file (built from the
  verifier's JPEG parts), the negative-width Flate mask and the 1 x 1
  Flate mask, in a child Node at `--max-old-space-size=128`: verdicts
  `too_complex` four times and `incremental`, each under 2 s of CPU, peak
  RSS under 320 MB (about 0.5 s for the test). On `f371147` it is red
  (all five incremental; the run took the 64 s file).
- `find-decodable-image.test.ts`: real dictionaries (gray, CCITT with
  `/DP << /K -1 ... >>`, `[/AHx /Fl]`, a 1 x 1, "BI" in later text) pass;
  a negative, split, tiny, escaped or referenced dimension, a referenced
  filter, `/DCT`, `/JP#58Decode`, JBIG2 in an array, a nested `BI` value,
  `ID` inside an array and unbalanced brackets are refused.
- The V30-2 emoji test (`stamp-incremental.test.ts`) passes unchanged.

Single mutations, each restored (`check-stamp-order.test.ts` and
`stamp-incremental.test.ts`): `maxImageSize` 1 (red, the 1 x 1 mask);
image replacement off (red, the emoji test); the refusal in the charge
off (red); the dimension rule off (red, the negative-width mask); the
codec rule off (red, the three JPEG files are then incremental and
cheap).

### Regressions

Each file in its own Node process at 128 MB of heap, survey (tail
stamped when incremental) and rewrite (stamped when accepted), stamps as
dark pixels in the bottom-right box in pdf.js on `@napi-rs/canvas`, on
`f371147` and on the fix:

- 228 files: `/tmp/v26/corpus15`, `/tmp/v31/lo`, `/tmp/v32/lo`,
  `/tmp/v33/prod` and the 190 verify-25 to verify-29 probe files from
  `/tmp/v26` to `/tmp/v31`. Verdicts and stamp presence (every page over
  50 dark pixels or not) are identical on `f371147` and the fix for all
  228. `res.orig.pdf` (10.7 MB) ran out of the harness's heap on both
  while the harness itself stamped it; through the contract alone it is
  `too_complex` on the survey and accepted on the rewrite on both.
- `/tmp/v26/corpus15`: 13 of 15 incremental and stamped on both paths
  (the dense 30-page files with 30 codes, on every page); the two
  `spike-out-unbalanced` files `content_unbalanced` and stamped through
  the rewrite (pushes `[0,3,0]`, `[0,3]`).
- `/tmp/v31/lo`: `header`, `offer`, `trans` to the rewrite and stamped.
- `/tmp/v32/lo`: `chrome-emoji` incremental and stamped on both paths;
  `emoji`, `heavy`, `heavy2`, `heavy3`, `heavy-noaction`,
  `heavy3-noaction` accepted on the rewrite with all-zero pushes and
  stamped on every page (the low `heavy` counts are the top-right
  placement checked before).
- `/tmp/v33/prod`: none refused; Chrome, cairo, reportlab, matplotlib,
  Pillow and ImageMagick files incremental and stamped, LibreOffice,
  fpdf2 and the Impress export through the rewrite and stamped.
- Dense 30-page files, one run each: `dense-30` survey 2.71 s wall, 3.59
  s CPU; `dense-30-objstm` 2.64 s wall, 3.54 s CPU.

### Runs

On the fix: `pnpm typecheck` exit 0; `pnpm lint` exit 0; `pnpm test`
49 files, 371 tests, exit 0; `pnpm test:concurrency` 5 files, 5 tests,
exit 0; `pnpm test:e2e --trace off` (headless shell 1243) 6 of 6
`@critical`, exit 0. No wrangler, workerd, webhook-receiver or vite
process left running.
