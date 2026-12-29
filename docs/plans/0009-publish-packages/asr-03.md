# ASR 03: Plan 0009 Publish the SDKs, CLI and MCP server as `paperfulpost`

| Field | Value |
|---|---|
| Plan | `docs/plans/0009-publish-packages/plan.md` at commit `e6a3f87d9510fcd25a6d78e86e90b9465d8d92db9bb577b3c63ea2320c3d00d6` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-22 |
| Verdict | CHANGES REQUIRED |

## Prior findings

Checked against the plan text, not the "Where fixed" table.

| ID | Status | Note |
|---|---|---|
| R1-1 to R1-6 | Resolved | Confirmed resolved in round 2; the text still matches. |
| R2-1 | Resolved | Sync exports with `git archive <sha> -- <allowlist>` from a commit on `origin/main`, never the working tree; "Pushing that branch is the publication point" is stated in Sync and Security; file list, diff stat and `y` come before the push; `sdks-sync.test.ts` runs the real export of `HEAD` and alarms on gitignored, `.env*`, `tmp/` and `codegen` paths. gitleaks is already in this repository's CI. |
| R2-2 | Resolved in part | Scoped fine-grained token, only `sync/*` pushed, tags made in the UI, `main` branch ruleset with no bypass, `release:mcp-listing` run from the public clone at the tag: all in the text. The token as specified cannot do the sync it is for, and the "Pull requests write" it does hold lets the script merge its own pull request, so the plan's claim that code lands on `main` only through a pull request Rafael merges is not yet true. Tracked as R3-1. |
| R2-3 | Resolved | Lockfiles carried from this repository (unit 5 picks the mechanism), version-equality test, `pnpm audit`, `pip-audit` (already a dev dependency in `packages/python/pyproject.toml`) and checksummed `cargo audit` in public `ci.yml` and `build`, enforced by the workflow test. |
| R2-4 | Resolved | `hatchling` pinned, `build-constraints.txt` with hashes and `--require-hashes` everywhere `uv build` runs; pnpm from corepack with a `packageManager` hash; `pnpm/action-setup` forbidden by the test. |
| R2-5 | Resolved, with a gap | `codegen` gets its own workspace, standalone tsconfigs, `@types/node`, and the sync test builds and tests the exported tree. The scaffolding still omits what the packages' tests and the MCP typecheck rely on today (R3-4, minor); the sync test will catch it during unit 5, so not a major. |
| R2-6 (minor) | Resolved | First publish order: frozen install, checks, y/N, then logins, logout in `finally`; R4 no longer logs in first. |
| R2-7 (minor) | Resolved | Shrinkwrap with pack test; `npx paperfulpost@<version>` and the test covers any `npx paperfulpost` line. |
| R2-8 (minor) | Resolved | TXT check against a committed public key; Zone DNS edit rule; residual stated. Ordering gap in R7 is R3-3. |
| R2-9 (minor) | Resolved | `cargo package --locked --no-verify` and SHA-256 compare against the built `.crate`; test updated. |
| R2-10 (minor) | Resolved | Triggers and per-file permissions tested; Node 24 with npm 11.5.1 or later, checked at run time. |

## Findings

### R3-1: The sync token cannot push the workflows, and can merge its own pull request

- Severity: major
- Category: security
- Finding: Two problems with the one token R3 creates. (a) GitHub rejects
  any push that adds or changes a file under `.github/workflows/` from a
  token without the Workflows write permission ("refusing to allow a
  Personal Access Token to create or update workflow ... without
  `workflow` scope"). The sync allowlist includes `ci.yml` and
  `release.yml`, so Rafael's very first sync in R3 fails, as does every
  later sync that touches a workflow. The token spec says "nothing else".
  (b) "Pull requests Read and write" plus "Contents Read and write" lets
  the token open a pull request and merge it through the API. The `main`
  ruleset requires a pull request but no approvals (Rafael cannot approve
  his own pull request on a personal repository, so approvals cannot be
  required). A changed sync script, which is agent-written code in this
  repository, can skip the `y` prompt, push, open and merge in one run.
  The approval-page control ("check the commit shown is the tip of
  `main`") then passes, because the commit is the tip of `main`. This is
  the R2-2 concern in a narrower form. Once Workflows write is added for
  (a), a related point needs stating: a tag runs the `release.yml` of the
  tagged commit, so the `build` job's ancestor check does not protect
  against a token-pushed `sync/*` commit with an edited workflow and a
  `v*` tag created through the admin bypass; the approval-page check is
  the control that does. Separately, Security says the token "exists only
  for one push", but R3 saves it for 90 days in the password manager.
- Evidence: R3: "Permissions: Contents Read and write, Pull requests Read
  and write, nothing else"; Sync: "The push and `gh pr create` use a
  fine-grained GitHub token"; Sync allowlist: "`.github/workflows/ci.yml`
  and `release.yml`"; Approach: "lands on `main` only through a pull
  request he merges"; Security: "exists only for one push" and "Residual:
  the token acts as Rafael, an admin, so it could create a tag past the
  ruleset if the script were changed".
- Suggested fix: This is a simplification. Token permissions become
  Contents write and Workflows write, no Pull requests. The script pushes
  `sync/<sha>` and prints the compare URL; Rafael clicks "Create pull
  request" and merges. Drop `gh pr create` and the `gh` dependency from the
  sync. Update the Security residual: the token can push branches,
  including workflow edits, and as admin can create a tag on them. The
  control is that Rafael approves only a run he started himself, by
  tagging in the UI, whose commit is the tip of `main`. Fix the "one push"
  wording.

### R3-2: The first sync targets an empty repository with no `main`

- Severity: minor
- Category: correctness
- Finding: R3 creates the repository with "no template" and nothing
  else, so it has no commits and no `main`. The script's "`git diff
  --stat` against the public `main`" and the pull request's base then do
  not exist, and whichever branch is pushed first becomes the default
  branch, which the `main` ruleset ("target the default branch") then
  covers.
- Evidence: R3: "New repository `paperfulpost-sdks`, Public, no template,
  default (SHA-1) object format > Create."
- Suggested fix: In R3, tick "Add a README file" so `main` exists, and
  have the script handle a `main` holding only that README (the first
  sync replaces it).

### R3-3: The MCP public key is committed after the tag it must be read from

- Severity: minor
- Category: correctness
- Finding: `release:mcp-listing` runs from the clone at the released tag
  and compares TXT records with "the expected public key, committed in
  `sdk-repo/`". R7 generates that key only after R6 has tagged `v0.1.0`,
  then says to commit it here and sync it. At the `v0.1.0` tag the key is
  absent, so the first listing cannot run its check without another
  release.
- Evidence: R7: "In the `paperfulpost-sdks` clone at the released tag.
  Once: `pnpm release:mcp-listing --init` ... commit the printed public
  key here and sync it."
- Suggested fix: Move the "Once" part (generate key, add TXT record,
  commit the public key) before the first sync in R3, so it is in the
  tree `v0.1.0` tags. `--init` then needs no clone at a tag.

### R3-4: The public scaffolding lacks what the packages' tests and MCP typecheck use today

- Severity: minor
- Category: correctness
- Finding: The MCP sources and tests import `paperful`, `paperful/errors`
  and `paperful/node` (to be renamed), which today resolve through the
  private root `tsconfig.json` `paths` and `vitest.config.ts` aliases to
  the SDK's `src/`. The private vitest config also loads
  `src/test-utils/block-network.ts` and a global setup that builds a test
  database. In the public tree, with standalone tsconfigs and no vitest
  config in the scaffolding list, those imports resolve to the SDK
  package's `dist/`, so the SDK must be built before the MCP typecheck and
  tests, and the public tests run without the network block. The sync test
  will catch the failure, but unit 5 will find this mid-execution.
- Evidence: `vitest.config.ts` aliases `paperful*` to
  `packages/paperful/src/...`; `tsconfig.json` lines 23 to 28; plan
  scaffolding list: "root `package.json` ..., `pnpm-workspace.yaml`, a
  root `Cargo.toml` ..., README, LICENSE, `scripts/`, and
  `.github/workflows/ci.yml` and `release.yml`".
- Suggested fix: Add a public `vitest.config.ts` to the scaffolding list
  (no aliases, no global setup), and state that public CI, `build` and
  `check-packages.mjs` build the SDK before typechecking the MCP package.

### R3-5: Tools Rafael's machine needs are not listed

- Severity: minor
- Category: scope
- Finding: The hand scripts need `gitleaks` (sync), `gh` with a login
  (`release:first` reads rulesets and environments with `gh api`), Node
  with corepack, `uv` and a Rust toolchain (`check-packages.mjs` compiles
  all three). The steps list none of these, so the first run of R3 or R4
  can stop on a missing tool.
- Evidence: Sync: "key-shaped content (gitleaks over the tree)"; R3:
  "`release:first` reads these settings with `gh api`"; R4 starts at
  `pnpm release:first`.
- Suggested fix: One line before R1 listing the tools and versions, and
  have each script check for them first with a clear message.

### R3-6: The public root Cargo workspace adds a second lockfile location for no gain

- Severity: minor
- Category: correctness
- Finding: Unit 1 makes `packages/rust` a standalone package with its own
  `Cargo.lock`. The public scaffolding then wraps it in a root workspace
  whose `Cargo.lock` is a copy of that file at another path. Two
  lockfile homes for one crate is something the version-equality test
  must handle, and a workspace root changes where `cargo package` and
  `cargo audit` look.
- Evidence: Sync: "a root `Cargo.toml` workspace whose only member is
  `packages/rust`"; "the root `Cargo.lock` is `packages/rust/Cargo.lock`".
- Suggested fix: Drop the root `Cargo.toml`; run cargo with
  `--manifest-path packages/rust/Cargo.toml` (or from that directory) in
  public CI, `build`, `crates` and the hand scripts, so the lockfile
  travels as is, like `uv.lock`.

## Compliance checklist coverage

- Section 1 (classification): applies lightly. Artifacts `public`, tokens
  and the DNS key secrets. Covered.
- Section 2 (security): applies. Secrets, least privilege, supply chain,
  vulnerability scanning, new dependencies and breach detection covered;
  the sync token's scope is the remaining gap (R3-1).
- Section 3 (privacy): does not apply; no personal data. Correctly stated.
- Section 4 (HR law): does not apply. Correctly stated.
- Section 5 (SOC2): CC8 evidence (environment approval, provenance, merged
  sync pull request) is coherent once R3-1 makes the merge Rafael's alone;
  CC7 scanning on the release path now covered.
- Section 6 (AI): does not apply to the packages.

## Out of scope

- The earlier note on defensively registering near-names (`paperful` on
  npm, look-alikes on PyPI and crates.io) remains Rafael's call.
- crates.io can reportedly be set to accept only trusted publishing for a
  crate, like npm's "disallow tokens". If that is available when R5 runs,
  it is a one-click addition; not required.

## Verdict rationale

Every round 2 finding is reflected in the plan text, and the export,
lockfile, build-backend and workflow controls are now sound. One major
remains: the sync token as written cannot push the workflow files, and
the permission it does hold lets agent-written code merge its own pull
request, which defeats the review the design relies on. The fix removes
a permission and a dependency rather than adding a safeguard.

Counts: 0 blockers, 1 major, 5 minors.
