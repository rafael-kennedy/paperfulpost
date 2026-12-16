# Verification 08: Plan 0002 paperfulpost exec A (unit 2b, round 3)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `c8783b7..6813955` (this round reviews `6813955`, the fixes for verify-07) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS |

Scope: confirm V7-1 to V7-3, try to bypass the new fail-closed `Do`
charge in `src/files/measure-content-streams.ts`, review `6813955` for
new problems, and judge the widened near-miss rule for `date`.

Runs on `6813955`: `pnpm typecheck` exit 0, `pnpm lint` exit 0,
`pnpm test` 27 files and 202 tests pass, `pnpm test:concurrency` 3 files
and 3 tests pass.

Probes called `inspectPDF` then `readPDFLayout` directly, as the route
does, on PDFs built with `makePDF` from `src/test-utils/make-documents.ts`
(a form of 1,000 `(ab) Tj` runs, `/Fm0`). Control: the same form drawn
2,000 times as `/Fm0 Do` is refused by `inspectPDF` in 14 ms.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | New spellings in the content-cap test and the near-miss tags are real alarms. They do not cover V8-1 or V8-2. |
| 2 | Security and privacy controls implemented | Findings | Content caps still bypassable: V8-1, V8-2. |
| 3 | Migration, rollback, generator changes | Pass | None in this commit. |
| 4 | Non-lint conventions | Pass | |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | Only `docs/api/errors.md`, the plan and `src/` changed. |
| 6 | Deviations listed | Pass | Content caps, the overcharge, the V7-3 figures and the `{{data}}`/`{{rate}}` cost are in Deviations. |
| 7 | `Plan:` trailers present | Pass | `808c6ea` and `6813955` both carry it. |

V7-1 confirmed for the four spellings it named: each is in the
content-cap test and refused. V7-2 confirmed: the seven tags are refused
and the placeholder test still passes. V7-3 confirmed: "Content caps"
now leads with the 4 MB single-string figures and says per-glyph work
in one string is bounded only by the byte cap.

Tried without a bypass: `qDo` and `DoDo` glued tokens (counted);
`BI`/`ID`/`EI` with `Do` bytes in image data, strings or comments after
it (all counted from the first `BI`); lowercase `#xx` escapes in
`/Subtype /Form` and in the `/XObject` key (refused); a lowercase escape
in the `/Contents` key (pdfjs does not find the content either, 0.1 s);
resources inherited from the page tree (pdf-lib's `Resources()` reads
inherited attributes, as pdfjs does); a `/Contents` array of 1,500,000
references to one empty stream (9 MB, refused in 0.3 s). Patterns and
annotation appearances are not reached: `readPDFLayout` calls only
`getTextContent`, which visits neither.

## Findings

### V8-1: A `<<` dictionary operand puts the tokenizer inside a hex string, which hides every later `Do` on its line

- Severity: major
- Finding: `readToken` treats `<` as a hex string unless the next byte
  is `<`. For `<<` the first `<` is returned as a one-byte token, so the
  second `<` is then read as the start of a hex string, which runs to
  the first `>`. pdfjs lexes `<<` as one token and parses a dictionary.
  A `>` inside a literal string in that dictionary ends the false hex
  string early, and a `%` after it starts a false comment to the line
  end, while pdfjs is still inside the string. Everything after it on
  the line, `Do` operators included, is invisible to `countDraws`.
  pdfjs keeps the dictionary as a stray operand and draws the form
  (extra operands of `Do` are dropped with a warning, not an error).
- Evidence: page content `<</A(>%)>>/Fm0 Do` + LF, repeated 2,000
  times: 3.2 KB file, `inspectPDF` passes in 14 ms, `readPDFLayout`
  takes 17.5 s and returns 4,080,046 bytes of layout. One line
  `<</A(>%)>>` followed by ` /Fm0 Do` 2,000 times: passes in 12 ms,
  layout 11.5 s. At 10,000 draws the probe process ran out of an 8 GB
  heap. In a Worker this ends at the CPU or memory limit as an uncoded
  5xx, the outcome V6-2 and V7-1 were raised to prevent.
- Fix: in `readToken`, return `{ end: start + 2 }` when `content[start]`
  and `content[start + 1]` are both `<` (and treat `>>` the same way for
  symmetry), so a dictionary bracket is never half of a hex string. Add
  `<</A(>%)>>/Fm0 Do` + LF as a fifth hidden spelling in the content-cap
  test in `src/files/files-routes.test.ts`.

### V8-2: pdf-lib and pdfjs can read different objects for the same number, so every content cap can be bypassed

- Severity: major
- Finding: the charge is computed on pdf-lib's view of the file, the
  layout on pdfjs's. pdf-lib parses objects in file order and a later
  definition of an object number replaces an earlier one; pdfjs follows
  the xref table. A file whose xref points to a heavy content stream,
  with an empty redefinition of the same object appended after `%%EOF`
  and no new xref, is charged as empty and read as heavy. This is not
  new in `6813955`, but it defeats V7-1's fix and V6-2's caps as a whole,
  not only the `Do` charge.
- Evidence: the control file above (form drawn 2,000 times, refused
  alone) with `6 0 obj << /Length 0 >> stream endstream endobj`
  appended after `%%EOF`: 3,150 bytes, `inspectPDF` passes in 9 ms,
  `readPDFLayout` takes 12.1 s and returns the full 4,080,046 bytes.
- Fix: make both libraries read the same objects. Either refuse a file in
  which an object number is defined more than once (scan the raw bytes
  for `N G obj` headers, and count members of object streams), which
  also refuses genuine incremental updates; or, after `inspectPDF`
  accepts a file, hand `readPDFLayout` pdf-lib's own re-serialization
  (`document.save({ useObjectStreams: false })`) so pdfjs parses exactly
  what was charged. Record the choice in Deviations and add the appended
  shadow object as a case in the content-cap test.

### V8-3: The one-edit rule for `date` refuses realistic placeholders

- Severity: minor
- Finding: allowing substitutions makes every four-letter word with
  three of `date`'s letters in place a near miss. After digits, `_` and
  `-` are stripped, these refuse a request: `{{rate}}`, `{{rate_1}}`,
  `{{data}}`, `{{late}}`, `{{gate}}`, `{{fate}}`, and first names a
  template might use, such as `{{Kate}}`, `{{Dave}}` and `{{Dane}}`. A
  recruiting template with an unfilled `{{rate}}` (hourly rate) is
  realistic, and the caller cannot get past the error without editing
  the document. The refusal is visible and documented, so it is not
  silent.
- Evidence: `isNearMiss` calls `isOneEditApart(compact, 'date')`, which
  accepts substitutions (`restA === restB`).
- Fix: for `date`, accept only a swap of two neighbors, one inserted
  letter or one missing letter, not a substitution (`dtae`, `daet`,
  `dates`, `ddate`, `dte`, `dat` stay refused; `rate`, `data`, `Kate`
  pass). Keep full one-edit for `sign`. Add `{{rate}}` and `{{data}}` to
  the placeholder test and correct the note in `errors.md` and
  Deviations.

## Response

All three findings fixed in one commit on `claude/unit-2b-fields`. V8-1
and V8-2 are fixed as a class, not one difference at a time.

- V8-2, fixed by the analysis copy. pdfjs no longer reads the caller's
  file. `inspectPDF` parses it once with pdf-lib, and
  `src/files/build-analysis-copy.ts` writes a new PDF from pdf-lib's view
  holding only the pages (MediaBox, CropBox, `/Rotate`), their resources
  and their content. Every stream text extraction can interpret (page
  contents, form XObjects, Type3 glyph procedures) is decoded, read by
  our lexer and re-serialized canonically by
  `src/files/canonicalize-content.ts` (one space between tokens, comments
  dropped, names and strings re-encoded, `<<` and `>>` as their own
  tokens, inline images dropped, a glued `BI` refused). Other objects
  are copied as pdf-lib parsed them, without `/Resources` or
  `/CharProcs`; resources keep only `/Font`, `/XObject` and the `/Font`
  of `/ExtGState` entries; non-form XObjects become stubs; a Type3 font
  always gets its own resources. The copy is saved without object
  streams, the caps are measured on pdf-lib's parse of the saved bytes,
  and `readPDFLayout` now takes that `AnalysisCopy` instead of bytes. An
  attached `file_` is inspected again at create to build its copy. The
  shadow object is now harmless rather than refused: pdf-lib reads the
  empty redefinition, so the copy's page is empty. The content-cap test
  uploads the verifier's file (form drawn 2,000 times, object 6 redefined
  empty after `%%EOF`) and creates a request with it: both 201, in under
  2 s. Against the old code the same steps returned 201 and 201 but
  took 12.9 s, failing the time assertion.
- V8-1, fixed in the lexer as suggested, and covered by the copy anyway.
  `src/files/read-content-token.ts` (now shared by the caps and the copy)
  returns `<<` and `>>` as two-byte tokens. The content-cap test adds
  `<</A(>%)>>/Fm0 Do` + LF as a fifth hidden spelling, drawn 2,000 times;
  it is refused with `pdf_unprocessable` in under 2 s (about 30 ms).
  Against the old code it returned 201 (case 7 failed). With the lexer
  fix reverted but the copy in place, the file is accepted at upload and
  pdfjs fails fast on the copy with `pdf_unprocessable`, which is the
  point of the copy: a lexer difference can only make pdfjs see what we
  counted. String counting is now every `(` byte plus every hex string
  token, since the byte rule undercounted `<<<a>`.
- V8-3, fixed as suggested. `date` near misses are one inserted, deleted
  or swapped letter, not a replaced one; `sign` keeps the full one-edit
  rule. The near-miss test adds `{{daet}}`, `{{ddate}}`, `{{dte}}` and
  `{{dat}}` (all refused); the placeholder test adds `{{rate}}`,
  `{{rate_1}}`, `{{data}}`, `{{late}}`, `{{Kate}}` and `{{Dave}}`, which
  are left alone (against the old rule that test failed with
  `signature_field_not_found`). `errors.md` and Deviations are corrected.

Every earlier hostile case in the content-cap test is still refused
quickly, and the dense 30-page contract is still accepted. Measured
locally, the copy of that contract is 7.2 MB and building it with the
caps takes 0.31 to 0.35 s, against 0.11 s for the caps alone before, so
canonicalization costs about 0.2 s; `inspectPDF` takes 0.32 to 0.38 s.
Figures and the seam for unit 3 (its operator list pass must run on the
analysis copy, extended with each stream kind it adds) are in plan
Deviations, "Analysis copy".

Runs after the fix: `pnpm typecheck` clean, `pnpm lint` exit 0,
`pnpm test` 27 files and 202 tests pass, `pnpm test:concurrency` 3
files and 3 tests pass.
