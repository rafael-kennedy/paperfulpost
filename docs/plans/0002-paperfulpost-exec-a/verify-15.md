# Verification 15: Plan 0002 paperfulpost exec A (unit 3, round 3)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `7fb390d..1fa9fd6` (`claude/unit-3-stamping`, PR 5) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS (0 blockers, 1 major, 0 minors) |

Scope, as briefed: confirm V14-1 and V14-2 against the diff of 1fa9fd6
only, try hostile shapes the name-map change might now let through, and
look for new problems in that diff.

Runs on 1fa9fd6: `pnpm typecheck` clean; `pnpm lint` clean (em-dash,
codes, copy and Knip checks pass); `pnpm test` 30 files, 235 tests pass;
`pnpm test:concurrency` 3 pass; `pnpm test:e2e --trace off` 5 pass (with
`PLAYWRIGHT_CHROMIUM_PATH` set).

Probe: a throwaway script outside the repo (`/tmp/v15probe/probe.mts`, run
with `pnpm exec tsx`) builds a one-page PDF with the given `/Resources`,
runs `embedOriginalPage` and searches the saved output. Results:

| # | Shape | Result |
|---|---|---|
| A | Font named `/JS` whose value is a JavaScript action dict | Name kept, action dropped (value is null) |
| B | Font named `/URI` whose value is a direct URI action | Name kept, action dropped |
| C | `/Font` map that is itself `<< /S /JavaScript /JS (synthetic-script) >>` | Survives whole |
| D | `/XObject` map that is itself `<< /S /URI /URI (https://tracker.example/) >>` | Survives whole |
| E | Type 3 `/CharProcs` that is itself `<< /S /Launch /F (synthetic-launch.exe) >>` | Survives whole |
| F | `/Font` map `<< /Type /Filespec /F (synthetic-launch.exe) >>` | Survives whole |
| G | `/Font` as an array holding a JavaScript action dict | Survives whole |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass, with a gap | The new colliding-names test covers fonts, XObjects and Type 3 glyphs named `/F`, `/S`, `/JS`, `/URI`, `/FS`, `/EF`, `/UF`, and the two new hostile fixture objects are sound. No test puts an action or file spec where a name map goes (V15-1). |
| 2 | Security and privacy controls implemented | Fail | V14-1 is fixed for legitimate names and for hostile values inside a map (probes A, B), but a hostile dict placed as the name map itself, or an array of them, is now copied with its plain values (V15-1). V14-2 is fixed: every start in `run-dev.mjs` is guarded by `!stopping`, and `waitFor` returns early once stopping. |
| 3 | Migration, rollback, generator changes | N/A | No data model change in 1fa9fd6. |
| 4 | Non-lint conventions | Pass | |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | Only plan, verify report, script, source and test files change. |
| 6 | Deviations listed | Pass, with a gap | The plan now says a name map's values are each judged; values that are plain names and strings are not (V15-1). |
| 7 | `Plan:` trailers present | Pass | 1fa9fd6 carries it. |

## Findings

### V15-1: A name map is now never judged, so an action or file spec placed where a name map goes reaches the signer

- Severity: major
- Finding: `copyDict` now skips `isHostileObject` for any schema with
  `entries`, and copies every entry with the entries schema. A plain value
  (name, string, number, boolean) is kept by `copyDirect` whatever the
  schema, so a dict such as `<< /S /JavaScript /JS (...) >>` given as
  `/Font`, `/XObject`, `/ExtGState`, `/ColorSpace`, `/Pattern`,
  `/Shading`, `/Properties`, `/CharProcs`, `/Colorants` or `/FD` is copied
  intact into the stamped document. An array in a name map's place is
  copied element by element with the name-map schema, so its dicts pass
  the same way. On 7fb390d all of these were dropped whole by the hostile
  check. No viewer runs a resource dict as an action, so this is not a
  direct trigger, but it breaks the plan's control ("a dict that names an
  action or a file specification ... is dropped whole", plan Deviations)
  and the stamp test's invariant (no `/JS`, `/URI`, `/Launch`,
  `/Filespec` or hostile string in the output), and lets an external URL
  and a launch path ride into a signed document.
- Evidence: probe rows C to G above; `src/pdf-worker/embed-original-page.ts`
  line 40 (the `schema.entries === null &&` guard) and lines 53 to 60 (`copyDirect`
  returning any plain value, and copying arrays with the same schema).
- Fix: in a name map, keep only entries whose value is a reference, dict,
  stream or array (each still judged by its entries schema), and drop
  direct plain values; the one exception is a name value in the color
  space map, limited to `/DeviceGray`, `/DeviceRGB`, `/DeviceCMYK` and
  `/Pattern`. Have `copyDirect` return null for an array met under a
  name-map schema. Add shapes C and G (and one of D to F) to the hostile
  fixture so the stamp test fails on 1fa9fd6, and correct the plan's
  Deviations sentence to say plain values in a name map are dropped.

## Prior findings

- V14-1: fixed for its stated cases (legitimate names survive; hostile
  values under colliding names are dropped, probes A and B), but the fix
  introduced V15-1.
- V14-2: fixed.

## Response

V15-1 fixed in the commit that adds this Response, on
`claude/unit-3-stamping`. The copier Deviation (unit 3) now says what a
name map's values may be. Runs on that commit: `pnpm typecheck` exit 0;
`pnpm lint` exit 0; `pnpm test` 30 files and 235 tests pass; `pnpm
test:concurrency` 3 files and 3 tests pass; `pnpm test:e2e --trace off`
with the 1243 headless shell, 5 of 5 pass. The probe at
`/tmp/v15probe/probe.mts` now reports every row, A to G, stripped.

- V15-1, fixed as proposed, with the brief's tighter rule. A name map is
  copied by its own `copyNameMap`: its keys are never judged, and each
  value must resolve to a dict or a stream, copied through the entries
  schema (so `isHostileObject` and `accept` judge it), or, in the
  `/ColorSpace` map, an array or one of `/DeviceGray`, `/DeviceRGB`,
  `/DeviceCMYK` and `/Pattern` (`/Colorants` takes arrays only). A plain
  name, string, number, boolean, or an array outside a color space map,
  is dropped with its key, and so is a value the entries schema turns to
  null, so an action given as the map itself leaves an empty map and a
  font named `/JS` holding an action leaves no `/JS` key. Under a
  name-map schema, `copyDirect` returns null for anything but a dict,
  arrays included. Beyond the proposal: a stream is copied only under a
  schema that reads stream bytes (one that allows `/Length`), so a
  script stream placed where a font goes no longer carries its text.
- Tests. The hostile fixture adds six forms whose resources hold: `/Font`
  as `<< /S /JavaScript /JS (...) >>`; `/Font` as an array of such a dict
  and a tracker URL string; `/XObject` as a URI action; a Type 3 font
  whose `/CharProcs` is a `/Launch` action; `/Font` as `/Type /Filespec`;
  and a `/Font` map with a script stream named `/JS` and a URI action
  named `/URI`. The stamp test asserts the forms survive and none of
  their hostile parts do. The colliding-names page adds color spaces
  named `/F` (`/DeviceRGB`), `/S` (`/Pattern`), `/JS` (direct Separation
  array) and `/URI` (referenced Separation array), drawn by the content,
  and the test asserts all four survive.
- Proof: with `embed-original-page.ts` and `page-resource-allowlist.ts`
  from 1fa9fd6 the hostile stamp test fails (`/JavaScript` found); with
  the fix it passes. Mutations, each restored: no value-type check in a
  name map, hostile test fails; no color space names, colliding test
  fails; no color space arrays, both fail; null entries kept, hostile
  fails; streams under any schema, hostile fails; arrays copied under a
  name-map schema, hostile fails; any name allowed in any map, hostile
  fails.
