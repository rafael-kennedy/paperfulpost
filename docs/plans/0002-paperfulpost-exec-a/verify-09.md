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
