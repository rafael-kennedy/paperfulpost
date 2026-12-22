# ASR 02: Plan 0009 Publish the SDKs, CLI and MCP server as `paperfulpost`

| Field | Value |
|---|---|
| Plan | `docs/plans/0009-publish-packages/plan.md` at commit `dbf23dfee2ac9ea4284fb438c167f1e75de37de44883373a492f784d5f3acdb9` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-22 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | Now blocking decision 1; plan written around a public `paperfulpost-sdks` repository with provenance, environment reviewer and tag rule, and `release:first` reads those settings with `gh api`. The release home itself is Rafael's call and is not reviewed here. New gaps in how code reaches that repository are R2-1 and R2-2. |
| R1-2 | Resolved | Domain namespace `com.paperfulpost/mcp`, key only on Rafael's machine, no workflow requests `id-token` for the registry, test forbids `mcp-publisher` in workflows. Residual DNS-side risk is R2-8 (minor). |
| R1-3 | Resolved, with a gap | No `cache:`, `--frozen-lockfile --ignore-scripts`, SHA-pinned actions, checksum-pinned downloads, new dependencies named. The Python build backend is still fetched unpinned inside `build`: R2-4. |
| R1-4 | Resolved | `cargo package --locked` in `build`, `cargo publish --no-verify` in `crates` and in `release:first`, test asserts it. Follow-up R2-9 (minor). |
| R1-5 | Resolved | `install-commands.test.ts` over docs, llms.txt, READMEs and `--help`. |
| R1-6 | Resolved | Pack tests only under `pnpm test:packages` in their own CI job, offline from the locked store, scripts off; Python by hashes. |
| R1-7 to R1-11 (minors) | Resolved | Each has a line in the plan's "Where fixed" table and the text matches. |

## Findings

### R2-1: Sync makes private-repository content public before Rafael reviews it, and copies the working tree

- Severity: major
- Category: security
- Finding: The plan's leak control is "reviewed as a pull request diff
  before it is public". That is not how a public repository works. The
  moment `sdks:sync` pushes its branch to `paperfulpost-sdks`, every file
  in it is public, and once a pull request is opened GitHub keeps
  `refs/pull/N/head` forever (deleting the branch or closing the PR does
  not remove it; only GitHub Support can). Rafael's diff review therefore
  happens after publication, so the only real gates are the script's own
  allowlist and gitleaks. Those gates are also weaker than they read: the
  allowlist names whole directories (`packages/paperful`,
  `packages/paperful-mcp`, `packages/python`, ...), and the plan says it
  "copies" them from "a clean `main`", not from the commit. A clean
  `git status` ignores gitignored files, and this tree has them inside
  allowlisted directories today: `packages/paperful-mcp/node_modules`
  (pnpm symlinks into the root store), `packages/python/src/paperful/__pycache__`,
  `packages/python/tests/__pycache__`, and any local `dist/`. A future
  gitignored scratch file under `packages/` (a debug dump, a copied seed
  key in another name) passes "refuses ... `.env*`, `tmp/`" and gitleaks
  if it is not key-shaped. The `sdks-sync.test.ts` runs on "a fixture
  tree", so it never sees the real tree's ignored files.
- Evidence: Plan Security: "What leaves the private repository: only the
  sync allowlist, reviewed as a pull request diff before it is public.
  Public is permanent (forks, caches)". Sync: "copies an allowlist
  (`packages/paperful`, `packages/paperful-mcp`, `packages/python`,
  `packages/rust` without `codegen`, `target`, ...)"; "opens a pull
  request with his `gh` login ... he reads the diff and merges". Tests:
  "`sdks-sync.test.ts`: syncs a fixture tree into a temp git repository."
  `ls packages/paperful-mcp` shows `node_modules`; `ls
  packages/python/src/paperful` shows `__pycache__`.
- Suggested fix: Build the public tree only from tracked files at the
  source commit (`git archive <sha> -- <allowlisted paths>`, or `git
  ls-files` filtered by the allowlist), never from the working tree. Show
  Rafael the full file list and diff against the public `main` locally
  and require y/N before any `git push`; state in Security that the push
  is the publication point. Make `sdks-sync.test.ts` also run against the
  real repository at `HEAD` and assert the synced file list contains no
  gitignored path and equals the allowlist expansion of `git ls-files`.

### R2-2: Agent-written sync code runs with Rafael's admin GitHub login, which bypasses the branch rule and tag ruleset

- Severity: major
- Category: security
- Finding: The plan's claim is that "No agent, token or workflow in this
  repository can write there." But `pnpm sdks:sync` is code in this
  private repository, written and changed by agents, and Rafael runs it
  with his own `gh` login. That login is the repository admin. The R3 tag
  ruleset lists "bypass Repository admin", and classic branch protection
  lets admins bypass "require a pull request" unless enforcement on
  admins is turned on, which R3 does not do. "Restrict pushes to
  `rafael-kennedy`" is only offered for organization-owned repositories,
  so that click path does not exist on a personal repository. So a
  prompt-injected or careless agent edit to the sync script can push
  straight to the public `main` and push a `v*` tag; the ancestor check
  passes because the commit is on `main`. The only gate left is Rafael's
  environment approval, which shows a tag name, not a diff, and arrives
  seconds after he ran a sync he expected to open a PR. The same applies
  to `release:mcp-listing`, whose run location the plan does not state.
- Evidence: Plan Sync: "Rafael runs it on his machine from a clean
  `main` here ... opens a pull request with his `gh` login"; "No agent,
  token or workflow in this repository can write there." R3: "Settings >
  Branches > Add rule `main`: require a pull request, restrict pushes to
  `rafael-kennedy`"; "New tag ruleset `release tags`, Active, include
  `v*`, Restrict creations, updates, deletions, bypass Repository admin".
  Approach: "The public repository only ever receives code through a pull
  request Rafael merges, so agents cannot reach it."
- Suggested fix: Run reviewed code with Rafael's credentials, not
  agent-tip code. Put the sync script in `sdk-repo/` so it is itself
  synced and merged by Rafael, and have him run the copy from his
  `paperfulpost-sdks` clone at `origin/main`, reading the private
  repository as a source path (as `release:first` already does). The
  first run is bootstrapped by hand. Also: use a branch ruleset on `main`
  (require a pull request, no bypass actors) instead of classic
  protection with "restrict pushes"; state that `release:mcp-listing`
  runs from the public clone at the released tag; and have
  `release-workflow.test.ts` or the sync test assert the script's only
  push is a `sync/*` branch refspec.

### R2-3: Public lockfiles are a fresh, unaudited resolution, and nothing scans them

- Severity: major
- Category: security
- Finding: The public `pnpm-lock.yaml` is "generated for that tree by
  `pnpm install --lockfile-only`" at sync time. That is a new resolution
  against the live registry, not the versions this repository locked,
  tested and ran `pnpm audit` on. `--frozen-lockfile` in `build` then
  faithfully freezes whatever resolved that day, including a version
  published minutes earlier by a compromised maintainer of
  `@modelcontextprotocol/sdk`, `zod`, `typescript` or `vitest`'s tree.
  The Rust side has the same problem: `packages/rust/Cargo.lock` covers
  the `codegen` member, so removing it means a lockfile that cargo will
  rewrite (and `--locked` rejects) unless regenerated, and the plan does
  not say how. Rafael's only review of these is a lockfile diff in a PR.
  Neither the public `ci.yml` nor the `build` job runs any vulnerability
  scan; this repository's CI runs `pnpm audit --audit-level high` and
  `pip-audit`, and checklist section 2 requires one.
- Evidence: Plan Sync: "a lockfile generated for that tree by `pnpm
  install --lockfile-only`, a Rust workspace without `codegen`". Public
  `ci.yml`: "builds and runs the pack checks". `build`: "`pnpm install
  --frozen-lockfile --ignore-scripts` ... Then `check-packages.mjs`".
  Checklist section 2: "Supply chain: lockfile committed, vulnerability
  scan in CI ... a known-vulnerable dependency is fixed or has a dated
  exception in the plan." `packages/rust/Cargo.toml`: `members = [".",
  "codegen"]`.
- Suggested fix: Derive public lockfiles from the private ones so
  versions carry over (seed the public tree with the private lockfile and
  let `pnpm install --lockfile-only` only prune; for Rust, give the
  published crate a lockfile that is not shared with `codegen`, see
  R2-5), and have `sdks:sync` fail if any package present in both
  lockfiles resolves to a different version. Add `pnpm audit
  --audit-level high`, `pip-audit` on the exported lock, and a Rust
  advisory check (`cargo audit` or `cargo deny`, named as a new
  dependency, pinned and checksummed) to the public `ci.yml` and to
  `build`, and extend `release-workflow.test.ts` to require them.

### R2-4: `uv build` fetches an unpinned build backend inside the trusted build job

- Severity: major
- Category: security
- Finding: The `build` job is the trust boundary (R1-3): whatever runs
  there can change the bytes that are then published with valid
  provenance and attestations. `uv build` creates an isolated build
  environment and installs `hatchling` from PyPI with no version pin and
  no hash, then runs it to produce the wheel and sdist. That is
  unlocked third-party code executing exactly where R1-3 said none
  should, and it is not covered by "any other download is a pinned
  version checked against a SHA-256". The pack test does the same in
  this repository's CI and `release:first` does it on Rafael's machine.
  A smaller instance of the same gap: `pnpm/action-setup` downloads pnpm
  itself, with no checksum unless `packageManager` carries one.
- Evidence: `packages/python/pyproject.toml`: `[build-system] requires =
  ["hatchling"]`. Plan `build`: "`uv` comes from `astral-sh/setup-uv`
  pinned by SHA with a pinned version; any other download is a pinned
  version checked against a SHA-256 written in the workflow." Tests:
  "**pack** same file, Python: `uv build`".
- Suggested fix: Pin `hatchling==<x.y.z>` in `build-system.requires` and
  build with a hashed constraint (`uv build --build-constraint
  build-constraints.txt --require-hashes`, or `--no-build-isolation`
  inside the hash-locked venv). Set the public root `packageManager` to
  `pnpm@<version>+sha512.<hash>`. Have `release-workflow.test.ts` alarm on
  `uv build` without the constraint flag.

### R2-5: The synced tree will not build as described, and the sync test cannot see it

- Severity: major
- Category: correctness
- Finding: The plan describes sync as a copy plus scaffolding, but the
  packages are not self-contained today, and the plan's units do not make
  them so. (a) `packages/rust/Cargo.toml` is itself the workspace root,
  with `members = [".", "codegen"]`; copied without `codegen`, every cargo
  command fails to load the missing member, and an added root "Rust
  workspace without `codegen`" conflicts with the nested `[workspace]`.
  The shared `Cargo.lock` then needs rewriting (R2-3). (b) Both npm
  packages' `tsconfig.json` extend `../../tsconfig.json`, the private
  root config, which is not in the scaffolding list, and set `types:
  ["node"]`, while the public root `package.json` has "only `typescript`
  and `vitest`", so `tsc` fails on missing `@types/node`. (c) The test
  that should catch this syncs "a fixture tree", not the real one. This
  surfaces only when Rafael runs `sdks:sync` in R3, on the pre-Christmas
  critical path, and the fix then means ad hoc edits to a script that
  decides what goes public.
- Evidence: `packages/rust/Cargo.toml` lines 3 to 5 (`[workspace]
  members = [".", "codegen"]`); `packages/paperful/tsconfig.json`
  (`"extends": "../../tsconfig.json"`, `"types": ["node"]`); Plan Sync:
  "root `package.json` with only `typescript` and `vitest` as dev
  dependencies"; Tests: "`sdks-sync.test.ts`: syncs a fixture tree".
- Suggested fix: In unit 1 or 2, make each package self-contained in
  this repository: move `codegen` out of the published crate's workspace
  (its own workspace and lockfile, or `exclude`), give `packages/rust` a
  lockfile without codegen, and give the npm packages a base tsconfig
  inside `packages/` (synced) instead of the private root; add
  `@types/node` to the public root. Make `sdks-sync.test.ts` sync the real
  `HEAD` into a temp directory and run `check-packages.mjs` there,
  including the TypeScript build and `cargo package --locked`.

### R2-6: The hand publish logs in before it compiles third-party code

- Severity: minor
- Category: security
- Finding: R4 has Rafael run `npm login` and then `pnpm release:first`,
  which runs `check-packages.mjs` (a `pnpm install`, `tsc`, `uv build`,
  and `cargo package --locked`, which runs every crate dependency's build
  script and proc macro). The plan does not say when `cargo login` is
  prompted, nor that the install in the clone uses `--frozen-lockfile
  --ignore-scripts`. npm write 2FA limits the npm session's value, but a
  cargo token present during the compile is exactly what R1-4 removed in
  CI.
- Evidence: R4: "`npm login`, `pnpm release:first` (paste the token at
  `cargo login`, give npm 2FA codes)". First publish: "runs
  `check-packages.mjs` into a temp directory, shows each file list and
  asks y/N, then `npm publish` ... and `cargo publish ...` with a token he
  gives `cargo login`".
- Suggested fix: Order the script as install (frozen, scripts off),
  checks and compile, y/N, then prompt `npm login` and `cargo login`, then
  publish, then log out in `finally`. Move `npm login` out of R4's
  pre-step.

### R2-7: Pinning stops at the top-level package

- Severity: minor
- Category: security
- Finding: R1-10's reason for pinning (a bad release must not reach
  every configured agent) applies equally to the MCP server's caret
  dependencies (`@modelcontextprotocol/sdk ^1.32.2`, `zod ^4.6.7`), which
  `npx -y paperfulpost-mcp@0.1.0` resolves fresh at each install in a
  process holding `PAPERFUL_KEY`. The CLI path is also unpinned: the
  plan advertises `npx paperfulpost login`, which prompts for a key, and
  `install-commands.test.ts` requires a version only on "an MCP command".
- Evidence: `packages/paperful-mcp/package.json` dependencies; Plan
  Names: "so `npx paperfulpost login` works uninstalled"; Tests: "an MCP
  command without a pinned version".
- Suggested fix: Ship an `npm-shrinkwrap.json` in `paperfulpost-mcp` (npm
  honours it for installed CLIs; generated from the locked versions and
  checked by the pack test), and render `npx paperfulpost@<version>` in
  docs with the test extended to any `npx paperfulpost` line.

### R2-8: The MCP listing's authority is now whoever can edit the `paperfulpost.com` zone

- Severity: minor
- Category: security
- Finding: DNS auth moves listing authority from the GitHub account to
  the Cloudflare zone. Anyone who can add a TXT record on
  `paperfulpost.com` (account members, any API token with zone DNS edit)
  can publish their own key and rewrite `com.paperfulpost/mcp`. Plan 0007
  uses a scoped `PFP_CLOUDFLARE_API_TOKEN` whose permissions live in a
  runbook. The residual-risk line names only the GitHub look-alike.
- Evidence: Plan MCP registry listing: "proven by a DNS TXT record on
  `paperfulpost.com`"; "Residual: someone holding Rafael's GitHub account
  could still publish an `io.github.rafael-kennedy/...` look-alike".
- Suggested fix: Add to Residual and to the breach steps: no API token
  holds Zone DNS edit, and the listing check in `release:mcp-listing` also
  fetches the TXT records and fails on any key other than the expected
  public key.

### R2-9: The crates job repackages instead of publishing the checked artifact

- Severity: minor
- Category: correctness
- Finding: `cargo publish` cannot take a `.crate` file, so the `crates`
  job rebuilds the package from the checkout. The plan asserts the result
  is "the identical package" but nothing compares it with the `.crate`
  the build job checked and uploaded, which the job then never uses.
- Evidence: Plan: "the build job already compiled the identical package";
  `build` uploads "the `.crate` file".
- Suggested fix: In `crates`, run `cargo package --locked --no-verify`
  (runs no build code), compare its SHA-256 with the downloaded `.crate`,
  then `cargo publish --no-verify`; adjust the workflow test, which today
  alarms on any `cargo package` in that job.

### R2-10: Workflow test gaps: triggers, the `ci.yml` permission rule, and the npm version

- Severity: minor
- Category: testing
- Finding: `release-workflow.test.ts` does not check `on:`, so a
  `pull_request_target` or `workflow_run` trigger (the usual Actions pwn
  path) in either file passes. Its rule "a top-level permission other
  than `{}`" contradicts the plan's `ci.yml` ("`permissions: contents:
  read`"). npm trusted publishing needs npm 11.5.1 or later, and early
  Node 24 releases bundle an older npm; "Node 24 (pinned)" does not say
  which.
- Evidence: Tests section, `release-workflow.test.ts` list; Sync
  paragraph on `ci.yml`; Release workflow `npm` job.
- Suggested fix: Assert `ci.yml` triggers only on `pull_request` and
  `push` to `main`, and `release.yml` only on `push` of `v*` tags; state
  whether the `{}` rule covers `ci.yml`; pin a Node 24 release whose
  bundled npm is at least 11.5.1 and have the job print and check `npm
  --version`.

## Compliance checklist coverage

- Section 1 (classification): applies lightly. Artifacts `public`,
  tokens and the DNS key classed as secrets. Covered.
- Section 2 (security): applies. Secrets, least privilege, breach
  detection and new dependencies covered. Gaps: R2-1 (publication point),
  R2-2 (credentials running agent code), R2-3 (no vulnerability scan,
  unaudited lockfiles), R2-4 (unpinned build backend).
- Section 3 (privacy): does not apply; no personal data. Correctly stated.
- Section 4 (HR law): does not apply. Correctly stated.
- Section 5 (SOC2): CC8 evidence (environment approval, provenance,
  merged sync PR) is coherent; CC7 dependency scanning missing on the
  release path (R2-3).
- Section 6 (AI): does not apply to the packages; the MCP server is a
  client of the API.

## Out of scope

- The R1 out-of-scope note on defensively registering near-names
  (`paperful` on npm, `@paperfulpost` scope, `paperfulpost-mcp`
  look-alikes on PyPI and crates.io) still stands and is Rafael's call.
- Plan 0007's Cloudflare token permissions are owned by that plan; R2-8
  only asks this plan to state the dependency.

## Verdict rationale

Round 1's findings are all addressed, and the public-repository design
is sound in its CI half. The way code enters that repository is not: the
push publishes before review, the copy reads the working tree, and the
script doing it is agent-authored code holding Rafael's admin login that
bypasses the very rules R3 sets. Add unaudited fresh lockfiles, an
unpinned build backend in the trusted job, and a synced tree that will
not build, and there are five majors to close.
