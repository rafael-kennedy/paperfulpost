# ASR 02: Plan 0003 paperfulpost marketing site

| Field | Value |
|---|---|
| Plan | `docs/plans/0003-marketing-site/plan.md` at commit `0045fbb` |
| Reviewer | Antagonist reviewer agent, Opus 5.5, fresh context |
| Date | 2026-12-17 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Rebuttal accepted in part | One computation now: `priceRequest` over `LIST_PRICES`, and the "decision 2" citation is gone. But the new citation ("the pricing doc's Decisions table") names a document that is in neither the repo nor the project files, and `priceRequest` cannot compute most of the lines the page lists. New evidence, raised as R2-3 and R2-4. |
| R1-2 | Resolved | `run_worker_first` as page globs, "one Worker invocation per page view", `RL_SITE` at 600 a minute per IP, $10 usage notification received by Rafael who decides on a WAF rule. Minor follow-up in R2-9. |
| R1-3 | Resolved | `Vary: Accept` on HTML, Markdown and 404; q-value rule stated; tests listed for `*/*`, browser Accept and `text/html;q=1, text/markdown;q=0.5`. |
| R1-4 | Resolved, with a new defect | Own `buildSiteHeaders`, `same-origin` as the API, no inline styles, separate docs CSP, header tests on all three response kinds. The docs CSP rests on a false premise about VitePress; raised as R2-1. |
| R1-5 | Resolved | Runbook added; docs move is open decision 4 and a Deviation against 0002; `/docs/llms.txt` stays owned by `build-docs.ts`. |
| R1-6 | Resolved | Brand files committed to `site-public/`. |
| R1-7 | Resolved | Units 1 and 4 on Opus with named risks; 2, 3, 5 on Sonnet; ASR on Opus. |
| R1-8 | Resolved, with a new defect | Worker tests, `priceRequest` equality test and production gate test added. The gate can be bypassed; raised as R2-2. |
| R1-9 | Resolved in part | Files and names table, `SITE_ORIGIN`, `COPY_SITE_*`, static SSR entry, AGENTS.md change offered to Rafael. The new file layout breaks rules 12 and 31 and Knip is still not addressed; raised as R2-5. |

## Findings

### R2-1: The docs CSP will block VitePress's inline metadata script, so `/docs` will not hydrate

- Severity: major
- Category: correctness
- Finding: The plan gives `/docs/*` `script-src 'self'` and claims `appearance: false` leaves the built docs with no inline script. That is not true of the installed VitePress. Unless `metaChunk` is set, VitePress writes an inline `<script>window.__VP_HASH_MAP__=...;window.__VP_SITE_DATA__=...</script>` into every page. Under `script-src 'self'` the browser blocks it, the client bundle starts without site data, and navigation, sidebar and search break, or the implementer loosens the CSP with `'unsafe-inline'`. The tests would not catch it. `write-site.test.ts` checks for `<script>` only "in a marketing page". The Worker test checks only that `/docs/*` gets the docs CSP *header*, not that built docs pages comply. So "Both CSPs are checked against the built pages in tests" has no test behind it in the Tests section.
- Evidence: Plan Approach: "`/docs/*` gets `script-src 'self'` because VitePress hydrates; its config sets `appearance: false` so it has no inline script." `node_modules/vitepress/dist/node/chunk-D3CUZ4fa.js`, `generateMetadataScript`: `if (!config.metaChunk) { return { html: \`<script>${metadataContent}<\/script>\`, inHead: false }; }` where `metadataContent` is `window.__VP_HASH_MAP__=JSON.parse(...)`. `docs-site/.vitepress/config.mts` sets neither `appearance` nor `metaChunk` today. Some theme components bind `:style` (for example `VPLocalNavOutlineDropdown.vue`), which `style-src 'self'` also blocks if rendered as attributes.
- Suggested fix: Set `metaChunk: true` (moves the metadata to an external module) as well as `appearance: false` in the docs config. Add to `write-site.test.ts` an alarm on any `<script>` without `src` (other than JSON-LD) or any `style=` in any HTML file under `dist-site/docs/`, so the test checks the docs CSP against the built pages. That means the test builds or reads `dist-docs/`; say which.

### R2-2: The production copy gate is easy to bypass, so placeholder Terms and Privacy can be deployed

- Severity: major
- Category: compliance
- Finding: Goal 7 makes `pnpm site:build --production` fail while drafts are rendered. The plan says this makes the approval step "impossible to skip". It does not. The non-production `pnpm site:build` writes the same `dist-site/`, and `wrangler deploy -c workers/site/wrangler.jsonc` deploys whatever is in that directory. The plan's own build is the bypass: run without the flag, then deploy, and placeholder copy goes live, including `[Placeholder: ...]` Terms and Privacy pages. Conventions rule 32 says production renders only approved strings. The Compliance impact section relies on goal 7 for exactly this case.
- Evidence: Non-goals: "goal 7 makes it impossible to skip." Approach: "`pnpm site:build` runs `docs:build`, that Vite build ... writes `index.html` ..." into `dist-site/`. Runbook step 3: "`pnpm site:build --production`, then `pnpm exec wrangler deploy -c workers/site/wrangler.jsonc`". Compliance impact: "Terms and privacy pages are placeholders and must have his or counsel's text before deploy, which goal 7 enforces."
- Suggested fix: Make the preview build write somewhere the Worker config does not point (for example `tmp/site-preview/`), so only a passing `--production` build ever writes `dist-site/`. Or set `build.command` in `workers/site/wrangler.jsonc` to the production build so `wrangler deploy` always runs the gate. Add one test assertion that a non-production build does not write the deploy directory, or that the wrangler config's build command contains `--production`.

### R2-3: `priceRequest` cannot compute most of the lines the pricing page publishes, and the old test list stays beside the new one

- Severity: major
- Category: correctness
- Finding: Goal 2 lists nine priced lines and says "Worked examples are computed by billing's `priceRequest` over that list". `priceRequest` knows only `pages`, `minimum` and `unbranded`. It ignores every other key, by design, because it is also the live charge path. So any worked example that includes attestation, outbound mail, hold or release must be added up in site code, which is the duplicate pricing logic R1-1 asked to remove. Or `priceRequest` has to change, and that would start charging API callers for those lines at create as soon as they reach `price_list`. The plan does not say which. It also gives no shape for lines that are not a flat cent amount: "hold $2.00 the first year and $1.50 each further year" and "release $8.00 plus postage at cost" do not fit the `ReadonlyMap<string, number>` that `priceRequest` takes. Separately, `TEST_PRICE_LINES` in `generate-price-line.ts` keeps the same three numbers under a "TEST VALUES until decision 12" comment. That leaves two hand-typed lists that can drift, and the comment contradicts the plan's claim that decision 12 is set.
- Evidence: `src/billing/billing-contract.ts`: "Lines missing from the price list (postage, attestation and hold until decision 12 and plan C) are not charged." `priceRequest(list, options: { pageCount, branding })` reads only `list.get('pages')`, `'minimum'`, `'unbranded'`. `src/billing/generate-price-line.ts`: "TEST VALUES until decision 12 sets the list." Plan Tests: only "2 pages is $2.00, 6 pages is $3.00".
- Suggested fix: State that worked examples use only page count and branding (the lines `priceRequest` prices), and that other lines appear as table rows read straight from `LIST_PRICES` with no arithmetic. Give `LIST_PRICES` a typed shape that can hold the two-tier hold and the "plus postage at cost" release without arithmetic on the site. Have `generate-price-line.ts` take its rows from `LIST_PRICES` (rule 5 spirit: one list) and fix its comment. Make no change to `priceRequest` in this plan.

### R2-4: The published prices have no recorded decision in the repo

- Severity: major
- Category: compliance
- Finding: Every number on the public pricing page now rests on "the pricing doc's Decisions table". No such document exists in the repo or under the project files. Plan 0001 still lists decision 12 as `blocking` with "Prices: Rafael sets them". The plan's rebuttal concedes "the repo had not recorded it" and treats `LIST_PRICES` as the record. A code constant is not a decision record. A verifier cannot check the nine numbers, or "cost-effective multi-page documents" (added "on 2026-12-17"), against anything. That falls short of CC8 change-management evidence and of the checklist's instruction to cite the source. Other decisions in this repo record Rafael's words with channel and timestamp, for example decision 16: "decided (Rafael, chat, 2026-12-15 19:53 UTC: ...)".
- Evidence: Plan Executive summary: "Prices come from the list Rafael set on 2026-12-15 (the pricing doc's Decisions table, which is plan 0001's decision 12)". Rebuttals: "the repo had not recorded it. Revision 2 records it in `LIST_PRICES`". `docs/plans/0001-paperfulpost/plan.md` decision 12 row: "blocking (new processor; prices are Rafael's)". `grep -rl "ink attestation\|1\.50"` over `docs/` and `/mnt/project-files/` finds only this plan.
- Suggested fix: Quote Rafael's price decision verbatim in this plan's Request or Open decisions, with source and UTC timestamp, line by line, and do the same for the 2026-12-17 enterprise line. Note in Deviations that this answers the price half of plan 0001's decision 12, while the Stripe half stays blocking. If the source cannot be quoted, make the price numbers a blocking open decision that gates the pricing page.

### R2-5: The new file layout breaks rules 12 and 31, and Knip is not handled

- Severity: major
- Category: conventions
- Finding: (1) `src/site/build-site-main.tsx` is a `.tsx` file, so dependency-cruiser's `browser-never-reaches-server` rule treats it as browser code. It must make value imports of `writeSite` (`site-contract.ts`), `listSitePages` and Node `fs` code, none of which is browser code or `-shared.ts`. `pnpm lint` will fail, or the implementer will add an exception the plan has not justified. (2) `writeSite` sits in `site-contract.ts`, but the only callers named are the entry and the test, both inside `src/site/`. Rule 12: "A function lives in the contract if and only if another feature calls it." (3) The new entry and `vite.site.config.ts` are not in `knip.json`'s entries (`src/**/*-worker.ts` covers only the Worker). Knip fails CI on unused files, and the plan does not say how they are reached. R1-9 raised Knip; the revision does not mention it.
- Evidence: `.dependency-cruiser.cjs` rule `browser-never-reaches-server`: `from: { path: ['\\.tsx$', ...] }`, `to.pathNot` allows only `.tsx`, `-browser.ts`, `src/ui`, `src/web`, `-shared.ts`, copy drafts and `app-error.ts`. Plan Files and names: "`src/site/site-contract.ts` | `writeSite`", "`src/site/build-site-main.tsx` | none (entry)". `knip.json` entries list.
- Suggested fix: Make the entry `build-site-main.ts` and render with `createElement(SitePageView, ...)` so only `site-page.tsx` is browser code. Name the module that holds `writeSite` after it (`write-site.ts`, matching the test name `write-site.test.ts`), and drop `site-contract.ts` unless another feature calls into `src/site`. Add the entry and config to `knip.json`.

### R2-6: The go-live runbook skips the processor approval Cloudflare still needs

- Severity: major
- Category: compliance
- Finding: When deployed, the site sends every visitor's IP to Cloudflare, and the plan classifies that IP as personal data. `docs/compliance/processors.md` is empty, and plan 0001 decision 14 (Cloudflare as processor) is still `blocking`. The plan says "this plan adds no processor", which is true only because Cloudflare is assumed. Its Runbook, the go-live path, has no step requiring decision 14 to be approved and the row added before `wrangler deploy`. Checklist section 3: "any third party that receives personal data is in `docs/compliance/processors.md`. A new processor is a blocking open decision for Rafael."
- Evidence: Plan Security and privacy: "Visitor IP (rate limit key) | personal, transient". "Cloudflare is already the planned processor for every Worker (decisions 14 and 15 of plan 0006 govern its entry in `processors.md`); this plan adds no processor." `processors.md`: "Starts empty." Plan 0001 decision 14: "blocking (processor approvals) ... Gates: Real data in any unit". Runbook steps 1 to 4 do not mention it.
- Suggested fix: Add a Runbook step before deploy: "Decision 14 approved and Cloudflare's row in `processors.md`". List decision 14 under Open decisions as blocking go-live, not build.

### R2-7: The marketing-page script check contradicts the JSON-LD goal

- Severity: minor
- Category: testing
- Finding: The write-site test alarms on "any `<script>` ... in a marketing page". Goal 5 puts JSON-LD (`<script type="application/ld+json">`) on pages, and the same test inspects "a `<` inside JSON-LD". As written, the test fails on every page with JSON-LD, or the implementer narrows it ad hoc.
- Evidence: Tests: "any `<script>` or `style=` in a marketing page (the CSP would block it); a `<` inside JSON-LD". Goal 5: "JSON-LD (`Organization`, and `Product` with `Offer`s on pricing ...)".
- Suggested fix: Alarm on any `<script>` whose `type` is not `application/ld+json`, and on any JSON-LD block that has a `src`.

### R2-8: Site headers are weaker than the API's and absent on assets the Worker skips

- Severity: minor
- Category: security
- Finding: The marketing CSP omits `base-uri 'none'` and `form-action`, which do not fall back to `default-src`, and `Permissions-Policy`. The API sets all three. Files served without the Worker (`.md` twins requested by path, `llms.txt`, `robots.txt`, `404.html` for asset misses) get no `nosniff` or HSTS. The content is static and trusted today, so the risk is low.
- Evidence: Plan CSP: "`default-src 'self'; script-src 'none'; style-src 'self'; frame-ancestors 'none'`". `src/server/http-security.ts`: "`base-uri 'none'`", "`form-action 'self'`", `Permissions-Policy`.
- Suggested fix: Add `base-uri 'none'; form-action 'none'` and the API's `Permissions-Policy`. Ship a static-assets `_headers` file in `site-public/` with `X-Content-Type-Options: nosniff` and HSTS for non-Worker paths.

### R2-9: Rate limit binding and usage alert depend on details the plan leaves out

- Severity: minor
- Category: cost
- Finding: The API Worker's config notes that "Bindings are not inherited by environments". If the site config follows the API pattern with `env.production`, `RL_SITE` must be repeated there, and the plan does not say what the Worker does when the binding is missing (fail open or closed). Runbook step 4 points to "the parking-pages runbook, step 5". No such runbook is in the repo or the project files (only preview images), so the cost alert's setup instructions cannot be followed from this plan.
- Evidence: `workers/api/wrangler.jsonc` header comment. Runbook: "Usage notification as in the parking-pages runbook, step 5."
- Suggested fix: State the deploy environment and that `RL_SITE` is declared in it. Make a missing binding fail closed (500) and add it to the Worker test. Inline the notification steps (where in the dashboard, threshold, recipient).

### R2-10: Small naming departures

- Severity: minor
- Category: conventions
- Finding: `site-page.tsx` exports `SitePageView`, not a name matching the file (rules 1 and 30). The cause is a clash with the `SitePage` type. `LIST_PRICES` goes in `billing-shared.ts`, which rule 31 reserves for runtime values that browser and server both need. No browser code reads it; `site-page.tsx` gets rows from `listSitePages`.
- Evidence: Files and names table.
- Suggested fix: Rename the file `site-page-view.tsx`, or rename the type to `SitePageData`. Put `LIST_PRICES` in a server-side billing file, such as `list-prices.ts` read through `billing-contract.ts`, unless browser code will need it.

### R2-11: Accept negotiation for `/docs/*` is unspecified

- Severity: minor
- Category: correctness
- Finding: Docs pages already have `.md` twins (`build-docs.ts`). The site Worker runs first on `/docs/*` for the CSP. The plan does not say whether `Accept: text/markdown` on `/docs/quickstart` returns the twin, though goal 4 frames negotiation as covering every page.
- Evidence: Goal 4; `scripts/build-docs.ts`: "page gets a .md twin and llms.txt lists them".
- Suggested fix: State yes or no, and add one Worker test case for a docs path.

## Compliance checklist coverage

- Section 1 (classification): Applies trivially. All rendered data is `public`; visitor IP is classified. Covered.
- Section 2 (security): Applies. All routes public, stated. Headers mostly covered; docs CSP broken (R2-1), minor gaps (R2-8). Rate limiting covered; binding details (R2-9). Fonts named as devDependencies with no install scripts. Injection: JSON-LD escaping stated. Covered except as noted.
- Section 3 (privacy): Applies lightly (visitor IP at Cloudflare). Purpose and retention stated. Processor approval is not gated at go-live (R2-6).
- Section 4 (HR and employment law): Does not apply to the plan's data. Accessibility: axe pass in verification, adequate for static pages. Pricing transparency is covered once R2-3 and R2-4 are fixed.
- Section 5 (SOC2 evidence): CC8 weak for the price decision (R2-4). CC7: usage alert named, instructions missing (R2-9). Tests on headers present.
- Section 6 (AI-specific): Does not apply. No LLM call; agent files expose only public content.

## Out of scope

- Whether the pricing page should show lines for features plan A does not yet charge (attestation, outbound mail, hold, release) before those features are live. That is Rafael's product call at go-live.
- A WAF or bot rule on the apex origin, already left to Rafael on the usage alert.
- Moving docs to the apex (decision 4) goes beyond the request ("a list of pages of products and pricing"). It is properly an open decision with a Deviation against 0002, so it is not a finding.

## Verdict rationale

Revision 2 fixes most of round 1: Worker cost, Vary, header ownership, runbook, brand files and tiers. But the docs CSP will break VitePress as configured (R2-1), the copy gate that keeps placeholder legal pages off production can be bypassed (R2-2), the price mechanics and the price decision record do not hold up (R2-3, R2-4), the file layout fails existing lint rules (R2-5), and go-live skips the pending Cloudflare processor approval (R2-6). Six majors and no blockers, so changes are required; each has a small, concrete fix.
