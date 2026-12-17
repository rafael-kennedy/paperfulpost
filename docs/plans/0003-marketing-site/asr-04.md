# ASR 04: Plan 0003 paperfulpost marketing site

| Field | Value |
|---|---|
| Plan | `docs/plans/0003-marketing-site/plan.md` at commit `a518b47` |
| Reviewer | Antagonist reviewer agent, Opus 5.5, fresh context |
| Date | 2026-12-17 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R3-1 | Resolved | Docs CSP now allows `'unsafe-inline'` for scripts and styles on `/docs/*` only, with `img-src 'self' data:`. The justification holds: the docs are built from repo sources (`docs-site/`, `openapi.json`, `docs/api/errors.md`) with no user input, and the origin has no cookies or authenticated surface to steal. Marketing pages keep `script-src 'none'` and `style-src 'self'`. The Worker test still checks that `/docs/*` gets the docs CSP. |
| R3-2 | Resolved | `writeSite` takes `docsDirectory`; the test uses a fixture. Note for the record: R3-2's premise was partly wrong. `src/devtools/docs-site.test.ts` already runs `pnpm -s docs:build` inside `pnpm test` (line 44), so CI does build `dist-docs/`. The fixture approach is still the better design because it avoids a race with that test. Residual gap in R4-5. |
| R3-3 | Resolved | `{ line, cents }`, one unique `line` per row, `minimum` as its own line, `hold_first_year` and `hold_further_year` split, `TEST_PRICE_LINES` kept to `pages`, `minimum`, `unbranded`. This matches `priceRequest` (`list.get('pages')`, `list.get('minimum')`, `list.get('unbranded')`) and the `price_list_line_from_unique` index. Dropping `per` leaves the row-unit rendering unstated (R4-4, minor). |
| R3-4 | Open | Amendment R3-4 states a rule ("a new `price_list` row plus the same edit to `LIST_PRICES` and a site rebuild") but does not put the conflict with Rafael's "change without code" to him, adds no Runbook line, and the rule cannot work with the 30 days' notice because `LIST_PRICES` has no effective date. New evidence in R4-1. |

Round 3 minors: R3-6, R3-7 and R3-8 resolved. R3-5 (body contradicts amendments) is not addressed and has grown (R4-3). R3-9 (estimate) is not addressed (R4-6).

## Findings

### R4-1: The published price and the charged price diverge for the whole notice window, and Rafael is not asked about "change without code"

- Severity: major
- Category: compliance
- Finding: Rafael's pricing doc (quoted in R3-4) says prices "live in a price_list table and change without code" and that a change takes 30 days' notice. `readPriceList` charges "the latest row in effect now" (`where effective_from <= app_now() order by line, effective_from desc`), so a noticed change is a new row with a future `effective_from`. Amendment R3-4 calls `LIST_PRICES` "the shape of `price_list`", but it is `{ line, cents }` with no effective date, so it can hold only one price per line. Under the amendment's rule ("a new `price_list` row plus the same edit to `LIST_PRICES` and a site rebuild, inside the 30 days' notice"), there are two outcomes, and both are wrong. If the site is rebuilt when the row is added, the pricing page shows the new price for up to 30 days while the API charges the old one. On a price cut, a customer is charged more than the published price. If the site is rebuilt on the effective date, nothing in the plan says who does it or what reminds them, and the site keeps showing the old price after charges change. The handoff "Plan C's seed test compares the seeded table to `LIST_PRICES`" also stops being well defined once `price_list` has history. Separately, the plan moves price changes from "without code" to "code commit plus redeploy" without recording that as a choice for Rafael. R3-4 asked for exactly that ("If Rafael wants prices to change without code, that is an open decision that gates the pricing page"). Open decisions has four rows and none is about this, and the Runbook has no price-change step. Goal 2 says "Prices come from one list", and Compliance impact rests on "listing every priced line". Neither holds across a price change.
- Evidence: Amendment R3-3: "`LIST_PRICES` is a list of `{ line, cents }` ... the shape of `price_list`". Amendment R3-4: "A price change is a new `price_list` row plus the same edit to `LIST_PRICES` and a site rebuild, inside the 30 days' notice the terms require." `src/billing/billing-contract.ts` `readPriceList`: `select distinct on (line) line, cents from price_list where effective_from <= app_now()`. `src/billing/billing-schema.ts`: `uniqueIndex('price_list_line_from_unique').on(t.line, t.effectiveFrom)`. `prices.md`: "Price changes take 30 days' notice in the terms (decision 1 of the doc)." Plan Open decisions table: rows 1 to 4, none on price changes. Plan Runbook: steps 1 to 5, none on price changes.
- Suggested fix: Give `LIST_PRICES` rows an `effectiveFrom` so it really has the shape of `price_list` (`{ line, cents, effectiveFrom }`, unique on `line` plus `effectiveFrom`). `listSitePages` renders the row in effect at build time and, where a later row exists, shows it with its date (which also serves the notice). Add a Runbook step: on each effective date, run `pnpm site:build --production` and deploy. Add a `list-site-pages` test that a future row is shown as upcoming and not as current. Add an Open decisions row: "Price changes go through a commit to `LIST_PRICES` and a site deploy, not 'without code' as the pricing doc says", kind default-proceeds, recommended default yes, gating unit 1. A simpler fix also works: drop "the same edit to `LIST_PRICES`" from the notice window and say the code edit, the row and the deploy all land on the effective date, with a named owner and a reminder. Either way the plan must name who rebuilds the site and when.

### R4-2: The docs pages write to localStorage, so "no client storage" is false

- Severity: minor
- Category: privacy
- Finding: The plan puts the VitePress docs on the same origin and says the site has no client storage, and uses that to rule out a consent banner. VitePress with the default `appearance` (the current `docs-site/.vitepress/config.mts` does not set it) calls `useDark({ storageKey: 'vitepress-theme-appearance', ... })`. VueUse's `useStorage` defaults to `writeDefaults = true`, so the first visit to any docs page writes `vitepress-theme-appearance=auto` to localStorage without any action by the visitor. The head script reads it too. A stored interface preference is often treated as exempt from consent, but the plan's statement is wrong, and a persistent write the visitor did not ask for is the weak case for that exemption.
- Evidence: Plan Non-goals: "There are no cookies and no client storage, so no consent banner is needed." Security and privacy: "The site has no forms, cookies, client storage or third-party requests." `node_modules/vitepress/dist/client/app/data.js`: `useDark({ storageKey: APPEARANCE_KEY, initialValue: ... })`. VueUse core `useStorage(...)`: `writeDefaults = true`. VitePress `resolveSiteDataHead`: `const preference = localStorage.getItem('vitepress-theme-appearance') || 'auto'`.
- Suggested fix: Set `appearance: 'force-auto'` in the docs config. VitePress then uses `usePreferredDark()` with no storage, and its head script only reads `prefers-color-scheme`. Have the write-site test, or the existing docs-site test, fail on `localStorage` in built docs HTML. Or keep the toggle and correct both sentences, stating the key and why it needs no consent.

### R4-3: Three layers of text now disagree, and the Tests section describes tests the amendments dropped

- Severity: minor
- Category: conventions
- Finding: R3-5 is unaddressed and revision 4 added a third layer. Units 2, 3 and 5 are Sonnet and will read the body first. Specific contradictions: Approach says "its config sets `metaChunk: true` so it has no inline script" and "Both CSPs are checked against the built pages in tests", but R3-1 says `metaChunk` is not needed and the docs inline-script test is dropped. Tests still lists "any inline script in a built docs page" and "(docs links checked against `docs-site` sources)", but R3-2 says the test uses a fixture and real docs links are checked only at build time. Goal 1 says "builds to `dist-site/`" against R2-2. `LIST_PRICES` has three shapes: Goal 2's prose, R2-3's `{ code, cents, per }`, and R3-3's `{ line, cents }` (four, with R4-1). Verification will check against this text.
- Evidence: Plan Approach, Tests, Goal 1, "Revision 3 amendments" and "Revision 4 amendments", each saying "These supersede the text above".
- Suggested fix: Fold both amendment blocks into the body and delete them before approval. The ASR reports and git history keep the trail.

### R4-4: No rule says how each price row gets its unit wording

- Severity: minor
- Category: correctness
- Finding: R3-3 dropped `per`, so `{ line, cents }` alone does not say whether a row reads "a page", "minimum", "per request", "first year", "each further year" or "plus postage at cost". The plan does not say where that wording comes from. If `line` is `string`, the view must look up a label by an open string key, which rule 6 forbids, and a new line would render silently with no unit.
- Evidence: Amendment R3-3: "`LIST_PRICES` is a list of `{ line, cents }` with one unique `line` per row ... Release postage at cost is a placeholder label, not a line." Conventions rule 6: "keyed lookup into it is allowed only when the key type is a closed union of literal strings."
- Suggested fix: Type `line` as a closed union (`PriceLineCode`) in `billing-shared.ts`. Map each code to its unit copy key with an exhaustive `switch` in `listSitePages`, so adding a line breaks typecheck until the site says how to show it.

### R4-5: `pnpm site:build` never runs in CI

- Severity: minor
- Category: testing
- Finding: After R3-2, the only check of marketing-to-docs links against real docs, and the only run of `vite.site.config.ts` (the SSR build, the `?inline` CSS and the font copying), is a manual `pnpm site:build`. A docs page rename that breaks a marketing link, or a broken Vite config, shows up only when Rafael tries to deploy. `docs:build` already runs inside `pnpm test` (`src/devtools/docs-site.test.ts`), so running the preview build in CI adds little.
- Evidence: Amendment R3-2: "Real docs links are checked by `writeSite` itself at build time". `.github/workflows/ci.yml`: steps `pnpm typecheck`, `pnpm lint`, `pnpm test`, with no `site:build`.
- Suggested fix: Add a CI step `pnpm site:build` (preview; it must pass while the production build fails by design). Or say in the plan that the gap is accepted, and why.

### R4-6: The ASR budget is spent and the total is stale

- Severity: minor
- Category: estimate
- Finding: Unit 6 still budgets "ASR rounds (2 expected)" at 150k. This is round 4, each on Opus reading policy, plan, prior report and code, and verification follows. R3-9 raised this and the plan did not change. The 1.5x retrospective threshold (AGENTS.md rule 9) is likely already in reach.
- Evidence: Work units row 6; Total 650k.
- Suggested fix: Re-estimate unit 6 for 4 or more rounds plus verification and update the total.

### R4-7: A second CSP and header builder with no stated reason, and HSTS left unspecified

- Severity: minor
- Category: conventions
- Finding: `src/server/http-security.ts` already exports `buildContentSecurityPolicy` and sets `Strict-Transport-Security: max-age=63072000; includeSubDomains` and `object-src 'none'`. The plan adds `buildSiteHeaders` in `src/site/site-headers.ts` with its own CSP, does not give an HSTS value, and leaves out `object-src` (it falls back to `default-src 'self'`). Rule 14 asks for a reason when diverging. Two header builders with different HSTS values on the same registrable domain are easy to let drift.
- Evidence: Plan Approach: "sets headers from `buildSiteHeaders` in `src/site/site-headers.ts`: ... HSTS". `src/server/http-security.ts`: `c.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains')`, `"object-src 'none'"`.
- Suggested fix: State the HSTS value (match the API's), add `object-src 'none'`, and say in one line why the site does not reuse `buildContentSecurityPolicy` (it is Hono-bound and cannot express `script-src 'none'`), or extend it.

## Compliance checklist coverage

- Section 1 (classification): Applies trivially. Rendered content is `public`; visitor IP is classified. Covered.
- Section 2 (security): Applies. An unauthenticated browser reaches only static public files and the negotiating Worker. Path traversal, `Vary`, 404, rate limit and headers are tested. A candidate account or a recruiter at another tenant gains nothing, because the site has no authenticated surface, no cookies and no tenant data, and the same-origin docs hold no secrets. The docs `'unsafe-inline'` is acceptable for repo-built content. Fonts are named with licences and no install scripts. HSTS value unstated (R4-7, minor).
- Section 3 (privacy): Applies lightly. Visitor IP at Cloudflare covered, processor gated at go-live. The "no client storage" statement is false for `/docs` (R4-2, minor).
- Section 4 (HR and employment law): Does not apply; the plan now says so (R3-8 resolved). Axe pass in verification is adequate for static pages.
- Section 5 (SOC2 evidence): CC8 covered by `prices.md` and the plan trail. CC7 covered by the usage alert with recipient and action. The price-change control is missing (R4-1).
- Section 6 (AI-specific): Does not apply. No LLM call; agent files expose only public content.

## Out of scope

- Cloudflare's cache ignores `Vary: Accept` for most content types. Nothing is cached today (Worker responses are not cached by default), but a later "cache everything" rule on the zone would serve Markdown to browsers. Worth a comment in `wrangler.jsonc`.
- Plan C does not exist as a file, so the R3-4 handoff lives only in this plan. Whoever writes plan C should be pointed at it.
- This is round 4. Under `asr.md` the orchestrator escalates to Rafael if this round does not approve. R4-1 is the only open major, and its fix includes a question for him, so the escalation and the fix can be the same message.

## Verdict rationale

Revision 4 resolves R3-1, R3-2 and R3-3 cleanly, and I found no security hole from any of the three attacker positions. One major remains. `LIST_PRICES` has no effective date, so the published price and the charged price diverge across every noticed change, and the move away from Rafael's "change without code" has still not been put to him (R4-1, the continuation of R3-4). The six minors are each a sentence or a config line.
