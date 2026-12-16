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
