# ASR 04: Plan 0009 Publish the SDKs, CLI and MCP server as `paperfulpost`

| Field | Value |
|---|---|
| Plan | `docs/plans/0009-publish-packages/plan.md` at commit `0a16890f3232b69e10b2c0aff20d3c08220f7fe214f838a88f59854d8fee726a` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-22 |
| Verdict | APPROVED |

## Prior findings

Checked against the plan text, not the "Where fixed" table.

| ID | Status | Note |
|---|---|---|
| R1-1 to R1-11, R2-1 to R2-10 | Resolved | Confirmed in earlier rounds; the text still matches. R2-5's "public root Cargo workspace" survives only in the round 2 history row, superseded by R3-6. |
| R3-1 | Resolved | Sync: token is "Contents write and Workflows write ..., no Pull requests and no Administration"; the script "never opens or merges a pull request", prints the compare URL, and Rafael opens and merges in the browser. R3 token permissions match. `sdks-sync.test.ts` alarms on "any `gh` call". Security residual now says a tag runs the tagged commit's `release.yml` and names the control (approve only a run he started, on the tip of `main`). The "one push" wording is gone from the live text; the token is described as stored 90 days and typed per sync. |
| R3-2 (minor) | Resolved | R3 ticks "Add a README file"; Sync says the first sync replaces it. |
| R3-3 (minor) | Resolved | R3 generates the key, adds the TXT record and commits the public key before the first sync; the public key is in the sync allowlist; R7 is per release only. |
| R3-4 (minor) | Resolved | Public `vitest.config.ts` in the scaffolding; SDK built before MCP typecheck and tests in public CI, `build`, `check-packages.mjs` and the sync test. |
| R3-5 (minor) | Resolved | Prerequisites line before R1; Approach "Tool check" in all three scripts. See R4-1 on one of the listed tools. |
| R3-6 (minor) | Resolved | No public root `Cargo.toml`; cargo runs with `--manifest-path packages/rust/Cargo.toml`; `Cargo.lock` travels as is. |

## Findings

Fresh review of the supply chain, the sync boundary and Rafael's steps
found no remaining blocker or major. The trusted publishers on all three
registries are bound to workflow `release.yml` and environment `release`,
and that environment admits only `v*` tags with Rafael as required
reviewer, so a pushed `sync/*` branch with an edited workflow cannot get
an OIDC token the registries accept. The export is `git archive` of a
commit on `origin/main` through an allowlist, gitleaks and a test on the
real `HEAD`, with the push named as the publication point and gated on a
local y/N. The registry ordering (hand publish, then trusted publisher,
then tag; PyPI pending publisher) matches how each registry works.

### R4-1: "gh logged in" puts a stored, repo-scoped GitHub token on the machine the sync runs on

- Severity: minor
- Category: security
- Finding: The prerequisites require `gh auth login`, which stores an
  OAuth token with `repo` scope (and usually `workflow`) for Rafael's whole
  account. The sync script, agent-written code running on that machine,
  can read it with `gh auth token`, so the R3-1 narrowing (no Pull
  requests permission, typed token never on disk) holds only for an
  unchanged script. Rafael's git credentials for this private repository
  already give a changed script the same reach, and the Security residual
  already concedes a changed script acts as Rafael, so this is not a new
  hole. But the text "No agent, stored token or workflow can write there"
  and Goal 3 "No long-lived token anywhere" overstate it. `release:first`
  needs `gh` only to read environments and rulesets, which the GitHub API
  serves without authentication for a public repository.
- Evidence: Rafael's steps: "`gh` logged in (`gh auth login`)"; Sync:
  "No agent, stored token or workflow can write there"; Goal 3: "No
  long-lived token anywhere"; R3: "`release:first` reads these settings
  with `gh api`".
- Suggested fix: Have `release:first` read the settings with
  unauthenticated `fetch` from Node and drop `gh` from the prerequisites
  and tool check. Reword the two claims: "No workflow or agent holds a
  token for it; the sync token is Rafael's, typed per sync" and "No
  long-lived token in CI".

### R4-2: `uv run --frozen pip-audit` builds the project outside the hash-pinned build backend

- Severity: minor
- Category: security
- Finding: `uv run` syncs the project, which builds `paperfulpost`
  itself (editable) with `hatchling` resolved from `build-system.requires`
  without the `--build-constraint ... --require-hashes` the plan applies to
  every `uv build`. The version is pinned but not hash-checked on that one
  path. It runs in `build` (no `id-token`, `contents: read`) and public CI,
  so the exposure is small.
- Evidence: Release workflow `build`: "`uv run --frozen pip-audit`";
  Self-contained packages: "every `uv build` ... runs `uv build
  --build-constraint build-constraints.txt --require-hashes`".
- Suggested fix: Run `uv run --frozen --no-install-project pip-audit` (the
  audit needs only the locked dependencies), or set `UV_BUILD_CONSTRAINT`
  for that step. Add it to the workflow test's `uv` rule.

### R4-3: ASR estimate is already exceeded

- Severity: minor
- Category: estimate
- Finding: Unit 8 says "expected 3, 3 spent" at 240k; this is round 4.
- Evidence: Work units row 8.
- Suggested fix: Record the actual in Token actuals; a retrospective
  follows if the ratio passes 1.5.

## Compliance checklist coverage

- Section 1 (classification): applies lightly. Artifacts `public`; OIDC,
  crates.io token and DNS key classed secret. Covered.
- Section 2 (security): applies. No stored CI secrets, per-job least
  privilege, SHA-pinned actions, checksum-pinned downloads, audits on
  carried lockfiles, publish jobs run no build code, breach detection and
  response. Covered; R4-1 and R4-2 are wording and one hash gap.
- Section 3 (privacy): does not apply; no personal data. Correctly stated.
- Section 4 (HR law): does not apply. Correctly stated.
- Section 5 (SOC2): applies. Environment approval, provenance, public CI
  log and a sync pull request merged only by Rafael per change. Covered.
- Section 6 (AI): does not apply to the packages.

## Out of scope

- Defensive registration of near-names (`paperful` on npm, look-alikes on
  PyPI and crates.io) remains Rafael's call.
- If crates.io offers "trusted publishing only" for a crate when R5 runs,
  it is a one-click addition, like npm's "disallow tokens".
- GitHub environments have a "Prevent self-review" option; it must stay
  off, since Rafael both tags and approves. Worth one word in the README
  "Releasing" section, not a finding.

## Verdict rationale

Every round 3 finding is fixed in the plan text, and the R3-1 fix removes
a permission and a dependency as proposed. A fresh pass found no path for
agent-written code or a branch push to reach a registry credential
without Rafael's tag and approval, and no way for untracked or
non-allowlisted files to leave in the sync. The three remaining items are
minors.

Counts: 0 blockers, 0 majors, 3 minors.
