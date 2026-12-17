# Verification 01: Plan 0003 Marketing site

| Field | Value |
|---|---|
| Plan | `docs/plans/0003-marketing-site/plan.md` |
| Commits | `0c1fd3a..afcebd1` (HEAD; 7 commits) |
| Verifier | Claude (Sonnet 5.5) |
| Date | 2026-12-17 |
| Verdict | FINDINGS (0 blocker, 0 major, 5 minor) |

Run on HEAD: `pnpm typecheck` clean; `pnpm lint` exit 0; `pnpm test` 437 tests, with two PDF timing tests (`src/files/files-routes.test.ts` memory caps, `src/pdf-worker/check-stamp-order.test.ts` stamp probe) failing under full-suite CPU load and passing alone, unrelated to this plan. I reran `pnpm exec vitest run src/site src/env src/billing` (4 files, 26 tests, pass) and `pnpm site:build` (builds 12 pages to `dist-site-preview/`, 179 copy keys await approval).

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass, with minors | `write-site.test.ts`, `list-site-pages.test.ts`, `site-worker.test.ts` exist and match the plan as amended (R3-2 fixture docs, R3-1 dropped docs inline-script test). See V1-2 and V1-3. |
| 2 | Security and privacy controls implemented | Pass | See "Headers and negotiation" below. |
| 3 | Migration, rollback, generator changes | Pass | No data model change. `TEST_PRICE_LINES` now derives from `LIST_PRICES`, so seed generators stay in step. |
| 4 | Non-lint conventions | Pass, with minors | Copy boundary holds for prose (V1-1). Rule 6 closed union `PriceLineCode` in place (R4-4). |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | Three fontsource devDependencies are named in the plan. Cloudflare Worker is the planned processor. No file under `docs/process/`, `docs/architecture/`, `docs/compliance/`, `AGENTS.md` or `CLAUDE.md` changed, so no `Approved-by:` is needed. The edit to `docs-site/.vitepress/config.mts` is plan-listed (R4-2, decision 4). |
| 6 | Deviations listed | Pass, with minor | Build entry, tie-to-Markdown, rate-limit rule location, hero on legal pages, `listCopyKeys` and CI step are listed. See V1-4. |
| 7 | `Plan:` trailers present | Pass | All 7 commits in `0c1fd3a^..HEAD` end with `Plan: docs/plans/0003-marketing-site/plan.md`. |

### Headers and negotiation (`src/site/site-worker.ts`, `site-headers.ts`)

- Every response from `serveSite` (HTML, Markdown, 404, and the 429 from the default export) goes through `buildSiteHeaders`: CSP, HSTS `max-age=31536000; includeSubDomains` (matches the API), nosniff, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, `Permissions-Policy` denying camera, microphone, geolocation and payment, and `Vary: Accept`.
- Marketing CSP: `default-src 'self'; script-src 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. Docs CSP is the R3-1 text plus `object-src 'none'`. Both match the plan.
- Negotiation: Markdown only when `text/markdown` is named with q above zero and at least the best HTML q; `*/*`, browser Accept and `q` ranked HTML get HTML. Ties go to Markdown, which is a listed Deviation. Twin path refuses `.md`, `..`, `%2f` and `%5c`. `%2e%2e` is normalised by `URL` before the check, so it does not reach a twin outside the site.
- `Link: <twin>; rel="alternate"; type="text/markdown"` is set on successful HTML only. Markdown content type is forced on twins. The rate limit returns 429 with `Retry-After`, and `RL_SITE_CONNECTION` is in `RATE_LIMIT_RULES` and `workers/site/wrangler.jsonc` (600 per 60 s), checked by `worker-config.test.ts`.
- `run_worker_first` excludes assets, fonts, brand, docs assets, favicons and icons; `site-public/_headers` gives those nosniff and HSTS. `observability.enabled` is false.
- Tests would catch: Markdown not returned, HTML not returned for four Accept values, any of Vary, HSTS, nosniff, frame, referrer or CSP missing on Markdown, HTML and 404, docs CSP missing, odd paths getting a twin, 404 status lost, 429 lost. They would not catch a change to `Permissions-Policy`, `object-src`, or the `_headers` file (V1-3).

### Prices (`/pricing/` in `dist-site-preview/pricing.md`) against `prices.md`

All match: $0.50 a page; $2.00 minimum; unbranded +$1.00; attestation +$5.00; outbound mail with return envelope +$3.00; hold $2.00 first year and $1.50 each further year; release $8.00 plus USPS postage at cost. Enterprise lines match, including "Cost-effective multi-page documents", and are named, not priced. Worked examples ($2.00, $2.00, $5.00, $6.00) equal `priceRequest` over `selectPricesInEffect` (tested). Rows carry `effectiveFrom` and upcoming prices render with a date (R4-1).

### Copy boundary (`src/copy/copy-drafts.json`, `COPY_SITE_`)

80 `COPY_SITE_` keys are `[Placeholder: ...]`: every `*_HEADING` that heads a hero, every `*_LEAD`, `*_BODY`, `*_DESCRIPTION`, `*_CARD`, `*_NOTE`, the `NOT_IDENTITY` pair and the `CALL` pair. The 99 filled keys are nav, action, footer, table header, unit, product and add-on name, tool name, enterprise option and page-title labels. No filled key is a sentence of persuasive prose. Judgement items are in V1-1.

## Findings

### V1-1: A few filled keys sit near the copy boundary

- Severity: minor
- Finding: Three groups are filled drafts that arguably belong on Rafael's side of "the model must not write marketing prose". (a) `COPY_SITE_HOME_TITLE` "paperfulpost: wet signature API" is the home `<title>` and works as a positioning line. (b) Section headings `COPY_SITE_STEPS_HEADING` "How it works", `COPY_SITE_CHECKPOINTS_TITLE` "Human checkpoints for agents" (a use-case name and h1 source via nav), and the agents headings are labels in form but headline-like in function. (c) `COPY_SITE_SECURITY_FACT_*` and `COPY_SITE_AGENTS_FACT_*` are one-sentence claims on the Security page. Two of them, "deleted 90 days after the outcome" and "append-only custody chain", appear in plan 0001 design text only; I found no code or docs in `src` or `docs-site` that states the 90-day clock, so the site publishes a claim not yet backed by an implementation.
- Evidence: `src/copy/copy-drafts.json` lines for the keys above; `grep` for "90 days" finds only the key itself and plan 0001 ASR text.
- Fix: Ask Rafael to confirm the boundary for (a) and (b), or convert them to placeholders. For (c), mark the security facts as pending his or counsel's approval, which the production gate already forces, and do not deploy before the 90-day deletion exists or the line is removed.

### V1-2: Two plan-stated test assertions are only partly covered

- Severity: minor
- Finding: R3-6 says a test asserts a preview build leaves the production directory untouched; `write-site.test.ts` checks only that a refused production build writes nothing. R4-1 says a test asserts a future row "renders as upcoming"; `list-site-pages.test.ts` checks `selectPricesInEffect` and `selectUpcomingPrices` but not that the pricing page shows the dated upcoming price.
- Evidence: the two test files above; plan Revision 3 R3-6 and Revision 5 R4-1.
- Fix: Add one assertion each (preview writes to `outDirectory` only; a page built with a future row contains the date), or amend the plan to say the selector test is the alarm.

### V1-3: Some header controls have no alarm

- Severity: minor
- Finding: `Permissions-Policy`, `object-src 'none'` in both CSPs, `site-public/_headers`, and the `run_worker_first` globs are not asserted anywhere. Removing them would not fail a test. The plan listed "any of CSP, HSTS, nosniff, frame and referrer headers" only, so this is within plan; the controls are R2-8 and R4-7.
- Evidence: `src/site/site-worker.test.ts` `expectSecurityHeaders`.
- Fix: Optional. Assert `object-src 'none'` and `Permissions-Policy` in `expectSecurityHeaders`.

### V1-4: Plan body and amendments still disagree, and token actuals are empty

- Severity: minor
- Finding: ASR round 4 R4-3 (fold the amendments into the body) and R4-6 (re-estimate unit 6) were not applied: the body still says "metaChunk: true", `src/site/build-site-main.ts`, `{ code, cents, per }` and a 0.65M total, with the amendments overriding. The Deviations list also omits that `eslint.config.mjs` and `knip.json` were edited (ignore entries for the new output directories and fontsource dependencies) and that `.gitignore` lacks `tmp/site-build/` (covered by the existing `tmp/` rule, so harmless). The `Token actuals` section is empty, which AGENTS.md rule 9 requires before Done.
- Evidence: `docs/plans/0003-marketing-site/plan.md`, sections Approach, Work units, Deviations, Token actuals; asr-04 R4-3 and R4-6.
- Fix: Add the config edits to Deviations, record token actuals, and fold or label the amendments when the plan is closed. Plan files are not policy, so no `Approved-by:` is needed.

### V1-5: Unrelated flaky timing tests under full-suite load

- Severity: minor
- Finding: `src/files/files-routes.test.ts` (memory caps) and `src/pdf-worker/check-stamp-order.test.ts` (stamp probe) fail under CPU load and pass alone. Not caused by this plan and not in its diff.
- Evidence: caller's full-suite run; neither file is touched in `0c1fd3a^..HEAD`.
- Fix: Out of scope for 0003. File a concern in `docs/concerns/` if it recurs in CI.

## Result

Verdict FINDINGS: 0 blocker, 0 major, 5 minor. No blocker or major remains, so no new round is required; the minors may be listed in the plan's Deviations and left, except that V1-1 (copy boundary and the unbacked 90-day claim) should be put to Rafael before the production gate is cleared.
