# Verification 19: Plan 0002 paperfulpost exec A (vault and stamp fixes)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `44f7f94`, `8d63c3f`, merge `d7c9eaa` (`claude/fix-stamp-vault`, PR 7) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | PASS (0 blockers, 0 majors, 2 minors) |

Scope, as briefed: `git diff origin/main -- src/vault src/pdf-worker
src/test-utils` only. 44f7f94 rewrites the seal and open transforms in
`src/vault/vault-crypto.ts` to run in linear time on one large piece;
8d63c3f adds a guard test for stamp placement on pages with unbalanced
`q` and `Q`, and `rawOperators` in `src/test-utils/make-documents.ts`.
The vault change was checked as security-critical code. Not a re-audit
of the rest of the branch.

Runs on d7c9eaa (worktree, clean tree): `pnpm typecheck` exit 0;
`pnpm lint` exit 0 (ESLint, dependency-cruiser, codes, em-dash, copy,
glossary and Knip pass); `pnpm test` 38 files, 271 tests pass.

## Vault probe

A throwaway test in `src/vault/` (removed after, with a copy of the
`origin/main` `vault-crypto.ts` beside it) drove `createSealTransform`
and `createOpenTransform` directly through a writer, so the piece sizes
reached the transforms exactly:

- Format equivalence. Documents of 0, 1, 5, 64 KB - 1, 64 KB, 64 KB + 1,
  128 KB, 128 KB + 3 and 320 KB + 777 bytes, in pieces of 1, 3, 4, 5,
  4,093, 64 KB - 1, 64 KB, 64 KB + 1, 128 KB and 640 KB bytes. For every
  pair, the new and old seal give the same total length and the same
  record lengths; old open reads new output; new open reads old output
  at the same piece size and as one whole piece. Empty input seals to
  one empty final record in both. The associated data is unchanged by
  reading (`chunkAAD`, untouched by the diff) and by the new reference
  encoder test (`vault.test.ts:157`).
- Caller buffer reuse. Each piece was written from one shared buffer,
  which was overwritten after each `write()` resolved, on both seal and
  open, including pieces that end exactly on record ends (so the
  reader is empty on push). All round trips are exact. The seal copies
  into its own 64 KB buffer before returning, and `encryptBytes` copies
  again synchronously; the reader's `push` always copies
  (`vault-crypto.ts:170`, with the old `left.length === 0` shortcut in
  `concatBytes` removed at line 101), so a held record (a `subarray` at
  line 178) never views caller memory.
- Rejection. 18 tampered inputs, each opened in pieces of 1, 2, 7,
  4,096, 64 KB, 64 KB + 4 bytes and whole: empty input, header only,
  partial header, wrong header version, reordered, dropped middle,
  dropped final, truncated by one byte, trailing 1 byte, trailing 4 zero
  bytes, trailing partial length-prefixed record, trailing final record
  of another object, trailing duplicate of its own final record, a middle
  record spliced from another object of the same request and key, a
  final record spliced likewise, a zero-length record, length
  0xFFFFFFFF, and a length one byte over the maximum. Every one fails
  with `ERR_VAULT_OPEN_FAILED` in the new code, as in the old.
- Time, 24 MB as one piece: seal 86 ms and open 83 ms, against 1,601 ms
  and 1,334 ms for the old code. Linear, as the commit says.

Memory, by reading. Seal holds one fixed 64 KB buffer plus the caller's
piece. Open copies each push (unread partial record plus the piece), and
records are views into that copy, so the held record keeps the previous
push's copy alive until the next record is found. For a large single
piece the peak is about the piece, its copy, and the previous copy:
bounded by the input pieces, never by the document. The old code also
copied each push whole, so this is not a regression; noted only because
the brief asked for one chunk plus the piece.

## Mutations

Each applied to `src/vault/vault-crypto.ts` alone, run against
`src/vault/vault.test.ts` and the probe, then reverted (`git status`
clean afterwards).

| # | Mutation | `vault.test.ts` | Probe |
|---|---|---|---|
| M1 | Restore `if (left.length === 0) return right;` in `concatBytes` | survives | fails (open with a reused buffer fails closed with `ERR_VAULT_OPEN_FAILED`, never wrong bytes) |
| M2 | `leftover` returns 0 once the header is checked (line 182) | survives | fails: trailing bytes after the final record open as the document |
| M3 | Seal a full buffer as soon as it fills, not when more bytes follow | fails | fails |
| M4 | Length read at `byteOffset` without `position` | fails | fails |
| M5 | Final record sealed from the whole 64 KB buffer, not `filled` bytes | fails | fails |
| M6 | `push` keeps consumed bytes (`concatBytes(buffer, chunk)`) | fails | fails |
| M7 | Kind and object ID swapped in `chunkAAD` | fails (reference format test) | fails |

Stamp mutations, each reverted:

| # | Mutation of `src/pdf-worker/stamp-pdf.ts` | New test (`stamp-pdf.test.ts:96`) |
|---|---|---|
| S1 | Caller content decoded and drawn inline, no `q`/`Q` around it | fails: pages 3 and 4 put the counter at `3 0 0 3 369 116` instead of `6 0 0 6 538 31` |
| S2 | Caller content inline but kept inside the stamper's outer `q ... cm ... Q` | fails on the "surplus" page (`Q Q Q`); the "unclosed" page (`q q`) passes, since the outer `Q` restores the one extra state the frame matrix needs |

So the test would fail if the stamper inlined caller content, with or
without its own wrapper. The assertion pins pdfjs's placement of the
page counter, which is the viewer behaviour that matters; the `6 0 0 6
5dd [23]d` pattern also stops all three pages agreeing on a wrong
place.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | Whole-piece round trips and the reference format test catch M3 to M7. Gaps in V19-1 and V19-2. |
| 2 | Security and privacy controls implemented | Pass | Format, associated data and every rejection are unchanged (probe above). No aliasing. Test data is synthetic. |
| 3 | Migration, rollback, generator changes | N/A | No data model change; stored format unchanged, so old documents open. |
| 4 | Non-lint conventions | Pass | Comments say why; no em-dashes. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | `unpdf` was already a dependency. No policy file touched. |
| 6 | Deviations listed | N/A | No behaviour change to record. |
| 7 | `Plan:` trailers present | Pass | 44f7f94, 8d63c3f and d7c9eaa carry `Plan: docs/plans/0002-paperfulpost-exec-a/plan.md`. |

## Findings

### V19-1: No test pins rejection of trailing bytes after the final record

- Severity: minor
- Finding: the rewrite changed `leftover` (`src/vault/vault-crypto.ts:182`),
  which is the only thing that rejects bytes after the final record. M2
  (return 0 once the header is checked) passes `vault.test.ts`; the
  tamper test (`src/vault/vault.test.ts:195`) has no trailing-bytes case.
  The code is correct today (probe above); the gap predates this commit
  but the line it protects is the one rewritten.
- Fix: add `trailing: join([sealed, new Uint8Array([0])])` and a
  trailing partial record (`join([sealed, new Uint8Array([0, 0, 0, 40])])`)
  to the `tampered` map.

### V19-2: The no-aliasing property is stated but not tested

- Severity: minor
- Finding: the reader comment (`src/vault/vault-crypto.ts:153-154`) says a
  held record never shares memory with a caller's piece, and that holds
  only because `concatBytes` always copies. M1 (restore the old
  empty-left shortcut) passes `vault.test.ts`, because `streamOf`
  (`src/vault/vault.test.ts:16`) enqueues fresh slices. The failure mode
  under M1 is closed (AES-GCM rejects the changed record), so this is
  robustness, not a hole.
- Fix: one test that writes a sealed document through a writer from one
  buffer it overwrites after each `write()`, in pieces ending on record
  ends, and expects the plaintext back.

Observation, not a finding: the stamp test's "unclosed" page only
alarms if the stamper drops its own outer `q`/`Q` (S2 above). The
"surplus" page covers the inline design either way, so the test as a
whole does its job.

## Verdict

PASS. The vault rewrite keeps the stored format and associated data
byte for byte, rejects every tampered input the old code rejected at
every piece size from 1 byte to whole, does not alias caller memory, and
is linear (24 MB in about 85 ms each way, from about 1.5 s). The stamp
test fails when the stamper inlines caller content. V19-1 and V19-2 are
test gaps that do not block the merge.

## Response

- **V19-1:** fixed. The tamper test now covers a trailing byte and a
  repeated final record after the final record. Making `leftover` return 0
  fails it.
- **V19-2:** fixed. A new test opens a document from views of one shared
  buffer that is overwritten before each piece. Restoring the early return
  in `concatBytes` fails it.
