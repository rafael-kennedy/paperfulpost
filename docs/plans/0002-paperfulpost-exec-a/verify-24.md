# Verification 24: Plan 0002 paperfulpost exec A (verify-23 fixes, structural rules)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md`, section "Revision: streaming upload and incremental stamping", Security analysis item 3 |
| Commit | `c369e81` on `claude/streaming-pdf`, PR 9 |
| Verifier | Claude Code subagent, Claude Opus 5.5 (did not write `c369e81`) |
| Date | 2026-12-16 |
| Verdict | FAIL (0 blockers, 2 majors, 4 minors) |

Scope, as briefed: check that each V23-1 to V23-5 fix closes its finding
and that its test goes red when the fix is reverted; attack the new
structural rules as a family, aiming for a survey-accepted file on which
a real viewer draws content the skeleton did not see, or misplaces or
hides the stamp; resource exhaustion inside the 100 MB cap; the new
side-content decode caps. The LibreOffice `/OpenAction` question is with
the owner and is not filed.

## Runs

On `c369e81`, after `pnpm install --frozen-lockfile`:

| Command | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0, 47 files, 341 tests |
| `pnpm test:concurrency` | exit 0, 5 files, 5 tests |
| `pnpm test:e2e --trace off` (headless shell 1243) | exit 0, 6 of 6 `@critical`, including the full prototype loop |

Probes were throwaway files (`src/pdf-worker/zz-*.test.ts`, scripts under
`/tmp/v24`), removed after use. Every mutation was restored with `git
checkout`; `git status` was clean before this file was written, and no
wrangler, workerd, webhook-receiver or vite process was left running.
Viewers: pdf.js 6.5.438 (with `@napi-rs/canvas`), PDFium through
`pypdfium2`, poppler `pdftoppm`. Pixel counts are dark pixels at 72 dpi on
the caller's page (page 2 of the stamped file): "square" is the 100 x 100
pt square every probe draws at (100, 400), "stamp" the bottom-right 150 x
80 pt where the page code is drawn (about 450 to 540 when present).

## Fix verification

Each fix reverted alone by a scripted edit, the named test file run, then
restored.

| Finding | Revert | Result |
|---|---|---|
| V23-1 | Drop the second-role check in `record` | red (two tests) |
| V23-1 | Drop the `/Subtype` neither `/Form` nor `/Image` check | red |
| V23-1 | Drop the shape check in `record` only | green (layered, as the Response says) |
| V23-1 | `acceptsShape` returns true for every role (both layers) | **green** (V24-6) |
| V23-2 | Unresolved reference written as null; reference to a reference; other generation (each alone) | red, all three |
| V23-2 | `/Index` not strict; `/Size` defaulted; rows past `/Size`; `/Prev` a reference followed; `/Root` not a reference; indirect `/DecodeParms` (each alone) | red, all six |
| V23-3 | `/Pattern` not walked; side content not charged | red, both |
| V23-4 | Drop `regroupStream` from `readDocument` (`src/files/files-contract.ts:314`) | **green** (V24-6) |
| V23-5 | Overlapping `/Index`; cross-pass row cap | red, both (as the Response shows) |
| EOL rule | Count no end of line for dropped data (the old behaviour) | red |

V23-1 to V23-5 are closed for the cases they named. The two green rows
are test gaps, not open bypasses: the shape checks are reached only by
cases other checks already refuse, and the regrouping is tested as a
function but not where it is wired in.

## Structural attacks

### Role assignment, xref keys, nulls

Reviewed `assign-skeleton-roles.ts` and `build-skeleton.ts` against what
viewers draw: page tree inherited `/Resources`, forms and Type3 fonts
without `/Resources` (they fall back alike in the skeleton and in
viewers), ExtGState `/SMask` `/G`, pattern `/Resources`, CIDFont
`/DescendantFonts`, ExtGState `/Font`. A child's role comes only from its
parent's role and key, and the conflict check is by original number, so
direct objects (one parent each) cannot be shared. Nothing a viewer draws
as content is reached through a key the schema drops. Annotations (and
their `/AP`) are unreachable since the tail's page override drops
`/Annots`, and the catalog override drops `/OCProperties`. The strict key
rules and the no-null rule were each pinned by mutation above. No new
bypass found here.

### What the stamp guard does not model

The guard (`count-content-guards.ts`) counts only `q`, `Q`, `BT` and `ET`.
The tail places the caller's content streams directly between its own
`q` stream and its `Q ... ` and `/PfpStamp Do` streams
(`stamp-incremental.ts:73-76`), and viewers read a page's content array
as one stream. Anything in the caller's content that is still open at its
end therefore swallows the tail's own operators.

| Probe (content after the square) | Survey | pdf.js stamp | PDFium stamp | poppler stamp |
|---|---|---|---|---|
| control | incremental | 492 | 468 | 472 |
| `(abc` (unterminated literal string) | incremental | **0** | **0** | **0** |
| `(abc\)` | incremental | **0** | **0** | **0** |
| `(abc` alone in a second content stream | incremental | **0** | **0** | **0** |
| `<41` (unterminated hex string) | incremental | **0** | **0** | **0** |
| `BI /W 1 /H 1 /CS /G /BPC 8 ID x` (no `EI`) | incremental | **0** | **0** | 476 |
| same with `/F /Fl` | incremental | **0** | **0** | 462 |
| `q .25 0 0 .25 0 0 cm q BI ... ID X EI Q Q <10 bytes over 0xF0> EI` | incremental | **0** | 493 | 498 |
| `/OC /oc1 BDC` left open, `oc1` an OCMD `/VE [/Not ocg]` | incremental | 513 | **0** | 487 |
| same, OCMD `/P /AllOff` | incremental | 503 | **0** | 486 |
| `/OC /oc1 BDC` left open, `oc1` a plain OCG | incremental | 519 | 488 | 486 |
| `[ 1 2` or `<< /A 1` left open | incremental | create fails `ERR_PDF_UNPROCESSABLE` (V24-4) | | |
| `BX` left open; `7 Tr` text clip; page `/Group` knockout | incremental | present | present | present |
| Content streams `... q ... Q` and `Q` (a token split across streams) | incremental | present | present | present (viewers separate streams) |

The square is drawn in every row (10,000 where it is not scaled), so the
caller's page looks complete while the page code, the test watermark and
the white-out over signature tags are gone.

### Resource exhaustion (survey route, 64 KB chunks)

| Input | Verdict | Time |
|---|---|---|
| 95 MB image, direct `/Length` | incremental | 14 ms |
| 95 MB image of `e` bytes, indirect `/Length` | incremental | **14.9 s** (V24-5) |
| 95 MB of `endstrea` repeated, indirect `/Length` | incremental | **12.6 s** (V24-5) |
| 95 MB of comment lines between header and objects | too_complex | 32 ms |
| 499,000 small objects (24 MB) | too_complex | 0.64 s |
| 200,000 objects reached as plain values | too_complex | 0.29 s |

### Side-content decode caps

`chargeSideContent` (`build-skeleton.ts:249-263`) is correct for what it
charges: Flate or no filter only, an indirect `/Filter` or a filter array
of more than one refused, each decode bounded to 4 MiB before it
completes, a running 16 MiB total, each object charged once since it is
written once. But only streams in the `pattern` and `mask_group` roles
are charged (`build-skeleton.ts:278`). A form XObject or Type3 glyph that
is reached only through a pattern's or soft mask group's `/Resources` is
written to the skeleton and decoded by no cap: a 40 MiB-decoded form
drawn by a tiling pattern's cell is `incremental`, while the same form
drawn by the page is refused (V24-3).

### Regrouping and the end-of-line rule

`regroup-stream.ts`: reviewed the boundary cases (a chunk that fills the
buffer exactly, a chunk larger than what is left, a large chunk on an
empty buffer passed through, the short last chunk, cancel). Each byte is
copied at most once and order is kept. No defect. `readUntil`'s two-byte
`end` is updated for every piece, including empty and 1-byte pieces and
pieces it drops; `checkLength` accepts the `/Length` with or without the
end of line, and a value that is neither (for example one byte of a
`\r\n`) is `broken_structure`. No defect.

## Findings

### V24-1: Content left inside an open string or inline image swallows the stamp

- Severity: major
- Finding: `countContentGuards` (`src/pdf-worker/count-content-guards.ts:65-79`)
  lets content end inside a literal string, a hex string
  (`read-content-token.ts:136-152` run them to the end, as pdf.js does)
  or an inline image whose `EI` it never finds (`skipInlineImage`,
  `:48-53`, returns the end). In the tail the caller's streams are
  followed by our `Q` and `/PfpStamp Do` streams
  (`src/pdf-worker/stamp-incremental.ts:73-76`), which viewers read as
  part of that same string or image data. Separately, where the counter
  ends an inline image at the first separated `EI` and pdf.js reads on to
  a later one (pdf.js rejects an `EI` followed by binary bytes), the `Q`
  operators between them are counted by us and skipped by pdf.js, so the
  guard undercounts.
- Evidence: the table above. A one-byte `(` at the end of a clean page is
  accepted incrementally, and pdf.js, PDFium and poppler all draw the
  caller's page without the page code, test watermark or tag white-out.
  The inline-image variants do the same in pdf.js and PDFium. A signer's
  copy without a page code cannot be matched at intake, and in test mode
  a stamped file shows no watermark.
- Fix: in the survey (where the guards are counted), send to the rewrite
  (`content_unbalanced`) any page whose content ends inside a token or
  object: a literal string with depth above 0, a hex string without
  `>`, an inline image with no `EI` found, an open array or dictionary.
  For inline images, refuse unless the first `EI` the counter accepts is
  one every viewer accepts (for example, followed by whitespace and then
  only printable bytes up to the next operator, matching pdf.js), or
  refuse inline images on the incremental path outright. Add each row of the table to the guard test, rendered in pdf.js.

### V24-2: Open optional content hides the stamp in PDFium

- Severity: major
- Finding: the guard does not count marked content (`BMC`, `BDC`,
  `EMC`). Content that ends inside `/OC /name BDC` puts our stamp inside
  that optional content. The tail's catalog has no `/OCProperties`, and
  PDFium then evaluates an optional content membership dictionary with
  its groups at their default state: `/VE [/Not ocg]` or `/P /AllOff` is
  off, so the stamp is not drawn. PDFium is the viewer in Chrome.
- Evidence: the two OCMD rows above: stamp 0 in PDFium, present in pdf.js
  and poppler; the caller's square is drawn in all three.
- Fix: count marked-content depth with the guard and send a page whose
  marked content is unbalanced at its end, or pops below its start, to
  the rewrite. Add both OCMD probes to the guard test.

### V24-3: Forms and glyphs reached only from patterns or soft masks are not charged

- Severity: minor
- Finding: `writeStream` charges only the `pattern` and `mask_group`
  roles (`src/pdf-worker/build-skeleton.ts:278`). Forms and Type3 glyphs
  reached through their `/Resources` are written uncharged, and nothing
  else decodes them, since analysis reads only what page content draws.
  The plan (Security analysis, item 3, "Side content") says these are
  walked "with the resources they reach" and decoded under page
  content's caps.
- Evidence: a tiling pattern whose cell is `/Fm1 Do`, with a form of 40
  MiB decoded (a small Flate stream), is `incremental`; the same form
  drawn from the page is refused.
- Fix: charge every `xobject` form and `glyph` stream the skeleton writes
  that page-content analysis does not measure (simplest: every stream
  written while walking under a pattern or mask group) under the side
  caps, and add the probe to the pattern test.

### V24-4: An open array or dictionary at the end of content passes the survey and fails at create

- Severity: minor
- Finding: content ending in `[ 1 2` or `<< /A 1` is `incremental` at
  upload, then `/skeleton/stamp` fails with `ERR_PDF_UNPROCESSABLE`, so
  the caller learns at create, not at upload, and the file never takes
  the rewrite it could have.
- Fix: the V24-1 rule (content ending inside an open object goes to the
  rewrite) covers it.

### V24-5: Searching for `endstream` costs about 150 ns a byte on adversarial data

- Severity: minor
- Finding: a dropped stream with an indirect `/Length` is read by
  `readUntil`, whose `findMarker` (`src/pdf-worker/read-byte-queue.ts:47-53`)
  runs `marker.every` with a closure at every `e` byte. 95 MB of `e` takes
  14.9 s of survey time, about half the pdf Worker's 30 s CPU limit, and
  real image data is not needed to hit it.
- Fix: compare without a closure and skip by the marker's last byte
  (Horspool on `endstream`, or `indexOf` of the whole marker on a
  `Buffer`-like view), and add a 95 MB all-`e` indirect-length case to the
  degenerate-input timing test.

### V24-6: Two V23 checks no test pins

- Severity: minor
- Finding: (a) with `acceptsShape` returning true for every role
  (`src/pdf-worker/assign-skeleton-roles.ts:79`), the suite stays green:
  the array `/Font` map is refused by `assignElementRole` and the
  XObject without `/Subtype` by the subtype check, so neither case
  reaches the shape check. (b) `regroup-stream.test.ts` calls
  `regroupStream` itself; removing it from `readDocument`
  (`src/files/files-contract.ts:314`) leaves everything green.
- Fix: (a) add a case only the shape check refuses, such as an XObject
  that is a dict, a `/Contents` that is a dict, or a pattern map entry
  that is an array. (b) assert the chunk sizes the survey route receives
  through `POST /v1/files` (or the files contract), not through the
  function alone.

## Verdict

FAIL: two majors. The V23 fixes are in place and, except for the two
test gaps in V24-6, each goes red when reverted; the structural rules for
roles, cross-reference keys and references held against every probe in
those families. But the stamp guard models only `q`/`Q` and `BT`/`ET`, so
a page whose content ends inside a string, an inline image or optional
content is accepted, and real viewers then draw the caller's page with no
page code (V24-1 in all three viewers, V24-2 in PDFium).

## Response

By the orchestrator's brief: stop counting guards against the caller's
syntax and isolate the caller's content structurally, as the full
rewrite does. Plan updated: Caps (rewrite reasons), Incremental stamp
(the tail), Security analysis items 3 and 4, Execution ("Verify-24
fixes").

### V24-1, V24-2 (and V24-4): the caller's content in a form

- `src/pdf-worker/stamp-incremental.ts`: each caller page's `/Contents`
  is now one stream of ours: `q`, the shrink when no corner is free,
  `q` repeated S times, `/PfpPage Do`, `Q` repeated S + 1 times, then
  `q ... /PfpStamp Do Q`. The page's resources hold only those two
  names. `/PfpPage` is a new form XObject: `/BBox` the visible area (as
  the full rewrite), `/Matrix` identity, `/Resources` the page's
  effective resources as the page map holds them (the caller's objects
  by reference, written inline, so no object is shared between the page
  and the form and the skeleton's roles are unchanged), and the content
  from the skeleton (`src/pdf-worker/read-form-content.ts`): one stream
  copied as sent with its `/Filter` and `/DecodeParms`, several decoded
  and joined with a line feed (as the full rewrite, and as viewers end a
  token at a stream's end) and compressed with Flate. The tail cap is
  now 16 MiB, and the survey sends a file whose wrapper content would
  pass 12 MiB to the rewrite (`too_complex`).
- `count-content-guards.ts` is gone: no `BT`/`ET`, end depth or marked
  content counting. One count stays, because pdf.js alone sends a
  surplus `Q` inside a form to its canvas, where it pops states saved
  outside the form (checked in its source: `paintFormXObjectEnd`
  restores once, and `restore` with an empty stack is ignored). Without
  it the form alone left pdf.js with no stamp after `Q Q Q`.
  `src/pdf-worker/count-surplus-restores.ts` counts it so it is never
  below pdf.js's: any `Q` byte outside strings, names and comments is a
  pop (pdf.js splits `QQQ` and `1Q`), any `Q` byte in inline image data
  is a pop, a `q` counts only as a whole word outside arrays and
  dictionaries and before the first inline image, and every form, Type 3
  glyph and soft mask group in the skeleton adds its surplus to every
  page (a nested form's surplus `Q` pops the page's states too; found on
  the spike's stamped file, where the old tail lost the stamp in pdf.js
  as well). Over 24: `content_unbalanced`.
- The full rewrite (`stamp-pdf.ts`) had the same pdf.js gap: its page
  form followed by `Q Q Q` lost the stamp in pdf.js's canvas, while the
  existing test, which reads pdf.js's text layer, stayed green. It now
  pushes the same count (held at 24, since the rewrite refuses nothing
  for it).
- V24-4: the survey now runs the same pdf.js text read of the skeleton
  that `/skeleton/fields` and `/skeleton/stamp` run, so content ending
  in `[ 1 2` or `<< /A 1` is refused at upload (`ERR_PDF_UNPROCESSABLE`)
  instead of at create. It is not sent to the rewrite: the rewrite runs
  the same read and would fail at create the same way.

Rendering, all three viewers (pdf.js 6.5.438 with `@napi-rs/canvas`,
PDFium 156 through pypdfium2, poppler 24.02 `pdftoppm`; 72 dpi; dark
pixels in the 100 pt square / in the stamp corner on the caller's page;
the control is 10000/493, 10000/459, 10000/465):

| Probe | Old tail (pdf.js / PDFium / poppler stamp) | New tail (pdf.js / PDFium / poppler stamp) |
|---|---|---|
| `(abc`, `(abc\)`, `(abc` in a second stream, `<41` | 0 / 0 / 0 | 493 / 459 / 465 |
| `BI ... ID x` (no `EI`), with and without `/F /Fl` | 0 / 0 / 465 | 493 / 459 / 465 |
| `q .25 cm q BI ... ID X EI Q Q <binary> EI` | 0 / 459 / 465 | 493 / 459 / 465 |
| open `/OC /oc1 BDC`, OCMD `/VE [/Not ocg]` or `/P /AllOff` | 493 / **0** / 465 | 493 / 459 / 465 |
| open `/OC` with the caller's `/OCProperties /D /OFF` or `/BaseState /OFF` | not probed | 493 / 459 / 465 |
| `Q Q Q cm`, `Q Q Q` then a clip, `QQQ cm`, `1Q 2Q 3Q cm`, `<< /A q q q >>` or `[ q q q ]` then `Q Q Q cm` | not probed | 493 / 459 / 465 |
| inline image ended early by pdf.js (`xxxEI Q Q Q cm`) or late (`EI <binary> q q q EI Q Q Q cm`) | not probed | 493 / 459 / 465 |
| open `BT` with `7 Tr` or `3 Tr`, `/Span BMC`, `EMC EMC EMC`, `BX`, `q q cm`, `q cm q`, `/GS1 gs` with `/ca 0` | not probed | 493 / 459 / 465 |
| an annotation whose `/AP` covers the stamp corner | not probed | 493 / 459 / 465 (annotations are not in the override) |
| page `/Group` knockout, or isolated knockout in `/DeviceCMYK` | 493 / 459 / 465 | 493 / 459 / 465 |
| `[ 1 2`, `<< /A 1` | create fails | refused at upload |

Two cells are measurement artifacts, the same on old and new: on the
partial-CropBox probe `pdftoppm` renders the MediaBox (the stamp sits
at the crop's corner), and pypdfium2 refuses to render the disjoint
CropBox probe at all.

Real-shaped files: the 15 incremental files from verify-23's run
(`/tmp/stream-spike` outputs, reportlab x2, matplotlib x3, Chrome print
x2, LibreOffice x3 without `/OpenAction`, the spike's dense and
unbalanced files) are all still `incremental`, and each was stamped with
the old and the new tail, the same page codes, live mode, and rendered
in the three viewers. Pixel for pixel identical old to new on every page
of Chrome x2, LibreOffice x3, reportlab contract, dense-30 x2 and the
spike's form and unbalanced files, in all three viewers. The differences:

- Pages shrunk to 96% (no free corner): content that paints past the
  page (reportlab's full-page shading, matplotlib's background) is now
  clipped to the shrunk page, and tiling patterns (matplotlib's hatching)
  are anchored to the shrunk content instead of the page. Both are what
  the full rewrite draws; up to 38,000 pixels on reportlab's shading
  page, a few hundred to 5,400 on matplotlib's.
- The spike's earlier stamped file (`unbalanced.current`), page 2, in
  pdf.js only: its own content draws a form with a surplus `Q Q Q`,
  which in the original pops everything and scales the rest of the page
  in pdf.js (not in PDFium or poppler). The new tail's pushed states
  absorb those pops, so pdf.js now draws the rest of that page unscaled,
  as PDFium and poppler do, and draws our stamp, which the old tail lost.

Annotations, links and form fields are not rendered on the caller's
pages in either tail: the override has never carried `/Annots`, and the
tail's catalog has no `/AcroForm` (plan, Caps: "the signer's page has
no annotations or form", as in the full rewrite). Rotation: a probe
page at `/Rotate` 90, 180 and 270 renders the square whole and the
stamp in the displayed bottom-right corner in all three viewers (493,
459 and 465 dark pixels, as the control).

Tests (each run red on the old tail, by checking out the old
`stamp-incremental.ts`, `survey-pdf.ts`, `build-skeleton.ts`, contract
and guard counter under the new tests):

- `stamp-incremental.test.ts`, "paints the stamp after content that
  ends inside a string, an inline image, optional content or after
  surplus restores": 13 probes, each stamped and rendered with pdf.js's
  canvas (`src/test-utils/count-dark-pixels.ts`), asserting the stamp is
  painted, the page counter is where the control's is, and it is inside
  no marked content (pdf.js's `includeMarkedContent`; the old tail put
  it inside the open `/OC`, which is how PDFium hid it). Old tail: red on
  12 of 13 (all but the plain `Q Q Q` probe, which is the old guard's
  own case). With the form but without the pushed states: red on the six
  surplus probes (plain, glued, after an array, in a form, and the two
  inline images pdf.js ends elsewhere). With each counting rule reverted
  alone (`Q` bytes in words, the array rule, `Q` bytes in image data, no
  `q` after an image, forms' surplus): red each time, on its probe.
- "refuses at upload a page whose content ends inside an array or a
  dictionary": red on the old survey (incremental).
- "carries a page split over several content streams, and one
  compressed stream byte for byte": red on the old tail (no wrapper).
- `stamp-pdf.test.ts`, the unbalanced-page test now also renders with
  pdf.js's canvas: red on the old full rewrite (no stamp after `Q Q Q`).
- The existing unbalanced and shrink tests of both stampers pass
  unchanged.

### V24-3: side content reached through patterns and soft masks

`build-skeleton.ts`: a queued object remembers whether it was first
reached from a pattern or a soft mask group (or from what they reach),
and every stream written in that case is charged under the side caps,
forms and Type 3 glyphs included. New case in the pattern test: a
tiling pattern whose cell draws a form of 5 MiB decoded is `too_complex`
(was `incremental`); red when the charge is reverted to the two roles.
The verifier's `pattern_form_bomb` probe is now `too_complex`.

### V24-5: endstream search

The 14.9 s was mostly not the comparison. When the head chunk had fewer
bytes left than the marker, `readUntil` joined it with a marker's
length of the next chunk and then consumed only 10 bytes, so a 64 KB
chunk was walked 10 bytes at a time with an allocation each step. Now
the boundary is searched in a small window and the head consumed whole
(`findAcrossBoundary`), and `findMarker` is Horspool with a shift table
and no closure. `readUntil` over 95 MB of `e`: 9.2 s before, 0.23 s
after. New test: 95 MB of `e` and 95 MB of `endstrea` repeated, each a
dropped image with an indirect `/Length`, in 64 KB chunks: 1.0 s for
both (24.3 s on the old queue, red against its 4 s bound).

### V24-6: two checks no test pinned

(a) New case in the role test: an XObject that is a dict, not a stream,
which only the shape check refuses; red with `acceptsShape` returning
true for every role. (b) New `files-routes.test.ts` case: a multipart
body sent 1 KB at a time through `POST /v1/files`, and the chunks the
fan-out hands the vault's seal of the original are 64 KB but the last;
red when `regroupStream` is removed from `readDocument`.

### Runs

On the fixed tree: `pnpm typecheck` exit 0; `pnpm lint` exit 0;
`pnpm test` exit 0, 47 files, 346 tests (341 before: new are the
probe, upload-refusal and split-content cases in
`stamp-incremental.test.ts`, the 95 MB search case, and the regrouping
case in `files-routes.test.ts`; the role, pattern and rewrite cases were
extended in place), 44 s; `pnpm test:concurrency` 5 of 5;
`pnpm test:e2e --trace off` (headless shell 1243) 6 of 6, including the
full prototype loop. `pnpm measure:pdf` once: create at 100 MB +4 and
+10 MB, 0.27 and 0.26 s CPU (target 64 MB and 1 s), 20 MB +6 and +1 MB,
0.28 and 0.25 s; upload and download as before (plan, Execution). No
wrangler, workerd, webhook-receiver or vite process was left running.
Probe files and render scripts were throwaway files under `/tmp/v25`.

### Left open

- The surplus count is deliberately high. A page with inline images
  counts every `Q` byte in their data, and a form or glyph anywhere in
  the skeleton adds its surplus to every page, so a file with large
  inline images or many unbalanced forms can go to the rewrite (and
  over 15 MB be refused) although no viewer would misplace the stamp.
  None of the 15 real-shaped files is affected.
- PDFium and poppler are not in `pnpm test` (no npm build of either);
  their results above come from the throwaway scripts.
- The full rewrite holds the pushed states at 24 and refuses nothing
  for it, so a rewrite page that pops more than 24 states it did not
  push can still lose the stamp in pdf.js.
- Optional content inside the caller's own form is still evaluated with
  no `/OCProperties` (each viewer's defaults), as before this change.
