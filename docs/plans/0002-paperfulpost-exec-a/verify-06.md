# Verification 06: Plan 0002 paperfulpost core API (execution plan A), unit 2b

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `435056c..e597d9c` (2 commits, `claude/unit-2b-fields`, PR 4, stacked on `claude/unit-2-api`) |
| Verifier | Claude Code verifier subagent, Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS (0 blockers, 3 majors, 4 minors) |

Scope: the unit 2b section, the PDF tests for 2b under Tests, plan 0001's
signature placement (`api.md`, and "coordinates honor `/Rotate` and
CropBox"), and the author's "Unit 2b choices" under Deviations. Runs on
`e597d9c`: `pnpm typecheck` clean; `pnpm lint` exit 0 (check-codes 50
codes, 38 public; no em-dashes; Knip config hints only); `pnpm test` 27
files, 199 tests pass; `pnpm test:concurrency` 3 files, 3 tests pass.

Probes were throwaway scripts in `/tmp` run with `tsx` against
`readPDFLayout` and `resolveSignatureFields` on PDFs from `makePDF`; no
repo file was changed except this report (mutations were reverted).

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass, with a gap | `resolve-signature-fields.test.ts` covers the three planned PDF alarms (appended page, `{{sign}}` rectangle, missing anchor stores and charges nothing) plus file_ ID, CropBox, `/Rotate 90`, offsets and rectangle bounds. `/Rotate` 180 and 270 are untested; a mutation of the 270 mapping survives (V6-4). |
| 2 | Security and privacy controls implemented | Findings | Guard order holds: `preparePDF` runs `inspectPDF` before `readPDFLayout`; attached files passed it at upload and come back through the vault. pdfjs gets its own copy and `stopAtErrors`; page counts must agree. Fields resolve before sealing, storing, rows or charges (test asserts zero requests, files, charges, custody rows and blobs). But CPU is not bounded (V6-1, V6-2) and `label` / `anchor_text` survive `delete_data` in plaintext (V6-3). |
| 3 | Migration, rollback, generator changes | Pass | No column or table change; `generate-signature-field.ts` unchanged and still valid. |
| 4 | Non-lint conventions | Pass | Feature contract used (`files-contract.ts` exports `readPDFLayout`, `loadStoredPDF`); flat control flow; no `as` outside boundaries; comments explain why. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | `unpdf` 3.1.0 is in the New dependencies table (row updated with the pin). No idle cost, processor or policy file change. |
| 6 | Deviations listed | Pass | "Unit 2b choices" lists coordinate space, tags in attached files, the reading of "a missing tag", placement, the 100-field cap, the pdfjs order and the test builder rewrite. Token actuals say "not measured" (V6-7). |
| 7 | `Plan:` trailers present | Pass | Both commits. |

Placement under `/Rotate` and CropBox was checked by hand against probe
output on a Letter page with a tag at user (100, 200), text turned to read
upright: 0 gives (100, 197); 90 gives (200, 509) on a 792 by 612 page; 180
gives a box at (512, 589), moved to x 432 to fit the 180-point field; 270
gives (592, 97). With CropBox [50 60 550 700] the results shift by the crop
origin before turning (90: (140, 447); 270: (460, 47)), as derived.
`/Rotate 450` and `-90` normalise to 90 and 270; an offset MediaBox and a
CropBox wider than the MediaBox resolve correctly; a tag outside the
CropBox is not reported by pdfjs and is ignored. Anchors resolve to the
end of the text on all four rotations. The mapping in
`build-page-layout.ts` is correct.

## Findings

### V6-1: Tag and anchor resolution is quadratic and the 100-field cap is checked only after all matches

- Severity: major
- Finding: `findTags` and `findAnchor` collect every match on every page
  before `resolveSignatureFields` compares the total with
  `MAX_RESOLVED_FIELDS`, and each `locate` call loops over every run on the
  page. A page with N one-tag runs costs O(N squared) before the cap
  refuses it. The cap bounds rows written, not work done.
- Evidence: one page of `{{date}}` runs, each on its own line: 4,000 runs
  0.35 s, 16,000 runs 5.0 s, 32,000 runs 20.6 s total (2.6 s of it pdfjs,
  18 s in resolution), from a 1.96 MB uncompressed PDF that Flate would
  shrink to a small fraction of the 10 MB upload cap. A caller anchor of
  `a` on 32,000 `a` runs: 10.3 s (0.4 s pdfjs). Doubling N again passes the
  30 s `cpu_ms` in `workers/api/wrangler.jsonc`; the unit 0 spike measured
  the whole create path at 530 to 770 ms CPU. No caller anchor is needed:
  tags alone trigger it, also on an attached `file_` ID.
- Fix: stop at the cap while scanning (pass a running count into
  `findTags` and `findAnchor` and throw `parameter_invalid` on
  `signature_fields` at the 101st match), and make `locate` find the
  covered runs by binary search on `start` (`placed` is sorted) instead of
  a full scan. Add one alarm: a PDF with 101 tags fails with
  `parameter_invalid` and stores nothing.

### V6-2: pdfjs text extraction is not bounded by the inflate guard

- Severity: major
- Finding: 2b is the first unit to run pdfjs on every create. The inflate
  guard caps bytes (64 MB a stream, 200 MB total), not content-stream
  work, and `getTextContent` cost grows with the operators in the stream.
  A small upload can therefore burn CPU far past the spike's bounds before
  anything is refused.
- Evidence: one page of 300,000 short text runs (16.6 MB of content
  stream, well under both inflate caps and compressible to under the 10 MB
  upload cap) spent 55 s in `readPDFLayout` alone in Node, with an anchor
  that matched nothing (so V6-1 played no part). In a Worker this ends at
  the 30 s CPU limit as an uncoded 5xx, billed CPU, instead of
  `pdf_unprocessable`. Nothing is stored, since resolution runs first.
- Fix: bound content-stream work before pdfjs runs, in `inspectPDF` so
  unit 3's operator list pass shares it: cap the inflated size of page
  content streams (per page and per document, set from a measured
  legitimate ceiling with margin) and refuse above it with
  `pdf_unprocessable`. Add a hostile fixture test for it. If Rafael prefers
  to rely on the CPU limit as the backstop, record that as a deviation
  with his acceptance instead.

### V6-3: `signature_fields.label` and `anchor_text` are plaintext `confidential` caller text that `delete_data` leaves behind

- Severity: major
- Finding: the compliance checklist requires field-level encryption only
  for `restricted`, so plaintext `confidential` columns are not by
  themselves a policy breach. But the plan's Security table has no row for
  these columns, every other caller-supplied `confidential` value (signer
  name and address, `metadata`) is sealed under the request key so
  `delete_data` crypto-shreds it, and the Tests section's Data handling
  alarm says `delete_data` removes signer fields. With 2b, caller text now
  reaches both columns from tags (`{{sign:Jane Doe}}`) and anchors (the
  label was already writable for rectangles in unit 2). `request_delete_data`
  in `src/requests/requests-functions.sql` updates `files`, `requests`,
  `metadata_index`, `webhook_deliveries` and `events`, but not
  `signature_fields`, and `serialize-signature-request.ts` keeps returning
  `label` after deletion.
- Evidence: `requests-schema.ts` lines 166 to 168 classify both columns
  `confidential` with the comment "may name a person"; no
  `signature_fields` statement in `request_delete_data`.
- Fix: in `request_delete_data`, set `label` and `anchor_text` to null for
  the request (relax `signature_fields_anchor` to allow a null
  `anchor_text` once the request's data is deleted, or store `''`), and
  extend the `delete_data` completeness test to assert both are gone and
  absent from the response. Add a Security-table row for the two columns
  (plaintext, tenant-scoped by RLS, cleared by `delete_data`). Sealing them
  under the request key is the alternative if staff do not need them in
  plaintext.

### V6-4: `/Rotate` 180 and 270 have no alarm

- Severity: minor
- Finding: the rotated test covers 0 and 90 only. Replacing the 270 case
  in `toDisplayed` with the 90 formula leaves all five tests passing,
  though it would put every field on a 270 page in the wrong place. The
  code is correct today (see the probe results above).
- Fix: add a 180 page and a 270 page, text turned to read upright, to the
  existing rotated test with hand-worked expectations (the probe values
  above: 180 gives x 432, y 589 after fitting; 270 gives (592, 97) on
  Letter).

### V6-5: A tag that pdfjs breaks still becomes an appended page silently

- Severity: minor
- Finding: the deviation says a misspelled tag never silently becomes an
  appended page, but a tag that the text layer breaks is neither placed nor
  refused. `{{si` and `gn}}` with a 2.3-point gap read as `{{si gn}}`,
  which `TAG_LIKE_PATTERN` does not treat as tag-like; a tag wrapped across
  two lines (`{{sign:Jane` / `Doe}}`) and `{{sign} }` are not matched by
  `BRACED_PATTERN` at all. Each returns 201 with an appended field.
  Contiguous split runs (gap up to 1 point) are joined and found correctly.
  The response shows `source: appended`, so a careful caller can see it.
- Fix: test tag-likeness on the inner text with whitespace removed, and
  refuse with `signature_field_not_found` any `{{` followed by optional
  whitespace and `sign` or `date` that has no closing `}}` on its line.

### V6-6: Template placeholders that start with `sign` or `date` are refused

- Severity: minor
- Finding: `TAG_LIKE_PATTERN` (`^\s*(sign|date)`, case-insensitive) makes
  `{{signer_name}}`, `{{signed_at}}` or `{{date_of_birth}}` left in a
  templated document fail the create, while `{{name}}` is ignored. This
  fails closed, so no field is misplaced, but a caller cannot get past it
  without editing the PDF, and `errors.md` does not mention it.
- Fix: either narrow tag-likeness to `sign` or `date` followed by
  whitespace, `:` or `}}`, or say in `errors.md` that any `{{...}}`
  beginning with `sign` or `date` is refused.

### V6-7: Token actuals not recorded

- Severity: minor
- Finding: the 2b row of Token actuals says "not measured" (rule 9).
- Fix: record the caller's measured totals for the subagent run, or say
  where they can be read.

## Response

Author's response, 2026-12-16. V6-1 to V6-6 are fixed; V6-7 is left as
asked. Runs after the fixes: `pnpm typecheck` clean, `pnpm lint` clean,
`pnpm test` 27 files and 202 tests passed, `pnpm test:concurrency` 3
files and 3 tests passed.

| # | Response |
|---|---|
| V6-1 | Fixed. `resolveSignatureFields` passes one field list through `findTags`, `findAnchor` and `checkRect`, and `addField` refuses the 101st with `parameter_invalid` on `signature_fields` as it is found. `locate` finds the first covered run by binary search on the runs' text offsets. A second quadratic cost was in `placeRuns`: `text.endsWith` on the growing string made V8 flatten it on every run (1 MB of `(a)'` runs took 15.5 s in `readPDFLayout`, 0.49 s after); it now joins parts and keeps a flag. Tests in `resolve-signature-fields.test.ts`: 101 tags fail through the API and store nothing; the verifier's 32,000-`{{date}}` page, with a near miss after the tags, resolves to `parameter_invalid` in under 250 ms (about 1 ms measured). Checking the cap only at the end makes the near miss win, and the old code fails it too. |
| V6-2 | Fixed, in `inspectPDF` through the new `src/files/measure-content-streams.ts`. Each page is charged the decoded bytes and the string operands of its content streams, plus a form XObject's charge for every `Do` that draws it, plus Type3 glyph procedures once per document; caps 4 MiB and 60,000 strings a page, 16 MiB and 300,000 strings a document, refused with `pdf_unprocessable`. A byte cap alone was not enough: `(a)'` shows a string every 4 bytes, and a 0.12 MB file with one 1,000-run form drawn 10,000 times took 60 s in pdfjs. Measurements and the realistic ceiling (a dense 30-page contract with every glyph its own run: 167,000 strings, 7.5 MB) are under Deviations, "Content caps"; the worst accepted input measured 1.6 s wall (2.2 s process CPU) from inspect to resolved fields. Test in `files-routes.test.ts`: the verifier's 300,000-run page, a 61,000-run page under the byte cap, and the form drawn 10,000 times are refused at upload in under 2 s each and store nothing; the dense contract is accepted. Dropping the string count or the per-`Do` charge fails it. `errors.md` describes the caps under `pdf_unprocessable`. |
| V6-3 | Fixed. `request_delete_data` sets `label` and `anchor_text` to null and the new `signature_fields.data_deleted_at`. Migration `0003_signature_field_deletion` (down file `drizzle/down/0003_signature_field_deletion.down.sql`, rollback covered by `apply-database.test.ts`) adds the column, clears rows of requests already deleted, relaxes `signature_fields_anchor` for deleted rows and adds `signature_fields_deleted_data`. `generateSignatureFieldWithDeletedData` is in the same commit and in `generator-validity.test.ts`. The `delete_data` completeness test now creates a request with a labelled tag and a labelled anchor, asserts both columns are null afterwards and that the `delete_data` and GET responses show `label: null`. The Security table has a row for the two columns. |
| V6-4 | Fixed. The rotated test adds a `/Rotate 180` and a `/Rotate 270` page with upright text and hand-worked rectangles in comments: (432, 589) and (592, 97). Swapping the 270 mapping for the 90 one fails it. |
| V6-5, V6-6 | Fixed together. A candidate is `{{` followed by up to 200 non-brace characters, closed or not. Keyword and label are trimmed of whitespace and line breaks, and runs of whitespace inside a label read as one space, so `{{ sign }}`, a tag split into adjacent runs and a tag wrapped onto two lines are placed (a wrapped tag keeps one white-out box per line). Exactly `sign`, `sign:Label` and `date` are tags. Near misses are refused: keyword, whitespace removed and lower-cased, equal to `sign`, `date`, `signature`, `signhere` or `sign_here`, or one edit from `sign`; this covers `{{Sign}}`, `{{signature}}`, `{{date:x}}`, `{{si gn}}` (one run, or two runs with a 2.3-point gap), `{{sign:}}` and `{{sign} }`. `{{signer_name}}`, `{{date_of_birth}}`, `{{signed_at}}` and `{{name}}` are left alone. The exact rule is in Deviations and `errors.md`. Tests: one refusing every near miss (and storing nothing), one placing the spaced, split and wrapped tags and ignoring the placeholders. |
| V6-7 | Left as asked; the 2b row still says "not measured". |
