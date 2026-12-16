# Verification 16: Plan 0002 paperfulpost exec A (unit 3, round 4)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `1fa9fd6..d85aab1` (`claude/unit-3-stamping`, PR 5) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | PASS (0 blockers, 0 majors, 0 minors) |

Scope, as briefed: confirm V15-1 against the diff of d85aab1, and probe
the two places the fix went beyond the proposal: arrays kept in the
`/ColorSpace` and `/Colorants` maps, and streams copied only under a
schema that allows `/Length`. The property held to: no action, file
spec, JavaScript, URI or launch reaches the stamped PDF, while legitimate
names and color spaces survive.

Runs on d85aab1: `pnpm typecheck` exit 0; `pnpm lint` exit 0 (ESLint,
dependency-cruiser, codes, em-dash, copy, glossary and Knip checks pass);
`pnpm test` 30 files, 235 tests pass; `pnpm test:concurrency` 3 files, 3
tests pass; `pnpm test:e2e --trace off` 5 of 5 pass (with
`PLAYWRIGHT_CHROMIUM_PATH` set to the 1243 headless shell).

Probes: throwaway scripts outside the repo, run with the repo's `tsx`.
`/tmp/v15probe/probe.mts` (rows A to G of verify-15) now reports every
row stripped. `/tmp/v16probe/probe.mts` puts each shape below in a page's
`/ColorSpace` map, runs `embedOriginalPage`, then walks every object of
the output for a `/JS`, `/URI`, `/EF`, `/FS`, `/UF`, `/AA`, `/Next` key
or an `/S` or `/Type` naming an action, file spec or embedded file, and
also searches the saved bytes for the synthetic strings.
`/tmp/v16probe/streams.mts` probes the stream rule.

| # | Shape | Result |
|---|---|---|
| 1, 2 | `[/ICCBased <JavaScript action>]`, direct and by reference | `[/ICCBased null]` |
| 3 | `[/Separation /X /DeviceRGB <URI action>]` | Action becomes null |
| 4 | Separation whose tint function has `/Next` and `/Functions [<Launch action>]` | `/Next` dropped (not allowed), action in `/Functions` null |
| 5 | `[/Indexed /DeviceRGB 1 (https://tracker.example/)]` | Kept: a lookup string, inert data, no action |
| 6 | `[/Indexed /DeviceRGB 1 <stream of script text>]` | Kept as `stream << /Length >>`: lookup bytes, no key makes them script |
| 7, 8, 9 | Indexed lookup stream with `/Type /EmbeddedFile`, with `/S /JavaScript /JS`, or with external `/F` and `/FFilter` | Stream becomes null |
| 10 | Nested arrays `[[[<action>]] [ref [<Launch action>]]]` | Every action null |
| 11 | DeviceN `/Colorants` with an action value and a Separation holding a URI action | Action entry gone; Separation kept with the action null |
| 12 | DeviceN attributes whose `/Colorants` is itself an action, and `/Process /ColorSpace` an action | `/Colorants <<>>`, `/ColorSpace null` |
| 13 | `/Colorants` value `[/ICCBased <Filespec with /EF>]` | `[/ICCBased null]` |
| 14 | ICC stream with `/Alternate <action>` and `/Metadata` stream | Alternate null, Metadata dropped |
| 15 | Map values `/JavaScript`, `/URI` (names), a URL string, a number | All dropped, empty map |
| 16 | Map value a stream that is itself a JavaScript action | Dropped |
| 17 | Array element `<< /S /Alpha /URI (...) >>` | Null (hostile by `/URI`) |
| 18 | An Indexed array that contains itself | Copier terminates; action null |
| S1 to S3 | A script stream as a `/Font`, `/ExtGState` or `/Properties` map value | Dropped (no `/Length` in those schemas) |
| S4, S5 | A script stream as `/FontDescriptor`, `/SMask` or a form's `/Group` | Null |
| L1 | `[/ICCBased <stream /N 3 /Alternate /DeviceRGB /Range>]` | Survives intact |
| L2 | Referenced Separation with a type 2 function | Survives intact |
| L3 | Indexed with a hex string lookup; Indexed over ICCBased with a stream lookup | Both survive intact |
| L4 | DeviceN NChannel with a type 4 function stream, `/Colorants` Separation and `/Process` | Survives intact |
| L5 | `/DeviceGray`, `/DeviceCMYK`, `[/Pattern /DeviceRGB]`, CalRGB, Lab | All survive |
| S6 | Form and image XObjects, Type 3 `/CharProcs`, tiling pattern, type 4 shading stream, type 6 halftone and type 4 transfer function streams | All survive as streams |

No probe found an action, file spec, JavaScript, URI or launch in the
output. Every schema that legitimately takes a stream (XObject, glyph
procedures and other stream data, font file, encoding or CMap, function,
color space, halftone, pattern, shading) allows `/Length`; every schema
without it (font, font descriptor, graphics state, soft mask, group,
marked content properties, decode parameters, resources) takes only dicts
by the PDF specification, so the stream rule drops nothing legitimate.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | The hostile fixture adds six forms with actions, a file spec, an array and a script stream where name maps go; the stamp test asserts the forms survive and their hostile parts do not. The colliding-names test now covers color spaces named `/F`, `/S`, `/JS`, `/URI` as a device name, `/Pattern`, a direct and a referenced array. Both would catch a regression of V15-1 (the Response reports the mutation runs). |
| 2 | Security and privacy controls implemented | Pass | V15-1 fixed: `copyNameMap` admits only dict or stream values (or, for color spaces, arrays and the four allowed names), each judged through the entries schema; `copyDirect` returns null for anything but a dict under a name-map schema. Both beyond-brief changes hold the property (probes above). |
| 3 | Migration, rollback, generator changes | N/A | No data model change in d85aab1. |
| 4 | Non-lint conventions | Pass | Comments cite the finding; no em-dashes. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | Only `src/pdf-worker`, `src/test-utils`, the plan and verify-15 change. |
| 6 | Deviations listed | Pass | The copier Deviation (unit 3) now states what a name map's values may be, including the stream rule. |
| 7 | `Plan:` trailers present | Pass | d85aab1 carries `Plan: docs/plans/0002-paperfulpost-exec-a/plan.md`. |

## Findings

None.

Observations, not findings: an Indexed lookup string or stream keeps its
bytes whatever they say (rows 5 and 6), as it must to draw; the bytes are
color data that no key makes into a script or link. A hostile element
inside a color space array is replaced by null in place rather than
dropping the array, so a hostile color space reaches the output malformed
(for example `[/ICCBased null]`); a viewer then treats it as invalid, which
is harmless for an input that was hostile to begin with.

## Prior findings

- V15-1: fixed, confirmed against the diff of d85aab1 and by probes A to
  G of verify-15 and 1 to 18, S1 to S6 and L1 to L5 above.
