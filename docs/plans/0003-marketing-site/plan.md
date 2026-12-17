# Plan 0003: paperfulpost marketing site

| Field | Value |
|---|---|
| Status | In ASR |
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
placeholder for Rafael. Prices, API names and code samples are filled from
the pricing doc and the API. Every page also has a Markdown twin, listed in
`/llms.txt`, and a small Cloudflare Worker returns the twin when a client
asks for `text/markdown`. Idle cost $0. Estimate 0.45M tokens. Nothing is
deployed by this plan.

## Goals

1. Every page above builds to `dist-site/` as static HTML plus a `.md` twin.
2. Pricing tables come from one typed price module whose values match the
   pricing doc's decisions (decision 2: $0.50 a page, $2 minimum; add-ons;
   enterprise quoted). Worked examples are computed, not typed.
3. All prose is copy-store keys whose drafts are `[Placeholder: ...]`.
   Under the recommended copy boundary, nav labels, button labels, table
   headers and product names are filled drafts; headlines and body are not.
4. Agent discovery: `/llms.txt` (marketing pages plus a pointer to
   `/docs/llms.txt`), `/llms-full.txt` (every marketing twin concatenated),
   `<link rel="alternate" type="text/markdown">` on every page, a `Link`
   header, and `Accept: text/markdown` negotiation in the site Worker.
5. SEO plumbing: per-page title and description keys, canonical URLs, Open
   Graph tags, `sitemap.xml`, `robots.txt`, JSON-LD (`Organization`, and
   `Product` with `Offer` on pricing), a 404 page, favicon set and logo from
   `/mnt/project-files/paperfulpost-brand/`.
6. `pnpm site:build` builds the docs too and copies them to `dist-site/docs/`,
   so one Worker serves the whole public origin.

## Non-goals

- Writing any headline or body copy.
- Deploying, buying the domain, DNS. The runbook section lists the steps.
- A blog, changelog, signup form, analytics or cookie banner. No tracking
  means no consent banner.
- Copy approval storage (rule 32's approval record). It is the same seam the
  signer page waits on (plan 0002, unit 3 Deviations). The build reports the
  count of placeholder strings; deploy waits on zero.

## Approach

**Layman version.** Each page is described once as a list of sections
(hero, steps, feature grid, price table, code sample, call to action). One
renderer turns that list into an HTML page, another turns it into a plain
Markdown page for AI agents. Because both come from the same description,
the two can never disagree. The build runs once, writes plain files, and a
tiny Cloudflare program serves them, which costs nothing when no one visits.

**Engineering.**

- `src/site/` is a feature folder. `site-pages.ts` holds the route list:
  path, title key, description key, and `sections: SiteSection[]`.
  `SiteSection` is a closed union. `site-page.tsx` renders each with an
  exhaustive switch (rule 28 style); `render-site-markdown.ts` does the same
  for Markdown, so adding a section type breaks typecheck in both until both
  handle it.
- `site-prices.ts` holds the decided prices in cents with a comment naming
  the pricing doc and decision numbers, and `quoteSiteExample(pages,
  addOns)` computes worked examples. Production prices live in `price_list`
  (decision 12); when that is seeded for live mode, the site reads the same
  seed file instead. Until then the module is the single source for the site.
- `scripts/build-site.ts` uses Vite's programmatic API: one client build
  compiles `src/site/site-styles.css` (Tailwind with `src/ui/tokens.css`),
  one SSR build bundles `src/site/render-site.tsx`, then the script calls
  `renderToStaticMarkup` per route, wraps each in the HTML shell with head
  tags, writes `index.html` and the `.md` twin, `llms.txt`, `llms-full.txt`,
  `sitemap.xml`, `robots.txt`, copies brand files, runs `docs:build` and
  copies `dist-docs/` to `dist-site/docs/`.
- `workers/site/wrangler.jsonc` and `src/site/site-worker.ts`: static assets
  with `run_worker_first` only so `Accept: text/markdown` can be answered
  with the twin and every HTML response gets a `Link` alternate header and
  the security headers from `src/server/http-security.ts` where they apply.
  No bindings beyond `ASSETS`.
- Fonts: Newsreader and Source Serif 4 (the tokens' families, both OFL) and
  Fira Mono for code, self-hosted woff2 latin subsets. No third-party
  requests from the page.
- Design follows the existing tokens (paper, ink, the logo's green). Any new
  token is added to `src/ui/tokens.css`. New primitives (link button, code
  block, data table) go in `src/ui/` per rule 26.

Rejected: Astro (second build system and page format for ten pages);
extending VitePress (Vue, breaks rule 26); hand-written HTML (no copy store,
no tokens, drifts from the app).

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Section model, page list, prices, Markdown renderer | Opus | First instance of the pattern | 80k |
| 2 | React sections, layout, new `src/ui/` primitives, styles, fonts | Opus | Same session holds the design | 120k |
| 3 | Build script, SEO and agent files, docs merge | Opus | Same session | 70k |
| 4 | Site Worker and wrangler config | Sonnet | Small, follows api Worker | 30k |
| 5 | Tests and screenshots | Sonnet | Follows testing.md | 50k |
| 6 | ASR rounds (expected 1 to 2) and verification | Sonnet | Per model-tiers.md | 100k |
| | **Total** | | | **450k** |

## Data model changes

None.

## Tests

- `scripts/build-site.test.ts` (vitest, integration): builds into a temp
  directory once and alarms on: a route without `index.html` or `.md` twin;
  an internal `href` in any built page that resolves to no file (docs links
  checked against the docs build); `llms.txt` or `sitemap.xml` missing a
  route; a rendered page with no `<title>` or canonical.
- `src/site/site-prices.test.ts`: the pricing table and JSON-LD offers show
  the cents in `site-prices.ts`, and `quoteSiteExample` applies the minimum
  (2 pages is $2.00, 6 pages is $3.00). Alarms on a price drifting between
  table, examples and structured data.
- `src/site/site-worker.test.ts`: `Accept: text/markdown` on a page path
  returns the twin with `Content-Type: text/markdown`; a browser Accept
  returns HTML with the `Link` header; a missing path returns the 404 page
  with status 404.
- Screenshots of each page at desktop and phone widths for Rafael, plus an
  axe pass over every built page (run once in verification, not committed
  as a suite).

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| None | n/a | n/a | n/a | n/a | n/a |

The site has no forms, no cookies, no third-party scripts or fonts. The
Worker reads only the request path and `Accept` header. Enterprise contact
is a `mailto:` link. Security headers: CSP `default-src 'self'` with no
script sources beyond self (there are no scripts), `frame-ancestors 'none'`,
`Referrer-Policy: strict-origin-when-cross-origin`, HSTS.

## Compliance impact

Checklist section 6 (LLM calls): none. No personal data is collected, so no
processor changes. Advertising claims: the site states only prices and API
facts; prose claims are Rafael's. The non-goal "does not prove who signed"
appears where the product is described, as a placeholder for his wording.

## Cost impact

- Idle cost: $0. Workers static assets are free; the Worker runs only on
  requests, inside the free tier's 100,000 a day.
- Marginal: Worker invocations above the free tier at Cloudflare's
  published per-request rate. No database, no paid path.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| 1 | Copy boundary | default-proceeds | Facts and labels filled, prose placeholders | Labels as placeholders makes the preview hard to navigate | 2 |
| 2 | Framework | default-proceeds | React prerendered in this repo | Astro is more conventional but adds a build system | all |
| 3 | Enterprise contact address | default-proceeds | `mailto:` placeholder constant in `site-pages.ts` | Swap to a form when the parking-page signup Worker lands | 2 |

## ASR history

| Round | File | Verdict |
|---|---|---|

### Rebuttals

## Deviations

## Token actuals
