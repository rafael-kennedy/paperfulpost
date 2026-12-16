# Verification 07: Plan 0002 paperfulpost core API (execution plan A), unit 2b, round 2

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `e597d9c..808c6ea` (1 commit, `claude/unit-2b-fields`, PR 4); round 1 was `verify-06.md` on `435056c..e597d9c` |
| Verifier | Claude Code verifier subagent, Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS (0 blockers, 1 major, 2 minors) |

Scope: confirm V6-1 to V6-6 are fixed, re-run round 1's hostile inputs,
look for new shapes that pass the content caps yet cost many seconds,
check `/Rotate` 180 and 270, the tag near-miss rule, and the
`delete_data` change with migration 0003, its down file and generator,
and review `808c6ea` for new problems.

Runs on `808c6ea`: `pnpm typecheck` clean; `pnpm lint` exit 0
(check-codes 50 codes, 38 public; no em-dashes; Knip config hints only);
`pnpm test` 27 files, 202 tests pass; `pnpm test:concurrency` 3 files, 3
tests pass.

Probes were throwaway scripts in `/tmp/v7` run with `tsx` through
`inspectPDF`, `readPDFLayout` and `resolveSignatureFields` in order, as
`preparePDF` and the create path do, on synthetic PDFs. Timings are wall
time in Node 22 on this container; CPU is process CPU including GC
threads. No repo file was changed except this report; two mutations of
`build-page-layout.ts` were reverted and `git status` is clean.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | New alarms: 101 tags fail fast and store nothing; the 32,000-tag page resolves to `parameter_invalid` in under 250 ms; near misses refused; spaced, split and wrapped tags placed and placeholders ignored; `/Rotate` 180 and 270; content caps at upload; `delete_data` clears field text. Swapping the 270 mapping for the 90 one, or the 180 mapping for an x-only flip, fails the rotated test. The content-cap test does not cover the bypasses in V7-1. |
| 2 | Security and privacy controls implemented | Finding | V6-1, V6-3 fixed. V6-2's content charge can be bypassed four ways (V7-1). |
| 3 | Migration, rollback, generator changes | Pass | `0003_signature_field_deletion` drops the anchor check, adds `data_deleted_at`, clears rows of already-deleted requests before adding `signature_fields_deleted_data` and the relaxed `signature_fields_anchor`; order is correct. Down file drops both checks, writes a `deleted` marker into null anchors so the old check holds, drops the column and restores the old check; exercised by `apply-database.test.ts`. `generateSignatureFieldWithDeletedData` is in the same commit and in `generator-validity.test.ts`. `request_delete_data` nulls `label` and `anchor_text` scoped by request, account and mode. Schema classifies `data_deleted_at` `internal`. |
| 4 | Non-lint conventions | Pass | Comments explain why; flat control flow; the private throw sentinel carries an eslint reason. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | No dependency, processor or policy file change. `docs/api/errors.md` is API documentation. |
| 6 | Deviations listed | Pass, one figure off | "Content caps" and "Signature field text after `delete_data`" added; Security table row for the two columns added. The worst-case timing in "Content caps" is understated (V7-3). |
| 7 | `Plan:` trailers present | Pass | `808c6ea` carries it. |

## Round 1 findings

| # | Status | Evidence |
|---|---|---|
| V6-1 | Fixed | 32,000 `{{date}}` runs on one page: refused `parameter_invalid` at resolve, 553 ms from inspect to refusal (was 20.6 s). Anchor `a` on 32,000 runs: 274 ms (was 10.3 s). |
| V6-2 | Not fully fixed | Round 1's 300,000-run page refused at inspect in 14 ms; 59,000 runs on each of 5 pages accepted, 1.5 to 1.7 s layout. But see V7-1. |
| V6-3 | Fixed | See check 3. The completeness test asserts both columns null and `label: null` in the `delete_data` and GET responses. |
| V6-4 | Fixed | Mutations above fail the test. |
| V6-5 | Fixed as specified | `{{sign:Jane` / `Doe}}` wrapped places one tag labelled `Jane Doe`; `{{si` and `gn}}` 2.3 points apart place a tag; `{{sign} }` and `{{ Sign }}` refused. Residual near misses under V7-2. |
| V6-6 | Fixed | `{{signer_name}}`, `{{signed_at}}`, `{{date_of_birth}}`, `{{site}}`, `{{ssn}}`, `{{sign_up_url}}`, `{{date \| format}}`, `{{#each signers}}` are ignored. Refused but documented: `{{Date}}`, `{{sig}}`, `{{sing}}`, `{{sigh}}`, `{{ date:"MM/DD" }}`. |

Shapes tried that the caps hold: a form drawn by `/Fm0 Do` 524,000 times
(refused, 144 ms); a binary tree of forms doubling 24 levels (refused,
14 ms) and 18 levels (accepted, 86 ms layout); a chain of nested forms
1,500 deep (accepted, 0.75 s) and 3,000 deep (refused at inspect); one
Type3 font with 50 glyph procedures of 5,000 strings (accepted, 0.31 s)
and of 7,000 (refused); 2,000 TrueType font dictionaries sharing one
embedded 1.1 MB font program (accepted, 0.17 s; pdfjs does not parse the
program with `disableFontFace`); one 4 MB string a page on 4 pages,
with large word spacing, large character spacing, or 260,000
`{{signer_name}}` placeholders (accepted, 2.1 to 2.7 s layout, see V7-3).

## Findings

### V7-1: The per-`Do` form charge is bypassed by ordinary PDF syntax, so a tiny file still costs pdfjs about 50 s

- Severity: major
- Finding: `chargeDrawnForms` finds draws with
  `DO_PATTERN = /\/([^\s/[\]()<>{}%]+)\s+Do(?=...)/` run over each content
  stream separately, and looks the captured name up with `PDFName.of`.
  pdfjs tokenizes differently in four ways, each of which hides a `Do`
  from the charge while pdfjs still draws the form:
  1. a comment between the name and the operator (`/Fm0%\nDo`);
  2. NUL (`0x00`), which PDF treats as whitespace and JS `\s` does not
     (`/Fm0\x00Do`);
  3. a `#xx` escape in the name (`/F#6d0 Do` names `/Fm0`; pdf-lib's
     `PDFName.of` does not decode it, so the lookup misses);
  4. a page `/Contents` array that splits the operand and the operator
     across two streams (`/Fm0` then ` Do`), which pdfjs concatenates.
- Evidence: a 1,000-run form drawn 10,000 times by each spelling; every
  file passed `inspectPDF` in 14 to 18 ms (866 ms for the split one) and
  then spent in `readPDFLayout`: comment 46.0 s (71 s CPU), NUL 47.0 s
  (71 s CPU), escaped name 47.4 s (73 s CPU), split streams 50.7 s (82 s
  CPU). Files were 2 KB to 1.7 MB. In a Worker each ends at the 30 s
  `cpu_ms` limit as an uncoded 5xx instead of `pdf_unprocessable`, the
  outcome V6-2 was raised to prevent.
- Fix: do not rely on matching the operand. Either tokenize as pdfjs
  does (charge the page's content streams joined in order, skip `%`
  comments to end of line, treat all six PDF whitespace bytes as
  separators, decode `#xx` in names before lookup), or, simpler and
  fail-closed, count `Do` operator tokens (after stripping comments, on
  the joined page content) and charge each the largest charge of any form
  in the current XObject resources. Add the four spellings to the
  content-cap test in `files-routes.test.ts`, each refused in under 2 s
  with nothing stored.

### V7-2: Some realistic intended tags still fall back to an appended page

- Severity: minor
- Finding: near misses are only `sign`, `date`, `signature`, `signhere`,
  `sign_here` (whitespace removed, any case) and one edit from `sign`.
  These ignore the PDF and append a signature page: `{{signature1}}`,
  `{{sign_here_1}}`, `{{sign-here}}`, `{{dtae}}`, `{{dates}}` (no edit
  distance for `date`), and other vendors' tags a migrating caller would
  leave in a template, such as Adobe Sign's
  `{{Sig_es_:signer1:signature}}` and `{{Dte_es_:signer1:date}}`. The
  rule is documented exactly in `errors.md`, and the response shows
  `source: appended`, so it is visible, not silent.
- Fix: before the set and edit-distance checks, also strip digits, `_`
  and `-` from the compact keyword, apply the one-edit test to `date`
  too, and treat any `:`-separated part equal to `signature` or `date`
  after the first as a near miss. Re-check that the placeholder test
  still passes, and update `errors.md`. Alternatively record the current
  scope as accepted in Deviations.

### V7-3: "Content caps" understates the worst accepted input

- Severity: minor
- Finding: the deviation says the worst accepted input measured 1.6 s
  wall (2.2 s CPU) from inspect to resolved fields. One string of about
  4 MB a page on 4 pages (one string each, so the string cap does not
  bite) costs more: with `30 Tc` 2.9 s wall (3.1 s CPU); with `50 Tw`
  2.3 s (2.6 s CPU). Still far under the 30 s limit, so no change to the
  caps is needed.
- Fix: correct the figure in Deviations, or say that per-glyph cost
  within one string is bounded only by the byte cap.

## Response

All three findings fixed in one commit on `claude/unit-2b-fields`.

- V7-1, fixed fail-closed. `measure-content-streams.ts` no longer
  matches names. Each page's content streams are decoded and joined in
  order with a line feed after each, as pdfjs's `StreamsSequenceStream`
  does, then tokenized: `%` comments to the line end, literal strings
  (nesting and backslash escapes), hex strings to the first `>`, and
  names are skipped; all six PDF whitespace bytes and the ten delimiters
  end a token, by one lookup table. Every `Do` inside a run of regular
  bytes counts, because pdfjs's lexer ends a command once it is a known
  operator, so `qDo` and `DoDo` draw. pdfjs skips inline image data by
  its own heuristics, so from the first `BI` on every `Do` byte pair
  counts, strings and comments included. Each `Do` is charged one string
  plus the largest bytes and the largest strings of any form in the
  current resources' `/XObject`, each form charged the same way inside
  (own resources or the caller's), memoized per resources dictionary; a
  form reached while it is being charged is refused. The extra string a
  draw bounds empty-form draws too (59,000 cost 0.15 s of layout). The
  content-cap test in `files-routes.test.ts` now also uploads the four
  spellings (`/Fm0%hidden` + LF + `Do`, `/Fm0` NUL `Do`, `/F#6d0 Do`,
  and `/Fm0` / ` Do` across 1,001 streams of a `/Contents` array, which
  `make-documents.ts` can now write); each is refused with
  `pdf_unprocessable` in under 2 s and no file row is stored. Against
  the old `measure-content-streams.ts` all four returned 201 (cases 3 to
  6 failed). A probe through pdfjs confirmed each spelling really draws
  the form (3 draws read back 3 copies of its text), and the verifier's
  10,000-stream split shape is refused in 0.5 s. The dense 30-page
  contract is still accepted (inspect 0.29 s). Overcharge is the
  accepted cost: a `Do` of an image or of a small form beside a large
  one is charged as the large form, and a form whose shared resources
  name itself is refused if it draws anything.
- V7-2, fixed as suggested. The keyword is compacted by removing
  whitespace, digits, `_` and `-`; near misses are `sign`, `date`,
  `signature`, `signhere`, one edit from `sign` or from `date`, or any
  later `:` part equal to `signature`, `sign` or `date`. The near-miss
  test adds `{{signature1}}`, `{{sign_here_1}}`, `{{sign-here}}`,
  `{{dtae}}`, `{{dates}}`, `{{Sig_es_:signer1:signature}}` and
  `{{Dte_es_:signer1:date}}` (the old rule accepted `{{signature1}}`
  with 201); the placeholder test still ignores `{{signer_name}}`,
  `{{date_of_birth}}`, `{{signed_at}}` and `{{name}}`. The edit from
  `date` also refuses `{{data}}`, `{{rate}}` and similar words; this is
  stated in `errors.md` and Deviations.
- V7-3, fixed. Re-measured one string of about 4 MB a page on 4 pages,
  inspect to resolved fields, two runs each: `30 Tc` 2.9 to 3.0 s wall
  (3.2 to 3.3 s CPU), `50 Tw` 2.3 to 2.5 s (2.6 to 2.7 s), 262,000
  `{{signer_name}}` placeholders 2.9 to 3.1 s (3.1 to 3.4 s). "Content
  caps" now leads with these and says per-glyph work inside one string
  is bounded only by the byte cap.

Runs after the fix: `pnpm typecheck` clean, `pnpm lint` exit 0,
`pnpm test` 27 files and 202 tests pass, `pnpm test:concurrency` 3
files and 3 tests pass.
