# Verification 32: Plan 0002 paperfulpost exec A (verify-31 fixes, inline image scan)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Revision: streaming upload and incremental stamping", Security analysis item 4 ("Accepted residual risk"), Execution "Verify-31 fixes" |
| Commits | `dbb953b`, `86d22a4` on `claude/streaming-pdf`, PR 9 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write these commits) |
| Date | 2026-12-17 |
| Verdict | PASS (0 blockers, 0 majors, 2 minors) |

Scope, as briefed (round 11, narrow): check that V31-1 is closed and its
tests go red on revert; attack `find-decodable-image.ts` as a second
reading of pdf.js 6.5.438's `Parser.makeInlineImage` and `Lexer`; check
that one shared empty form for every probe image XObject adds no role
conflict, cycle or Type 3 context false positive; rerun the real files
and producer exports.

## Runs

On `86d22a4`, tree clean:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 49 files, 371 tests, 50.1 s |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 6 of 6 `@critical` |

Probes ran from `/tmp/v35` with throwaway worktrees of `f371147` (the
commit before the fix) and `main` (`2ab6fa5`), removed after.
Generators are in `/tmp/v35/scripts`, files in `/tmp/v35/g`,
`/tmp/v35/rl`, `/tmp/v35/rln` and `/tmp/v35/cairo`. Each cost run calls
the contract client in a child Node at `--max-old-space-size=128` and
prints CPU time and peak RSS. Stamps are dark pixels in the 150 x 80 pt
bottom-right box in pdf.js on `@napi-rs/canvas`. No wrangler, workerd,
webhook-receiver or vite process was left running.

## Fix verification

All of `dbb953b`'s source changes (`build-stamp-probe.ts`,
`check-stamp-order.ts`, `measure-content-streams.ts`, `scan-content.ts`)
reverted to `f371147`, tests kept: the heap and CPU alarm in
`check-stamp-order.test.ts` goes red (it took 73 s, running the 64 s
file). Single mutations, each restored:

| Mutation | Result |
|---|---|
| Refusal in the charge off (`measure-content-streams.ts:164`) | red, the heap and CPU alarm |
| `maxImageSize` back to 1 (`check-stamp-order.ts:349`) | red, the heap and CPU alarm |
| Image replacement off (`isImage` false in `build-stamp-probe.ts`) | red, the V30-2 emoji test |

Verify-31's files on the fix: `sb16k-10`, `sb7k-1000`, `sb7k-5000-p3`
and `/tmp/v34/g`'s negative width masks (DCT, Flate, JPX, RGB DCT) are
`too_complex` on the survey and refused on the rewrite, in 0.02 to 0.15
s of CPU and 121 to 145 MB peak RSS; `pos-mask-fl300m` (a 1 x 1 mask over
256 MB of Flate zeros) stays incremental and accepted, 0.17 s. V31-1 is
closed.

## `find-decodable-image.ts` against pdf.js 6.5.438

Read from `pdfjs-dist/legacy/build/pdf.worker.mjs` and checked against
`unpdf`'s bundle of the same version.

- Which inline images pdf.js decodes at `maxImageSize` 0: only in
  `buildPaintImageXObject`, after `w = dict.get("W", "Width")`,
  `h = dict.get("H", "Height")`, a check that both are truthy numbers,
  and `w * h > maxImageSize`. So exactly the images whose two first-found
  dimensions are non-zero numbers with a product of 0 or below (a
  negative, or an underflow such as two values near 1e-200). The scan
  requires every `/W`, `/Width`, `/H`, `/Height` to be a run matching
  `^\d+(\.\d*)?$` of at least 1, which pdf.js's `getNumber` reads as the
  same value, so the product is at least 1. Infinity from a long digit
  run gives an Infinity product, which is dropped.
- Nothing decodes before that check: `makeInlineImage` builds the filter
  chain, and every filter constructor in this version is lazy (Flate
  reads its two header bytes; CCITT, JPEG, JBIG2, JPX, LZW, RunLength
  and Brotli read nothing). `findDCTDecodeInlineStreamEnd` and the cache
  key read raw bytes only. Text extraction (`read-pdf-layout.ts`, default
  `maxImageSize`) never sees an inline image: the analysis copy drops
  them (`canonicalize-content.ts`) and makes image XObjects 1 x 1.
- Lexing agrees with pdf.js where it matters. Before the first `BI`
  token, string, comment, name and hex string boundaries are the same in
  both lexers (pdf.js's command splitting and number lexing only split a
  regular run, never move a delimiter boundary), so any `BI` pdf.js can
  see is a byte pair at or after the scan's start; a page's `/Contents`
  parts are scanned joined, so a string left open in one part is seen
  (`a12-strcarry`). From there every pair is read from the byte after
  it, where pdf.js's lexer also resumes. Name decoding (`#xx`, a `#`
  before a delimiter or a non-hex byte) matches `Lexer.getName`.
- The "first token not a name" escape: pdf.js throws `FormatError`
  ("Dictionary key must be a name object") and, with errors ignored, ends
  that operator list. `BI 5 /IM true /W -1 /H 1 /F /Fl ID ...` over 256
  MB of Flate zeros (`a1-num-first`) is `content_unbalanced` in 0.14 s
  and refused on the rewrite: nothing is decoded.
- Values: an `R`, `BI` or `ID` as a value, a number followed by a
  non-name (pdf.js's `n g R` reference), `{`, `)` and unbalanced
  brackets are refused; an array or a real for `/W`, `/W 1e9` (pdf.js
  reads 1 and then the command `e9`), `-\n1` (pdf.js skips line ends
  after a sign), `--1`, long keys, `#`-escaped keys and a 251-digit
  fraction are all refused by the dimension rule.

| File (`/tmp/v35/g`) | Survey | Rewrite |
|---|---|---|
| `a1-num-first` (number first, then a negative mask) | `content_unbalanced`, 0.14 s | refused |
| `a2-comment-first`, `a3-tiny`, `a4-signnl`, `a5-dblminus`, `a6-long`, `a15-warray`, `a19-esc` | `too_complex`, 0.11 to 0.14 s | refused |
| Negative mask in a form, Type 3 glyph, tiling cell, soft mask group (`a7` to `a10`) | `too_complex`, under 0.14 s | refused |
| Split across `/Contents` parts; after an image with `((((` data; inside AHx data (`a11`, `a13`, `a18`) | `too_complex` | refused |
| Negative mask in an annotation appearance (`a14`; the probe has no annotations, the Worker never renders it) | incremental, 0.13 s | accepted `[0]` |
| 1 x 1 Flate mask; CCITT `/Columns 1000000 /Rows 1000000` declared 1 x 1 (`a16`, `a17`) | incremental, 0.15 s | accepted `[0]` |

No inline image tried here is decoded, and every case peaks under 145
MB RSS (the Node baseline of this harness is about 120 MB). The scan's
own work is bounded: tokens read across all candidates of a stream are
capped at 4 times its length plus 64 KiB, past which it refuses.

## One shared empty form

- The form has no `/Resources` and its content is only the sentinel, so
  it is one graph node with no edges; it cannot close a cycle.
- pdf.js's circular-reference set is per path (`new RefSet(prevRefs)` in
  each `getOperatorList`), not per document, so the same form drawn twice
  on a page, in a form and in a glyph runs every time. `a20-shared` (one
  image drawn twice on the page, once through a form and three times
  through a Type 3 glyph) is incremental, stamped 519, and accepted
  `[0]`, stamped 512.
- The Type 3 context rule (`hasContextBoundFont`) is about fonts whose
  glyphs name resources; the form names none and loads no font, and the
  glyph that draws an image named it before the change too, so the rule
  sees nothing new.
- `copyRef` returns the shared form before its role-keyed cache, only
  for role `xobject` and `/Subtype /Image` (resolved as pdf.js resolves
  it); an image object also reached in another role is copied there as
  before.

## Findings

### V32-1: the codec rule refuses ReportLab's `drawInlineImage` of any JPEG, which pdf.js would not decode

- Severity: minor (a deterministic false refusal from a common producer,
  through a secondary API; not on `main`, not on `f371147`)
- Finding: `find-decodable-image.ts:29` and `:69` refuse a stream whose
  inline dictionary names `DCT`, `DCTDecode`, `JPX`, `JPXDecode` or
  `JBIG2Decode`. ReportLab 5.0.1's `canvas.drawInlineImage` with a JPEG
  writes `BI /W 120 /H 60 /BPC 8 /CS /DeviceRGB /F [/A85 /DCT] ID`
  (`reportlab/pdfgen/pdfimages.py:65`). With `maxImageSize` 0 and the
  dimension rule, pdf.js drops such an image before reading any data,
  so the rule buys nothing here, as the Response itself says. The plan's
  accepted residual risk states "None of the producers or real files
  measured writes such a page"; ReportLab does.
- Evidence (`/tmp/v35/rl/rl-inline-jpg-a851.pdf`, 5 KB, one page, a 3 KB
  JPEG logo): fix `too_complex` on the survey and refused on the
  rewrite; `f371147` incremental, stamped 520, and accepted `[0]`,
  stamped 515; `main` accepted. ReportLab's inline PNG export
  (`rl-inline-png-a851`, 157 KB) is refused on `main`, `f371147` and
  the fix alike, by an earlier cap, so it is not part of this finding.
  pycairo 1.29 (cairo 1.18) writes no inline images, JPEG mime data
  included. No Ghostscript was available here: its `pdfwrite` writes
  images under 4,000 bytes inline, and whether it passes a small JPEG
  through inline as `/DCT` was not measured.
- Fix: drop the codec rule and keep the dimension and reference rules,
  which are what close V31-1. The `sb*` files in the heap and CPU alarm
  are declared 1 x 1, so at `maxImageSize` 0 they are then dropped
  unread: change their expected verdict to incremental and keep the
  heap and CPU bounds, which are the alarm. Or keep the rule and correct
  the plan's residual risk to name ReportLab `drawInlineImage` JPEGs as
  refused.

### V32-2: reading every "BI" pair refuses a few percent of files with larger inline images, by chance in their data

- Severity: minor (random false refusals, rare in modern producers; not
  on `main`, not on `f371147`)
- Finding: from the first inline image on, every `B` `I` byte pair is
  read as a dictionary (`find-decodable-image.ts:137`), and one whose
  first token is a name but whose next tokens are not plain values is
  refused (`:79`, `:80`, `:126`). In image data, `BI/` or `BI` then
  whitespace and `/` happens by chance, and what follows is then almost
  never a plain value. ASCII85 data (which ReportLab's
  `drawInlineImage` always uses in this version: with `useA85` 0 it
  crashes) has every byte in the alphabet that triggers it.
- Evidence: `/tmp/v35/rln`, 30 ReportLab `drawInlineImage` pages with a
  100 x 100 noise PNG (40 KB each): 2 of 30 refused on both paths on the
  fix (`rl-n100-10`: `BI/K^^[M=Q`0` in the A85 data; `rl-n100-28`), 0
  of 30 on `f371147`; with 48 x 48 images (10 KB) 0 of 30. Direct calls
  of `findDecodableImage` on one page of content with one random image
  (`tmp/v35/rate.mjs`):

  | Image data | Refused |
  |---|---|
  | ASCII85, 4 KB of bytes | 9 of 1,000 |
  | ASCII85, 16 KB | 35 of 1,000 |
  | ASCII85, 64 KB | 112 of 1,000 |
  | Raw binary (Flate), 4 KB | 0 of 1,000 |
  | Raw binary, 64 KB | 7 of 1,000 |
  | Raw binary, 1 MB | 8 of 200 |

  The plan's residual risk names this case ("a "BI" in later text or
  image data followed by a name and then something no inline dictionary
  holds") and says no file measured has it; the rate above is what it
  costs where inline images are large.
- Fix: refuse a candidate only for what can make pdf.js decode: a
  dimension that fails the rule, a reference, or a `BI` value. Where the
  scan cannot follow a candidate in step (a non-plain value, a non-name
  key), pdf.js either stores a command as the value and goes on, or
  throws; model `Lexer.getObj`'s command splitting for that value and
  keep reading, instead of refusing. Or state the measured rate in the
  plan's residual risk.

## Real files and producers

Each in its own Node at 128 MB of heap, survey (tail stamped when
incremental) and rewrite (stamped when accepted), on the fix and on
`f371147`: verdicts identical for all 38 files of `/tmp/v26/corpus15`,
`/tmp/v31/lo`, `/tmp/v32/lo` and `/tmp/v33/prod`; every stamp box over
50 dark pixels except page 1 of `chrome-print-tagged` (99, the top-right
placement checked by eye in verify-31).

- `/tmp/v26/corpus15`: 13 of 15 incremental and stamped on both paths;
  the two `spike-out-unbalanced` files `content_unbalanced` and stamped
  through the rewrite (pushes `[0,3,0]`, `[0,3]`). The dense 30-page
  files with 30 codes: incremental and stamped on all 30 pages, rewrite
  accepted with all-zero pushes, about 8 s for both paths together.
  (With 31 codes, one more than pages, both refuse on the fix and on
  `f371147` alike, as in verify-31's base runs: a harness artefact.)
- `/tmp/v31/lo`: `header`, `offer`, `trans` to the rewrite, stamped.
- `/tmp/v32/lo`: `chrome-emoji` incremental and stamped on both paths;
  `emoji`, `heavy`, `heavy2`, `heavy3`, `heavy-noaction`,
  `heavy3-noaction` accepted on the rewrite with all-zero pushes and
  stamped on every page.
- `/tmp/v33/prod`: none refused. Chrome, cairo, reportlab Platypus,
  matplotlib, Pillow and ImageMagick incremental and stamped;
  LibreOffice, fpdf2 and the Impress export through the rewrite and
  stamped.

## Verdict

PASS: no blocker or major. V31-1 is closed and goes red when reverted;
at `maxImageSize` 0 pdf.js 6.5.438 decodes an inline image only when its
declared product is 0 or below, and the scan's dimension and reference
rules, read in step with pdf.js's lexer from every `BI` pair, catch every
variant tried (signs, splits, escapes, tiny fractions, arrays, forms,
glyphs, cells, soft masks, split contents). The shared empty form adds
no cycle, role conflict or Type 3 context hit, and no real file or
producer export changes verdict. Two minors: the codec rule refuses
ReportLab's inline JPEGs for no security gain (V32-1), and reading every
`BI` pair refuses a few percent of pages with large inline images by
chance (V32-2).

## Response

Both minors fixed. Probes and scripts are in `/tmp/v36` (`rate.mjs`,
`fuzz.mjs`, `worst.mjs`, `real.mjs`; logs `attacks.txt`,
`reg-fix.txt`, `dense.txt`, `rate-fix.txt`, `rate-base.txt`,
`fuzz2.txt`).

### V32-1

The codec rule is gone (`find-decodable-image.ts`, `readName`). As the
finding shows, at `maxImageSize` 0 pdf.js decodes an inline image only
when W and H are non-zero numbers with a product of 0 or below, so the
dimension and reference rules alone keep it from any codec. The heap
and CPU alarm in `check-stamp-order.test.ts` now expects the three
declared 1 x 1 JPEG files to stay incremental (pdf.js drops them
unread), keeps the negative Flate mask `too_complex`, and keeps its
bounds (each under 2 s, peak under 320 MB in the 128 MB child), which
are the alarm. `rl-inline-jpg-a851`: incremental and stamped (461 dark
pixels), accepted on the rewrite `[0]` and stamped (514).

### V32-2

Approach: follow pdf.js, not the fallback. `findDecodableImage` now walks
the content token by token from the first inline image, in step with
pdf.js's lexer (their string, comment, name and hex string boundaries
agree, as this verification established). At each `BI` token it checks
the dictionary as before, takes the filter name as `makeInlineImage`
does (`dict.get("F", "Filter")`, the first array element if a name),
and skips the data to where pdf.js resumes: `find-inline-image-end.ts`
ports `findDCTDecodeInlineStreamEnd`, `findASCII85DecodeInlineStreamEnd`,
`findASCIIHexDecodeInlineStreamEnd`, `inlineStreamSkipEI` and
`findDefaultInlineStreamEnd` byte for byte, including the default
finder's 15 byte ASCII check and its second `Lexer` over 75 bytes with
`EvaluatorPreprocessor.opMap` (a port of `getObj`, `getNumber`,
`getString`, `getName`, `getHexString` and command splitting), its
quirks included ("EEI" is no match; the end of the stream goes back to
the last candidate). pdf.js resumes with the byte after `ID` as its
lexer's current byte, so only whitespace there keeps the walk in step.

Wherever the walk cannot be sure it is in step, it falls back to the
verify-31 behaviour (every "BI" pair read as a dictionary) from a place
pdf.js cannot resume before: a "BI" inside a longer regular run (pdf.js
splits `qBI`), an `ID` not exactly followed by whitespace, a first key
that is no name, a lexer error in the default finder's check, a JPEG
walk that would not end (pdf.js loops forever on a segment marker in
the last two bytes), or the work budget spent (the finders charge the
same budget as token reading). A dictionary the walk cannot follow is
still refused, in step or not.

False refusals, direct calls on one page with one random image (base is
`a765284`):

| Image data | Base | Fix |
|---|---|---|
| ASCII85, 4 KB | 2 of 1,000 | 0 of 1,000 |
| ASCII85, 16 KB | 39 of 1,000 | 0 of 1,000 |
| ASCII85, 64 KB | 145 of 1,000 | 0 of 1,000 |
| ASCII85, 1 MB | 176 of 200 | 0 of 200 |
| Raw binary (Flate), 4 KB | 0 of 1,000 | 0 of 1,000 |
| Raw binary, 64 KB | 9 of 1,000 | 0 of 1,000 |
| Raw binary, 1 MB | 13 of 200 | 0 of 200 |
| ReportLab `drawInlineImage`, `/tmp/v35/rln` (30 x 40 KB, 30 x 10 KB) | 2 of 60 | 0 of 60, all incremental and stamped, all accepted |

The scan costs 0.1 ms for a 1 MB ASCII85 page and 3 ms for 1 MB of raw
data. Worst cases (`worst.mjs`, 4 MB of `EI ` or of JPEG markers after
one image) take under 340 ms, bounded by the budget.

Soundness, differentially (`fuzz.mjs`): 14,300 generated pages with one
to three inline images (no filter, Flate, ASCII85, ASCII hex, DCT, both
keys, null filters) whose data mixes "EI", line ends, "~", ">", JPEG
markers, unknown and known commands, parentheses, comments and hostile
negative masks, each read by pdf.js 6.5.438 at `maxImageSize` 0 and
checked for an image operator: no page where pdf.js decodes an image
and the scan lets it through; about 5 percent of the pages are refused
that pdf.js would not decode (the fallback). The run catches the
finders mattering: with the default finder never accepting, 111 of 300
pages are let through; without the ASCII85 finder 3, without the DCT
finder 1.

### Attack files

Each in a child Node at 128 MB of heap, survey then rewrite
(`attacks.txt`):

| Files | Survey | Rewrite | CPU, peak RSS |
|---|---|---|---|
| `/tmp/v34/g` negative masks (DCT, Flate, JPX, RGB DCT, JPX) | `too_complex` | refused | 0.03 to 0.11 s, 124 to 139 MB |
| `t3-inline1` | `content_unbalanced` | refused | 0.10 s, 136 MB |
| `pos-mask-fl300m` | incremental | accepted `[0]` | 0.18 s, 141 MB |
| `sb16k-10`, `sb7k-1000` | incremental | accepted `[0]` | 0.12 to 0.17 s, 130 to 141 MB |
| `sb7k-5000-p3` (1.1 MB, three 375 KB JPEGs) | incremental | accepted `[0,0,0]` | 0.22 to 0.33 s, 147 to 156 MB |
| `/tmp/v35/g` `a1` to `a20` | as in verify-32, except `a18` | as in verify-32, except `a18` | 0.03 to 0.19 s, 121 to 144 MB |

`sb7k-5000-p3` peaks above 145 MB because of its size, not decoding:
the same file with `/F /DCT` replaced by `/F /Fl` peaks at 147 to 158
MB, a 0.8 MB LibreOffice export (`heavy3`) at 195 MB, and its 0.3 s of
CPU is far from the 64 s pdf.js spent decoding it at `maxImageSize` 1.
`a18-hexdata` (a negative mask after "BI" inside ASCII hex data) is now
incremental and accepted: pdf.js ends that image's data at its first
">", then the first "EI", so the inner "BI" is data and never parsed;
its CPU and peak show nothing decoded.

### Regressions and tests

`/tmp/v26/corpus15`, `/tmp/v31/lo`, `/tmp/v32/lo`, `/tmp/v33/prod`,
`/tmp/v35/rl`, `/tmp/v35/rln` and `/tmp/v35/cairo` (`reg-fix.txt`):
verdicts as in verify-32 except the three ReportLab files above, now
accepted, and nothing refused but `rl-inline-png-a851`
(the earlier cap) and, with one code more than pages, the two dense
30-page files (the harness artefact); with 30 codes both are
incremental, stamped on all 30 pages and accepted with all-zero pushes
(`dense.txt`). 13 of 15 corpus files incremental; every stamp box over
50 dark pixels except page 1 of `chrome-print-tagged` (99, as before).

Mutations, each restored: in `find-decodable-image.test.ts`, every
"BI" pair read again (V32-2 back), the codec rule back (V32-1 back),
the default finder never accepting, an unknown command accepted, no
ASCII85 finder, no DCT finder, a split `qBI` ignored, and no fallback
after losing step each go red. In the heap and CPU alarm,
`maxImageSize` 1 and the dimension rule off each go red.
