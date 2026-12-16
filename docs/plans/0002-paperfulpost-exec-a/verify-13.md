# Verification 13: Plan 0002 paperfulpost exec A (unit 3)

| Field | Value |
|---|---|
| Plan | `docs/plans/0002-paperfulpost-exec-a/plan.md` |
| Commits | `e1a63b5..32c35ed` (`claude/unit-2b-fields..claude/unit-3-stamping`, PR 5) |
| Verifier | Claude Code subagent, Claude Opus 5.5 |
| Date | 2026-12-16 |
| Verdict | FINDINGS (0 blockers, 2 majors, 4 minors) |

Scope, as briefed: the two commits against the plan's Unit 3 section,
every unit 3 test and deviation, plan 0001's "The stamped document" and
"The signer page", and api.md. The signer and files routes were probed on
the running local stack as an unauthenticated client and as a hostile
embedder (curl and Playwright), the page copier was probed with hostile
objects placed inside page resources, and two mutations were run.

Runs on `32c35ed`: `pnpm typecheck` exit 0; `pnpm lint` exit 0 (ESLint,
dependency-cruiser 206 modules and 912 dependencies, codes 53 and 39
public, em-dashes, copy 24 keys, glossary, Knip); `pnpm test` 30 files and
232 tests pass; `pnpm test:concurrency` 3 files and 3 tests pass;
`pnpm test:e2e --trace off` with
`PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium_headless_shell-1243/...`
(the expected build 1259 is not installed) failed 2 of 4 on the first run
and passed 4 of 4 on the next two, one of them from a cold stack (V13-6).

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Fail (major) | Every listed unit 3 test exists and passes, and the e2e smoke runs axe. But the hostile-PDF test cannot fail on the copier: with its key filter switched off it still passes (V13-1). The rotation case does not cover a download link minted before rotation (V13-2). |
| 2 | Security and privacy controls implemented | Fail (major) | Cookie attributes, CSRF (Origin plus JSON on both POSTs), bearer in frames, fragment cleared, `no-referrer`, `noindex`, `no-store`, frame-ancestors per request and mode, `postMessage` only to a stored claimed origin, tamper and expiry on `/d/` links, and revocation of cookie, bearer and `pdf_url` on every transition all hold under probe. Gaps: hostile objects inside page resources survive stamping (V13-1); a `/d/` link survives `signer_link` (V13-2); the request ID path is a liveness and customer oracle (V13-3); test links live 24 hours from the last rotation, not from create (V13-4). |
| 3 | Migration, rollback, generator changes | Pass | No table or column change. `signer-functions.sql` drops and recreates `signer_resolve` for its wider result and adds `signer_frame_origins` and `files_resolve_download`, both in `function-grants.json` for `pfp_public` only. |
| 4 | Non-lint conventions | Pass, with a minor | Copy keys throughout, colocated tests, no em-dashes. The seed's "Fjällräv" now renders on the signer page (V13-5). |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | New dependencies match the plan's table (`qrcode` 1.5.4, `zxing-wasm` 3.1.9, React, cva, clsx, tailwind-merge, axe, types). The files Worker, static assets and rate-limit bindings cost nothing idle. No policy file changed. |
| 6 | Deviations listed | Pass, with gaps | Twelve unit 3 deviations are listed. The download link deviation says "revocation holds within its 5 minutes", which is false for rotation (V13-2). The signer URL deviation says the origins are shown "by the framing sites anyway", which understates the leak (V13-3). The 24-hour window counted from rotation is not listed (V13-4). |
| 7 | `Plan:` trailers present | Pass | Both commits carry `Plan: docs/plans/0002-paperfulpost-exec-a/plan.md`. |

### Notes on the briefed questions

- **Stamped PDF trust boundary.** The API checks only status 200,
  `application/pdf`, the 20 MB cap and `%PDF-`. That is enough as a
  boundary: the API must not parse PDFs, the pdf Worker has no bindings
  or egress, and the output is served only as an attachment from the
  files origin with `nosniff` and a CSP. What the signer gets is still
  only as clean as the copier in the pdf Worker makes it, so that
  assurance must come from the copier and its test, which is V13-1.
- **Unbranded.** The single content stream is kept byte for byte with
  its filter. The test checks this, and no QR or logo is drawn. A page
  with several content streams is decoded and joined, so it is not
  byte-identical. This matches the copier deviation.
- **QR and watermark.** Each signer page's QR decodes to `PL`/`PT` plus
  its code, including the appended signature page. The route test maps
  the decoded codes back to `page_codes`. The test watermark is drawn
  over the form on every page, cover sheet included.
- **Token leakage.** Request logs, error lines and production invocation
  logs (off on `pfp-files`) carry no token. The locally run
  `wrangler dev` request log and local observability print the full
  `/p/{token}.pdf` URL. That is acceptable for local synthetic data, but
  plan B's runbook should confirm that Workers traces on `pfp-files`
  are off too.
- **Hostile embedder.** A page on an unstored origin is blocked by
  frame-ancestors (e2e). A stored origin claiming another origin gets no
  messages. The session cookie is `SameSite=Strict` and is never sent
  inside a cross-site frame, and the framed page never falls back to it.
  Cross-origin `POST /signer/session` and `/signer/download` get 403.

## Findings

### V13-1: The copier is a key denylist over a wholesale resource copy, and the hostile test cannot fail on it

- Severity: major
- Finding: `embed-original-page.ts` copies every entry of the page's
  `Font`, `XObject`, `ExtGState`, `ColorSpace`, `Pattern`, `Shading`,
  `Properties` and `ProcSet` resources, recursively, dropping only the
  keys named in `DROPPED_KEYS`. Anything reachable under another key
  survives into the PDF served to signers. Examples: an action dict
  (`/S /JavaScript`, `/S /Launch`, `/S /GoToR`), a URL file spec, a
  reference XObject (`/Ref`, which a reader may resolve to an external
  file), or a stream's external data keys (`/F`, `/FFilter`,
  `/FDecodeParms`). The planned test "The stamped PDF has no JavaScript,
  open action, annotation or embedded file from the hostile fixtures"
  uses `makeHostilePDF`, which puts every hostile object on the catalog
  or the page dict. The copier never visits either, so the test does not
  exercise the only path the copier copies.
- Evidence: a temporary probe (removed) added one unused form XObject to
  a page's `/XObject` resources. The form carried `/Ref` with a
  `/FS /URL` spec, an `/OC`, `/Extra << /S /JavaScript /JS (...) >>`,
  `/Launcher << /S /Launch /F (calc.exe) >>` and a `/GoToR` with the URL.
  The stamped output contained `/JavaScript`, `/Launch`, `calc.exe`,
  `tracker.example`, `/Ref`, `/GoToR` and `/URL`. No current reader
  triggers these orphan actions, but the deviation's claim "drops
  actions, annotations, attachments, forms, JavaScript and metadata" is
  not true of the output. Mutation: with
  `if (!DROPPED_KEYS.has(key))` replaced by an always-true condition,
  `stamp-pdf.test.ts` still passes 4 of 4.
- Fix: make the copy an allowlist. Per resource category, keep only the
  keys that drawing needs: font dict and descriptor keys and font file
  streams; image and form XObject keys (`Subtype`, `Width`, `Height`,
  `BitsPerComponent`, `ColorSpace`, `Decode`, `SMask`, `Mask`,
  `ImageMask`, `Interpolate`, `Filter`, `DecodeParms`, `Length`, `BBox`,
  `Matrix`, `Resources`, `Group`); ExtGState graphics keys; and so on.
  Drop any dict whose `/S` or `/Type` names an action or file spec.
  Drop `/Ref`, `/OPI`, `/Alternates` and the stream `/F`, `/FFilter` and
  `/FDecodeParms` keys. Extend `makeHostilePDF` so that each hostile item
  also sits inside page resources (a form XObject, a font and an
  ExtGState), and assert the output contains none of `/S /JavaScript`,
  `/Launch`, `/URI`, `/GoToR`, `/Ref`, `/FS /URL` or the fixture's
  strings. Check that the mutation above then fails.

### V13-2: A 5-minute download link minted before `signer_link` still downloads after it

- Severity: major
- Finding: the `/d/` payload names only the request ID, the object key
  and the expiry. `files_resolve_download` re-checks only that the
  request's links are live and that the object is still its stamped PDF.
  Rotation leaves the request `awaiting_signer` with the same object, so
  a link minted under the old token keeps working for up to 5 minutes
  after rotation. Rotation is how a caller revokes a leaked link
  (plan 0001: `signer_link` "revokes the old tokens"). The deviation
  says "re-checked at download through `files_resolve_download`, so
  revocation holds within its 5 minutes", and Unit 3 says revocation
  "takes effect on the next request". Cancel, `delete_data`, expiry and
  completion are covered. Rotation is not, and the rotation case in
  `signer-routes.test.ts` checks the cookie, bearer and `pdf_url` but
  never a `/d/` link.
- Evidence: on the local stack: create, open a session, `POST
  /signer/download` to get the `/d/` link, then `POST
  /v1/signature_requests/{id}/signer_link`. After that, the old cookie
  on `/signer/data` gets 404 and the old `pdf_url` gets 404, but the
  old `/d/` link gets 200 and the PDF.
- Fix: bind the link to the credential generation. Either sign
  `links_issued_at` (or a short HMAC of `signer_token_hmac`) into the
  payload and have `files_resolve_download` require it to match the
  row, or put a link generation counter on the row. Add the `/d/` link
  to `readDoors` in the revocation table so every transition, rotation
  included, checks it. Correct the deviation text.

### V13-3: The signer URL's request ID path makes liveness and the customer's embed origins observable without a token, and is not bound to the token

- Severity: minor
- Finding: api.md does not fix the `signer_url` shape. Plan 0001 puts
  the page at `app.paperfulpost.com/signer` and says a revoked or
  unknown link "returns the same 404". With `/signer/{request ID}`,
  anyone holding only a request ID can send `GET /signer/{id}` and read
  `frame-ancestors`. That shows whether the request is live and, for an
  account with embed origins, which customer it belongs to (its
  origins). Request IDs are not secrets: they travel in webhooks,
  caller logs, support threads, and now in every signer page load's
  path. The deviation's "the framing sites show anyway" is not
  accurate: a framing site shows its own origin, not the mapping from
  a request ID to a customer. Separately, the path ID only picks the
  frame origins and the token picks the data, and nothing checks that
  they name the same request. A token holder can open request B's
  data under request A's frame policy. In frame mode the session
  cookie is never used and is `SameSite=Strict`, so no
  cross-credential attack was found.
- Evidence: `GET /signer/sr_1Zi5XHfLAo7RNoth3VNdOY` with no token
  answers 200 with `frame-ancestors http://localhost:5173`. `GET
  /signer/sr_AAAAAAAAAAAAAAAAAAAAAA` answers 200 with `frame-ancestors
  'none'`.
- Fix: key the page path on a per-link random ID (128 bits) issued and
  rotated with the tokens and stored beside them, not on the request
  ID. `signer_frame_origins` then takes that ID, rotation kills old
  paths, and a request ID reveals nothing. Have `/signer/data` return
  the link ID and have the page refuse a mismatch. If the request ID is
  kept, record the oracle accurately in the deviation and in plan B's
  A4 precondition.

### V13-4: Test-mode links live 24 hours from the last issue, so rotation keeps a test document readable indefinitely

- Severity: minor
- Finding: decision A4 says test signer and PDF links "expire 24 hours
  after create". `app_request_links_live` counts from
  `links_issued_at`, and `issueSignerLinks` sets that to now on every
  `signer_link`, which the daily cap of 50 does not count. Rotating once
  a day keeps a test document served until `expires_at`. That reopens,
  in part, the "free document service" the 24-hour rule closes. The
  function predates unit 3, but unit 3 owns the A4 bullet.
- Evidence: `src/signer/signer-functions.sql` (`links_issued_at >
  app_now() - interval '24 hours'`), `src/requests/issue-signer-links.ts`
  (`linksIssuedAt: deps.clock.now()`), and `rotate-signer-links.ts`
  calls it.
- Fix: count the test window from `created_at`, and add a rotation step
  to the 24-hour test. Or list "24 hours from the last rotation" as a
  deviation under A4 for Rafael.

### V13-5: The seed's "Fjällräv" is one suffix away from a real brand and now renders on a public page

- Severity: minor
- Finding: `generate-account.ts` (unit 1) picks business names from a
  list that includes "Fjällräv", which reads as a truncation of
  Fjällräven, a real outdoor brand. From unit 3 it is shown as "Sent by
  Fjällräv Studios" on the signer page, in screenshots and in e2e
  traces. Rule 8 is about personal data and is not breached, but
  synthetic data should not look like a real company (the
  no-impersonation norm).
- Evidence: `/signer/data` on the seeded stack returns `"account_name":
  "Fjällräv Studios"`.
- Fix: replace it with a plainly invented non-ASCII name (for example
  "Ærøvik Studios") and keep the diacritics coverage.

### V13-6: The first e2e run failed on downloads; a failed download navigates the signer page to the files origin's JSON error

- Severity: minor
- Finding: on the first `pnpm test:e2e` the two download tests timed
  out. `pfp-files` answered 500 `ERR_INTERNAL` on `/p/` and `/d/`. A
  copy of the same Worker started minutes later served the same object
  through the same vault binding, and the next two e2e runs, one from
  a cold stack, passed 4 of 4. The likely cause is that the second
  `wrangler dev` session resolves `pfp-vault` through the dev registry
  before the first session has refreshed it, so CI may flake the
  Critical path step. Also, on that failure `startDownload` had
  navigated the top-level signer page to the files origin, which
  showed `{"error":{"code":"internal_error"}}`. That leaves the signer
  on a raw JSON page with the `/d/` link in history.
- Evidence: `/tmp` logs of the run: two `{"level":"error","code":
  "ERR_INTERNAL","path":"/d/[redacted]"}` lines. The Playwright page
  snapshot shows the JSON error.
- Fix: in `run-dev.mjs` or the Playwright `webServer` wait, poll a
  files route that goes through the vault (for example a seeded `/p/`)
  before tests start. Have the signer page fetch the link with a `HEAD`
  check first, or download through a hidden `iframe` or `download`
  attribute, so a failure shows `COPY_SIGNER_DOWNLOAD_FAILED` instead
  of leaving the page.

## Mutations

1. Copier key filter switched off (`embed-original-page.ts`):
   `stamp-pdf.test.ts` still passes 4 of 4 (V13-1). Reverted.
2. Revocation of a pre-rotation `/d/` link, run as a live probe rather
   than a code mutation: it is not revoked (V13-2).

The working tree was restored and is clean. The probe test file was
deleted.

## Response

All six findings fixed in the commit that adds this Response, on
`claude/unit-3-stamping`. Plan Deviations (unit 3) are corrected to
match. Runs on that commit: `pnpm typecheck` exit 0; `pnpm lint` exit 0;
`pnpm test` 30 files and 234 tests pass; `pnpm test:concurrency` 3 files
and 3 tests pass; `pnpm test:e2e --trace off` with the 1243 headless
shell, 5 of 5 on each of three runs from a cold stack (no `wrangler`,
`workerd` or Vite process left between runs, stale dev registry entries
left in place).

- V13-1, fixed as proposed. `page-resource-allowlist.ts` holds an
  allowlist per kind of object (resources, font, font descriptor, font
  file, encoding and CMap, CID system info, form and image XObject,
  transparency group, graphics state, soft mask, halftone, function,
  color space, pattern, shading, marked content properties, decode
  parameters), and `embed-original-page.ts` copies only listed keys, each
  with its own child schema. Unlisted keys are dropped whatever they
  hold, so `/Ref`, `/OPI`, `/Alternates`, `/OC`, `/Metadata` and a
  stream's `/F`, `/FFilter` and `/FDecodeParms` never reach the output. A
  dict whose `/Type` is an action, file spec, embedded file, annotation
  or document node, whose `/S` is anything but `Alpha`, `Luminosity` or
  `Transparency`, or that carries `/FS`, `/EF`, `/JS`, `/URI` or a
  non-stream `/F`, is dropped whole, as is an XObject that is neither a
  form nor an image. `makeHostilePDF` now also puts hostile objects in
  the page's resources: a form XObject with `/Ref` (URL file spec),
  `/OPI`, `/Alternates`, external stream keys, `/OC` and JavaScript,
  Launch and GoToR action dicts, with a nested form in its own
  `/Resources`; a font whose descriptor and font file carry an action,
  `/F` and `/Metadata`; a graphics state with `/AA` and a soft mask with
  an action; a Separation color space whose tint function carries an
  action; and properties with an action and `/Usage`. The test asserts
  none of `/JavaScript`, `/JS`, `/Launch`, `/URI`, `/GoToR`, `/Ref`,
  `/FS`, `/URL`, `/OPI`, `/Alternates`, `/FFilter`, `/FDecodeParms`,
  `/Usage`, `/Metadata`, the fixture's key names and strings, or any
  `/F` followed by a string or dict survives, and that the drawing
  resources themselves (`/Hx`, `/Hf`, `/Hg`, `/Hc`, `/Hp`) are kept.
  Mutation: with the allowlist bypassed (unknown keys copied, hostile
  check off), `stamp-pdf.test.ts` fails on `/JavaScript`. Reverted.
- V13-2, fixed as proposed, by generation. `signer_resolve` returns
  `app_signer_link_generation(r)`, a 32-hex-character SHA-256 prefix of
  `signer_token_hmac`; `POST /signer/download` signs it into the `/d/`
  payload as `g`; `files_resolve_download(request, object, generation)`
  requires it to match the row. Rotation replaces the token HMAC, so a
  pre-rotation link answers 404. `readDoors` in the revocation table now
  mints a `/d/` link before each transition and checks it after: 404
  for `signer_link`, cancel, cancel and `delete_data`, and completion;
  403 after the 24-hour step, where the link's own 5 minutes are long
  past. The `signer_link` case also checks the new links' `/d/` link
  answers 200. Mutation: with the generation condition removed from
  `files_resolve_download`, the `signer_link` case fails with
  `[404, 404, 404, 200]`. Reverted. The deviation text is corrected.
- V13-3, fixed as proposed. The signer URL is
  `{app}/signer/{link ID}#token=...`, the link ID 128 random bits
  (22 base64url characters) issued and rotated with the tokens and
  stored only as `requests.signer_link_hmac` (restricted, unique, not
  readable by `pfp_app`, cleared by cancel and `delete_data`, in the
  deleted-data check). Migration `0004_signer_link_id` with
  `drizzle/down/0004_signer_link_id.down.sql` (rolled back and reapplied
  in `apply-database.test.ts`); generator, scenario (`signerLinkID` on
  seeded requests) and `db:seed` output changed in the same commit.
  `signer_frame_origins` takes the link HMAC, so `GET /signer/{request
  ID}` is now the route 404 with `frame-ancestors 'none'`, and a rotated
  link ID shows `'none'` (both tested). `signer_resolve(token HMAC, link
  HMAC)` requires both to name the same request: the page posts the link
  ID with the token to `/signer/session` (the cookie holds both HMACs)
  and, framed, sends it in `Paperful-Signer-Link` beside the bearer. A
  token with another request's link ID, or with none, is 404 (tested at
  the routes and in `signer-functions.test.ts`). `signer_url` stays an
  opaque URL, as api.md leaves it; recorded in Deviations.
- V13-4, fixed by counting from create. `app_request_links_live` uses
  `created_at` for test mode, and `signer_link` answers
  `links_unavailable` for a test request created over 24 hours ago. New
  route test: rotate at 23 hours (new links work, `/d/` included), then
  at 24 hours and 1 second the rotated links are 404 and a further
  rotation is 409 `links_unavailable`. The database test's aged case now
  sets `created_at` 24 hours and 1 second back with `links_issued_at` at
  now. Mutation: counting from `links_issued_at` again fails both.
- V13-5, fixed. The seed's business names are plainly invented
  ("Example Holdings", "Sample & Specimen", "Placeholder-Okonkwo",
  "Ëxample Ünterwäld", "Testcase O'Mara" and so on, each followed by a
  "Test Co" kind), keeping the ampersand, hyphen, diacritics and
  apostrophe coverage. "Fjällräv" appeared nowhere else in code.
- V13-6, fixed in two parts. Startup: the cold failure persisted for
  the whole run (both tests timed out after a minute), which fits a
  files session holding a stale or late `pfp-vault` dev registry entry
  rather than a short race. The files session now runs its own copy of
  the stateless vault (`-c workers/files/wrangler.jsonc -c
  workers/vault/wrangler.jsonc`), so `VAULT` resolves inside the session
  and never through the registry. `run-dev.mjs` starts the sessions in
  order, each once the one before answers, and Vite last; Playwright
  waits on Vite's embedder page. Page: the signer page fetches the `/d/`
  link (the files Worker sends `Access-Control-Allow-Origin` for
  `APP_ORIGIN` on `/d/` answers only, and the page's CSP adds the files
  origin to `connect-src`, tested), checks 200 and `application/pdf`,
  and saves the Blob through an object URL with `download`, so it never
  navigates to the files origin. A new e2e test routes `/d/` to a 500
  JSON answer and checks the page shows `COPY_SIGNER_DOWNLOAD_FAILED`'s
  placeholder and keeps its URL and heading.

Not done: token actuals for this round were not measured (no counter
in a subagent), as for the rest of unit 3.
