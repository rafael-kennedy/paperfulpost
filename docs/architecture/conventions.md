# Codebase conventions: idiot proof and greppable

> **Status: approved by Rafael, 2026-12-09**, with one change: no file size
> caps (rule 13). Function line caps were dropped with them, pending his
> confirmation. Rules marked *research* come from
> [docs/research/ai-friendly-codebase.md](../research/ai-friendly-codebase.md).
> His messages are in `docs/plans/0000-process-foundations/request.md`.

The goal: a codebase that is easy to reason about, quick to refactor, and easy
to grep and grok, by humans and agents. When a rule here conflicts with a
framework's idiom, this file wins unless a plan records an approved exception.

**Enforce, don't describe.** Every rule that a lint rule, compiler flag,
dependency rule or hook can check gets that check in the first code-bearing
plan (see [Enforcement](#enforcement)). Each custom lint message names the
approved alternative and links the anchor here, so an agent can fix a
violation from the message alone. Rules that cannot be automated are checked
at verification.

## Naming

1. **Verb first for functions, file named for its main export.**
   `create-candidate.ts` exports `createCandidate`. Kebab-case file names.
   Generators are `generate*` in `generate-*.ts`; seed scenarios are
   `scenario*`; test utilities keep their fixed names (`setupApp`,
   `resetDBState`).
2. **Acronyms are all caps** in identifiers: `DBState`, `CandidateID`,
   `parseURL`.
3. **Unique, specific names.** `createCandidate`, not `create`. No files named
   `utils`, `helpers`, `common`, `misc`, `shared`, `lib`, `types` or `index`.
   Vague identifiers (`data`, `info`, `item`, `handle`, `process`, `manager`,
   `temp`) are banned. A grep for a name returns its definition and its uses,
   nothing else.
4. **Glossary** *(research)*. One word per domain concept, recorded in
   `docs/glossary.md` with its banned synonyms (for example Candidate, not
   Applicant). Lint and spell-check flag the banned words. The glossary is not
   policy: agents add terms in ordinary plans, checked by the ASR. The first
   code-bearing plan creates it.

## Greppability

5. **Named exports only.** No default exports.
6. **No string-built identifiers.** No `${entity}Service`, no dynamic
   `import()`, no `eval`, `Proxy` or `Reflect`. A registry is a literal
   object listing every entry; keyed lookup into it is allowed only when the
   key type is a closed union of literal strings.
7. **No barrel files.** No file that only re-exports. Import from the file
   that defines the thing.
8. **One import style** *(research)*. Absolute alias only (`@/candidates/...`).
   No `../`. The import string equals the file path, so a grep for the path
   finds every caller.
9. **Constants for cross-cutting strings.** Error codes, event names, audit
   action names, permission names and feature flags are exported constants
   whose value equals their name:
   `export const ERR_CANDIDATE_NOT_FOUND = 'ERR_CANDIDATE_NOT_FOUND'`. A script
   checks every value is unique.
10. **Data classification is a fixed token.** Every field definition in a
    schema carries `classification: 'public' | 'internal' | 'confidential' |
    'restricted'`. `grep -rn "classification: 'restricted'"` lists every
    restricted field.

## Structure

11. **Feature folders.** Code is grouped by feature (`src/candidates/`), not by
    layer. A feature's model, handlers, UI, generator and tests sit together.
12. **One door per feature.** Each feature has one `<feature>-contract.ts`
    (for example `candidates-contract.ts`). Only that file may be imported by
    other features. It **defines** the functions other features call; it
    does not re-export. A function lives in the contract if and only if
    another feature calls it, so its single definition is still the one grep
    hit. Functions used only inside the feature follow rule 1. The contract
    file is the named exception to rule 1's file naming. If a contract grows
    large, the feature is probably two features.
    - The contract also defines the **types** other features use, including
      branded IDs (`TenantID` lives in `tenants-contract.ts`).
    - **Test and seed code** is the exception: test files, `src/seed/` and
      `src/test-utils/` may import any feature's `generate-*.ts` directly.
      Production code may never import generators or test-utils.
    - `src/seed/` and `src/test-utils/` are not features and have no
      contract.
13. **Keep files small.** Aim for under about 400 lines. Past that, split by
    responsibility. This is guidance, not a lint rule. Functions: complexity
    10, nesting depth 3, at most 3 parameters (use an options object beyond
    that); these are linted.
14. **The same pattern everywhere.** The first slice of a kind is the template.
    Later slices copy its shape. Diverging needs a reason in the plan.
    Extract a helper when a second usage is likely, not after the copies
    exist. The exception is parsers of untrusted input: their copies stay
    separate unless identical in limits and failure behavior.
15. **Generated code is fenced** *(research)*. Its own folder, a header line,
    lint-ignored, and a hook blocks hand edits.

## Code

16. **Strict TypeScript.** `strict`, `noUncheckedIndexedAccess`,
    `exactOptionalPropertyTypes`, `verbatimModuleSyntax`. No `any`, no non-null
    assertions, no `@ts-ignore` or lint disable without a reason comment.
17. **Validate at every boundary** (HTTP, queue, file, env, third-party
    response) with one schema library. `JSON.parse` and environment access only
    inside boundary modules. Inside the boundary, trust the types.
18. **Make illegal states unrepresentable** *(research)*. IDs are branded types
    (`TenantID`, `CandidateID`) produced only by validators, so mixing up IDs
    or tenants is a compile error. `confidential` and `restricted` values are
    branded wrapper types that the logger, analytics and error reporters
    reject. Response serializers unwrap them only after the authorization
    check. States are discriminated unions with exhaustive `switch`, not
    boolean bags.
19. **No magic.** No decorators, DI containers, metaprogramming, monkey
    patching, global mutable state, or inheritance. Functions and plain data.
    Classes only for error subtypes; a library that needs a class gets a
    per-file waiver with a reason.
20. **`as` assertions only inside boundary validators.**
21. **Flat control flow.** Early returns, no `else` after `return`, no nested
    ternaries.
22. **Errors** are thrown through one error constructor taking a code
    constant. No bare `throw new Error(...)`. Never swallow an error without
    logging its code.
23. **Few dependencies.** Each new dependency named in a plan with a reason.
    Dead code and unused dependencies fail CI.

## Comments and docs

24. Write a comment only when important information is not clear from the
    code itself. Make code self-documenting where possible; comment where
    that is not possible.
25. A feature folder gets a short `README.md` or nested `AGENTS.md` (with a
    `CLAUDE.md` holding `@AGENTS.md`) only for invariants the code cannot
    show (a legal requirement, a retention window). Link the plan. No folder
    overviews. These nested files are not policy: agents maintain them
    through plans. They may not contradict or relax root policy.

## UI

Direction and tokens: `docs/decisions/0002-design.md`. Rules 26 to 28
implement Rafael's direction. Rules 29 to 31 are **proposed, pending his
approval**: 29 depends on what he means by "rich APIs", and 30 and 31 follow
from the stack (decision 0001) rather than his words. Agents follow them as
defaults until he decides.

26. **One component library**, `src/ui/`, built from shadcn/ui components
    copied into the repo. Features build UI only from `src/ui/` components.
    No parallel ad hoc buttons, inputs, dialogs or tables in features. A
    missing primitive is added to `src/ui/`, not improvised.
27. **Tokens only.** Colors, radii, shadows, font families and type sizes come
    from the token variables. `src/ui/tokens.css` replaces Tailwind's default
    theme, so palette and scale classes like `bg-red-500` or `rounded-lg` do
    not exist. Color literals (hex, `rgb()`, `hsl()`, named colors) appear
    only in `src/ui/tokens.css`. Arbitrary Tailwind values for anything other
    than color are allowed inside `src/ui/` only, because shadcn components
    use them.
28. **Domain components take domain types.** A component that shows domain
    state takes the type from the owning feature's contract and handles every
    case with an exhaustive `switch`, so a domain change breaks typecheck
    until the UI follows.
29. **Typed API calls only** *(pending Rafael)*. The SPA calls the API only
    through the Hono typed client in `src/web/api-client.ts`. `fetch` is
    called nowhere else in browser code.
30. **shadcn fits the naming rules.** Its `lib/utils.ts` becomes
    `src/ui/merge-class-names.ts` exporting `mergeClassNames`.
    `components.json` aliases point at `@/ui`, and a script run after each
    `shadcn add` rewrites `cn` to `mergeClassNames`; the first UI plan
    writes it. React components are the one
    exception to rule 1's verb-first function naming: a component is a noun in
    PascalCase in a kebab-case file (`candidate-folder.tsx` exports
    `CandidateFolder`). Radix (`@radix-ui/*` and `radix-ui`) is imported only
    inside `src/ui/`.
31. **Browser code never reaches server code.** `src/ui/` and `src/web/`
    (the SPA shell) are not features and have no contract; any browser code
    may import them. `src/web/` may import any feature's browser code; it is
    where screens compose components from several features. Browser code is:
    `*.tsx`
    files, `*-browser.ts` files (browser-only hooks and helpers), and
    everything under `src/ui/` and `src/web/`. Browser code imports server
    modules only with `import type`.
    - Each feature may have one `<feature>-shared.ts` holding runtime values
      both sides need: schemas, stage lists, error code constants (rule 9).
      It is the second door into a feature, next to the contract (rule 12):
      any code in any feature, browser or server, may import it. One per
      feature. It imports only other `*-shared.ts` files and the schema library
      at runtime, and may `import type` anything.
    - The `-contract`, `-shared` and `-browser` suffixes are named
      exceptions to rule 1's file naming, alongside rule 30's component
      naming.
    - Drizzle, the database driver and environment access can never enter
      the browser bundle.
32. **Copy is data.** User-facing text lives in the central copy string
    store (one row per key and locale), never as literals in components.
    Keys are constants (rule 9). Production renders only strings with an
    approval record from Rafael; drafting is open, shipping is not.

## Enforcement

To be implemented by the first code-bearing plan. Exact rule names depend on
the stack decision; these are the intended checks.

| Rule | Check |
|---|---|
| 5 | `import-x/no-default-export` |
| 6 | `no-restricted-syntax` on `ImportExpression`, computed template keys; `no-eval`, `no-implied-eval`, `no-new-func`; `no-restricted-globals` for `Proxy`, `Reflect` |
| 3, 7 | filename blocklist (`eslint-plugin-check-file`); `no-restricted-syntax` on `ExportAllDeclaration` and re-export-only files |
| 1 | filename naming convention, kebab-case |
| 4 | `id-denylist` and cspell `flagWords` from the glossary |
| 8 | `no-restricted-imports` pattern `../*` |
| 9 | script: every error and event code is unique and defined once |
| 11, 12 | dependency-cruiser: no cycles, no cross-feature internals, tests beside source |
| 13 | `complexity`, `max-depth`, `max-params` (no file or function line caps) |
| 16, 20 | tsconfig flags; typescript-eslint `strict-type-checked` incl. `no-floating-promises`, `switch-exhaustiveness-check`, `consistent-type-assertions`; `ban-ts-comment` and `eslint-comments/require-description` |
| 17 | `no-restricted-syntax` and `no-restricted-properties` for `JSON.parse` and env access outside boundary modules |
| 19 | `no-restricted-syntax` on `Decorator`, and on `ClassDeclaration` outside the error module |
| 21 | `no-else-return`, `no-nested-ternary` |
| 22 | `no-restricted-syntax` on `throw new Error` |
| 23 | Knip in CI (error); jscpd duplication as a report, not a gate |
| Tests | `vitest/no-focused-tests`, `vitest/no-disabled-tests` |
| Secrets | gitleaks pre-commit and in CI |
| Prose | script fails on em-dashes (U+2014) in Markdown |
| 24 | `scripts/check-comment-ids.mjs` fails on plan, unit and review IDs in source; `git blame` and the commit's `Plan:` trailer carry that trail |
| Trailers | commit-msg hook and CI check: every commit carries `Plan:`. A commit touching a policy path (`AGENTS.md` rule 10) must also carry `Approved-by:` |
| Supply chain | lockfile committed and installs use it; dependency vulnerability scan in CI fails on high or critical; package install scripts disabled unless allowlisted |
| Test utils | lint flags direct `setupApp` calls in test files (use `useTestApp`) |
| Imports | dependency-cruiser: `generate-*.ts` and `src/test-utils/` importable only from test files, `src/seed/` and `src/test-utils/` |
| 26, 30 | `no-restricted-imports`: `@radix-ui/*` and `radix-ui` only inside `src/ui/`; `react/forbid-elements` bans raw `button`, `input`, `select`, `textarea`, `table`, `dialog` outside `src/ui/` |
| 27 | Tailwind theme replaced by tokens; lint bans color literals outside `src/ui/tokens.css`, and Tailwind arbitrary values outside `src/ui/` |
| 29 *(pending)* | `no-restricted-globals` / `no-restricted-syntax`: `fetch` only in `src/web/api-client.ts` among browser code |
| 31 *(pending)* | dependency-cruiser, for our own modules: browser code (the rule 31 patterns) makes value imports only of browser code and `*-shared.ts`; `*-shared.ts` makes value imports only of `*-shared.ts` and the schema library; any module may import another feature's `<feature>-shared.ts` (extends the rule 11, 12 row); at most one `-shared.ts` per feature folder; `*-shared.ts` imports no npm package except the schema library; nothing reachable from `src/web/main.tsx` reaches `drizzle-orm`, the database driver or the env module. Other npm packages are unrestricted for browser code |
| Agent loop | a Stop hook runs typecheck, lint and affected tests and blocks finishing on failure |

Deterministic checks miss design problems such as shallow pass-through
modules. Every 10 plans, the orchestrator runs an ASR-style design review of
module structure, twice, because runs disagree. Findings become plans.
