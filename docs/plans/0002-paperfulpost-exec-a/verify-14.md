# Verification 14: Plan 0002 paperfulpost exec A (unit 3, round 2)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `32c35ed..7fb390d` (`claude/unit-3-stamping`, PR 5) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS (0 blockers, 1 major, 1 minor) |

Scope, as briefed: confirm V13-1 to V13-6 by re-running their attacks,
and review 7fb390d for new problems (link ID scheme and migration 0004,
the files Worker's CORS allowance, the signer page's in-memory download
and its CSP, the `Paperful-Signer-Link` header, the dev script order).
Live probes ran against `pnpm dev` with curl-style `fetch` calls as an
unauthenticated client and as another origin; the copier was probed in
process through the pdf Worker's contract client.

Runs on `7fb390d`: `pnpm typecheck` exit 0; `pnpm lint` exit 0 (ESLint,
dependency-cruiser 207 modules and 915 dependencies, codes, em-dashes,
copy 24 keys, glossary, Knip); `pnpm test` 30 files and 234 tests pass;
`pnpm test:concurrency` 3 files and 3 tests pass; `pnpm test:e2e --trace
off` with `PLAYWRIGHT_CHROMIUM_PATH` set to the 1243 headless shell,
5 of 5 pass on the first run from a cold stack.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass, with a gap | The hostile fixture now hides objects in page and nested form resources and asserts none survive; the revocation table checks `/d/` on every transition; the 24-hour test rotates at 23 hours; a new e2e covers the failed download. No test covers a legitimate PDF whose resource or glyph names collide with the hostile-key check (V14-1). |
| 2 | Security and privacy controls implemented | Pass | V13-1 to V13-4 hold under probe (below). CORS on the files Worker is `Access-Control-Allow-Origin: APP_ORIGIN` on `/d/*` only, fixed, with no `Allow-Credentials`, methods or exposed headers; `/p/`, `/` and other paths carry none. The page fetches with `credentials: 'omit'` and `no-referrer`. `connect-src` is `'self'` plus the files origin on `GET /signer/{link ID}` only; every other response keeps `'self'`. |
| 3 | Migration, rollback, generator changes | Pass | `0004_signer_link_id` adds the column, unique index and widened deleted-data check; the down file restores the old check and is rolled back and reapplied in `apply-database.test.ts`. Generator, scenario and seed output changed in the same commit. Classified `restricted`; excluded from the `pfp_app` column grant, and `database-catalog.test.ts` asserts no request role can select it. Cleared by cancel and `delete_data`. Functions are dropped and recreated on every apply, so no stale one-argument `signer_resolve` or two-argument `files_resolve_download` survives. |
| 4 | Non-lint conventions | Pass | Copy keys, colocated tests, comments cite the findings, no em-dashes. Seed names are plainly invented. |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | No new dependency or binding. `APP_ORIGIN` is a plain var on `pfp-files`, production value pinned by `worker-config.test.ts`. No policy file changed. |
| 6 | Deviations listed | Pass | Copier, link ID, download generation and CORS, the A4 window and seed names are recorded. The copier text says a dict naming an action or file is dropped whole; it does not say that a name map is judged the same way (V14-1). |
| 7 | `Plan:` trailers present | Pass | 7fb390d carries `Plan: docs/plans/0002-paperfulpost-exec-a/plan.md`. |

### Prior findings re-checked

- **V13-1, fixed.** The fixture's hostile items now sit inside an XObject,
  nested form, font, descriptor, font file, ExtGState, soft mask, tint
  function and properties; the test passes and asserts every marker is
  gone and the drawing resources are kept. I found no way to carry an
  action or file spec through the allowlist: an action needs `/S`, which
  drops its dict whole, and string values under allowed keys are inert.
  The fix introduced V14-1.
- **V13-2, fixed.** Live: mint `/d/`, rotate, old `/d/` answers 404.
  The route test's door table covers every transition.
- **V13-3, fixed.** Live: `signer_url` path is a 22-character link ID;
  `GET /signer/{request ID}` is 404 with `frame-ancestors 'none'` and
  `connect-src 'self'`; after rotation the old link ID shows `'none'`.
  Old token with new link ID, new token with old link ID, bearer without
  or with a wrong or doubled link header, and the link header alone are
  all 404; only the matching pair is 200. In frame mode the cookie is
  never used, so the cookie's link HMAC not being compared to the page
  path opens nothing.
- **V13-4, fixed.** `app_request_links_live` and `rotateSignerLinks` both
  count test mode from `created_at`; the new route test rotates at 23 hours
  and is refused at 24 hours and 1 second.
- **V13-5, fixed.** Names such as "Example Holdings" and "Ëxample
  Ünterwäld" resemble no real company.
- **V13-6, fixed.** E2E passed 5 of 5 on a cold start; the new test shows
  the error placeholder and keeps the page on a 500 from `/d/`. See V14-2
  for a startup edge in `run-dev.mjs`.

## Findings

### V14-1: The hostile-object check runs on name maps, so a resource or glyph named `/F`, `/S`, `/JS`, `/URI`, `/FS`, `/EF` or `/UF` drops the whole map and the signer sees a page without it

- Severity: major
- Finding: `copyDict` calls `isHostileObject(dict)` on every dict,
  including the name maps (`/Font`, `/XObject`, `/ExtGState`,
  `/ColorSpace`, `/Pattern`, `/Shading`, `/Properties`, `/CharProcs`,
  `/Colorants`, `/FD`). In a name map the keys are resource or glyph
  names, not dict keys, so a font named `/F` or `/JS`, an image named
  `/S`, or a Type 3 font with glyphs named `F` or `S` (common: those are
  the letter glyph names) makes the map look like a file spec or an
  action, and the whole map becomes `null`. The stamped page then draws
  without those fonts, images or glyphs, silently. This is the document
  the signer reads and signs, and the plan says an unbranded page prints
  as the caller made it.
- Evidence: a probe (in a temporary file, removed) built a one-page PDF
  whose content is `BT /{name} 12 Tf ... Tj ET` with a Helvetica font at
  `/Font << /{name} ... >>` and stamped it through `createPDFApp`. The
  stamped form's `/Font` map: name `F1` kept `['/F1']`; names `F`, `S`
  and `JS` gave `undefined` (the map dropped). By reading,
  `/CharProcs << /S ... /F ... >>` takes the same path. No test has a
  benign resource with such a name, so the suite passes.
- Fix: in `copyDict`, apply `isHostileObject` and `accept` only when
  `schema.entries === null` (a name map's values are still checked one by
  one through `entries`). Add a case to `stamp-pdf.test.ts` with fonts or
  XObjects named `/F`, `/S`, `/JS`, `/URI` and a Type 3 font with `/S` and
  `/F` glyphs, and assert the maps and their entries survive. Check that
  the case fails on 7fb390d.

### V14-2: `run-dev.mjs` starts the next session even after stopping

- Severity: minor
- Finding: `waitFor` returns early once `stopping` is set (a session
  exited or Ctrl-C), but the files session and the intake session are
  then started unconditionally; only Vite is guarded. A child spawned
  after `stopAll` ran is never killed, so `pnpm dev` keeps running with
  the files session holding 8789, and Playwright waits out its timeout.
- Evidence: `scripts/run-dev.mjs`, the `start(spawn(... files, vault ...))`
  and `start(spawn(... intake-dev ...))` lines follow `await waitFor(...)`
  with no `if (!stopping)`.
- Fix: guard each `start` with `if (!stopping)`, or return from the
  sequence once `waitFor` reports a stop.

## Mutations

None new; the round 1 mutations are reported as rerun in the Response
to verify-13. The copier probe above stands in for one. The working tree
was restored and is clean apart from this report; the dev stack started
for the live probes was stopped.

## Response

Both findings fixed in the commit that adds this Response, on
`claude/unit-3-stamping`. The copier Deviation (unit 3) now says how name
maps are judged. Runs on that commit: `pnpm typecheck` exit 0; `pnpm
lint` exit 0; `pnpm test` 30 files and 235 tests pass; `pnpm
test:concurrency` 3 files and 3 tests pass; `pnpm test:e2e --trace off`
with the 1243 headless shell, 5 of 5 pass.

- V14-1, fixed as proposed. `copyDict` runs `isHostileObject` and
  `accept` only when the schema's `entries` is null; a name map is
  copied entry by entry, and each value is still judged through its own
  schema. New `makeCollidingNamesPDF` builds a page drawing with
  Helvetica fonts named `/F`, `/S`, `/JS`, `/URI`, `/FS`, `/EF` and `/UF`,
  form XObjects named `/F` and `/S`, and a Type 3 font `/T3` whose
  `/CharProcs` glyphs are `/S` and `/F`. The new `stamp-pdf.test.ts` case
  asserts every font, both XObjects and both glyph procedures survive.
  Proof: with `embed-original-page.ts` from 7fb390d it fails (the
  `/Font` map is gone: "Expected instance of PDFDict, but got instance
  of undefined"); with the fix it passes. Since the allowlist alone
  already stopped every object in the hostile fixture, that test passed
  with `isHostileObject` forced to false. The fixture now adds two
  objects only the hostile check catches: a soft mask whose allowed `/S`
  is `/JavaScript` with a `/JS` string, and a file spec sitting in a
  `/Font` map, whose `/Type /Filespec` is an allowed font key
  (`/Filespec` added to the asserted absent parts). Mutation: with
  `isHostileObject` returning false, the hostile test fails on
  `/JavaScript`. Reverted.
- V14-2, fixed as proposed. In `scripts/run-dev.mjs` every session start
  and every wait after it is guarded by `if (!stopping)`, Vite and the
  intake session included. All starts are synchronous with the check, so
  once `stopAll` has run no child is spawned, and every child that was
  spawned is in `children`, which `stopAll` signals.
