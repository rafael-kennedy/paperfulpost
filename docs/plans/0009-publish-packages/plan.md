# Plan 0009: Publish the SDKs, CLI and MCP server as `paperfulpost`

| Field | Value |
|---|---|
| Status | Draft |
| Requested by | Rafael |
| Author | Claude Code, Opus 5.5 |
| Date | 2026-12-22 |
| ASR rounds | See ASR history |

## Request

Rafael, 2026-12-21, project chat:

> Ok, I want to use the next couple days (before Christmas) to get
> everything I can ready. That means paperwork ready, website live, app
> working

The coordinator's brief for this plan: publish the SDKs and MCP server so
that "an agent can integrate it quickly" is true.

Settled: PyPI `paperful` is an unrelated project, so all packages are
`paperfulpost`. npm, PyPI and crates.io `paperfulpost` were free (404) on
2026-12-21.

## Executive summary

Today the SDKs, CLI and MCP server need a clone of the repository. After
this plan they type `npm install paperfulpost`,
`pip install paperfulpost`, `cargo add paperfulpost`, or point an agent at
`npx -y paperfulpost-mcp`, and the MCP server is listed in the official MCP
registry. Releases after the first are published by GitHub Actions from a
version tag, with signed provenance and no stored registry passwords. The
first publish of each package is a script Rafael runs on his own machine,
because npm and crates.io only allow keyless publishing for a package that
already exists. Estimate 0.99M tokens. Money cost: none. Risk: a publish
cannot be undone (crates.io and PyPI keep a version name forever), so the
package contents are checked by tests before anything ships. The packages
point at api.paperfulpost.com, which is not deployed yet; publishing first
is fine, and keys work once the API is live.

## Goals

1. Packages npm `paperfulpost` (SDK and CLI), npm `paperfulpost-mcp`, PyPI
   `paperfulpost`, crates.io `paperfulpost`; every reference follows (docs
   site, quickstart, llms.txt, README, generators, lint, tests, lockfiles).
2. Each publishable: allowlisted files, license, registry README, 0.1.0.
3. `release.yml`: on a `v*` tag, publish by trusted publishing (OIDC) with
   provenance, then list in the MCP registry. No long-lived token.
4. `pnpm release:first` for Rafael's machine: first npm and crates publish.
5. `server.json` and an `npx paperfulpost-mcp` quickstart an agent can
   follow from llms.txt alone.
6. CI proves every package packs, installs and runs, on every PR.

## Non-goals

- Renaming code symbols (`createPaperful`, `PaperfulError`) or env vars
  (`PAPERFUL_KEY`): not registry names, so renaming is churn. Likewise the
  directories `packages/paperful` and `packages/paperful-mcp`.
- Live keys in the MCP server; deploying the API or docs (plan 0007); an
  npm org; licensing the service code (only `packages/` gets a license).

## Approach

**In plain terms.** A registry is a public shelf. The first box needs
Rafael's own login, since the shelf does not yet know the owner. Then each
registry is told "trust releases from this one GitHub workflow", which
proves itself with a short-lived signed note from GitHub, not a stored
password, so nothing secret sits in GitHub. Tests open every box first.

**Names.**

- npm SDK and CLI: package and single bin `paperfulpost`, so `npx
  paperfulpost login` works uninstalled and one word names everything.
  Rejected: bin `paperful` (a second name; `npx paperful` would fetch
  whoever later claims npm `paperful`).
- Python: distribution and import name `paperfulpost`. Rejected: import
  `paperful`, which the unrelated PyPI `paperful` almost surely ships;
  installing both would silently overwrite one with the other.
- Rust: crate `paperfulpost`, so `use paperfulpost::Paperful;`.
- MCP: npm and bin `paperfulpost-mcp`; `mcpName`
  `io.github.rafael-kennedy/paperfulpost`, which the registry checks
  against server.json. Rejected: `com.paperfulpost`, which needs a signing
  key stored as a CI secret.

**Default base URL** stays `https://api.paperfulpost.com` (already so).
Package READMEs do not say "not deployed yet": a published README is
frozen and would go stale; the docs site says when keys arrive.

**Manifests.** Each gets an allowlist of shipped files (npm `files`:
`dist`, README, LICENSE; hatchling `include`: `src/paperfulpost`; cargo
`include`: `src/**`), repository and homepage links, keywords, and
`publishConfig.access: public` on npm. The MCP package's `workspace:*`
dependency is rewritten to `0.1.0` by `pnpm pack`; the tarball is then
published by `npm publish <tarball>` (npm 11.5+, which does OIDC).
`codegen` keeps `publish = false`. `tmp/local-seed.json` (a test key) and
`.env` fall outside every allowlist, and a test proves it.

**Release workflow.** `permissions: {}` at the top. Job `build` (no
`id-token`) uses `ci.yml`'s plain-git checkout (SHA-256 repository),
checks the tag equals every manifest version, builds, `pnpm pack`s, `uv
build`s, and uploads artifacts. Publish jobs run in environment `release`
(Rafael approves) with only `contents: read` and `id-token: write`:

- `npm`: Node 24, `npm publish <tarball> --access public`, SDK before
  MCP; provenance is automatic (trusted publishing, public repository).
- `pypi`: `pypa/gh-action-pypi-publish` on the artifacts, attestations on.
- `crates`: `rust-lang/crates-io-auth-action` trades OIDC for a 30-minute
  token, then `cargo publish --locked -p paperfulpost` (no provenance on
  crates.io yet).
- `mcp-registry` (after `npm`): `mcp-publisher login github-oidc`, publish.

Each publish skips a version the registry already has, so the first tag
is safe after Rafael's hand publish. Actions are pinned by commit SHA.
Rejected: stored `NPM_TOKEN` or `CARGO_REGISTRY_TOKEN` secrets (the usual
way packages get hijacked).

**First publish.** `pnpm release:first` on Rafael's machine refuses a
dirty tree or HEAD other than `origin/main`, runs typecheck, pack tests and
builds, shows each file list and asks y/N, then `npm publish` for both npm
packages (npm asks his 2FA code) and `cargo publish` with a token he gives
`cargo login`; `cargo logout` runs at the end, even on failure. PyPI's
"pending publisher" lets its first release come from the workflow, so no
PyPI token ever exists. First npm and crates versions lack provenance (CI
only); later ones have it. Rejected: a `0.0.0` placeholder (permanent).

**Docs.** sdks.md, cli.md, mcp.md, quickstart.md and index.md gain
per-language install lines and drop "not published". mcp.md leads with an
`mcpServers` entry running `npx -y paperfulpost-mcp` with `PAPERFUL_KEY`
and `PAPERFUL_MCP_FILES_DIR`, and the `claude mcp add` equivalent.
index.md gains a "For agents" block (install, key, one call) so llms.txt's
first page suffices. Until deploy, quickstart step 1 keeps the local stack
and says hosted test keys arrive with launch.

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Rename: package names, bin names, Python module move to `paperfulpost`, crate rename; generator-config.yaml, render-python-client.ts, render-rust-snippets.ts, docs-examples.ts; knip, ESLint, vitest aliases, tsconfig, cspell; README; regenerate SDKs and lockfiles; existing tests pass | Sonnet | Mechanical rename with drift tests and typecheck as the net | 160k |
| 2 | Publishable manifests: fields and allowlists above, per-package README and LICENSE, server.json, `mcpName`, version 0.1.0 check | Sonnet | Follows registry docs; unit 3's tests catch mistakes | 80k |
| 3 | Pack and install tests (below) and a CI step running them | Sonnet | Test code over CLI output, clear assertions | 100k |
| 4 | release.yml and its static test | Opus | First supply-chain pattern here: one wrong `permissions` line or job layout hands a registry credential to build code, and nothing fails visibly | 130k |
| 5 | `scripts/first-publish.ts` and the README "Releasing" section with Rafael's steps | Opus | Runs irreversible publishes; ordering and abort-on-doubt checks are easy to get subtly wrong | 90k |
| 6 | Docs site: install lines, MCP `npx` quickstart, "For agents" block; docs-site test updates | Sonnet | Prose following an existing site | 70k |
| 7 | ASR rounds (expected 3) | Opus | Plan touches external data flows (publishing) and supply chain | 240k |
| 8 | Verification rounds (expected 2) | Opus | Same trigger | 120k |
| | **Total** | | | **990k** |

Units 1, 2, 3 run in order; 4, 5 and 6 run in parallel after 2.

## Data model changes

None. No table, field or API shape changes, so no generator change beyond
the package-name settings in unit 1.

## Tests

All vitest integration tests in `src/devtools/`, run by `pnpm test` in CI.

- `package-contents.test.ts`, npm: `pnpm pack` each package into a temp
  dir, read the tarball. Alarms on: a file outside the allowlist (any
  `src/`, `*.test.*`, `tmp/`, `.env`), a missing `dist` entry named by
  `exports` or `bin`, a missing README or LICENSE, `private` present, a
  `workspace:` range left in the packed MCP manifest, a bin without a
  `#!/usr/bin/env node` line.
- Same file, install smoke: install both tarballs into an empty temp
  project, run `paperfulpost --help`, send MCP `tools/list` to
  `paperfulpost-mcp` over stdio. Alarms on: a broken bin, an unresolvable
  `exports` path, a runtime import of a dev dependency.
- Same file, Python: `uv build`, list wheel and sdist, import the wheel
  in an isolated `uv run`. Alarms on: tests shipped, `_generated` or
  `py.typed` missing, a top-level module other than `paperfulpost`.
- Same file, Rust: `cargo package --list`. Alarms on `target/`, tests or
  codegen shipped, a missing generated module. CI's Rust step also runs
  `cargo package --locked`, which compiles the packaged crate.
- `package-versions.test.ts`: one version across four manifests and
  server.json; server.json's name and npm identifier match `mcpName` and
  the package name. Alarms on a listing the registry would reject.
- `release-workflow.test.ts`: parses release.yml. Alarms on: any
  `secrets.` reference other than `GITHUB_TOKEN`, a top-level permission
  other than `{}`, `id-token: write` on the build job, a publish job not in
  environment `release`, an action not pinned to a 40-character SHA.
- `docs-site.test.ts` (extended): install commands and the MCP config name
  the published packages; no page says "not published". Alarms on stale docs.

No Playwright tests (no browser change), and no grep-for-old-name test.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Package source and built artifacts | `public` | Anyone | Release workflow, Rafael's first publish | Registry and Actions logs | Forever (registries keep versions) |
| GitHub OIDC token | Secret, short-lived | npm, PyPI, crates.io, MCP registry | GitHub Actions | No (masked) | Minutes |
| crates.io first-publish token | Secret | Rafael's cargo | Rafael | No | Deleted after first publish; 1-day expiry, `publish-new` scope, crate `paperfulpost` only |

No personal data; no product authn or authz change. New external calls:
the four registries, from CI and Rafael's machine only. Supply chain:
provenance (npm) and attestations (PyPI) tie releases to a commit; 2FA on
every account; npm set to "require 2FA and disallow tokens"; actions
pinned by SHA; the npm and PyPI publish jobs run no build code (the crates
job must compile, with a 30-minute crate-scoped token); Rafael approves
each release; only he can create `v*` tags. Risk for the ASR: commits use
SHA-256 IDs; if npm provenance refuses them, CI fails loudly rather than
ship unsigned, and the fallback is Rafael's call.

## Compliance impact

Section 2 (security): no stored secrets, per-job least privilege, supply
chain controls above. Section 5 (SOC2 evidence): each release has an
environment approval, provenance and a CI log tied to a commit. Sections
3, 4 and 6 do not apply: no personal data, hiring decision or LLM call. No
processor is added: registries receive only public code.

## Cost impact

- Idle cost: $0. Registries and public-repo Actions minutes are free.
- Marginal cost per release: $0.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| 1 | License for `packages/` (the repo has none) | blocking | MIT for all four packages, LICENSE in each package dir; service code stays unlicensed | Apache-2.0 adds a patent grant and is longer; MIT is what integrators expect from an SDK | License lines of unit 2; all publishing |
| 2 | npm, PyPI and crates.io accounts with 2FA, owned by Rafael | blocking | Accounts in his name, 2FA by authenticator app or security key | A company account later means a transfer; fine at this size | R4 to R6 |
| 3 | Publish 0.1.0 at all, and when | blocking (outward-facing, irreversible) | Before Christmas, ahead of the API deploy | Early names are claimed; a curious installer gets connection errors until deploy | R4 to R6 |
| 4 | npm bin name | default-proceeds | `paperfulpost` | `paperful` is shorter but a second name | 1 |
| 5 | Python import name | default-proceeds | `paperfulpost` | `paperful` reads nicer but collides with the unrelated package | 1 |
| 6 | MCP registry namespace | default-proceeds | `io.github.rafael-kennedy/paperfulpost` | `com.paperfulpost/...` looks more official but needs a stored signing key | 2, 4 |
| 7 | First npm and crates versions without provenance | default-proceeds | Accept; 0.1.1 onward has it | A placeholder version would be permanent junk | 5 |

### Rafael's steps (click paths)

R1 to R3 any time; R4 to R6 after units 1 to 6 merge.

- **R1 npm.** npmjs.com > Sign Up > avatar > Account > Two-Factor
  Authentication > Enable 2FA, mode "Authorization and writes".
- **R2 PyPI.** pypi.org > Register > verify email > Account settings > Add
  2FA with authentication application. Your account > Publishing > Add a
  new pending publisher > GitHub: project `paperfulpost`, owner
  `rafael-kennedy`, repository `paperfulpost`, workflow `release.yml`,
  environment `release` > Add.
- **R3 crates.io, GitHub.** GitHub 2FA on (Settings > Password and
  authentication). crates.io > Log in with GitHub > Account Settings >
  verify email. Repository Settings > Environments > New environment
  `release` > Required reviewers `rafael-kennedy` > Deployment branches and
  tags: Selected, Add rule, Tag `v*` > Save. Settings > Rules > Rulesets >
  New tag ruleset `release tags`, Active, include `v*`, Restrict
  creations, updates, deletions, bypass Repository admin > Create.
- **R4 first publish.** crates.io > Account Settings > API Tokens > New
  Token `first-publish`, expires 1 day, scope `publish-new`, crate
  `paperfulpost` > Generate. On `main`: `npm login`, `pnpm release:first`
  (paste the token at `cargo login`, give npm 2FA codes). Then revoke the
  token.
- **R5 trusted publishers.** npmjs.com/package/paperfulpost > Settings >
  Trusted Publisher > GitHub Actions: `rafael-kennedy`, `paperfulpost`,
  `release.yml`, environment `release` > Set up connection; Publishing
  access > "Require two-factor authentication and disallow tokens" >
  Update. Repeat for `paperfulpost-mcp`. crates.io/crates/paperfulpost >
  Settings > Trusted Publishing > Add, same four values.
- **R6 tag.** `git tag v0.1.0 && git push origin v0.1.0`; Actions >
  release > Review deployments > Approve. PyPI and MCP registry publish;
  npm and crates skip. Later: bump versions, merge, tag, approve.

## ASR history

| Round | File | Verdict |
|---|---|---|

### Rebuttals

_None yet._

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

_None yet._

## Deviations

_Filled during execution._

## Token actuals

_Appended after completion._

Estimate and ratio use input (incl. cache writes) plus output. Cache reads are
recorded separately. See `docs/process/planning.md`.

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|

## Retrospective

_Required if any ratio exceeds 1.5. See `docs/process/token-retrospective.md`._
