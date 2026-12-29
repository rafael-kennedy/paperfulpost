# Plan 0009: Publish the SDKs, CLI and MCP server as `paperfulpost`

| Field | Value |
|---|---|
| Status | Done |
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
a script Rafael runs and confirms, as a pull request he merges. Releases run there, because
signed provenance and a free "Rafael approves" gate exist only on public
repositories. The first publish of each package and every MCP registry
listing run from Rafael's machine. Estimate 1.24M tokens. Money cost:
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
   No long-lived token in CI.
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
Code reaches the public repository only when Rafael confirms a sync on his
machine with a token he types, and lands on `main` only through a pull
request he merges. Tests open every box first.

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
  paperfulpost@<version> login` works uninstalled. Rejected: bin `paperful` (a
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
<tarball>`, npm 11.5+, which does OIDC). `paperfulpost-mcp` ships an `npm-shrinkwrap.json` generated from the
locked versions, so `npx` installs exactly what was tested (R2-7).
`codegen` keeps `publish = false`. `tmp/local-seed.json` (a test key) and `.env` fall outside every
allowlist, and a test proves it.

**Self-contained packages (R2-5, unit 1).** `packages/rust/Cargo.toml`
loses its `[workspace]`; `codegen` becomes its own workspace with its own
lockfile and stays private (its generated output is already committed),
so `packages/rust/Cargo.lock` covers only the SDK crate. The npm packages'
tsconfigs become standalone (no `extends` to the private root). Python's
`build-system.requires` pins `hatchling` to one version, and
`packages/python/build-constraints.txt` holds it with hashes; every
`uv build` here, in the public repository and on Rafael's machine runs
`uv build --build-constraint build-constraints.txt --require-hashes`
(R2-4).

**Pack checks.** `packages/tools/check-packages.mjs`, dependency-free
Node, packs each package (npm tarballs, `uv build`, `cargo package
--list`) into a given directory and fails on anything the Tests section
lists for contents. It is synced to the public repository, so CI here,
the public build job and both hand scripts run the same checks on the
same artifacts they then publish.

**Sync (`pnpm sdks:sync`).** Rafael runs it on his machine here. It
takes a commit on `origin/main` (default its tip) and exports only files
tracked at that commit with `git archive <sha> -- <allowlist>`, never the
working tree, so gitignored `node_modules`, `__pycache__`, `dist/` or
scratch files cannot leave (R2-1). Allowlist: `packages/paperful`,
`packages/paperful-mcp`, `packages/python`, `packages/rust` without
`codegen` and test fixtures that read `tmp/`, `packages/tools`, and the
scaffolding in `sdk-repo/`: root `package.json` (`packageManager`
`pnpm@<version>+sha512.<hash>` for corepack, R2-4; dev dependencies
`typescript`, `vitest` and `@types/node` at this repository's locked
versions), `pnpm-workspace.yaml`, a root `vitest.config.ts` (no
aliases, no global setup, R3-4), README, LICENSE, the MCP public key
(R3-3), `scripts/` (the
`release:first` and `release:mcp-listing` scripts), and
`.github/workflows/ci.yml` and `release.yml`. It refuses any path outside
the allowlist, any `.env*` or `tmp/`, and key-shaped content (gitleaks
over the tree). No root `Cargo.toml`: cargo runs in `packages/rust`
(`--manifest-path packages/rust/Cargo.toml`) in public CI, `build`,
`crates` and the hand scripts, so its `Cargo.lock` travels as is (R3-6).
In the public tree the MCP package resolves `paperful*` imports to the
SDK's `dist/`, so public CI, `build` and `check-packages.mjs` build the
SDK before typechecking or testing the MCP package (R3-4).

Lockfiles come from this repository's locked versions, never a fresh
resolution (R2-3): `pnpm-lock.yaml` is this repository's lockfile
filtered to the public importers (unit 5 picks `pnpm deploy` output or a
filtered lockfile); `packages/rust/Cargo.lock` and
`packages/python/uv.lock` travel as is. A test asserts every package
in the public lockfiles resolves to the same version as here.

The script writes the tree to a fresh `sync/<sha>` branch of a temp clone
of `paperfulpost-sdks` and commits with the source commit ID. **Pushing
that branch is the publication point** (R2-1): a pushed branch, and the
`refs/pull/N/head` a pull request leaves, are public and permanent. So the
review that matters is the local one before the push: the script prints
the full file list and `git diff --stat` against the public `main` (on
the first sync, `main` holds only GitHub's README, which the sync
replaces, R3-2) and pushes only after Rafael types `y` (he opens the full
diff when the stat surprises him). The push uses a fine-grained GitHub
token scoped to `paperfulpost-sdks` only, Contents write and Workflows
write (the allowlist holds workflow files), no Pull requests and no
Administration (R2-2, R3-1), read at a hidden prompt, passed to `git
push` through the environment and never written to disk. The script
pushes only `refs/heads/sync/*`; it never pushes `main`, never creates
tags and never opens or merges a pull request, and `sdks-sync.test.ts`
asserts that from the git commands it runs. It prints the compare URL;
Rafael opens the pull request in the browser, the public `ci.yml` checks
it, and he merges it. One way only:
nothing flows back, and a change made in the public repository is
overwritten by the next sync. No workflow or agent holds a token for it;
the sync token is Rafael's, typed per sync (R4-1).

**Release workflow** (`sdk-repo/.github/workflows/release.yml`, run in
the public repository on a `v*` tag). `permissions: {}` at the top. The
repository is SHA-1, so `actions/checkout` works (`persist-credentials:
false`).

- `build` (`contents: read`, no `id-token`): the tag reaches shell only via
  `env: TAG: ${{ github.ref_name }}`. Fails unless the tagged commit is an
  ancestor of `origin/main` (R1-7) and `TAG` equals every manifest
  version. Setup actions have no `cache:` (R1-3). pnpm comes from
  corepack, which checks the `packageManager` hash (R2-4); `pnpm install
  --frozen-lockfile --ignore-scripts` (the tree holds only the packages,
  and `tsc` needs no install scripts). `uv` comes from
  `astral-sh/setup-uv` pinned by SHA with a pinned version; any other
  download (`cargo-audit`) is a pinned version checked against a SHA-256
  written in the workflow. `mcp-publisher` is not used in CI. Audits
  (R2-3): `pnpm audit --audit-level high`, `uv run --frozen pip-audit`,
  `cargo audit`; the public `ci.yml` runs the same three. Rust: `cargo
  package --locked`, which compiles the packaged crate (R1-4). Then
  `check-packages.mjs` and upload of the npm tarballs, the wheel and
  sdist, and the `.crate` file.
- Publish jobs, each `needs: build`, `environment: release` (Rafael
  approves), only `contents: read` and `id-token: write`; npm and PyPI
  check out nothing and publish the downloaded artifacts:
  - `npm`: a pinned Node 24 release whose bundled npm is 11.5.1 or later
    (trusted publishing needs it); the job fails unless `npm --version`
    is at least that (R2-10). `npm publish <tarball> --access public
    --ignore-scripts`, SDK before MCP; provenance automatic.
  - `pypi`: `pypa/gh-action-pypi-publish` on the artifacts, attestations
    on.
  - `crates`: `rust-lang/crates-io-auth-action` trades OIDC for a
    30-minute token; cargo needs the source, so it checks out the commit
    SHA the build job checked (and runs none of it), runs `cargo package
    --locked --no-verify` (no build code), fails unless its SHA-256 equals
    the downloaded `.crate` (R2-9), then `cargo publish --locked
    --no-verify -p paperfulpost` (R1-4). `--no-verify` skips the
    compile, so no dependency build script or proc macro runs while the
    token exists; the build job compiled the same bytes.

Each publish skips a version the registry already has, so the first tag
is safe after Rafael's hand publish. Rejected: stored `NPM_TOKEN` or
`CARGO_REGISTRY_TOKEN` secrets (the usual way packages get hijacked).

New dependencies (checklist section 2), all pinned by commit SHA:
`actions/checkout`, `actions/upload-artifact` and
`actions/download-artifact` (move built files between jobs, so the
token-holding jobs never build); `actions/setup-node`,
`astral-sh/setup-uv`, `dtolnay/rust-toolchain` (already used by
`ci.yml`; pnpm comes from corepack, not `pnpm/action-setup`);
`pypa/gh-action-pypi-publish` (PyPI's own trusted publishing
client); `rust-lang/crates-io-auth-action` (crates.io's own OIDC
exchange); `cargo-audit` (RustSec's advisory checker, a pinned release
binary checked against a SHA-256); `hatchling`, pinned by hash.
`mcp-publisher` runs only on Rafael's machine, a pinned release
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
release, from his `paperfulpost-sdks` clone at the released tag, so the
code holding the key is code he merged (R2-2): it reads the key at a hidden prompt, runs `mcp-publisher login
dns` and `publish` with `server.json` from the released tag, then
`mcp-publisher logout`, and prints the listing it fetched back from the
registry. It also fetches the domain's TXT records and fails on any MCP
key other than the expected public key, committed in `sdk-repo/` (R2-8).
No workflow publishes to the MCP registry, and no workflow
anywhere requests `id-token` for it. Residual: someone holding Rafael's
GitHub account could still publish an `io.github.rafael-kennedy/...`
look-alike; docs name only `com.paperfulpost/mcp`. Anyone who can edit
the `paperfulpost.com` zone can add a key and rewrite the listing, so no
API token may hold Zone DNS edit (plan 0007's Cloudflare token is checked
in unit 6 and the breach steps say so); the TXT check above catches a
stray key at the next release.

**Tool check (R3-5).** `sdks:sync`, `release:first` and
`release:mcp-listing` first check for the tools they call (`git`,
`gitleaks`, Node with corepack, `uv`, `cargo`; no `gh`, R4-1) and stop
with a message naming the missing one.

**First publish.** `pnpm release:first` on Rafael's machine, from a clean
clone of `paperfulpost-sdks` at `origin/main` (refuses a dirty tree,
another HEAD, or a commit whose public `ci` run has not concluded
`success`, read without a token; the `main` ruleset requires the `checks`
status check, V1-1), in this order (R2-6): `pnpm install --frozen-lockfile
--ignore-scripts`; `check-packages.mjs` into a temp directory, which
compiles everything; `pnpm audit --audit-level high`, `pip-audit` and
`cargo audit`, and a refusal if `~/.cargo/config.toml` or `~/.npmrc` now
sets a credential provider or token helper (V1-1, V1-2); each file list
and y/N; only then `npm login` and
`cargo login` (a token he pastes), so no registry credential exists while
third-party code compiles; `npm publish <tarball> --ignore-scripts` on
those same checked tarballs, SDK then MCP (npm asks his 2FA code), and
`cargo publish --locked --no-verify`. `npm logout` and `cargo logout` run
in one `finally`, even on failure (R1-8). PyPI's "pending publisher" lets
its first release come from the workflow, so no PyPI token ever exists.
First npm and crates versions lack provenance; later ones have it.
Rejected: a `0.0.0` placeholder (permanent).

**Breach detection (R1-9).** npm, PyPI and crates.io email the owner on
every publish; Rafael's address receives them, and the Releasing section
says: a version he did not approve means deprecate (npm), yank (PyPI,
crates.io), remove the trusted publishers, revoke any token (the sync
token included), and check the public repository's Actions log, the MCP
listing and the `paperfulpost.com` TXT records and who can edit them.

**Docs.** sdks.md, cli.md, mcp.md, quickstart.md and index.md gain
per-language install lines and drop "not published". mcp.md leads with an
`mcpServers` entry running `npx -y paperfulpost-mcp@<version>` with
`PAPERFUL_KEY` and `PAPERFUL_MCP_FILES_DIR`, and the `claude mcp add`
equivalent; CLI lines read `npx paperfulpost@<version>` (R2-7);
`<version>` and `server.json`'s package version are rendered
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
  version, with the same order as `release:first`: frozen install,
  `check-packages.mjs`, y/N per file list, then logins, `npm publish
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
| 1 | Rename: package names, bin names, Python module move to `paperfulpost`, crate rename; self-contained packages (own Rust workspace for `codegen`, standalone tsconfigs, pinned `hatchling`); generator-config.yaml, render-python-client.ts, render-rust-snippets.ts, docs-examples.ts; knip, ESLint, vitest aliases, tsconfig, cspell; README; regenerate SDKs and lockfiles; existing tests pass | Sonnet | Mechanical rename with drift tests and typecheck as the net | 180k |
| 2 | Publishable manifests: fields and allowlists above, per-package README and LICENSE, server.json, `mcpName`, MCP `npm-shrinkwrap.json`, version check | Sonnet | Follows registry docs; unit 3's checks catch mistakes | 80k |
| 3 | `check-packages.mjs`, `pnpm test:packages`, its tests and the `packages` CI job (below) | Sonnet | Test code over CLI output, clear assertions | 120k |
| 4 | `sdk-repo/` scaffolding: public `ci.yml`, `release.yml`, root manifests; `release-workflow.test.ts` | Opus | Supply-chain boundary: one wrong `permissions` line or job layout hands a registry credential to build code, and nothing fails visibly | 170k |
| 5 | `pnpm sdks:sync`, lockfile derivation and its test | Opus | Decides what leaves the private repository; an allowlist mistake publishes private code forever | 150k |
| 6 | `release:first`, `release:mcp-listing`, README "Releasing" section with Rafael's steps and breach response | Opus | Runs irreversible publishes; ordering and abort-on-doubt checks are easy to get subtly wrong | 100k |
| 7 | Docs site: install lines, pinned MCP quickstart, "For agents" block; `install-commands.test.ts`; docs-site test updates | Sonnet | Prose following an existing site | 80k |
| 8 | ASR rounds (expected 3, 3 spent) | Opus | Plan touches external data flows (publishing) and supply chain | 240k |
| 9 | Verification rounds (expected 2) | Opus | Same trigger | 120k |
| | **Total** | | | **1,240k** |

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
  packed MCP manifest, a bin without a `#!/usr/bin/env node` line, an
  MCP tarball without `npm-shrinkwrap.json` or whose versions differ from
  the lockfile (R2-7).
- **pack** same file, install smoke: installs both tarballs into a temp
  project with `pnpm add --offline --ignore-scripts` from the store the
  job's `pnpm install --frozen-lockfile` filled, so only locked versions
  resolve and no script runs; runs `paperfulpost --help` and sends MCP
  `tools/list` to `paperfulpost-mcp` over stdio. Alarms on: a broken bin,
  an unresolvable `exports` path, a runtime import of a dev dependency.
- **pack** same file, Python: `uv build --build-constraint
  build-constraints.txt --require-hashes`; a venv filled from `uv export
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
  Alarms on: `ci.yml` triggered by anything but `pull_request` and `push`
  to `main`, or `release.yml` by anything but `push` of `v*` tags (no
  `pull_request_target` or `workflow_run`, R2-10); any `secrets.`
  reference other than `GITHUB_TOKEN`; top-level permissions other than
  `{}` in `release.yml` or `contents: read` in `ci.yml`; `id-token: write` on any job
  outside the three publish jobs, or in `ci.yml` at all; a publish job not
  in environment `release` or without `needs: build`; an action not
  pinned to a 40-character SHA; any `cache:` key (R1-3); `pnpm install`
  without `--frozen-lockfile` and `--ignore-scripts`; `pnpm/action-setup`
  (pnpm comes from corepack); `uv build` without `--build-constraint` and
  `--require-hashes` (R2-4); `ci.yml` or `build` missing `pnpm audit`,
  `pip-audit` or `cargo audit` (R2-3); an `npm` job without the `npm
  --version` check (R2-10); a `curl` or `wget`
  not followed by a `sha256sum -c` in the same step (R1-3); `${{` inside a
  `run:` (R1-7); a `build` job without the ancestor-of-`origin/main`
  check (R1-7); a `crates` job whose `cargo publish` or `cargo package`
  lacks `--no-verify`, that skips the SHA-256 comparison with the
  downloaded `.crate`, or that runs `cargo build` or `cargo test` (R1-4,
  R2-9); any
  `mcp-publisher` step (R1-2). Also: no workflow in this private
  repository requests `id-token`.
- **pack** `sdks-sync.test.ts` (R2-1, R2-5): runs the real export (`git
  archive` of the current `HEAD`) into a temp directory, with a stub in
  place of `git push` that records the commands. Alarms on: a
  path outside the allowlist expansion of `git ls-files`, any gitignored,
  `.env*`, `tmp/` or `codegen` path; a public lockfile entry whose
  resolved version differs from this repository's (R2-3); a push to any
  ref but `refs/heads/sync/*`, any push of `main` or a tag, or `git tag`
  at all (R2-2), or any `gh` call (R3-1). Then, in the temp tree, `pnpm install --frozen-lockfile
  --ignore-scripts`, an SDK build, typecheck, the packages' tests and
  `check-packages.mjs` (TypeScript build, `uv build`, `cargo package
  --locked`) must pass, so a tree that will not build fails here, not at
  Rafael's first sync.
- `install-commands.test.ts` (R1-5): over `docs-site/**` (generated
  reference pages and llms.txt included), every package README, the root
  README, `sdk-repo/README.md` and `paperfulpost --help` output, finds
  install and exec commands (`npm i`, `npm install`, `pnpm add`, `npx`,
  `pip install`, `uv add`, `uv pip install`, `cargo add`, MCP `args`).
  Alarms on: a package name `paperful` not followed by `post`, any
  `@paperful/`, or an `npx paperfulpost` or MCP command without a pinned
  version (R2-7). Narrow on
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

What leaves the private repository: only tracked files at one commit on
`main`, inside the sync allowlist. The publication point is the push of
the `sync/*` branch, not the merge (R2-1); Rafael reviews the file list
and diff stat locally before it, and the allowlist, a test against the
real `HEAD`, and gitleaks run first. Public is permanent (forks, caches,
pull request refs).

Supply chain: provenance (npm) and attestations (PyPI) tie releases to a
public commit; 2FA on every account; npm set to "require 2FA and disallow
tokens"; actions pinned by SHA; the build job has no cache, no install
scripts and checksum-pinned downloads; publish jobs run no build code
(crates publishes with `--no-verify`); Rafael approves each release in
environment `release` (required reviewer, tag-only deployment rule), and
the approval page shows the commit, which he checks is on `main`; a tag
ruleset limits `v*` to him, and he creates tags in the GitHub UI on
`main` after merging; a `main` branch ruleset with no bypass requires a
pull request, which only Rafael opens and merges in the browser; the
sync's token can write only `paperfulpost-sdks` contents and workflows
(no pull requests), lives in his password manager with a 90-day expiry
and is typed at a prompt per sync, and the script is tested never to push
`main` or tags or call `gh` (R2-2, R3-1); public CI and the build job
run `pnpm audit`, `pip-audit` and `cargo audit` on lockfiles carried
over from this repository (R2-3); Actions on fork pull requests need his
approval. Residual (R3-1): the token acts as Rafael, an admin, so a
changed script could push a `sync/*` branch with an edited workflow and
create a `v*` tag on it past the ruleset; a tag runs the tagged commit's
`release.yml`, so the `build` job's ancestor check does not stop that.
The control is that Rafael approves only a run he started himself, by
tagging in the UI, whose commit is the tip of `main`; the test and the
local y/N narrow the chance. Residual (V1-2): `release:first` runs
third-party build code before the registry logins, and that code could
leave a hook that acts after them, such as a cargo credential provider
that receives the pasted token or a background process that reads the
credential files once written. The script refuses credential-provider
and token-helper settings in `~/.cargo/config.toml` and `~/.npmrc` after
the build; a background process is not detected. Both need a malicious
locked dependency that public CI and the audits did not flag. The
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

Prerequisites on your machine: gitleaks, Node 24 with corepack enabled,
`uv`, Go (R7 only), and a Rust toolchain
(rustup) with cargo-audit (R4 only); the scripts check and name any that is missing (R3-5).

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
  template, tick "Add a README file" (so `main` exists, R3-2), default
  (SHA-1) object format > Create. Its Settings >
  Actions > General > "Require approval for all external contributors" >
  Save. Settings > Rules > Rulesets > New branch ruleset `main`, Active,
  target the default branch, Require a pull request before merging,
  Require status checks to pass with the `checks` check (the `ci` job,
  V1-1), Block force pushes, Restrict deletions, no bypass list > Create
  (R2-2).
  Settings > Environments >
  New environment `release` > Required reviewers `rafael-kennedy` >
  Deployment branches and tags: Selected, Add rule, Tag `v*` > Save.
  Settings > Rules > Rulesets > New tag ruleset `release tags`, Active,
  include `v*`, Restrict creations, updates, deletions, bypass Repository
  admin > Create. GitHub > Settings > Developer settings > Fine-grained
  tokens > Generate new token `sdks-sync`, expiry 90 days, Only select
  repositories `paperfulpost-sdks`, Permissions: Contents Read and write,
  Workflows Read and write, nothing else > Generate; save it in the
  password manager (R3-1). crates.io > Log in with GitHub > Account
  Settings > verify email. MCP key, before the first sync (R3-3): the
  `release:mcp-listing --init` script in `sdk-repo/scripts/`, run here,
  prints a new key (save it in the
  password manager), the TXT record and the public key; Cloudflare >
  paperfulpost.com > DNS > Add record, TXT, name `@`, the printed value >
  Save; commit the public key to `sdk-repo/` here and merge. Then `pnpm
  sdks:sync`, check the printed file list and diff stat, type `y`, paste
  the token, open the printed compare URL > Create pull request, wait for
  CI > Merge.
  `release:first` reads these settings from GitHub's REST API without a
  token (the repository is public, R4-1) and stops if the
  environment has no required reviewer or no tag rule, or `main` has no
  ruleset.
- **R4 first publish.** crates.io > Account Settings > API Tokens > New
  Token `first-publish`, expires 1 day, scope `publish-new`, crate
  `paperfulpost` > Generate. In a clone of `paperfulpost-sdks` on
  `main`: `pnpm release:first`; after the checks and your y/N it asks you
  to log in to npm and paste the token at `cargo login`; give npm 2FA
  codes. Then revoke the token.
- **R5 trusted publishers.** npmjs.com/package/paperfulpost > Settings >
  Trusted Publisher > GitHub Actions: `rafael-kennedy`,
  `paperfulpost-sdks`, `release.yml`, environment `release` > Set up
  connection; Publishing access > "Require two-factor authentication and
  disallow tokens" > Update. Repeat for `paperfulpost-mcp`.
  crates.io/crates/paperfulpost > Settings > Trusted Publishing > Add,
  same four values.
- **R6 tag.** github.com/rafael-kennedy/paperfulpost-sdks > Releases >
  Draft a new release > Choose a tag: `v0.1.0` (create on publish),
  Target `main` > Publish release. Actions > release > Review deployments:
  check the commit shown is the tip of `main` > Approve. PyPI publishes;
  npm and crates skip. Later: bump versions here, merge, `pnpm
  sdks:sync`, merge there, tag in the UI, approve.
- **R7 MCP listing.** Each release, in the `paperfulpost-sdks` clone at
  the released tag: `pnpm release:mcp-listing`, paste the key at the
  prompt, check the printed listing.

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | CHANGES REQUIRED (1 blocker, 5 majors, 5 minors) |
| 2 | [asr-02.md](asr-02.md) | CHANGES REQUIRED (5 majors, 5 minors) |
| 3 | [asr-03.md](asr-03.md) | CHANGES REQUIRED (1 major, 5 minors) |
| 4 | [asr-04.md](asr-04.md) | APPROVED (3 minors) |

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

Round 2. All findings fixed in the plan:

| ID | Where fixed |
|---|---|
| R2-1 | Sync: `git archive <sha>` of tracked files on `main`, never the working tree; push named as the publication point, local file list, diff stat and y/N before it; Security; `sdks-sync.test.ts` on the real `HEAD` |
| R2-2 | Sync: fine-grained token (one repository, Contents and Pull requests write, no admin) at a hidden prompt for one push; pushes only `sync/*`, never `main` or tags, asserted by the test; tags made by Rafael in the UI; approval shows the commit; `main` branch ruleset with no bypass (R3); `release:mcp-listing` runs from the public clone at the tag; Security residual |
| R2-3 | Sync: lockfiles carried from this repository's locked versions, test compares resolved versions; `pnpm audit`, `pip-audit`, checksum-pinned `cargo audit` in public `ci.yml` and `build`; workflow test |
| R2-4 | Self-contained packages: `hatchling` pinned, `uv build --build-constraint ... --require-hashes`; pnpm by corepack with a `packageManager` hash; workflow test |
| R2-5 | Self-contained packages (unit 1): `codegen` its own workspace, public root Cargo workspace with the SDK crate only, standalone tsconfigs, `@types/node`; sync test builds and tests the exported tree under `test:packages` |
| R2-6 (minor) | First publish: install, checks and compile, y/N, then logins; R4 no longer logs in first |
| R2-7 (minor) | `npm-shrinkwrap.json` in `paperfulpost-mcp`, pack test; docs pin `npx paperfulpost@<version>`; install-commands test |
| R2-8 (minor) | MCP listing: TXT check against the committed public key; residual and Zone DNS edit rule |
| R2-9 (minor) | `crates` job compares the repackaged `.crate` SHA-256 with the built one; workflow test |
| R2-10 (minor) | Workflow test checks triggers and per-file permissions; npm job pins a Node 24 with npm 11.5.1+ and checks it |

Round 3. All findings fixed in the plan, taking the simplifications
proposed:

| ID | Where fixed |
|---|---|
| R3-1 | Sync: token Contents and Workflows write only, no Pull requests, no `gh`; script prints a compare URL, Rafael opens and merges in the browser; Security residual (tag runs the tagged commit's `release.yml`; control is approving only his own run on the tip of `main`) and 90-day token wording; R3; `sdks-sync.test.ts` alarms on `gh` |
| R3-2 (minor) | R3: "Add a README file"; Sync: first sync replaces it |
| R3-3 (minor) | R3: MCP key, TXT record and public key before the first sync; public key in the sync allowlist; R7 keeps only the per-release step |
| R3-4 (minor) | Sync: public `vitest.config.ts`; SDK built before MCP typecheck in public CI, `build`, `check-packages.mjs` and the sync test |
| R3-5 (minor) | Rafael's steps: prerequisites line; Approach: tool check in the scripts |
| R3-6 (minor) | Sync: no public root `Cargo.toml`; cargo runs in `packages/rust` with its own `Cargo.lock` |

Round 4. Approved; the minors went to the units: R4-1 to unit 6, R4-2 to
unit 4 (see their Deviations).

### Rebuttals

_None._

## Verification

| Round | File | Verdict |
|---|---|---|
| 1 | [verify-01.md](verify-01.md) | PASS (5 minors), fixed in `7e0de6b` (V1-1, V1-2, V1-3, V1-5) and in the commit that records this row (V1-4) |

## Concerns

_None yet._

## Deviations

Unit 1 (rename):

- The private root `package.json` is renamed `paperfulpost-repo`: the SDK
  takes the name `paperfulpost`, and one pnpm workspace cannot hold both.
- The root script is now `pnpm paperfulpost` (was `pnpm paperful`), and the
  MCP server reports its name as `paperfulpost-mcp`.
- Docs pages, the root README and `docs/lessons` follow the new names here,
  because the Rust examples in `docs-site` must compile against the renamed
  crate. Unit 7 still owns install lines and the "not published" wording.
- Unchanged, as not registry names: `~/.config/paperful`, the
  `Paperful-Version` and signer link headers, and the `paperful:` signer
  page messages.

Unit 2 (publishable manifests):

- Built on the recommended options of open decisions 1 and 2 (public
  repository `rafael-kennedy/paperfulpost-sdks`, MIT for `packages/`), which
  are unanswered. The LICENSE files name the copyright holder `paperfulpost`;
  Rafael confirms or changes it with decision 2.
- `npm-shrinkwrap.json` is derived offline from `pnpm-lock.yaml` by
  `pnpm mcp:shrinkwrap` (npm cannot resolve a tree that holds the unpublished
  SDK), so its `paperfulpost` entry has no integrity hash. New dev dependency
  `yaml`, already in the lockfile, to read the pnpm lockfile.
- `packages/python/.gitignore` is new: hatchling always adds the nearest
  `.gitignore` to the sdist, and without one it would ship the repository's.
- `server.json` is at `packages/paperful-mcp/server.json`, outside the npm
  tarball.

Unit 3 (pack checks):

- The pack check found that the Python wheel could not be imported after a
  clean install: openapi-python-client 0.30 generates `import httpx2` and
  `typing.Self`, and the package depends on `httpx` and claims Python 3.10.
  The development venv hid it. The generator is pinned to 0.28, which emits
  neither, and `_generated` is regenerated.
- The npm install smoke test runs `pnpm install --offline --frozen-lockfile`
  on a lockfile cut from `pnpm-lock.yaml`, not `pnpm add --offline`: `add`
  needs registry metadata, which a frozen install never downloads.
- `check-packages.mjs` writes `npm/`, `python/` and `rust/` under the given
  directory, which must be empty. `--allow-dirty` is for tests on a working
  tree; releases run without it.
- `pnpm test:packages` runs the files listed in `vitest.packages.config.ts`,
  which `pnpm test` excludes.

Unit 4 (`sdk-repo/` scaffolding):

- Built on the recommended options of open decisions 1 and 2, as unit 2.
- The audit fix for `pip-audit`: uv 0.11 has no `uv run --no-install-project`,
  so both workflows run `uv sync --frozen --no-install-project --no-build`
  and then `uv run --frozen --no-sync pip-audit`. Public CI runs pytest the
  same way (pytest reads `src/`), so the project is never built outside
  `build-constraints.txt`. The workflow test requires `--no-install-project`
  on every `uv sync` and `--no-sync` on every `uv run`.
- `pip-audit` reports advisories today in two locked development
  dependencies of the Python package (`filelock` 4.1.0, fixed in 4.3.0;
  `openapi-python-client` 0.28.4, fixed in 0.29.1, which unit 3 could not
  take). Public CI and the release `build` job fail until the lock moves.
  This repository's own CI runs the same audit.
- Pinned: Node 24.24.0 (npm 11.21.3) in every job, uv 0.11.32, Rust 1.97.0,
  cargo-audit 0.23.0 (musl build, SHA-256 in both workflows), pnpm 10.28.0
  by its corepack hash. `dtolnay/rust-toolchain` has no release tags, so it
  is pinned to a commit of its `master` branch with an explicit toolchain.
- Setup actions turn their default caches off (`enable-cache: false`,
  `package-manager-cache: false`); the test allows a key naming a cache only
  when its value is `false`.
- `sdk-repo/package.json` pins `typescript`, `vitest` and `@types/node` to
  exact versions, and `sdk-repo/pnpm-workspace.yaml` has no `overrides`, so
  unit 5's public lockfile needs root importer specifiers equal to those
  versions and no `overrides` section. Unit 6 adds the `release:first` and
  `release:mcp-listing` scripts to that `package.json` and the "Releasing"
  section to `sdk-repo/README.md`.
- `tsconfig.json` includes `sdk-repo/*.ts` and ESLint allows the default
  export of `sdk-repo/*.config.ts`, so the public `vitest.config.ts` is
  typechecked and linted here.

- Orchestrator, after unit 4: pip-audit flagged two locked Python dev
  dependencies (filelock 4.1.0, openapi-python-client 0.28.4). The fixed
  generator, 0.29.1, needs Python 3.11 and emits `StrEnum`, so the package
  now requires Python 3.11 or later (3.10 reached end of life in October
  2026). The generator pin is `>=0.29.1,<0.30`; 0.30 still imports httpx2.
  Regenerated `_generated`; pip-audit, pytest and the wheel import test on
  the floor Python pass.

Unit 5 (`pnpm sdks:sync`):

- Built on the recommended option of open decision 1, as units 2 and 4.
- The public `pnpm-lock.yaml` is this repository's lockfile filtered, not
  `pnpm deploy` output: the `packages/paperful` and `packages/paperful-mcp`
  importers and every package and snapshot they or the public root reach,
  copied byte for byte. The root importer takes `sdk-repo/package.json`'s
  exact versions and the sync stops unless they are the versions this root
  locks. No `overrides`.
- "Test fixtures that read `tmp/`" read as
  `packages/rust/examples/devtools_end_to_end.rs`, which only this
  repository's end-to-end test runs; it stays here with `codegen`. No synced
  file reads `tmp/`.
- gitleaks runs with its default rules plus a config that allows only the
  Standard Webhooks test vector the packages' tests use, not
  `.gitleaksignore` fingerprints, which carry commit IDs and line numbers.
  Inline `gitleaks:allow` comments are not honored.
- The tool check names git, gitleaks and tar; the sync calls no `gh`
  (R3-1), so it does not check for it. Like the production scripts, it
  refuses to run in CI or an agent session.
- `CommandOptions` in `scripts/production-terminal.ts` gains `env`, which
  carries the token to `git push` through a one-push credential helper
  (configured helpers are cleared first, so no keychain stores it).
- This repository's `packages` CI job installs gitleaks (the version its
  `checks` job uses) and its timeout goes from 15 to 30 minutes.
- Synced comments still name private paths such as `src/devtools` (no
  content). `sdk-repo/` has no root `.gitignore`, so `node_modules` shows as
  untracked in a public clone after an install; unit 6's clean-tree check
  must run before its install.

Unit 6 (`release:first`, `release:mcp-listing`, README "Releasing"):

- Built on the recommended options of open decisions 1 and 2, as units 2,
  4 and 5.
- The scripts live in `sdk-repo/scripts/` (public `scripts/`), as
  dependency-free TypeScript run by Node's type stripping, with their own
  `tsconfig.json` (the public `typecheck` covers it) and tests that run in
  `pnpm test` here and in public CI. Every command, registry read, GitHub
  read and DNS lookup is stubbed in the tests.
- mcp-publisher is built from its Go module source at a pinned version
  (`go install`), after `go mod download` shows the module's h1 checksum
  (SHA-256 based, also in the Go checksum database) equal to the one
  pinned in the script, with the owner's Go settings off and a throwaway
  module cache. The plan said a pinned release binary with a SHA-256:
  GitHub release assets could not be fetched from this session to pin
  their hashes. Go becomes a prerequisite for R7 only.
- The MCP key reaches mcp-publisher through `MCP_PRIVATE_KEY` in the
  login's environment, never an argument, and the login, publish and
  logout run with HOME set to a throwaway folder, so the registry token
  never lands in the owner's home. The typed key is checked against
  `mcp-public-key.txt` before the login.
- `release:first` also stops when npm or cargo is already logged in, or a
  registry token is in the shell (a credential would exist during the
  build); when a registry already has a package (a re-run skips only a
  version holding the same bytes); when the build changes a tracked file;
  and when the crate does not repack to the checked bytes. It checks that
  "Prevent self-review" is off on `release` (ASR round 4 out-of-scope
  note).
- `release:mcp-listing --init` refuses in CI and agent sessions too, so no
  agent sees a private key. The private repository's `pnpm
  release:mcp-listing` runs the same file, for `--init` (R3); a listing
  from here stops at the origin check.
- Zone DNS edit: the `pfp-owner-scripts` Cloudflare token
  (`docs/runbooks/first-deploy.md`) holds no Zone DNS permission; the
  breach steps say to check every token for Zone DNS Edit.
- ASR R4-1: the settings are read with unauthenticated `fetch`, `gh` is
  out of the prerequisites and tool checks, and Goal 3 and the Sync text
  are reworded as suggested.

Unit 7 (docs install lines):

- The pinned version is written literally in each page, not rendered at
  build: `package-versions.test.ts` already fails when a pin and the
  manifests differ.
- `install-commands.test.ts` covers the sources of the site; the built
  `llms.txt` and its `.md` twins are checked in `docs-site.test.ts`, which
  builds them. The finder is `src/test-utils/find-install-commands.ts`.
- The Python package README said Python 3.10; it now says 3.11.
- The pages now read as if the packages are published, so the docs site
  should not be deployed before Rafael's R4 and R6: until then the npm and
  crates.io names are unclaimed.

Verification round 1 fixes:

- V1-1: `release:first` reads the commit's `ci.yml` runs from
  `/actions/runs?head_sha=` (every run completed and `success`, at least
  one) rather than check-runs, since check-runs name the job, not the
  workflow; the `main` ruleset check also requires the `checks` status
  check. The audits run after the pack, so `uv sync` cannot add files
  before `check-packages.mjs`. `cargo-audit` is a new prerequisite for R4.
- V1-2: the post-build check reads `$CARGO_HOME/config.toml`,
  `$CARGO_HOME/config` and `~/.npmrc` only, as asked to keep it small; a
  `.cargo/config.toml` or `.npmrc` above the clone is not read.
- V1-5: quickstart step 1 now exports `PAPERFUL_API_URL` as
  `https://api.paperfulpost.com` (step 2 uses the variable). The
  carry-forward notes that host has no production route yet; that is
  pre-existing and unchanged.

## Token actuals

_Appended after completion._

Estimate and ratio use input (incl. cache writes) plus output. Cache reads are
recorded separately. See `docs/process/planning.md`.

Figures are the harness-reported totals of each subagent run; the harness
does not split input, output and cache reads, so each ratio compares that
total with the estimate. Runs with no recorded figure are left out, so the
recorded total is a lower bound.

| # | Unit | Estimate | Total reported | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| 1 | Rename | 180k | 178.6k | not reported apart | 0.99 | Harness subagent usage |
| 2 | Publishable manifests | 80k | 174.5k | not reported apart | 2.18 | Harness subagent usage |
| 3 | `check-packages.mjs` and pack tests | 120k | 177.9k | not reported apart | 1.48 | Harness subagent usage |
| 4 | `sdk-repo/` scaffolding and workflow test | 170k | 175.9k | not reported apart | 1.03 | Harness subagent usage |
| 5 | `sdks:sync` | 150k | 181.1k | not reported apart | 1.21 | Harness subagent usage |
| 6 | `release:first`, `release:mcp-listing`, Releasing | 100k | 238.4k | not reported apart | 2.38 | Harness subagent usage |
| 7 | Docs site | 80k | 139.3k | not reported apart | 1.74 | Harness subagent usage |
| 8 | ASR rounds 1 to 4 | 240k | 319.0k recorded (round 2 revision 86.7k; round 3 review 88.8k, revision 70.5k; round 4 review 73.0k); round 1 review and revision not recorded | not reported apart | at least 1.33 | Harness subagent usage |
| 9 | Verification round 1 and its fix round | 120k | 329.3k (verify-01 199.3k; fix round about 130k, `estimated`) | not reported apart | about 2.74 | Harness subagent usage; the fix round is the fixing agent's own estimate from its context size |
| | Orchestrator | not estimated | not recorded | | | |
| | **Total** | **1,240k** | **about 1,914k recorded** | | **about 1.54** | Without the estimated fix round, 1,784k measured, 1.44 |

## Retrospective

Required: the recorded total is about 1.54 times the estimate (a lower
bound, as ASR round 1 and the orchestrator are not recorded), and units 2,
6, 7 and the verification row are each over 1.5.

| Field | Value |
|---|---|
| Estimate | 1,240k |
| Actual | about 1,914k recorded (lower bound) |
| Ratio | about 1.54 |
| Units over 1.5x | 2 (2.18), 6 (2.38), 7 (1.74), 9 verification (about 2.74) |

### Where the tokens went

Rough shares, judged from the unit reports and the briefs, not measured.

| Activity | Approx. share |
|---|---|
| Reading code and docs | 45% |
| Writing code and docs | 20% |
| Test runs and output | 15% |
| ASR rounds | 17% (row 8) |
| Rework after failure | 3% |
| Other | under 5% |

### Root cause

Every unit ran as a fresh subagent that first reads the same brief list:
AGENTS.md, conventions, testing, generators, the plan's unit row,
Approach, Tests, Security, Shared touch points, the ASR fix tables and the
carry-forward file. In this plan (over 800 lines) that reading costs most
of 100k before any work, so no unit ran under about 140k whatever its
size. The estimates were set by the size of the work alone: the two 80k
units (2 and 7) could not fit, and unit 6 (100k) wrote two scripts with
stubbed-machine tests and a long README section. Verification was
estimated at 120k for two rounds; one round read 13 commits of
supply-chain code at 199.3k, and its five minors cost a fix round.

### Estimate wrong, or work wrong?

The estimate. Units that ran to the estimate's shape (1, 4) landed near
1.0; the overruns track the per-agent reading floor, not rework.

### Proposed process change

1. `docs/process/planning.md` calibration table (policy, needs Rafael):
   add a per-subagent floor of about 120k for a unit run as its own agent
   on a plan over 500 lines, and a verification round on a supply-chain
   or multi-unit diff at 150k to 200k. Put to Rafael on 2026-12-29; he
   approved it ("2 yes", project chat message
   cmsg_01Mxh7QwKYH6aLMZAifKzArHDuush1rNZLQDq5mu5ULA1A) and it is applied.
2. Unit briefs (orchestrator practice, not policy): name only the plan
   sections a unit needs by heading and line range, instead of the full
   list, so the reading floor falls.
3. Record ASR and orchestrator usage as each run ends (orchestrator
   practice, not policy): round 1 and the orchestrator are missing here
   because they were not written down at the time.
