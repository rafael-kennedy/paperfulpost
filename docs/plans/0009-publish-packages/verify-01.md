# Verification 01: Plan 0009 Publish the SDKs, CLI and MCP server as `paperfulpost`

| Field | Value |
|---|---|
| Plan | `docs/plans/0009-publish-packages/plan.md` |
| Commits | `2f8055c..b3a932d` (13 commits, `ab58927` to `b3a932d`) |
| Verifier | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-22 |
| Verdict | PASS (0 blockers, 0 majors, 5 minors) |

Inputs: the approved plan and `asr-04.md` (APPROVED); the diffs of the 13
commits; runs on HEAD by the verifier: `pnpm typecheck` (clean), `pnpm lint`
(ESLint, both dependency-cruiser configs, codes, em-dashes, comment IDs,
copy, glossary, Knip all clean), `pnpm test` (115 files, 745 passed),
`pnpm test:python` (13 passed), `pnpm test:packages` (2 files, 11 passed,
gitleaks 8.28 on PATH), gitleaks over `2f8055c..HEAD` (no leaks),
`pip-audit` on `packages/python/uv.lock` (no known vulnerabilities),
`pnpm audit --audit-level high` on this repository's lockfile (one
moderate, below the threshold). Also checked by hand: the `mcp-publisher`
pin (`v1.8.41`, `h1:Zq200KvA...` equals the Go checksum database entry;
its source reads `MCP_PRIVATE_KEY` and keeps its token under
`$HOME/.config/mcp-publisher`, so the throwaway HOME holds it), and that
`cargo package --no-verify` gives the same `.crate` bytes from two clones
with different file times (the `crates` job's SHA-256 comparison can pass).

Not verifiable from this session: whether GitHub serves
`/environments/release`, its deployment branch policies and `/rulesets/{id}`
to an unauthenticated `fetch` (the proxy refused the probe).
`release:first` stops on any non-200 answer, so a refusal fails closed;
Rafael sees it at R4 if so.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | `package-contents.test.ts` (npm contents, install smoke with `--help` and MCP `tools/list`, Python wheel from a hash-locked binary-only venv on the floor Python, Rust `cargo package`), `package-versions.test.ts`, `release-workflow.test.ts` (with mutation cases), `sdks-sync.test.ts` (real HEAD to a local bare repository, refs, token, `gh`/`git tag`, then install, build, typecheck, tests and `check-packages.mjs` on the pushed tree), `install-commands.test.ts`, `docs-site.test.ts` extensions, and the `release-first` and `release-mcp-listing` tests all exist and pass. Pack tests run only under `pnpm test:packages`, in the new `packages` CI job. One test gap, V1-3. |
| 2 | Security and privacy controls implemented | Pass, with minors | `release.yml`: `permissions: {}`, `build` with `contents: read` only, tag via `env`, ancestor and version check, no caches, corepack pnpm, `--frozen-lockfile --ignore-scripts`, three audits, checksum-pinned `cargo-audit`, SHA-pinned actions; publish jobs `needs: build`, `environment: release`, `contents: read` and `id-token: write` only; npm and PyPI check out nothing and publish downloaded artifacts with `--ignore-scripts`; `crates` repacks with `--no-verify`, compares SHA-256, publishes with `--no-verify`. `upload-artifact` drops hidden files, so build code cannot plant an `.npmrc` in the npm job's working directory. Sync: `git ls-tree` of a commit on `origin/main`, blobs only, allowlist, forbidden-path and gitignore checks, `git archive` cross-checked against the list, gitleaks with no inline allows, y/N before the push, token by environment through a one-push helper, one `refs/heads/sync/<commit>` refspec, no tags, no `gh`. A scan of the 249 synced files found no private content beyond comments naming private paths (listed deviation). `release:first`: clean clone at the tip of `origin/main`, no registry login or token, GitHub settings, frozen install with scripts off, checks, tracked files unchanged, repack equality, registry state, y/N per artifact, then logins and publishes of the checked files, logouts in `finally`. Gaps: V1-1, V1-2. |
| 3 | Migration, rollback, generator changes | Pass | No data model change. Generator settings renamed (`generator-config.yaml`, `render-python-client.ts`, `render-rust-*`); the Python generator pin moved (deviation); drift tests pass. |
| 4 | Non-lint conventions | Pass | Comments state intent; scripts are split by concern; no em-dashes (lint). |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change | Pass | No idle cost, no processor. New dependencies match the plan's list plus dev dependency `yaml` (already locked, listed in Unit 2's deviations) and Go for R7 (listed in Unit 6's deviations). No commit touches `docs/process/`, `docs/architecture/`, `docs/compliance/`, `AGENTS.md` or `CLAUDE.md`. Open decisions 1 and 2 are unanswered and the build uses the recommended options, as each unit's deviations say. |
| 6 | Deviations listed | Pass | Every departure found is under `## Deviations`. Plan bookkeeping is stale (V1-4). |
| 7 | `Plan:` trailers present | Pass | All 13 commits carry `Plan: docs/plans/0009-publish-packages/plan.md`. |

### Supply-chain probes

- **Can the sync leak a private file?** Not found. Only blobs tracked at
  a commit on `origin/main` inside the five package folders and
  `sdk-repo/` leave; `codegen`, the end-to-end example, `.env*`, `tmp`,
  `dist`, `target`, `node_modules` and gitignored paths stop the sync;
  the archive must equal the listed files; the public lockfile is cut from
  this one and the test checks resolutions. The working tree is never
  read.
- **Can `release.yml` give a registry credential to build code?** Not
  found in the workflow as written. Build code runs only in `build`, which
  has no `id-token`; publish jobs run pinned actions, `npm view`/`npm
  publish --ignore-scripts`, `cargo package/publish --no-verify` and `cargo
  info`. The workflow test has one blind spot (V1-3).
- **Can `release:first` publish before every check passes?** Partly
  (V1-1): it publishes only after its own checks pass, but it runs no
  audit and does not require the public `ci` run on the commit to have
  passed, and the `main` ruleset requires no status check. Build code
  that ran before the login can still reach the later credential (V1-2).
- **Do the docs promise anything untrue?** The SDK repository README
  matches the scripts and workflows. Two pages point outside readers at a
  repository they cannot see (V1-5).

## Findings

### V1-1: `release:first` publishes without the audits or a passing `ci` run on the commit

- Severity: minor
- Finding: The release workflow's `build` job runs `pnpm audit`,
  `pip-audit` and `cargo audit` before any publish. `release:first`, which
  makes the first npm and crates.io publishes (both permanent), runs
  neither the audits nor the packages' tests, and does not check that the
  public `ci` workflow passed on the commit it publishes. The `main`
  ruleset in R3 requires a pull request but no status check, so a pull
  request can be merged while `ci` is red or still running, and
  `release:first` then publishes that commit, including the MCP
  shrinkwrap that pins its transitive versions for every `npx` user.
  Private CI runs the same tests and audits before a sync, which lowers
  the risk; this is defence in depth.
- Evidence: `sdk-repo/scripts/release-first.ts` `checkBeforeBuild` and
  `buildAndCheck` (install, `check-packages.mjs`, tracked-clean, repack;
  no audit, no check-run read); `checkRulesets` requires only
  `pull_request`, `non_fast_forward`, `deletion`;
  `sdk-repo/README.md` R3 step 4 (no "Require status checks to pass");
  `sdk-repo/.github/workflows/release.yml` step "Dependency audit".
- Fix: in `release:first`, read
  `GET /repos/rafael-kennedy/paperfulpost-sdks/commits/<HEAD>/check-runs`
  without a token and stop unless the `ci` `checks` run concluded
  `success`; or run `pnpm audit --audit-level high` and `cargo audit` in
  the clone before the y/N. Also add "Require status checks to pass:
  `checks`" to the R3 `main` ruleset and to `checkRulesets`.

### V1-2: Build code that `release:first` runs before the login can still reach the credential after it

- Severity: minor
- Finding: The ordering guarantees that no registry credential exists
  while third-party code runs (cargo build scripts and proc macros of the
  locked crates during `cargo package`, hatchling during `uv build`). It
  does not stop that code from leaving something behind on Rafael's
  machine that acts after the login: for example a
  `~/.cargo/config.toml` `credential-provider`, which receives the token
  pasted at `cargo login`, or a background process that reads
  `~/.cargo/credentials.toml` or `~/.npmrc` once written. The plan and the
  README present the ordering as the control; this residual is not named.
- Evidence: `sdk-repo/scripts/release-first.ts`, `checkNoRegistryLogin`
  runs only in `checkBeforeBuild`, before `check-packages.mjs`; nothing
  re-reads cargo or npm configuration after the build. Plan, First
  publish: "so no registry credential exists while third-party code
  compiles".
- Fix: hash `~/.npmrc`, `$CARGO_HOME/config.toml` (and `config`), and
  any `.cargo/config*` or `.npmrc` above the clone before the build and
  stop if any changed or appeared after it; or name the residual in the
  Security section and README R4 (the attack needs a malicious locked
  crate that `cargo audit` does not flag).

### V1-3: The workflow test does not catch `permissions: write-all` on a `ci.yml` job

- Severity: minor
- Finding: `release-workflow.test.ts` looks for the text `id-token` to
  decide whether a job holds an OIDC grant. In `ci.yml` job-level
  permissions are not otherwise checked, so a job with
  `permissions: write-all` (which grants `id-token: write` and
  `contents: write`) passes the test, against the plan's alarm on
  "`id-token: write` ... in `ci.yml` at all". `release.yml` is not
  affected: there every job's permissions are compared exactly.
- Evidence: `src/devtools/release-workflow.test.ts`,
  `holdsToken = JSON.stringify(actionsJob.permissions ?? {}).includes('id-token')`
  and, for `ci`, only `check(!text.includes('id-token'), ...)`.
- Fix: for `ci`, require each job's `permissions` to be absent or exactly
  `{ contents: 'read' }`, and reject string forms (`write-all`,
  `read-all`) anywhere; add a mutation case for `write-all`.

### V1-4: Plan bookkeeping is stale

- Severity: minor
- Finding: The plan's Status still reads `In ASR`, the ASR history table
  stops at round 3 although `asr-04.md` approved the plan, the
  Verification table is empty, and Token actuals are not recorded
  (AGENTS.md rule 9).
- Evidence: `plan.md` header table (`Status | In ASR`), `## ASR history`,
  `## Verification`, `## Token actuals`.
- Fix: set the status, add the round 4 row and this report's row, and
  record the token actuals per unit.

### V1-5: The quickstart and "For agents" send outside readers to a repository they cannot see

- Severity: minor
- Finding: Until hosted test keys exist, `index.md` "For agents" says to
  take a key "from a local stack (see Quickstart)", and the quickstart says
  "use the local stack from the repository: `pnpm setup:local && pnpm
  db:seed`". That repository is private; the public SDK repository holds
  only the packages. A reader of the published docs or `llms.txt`
  (Goal 5) cannot follow either. The plan chose to keep the local stack
  until deploy, and the Unit 7 deviation says the site should not deploy
  before R4 and R6, but nothing ties the docs deploy to hosted keys.
- Evidence: `docs-site/index.md` "For agents"; `docs-site/quickstart.md`
  step 1.
- Fix: say plainly that test keys are not yet available to the public
  and arrive with launch, without the repository commands, or keep the
  docs site undeployed until hosted test keys exist and say so in the
  plan.
