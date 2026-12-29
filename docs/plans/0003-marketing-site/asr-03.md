# ASR 03: Plan 0003 paperfulpost marketing site

| Field | Value |
|---|---|
| Plan | `docs/plans/0003-marketing-site/plan.md` at commit `2616390` |
| Reviewer | Antagonist reviewer agent, Opus 5.5, fresh context |
| Date | 2026-12-17 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R2-1 | Open | `metaChunk: true` removes the metadata script, but VitePress 1.6.4 still writes two other inline scripts and Shiki `style=` attributes into every built docs page. The new test would catch the scripts, so the plan as written fails its own test. Raised again with new evidence as R3-1. The question of where the test gets `dist-docs/` from was not answered; see R3-2. |
| R2-2 | Resolved | Previews go to `dist-site-preview/`; only `--production` writes `dist-site/`, which the Worker config serves. The suggested assertion that a preview build does not write `dist-site/` is not in Tests (minor, R3-6). |
| R2-3 | Resolved in part | Worked examples now use only what `priceRequest` prices; add-on rows show list prices; `TEST_PRICE_LINES` derives from `LIST_PRICES`. The chosen `{ code, cents, per }` shape breaks the seed and cannot represent the minimum. See R3-3. |
| R2-4 | Resolved | `prices.md` cites the pricing doc by URL and revision. I read the doc: every number in `prices.md` matches its price table and "Rafael decided all seven on 2026-12-15", and the enterprise row includes "multi-page document pricing". The same doc also says how prices change, which raises R3-4. |
| R2-5 | Resolved | Entry is `build-site-main.ts` using `createElement`; `writeSite` in `write-site.ts`; no contract; Knip entries named. |
| R2-6 | Resolved | Runbook step 2 requires decision 14 before deploy. |

Round 2 minors: R2-7, R2-8 and R2-9 resolved. R2-10 answered by keeping `LIST_PRICES` in `billing-shared.ts`; not re-raised. R2-11 answered in the amendments, but no Worker test was added (R3-6).

## Findings

### R3-1: The docs CSP still breaks the built docs: two inline scripts and Shiki style attributes remain

- Severity: major
- Category: correctness
- Finding: Revision 3 relies on `metaChunk: true` alone ("its config sets `metaChunk: true` so it has no inline script"). It dropped revision 2's `appearance: false`. I built the current `docs-site/` with the installed VitePress 1.6.4 and `metaChunk: true` into a scratch directory outside the repo. Every page still contains `<script id="check-dark-mode">` (added because `appearance` defaults to true) and `<script id="check-mac-os">`. VitePress adds `check-mac-os` unconditionally, so `appearance: false` does not remove it either; I confirmed that with a second build. The new test ("any inline script in a built docs page") will therefore fail on the first run. The implementer must then improvise: strip the scripts, hash them, or loosen the CSP with `'unsafe-inline'`. The plan's choice of an Opus tier for unit 4 does not help, because the design itself is wrong. Separately, the docs CSP's `style-src` is never stated. If it inherits the marketing `style-src 'self'`, the browser blocks every Shiki colour attribute (`style="--shiki-light:#005CC5;--shiki-dark:#79B8FF;"`, 30 in `guides/mcp.html` alone) and VitePress's `style="--vp-vh:0px;"`, so code samples lose highlighting. No test checks for this. The marketing-page test checks `style=` only on marketing pages.
- Evidence: Plan Approach: "`/docs/*` gets `script-src 'self'` because VitePress hydrates; its config sets `metaChunk: true` so it has no inline script." Amendment R2-1: "VitePress `metaChunk: true`; the write-site test fails on any inline `<script>` in built docs pages." `vitepress/dist/node/chunk-D3CUZ4fa.js`, `resolveSiteDataHead`: `if (userConfig?.appearance ?? true) { head.push(["script", { id: "check-dark-mode" }, ...]) }` followed by an unconditional `head.push(["script", { id: "check-mac-os" }, ...])`. Scratch build output, `quickstart.html`: `<script type="module" src="/docs/assets/chunks/metadata...js">`, `<script id="check-dark-mode">(()=>{const e=localStorage...`, `<script id="check-mac-os">document.documentElement.classList.toggle("mac",...`.
- Suggested fix: Pick one approach and state it. (a) Compute `sha256` hashes of the two fixed head scripts at build time and put them in the docs `script-src`. Or (b) set `appearance: false` and strip `check-mac-os` in a VitePress `transformHtml` hook (it only adds a `mac` class used for keyboard-shortcut labels). State the docs `style-src`: either `'self' 'unsafe-inline'` for docs only (style injection risk is low on static first-party content), or `style-src-attr 'unsafe-inline'`. Extend the test so it checks the built docs pages against whatever CSP is chosen, including `style=`.

### R3-2: The write-site test needs `dist-docs/`, which CI never builds

- Severity: major
- Category: testing
- Finding: `writeSite` copies `dist-docs/` into the site, and the test checks "any inline script in a built docs page", so it needs real VitePress output. CI runs `pnpm test` with no `docs:build` step before it. `dist-docs/` is gitignored, and so are the generated `docs-site/reference/` and `docs-site/errors.md` that the docs build needs. In CI the test either fails because the directory is missing, or someone makes it skip when the directory is absent. A skipped test is a silent alarm on the exact CSP path R2-1 was about. R2-1 asked the plan to say whether the test builds or reads `dist-docs/`; it still does not. A VitePress build inside a vitest test would also write `docs-site/reference/` into the working tree as a side effect.
- Evidence: `.github/workflows/ci.yml`: `pnpm typecheck`, `pnpm lint`, `pnpm test`, with no `docs:build`. `.gitignore`: "`docs-site/reference/`", "`docs-site/errors.md`", "`dist-docs/`". `scripts/build-docs.ts` writes generated pages into `docs-site/` before `build(SITE)`. Plan Tests: "writes the site to a temp directory once ... any inline script in a built docs page".
- Suggested fix: Split the check. `writeSite` takes the docs directory as an option, and the unit test passes a small fixture directory to cover copying and link checks. Put the "built docs comply with the docs CSP" check in `build-site-main.ts` itself, so `pnpm site:build` fails on a violation, and add a `pnpm site:build` step to CI. Or add a CI step that runs `docs:build` before `pnpm test`, and make the test fail, not skip, when `dist-docs/` is absent. Say which.

### R3-3: The `LIST_PRICES` shape breaks the price-list seed and has no way to say "minimum"

- Severity: major
- Category: correctness
- Finding: The amendment gives entries `{ code, cents, per }` with `per` one of `page`, `request`, `year_first`, `year_further`, `plus_postage`. The natural reading is one `hold` code with two entries, `year_first` and `year_further`. `TEST_PRICE_LINES` "derives from `LIST_PRICES`", and `seedPriceList` inserts every `TEST_PRICE_LINES` row with the same `effectiveFrom`. Two `hold` rows then violate `price_list_line_from_unique (line, effective_from)`, which breaks every scenario that seeds prices (48 call sites of `seedPriceList`). Turning the list into the `ReadonlyMap<string, number>` that `priceRequest` takes would also silently drop one hold price. Second, `priceRequest` needs a `minimum` code, and none of the `per` values describes a floor. A generic row renderer would print "$2.00 per request", which is a wrong published price. Third, deriving the seed from the full list adds attestation, outbound mail, hold and release rows to every seeded `price_list` and makes `generatePriceLine` pick them at random. That is harmless only because `priceRequest` ignores them, and the plan does not say so.
- Evidence: Amendment R2-3: "`LIST_PRICES` entries are `{ code, cents, per }` with `per` one of `page`, `request`, `year_first`, `year_further`, `plus_postage` ... `TEST_PRICE_LINES` derives from `LIST_PRICES`." `src/seed/scenarios/scenario-builders.ts`: `for (const line of TEST_PRICE_LINES) { await insertGeneratedRow(context.sql, priceListTable, generatePriceLine({ line: line.line, cents: line.cents, effectiveFrom: ... })) }`. `src/billing/billing-schema.ts`: `uniqueIndex('price_list_line_from_unique').on(t.line, t.effectiveFrom)`. `priceRequest`: `const minimum = list.get('minimum') ?? 0`.
- Suggested fix: Make codes unique per entry (`hold_first_year`, `hold_further_year`) and say so. Add `minimum` as its own `per` kind (or a separate field) so the table renders it as a floor. State which codes `TEST_PRICE_LINES` takes. Either take all codes and say why that is harmless, or take only `pages`, `minimum` and `unbranded`, the codes `priceRequest` reads. Have the list-site-pages test also assert that codes are unique.

### R3-4: The site and the charge path have two price sources, against Rafael's decided mechanism

- Severity: major
- Category: compliance
- Finding: The pricing doc that `prices.md` cites says "prices live in a price_list table and change without code", and decision 1 there is "30 days' notice in the terms". This plan makes a code constant, `LIST_PRICES`, the source of every public price. The API charges whatever `price_list` holds (`readPriceList` then `priceRequest`). Once a price changes the way Rafael decided (a new `price_list` row with a future `effective_from`), the site keeps showing the old price until someone edits code and redeploys. The plan's divergence test compares `LIST_PRICES` with `priceRequest(LIST_PRICES, ...)`, so it compares code with itself and can never see this. A published price that differs from the charged price is the consumer-facing failure that "pricing transparency" in the plan's own Compliance impact is meant to prevent. The plan does not mention the conflict.
- Evidence: Pricing doc (revision read today), Decisions and risks: "Rafael decided all seven on 2026-12-15. None blocks plan 0006 work; prices live in a price_list table and change without code." Plan Data model changes: "`LIST_PRICES` is code, the list `price_list` will be seeded from for live mode (plan C)." Plan Tests: "Alarms on the site and billing pricing diverging."
- Suggested fix: State the rule and record it as a Deviation from the doc, for Rafael to see: `LIST_PRICES` is the single source. A price change is a commit that changes `LIST_PRICES` and adds the matching `price_list` row (migration or seed) together, followed by a site rebuild. Add a Runbook line saying so. Have plan C's live seed read `LIST_PRICES`, and note this here as a hand-off. If Rafael wants prices to change without code, that is an open decision that gates the pricing page, not a detail to leave to plan C.

### R3-5: The plan body contradicts its amendments

- Severity: minor
- Category: conventions
- Finding: The amendments "supersede the text above where they differ", but the body still says the opposite in several places. A Sonnet implementer reading top-down will follow the body. Goal 1: "builds to `dist-site/`". Approach: the entry "writes `index.html` ..." with no preview directory. Goal 7 is correct, but Approach is not. The Approach CSP lacks `base-uri` and `form-action`. Tests still say only "the production gate not failing".
- Evidence: Plan, "Revision 3 amendments (ASR round 2)": "These supersede the text above where they differ."
- Suggested fix: Fold the amendments into the body and delete the block, or mark each superseded body sentence.

### R3-6: Small test and hygiene gaps

- Severity: minor
- Category: testing
- Finding: (1) No test asserts that a preview build leaves `dist-site/` untouched, which is the R2-2 guarantee. (2) R2-11 is answered in the amendments, but the Worker test list has no `Accept: text/markdown` case on a `/docs/*` path. (3) `.gitignore` covers `dist`, `dist-docs/` and `dist-intake/`, but not `dist-site/` or `dist-site-preview/`, so built HTML can be committed by accident.
- Evidence: Plan Tests; `.gitignore`.
- Suggested fix: Add the two assertions and the two ignore lines.

### R3-7: Runbook step 3 cannot be done with what exists

- Severity: minor
- Category: scope
- Finding: "Approve the copy (goal 7 then passes)". No approval store exists; it is a non-goal here, and `copy-shared.ts` says the approval record is a seam for the first deploy. Rafael has nowhere to record an approval, so the gate cannot pass and the runbook cannot be followed.
- Evidence: Non-goals: "The copy approval store itself." Runbook step 3.
- Suggested fix: Make step 3 "the copy approval plan has landed and Rafael has approved the site keys".

### R3-8: The plan cites the wrong checklist item for pricing transparency

- Severity: minor
- Category: compliance
- Finding: Checklist section 4's transparency item is "Salary history bans and pay transparency laws", which is about job postings, not product pricing. The plan cites it as covering the price list.
- Evidence: Compliance impact: "Section 4: pricing transparency is met by listing every priced line".
- Suggested fix: Say section 4 does not apply. Keep the price-listing point as a product statement.

### R3-9: The ASR budget is already exceeded in kind

- Severity: minor
- Category: estimate
- Finding: Unit 6 budgets 150k for "ASR rounds (2 expected)". This is round 3 on Opus, each round reads policy, plan, prior report and code, and verification still follows. The total will likely pass 650k.
- Evidence: Work units row 6.
- Suggested fix: Re-estimate unit 6 for at least 3 rounds and update the total.

## Compliance checklist coverage

- Section 1 (classification): Applies trivially. Rendered content is `public`; visitor IP is classified. Covered.
- Section 2 (security): Applies. As an unauthenticated browser, an attacker can reach only static public files and the negotiating Worker. Path traversal, `Vary`, rate limiting and headers are tested. No forms, cookies, client storage or third-party requests. A candidate or recruiter account gives no extra reach, because the site has no authenticated surface and no tenant data. The docs CSP is unworkable as written (R3-1) and its test does not run in CI (R3-2). New dependencies (fonts) are named with a reason.
- Section 3 (privacy): Applies lightly (visitor IP at Cloudflare). Purpose, retention and the processor gate at go-live are covered.
- Section 4 (HR and employment law): Does not apply. Mis-cited (R3-8). An axe pass in verification is adequate for static pages.
- Section 5 (SOC2 evidence): CC8 covered: price record in `prices.md`, verified against the source. CC7 covered: usage alert with recipient and action.
- Section 6 (AI-specific): Does not apply. No LLM call; agent files expose only public content.

## Out of scope

- The pricing doc that `prices.md` cites opens only for Rafael. `prices.md` copies the numbers, so the repo record stands on its own. A dated verbatim export would make a stronger audit record.
- Publishing prices for features plan A does not yet sell (attestation, outbound mail, hold, release) is Rafael's call at go-live, as round 2 noted.
- The docs prose under `/docs` has no copy-store approval; it predates this plan.

## Verdict rationale

Revision 3 fixes the gate bypass, the file layout, Knip, the processor step and the price record, and I verified the record against its source. Four majors remain. The docs CSP fix rests on a false premise about VitePress (R3-1), and its alarm will not run in CI (R3-2). The price list's shape breaks the existing seed and cannot express the minimum (R3-3). Code and `price_list` become two price sources, against Rafael's decided "change without code" mechanism (R3-4). Each needs a few sentences and one or two tests, not a redesign.
