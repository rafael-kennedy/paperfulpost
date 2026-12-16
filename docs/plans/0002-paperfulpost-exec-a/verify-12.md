# Verification 12: Plan 0002 paperfulpost exec A (unit 2b, round 7)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `d4e6fd1..cf2038c` (this round reviews `cf2038c`, the fixes for verify-11 and its Response) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | PASS (0 blockers, 0 majors, 3 minors) |

Scope, as briefed, narrow: confirm V11-1 to V11-5 against the diff of
`cf2038c`, try answers that pass `checkFieldsAnswer` but would stamp or
charge wrongly, check the 0.02 rectangle tolerance, the egress disabling
and the dependency-cruiser rules, and look for new problems in that diff
only. Parser gaps inside the pdf Worker were not hunted.

Runs on `cf2038c`: `pnpm typecheck` exit 0, `pnpm lint` exit 0 (ESLint,
dependency-cruiser 173 modules and 794 dependencies, codes, em-dashes,
glossary, Knip), `pnpm test` 28 files and 212 tests pass,
`pnpm test:concurrency` 3 files and 3 tests pass.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | "pdf Worker failure" now has seven forms; "pdf Worker answers" has the hash and size case and 14 field cases plus an untouched control; `pdf-worker.test.ts` is a real alarm for the egress import. |
| 2 | Security and privacy controls implemented | Pass, with minors | V11-1 to V11-5 fixed. The appended field's place and kind (V12-1) and the presence of each requested anchor (V12-2) are not checked; the egress rule misses `nodejs_compat` socket modules (V12-3). |
| 3 | Migration, rollback, generator changes | Pass | None in this commit. |
| 4 | Non-lint conventions | Pass | |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | No new dependency, no policy file changed. |
| 6 | Deviations listed | Pass | "PDF analysis in its own Worker" records the trust rules, the 0.02 tolerance, the new rules and tests, and the egress caveat. |
| 7 | `Plan:` trailers present | Pass | `cf2038c` carries it. |

## V11-1 to V11-5 confirmed

- V11-1: `inspectedPDFSchema` carries only `pageCount`; `describePDF` in
  `src/files/files-contract.ts` hashes and measures the bytes the API
  seals, for `preparePDF` and `preparePDFWithFields`. `StoredFile` takes
  `PDFFacts`, so the stored row comes from the API's values. The test
  rewrites both and checks the true values are stored.
- V11-2: schema bounds (coordinates 0 to 14,400, sizes above 0, label
  100, anchor text 200) and `checkFieldsAnswer` are as the Response
  says. An appended field not first is refused by `matchesAnchorOrTag`;
  rect order, count, page, kind, label and anchor text are enforced.
  Charges: `priceRequest` uses only the page count and branding, so no
  field answer changes a charge; the page count of a new file remains
  the one trusted value, as the plan states, and for an attached file it
  is compared with the stored count.
- 0.02 tolerance: safe. The API schema gives `x, y >= 0` and
  `width, height >= 1`; `checkRect` refuses `x + width` or `y + height`
  past the page by more than 0.01, so `fitToPage` moves or shrinks each
  key by at most 0.01, and rounding adds at most 0.005: at most 0.015
  per key on a valid request. A probe through `createPDFWorkerClient`
  with a stub fetcher accepted a rect 0.02 off and refused one 0.03 off.
  A hostile answer can shift a rectangle by 0.02 points, which is
  harmless.
- V11-3: the two rules match their intent (from `src/` outside
  `src/pdf-worker/`, test-utils and tests; to the parser packages or any
  `src/pdf-worker/` module but the contract; the contract itself bound
  the same way). The contract imports only zod, errors, `files-shared`
  and logging. Lint passes on the tree.
- V11-4: the oversized, malformed and unknown-code entries are present
  and run for an upload and a create.
- V11-5: `disable-egress.ts` is the first import of `pdf-worker.ts`, so
  it evaluates before `create-pdf-app` and the parsers; the API never
  loads it (the new rule forbids it). The plan entry now states the
  egress caveat. See V12-3 for a gap in the claim.

## Findings

### V12-1: The appended field's rectangle and kind are not checked, though the API can know them

- Severity: minor
- Finding: `isAppendedAlone` checks only that the field is alone, on
  `pageCount + 1`, with no label or anchor text. Its `x`, `y`, `width`,
  `height` and `kind` pass on schema bounds. The pdf Worker always
  returns the constant `APPENDED_FIELD` (72, 576, 288, 72) with kind
  `sign`, so the API can check this one without parsing. A probe answer
  with an appended field of kind `date` at (14000, 14000, 400, 400) was
  accepted; unit 3 would stamp a date box off the appended page.
- Evidence: `src/pdf-worker/pdf-worker-contract.ts` `isAppendedAlone`;
  `src/pdf-worker/resolve-signature-fields.ts` lines 24 and 184.
- Fix: move `APPENDED_FIELD` into `pdf-worker-contract.ts` (the pdf
  Worker may import the contract) and require the appended field to
  equal it exactly with kind `sign`; add one interceptor case.

### V12-2: A requested anchor's fields can be dropped from the answer

- Severity: minor
- Finding: each `anchor` field must match some requested anchor, but no
  rule requires each requested anchor to appear at least once, though
  the pdf Worker itself refuses with `signature_field_not_found` when one
  is missing. A probe requesting anchors `Signature:` and `Date:` with an
  answer holding only a `Signature:` field was accepted, so the caller's
  date field would silently not exist. (Anchor positions and the number
  of occurrences cannot be checked without parsing; that is inherent and
  not a finding.)
- Evidence: `checkFieldsAnswer` and `matchesAnchorOrTag` in
  `src/pdf-worker/pdf-worker-contract.ts`.
- Fix: in `checkFieldsAnswer`, require every requested anchor to be
  matched by at least one `anchor` field (same text, kind and label);
  add one interceptor case ("anchor left out").

### V12-3: The egress rule names only `cloudflare:sockets`, but the pdf Worker runs with `nodejs_compat`

- Severity: minor
- Finding: the plan and `disable-egress.ts` say `cloudflare:sockets` is
  "the only source of `connect`". `workers/pdf/wrangler.jsonc` sets
  `nodejs_compat`, under which `node:net`, `node:tls`, `node:http` and
  `node:https` also open outbound connections in a Worker, and do not go
  through `globalThis.fetch`. Nothing in `src/pdf-worker/` imports them
  today, and the plan calls this defence in depth, so it is minor, but
  the stated claim is wrong and the rule does not cover the same door.
- Evidence: `.dependency-cruiser.cjs` rule `pdf-worker-sends-nothing`;
  `src/pdf-worker/disable-egress.ts` header; plan Deviations,
  "Isolation, and what it does not give"; `workers/pdf/wrangler.jsonc`.
- Fix: widen the rule's `to.path` to
  `^(cloudflare:sockets|(node:)?(net|tls|http|https|http2|dgram))$` and
  correct the sentence in the plan and the file header; or drop
  `nodejs_compat` from the pdf Worker if nothing there needs it.
