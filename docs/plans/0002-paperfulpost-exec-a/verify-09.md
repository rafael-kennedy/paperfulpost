# Verification 09: Plan 0002 paperfulpost exec A (unit 2b, round 4)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `c8783b7..11ef768` (this round reviews `11ef768`, the fixes for verify-08) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS |

Scope: confirm V8-1 to V8-3, judge whether the analysis copy closes the
class "measured differently from what pdfjs processes", probe what the
copy still passes to pdfjs uncapped (font programs, ToUnicode and
encoding CMaps, widths, Type3 fonts, `/ExtGState` fonts, shared
resources, many pages near the page cap, the 32 MiB build limit, memory
against the 128 MB Worker limit), check that rectangle results are
unchanged by the copy, and review `11ef768` for new problems.

Runs on `11ef768`: `pnpm typecheck` exit 0, `pnpm lint` exit 0,
`pnpm test` 27 files and 202 tests pass, `pnpm test:concurrency` 3 files
and 3 tests pass.

Probes called `inspectPDF` then `readPDFLayout` directly, as the route
does, on synthetic one-page PDFs (Node 22, this container). "Extra RSS"
is peak RSS minus the 180 MB a trivial control file peaks at; Node's
RSS overstates live memory, but every figure below that is called over
the Worker limit is several times over it. The control (Helvetica,
`(hello) Tj`) inspects in 15 ms and lays out in under 0.1 s.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | The V8-1 spelling, the V8-2 shadowed object and the V8-3 words are real alarms. Nothing covers V9-1 to V9-3. |
| 2 | Security and privacy controls implemented | Findings | Content caps hold on the copy; font data pdfjs parses is uncapped (V9-1, V9-2) and the inflate guard can be bypassed for streams the copy keeps raw (V9-3). |
| 3 | Migration, rollback, generator changes | Pass | None in this commit. |
| 4 | Non-lint conventions | Pass | |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | Only `docs/api/errors.md`, the plan, `verify-08.md` and `src/` changed. |
| 6 | Deviations listed | Pass | "Analysis copy" records the design, caps, timings and the seam for unit 3. |
| 7 | `Plan:` trailers present | Pass | `11ef768` carries it. |

V8-1 confirmed: `read-content-token.ts` returns `<<` and `>>` as
two-byte tokens and the content-cap test refuses `<</A(>%)>>/Fm0 Do`
drawn 2,000 times. V8-2 confirmed: the shadowed file is accepted and
creates in under 2 s, since pdfjs reads only pdf-lib's view. V8-3
confirmed: `date` takes no substitutions, and `{{rate}}`, `{{data}}`,
`{{Kate}}` and the others are left alone while `{{daet}}`, `{{ddate}}`,
`{{dte}}` and `{{dat}}` are refused.

Rectangles: the expected fields in `resolve-signature-fields.test.ts`
are unchanged by `11ef768` (only the import changed) and pass. A probe
of two pages (CropBox, `/Rotate` 90 and 270, a landscape MediaBox,
text at 90 and 180 degrees, a form drawn twice) gave identical
`getTextContent` items (string, width, height, transform, EOL) and
identical `view` and `rotate` on the original and on the copy; only
pdfjs's internal `fontName` id differs, which `readTextRuns` drops.

Judgement on the class. For content streams it is closed by
construction: pdfjs now parses page contents, forms and Type3 glyph
procedures only as our re-serialized tokens, from objects written once
without object streams, so a lexer or object-resolution difference can
only make pdfjs see what we counted. It is not closed for the streams
the copy keeps byte for byte (font programs, ToUnicode and encoding
CMaps, `/CIDToGIDMap`): their only bound is the raw-byte inflate guard,
which still reads the file differently from pdf-lib (V9-3). And a
second class remains open whatever the parsing: work pdfjs does on
font data that no cap measures at all (V9-1, V9-2).

Tried without a finding: a Type3 font whose glyph draws a form (charged
once, 0.08 s); a Type3 font with three 3.9 MB path glyph procedures
(accepted: 0.68 s inspect, 1.1 s total, the
operator list pass on Type3 glyphs is bounded by the document cap); a
font reached only through `/ExtGState /Font` (copied and laid out); four
pages of 3.9 MB vector content each, Flate (15.6 MB copy, 0.9 s inspect,
1.3 s total); shared resource dictionaries (memoized by dictionary in
both the copy and the charge, each `Do` still charged per page); a
60 MB Flate font program of zeros within the guard (0.35 s, but see
V9-3 on memory). No quadratic path found in `canonicalize-content.ts`:
inline image scans restart only after the previous image's end.

## Findings

### V9-1: Font tables pdfjs expands during getTextContent are uncapped: a 1 KB file costs seconds and gigabytes

- Severity: major
- Finding: the copy keeps every font dictionary as pdf-lib parsed it,
  and pdfjs expands three of its tables into one entry per code while
  loading the font for `Tf`, with no limit that fits a Worker: a
  composite font's `/W` (and `/W2`) range form `c_first c_last w`
  (`extractWidths` loops from first to last, unbounded); a ToUnicode or
  embedded `/Encoding` CMap's `bfrange`/`cidrange` (`mapBfRange` and
  `mapCidRange` stop only at 2^24 - 1 entries per CMap, and each font
  has its own); and `/CIDToGIDMap`, one Map entry per two bytes. None
  of these is a content stream, so no cap charges them. The outcome is
  the uncoded 5xx at the CPU or memory limit that V6-2 was raised to
  prevent.
- Evidence: `/W [0 20000000 500]` on a CIDFontType2 (1,002-byte file):
  inspect 11 ms, total 9.9 s, about 1.6 GB extra RSS; at 1,000,000 it is
  0.39 s and 90 MB. One ToUnicode line `<00000000> <00FFFFFE> <0041>`
  in `beginbfrange` (811-byte file): 18.1 s, about 1.75 GB; at
  1,000,000 entries 1.4 s and 220 MB. A 32 MB `/CIDToGIDMap` of `01`
  bytes, Flate (33 KB file, within the inflate guard): 6.2 s, about
  1.2 GB. Each is per font, so several fonts multiply it.
- Fix: charge font tables in the copy, per document, as "mapped
  codes": for `/W` and `/W2`, last minus first plus one for each range
  and the element count of each explicit array; for each ToUnicode and
  `/Encoding` CMap stream, lexed with `readContentToken`, last minus
  first plus one for each range opened inside `beginbfrange` and
  `begincidrange` (not `begincodespacerange`), one per `bfchar` and
  `cidchar` entry; for `/CIDToGIDMap`, decoded bytes divided by two.
  Refuse past a document cap, for example 262,144 (four full 16-bit
  fonts; one 262,143-entry ToUnicode measured 0.28 s and about 70 MB
  extra RSS, a 262,143-wide `/W` 0.1 s and 30 MB). Add the three
  one-line files above to the content-cap test as refused.

### V9-2: A few hundred bytes of CFF cost pdfjs about 1.6 s a glyph

- Severity: major
- Finding: pdfjs validates every CFF charstring when it loads the font
  (`parseCharStrings` runs `parseCharString` per glyph), following
  `callsubr`/`callgsubr` to a depth of 10 with a budget of 67,108,864
  tokens per glyph, not per font. Nine global subroutines that each
  call the next ten times make every glyph spend the whole budget. The
  font program (`/FontFile3 /Subtype /Type1C`) is copied byte for byte,
  so neither the content caps nor its size bounds this. Type1 programs
  (`/FontFile`) are converted through the same charstring path. Byte
  caps cannot bound it: the cost is exponential in subroutine depth.
- Evidence: a 329-byte CFF with 5 glyphs, as a Type1 font's
  `/FontFile3` (1,054-byte PDF): inspect 10 ms, layout 8.0 s. The same
  with 10 glyphs (364 bytes): 15.7 s. Linear in glyphs, so a font of a
  few hundred glyphs runs for minutes, far past the Worker CPU limit.
- Fix: drop font programs from the analysis copy (`/FontFile`,
  `/FontFile2`, `/FontFile3` removed from every copied font
  descriptor). Text extraction uses them only for built-in encodings
  and for widths missing from `/Widths` or `/W`; pdfjs falls back to
  the encoding and standard metrics. Before choosing it, run the
  existing fixtures and one font-dependent fixture (an embedded subset
  font with `/Widths` and `/Differences` but no ToUnicode) and compare
  text and widths on the copy; record any change in Deviations. If
  TrueType must stay (its `glyf` and hinting checks are linear), drop
  only `/FontFile` and `/FontFile3` and cap the decoded `/FontFile2`
  bytes per document (V9-3's decode gives the count). Add the 5-glyph
  CFF file to the content-cap test with a time assertion.

### V9-3: The inflate guard reads streams differently from pdf-lib, and the copy keeps raw streams pdfjs inflates without a cap

- Severity: major
- Finding: `listStreamBodies` in `inspect-pdf.ts` finds stream bodies
  by scanning for `stream` followed by LF or CR LF, and ends a body at
  the first `endstream`. pdf-lib (and pdfjs) also accept `stream`
  followed by a lone CR, and take a body's length from `/Length`, so a
  stream after `stream` CR is never inflated by the guard, and a body
  that holds the bytes `endstream` (in a stored deflate block, say) is
  inflated only up to them. Content streams are safe, because the copy
  decodes them itself in capped slices. But every other stream is
  copied with its filter and raw bytes, and pdfjs inflates those
  without a cap. This is the "measured differently" class again, for
  the streams the copy does not re-serialize.
- Evidence: a FontFile2 of 300,000,000 zero bytes, Flate, written
  after `stream` CR (292 KB file): `inspectPDF` passes in 13 ms, layout
  1.7 s with about 880 MB extra RSS. The same stream after `stream` LF
  is refused (`pdf_unprocessable`). The ratio is about 1,000 to 1, so a
  10 MB upload inflates to about 10 GB in pdfjs. Separately, a 60 MB
  zero font within the guard already costs about 190 MB extra RSS,
  over the Worker's 128 MB.
- Fix: measure what is copied, not the raw file: in `copyDirect`,
  decode every `PDFRawStream` that is not re-serialized content with
  the copy's capped slice decoder (`decodeContent`'s loop, counted into
  `copy.decoded.total` or a font-data total) and write it unfiltered,
  without `/Filter` and `/DecodeParms`; refuse a filter pdf-lib cannot
  decode. Then every byte pdfjs inflates was counted, whatever the
  guard saw. With V9-2's fix most such streams are CMaps and
  `/CIDToGIDMap`, so a small cap fits, for example 1 MiB a stream and
  4 MiB in all. Add the `stream` CR file to the content-cap test as
  refused.

### V9-4: The 32 MiB build limit lets a 78 KB upload make a 31 MB copy

- Severity: minor
- Finding: `MAX_DECODED_TOTAL_BYTES` counts forms that no `Do` draws,
  which the content caps never charge, and the copy is written
  uncompressed. So the copy can be twice the 16 MiB document cap, and
  `readPDFLayout` slices it once more for pdfjs.
- Evidence: one page naming eight 3.9 MB vector forms it never draws,
  Flate (77,566-byte file): inspect 1.24 s, copy 31,201,530 bytes,
  heap plus ArrayBuffers 77 MB live after `inspectPDF`, about 160 MB
  extra peak RSS; nine forms are refused. With the pdfjs slice the
  live set passes 100 MB, close to the 128 MB Worker limit before the
  app's own memory.
- Fix: lower `MAX_DECODED_TOTAL_BYTES` to the 16 MiB document cap (a
  document whose drawn content passes it is refused anyway), and record
  the copy's worst-case size in Deviations.

## Cheapest sound bound for what remains

Together: decode every raw-copied stream in the copy under a cap and
write it unfiltered (V9-3); drop font programs from the copy (V9-2);
charge mapped codes in `/W`, `/W2`, CMap ranges and `/CIDToGIDMap`
against one document cap of about 262,144 (V9-1); lower the build
limit to 16 MiB (V9-4). After that every structure pdfjs expands during
`getTextContent` on the copy is either our re-serialized content or a
table whose expansion we counted.

## Response

All four findings fixed in one commit on `claude/unit-2b-fields`, on the
principle of round 3: pdfjs may only see data we have rewritten and
charged. Details, caps and measurements are in plan Deviations, "Font
data in the analysis copy".

- V9-2, fixed by dropping font programs. The copy removes `/FontFile`,
  `/FontFile2` and `/FontFile3` from every dictionary it copies (and
  `/CIDToGIDMap`, see V9-1). Before choosing this, text and positions
  were compared on the old copy (programs kept) and the new one:
  `getTextContent` items and the layout are identical for the dense
  contract, the verify-08 rotation probe, a LibreOffice export (embedded
  TrueType subset and a Type1 font), the same file re-saved by cairo
  (CIDFontType2, CFF), new synthetic fixtures with an embedded TrueType
  font and a CFF font with a custom encoding written as `/Differences`
  (`src/test-utils/make-font-pdf.ts`, whose programs give every glyph
  1,000 units so a program-derived width would show), three fully
  embedded CJK fonts and a Type0 font with an embedded `/Encoding` CMap.
  The new test in `resolve-signature-fields.test.ts` places a tag and an
  anchor in each synthetic font; it passes on the old code and the new
  with the same rectangles. Not kept (reported, out of scope): a simple
  Type1 or CFF font with neither `/Encoding` nor `/ToUnicode`, whose text
  only the program's built-in encoding gives; its positions stay where
  `/Widths` puts them but its text reads as the standard encoding, so a
  tag in it is not found (`signature_field_not_found`). A simple
  non-standard font without `/Widths` may also lose the program's
  advances. The 5-glyph CFF file is accepted and a request created in
  about 0.1 s (8 s before).
- V9-1, fixed by charging mapped codes per document, cap 262,144. CMaps
  under `/ToUnicode`, `/Encoding` or `/UseCMap` are rewritten by
  `src/files/rewrite-cmap.ts`, which reads them as pdfjs's `parseCMap`
  does and writes a new CMap of only hex strings and integers, so the
  codes pdfjs maps are the codes we counted whatever its lexer would
  have made of the caller's bytes. Codes are counted as suggested
  (ranges, array elements, one per `bfchar` and `cidchar`, 65,536 for a
  `usecmap`) and charged for each font dictionary on the font and its
  descendants, because pdfjs builds the tables per font: one descendant
  or CMap shared by many fonts would otherwise be counted once. Instead
  of charging `/CIDToGIDMap`, the copy drops it: it only selects glyphs
  in the font program the copy no longer holds, and charging it would
  cost a CJK document a third of the cap for nothing. A fully embedded
  WenQuanYi Zen Hei (every glyph in `/W` and a `bfchar` ToUnicode) is
  87,245 codes and lays out in 0.29 s; Unifont 114,175; IPAGothic
  24,178. The three one-line files: `/W [0 20000000 500]` and the
  16,777,215-code `bfrange` are refused in under 10 ms; the 32 MB
  `/CIDToGIDMap` file is accepted and laid out in 0.2 s (6.2 s before).
- V9-3, fixed in both places. In the copy every kept stream that is not
  content is decoded with the capped slice decoder (2 MiB a stream, 4
  MiB in all: the suggested 1 MiB would refuse a full Unifont ToUnicode,
  0.81 MB, or one with surrogate pairs) and written without `/Filter`,
  `/DecodeParms` or `/F`; a filter pdf-lib cannot decode, or a
  predictor, which pdf-lib ignores, is refused. In the guard,
  `listStreamBodies` became `listStreamStarts`: a body starts where
  pdf-lib starts it (after space CR LF, CR LF, a lone CR or LF, or at
  once), and is inflated from there until its zlib data ends or breaks,
  which counts at least what pdf-lib's `/Length` end or `endstream`
  fallback yields. Starts inside another stream's data are inflated
  again, so input read is budgeted at twice the file plus 16 MiB (a 9 MB
  file of 500 nested starts took 14.6 s unbudgeted, now refused in 0.13
  s). The `stream` CR file is refused.
- V9-4, fixed as suggested: the build limit is 16 MiB. Eight (and now
  five) undrawn 3.9 MB forms are refused; the copy's worst case is in
  Deviations.

Tests. The content-cap suite in `src/files/files-routes.test.ts` gains a
`font data caps` case: refused in under 2 s each, `/W` of 20,000,000
codes, the 16,777,215-code ToUnicode range, five fonts sharing one
60,000-code `/W` (charged per font), a 70 MB zero font program after
`stream` CR, a 3 MiB CMap, five undrawn 3.9 MB forms, and the nested
zlib starts; accepted with a request created in under 2 s because the
copy drops the data, the 5-glyph nested-subroutine CFF and the 32 MB
`/CIDToGIDMap`. Run against `11ef768` (with soft assertions so every
case reports), all nine fail: the seven refusals return 201, and the two
dropped files take over 2 s. The nested-starts case also fails with the
input budget removed. Every earlier case still passes, and the dense
contract is accepted (inspect 0.36 to 0.45 s, as before).

Found and not fixed (pre-existing, outside these findings): pako stops
at deflate data that pdf-lib's own inflater accepts, such as a distance
before the start of the output, which pdf-lib reads as zeros. A 9.75 MB
file whose object stream starts with such a reference and repeats
258-byte copies passes the guard, and pdf-lib inflates about 1.5 GB of
it while loading (7.9 s, 2.6 GB peak RSS locally). The same shape in a
content stream is refused by the page cap, but only after pdf-lib's
inflater has decoded the whole deflate block (500 MB peak RSS for a 1
MB file). The Worker's memory and CPU limits end such a request with a
5xx; nothing is stored or charged. A fix is either to refuse a zlib body
on which pako reports a data error before its end (other than a
checksum mismatch), which also refuses damaged but readable files, or
to count output with a port of pdf-lib's inflater that walks symbols
without a buffer.

Runs after the fix: `pnpm typecheck` clean, `pnpm lint` exit 0,
`pnpm test` 27 files and 204 tests pass, `pnpm test:concurrency` 3
files and 3 tests pass.

## Follow-up

The gap the Response left open (pdf-lib's inflater reading on where pako
stops) is closed by failing closed, as the orchestrator decided. Details
and the cost are in plan Deviations, "Strict Flate".

What changed:

- The inflate guard refuses with `pdf_unprocessable` any zlib body on
  which pako reports an error before the end of its data. A checksum
  mismatch after the last block passes, and so does a body cut off
  before its end (pako's `Z_BUF_ERROR` once the input is finished),
  since what precedes decoded cleanly. A header with a preset
  dictionary is skipped: pdf-lib refuses those at once.
- `inspectPDF` parses with `BoundedPDFParser`, which decodes each object
  and cross-reference stream with the new
  `src/files/decode-stream-bounded.ts` under the guard's caps before
  pdf-lib sees it, and gives pdf-lib the decoded bytes without filters,
  so pdf-lib's inflater never runs at parse.
- The copy (`build-analysis-copy.ts`) and the content caps
  (`measure-content-streams.ts`) decode only through the same module:
  FlateDecode by pako in 64 KiB chunks under the cap, refused on the
  same rule; LZW, ASCII85, ASCIIHex and RunLength by pdf-lib, one
  filter at a time, in slices.

Found while closing it: the guard inflates only bodies that are zlib data
as written, so an object stream behind a second filter reached pdf-lib's
inflater at load unmeasured, and a zlib header declaring a window over
32 KiB, which pako refuses at once and pdf-lib ignores, passed the guard
with nothing counted. Both are closed by the parser and the guard rule.

Shapes, on `6f67130` and now (`inspectPDF` alone, Node 22, this
container; the probe's control peaks at about 105 MB RSS):

| Shape | File | Before | Now |
|---|---|---|---|
| Content stream, distance before the output (2,500,000 copies) | 4.06 MB | refused by the page cap after 2.0 s, 1,636 MB peak | refused by the guard in 3 ms, 116 MB peak |
| Object stream of the same (6,000,000 copies) | 9.75 MB | accepted after 7.5 s, 2,656 MB peak | refused by the guard in 2 ms, 125 MB peak |
| The content stream behind `[/ASCIIHexDecode /FlateDecode]` | 8.13 MB | refused after 1.8 s, 1,255 MB peak | refused by the copy's decoder in 38 ms, 134 MB peak |
| Object stream of 1 GB of zeros behind ASCIIHex | 1.94 MB | accepted after 4.5 s, 1,144 MB peak | refused by the parser in 270 ms, 195 MB peak (it decodes to the 64 MiB stream cap first) |
| Object stream of 30 MB of zeros with a 64 KiB window header | 30 KB | accepted, 30 MB inflated by pdf-lib | refused by the guard in 2 ms |

With the guard's new rule disabled, the first two are still refused, by
the parser (57 ms) and the copy (8 ms): each layer holds on its own.

Tests. `src/files/files-routes.test.ts` gains a `strict Flate` case:
five files refused in under 1 s each with under 200 MB of peak RSS
growth (the four shapes in the table, the ASCIIHex object stream at
500 MiB of zeros, and the wide-window header on the same zeros), and two
accepted (a checksum mismatch, a body cut off before its checksum). Run
against `6f67130` with soft assertions, all five refusals fail (201, or
over 1 s and 200 MB). A first version of this fix refused the truncated
body (it counted `Z_BUF_ERROR` as broken data), which the accepted case
now guards against. Every earlier case passes.

Checked for false refusals: every test fixture, the verify-09 files
(LibreOffice export, its cairo re-save, the WenQuanYi, Unifont and
IPAGothic CJK files, the synthetic TrueType, CFF and CMap files) and a
reportlab file are accepted as before. Not excluded: the guard inflates
from every `stream` keyword followed by a zlib header, so an
uncompressed stream whose text ends a line with `stream`, starts the
next with two bytes that form a valid header, and then breaks, is
refused. None of the files above does.

### Memory and time of a full create

Fresh check, per input in a fresh Node 22 process: `inspectPDF` (guard,
parse, copy, caps), `readPDFLayout` on the copy and
`resolveSignatureFields`, as a create with an uploaded file runs them;
sealing and storage are not included. Peak is the process's maximum
RSS; baseline is the same run on a one-line Helvetica page, 183 to 193
MB (pdfjs loaded). The before column is `6f67130` on the same file;
runs vary by about 20 MB.

| Input (Deviations) | File | Total time | Peak RSS | Above baseline | Before |
|---|---|---|---|---|---|
| Control, one line | 608 B | 0.06 s | 193 MB | 0 | 190 MB |
| Dense 30-page contract | 0.47 MB | 0.85 s | 238 MB | 48 MB | 246 MB |
| 4 pages of one 4 MB string, `30 Tc` | 17 KB | 2.5 s | 646 to 708 MB | 455 to 515 MB | 681 MB |
| The same with `50 Tw` | 17 KB | 2.2 s | 656 to 733 MB | 465 to 540 MB | 717 MB |
| 4 pages of 262,000 `{{signer_name}}` | 32 KB | 2.8 s | 657 MB | 465 MB | 659 MB |
| 299,950 `(a)'` strings on 5 pages | 4 KB | 0.34 s | 217 MB | 27 MB | 220 MB |
| 16 MB of path drawing on 4 pages | 41 KB | 1.2 s | 286 MB | 96 MB | 291 MB |
| 59,000 draws of an empty form | 1.4 KB | 0.13 s | 208 MB | 18 MB | 208 MB |
| Type3 font, three 3.9 MB glyph procedures | 35 KB | 1.2 s | 407 to 465 MB | 215 to 275 MB | 443 MB |
| ToUnicode at the code cap (262,144) | 0.8 KB | 0.26 s | 250 MB | 60 MB | 250 MB |
| `/W` at the code cap | 1 KB | 0.10 s | 219 MB | 29 MB | 208 MB |
| Copy at its worst: 16 MB of content, a 2 MB ToUnicode, a 2 MB `/CIDSet` | 64 KB | 1.5 s | 289 to 307 MB | 99 to 115 MB | 302 MB |
| 60 MB zero font program (dropped) | 62 KB | 0.28 s | 223 MB | 33 MB | 223 MB |
| Guard at its total cap: three 63 MB zero font programs | 194 KB | 0.65 s | 242 MB | 52 MB | 220 MB |
| One object stream holding 60 MB (padding) | 59 KB | 0.65 s | 313 MB | 123 MB | 270 MB |
| Realistic: 30 pages, 10.3 MB, one JPEG image (ASCII85) and 21 text lines a page, a `{{sign}}` tag (reportlab) | 10.3 MB | 0.18 s | 243 MB | 53 MB | 228 MB |
| The same re-saved with object streams (pdf-lib) | 10.3 MB | 0.19 s | 242 MB | 52 MB | 239 MB |

Over about 100 MB above baseline, reported and not patched:

- Long strings in pdfjs. The three 4-page, 4 MB-a-page string files
  peak 455 to 540 MB above baseline. Their inspect phase peaks about 100
  MB above; the rest is `getTextContent` and the layout on a 16 MB copy.
  Unchanged by this fix (same before). They are within every cap; only
  time (2.2 to 2.8 s) was measured against them before.
- Type3 glyph procedures: 215 to 275 MB above, about 90 MB of it in
  inspect, the rest in pdfjs. Unchanged by this fix.
- An object stream of 60 MB: 123 MB above, against about 80 MB before.
  `decodeStreamBounded` holds pako's chunks and their joined copy at
  once, so a stream it decodes costs up to twice its size, where
  pdf-lib's inflater grew one buffer. The guard's caps (64 MiB a stream,
  200 MiB in all) admit this; real object streams are far smaller, so a
  parse cap of a few MiB would bound it.
- The copy at its worst and 16 MB of path drawing: 96 to 115 MB above,
  almost all in inspect (16 MB of content decoded, re-serialized and
  parsed again). Unchanged by this fix.

Node's RSS overstates a Worker isolate's live memory, but the first
two items are two to four times the 128 MB Worker limit; such a request
would end with a 5xx, nothing stored or charged.

Not fixed: the four memory items above, and the residual false refusal
described above. Seam for unit 3, also in Deviations: stamping must load
the caller's original through the same bounded parser, not
`PDFDocument.load`.

Runs after the fix: `pnpm typecheck` clean, `pnpm lint` exit 0,
`pnpm test` 27 files and 205 tests pass, `pnpm test:concurrency` 3
files and 3 tests pass.

### Memory caps

The four memory items above are closed with caps that real files do not
approach, and a fifth found while measuring. Details, the realistic
maxima each cap was set from, and the full measurement table are in plan
Deviations, "Memory caps".

What changed:

- A string operand is capped at 64 KiB once decoded, string bytes at
  256 KiB a page and 1 MiB a document (charged like the other content
  caps, forms once per draw), and Type3 glyph procedures at 2 MiB a
  document, decoded under it while the copy is built and charged again
  on the copy.
- `BoundedPDFParser` decodes object and cross-reference streams under
  4 MiB each, not 64 MiB, and refuses a file once pdf-lib's parser has
  read 500,000 objects, counting each token of each object stream.
  New: 4.9 million numbers in one array (9.8 MB) peaked 269 to 278 MB
  above baseline in pdf-lib's parse, and 4 million in an object stream
  198 to 221 MB; both are now refused.
- `decodeStreamBounded` inflates twice, once to learn the length and
  once into one buffer of that size, so it no longer holds pako's chunks
  and their joined copy at once; pdf-lib's other decoders are read
  without copying their slices. The copy's objects are released before
  the copy is parsed again.
- A false refusal in the inflate guard: pako 2 reports the end of zlib
  data as err `Z_OK`, so the guard read on to the end of the file from
  every stream start and charged it to the input budget. A 513 KB
  matplotlib file with about 300 compressed streams (Type3 text, 30
  pages) was refused; the guard now stops at pako's onEnd.

Result (Node 22, this container, each input in a fresh process, 3 runs,
inspect, layout and field resolution; baseline 144 to 161 MB):

| Input | Before (`7c693c0`) | Now |
|---|---|---|
| 4 pages of one 4 MB string (`30 Tc`, `50 Tw`, placeholders) | accepted, 391 to 481 MB above | refused in 0.11 to 0.13 s, at most 13 MB above |
| Type3 font, three 3.9 MB glyph procedures | accepted, 136 to 184 MB above | refused in 0.06 s, at most 2 MB above |
| One 60 MB object stream | accepted, 78 to 89 MB above | refused in 0.2 s, no growth |
| 4.9 million numbers in an array; 4 million in an object stream | accepted, 269 to 278 and 198 to 221 MB above | refused in 0.21 s and 0.06 s, at most 22 MB above |
| Copy at its worst, 16 MB of path drawing | accepted, 45 to 59 MB above | accepted, 42 to 58 MB above |
| Worst accepted at the new caps (text, Type3, object stream, objects) | | at most 23 MB above |
| Realistic files (dense contract, LibreOffice, cairo, reportlab with and without object streams, CJK, matplotlib) | accepted, matplotlib refused | all accepted, at most 51 MB above (matplotlib) |

The old Response figures for the copy at its worst (96 to 115 MB above)
were taken against a higher baseline on another container; on this one
the same files measured 45 to 59 MB above before this change.

Tests. `src/files/files-routes.test.ts` gains a `memory caps` case: ten
files refused in under 1 s each with under 80 MB of peak RSS growth (the
4 MB-string pages, one string of 64 KiB and one byte, a page of five
60,000-byte strings, five pages of four, the three 3.9 MB glyph
procedures, three of 0.75 MB, a 60 MB and a 5 MB object stream, 4.9
million numbers in an array and 600,000 in an object stream), and a file
of 400 glyph procedures, each its own Flate stream, accepted and used for
a request. Run against `7c693c0` with soft assertions, all ten are
accepted (201) and the 400-glyph file is refused by the guard. Every
earlier case passes.

Still over budget: nothing we measured. Not modelled, as before: work
pdfjs does on structures that text extraction does not reach today
(unit 3's operator list pass must charge what it adds).

Runs after the change: `pnpm typecheck` clean, `pnpm lint` exit 0,
`pnpm test` 27 files and 206 tests pass, `pnpm test:concurrency` 3
files and 3 tests pass.
