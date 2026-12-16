# Verification 10: Plan 0002 paperfulpost exec A (unit 2b, round 5)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `c8783b7..2260a6e` (this round reviews `6f67130`, `7c693c0` and `2260a6e`, the fixes for verify-09 and its Follow-up) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS |

Scope: confirm V9-1 to V9-4 and the Follow-up claims (strict Flate,
the bounded parser, memory caps); probe the new code paths (the
`BoundedPDFParser` subclass and its object counter, the two-pass
inflate, the CMap rewriter) for an accepted input over about 80 MB peak
above baseline or several seconds of CPU; check real documents for false
refusals; judge the rule 19 and rule 20 waivers.

Runs on `2260a6e`: `pnpm typecheck` exit 0, `pnpm lint` exit 0,
`pnpm test` 27 files and 206 tests pass, `pnpm test:concurrency` 3 files
and 3 tests pass.

Probes called `inspectPDF` then `readPDFLayout` directly, as the route
does, each input in a fresh Node 22 process in this container. "Extra
RSS" is peak RSS minus RSS at start (pdfjs and the app loaded, the input
read); "extra live" is peak heap plus ArrayBuffers minus the same at
start, which tracks a Worker isolate more closely. A one-line Helvetica
control: 66 ms, 13 MB extra RSS, 1 MB extra live.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | `font data caps`, `strict Flate` and `memory caps` are real alarms (each failed on the commit before, per the Responses). Nothing covers V10-1 or V10-2. |
| 2 | Security and privacy controls implemented | Findings | The object cap can be bypassed by object stream offsets (V10-1); the CMap rewriter holds uncapped strings and arrays (V10-2). |
| 3 | Migration, rollback, generator changes | Pass | None in these commits. |
| 4 | Non-lint conventions | Pass | Rule 19 and 20 waivers judged sound, see below. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | Only `docs/api/errors.md`, the plan, `verify-09.md`, `src/` and a test utility changed. No new dependency (pako was already listed). |
| 6 | Deviations listed | Pass | "Font data in the analysis copy", "Strict Flate" and "Memory caps" record the design, caps, costs and the unit 3 seam. |
| 7 | `Plan:` trailers present | Pass | All three commits carry it. |

V9-1 confirmed: `/W [0 20000000 500]` on a CIDFontType2 is refused in
4 ms; `/W [0 262000 500]` is accepted (90 ms). Charging per font and
rewriting CMaps from their mappings closes the "lexed differently"
route. I compared `chargeWidths` with pdfjs's `extractWidths` in the
bundled pdfjs: pdfjs breaks on a non-integer first code and skips a
non-number width, so the charge only ever overcharges. V9-2 confirmed:
font programs and `/CIDToGIDMap` are stripped by `STRIPPED_KEYS`; the
5-glyph CFF case in `font data caps` is accepted fast. V9-3 confirmed:
`readBodyStart` follows pdf-lib's rules, every kept non-content stream
is decoded under 2 MiB and 4 MiB and written unfiltered, and the
`stream` CR file is in the refused set. V9-4 confirmed:
`MAX_DECODED_CONTENT_BYTES` is 16 MiB.

Follow-up claims. Strict Flate: confirmed by reading
`decode-stream-bounded.ts` and the guard; the `onEnd` fix is correct
for pako 2 (it reports the end as `Z_OK`). The bounded parser does stop
pdf-lib's inflater from running on object and cross-reference streams
at parse; a synthetic Acrobat-style file (objects in a Flate object
stream, a Flate cross-reference stream with `/Predictor 12`) is accepted
and its tag found. Memory caps: the string, Type3, object stream size
and 4.9-million-number shapes are refused as claimed (test suite), but
"Still over budget: nothing we measured" does not hold: V10-1 and V10-2.

False refusals. Accepted, with the `{{signature}}` tag found and, where
present, CJK text extracted: Chromium print-to-PDF through Playwright
(a contract, a 200-row table, Japanese, Chinese and Korean text, mixed
fonts with RTL, SVG and an image; each plain and tagged with an
outline), the same re-saved by pdf-lib with object streams and by
pdftocairo, a LibreOffice HTML export with Greek, Arabic and CJK, a
reportlab file and a 12-page matplotlib file. Worst of these: 286 ms in
all, 33 MB extra RSS, 19 MB extra live. Only a 600-paragraph file was
refused, by the 30-page cap, as intended. No false refusal found; the
residual one the author describes (an uncompressed stream whose text
looks like a broken zlib header) remains theoretical.

Waivers. Rule 19 (the `BoundedPDFParser` class): sound. pdf-lib exposes
parsing only through `PDFParser`, `parseDictOrStream` is the only point
that sees a stream before pdf-lib decodes it, the waiver is per file
with a reason, and `override` makes `tsc` fail if a pdf-lib upgrade
renames either method, so the hook cannot silently stop applying. The
lockfile pins pdf-lib 1.17.1. Rule 20 (the `as` to reach
`PDFDocument`'s private constructor): sound. It is the one `as`, the
arguments mirror what `PDFDocument.load` does in 1.17.1, and the same
`tsc` protection does not apply to it, so a pdf-lib upgrade must
re-check it; the Deviations note says `PDFDocument.load` does the same,
which is the right reference. Replacing pako's `onEnd` on an instance is
pako's documented extension point, not monkey patching.

Tried without a finding beyond V10-3: object streams of 4 MiB of LZW
zeros (4 KB each, which the guard does not see because they are not
zlib data): 49 of them in a 206 KB file are accepted in 1.5 s with 51 MB
extra RSS. The guard's input budget on nested starts. CMap codes as
4-byte strings and reversed ranges (`Math.max(0, ...)` matches pdfjs's
empty loop).

## Findings

### V10-1: Object stream offsets let pdf-lib parse one object many times, past the object cap

- Severity: major
- Finding: `BoundedPDFParser` charges an object stream by
  `countTokens(decoded)`, the tokens in its bytes. pdf-lib's
  `PDFObjectStreamParser` does not read those bytes once: it reads the
  N `objectNumber offset` pairs, then for each one moves to
  `First + offset` and calls `parseObject` there, assigning the result
  to a new object number. Offsets may repeat or overlap, and its
  `parseObject` is not the subclass's counted one, so the work it does
  is not the work counted. Two shapes: (a) N object numbers all at
  offset 0, where one array of M numbers sits; (b) offsets 0, 1, 2, and
  so on into a run of K opening brackets around M numbers, so each
  object is the nested array from its own bracket on. Both make pdf-lib
  build N times M objects from 2N + M tokens. Each copy is held in the
  context under its own number until the parse ends. Nothing is stored
  or charged; the request ends at the Worker's CPU or memory limit with
  an uncoded 5xx, the outcome the object cap was added to prevent.
- Evidence: shape (a), N = 100, M = 200,000, uncompressed (401 KB
  file): accepted, inspect 5.6 s, 1,072 MB extra RSS. Shape (b), the
  same counts behind `/FlateDecode` (1,374-byte file): accepted, inspect
  5.6 s, 1,076 MB extra RSS. Cost grows as N times M, so N = 1,000 is
  minutes and gigabytes; tokens counted stay near 200,000, under the
  500,000 cap.
- Fix: charge what pdf-lib will parse, not the bytes. In
  `parseDictOrStream`, after decoding an object stream, walk it as
  `PDFObjectStreamParser` will: read N pairs, and for each move to
  `First + offset` and parse one object with a `PDFObjectParser`
  subclass whose `parseObject` calls `countObjects(1)` (the same
  counter, so the 500,000 cap holds across the file), refusing past it.
  The walk costs at most the cap, and the same rule 19 waiver covers the
  second subclass. Alternatively refuse any object stream whose objects
  overlap (an offset not past the end of the previous object's parse),
  but the counting walk is still needed to find those ends. Add both
  shapes above to the `memory caps` test as refused in under 1 s and
  80 MB.

### V10-2: The CMap rewriter holds uncapped strings and arrays: a 5 KB file costs 180 to 340 MB

- Severity: major
- Finding: `rewrite-cmap.ts` charges codes, not size. A CMap value may
  be a string of any length within the 2 MiB stream cap (the 64 KiB
  string cap covers only content streams), and a `bfrange` array keeps
  every value up to `]` while only `min(count, values.length)` are
  charged. The rewriter turns each string into a `number[]`, maps it to
  two-character strings, joins them, and finally builds the stream with
  `Uint8Array.from(text, ...)`, which lists every character first. So a
  2 MiB CMap is held several times over as JavaScript arrays and
  strings. A literal string is also written as hex at twice its size,
  and the rewritten bytes are not charged to the 4 MiB data budget, so
  the copy pdfjs reads holds 8 MiB of CMaps.
- Evidence: two simple fonts, each with a Flate ToUnicode CMap of
  2 MiB decoded, three runs each. One `bfchar` whose destination is a
  2 MiB literal string (5,020-byte file): accepted in 1.6 s, copy
  8,388,945 bytes, 179 to 343 MB extra RSS, 107 to 310 MB extra live.
  One `bfrange <41> <41> [` followed by 700,000 empty strings (5,034
  bytes): accepted in 0.8 s, 203 to 340 MB extra RSS, 71 to 321 MB
  extra live. Most of the peak is in `inspectPDF` (83 to 336 MB), that
  is in our code, not in pdfjs. The same CMaps uncompressed (4.2 MB
  files) give the same picture.
- Fix: bound the rewriter by size as well as codes. Refuse a CMap
  string longer than a real CMap uses (codes are at most 4 bytes; ISO
  32000-1, 9.10.3 limits a destination string to 512 bytes, so a cap of
  that order); in a `bfrange` array keep at most the range's count of
  values and refuse past it (pdfjs ignores the rest); charge the
  rewritten bytes to `copy.data`; build the output with `TextEncoder`
  (the text is ASCII) instead of `Uint8Array.from` on a string. Add the
  two files above to `font data caps` as refused in under 1 s and
  80 MB.

### V10-3: Object streams may decode to 200 MiB in all, which costs 3.6 s of CPU for a 206 KB file

- Severity: minor
- Finding: each parsed object stream is capped at 4 MiB, but the
  parser's running total is `MAX_INFLATED_TOTAL_BYTES` (200 MiB), the
  guard's. A Flate object stream is inflated three times (the guard and
  the two passes of `inflateBounded`), and `countTokens` reads it once
  more. The real maximum measured in Deviations is 0.28 MB a stream.
- Evidence: 49 Flate object streams of 4 MiB of spaces each, `/N 0`
  (205,792-byte file): accepted, inspect 3.6 s, 50 MB extra RSS. With
  LZW instead (not seen by the guard): 1.5 s. Bounded by the Worker CPU
  limit, nothing stored or charged, and no memory problem; only the
  "low single-digit seconds" target is at its edge.
- Fix: give the parser its own total, for example 16 MiB of decoded
  object and cross-reference streams per file (about 60 times the
  largest real one), and record it in Deviations.

## Cheapest sound bound for what remains

Charge object streams by a counting walk of what pdf-lib will parse
(V10-1), cap CMap strings and arrays by size and charge the rewritten
bytes (V10-2), and give parsed streams their own small total (V10-3).
After that every structure the bounded parser and the rewriter hold is
bounded by a cap set from real files, as the Memory caps section
intends.

## Response

All three findings fixed as proposed in `a6cde02`, then a structural
backstop in `9767b6b`, both on `claude/unit-2b-fields`. Details and
measurements are in plan Deviations, "Memory caps" and "PDF analysis in
its own Worker". Measured as the report did (each input in a fresh Node
22 process, `inspectPDF` directly).

- V10-1, fixed by the counting walk. After decoding an object stream,
  `BoundedPDFParser` walks it as `PDFObjectStreamParser` will: N pairs
  read, then one object parsed at `First + offset` for each, by
  `CountingObjectStreamParser`, a subclass of pdf-lib's own object stream
  parser whose `parseObject` counts every object it builds (nested ones
  included) through the parser's counter, so the 500,000 cap holds across
  the file. Each pair is counted too, since pdf-lib holds them all before
  parsing any object. The walk stops where pdf-lib's parse would throw,
  drops each object once counted, and costs at most the cap. It sits
  under the same rule 19 waiver, recorded in the file and in Deviations.
  Shapes (a) and (b), N = 100 and M = 200,000: refused in 0.12 to 0.13 s,
  40 MB extra RSS, 26 MB extra live (5.6 s and 1 GB before). Four
  pointers at 100,000 numbers (400,000 objects) stay accepted, 0.18 s.
- V10-2, fixed in `rewrite-cmap.ts`: a CMap string is refused past 512
  bytes decoded (ISO 32000-1, 9.10.3) and its token past 2,050 bytes
  before decoding; a `bfrange` array keeps at most the range's count of
  values and is refused past it, each value written as it is read; each
  `codespacerange` entry is charged one code, so their number is bounded
  too; the rewritten bytes are charged to `copy.data` (2 MiB a stream,
  4 MiB in all) as they are written; the output is built with
  `TextEncoder`. The 2 MiB destination file is refused in 48 ms with
  6 MB extra RSS, the 700,000 empty strings file in 35 ms with 5 MB.
- V10-3, fixed with the parser's own total: 16 MiB of decoded object and
  cross-reference streams per file. The 49-stream file is refused in
  0.72 s (most of it the guard's inflate) with 49 MB extra RSS.

Tests: "memory caps" refuses both V10-1 shapes and six 4 MiB object
streams (past 16 MiB; six keep the test well inside its 1 s), and "font
data caps" refuses both V10-2 files, each in under 1 s and 80 MB of RSS
growth. With the three source files of `2260a6e` and the new tests, all
five are accepted (checked with soft assertions so each case reports).

Structural backstop (orchestrator's decision after this round): every
read of a caller's PDF now runs in a third Worker, `pfp-pdf`
(`workers/pdf/`, code in `src/pdf-worker/`), with no route, `workers_dev`
and preview URLs off, no secrets or bindings, reached only through the
API's `PDF` service binding. It holds the inflate guard, the bounded
parse, the analysis copy, pdfjs's text and, one step past the brief,
signature field resolution: returning the layout of an accepted 295,000
run file was a 10.2 MB answer that cost the API isolate 107 MB of live
heap, so the API now sends the validated `signature_fields` and gets back
at most 100 resolved fields. A refusal keeps its code and param; a throw,
abort, cut-off body, 5xx, oversized or malformed answer, or 60 s wait is
`pdf_unprocessable`, logged by code, before anything is stored or
charged. Other tenants' API requests never share that isolate; PDF
analyses in flight in the same pdf isolate when a hostile file kills it
can fail with `pdf_unprocessable` too. Service binding calls carry no
request fee, so idle cost stays $0. `pnpm dev` runs api, vault and pdf in
one `wrangler dev` session (checked through `localhost:8787` with an
upload, a non-PDF, and creates with a tag, an anchor and a missing
anchor); tests run the pdf app in process like the vault, with an
interceptor, and "pdf Worker failure" checks a thrown, aborted, cut-off
and failed call each give `pdf_unprocessable` with nothing stored or
charged. The worker-config test covers the new Worker and the API's
bindings. Not verified: how a real limit kill on a deployed pdf Worker
surfaces (local workerd does not enforce `cpu_ms`); both possible forms
are mapped, and plan B's first deploy checks it.

Runs on `9767b6b`: `pnpm typecheck` exit 0, `pnpm lint` exit 0,
`pnpm test` 27 files and 209 tests pass, `pnpm test:concurrency` 3 files
and 3 tests pass.
