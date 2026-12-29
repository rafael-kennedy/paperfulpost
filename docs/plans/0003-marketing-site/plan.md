# Plan 0003: paperfulpost marketing site

| Field | Value |
|---|---|
| Status | Done, pending Rafael's plan approval and copy (verify-01: no blockers or majors) |
| Requested by | Rafael |
| Author | Claude (Opus) |
| Date | 2026-12-17 |
| ASR rounds | See ASR history |

## Request

Rafael, 2026-12-17 13:50 UTC, project thread "Build the paperfulpost
marketing site": "We also need a marketing site. You know the kind with a
list of pages of products and pricing."

Standing constraints from the project: Rafael writes all authorial and
marketing prose. The model builds structure, layout, design, pricing tables
from decided facts, and SEO and agent-discovery plumbing. Headlines and body
copy are marked placeholders. Two choices were put to him on cards on
2026-12-17 (copy boundary, framework); this plan builds the recommended
options and records his answers under Open decisions.

## Executive summary

A conventional SaaS marketing site at `paperfulpost.com`: home, product,
three use-case pages, a page for coding agents, pricing, enterprise,
security, terms and privacy, with the existing developer docs moved under
`/docs`. Pages are React components from `src/ui/`, rendered to static HTML
at build time with no client JavaScript. Every word of prose is a copy-store
placeholder for Rafael. Prices come from the list Rafael set on 2026-12-15
(the pricing doc's Decisions table, which is plan 0001's decision 12), run
through billing's own `priceRequest`. Every page also has a Markdown twin,
listed in `/llms.txt`, and a small Cloudflare Worker returns the twin when a
client asks for `text/markdown`. Idle cost $0. Estimate 0.65M tokens.
Nothing is deployed by this plan.

## Goals

1. Every page above builds to `dist-site/` as static HTML plus a `.md` twin.
2. Prices come from one list, `LIST_PRICES` in `src/billing/billing-shared.ts`
   (new), holding every line Rafael set on 2026-12-15: $0.50 a page, $2.00
   minimum, unbranded +$1.00, ink attestation +$5.00, outbound mail +$3.00,
   hold $2.00 the first year and $1.50 each further year, release $8.00 plus
   postage at cost. Worked examples are computed by billing's `priceRequest`
   over that list. Enterprise lines are named, not priced, including
   "cost-effective multi-page documents", which Rafael added on 2026-12-17.
   The page states what a price excludes (return postage is the signer's
   stamp; release postage is at cost) as a placeholder key.
3. All prose is copy-store keys (`COPY_SITE_*`) whose drafts are
   `[Placeholder: ...]`. Under the recommended copy boundary, nav labels,
   button labels, table headers and product and add-on names are filled
   drafts; headlines and body are placeholders. Every key is referenced from
   code, so `check:copy` holds.
4. Agent discovery: `/llms.txt` (marketing pages plus a pointer to
   `/docs/llms.txt`, which stays owned by `build-docs.ts`), `/llms-full.txt`
   (every marketing twin concatenated), `<link rel="alternate"
   type="text/markdown">` on every page, a `Link` header, and
   `Accept: text/markdown` negotiation in the site Worker.
5. SEO plumbing: per-page title and description keys, canonical URLs, Open
   Graph tags, `sitemap.xml`, `robots.txt`, JSON-LD (`Organization`, and
   `Product` with `Offer`s on pricing, `<` escaped as `\u003c`), a 404
   page, and the favicon set and logo committed to `site-public/`.
6. `pnpm site:build` builds the docs too and copies them to `dist-site/docs/`,
   so one Worker serves the whole public origin.
7. `pnpm site:build` writes a preview to `dist-site-preview/`. Only
   `pnpm site:build --production` writes `dist-site/`, the directory the
   Worker config deploys, and it fails while any rendered copy key lacks an
   approval record. No approval record exists yet, so today it always fails
   and names the keys: the cheap enforcement of rule 32.

## Non-goals

- Writing any headline or body copy, or terms and privacy text (Rafael or
  counsel).
- Deploying, buying the domain, DNS. The Runbook section lists the steps.
- A blog, changelog, signup form, analytics or cookie banner. There are no
  cookies and no client storage, so no consent banner is needed.
- The copy approval store itself. It is the seam the signer page also waits
  on (plan 0002, unit 3 Deviations); goal 7 makes it impossible to skip.
- Editing `AGENTS.md`. The new command is in `package.json`; adding it to the
  Commands table is offered to Rafael, since that file is policy.

## Approach

**Layman version.** Each page is described once as a list of sections
(hero, steps, feature grid, price table, code sample, call to action). One
renderer turns that list into an HTML page, another turns it into a plain
Markdown page for AI agents. Because both come from the same description,
the two can never disagree. The build runs once, writes plain files, and a
tiny Cloudflare program serves them. It costs nothing when no one visits.

**Engineering.**

- `src/site/` is a feature folder. `site-shared.ts` holds the closed
  `SiteSection` union, `SitePage` type, `SITE_ORIGIN` and route path
  constants. `list-site-pages.ts` (build-time, not browser code) builds the
  page list, including price rows from `priceRequest` and `LIST_PRICES`.
  `site-page-view.tsx` renders a `SitePage` with an exhaustive switch over
  sections, and imports only types and `-shared` values, per rule 31.
  `render-site-markdown.ts` does the same for Markdown, so a new section type
  breaks typecheck in both.
- Build: `vite.site.config.ts` makes an SSR build of
  `src/site/build-site-main.ts` into `tmp/site-build/`; `pnpm site:build`
  runs `docs:build`, that Vite build, then `node tmp/site-build/build-site-main.js`.
  All imports are static, so rule 6 holds. Styles are imported as
  `site-styles.css?inline` (Tailwind with `src/ui/tokens.css`), hashed and
  written to `dist-site/assets/`. The entry calls `renderToStaticMarkup` per
  page, writes `index.html` and `.md` twins, `llms.txt`, `llms-full.txt`,
  `sitemap.xml`, `robots.txt`, `404.html`, copies `site-public/` and
  `dist-docs/` (to `dist-site/docs/`). `writeSite(outDir, options)` in
  `write-site.ts` is what the entry and the test call (no other feature imports `src/site`, so no contract file yet).
- Worker: `workers/site/wrangler.jsonc`, `src/site/site-worker.ts`. Static
  assets with `run_worker_first` as globs: pages only, never `/assets/*`,
  `/fonts/*`, `/docs/assets/*` or images, so a page view is one Worker
  invocation and every asset is a free static request. The Worker applies a
  rate limit binding (`RL_SITE`, 600 requests a minute per IP, like the API
  Worker's bindings), negotiates `Accept` (Markdown only when
  `text/markdown` has a q above every HTML type; `*/*` and browsers get HTML),
  and sets headers from `buildSiteHeaders` in `src/site/site-headers.ts`:
  `Vary: Accept` on every negotiated response, `Link` alternate, HSTS,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` (as the
  API), `X-Frame-Options: DENY`, and a CSP of `default-src 'self';
  script-src 'none'; style-src 'self'; frame-ancestors 'none'` on marketing
  pages. `/docs/*` gets `script-src 'self'` because VitePress hydrates; its
  config sets `metaChunk: true` so it has no inline script. Both CSPs are
  checked against the built pages in tests. No inline styles in site pages.
  Observability off; Cloudflare's own edge logs are the only request record.
- Fonts: `@fontsource-variable/newsreader`, `@fontsource-variable/source-serif-4`
  and `@fontsource/fira-mono` (devDependencies, no install scripts, OFL
  licences inside each package). The build copies their latin woff2 files to
  `dist-site/fonts/` and writes `@font-face` rules. A `--font-mono` token is
  added. No third-party requests from any page.
- Design follows the existing tokens (paper, ink, the logo's green). New
  colours go in `src/ui/tokens.css`. New primitives (link button, code block,
  data table) go in `src/ui/` per rule 26.

Rejected: Astro (second build system and page format for ten pages);
extending VitePress (Vue, breaks rule 26); hand-written HTML (no copy store,
no tokens, drifts from the app).

### Files and names

| File | Main export |
|---|---|
| `src/billing/billing-shared.ts` | `LIST_PRICES` |
| `src/site/site-shared.ts` | `SiteSection`, `SitePage`, `SITE_ORIGIN` |
| `src/site/write-site.ts` | `writeSite` |
| `src/site/list-site-pages.ts` | `listSitePages` |
| `src/site/site-page-view.tsx` | `SitePageView` |
| `src/site/render-site-markdown.ts` | `renderSiteMarkdown` |
| `src/site/site-headers.ts` | `buildSiteHeaders` |
| `src/site/site-worker.ts` | Worker default export |
| `src/site/build-site-main.ts` | none (entry) |
| `vite.site.config.ts`, `workers/site/wrangler.jsonc`, `site-public/` | config, brand files |

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Price list, section model, page list, Markdown renderer | Opus | First instance of the page-as-data pattern; later pages copy it | 100k |
| 2 | React sections, layout, `src/ui/` primitives, styles, fonts, screenshots | Sonnet | Follows unit 1's types and existing components | 200k |
| 3 | Build entry, SEO and agent files, docs merge, production gate | Sonnet | Mechanical file writing over unit 1's data | 90k |
| 4 | Site Worker, headers, negotiation, rate limit | Opus | Public surface: cache and header mistakes are costly and hard to spot | 50k |
| 5 | Tests | Sonnet | Follows testing.md | 60k |
| 6 | ASR rounds (2 expected) on Opus, verification on Sonnet | Opus / Sonnet | model-tiers.md: reviewer at the author's tier | 150k |
| | **Total** | | | **650k** |

## Data model changes

None. `LIST_PRICES` is code, the list `price_list` will be seeded from for
live mode (plan C).

## Tests

- `src/site/write-site.test.ts` (vitest, integration): writes the site to a
  temp directory once and alarms on: a page without `index.html` or `.md`
  twin; an internal `href` in any page or twin that resolves to no file
  (docs links checked against `docs-site` sources); `llms.txt` or
  `sitemap.xml` missing a page; a page with no `<title>` or canonical; any
  `<script>` other than JSON-LD, or `style=`, in a marketing page; any inline script in a built docs page; a
  `<` inside JSON-LD; the production gate not failing while drafts are
  rendered.
- `src/site/list-site-pages.test.ts`: the pricing page's worked examples
  equal `priceRequest(LIST_PRICES, ...)` and the minimum applies (2 pages
  is $2.00, 6 pages is $3.00). Alarms on the site and billing pricing
  diverging.
- `src/site/site-worker.test.ts`: with a fake `ASSETS`, alarms on:
  `Accept: text/markdown` not returning the twin as `text/markdown`;
  `*/*`, browser Accept or `text/html;q=1, text/markdown;q=0.5` not
  returning HTML; `Vary: Accept` missing on HTML, Markdown or 404; any of
  CSP, HSTS, nosniff, frame and referrer headers missing on any of the
  three; `/docs/*` not getting the docs CSP; a path with `..` or encoded
  slashes reaching a twin outside the site; a missing path not returning
  `404.html` with status 404; the rate limit not returning 429.
- Screenshots of each page at desktop and phone widths for Rafael, and an
  axe pass over every built page in verification. Axe is not committed as a
  suite; there is no interactive UI for it to regress.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Visitor IP (rate limit key) | personal, transient | Worker rate limiter | Cloudflare | Not by us; Worker observability off | Cloudflare's edge logs only |

The site has no forms, cookies, client storage or third-party requests.
Cloudflare is already the planned processor for every Worker (decisions 14
and 15 of plan 0006 govern its entry in `processors.md`); this plan adds no
processor. Headers and negotiation as in Approach, tested.

## Compliance impact

Checklist section 6 (LLM calls): none apply, no LLM is called. Section 3:
transient IP use for rate limiting only, no logs kept by us. Section 4:
pricing transparency is met by listing every priced line and what each
excludes. Prose claims are Rafael's. Terms and privacy pages are
placeholders and must have his or counsel's text before deploy, which goal
7 enforces.

## Cost impact

- Idle cost: $0. Static asset requests are free and unlimited on Workers.
- Marginal: one Worker invocation per page view (assets bypass it), at the
  paid plan's per-request rate beyond its included requests. Cap and alert:
  the `RL_SITE` rate limit, and the Cloudflare usage-based billing
  notification for Workers at $10 (already in the parking-pages runbook),
  received by Rafael, who decides whether to add a WAF rule.

## Runbook (for Rafael, when going live)

1. Register `paperfulpost.com` (decision 10). Done 2026-12-17.
2. Approve Cloudflare in `docs/compliance/processors.md` (decision 14). Done 2026-12-18.
3. Approve the copy (goal 7 then passes).
4. `pnpm site:build --production`, then `pnpm exec wrangler deploy -c
   workers/site/wrangler.jsonc`. The config carries custom domain routes
   for `paperfulpost.com` and `www.paperfulpost.com`; the zone must be on
   the Cloudflare account first.
   Superseded 2026-12-29: `pnpm deploy:production` from Rafael's machine
   deploys the site with the app (see Deviations). The zone is on
   Cloudflare (nameservers chance and wally.ns.cloudflare.com).
5. At dash.cloudflare.com select **Notifications > Add**, choose **Billing >
   Usage Based Billing**, product Workers, threshold $10, sent to Rafael.

## Revision 3 amendments (ASR round 2)

These supersede the text above where they differ.

- R2-1: VitePress `metaChunk: true`; the write-site test fails on any inline
  `<script>` in built docs pages.
- R2-2: previews go to `dist-site-preview/`; only the production build
  writes `dist-site/`, which `workers/site/wrangler.jsonc` serves.
- R2-3: `LIST_PRICES` entries are `{ code, cents, per }` with `per` one of
  `page`, `request`, `year_first`, `year_further`, `plus_postage`.
  `priceRequest` computes the pages and unbranded worked examples; add-on
  rows show list prices. `TEST_PRICE_LINES` derives from `LIST_PRICES`.
- R2-4: `prices.md` in this folder records the decided list with date and
  source. Plan 0001's decision 12 row stays as it is (it also covers Stripe,
  still open); `prices.md` records the price half.
- R2-5: the entry is `src/site/build-site-main.ts` (server code, uses
  `createElement`); `writeSite` lives in `write-site.ts`; knip entries added
  for the entry, the Worker and `vite.site.config.ts`.
- R2-6: Runbook step 2 requires decision 14 before deploy.
- R2-7: JSON-LD `<script type="application/ld+json">` is allowed; it is data,
  and `script-src 'none'` does not block it.
- R2-8: CSP adds `base-uri 'none'; form-action 'none'`; `Permissions-Policy`
  denies camera, microphone, geolocation and payment; a `_headers` file gives
  assets nosniff and HSTS.
- R2-9: `RL_SITE` is declared in the config and typed as required; the
  alert steps are inline in Runbook step 5.
- R2-10: the view is `SitePageView` in `site-page-view.tsx`. `LIST_PRICES`
  stays in `billing-shared.ts` as a runtime value build and browser code both
  need (rule 31).
- R2-11: `/docs/*` answers `Accept: text/markdown` from the twins
  `build-docs.ts` already writes.

## Revision 4 amendments (ASR round 3)

These supersede the text above, including the revision 3 amendments, where
they differ.

- R3-1: `/docs/*` CSP is `default-src 'self'; script-src 'self'
  'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;
  base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. VitePress
  always inlines two theme scripts and Shiki inlines styles. The docs are
  static files built from the repo with no user input, so inline allowance
  carries no injection path. `metaChunk` is not needed and the docs inline
  script test is dropped. Marketing pages keep `script-src 'none'` and
  `style-src 'self'`.
- R3-2: `writeSite` takes `docsDirectory` as an option. The test passes a
  small fixture docs directory it writes to its temp folder, so `pnpm test`
  needs no docs build. Real docs links are checked by `writeSite` itself at
  build time (it fails on an internal href with no file).
- R3-3: `LIST_PRICES` is a list of `{ line, cents }` with one unique `line`
  per row, the shape of `price_list`: `pages`, `minimum`, `unbranded`,
  `attestation`, `outbound_mail`, `hold_first_year`, `hold_further_year`,
  `release`. Release postage at cost is a placeholder label, not a line.
  `TEST_PRICE_LINES` stays the three lines tests seed today, read from
  `LIST_PRICES` by line name, so the unique index and 48 call sites are
  unchanged.
- R3-4: `LIST_PRICES` is the seed `price_list` gets in live mode (plan C),
  so the site and charges start from one list. A price change is a new
  `price_list` row plus the same edit to `LIST_PRICES` and a site rebuild,
  inside the 30 days' notice the terms require. Plan C's seed test compares
  the seeded table to `LIST_PRICES`; recorded here as a handoff.
- R3-6: `.gitignore` adds `dist-site/`, `dist-site-preview/` and
  `tmp/site-build/`. The write-site test asserts a preview leaves the
  production directory untouched. The Worker test covers `/docs` Markdown.
- R3-7: Runbook step 3 waits on the copy approval store (the plan 0002
  unit 3 seam); until then the production build fails by design.
- R3-8: Compliance impact cites price transparency in general consumer and
  FTC terms, not checklist section 4's pay item.

## Revision 5 amendments (ASR round 4)

These supersede earlier text where they differ.

- R4-1: each `LIST_PRICES` row is `{ line, cents, effectiveFrom }`, the
  `price_list` shape. The site shows the row in effect at build time, and a
  later row as an upcoming price with its date. Runbook: Rafael (or an agent
  he asks) rebuilds and deploys the site the day a price takes effect. A
  test asserts a future row renders as upcoming, not current. Open decision
  5 asks Rafael whether price changes going through code is acceptable.
- R4-2: docs config sets `appearance: 'force-auto'`, so VitePress writes
  nothing to the visitor's browser.
- R4-4: `line` is a closed union `PriceLineCode`; the site's unit wording is
  an exhaustive switch over it, so a new line breaks typecheck.
- R4-5: CI runs `pnpm site:build` after `pnpm test`.
- R4-6: estimate raised to 0.75M (4 ASR rounds).
- R4-7: `src/server/http-security.ts` is Hono middleware bound to API
  context variables; the site Worker is a plain fetch handler with no Hono,
  so it gets its own small builder. Both CSPs add `object-src 'none'`. HSTS
  is `max-age=31536000; includeSubDomains`, as the API sends.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| 1 | Copy boundary | default-proceeds | Facts and labels filled, prose placeholders | Labels as placeholders makes the preview hard to navigate | 2 |
| 2 | Framework | default-proceeds | React prerendered in this repo | Astro is more conventional but adds a build system | all |
| 3 | Enterprise contact | default-proceeds | `mailto:` constant in `site-shared.ts` | Swap to a form when the parking-page signup Worker lands | 2 |
| 5 | Price changes ship as a code edit plus a `price_list` row and a site rebuild | default-proceeds | Yes, with upcoming prices shown dated | Keeps one list for site and charges; a price change needs a deploy, not just a table edit | 1 |
| 4 | Docs at `paperfulpost.com/docs` from the site Worker | default-proceeds | Yes, replacing plan 0002's R2-behind-API arrangement (a Deviation against 0002) | One origin is better for search; the API Worker no longer serves docs | 3 |

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | CHANGES REQUIRED (1 blocker, 8 major, 4 minor); all addressed in revision 2 |
| 2 | [asr-02.md](asr-02.md) | CHANGES REQUIRED (0 blocker, 6 major, 5 minor); all addressed in revision 3 |
| 3 | [asr-03.md](asr-03.md) | CHANGES REQUIRED (0 blocker, 4 major, 5 minor); all addressed in revision 4 |
| 4 | [asr-04.md](asr-04.md) | CHANGES REQUIRED (0 blocker, 1 major, 6 minor); addressed in revision 5, sent to Rafael per asr.md |

### Rebuttals

- R1-1: prices are not test values. Rafael set every line on 2026-12-15 in
  the pricing doc's Decisions table, which is decision 12's answer; the repo
  had not recorded it. Revision 2 records it in `LIST_PRICES` and uses
  `priceRequest`. Citation fixed.
- R1-2: fixed with asset globs, `RL_SITE` and the named alert.

## Deviations

- The build entry is `scripts/build-site.ts`, not `src/site/build-site-main.ts`:
  scripts may write to the console, and Vite bundles it the same way.
- `Accept` ties go to Markdown (`text/markdown` named with q equal to HTML's).
  Browsers never name it, and coding agents often list it beside
  `text/html` at the same q; the stricter rule would never serve them.
- The rate limit rule is `RL_SITE_CONNECTION` in `rate-limits-contract.ts`,
  with the other connection rules, so `worker-config.test.ts` checks it.
- Terms and privacy pages use a hero section so each page has an `h1`
  (axe `page-has-heading-one`). Step numbers use `ink-green`, since
  `manila-edge` failed contrast at 14px (4.07:1).
- `listCopyKeys()` added to `copy-shared.ts` for the production gate.
- CI runs `pnpm site:build` after `pnpm test`.
- CI checkout: the repository uses SHA-256 object IDs and `actions/checkout@v4`
  failed on every branch, so no check could run. The workflow now checks out
  with plain git. Carried in this PR so its checks can run. Once checks ran,
  two earlier gates failed on existing code: gitleaks (six known non-secrets,
  now fingerprinted in `.gitleaksignore`) and `pnpm audit` (vitepress's
  vite 5, overridden to vite 6.4.6 in `pnpm-workspace.yaml`).
- Checked once, not committed: axe over all 12 pages and 404 (clean); under
  `wrangler dev` with the real Worker, every marketing and docs page loads
  with no CSP console error, fonts load, and nothing is written to
  localStorage. The docs keep VitePress's own look (Inter) for now.
- `eslint.config.mjs` ignores `dist-site*`; `knip.json` ignores the three
  font packages, which the build reads as files.
- Verification V1-1: the security page's facts come from plan 0006's design,
  not yet from shipped code, so they are placeholders with the fact as a
  hint for Rafael, not filled labels.

- **Copy boundary and review tool (2026-12-17, after verification).**
  Rafael set the boundary to "I draft, you rewrite": every placeholder now
  holds a proposed draft, all unapproved. He asked for a better review
  interface, so the plan gained an approval record and a review page:
  `src/copy/copy-approvals.json` (text hash per approved key; an edit voids
  it), `listApprovedCopyKeys()` feeding the production gate,
  `pnpm copy:review` (builds the phone review page with marked page
  previews) and `pnpm copy:sync` (applies the page's saved entries to the
  drafts and approvals). The page is a private artifact whose database
  only the owner can write.

- **Direction C and round 2 copy (2026-12-17).** Rafael picked mockup
  direction C (pen and ink over an editor) and set the framing: the
  friction lands on the people submitting to the caller, not on the
  caller's own workflow, and the site never compares paperfulpost with
  e-signatures. Changes: `CodeBlock` became an editor panel with
  numbered lines and CSS-only tabs (radio inputs, so still no script);
  hero gained `markKey` (words circled in pen) and several samples; a new
  `states` section lists request states with the human step marked;
  section headings carry a pen stroke; Caveat (OFL) is the pen-note font.
  The home page's steps section gave way to the states section, and its
  four step-body keys were removed. Copy drafts were rewritten in the
  applicant framing, all still unapproved.

- **Syntax highlighting (2026-12-17).** At Rafael's request, code panels
  are highlighted at render time with shiki (the TextMate grammars VS Code
  uses, for shell, TypeScript, Python, JSON and Markdown). A marker theme
  maps each scope to a role class (keyword, function, string, value,
  variable, property, type, comment) that the stylesheet colours from
  `--color-ide-*` tokens. Shiki replaced lowlight after Rafael asked for
  variable names to be coloured, which highlight.js grammars cannot tell
  apart. No script reaches the browser and the CSP is unchanged.

- **Custom domain (2026-12-17).** Rafael registered `paperfulpost.com`.
  The site config now names it and `www.paperfulpost.com` as custom
  domains, and the Worker answers www with a 301 to the bare host, so
  there is one canonical address.

- **Deploy from GitHub Actions (2026-12-18).** Runbook step 4 now runs in
  `.github/workflows/deploy-site.yml` on each push to main that touches the
  site, or by hand. It needs one secret, `CLOUDFLARE_API_TOKEN` (Workers
  Scripts: Edit), and the `CLOUDFLARE_ACCOUNT_ID` variable; without the
  token the job skips. Running `wrangler deploy` from Rafael's machine
  stays possible. A dry run against the preview build uploads 410 files
  (786 KiB).

- **Discouraging copy cut, tacit approvals (2026-12-18).** At Rafael's
  direction the "A person, not an identity" block and three limiting
  sentences were removed. He then asked Claude to give tacit approval to
  uncontroversial, low-impact copy: 166 labels, units, link text, app and
  printed-sheet strings and technical facts now have approval records
  with `basis: "tacit"`. The 58 positioning strings (headlines, leads,
  descriptions, use-case prose, security facts) stay for him. The review
  page shows tacit items apart and he can override any; an edit or note
  from him drops the tacit record on sync. The editor is pinned to a
  light colour scheme with readable disabled buttons.

- **Launch prep (2026-12-21).** Main merged into the site branch (CI
  checkout, knip, vite and billing test prices from plans 0004 and 0005;
  five exports used only in their own file made private, as main's knip
  config now requires). Legal pages: a `document` section kind renders a
  Markdown copy key with markdown-it (raw HTML escaped), so the terms,
  privacy policy and a new `/legal/dpa/` page carry the paperwork
  thread's drafts. They are unapproved copy, so they join the production
  gate. New dependency: `markdown-it`, build time only, for the legal
  bodies; hand-rolled Markdown would miss tables. cspell skips those three
  lines of `copy-drafts.json`, since "Customer" is a defined legal term
  there. The deploy token needs the "Edit Cloudflare Workers" template
  (Workers Routes on the zone), not Workers Scripts alone.

- **Second merge of main (2026-12-29).** Main now deploys production only
  from Rafael's machine with `pnpm deploy:production`, and a test forbids
  any CI workflow from holding `CLOUDFLARE_API_TOKEN`. So
  `.github/workflows/deploy-site.yml` is gone. The site Worker gets an
  `env.production` block with the bare-domain and www routes, joins
  `scripts/deploy-order.json` last, and `deploy:production` runs
  `pnpm site:build --production` first: if that refuses (copy awaiting
  approval), only the site is skipped and the app deploys. Docs build to
  `dist/docs/` (main's location, served by the API at app.paperfulpost.com/docs)
  and the site build copies them to paperfulpost.com/docs. The site's
  figure table is now `FigureTable`, since main has its own `DataTable`.
  Its dev port moves to 8793. Main's pricing lines (outbound_letter,
  outbound_page, hold, return_envelope, no release) differ from the
  site's `LIST_PRICES`; the pricing page still shows `LIST_PRICES`, and
  the difference is flagged for Rafael.

## Verification

| Round | File | Verdict |
|---|---|---|
| 1 | [verify-01.md](verify-01.md) | FINDINGS: 0 blocker, 0 major, 5 minor. V1-1 fixed; V1-2, V1-3 left as minors; V1-4 noted here; V1-5 unrelated flaky PDF timing tests |

## Token actuals

About 0.8M tokens across authoring, four ASR rounds (about 0.42M) and
verification (about 0.09M), against the 0.75M estimate. Under 1.5x, so no
retrospective.

### Legal facts and copy approval (2026-12-29)

- Rafael approved the terms, privacy policy and DPA as drafted (Decision desk, site-legal, 20:26 UTC). Their `[EFFECTIVE DATE]` and `[MAILING ADDRESS]` blanks became `{effective}` and `{address}` tokens, and the approval records hash the token form.
- `{address}` comes from the api Worker's production `MAIL_FROM_ADDRESS`, so the PO box is entered once, at provisioning. `{effective}` comes from `src/site/site-launch.json`. The first production build prints the owner's local date, and `pnpm deploy:production` records it there after the site deploys. An agent commits that file afterward.
- `pnpm site:build --production` refuses while `MAIL_FROM_ADDRESS` is pending.
- Rafael approved the remaining 26 site strings (site-copy, 20:31 UTC) and cut the custody fact from the security page. The security description no longer mentions it.
