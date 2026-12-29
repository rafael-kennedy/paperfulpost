# ASR 01: Plan 0003 paperfulpost marketing site

| Field | Value |
|---|---|
| Plan | `docs/plans/0003-marketing-site/plan.md` at working tree (uncommitted, no sha) |
| Reviewer | Antagonist reviewer agent, Sonnet 5.5, fresh context |
| Date | 2026-12-17 |
| Verdict | CHANGES REQUIRED |

## Prior findings

None. Round 1.

## Findings

### R1-1: Site prices are published as "decided" but the price list is test values, and the plan duplicates billing's price logic

- Severity: blocker
- Category: correctness
- Finding: Goal 2 says prices "match the pricing doc's decisions (decision 2: $0.50 a page, $2 minimum; add-ons; enterprise quoted)". In the repo the numbers are explicitly provisional, and a second, hand-typed price module and quote function are proposed beside the one billing already owns. Postage, attestation and hold lines are not priced at all, so the pricing page cannot be complete or honest yet. Publishing a price that excludes postage as "the price" is also a pricing-claims risk (checklist section 4 pay and pricing transparency spirit; plan's own Compliance impact says "the site states only prices and API facts").
- Evidence: `src/billing/generate-price-line.ts`: "TEST VALUES until decision 12 sets the list." `src/billing/billing-contract.ts`: "Lines missing from the price list (postage, attestation and hold until decision 12 and plan C) are not charged." Plan 0001 `api.md`: "Line amounts above are examples until decision 12 sets the list." Plan 0001 "decision 2" is v1 scope, not price (`plan.md` "v1 scope (decision 2, decided)"); the plan's citation of "decision 2" for price is wrong. Plan 0003: "`site-prices.ts` holds the decided prices in cents ... and `quoteSiteExample(pages, addOns)` computes worked examples." `priceRequest(list, {pageCount, branding})` already exists, pure, in `billing-contract.ts`.
- Suggested fix: Drop `quoteSiteExample`; call `priceRequest` from `billing-contract.ts` with a Map built from one seed list, so there is one computation (conventions rule 12, principle on one source). Make decision 12 (postage and add-on lines) an explicit open decision that gates the pricing page unit, with the recommended default "pricing page ships with prices marked placeholder until Rafael confirms". State on the page, as a placeholder key, what the price excludes. Fix the citation.

### R1-2: Worker-first on every path breaks the "free static assets" and idle/spike cost claims, and no rate limit or cap is stated

- Severity: major
- Category: cost
- Finding: The plan sets `run_worker_first` so the Worker can negotiate `Accept`. That makes every request, including fonts, CSS and images, a billable Worker invocation; static asset requests are free only when the Worker is not run first. The plan claims "Workers static assets are free; the Worker runs only on requests, inside the free tier's 100,000 a day". The account is on the paid plan (plan 0001: "the $5 Workers minimum is per account"), so the free-tier figure does not apply, and the real marginal is per-request pricing with no ceiling. This is an unauthenticated, public, crawlable surface; principles section 2 requires every unauthenticated endpoint rate limited and a stated cap or alert with a named recipient. Neither appears. A page view with N assets is N invocations, but the plan does not state the bounded number.
- Evidence: Plan: "`run_worker_first` only so `Accept: text/markdown` can be answered", "Cost impact: ... inside the free tier's 100,000 a day. Marginal: Worker invocations above the free tier at Cloudflare's published per-request rate." No rate limit, alert or recipient anywhere. Principles section 2: "Rate-limit every unauthenticated endpoint"; "Other paths may use an alert, and the plan names who receives it and what they do."
- Suggested fix: Use `run_worker_first` as an array of globs so only HTML and `.md`-eligible paths hit the Worker and assets (`/assets/*`, fonts, images) are served directly. State the invocations per page view. Name the alert (Cloudflare usage notification) and recipient, or add a rate limit binding like `RL_*` in `workers/api/wrangler.jsonc`. Correct the free-tier claim to the paid plan.

### R1-3: Content negotiation on one URL without `Vary: Accept` allows cache poisoning

- Severity: major
- Category: security
- Finding: The same path returns HTML or Markdown by `Accept`. Nothing says the Worker sets `Vary: Accept` or controls caching. A shared cache (Cloudflare's edge, an ISP or corporate proxy) can store the Markdown twin for `/pricing` and serve it to browsers, or the reverse, and an attacker can trigger it with one crafted request. Existing `securityHeaders` sets `Cache-Control` only for `/v1/`.
- Evidence: Plan Goals 4 and Approach: "`Accept: text/markdown` negotiation in the site Worker", "returns the twin when a client asks for `text/markdown`". Grep of `workers` and `src/server` shows no `Vary` header anywhere. `src/site/site-worker.test.ts` list has no cache or Vary assertion.
- Suggested fix: Require `Vary: Accept` on every negotiated response (HTML and Markdown, and 404). Specify the Accept parsing (q-values, `*/*`, `text/html, text/markdown` ordering; browsers and `*/*` get HTML) and test those cases plus `Vary`.

### R1-4: Security headers are underspecified and contradict the existing implementation; reuse crosses a feature boundary

- Severity: major
- Category: security
- Finding: The plan says every response gets "the security headers from `src/server/http-security.ts` where they apply" and separately lists `Referrer-Policy: strict-origin-when-cross-origin`. The existing module emits `same-origin`, a Hono middleware, plus a CSP with `style-src 'self'` (inline `style=` attributes and `<style>` blocks, which React static markup and JSON-LD helpers can emit, would be blocked). "Where they apply" is not a spec; a plain `fetch` Worker cannot run a Hono middleware without adopting Hono. `src/site` importing `src/server/http-security.ts` is a cross-feature internal import (conventions rule 12), and pulls zod and Hono into the site Worker bundle. The Worker also serves `/docs`, which is VitePress output (Vue, client-side hydration scripts, inline appearance script) and will break or force CSP loosening under "no script sources".
- Evidence: Plan: "CSP `default-src 'self'` with no script sources beyond self (there are no scripts), `frame-ancestors 'none'`, `Referrer-Policy: strict-origin-when-cross-origin`, HSTS" versus `http-security.ts`: `c.header('Referrer-Policy', ... ? 'no-referrer' : 'same-origin')`. `docs-site/.vitepress/config.mts` is a VitePress site (Vue). Goal 6 serves it from the same Worker with the same headers.
- Suggested fix: Extract `buildContentSecurityPolicy` use through `src/server`'s door (a contract function) or write a small site header function with its own test; pick one Referrer-Policy and explain the difference; state no inline styles or add `style-src` nonce/hash handling; state the CSP for `/docs` paths separately (VitePress needs script-src 'self' plus its inline theme script hash) and test that the built docs load under it. Add a Worker test asserting CSP, HSTS, `X-Content-Type-Options`, frame headers on HTML, Markdown and 404 responses.

### R1-5: Docs hosting conflicts with an existing recorded decision and the plan has no runbook

- Severity: major
- Category: correctness
- Finding: The plan moves docs into this Worker and says "The runbook section lists the steps" for deploy, domain and DNS. The plan has no runbook section. The docs config records a different, existing arrangement: served from R2 behind the API Worker until a domain exists, as plan B's first-deploy runbook. The plan does not reconcile this or say which one wins and where the plan B text gets updated. Also `scripts/build-docs.ts` writes `llms.txt` into `dist-docs/` with `/docs/` links, and `renderErrorsPage` rewrites a link to `/guides/conventions` (base-relative); the plan's link-resolution test is the only check, and it does not cover the `.md` twin links of docs.
- Evidence: Plan Non-goals: "Deploying, buying the domain, DNS. The runbook section lists the steps." (no such heading in the plan). `docs-site/.vitepress/config.mts`: "until decision 10 gives a domain it is served from R2 behind the API Worker, which is plan B's first-deploy runbook".
- Suggested fix: Add the runbook section (or delete the sentence), or record the plan B docs-hosting change as a Deviation against plan 0002 and have Rafael confirm. State who owns `/docs/llms.txt` after the merge and that apex `llms.txt` points to it.

### R1-6: The build depends on files outside the repository

- Severity: major
- Category: correctness
- Finding: Goal 5 sources the logo and favicon set from `/mnt/project-files/paperfulpost-brand/`. That path exists only in this agent environment. CI, a clean clone and any other developer cannot run `pnpm site:build`, which breaks the stated goal that the build produces `dist-site/` and the Tests section's integration build. The plan also does not say whether brand files are committed, nor their license or provenance.
- Evidence: Plan Goal 5: "favicon set and logo from `/mnt/project-files/paperfulpost-brand/`"; Approach: "copies brand files".
- Suggested fix: Commit the needed files under a repo path (for example `src/site/brand/`) in unit 2, list them, and have the build read the repo copy only.

### R1-7: Wrong model tier for the ASR unit, and Opus justifications that the tier rules reject

- Severity: major
- Category: estimate
- Finding: Unit 6 puts ASR rounds on Sonnet "Per model-tiers.md". model-tiers.md says the ASR reviewer is "at least the tier of the most capable author in the plan", and the plan's author is Opus with Opus units. Units 2 and 3 justify Opus with "Same session holds the design" and "Same session"; the rules say "Anything other than Sonnet needs a reason that names the specific risk or coordination need" and that the reason cannot be importance. Unit 3's work (static build script, sitemap) follows unit 1's pattern and fits Sonnet. Unit 4 is Sonnet but handles the only security-bearing code (negotiation, headers), where small mistakes are costly (R1-3, R1-4).
- Evidence: Work units table, rows 2, 3, 4, 6; `docs/process/model-tiers.md` "Reviewers and verifiers".
- Suggested fix: Set unit 6 to Opus (reviewer) or state the verifier/reviewer split; justify or downgrade units 2 and 3; put the Worker negotiation and headers (unit 4) on Opus with the risk named.

### R1-8: Tests miss the security-bearing and gate behavior, and one test restates the implementation

- Severity: major
- Category: testing
- Finding: (a) No test for headers, `Vary`, Accept parsing edge cases (`*/*`, q-values), `HEAD`, or path handling (`/foo.md` direct, trailing slash, `..`), though Worker-first code is the one dynamic surface. (b) `site-prices.test.ts` checks that "the pricing table and JSON-LD show the cents in `site-prices.ts`", but table, examples and JSON-LD all derive from that module, so the test is tautological; it would only catch drift if the table typed its own numbers. The real alarm is divergence from billing's list, which goes away if R1-1 is fixed. (c) Nothing asserts that placeholder strings are counted or that a production-mode build fails on any; the non-goal says "deploy waits on zero" but only a report exists, so a deploy of placeholder copy is possible, against rule 32 ("Production renders only strings with an approval record"). (d) axe pass is "run once in verification, not committed", fine, but the plan claims accessibility has no check that survives; acceptable only if stated as such.
- Evidence: Tests section as quoted; Non-goals: "The build reports the count of placeholder strings; deploy waits on zero."
- Suggested fix: Add Worker tests for headers, Vary, Accept cases and path edge cases. Replace the price test with one asserting the page equals `priceRequest` over the seed list. Add a `--production` build flag that exits non-zero when any placeholder remains, with one test; this is the cheap enforcement of rule 32.

### R1-9: Convention breaks that hurt grep and refactor

- Severity: major
- Category: conventions
- Finding: (1) Rule 1: "file named for its main export". `site-prices.ts` is to export `quoteSiteExample`; `site-worker.ts`, `site-pages.ts`, `render-site.tsx` need an exported name that matches. (2) Rule 12: a feature has `<feature>-contract.ts`; the plan has none, yet `scripts/build-site.ts` and `workers/site` consume `src/site` internals and `src/site` consumes `src/billing`, `src/copy`, `src/ui`. State what the contract defines. (3) Rule 6: the build "bundles `src/site/render-site.tsx` ... then calls `renderToStaticMarkup` per route". Loading the SSR bundle needs a dynamic `import()` or `ssrLoadModule` with a string path, which `no-restricted-syntax` bans in `scripts/` too (`eslint .`). Name the allowed mechanism or import the render module statically. (4) Rule 9: the routes' copy keys, error codes and any `SiteSection` kind names need constants; the plan does not say the `COPY_SITE_*` prefix is used, and `check:copy` fails on any unused draft, so it must be stated that all keys are referenced by code. (5) Rule 17: the canonical origin and SITE_ORIGIN for sitemap and canonical URLs need an env or constant in a boundary module; none is named. (6) `pnpm site:build` is a new Commands row, and `AGENTS.md` is policy (rule 10); the plan does not say Rafael approves that edit. Knip entries for the new scripts and Worker are also not mentioned.
- Evidence: Approach section as quoted; `eslint.config.mjs` and `docs/architecture/conventions.md` rules 1, 6, 9, 12, 17.
- Suggested fix: Add a short "Files and names" list to the plan with each file and its main export; add `site-contract.ts` content; state the SSR load mechanism; name the origin constant; note the AGENTS.md Commands change needs an `Approved-by:`.

### R1-10: "No personal data" is stated flatly while visitor requests are processed and logged

- Severity: minor
- Category: privacy
- Finding: Visitor IP addresses and user agents are personal data under GDPR and CCPA, and Cloudflare logs them. The existing API Worker config has `"observability": {"enabled": true}`; the plan says the site Worker "follows api Worker" but does not state the observability setting, the retention, or that Cloudflare as processor is already covered. The Security and privacy table says "None / Logged? n/a". The no-cookie-banner conclusion is probably right, but the plan should say why.
- Evidence: Plan: "The site has no forms, no cookies, no third-party scripts or fonts. The Worker reads only the request path and `Accept` header." `workers/api/wrangler.jsonc`: `"observability": { "enabled": true }`. `docs/compliance/processors.md` is empty.
- Suggested fix: State observability off (or on with head sampling and retention), that the Worker logs path and status code only, and that edge-level request logs are Cloudflare's, with a pointer to how processors.md covers Cloudflare. Mention the privacy and terms pages need Rafael's or counsel's text before deploy.

### R1-11: Fonts and dependencies are not named

- Severity: minor
- Category: security
- Finding: "Self-hosted woff2 latin subsets" of Newsreader, Source Serif 4 and Fira Mono come from somewhere: a package (new dependency) or a downloaded and subset file (a tool, and a binary in the repo with no hash). Checklist section 2 requires new dependencies be named with a reason and install scripts off. Fira Mono is also not among the tokens' families, so a token must be added; OFL license files should ship with the fonts. `@vitejs/plugin-react`, Tailwind and Vite are already present, but `renderToStaticMarkup` use and wrangler asset config for a second Worker are not listed as dependency-free.
- Evidence: Plan Approach "Fonts: Newsreader and Source Serif 4 ... and Fira Mono ... self-hosted woff2 latin subsets"; `src/ui/tokens.css` has only `--font-serif` and `--font-display`.
- Suggested fix: Name the font source, version and checksum, include the licenses, and list any new dependency with its reason or say none.

### R1-12: JSON-LD and Markdown renderers need an escaping rule

- Severity: minor
- Category: security
- Finding: JSON-LD is embedded in a `<script>` element; values come from copy keys and prices. If a future approved copy string contains `</script>` or `<!--`, it breaks out of the block. React's `dangerouslySetInnerHTML` is the usual route and the Markdown twin has the same problem with Markdown control characters. Today the inputs are trusted, so this is low, but the plan should state the escape.
- Evidence: Goal 5: "JSON-LD (`Organization`, and `Product` with `Offer` on pricing)"; no escaping stated.
- Suggested fix: Escape `<` as `\u003c` in the serialized JSON-LD and add one assertion to the build test.

### R1-13: Estimate for the design and page work looks light

- Severity: minor
- Category: estimate
- Finding: Unit 2 (120k) covers ten or eleven pages' sections, new primitives (link button, code block, data table), styles, fonts and responsive design; unit 1 plus unit 3 add the build pipeline with two Vite builds. The total of 450k sums correctly, but unit 2 omits the R1-1, R1-4 and R1-6 work and the screenshot loop. Expect 600k to 700k. Retrospective triggers at 1.5x, so a miss is detectable, but the estimate is probably short.
- Evidence: Work units table; page list in Executive summary (home, product, three use cases, agents, pricing, enterprise, security, terms, privacy is 11 pages).
- Suggested fix: Raise unit 2 or split design from primitives, and re-total.

## Compliance checklist coverage

- Section 1 (classification): Applies trivially. Plan says no data fields; copy keys are `public`. Covered.
- Section 2 (security): Applies. Authentication and authorization are not applicable (all public, stated). Browser headers are present but contradicted by the existing module (R1-4). Rate limiting and abuse not covered (R1-2). Dependencies and fonts not named (R1-11). Cache safety missing (R1-3).
- Section 3 (privacy): Applies lightly. Request logs and processor coverage not addressed (R1-10).
- Section 4 (HR and employment law): Does not apply to the plan's data. Pricing claims transparency touches R1-1; privacy and terms pages are placeholders for Rafael or counsel, adequately flagged.
- Section 5 (SOC2 evidence): Plan, ASR and verification in git covered by process. No tests on headers (CC7/CC8 evidence thin, R1-8). No monitoring or alerting for the new Worker (R1-2).
- Section 6 (AI-specific): Does not apply. The site calls no LLM. Agent discovery files expose only public content.

## Out of scope

- Whether `/llms-full.txt` should exist at all for a marketing site; goal is Rafael's.
- A signup or contact form to replace `mailto:` (the plan already lists it as an open decision).
- Copy approval storage (rule 32 approval record) remains a seam shared with plan 0002; R1-8 only asks for a cheap build-time gate.
- A Cloudflare WAF or bot rule for the public origin, which is a dashboard setting and a possible later plan.

## Verdict rationale

The plan's structure is sound and its idle cost is plausibly zero, but the pricing page is built on values the repo marks as test values and duplicates billing's price logic (R1-1), the Worker design as written breaks its own cost claim and omits cache and header safety (R1-2, R1-3, R1-4), and the build depends on a path outside the repo (R1-6). Together with the tier, test and convention problems, that is one blocker and eight majors, so changes are required.
