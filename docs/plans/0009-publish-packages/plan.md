# Plan 0009: Publish the SDKs, CLI and MCP server as `paperfulpost`

| Field | Value |
|---|---|
| Status | In ASR |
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
this plan they type `npm install paperfulpost`, `pip install
paperfulpost`, `cargo add paperfulpost`, or point an agent at `npx -y
paperfulpost-mcp@0.1.0`, and the MCP server is listed in the official MCP
registry. This repository stays private. A new public repository,
`rafael-kennedy/paperfulpost-sdks`, holds only `packages/`, copied over by
a script as a pull request Rafael reviews. Releases run there, because
signed provenance and a free "Rafael approves" gate exist only on public
repositories. The first publish of each package and every MCP registry
listing run from Rafael's machine. Estimate 1.16M tokens. Money cost:
none. Risk: a publish cannot be undone, so package contents are checked
before anything ships. The packages point at api.paperfulpost.com, which
is not deployed yet; keys work once it is.

## Goals

1. Packages npm `paperfulpost` (SDK and CLI), npm `paperfulpost-mcp`, PyPI
   `paperfulpost`, crates.io `paperfulpost`; every reference follows (docs
   site, quickstart, llms.txt, README, generators, lint, tests, lockfiles).
2. Each publishable: allowlisted files, license, registry README, 0.1.0.
3. A public `paperfulpost-sdks` repository, filled only by
   `pnpm sdks:sync` from this one, whose `release.yml` publishes a `v*`
   tag by trusted publishing (OIDC) with provenance after Rafael approves.
   No long-lived token anywhere.
4. `pnpm release:first` and `pnpm release:mcp-listing` for Rafael's
   machine: first npm and crates publish, and the MCP registry listing.
5. `server.json` and a pinned `npx paperfulpost-mcp@<version>` quickstart
   an agent can follow from llms.txt alone.
6. CI proves every package packs, installs and runs, on every PR, in a job
   of its own.

## Non-goals

- Renaming code symbols (`createPaperful`, `PaperfulError`) or env vars
  (`PAPERFUL_KEY`): not registry names, so renaming is churn. Likewise the
  directories `packages/paperful` and `packages/paperful-mcp`.
- Live keys in the MCP server; deploying the API or docs (plan 0007); an
  npm org; licensing the service code (only `packages/` gets a license).
- Accepting outside contributions in the public repository. It is a
  publishing mirror; its README says issues go to support.

## Approach

**In plain terms.** A registry is a public shelf. The first box needs
Rafael's own login, since the shelf does not yet know the owner. Then each
registry is told "trust releases from this one workflow in the public SDK
repository", which proves itself with a short-lived signed note from
GitHub, not a stored password. The workflow waits for Rafael's click.
The public repository only ever receives code through a pull request
Rafael merges, so agents cannot reach it. Tests open every box first.

**Why a second repository (decision 1, R1-1).** Checked 2026-12-22:
npm attaches provenance only when the source repository is public, and
GitHub offers environment required reviewers and tag rulesets free only on
public repositories (private needs Enterprise for reviewers; plan 0007
decision B6 hit the same wall). In this private repository a pushed branch
could edit `release.yml` and mint an OIDC token the registries accept,
with no click from Rafael. In a public repository that agents cannot push
to, with a protected `release` environment and a `v*` tag ruleset, it
cannot. Rejected: GitHub Team (a per-seat idle fee, and npm still gives no
provenance from a private repository); publishing every release from
Rafael's machine (kept as the fallback below, no provenance).

**Names.**

- npm SDK and CLI: package and single bin `paperfulpost`, so `npx
  paperfulpost login` works uninstalled. Rejected: bin `paperful` (a
  second name; `npx paperful` would fetch whoever later claims npm
  `paperful`).
- Python: distribution and import name `paperfulpost`. Rejected: import
  `paperful`, which the unrelated PyPI `paperful` almost surely ships;
  installing both would silently overwrite one with the other.
- Rust: crate `paperfulpost`, so `use paperfulpost::Paperful;`.
- MCP: npm and bin `paperfulpost-mcp`; `mcpName` `com.paperfulpost/mcp`
  (decision 7, R1-2, below).

**Default base URL** stays `https://api.paperfulpost.com` (already so).
Package READMEs do not say "not deployed yet": a published README is
frozen and would go stale; the docs site says when keys arrive.

**Manifests.** Each gets an allowlist of shipped files (npm `files`:
`dist`, README, LICENSE; hatchling `include`: `src/paperfulpost`; cargo
`include`: `src/**`), `homepage` `https://app.paperfulpost.com/docs`,
`repository` the public `paperfulpost-sdks` (never this private one,
R1-11), keywords, and `publishConfig.access: public` on npm. The MCP
package's `workspace:*` dependency is rewritten to the exact version by
`pnpm pack`, and only that tarball is ever published (`npm publish
<tarball>`, npm 11.5+, which does OIDC). `codegen` keeps `publish =
false`. `tmp/local-seed.json` (a test key) and `.env` fall outside every
allowlist, and a test proves it.

**Pack checks.** `packages/tools/check-packages.mjs`, dependency-free
Node, packs each package (npm tarballs, `uv build`, `cargo package
--list`) into a given directory and fails on anything the Tests section
lists for contents. It is synced to the public repository, so CI here,
the public build job and both hand scripts run the same checks on the
same artifacts they then publish.

**Sync (`pnpm sdks:sync`).** Rafael runs it on his machine from a clean
`main` here. It copies an allowlist (`packages/paperful`,
`packages/paperful-mcp`, `packages/python`, `packages/rust` without
`codegen`, `target`, `tests` fixtures that read `tmp/`, and
`packages/tools`) plus the public scaffolding in `sdk-repo/` (root
`package.json` with only `typescript` and `vitest` as dev dependencies,
`pnpm-workspace.yaml`, a lockfile generated for that tree by `pnpm
install --lockfile-only`, a Rust workspace without `codegen`, README,
LICENSE, `.github/workflows/ci.yml` and `release.yml`) into a fresh
branch of a clone of `paperfulpost-sdks`, refuses any file outside the
allowlist or any `.env*`, `tmp/` or key-shaped content (gitleaks over the
tree), commits with the source commit ID in the message, and opens a pull
request with his `gh` login. The public repository's `ci.yml` (on
`pull_request`, `permissions: contents: read`, no `id-token`) builds and
runs the pack checks; he reads the diff and merges. One way only: nothing
flows back, and a change made in the public repository is overwritten by
the next sync. No agent, token or workflow in this repository can write
there.

**Release workflow** (`sdk-repo/.github/workflows/release.yml`, run in
the public repository on a `v*` tag). `permissions: {}` at the top. The
repository is SHA-1, so `actions/checkout` works (`persist-credentials:
false`).

- `build` (`contents: read`, no `id-token`): the tag reaches shell only via
  `env: TAG: ${{ github.ref_name }}`. Fails unless the tagged commit is an
  ancestor of `origin/main` (R1-7) and `TAG` equals every manifest
  version. Setup actions have no `cache:` (R1-3). `pnpm install
  --frozen-lockfile --ignore-scripts` (the tree holds only the packages,
  and `tsc` needs no install scripts). `uv` comes from
  `astral-sh/setup-uv` pinned by SHA with a pinned version; any other
  download is a pinned version checked against a SHA-256 written in the
  workflow. `mcp-publisher` is not used in CI. Rust: `cargo package
  --locked`, which compiles the packaged crate (R1-4). Then
  `check-packages.mjs` and upload of the npm tarballs, the wheel and
  sdist, and the `.crate` file.
- Publish jobs, each `needs: build`, `environment: release` (Rafael
  approves), only `contents: read` and `id-token: write`; npm and PyPI
  check out nothing and publish the downloaded artifacts:
  - `npm`: Node 24 (pinned), `npm publish <tarball> --access public
    --ignore-scripts`, SDK before MCP; provenance automatic.
  - `pypi`: `pypa/gh-action-pypi-publish` on the artifacts, attestations
    on.
  - `crates`: `rust-lang/crates-io-auth-action` trades OIDC for a
    30-minute token; cargo needs the source, so it checks out the commit
    SHA the build job checked (and runs none of it), then `cargo publish --locked --no-verify -p
    paperfulpost` (R1-4). `--no-verify` skips the compile, so no
    dependency build script or proc macro runs while the token exists;
    the build job already compiled the identical package.

Each publish skips a version the registry already has, so the first tag
is safe after Rafael's hand publish. Rejected: stored `NPM_TOKEN` or
`CARGO_REGISTRY_TOKEN` secrets (the usual way packages get hijacked).

New dependencies (checklist section 2), all pinned by commit SHA:
`actions/checkout`, `actions/upload-artifact` and
`actions/download-artifact` (move built files between jobs, so the
token-holding jobs never build); `pnpm/action-setup`, `actions/setup-node`,
`astral-sh/setup-uv`, `dtolnay/rust-toolchain` (already used by
`ci.yml`); `pypa/gh-action-pypi-publish` (PyPI's own trusted publishing
client); `rust-lang/crates-io-auth-action` (crates.io's own OIDC
exchange). `mcp-publisher` runs only on Rafael's machine, a pinned release
checked against a SHA-256 in the script.

**MCP registry listing (R1-2).** Checked 2026-12-22: the registry's
GitHub OIDC login (`mcp-publisher login github-oidc`) reads only the
token's `repository_owner` claim and grants `io.github.<owner>/*`; it
does not check repository, workflow, ref or environment
([registry auth source](https://pkg.go.dev/github.com/modelcontextprotocol/registry@v1.2.2/internal/api/handlers/v0/auth);
the 2026 advisory CVE-2026-44428 describes the same owner-only check).
So any workflow in any of Rafael's repositories, this private one
included, could rewrite an `io.github.rafael-kennedy/*` listing. The
plan uses the domain namespace instead: `com.paperfulpost/mcp`, proven by
a DNS TXT record on `paperfulpost.com` (Cloudflare zone, plan 0007 R2).
The Ed25519 key is generated on Rafael's machine and lives only in his
password manager. `pnpm release:mcp-listing` runs on his machine after a
release: it reads the key at a hidden prompt, runs `mcp-publisher login
dns` and `publish` with `server.json` from the released tag, then
`mcp-publisher logout`, and prints the listing it fetched back from the
registry. No workflow publishes to the MCP registry, and no workflow
anywhere requests `id-token` for it. Residual: someone holding Rafael's
GitHub account could still publish an `io.github.rafael-kennedy/...`
look-alike; docs name only `com.paperfulpost/mcp`.

**First publish.** `pnpm release:first` on Rafael's machine, from a clean
clone of `paperfulpost-sdks` at `origin/main` (refuses a dirty tree or
another HEAD), runs `check-packages.mjs` into a temp directory, shows each
file list and asks y/N, then `npm publish <tarball> --ignore-scripts` on
those same checked tarballs, SDK then MCP (npm asks his 2FA code), and
`cargo publish --locked --no-verify` with a token he gives `cargo login`
(the check already compiled it). `npm logout` and `cargo logout` run in
one `finally`, even on failure (R1-8). PyPI's "pending publisher" lets
its first release come from the workflow, so no PyPI token ever exists.
First npm and crates versions lack provenance; later ones have it.
Rejected: a `0.0.0` placeholder (permanent).

**Breach detection (R1-9).** npm, PyPI and crates.io email the owner on
every publish; Rafael's address receives them, and the Releasing section
says: a version he did not approve means deprecate (npm), yank (PyPI,
crates.io), remove the trusted publishers, revoke any token, and check the
public repository's Actions log and the MCP listing.

**Docs.** sdks.md, cli.md, mcp.md, quickstart.md and index.md gain
per-language install lines and drop "not published". mcp.md leads with an
`mcpServers` entry running `npx -y paperfulpost-mcp@<version>` with
`PAPERFUL_KEY` and `PAPERFUL_MCP_FILES_DIR`, and the `claude mcp add`
equivalent; `<version>` and `server.json`'s package version are rendered
from the manifest version, so a release never reaches configured agents
until the docs move (R1-10). index.md gains a "For agents" block
(install, key, one call) so llms.txt's first page suffices. Until deploy,
quickstart step 1 keeps the local stack and says hosted test keys arrive
with launch.

### If Rafael picks "publish from your Mac" (decision 1, option 2)

- No public repository, no `sdk-repo/`, no `sdks:sync`, no `release.yml`
  and no trusted publishers. Units 4 and 5 shrink to one script;
  estimate drops about 150k.
- `pnpm release` runs on his machine from a clean `main` here, for every
  version: `check-packages.mjs`, y/N per file list, `npm publish
  <tarball> --ignore-scripts` with 2FA, `uv publish` with a PyPI token
  scoped to the project (the very first upload needs an account-wide
  token, deleted right after), `cargo publish --locked --no-verify` with a
  1-day token; `npm logout`, `cargo logout` and token deletion in one
  `finally`. The MCP listing step is unchanged.
- No provenance or attestations on any version; manifests carry no
  `repository` field. Compliance evidence is his own release log entry
  per version, as with `deploy:production`.

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Rename: package names, bin names, Python module move to `paperfulpost`, crate rename; generator-config.yaml, render-python-client.ts, render-rust-snippets.ts, docs-examples.ts; knip, ESLint, vitest aliases, tsconfig, cspell; README; regenerate SDKs and lockfiles; existing tests pass | Sonnet | Mechanical rename with drift tests and typecheck as the net | 160k |
| 2 | Publishable manifests: fields and allowlists above, per-package README and LICENSE, server.json, `mcpName`, version check | Sonnet | Follows registry docs; unit 3's checks catch mistakes | 80k |
| 3 | `check-packages.mjs`, `pnpm test:packages`, its tests and the `packages` CI job (below) | Sonnet | Test code over CLI output, clear assertions | 120k |
| 4 | `sdk-repo/` scaffolding: public `ci.yml`, `release.yml`, root manifests; `release-workflow.test.ts` | Opus | Supply-chain boundary: one wrong `permissions` line or job layout hands a registry credential to build code, and nothing fails visibly | 150k |
| 5 | `pnpm sdks:sync` and its test | Opus | Decides what leaves the private repository; an allowlist mistake publishes private code forever | 110k |
| 6 | `release:first`, `release:mcp-listing`, README "Releasing" section with Rafael's steps and breach response | Opus | Runs irreversible publishes; ordering and abort-on-doubt checks are easy to get subtly wrong | 100k |
| 7 | Docs site: install lines, pinned MCP quickstart, "For agents" block; `install-commands.test.ts`; docs-site test updates | Sonnet | Prose following an existing site | 80k |
| 8 | ASR rounds (expected 3, 1 spent) | Opus | Plan touches external data flows (publishing) and supply chain | 240k |
| 9 | Verification rounds (expected 2) | Opus | Same trigger | 120k |
| | **Total** | | | **1,160k** |

Units 1, 2, 3 run in order; 4, 5, 6 and 7 run in parallel after 3.
Decision 1 gates 4 and 5; until it holds, 1 to 3, 6 and 7 proceed.

## Data model changes

None. No table, field or API shape changes, so no generator change beyond
the package-name settings in unit 1.

## Tests

Vitest integration tests in `src/devtools/`. Those marked **pack** build
and install packages, so they run only under `pnpm test:packages`, in a
separate CI job `packages` in `ci.yml`, not in `pnpm test` (R1-6). The
public repository's `ci.yml` and `build` job run `check-packages.mjs`
directly.

- **pack** `package-contents.test.ts`, npm: runs `check-packages.mjs`.
  Alarms on: a file outside the allowlist (any `src/`, `*.test.*`, `tmp/`,
  `.env`), a missing `dist` entry named by `exports` or `bin`, a missing
  README or LICENSE, `private` present, a `workspace:` range left in the
  packed MCP manifest, a bin without a `#!/usr/bin/env node` line.
- **pack** same file, install smoke: installs both tarballs into a temp
  project with `pnpm add --offline --ignore-scripts` from the store the
  job's `pnpm install --frozen-lockfile` filled, so only locked versions
  resolve and no script runs; runs `paperfulpost --help` and sends MCP
  `tools/list` to `paperfulpost-mcp` over stdio. Alarms on: a broken bin,
  an unresolvable `exports` path, a runtime import of a dev dependency.
- **pack** same file, Python: `uv build`; a venv filled from `uv export
  --frozen` with `--require-hashes --only-binary :all:` (locked, no build
  scripts), then the wheel with `--no-deps`, and an import. Alarms on: tests shipped, `_generated` or `py.typed` missing,
  a top-level module other than `paperfulpost`.
- **pack** same file, Rust: `cargo package --list` and `cargo package
  --locked`. Alarms on `target/`, tests or codegen shipped, a missing
  generated module, a package that does not compile alone.
- `package-versions.test.ts`: one version across four manifests,
  `server.json` and the docs' pinned MCP version; `server.json`'s name is
  `com.paperfulpost/mcp` and matches `mcpName` and the package name.
  Alarms on a listing the registry would reject or stale pinned docs.
- `release-workflow.test.ts`: parses `sdk-repo/.github/workflows/*.yml`.
  Alarms on: any `secrets.` reference other than `GITHUB_TOKEN`; a
  top-level permission other than `{}`; `id-token: write` on any job
  outside the three publish jobs, or in `ci.yml` at all; a publish job not
  in environment `release` or without `needs: build`; an action not
  pinned to a 40-character SHA; any `cache:` key (R1-3); `pnpm install`
  without `--frozen-lockfile` and `--ignore-scripts`; a `curl` or `wget`
  not followed by a `sha256sum -c` in the same step (R1-3); `${{` inside a
  `run:` (R1-7); a `build` job without the ancestor-of-`origin/main`
  check (R1-7); a `crates` job whose `cargo publish` lacks `--no-verify`
  or that runs `cargo build`, `cargo test` or `cargo package` (R1-4); any
  `mcp-publisher` step (R1-2). Also: no workflow in this private
  repository requests `id-token`.
- `sdks-sync.test.ts`: syncs a fixture tree into a temp git repository.
  Alarms on: a file outside the allowlist copied, `.env*`, `tmp/` or
  `codegen` copied, the public tree failing `check-packages.mjs`.
- `install-commands.test.ts` (R1-5): over `docs-site/**` (generated
  reference pages and llms.txt included), every package README, the root
  README, `sdk-repo/README.md` and `paperfulpost --help` output, finds
  install and exec commands (`npm i`, `npm install`, `pnpm add`, `npx`,
  `pip install`, `uv add`, `uv pip install`, `cargo add`, MCP `args`).
  Alarms on: a package name `paperful` not followed by `post`, any
  `@paperful/`, or an MCP command without a pinned version. Narrow on
  purpose: it only reads command lines, not prose or code symbols.
- `docs-site.test.ts` (extended): no page says "not published"; its old
  `npx paperful` guard is replaced by the test above.

No Playwright tests (no browser change).

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Package source and built artifacts | `public` | Anyone | `sdks:sync` (via Rafael's merge), release workflow, Rafael's first publish | Registry and Actions logs | Forever (registries and the public repository keep them) |
| GitHub OIDC token | Secret, short-lived | npm, PyPI, crates.io | Public repository's publish jobs | No (masked) | Minutes |
| crates.io first-publish token | Secret | Rafael's cargo | Rafael | No | Logged out after first publish; 1-day expiry, `publish-new` scope, crate `paperfulpost` only |
| MCP registry DNS signing key (Ed25519) | Secret | `mcp-publisher` on Rafael's machine | Rafael | No | Password manager; rotate by replacing the TXT record |

No personal data; no product authn or authz change. New external calls:
the four registries, from the public repository's release jobs and
Rafael's machine only; GitHub, from `sdks:sync` with his own login.

What leaves the private repository: only the sync allowlist, reviewed as
a pull request diff before it is public. Public is permanent (forks,
caches), so the allowlist is a test, and gitleaks runs on the synced tree.

Supply chain: provenance (npm) and attestations (PyPI) tie releases to a
public commit; 2FA on every account; npm set to "require 2FA and disallow
tokens"; actions pinned by SHA; the build job has no cache, no install
scripts and checksum-pinned downloads; publish jobs run no build code
(crates publishes with `--no-verify`); Rafael approves each release in
environment `release` (required reviewer, tag-only deployment rule); a
tag ruleset limits `v*` to him; only he can push to or merge in the
public repository; Actions on fork pull requests need his approval. The
MCP listing uses a domain key only he holds (R1-2). Breach detection: the
registries' publish emails and the response steps above (R1-9).

## Compliance impact

Section 2 (security): no stored CI secrets, per-job least privilege,
supply chain controls and breach detection above, new dependencies named.
Section 5 (SOC2 evidence): each release has an environment approval by
Rafael, provenance and a public CI log tied to a commit, and each sync a
merged pull request. Sections 3, 4 and 6 do not apply: no personal data,
hiring decision or LLM call. No processor is added: registries and the
public repository receive only public code.

## Cost impact

- Idle cost: $0. Public repositories, their environments, rulesets and
  Actions minutes are free; the registries are free.
- Marginal cost per release: $0.
- Rejected alternative with cost: GitHub Team, a per-seat monthly fee.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| 1 | Where releases run (R1-1; on his card) | blocking | New public repository `rafael-kennedy/paperfulpost-sdks` holding only `packages/`, filled one way by `pnpm sdks:sync` as a pull request he merges; releases there with trusted publishing, provenance, `release` environment with him as required reviewer, tag ruleset | (2) Publish from his Mac each release: no public code, no provenance, a token per release (section above). (3) GitHub Team: per-seat idle fee, and still no npm provenance from a private repository | 4, 5; R3, R5, R6 |
| 2 | License for `packages/` (the repo has none; on his card) | blocking | MIT for `packages/` only, LICENSE in each package and the public repository root; service code stays unlicensed | Apache-2.0 adds a patent grant and is longer; MIT is what integrators expect from an SDK | License lines of unit 2; all publishing |
| 3 | npm, PyPI and crates.io accounts with 2FA, owned by Rafael | blocking | Accounts in his name, 2FA by authenticator app or security key | A company account later means a transfer; fine at this size | R4 to R6 |
| 4 | Publish 0.1.0 at all, and when | blocking (outward-facing, irreversible) | Before Christmas, ahead of the API deploy | Early names are claimed; a curious installer gets connection errors until deploy | R4 to R6 |
| 5 | npm bin name | default-proceeds | `paperfulpost` | `paperful` is shorter but a second name | 1 |
| 6 | Python import name | default-proceeds | `paperfulpost` | `paperful` reads nicer but collides with the unrelated package | 1 |
| 7 | MCP registry namespace (R1-2) | default-proceeds | `com.paperfulpost/mcp` by DNS key on his machine, listed by hand | `io.github.rafael-kennedy/...` needs no key, but any workflow in any of his repositories could rewrite it | 2, 6 |
| 8 | First npm and crates versions without provenance | default-proceeds | Accept; 0.1.1 onward has it | A placeholder version would be permanent junk | 6 |

### Rafael's steps (click paths)

R1 to R3 any time; R4 to R7 after units 1 to 7 merge. Do R2 and R6
close together: until PyPI has the first release, anyone could claim the
name and void the pending publisher.

- **R1 npm.** npmjs.com > Sign Up > avatar > Account > Two-Factor
  Authentication > Enable 2FA, mode "Authorization and writes".
- **R2 PyPI.** pypi.org > Register > verify email > Account settings > Add
  2FA with authentication application. Your account > Publishing > Add a
  new pending publisher > GitHub: project `paperfulpost`, owner
  `rafael-kennedy`, repository `paperfulpost-sdks`, workflow
  `release.yml`, environment `release` > Add.
- **R3 GitHub, crates.io.** GitHub 2FA on (Settings > Password and
  authentication). New repository `paperfulpost-sdks`, Public, no
  template, default (SHA-1) object format > Create. Its Settings >
  Actions > General > "Require approval for all external contributors" >
  Save. Settings > Branches > Add rule `main`: require a pull request,
  restrict pushes to `rafael-kennedy` > Create. Settings > Environments >
  New environment `release` > Required reviewers `rafael-kennedy` >
  Deployment branches and tags: Selected, Add rule, Tag `v*` > Save.
  Settings > Rules > Rulesets > New tag ruleset `release tags`, Active,
  include `v*`, Restrict creations, updates, deletions, bypass Repository
  admin > Create. crates.io > Log in with GitHub > Account Settings >
  verify email. `pnpm sdks:sync` here, review the pull request, merge.
  `release:first` reads these settings with `gh api` and stops if the
  environment has no required reviewer or no tag rule.
- **R4 first publish.** crates.io > Account Settings > API Tokens > New
  Token `first-publish`, expires 1 day, scope `publish-new`, crate
  `paperfulpost` > Generate. In a clone of `paperfulpost-sdks` on
  `main`: `npm login`, `pnpm release:first` (paste the token at `cargo
  login`, give npm 2FA codes). Then revoke the token.
- **R5 trusted publishers.** npmjs.com/package/paperfulpost > Settings >
  Trusted Publisher > GitHub Actions: `rafael-kennedy`,
  `paperfulpost-sdks`, `release.yml`, environment `release` > Set up
  connection; Publishing access > "Require two-factor authentication and
  disallow tokens" > Update. Repeat for `paperfulpost-mcp`.
  crates.io/crates/paperfulpost > Settings > Trusted Publishing > Add,
  same four values.
- **R6 tag.** In the `paperfulpost-sdks` clone: `git tag v0.1.0 && git
  push origin v0.1.0`; Actions > release > Review deployments > Approve.
  PyPI publishes; npm and crates skip. Later: bump versions here, merge,
  `pnpm sdks:sync`, merge there, tag, approve.
- **R7 MCP listing.** Once: `pnpm release:mcp-listing --init` prints a
  new key (save it in the password manager) and the TXT record; Cloudflare
  > paperfulpost.com > DNS > Add record, TXT, name `@`, the printed value
  > Save. Each release: `pnpm release:mcp-listing`, paste the key at the
  prompt, check the printed listing.

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | CHANGES REQUIRED (1 blocker, 5 majors, 5 minors) |

Round 1. R1-1 became blocking decision 1, already put to Rafael; the plan
is written around the recommended option, with the fallback stated. All
other findings fixed in the plan:

| ID | Where fixed |
|---|---|
| R1-1 (blocker) | Approach ("Why a second repository", Sync, Release workflow, "If Rafael picks publish from your Mac"), decision 1, R3 checks in `release:first`, Security, Compliance and Cost wording |
| R1-2 | Approach (MCP registry listing): registry checks only `repository_owner` (cited); domain namespace `com.paperfulpost/mcp`, key on Rafael's machine, listed by hand; decision 7; R7; workflow test forbids `mcp-publisher` and stray `id-token` |
| R1-3 | Release workflow `build`: no cache, `--frozen-lockfile --ignore-scripts` on a tree holding only the packages, SHA-pinned actions and checksum-pinned downloads; dependencies named; workflow test |
| R1-4 | `cargo package --locked` in `build`, `cargo publish --no-verify` in `crates` and in `release:first`; workflow test |
| R1-5 | Tests: `install-commands.test.ts` over docs, llms.txt, READMEs and `--help` |
| R1-6 | Tests: pack and install tests only under `pnpm test:packages` in CI job `packages`, offline from the locked store with scripts off; Python by hashes |
| R1-7 (minor) | `build` checks ancestor of `origin/main`; tag via `env`; workflow test |
| R1-8 (minor) | First publish: checked tarballs with `--ignore-scripts`; `npm logout` and `cargo logout` in one `finally` |
| R1-9 (minor) | Approach (Breach detection), Security, README "Releasing" |
| R1-10 (minor) | Docs and `server.json` pin the version; `package-versions.test.ts` |
| R1-11 (minor) | Manifests: `homepage` the docs site, `repository` the public repository |

ASR out-of-scope note on the R2 to R6 window is now a line in Rafael's
steps.

### Rebuttals

_None._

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
