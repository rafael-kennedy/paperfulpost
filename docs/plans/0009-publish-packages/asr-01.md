# ASR 01: Plan 0009 Publish the SDKs, CLI and MCP server as `paperfulpost`

| Field | Value |
|---|---|
| Plan | `docs/plans/0009-publish-packages/plan.md` at commit `ef08f4b950f5f3542a2f659d2611e8bd8cf75fb8f7c1983b59210973008f9046` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-22 |
| Verdict | CHANGES REQUIRED |

## Prior findings

_Round 1: none._

## Findings

### R1-1: The release gates and provenance assume a public repository; paperfulpost is private

- Severity: blocker
- Category: security
- Finding: The plan's whole CI trust story rests on three GitHub and npm
  features that this repository very likely does not have. (a) npm generates
  provenance only for packages published from a public repository; from a
  private one, trusted publishing still works but no provenance is attached,
  so goal 3 ("with provenance") and the SOC2 claim fail. (b) Environment
  required reviewers and deployment tag rules on a private repository need a
  paid GitHub plan (plan 0007's ASR established required reviewers need
  Enterprise on a private repo, and plan 0007 decision B6 moved production
  deploys to Rafael's machine for exactly that reason). (c) Tag rulesets on a
  private repository also need a paid plan. If (b) and (c) do not exist, the
  `release` environment is either unsaveable or unprotected. Then any branch
  that agents push can edit `release.yml` (the file name the registries
  trust), keep `environment: release`, trigger on its own push, and mint an
  OIDC token that npm, PyPI and crates.io accept. That publishes attacker or
  prompt-injected code under `paperfulpost` with no click from Rafael, which
  is the agent path the plan says it closes ("Rafael approves each release;
  only he can create `v*` tags").
- Evidence: Plan: "provenance is automatic (trusted publishing, public
  repository)"; "Idle cost: $0. Registries and public-repo Actions minutes
  are free"; R3 "Required reviewers `rafael-kennedy` > Deployment branches and
  tags: Selected, Add rule, Tag `v*`"; "New tag ruleset ... Restrict
  creations". Plan 0001 line 212: "Decided: its own private repo
  `paperfulpost`". Plan 0007 asr-02 R2-1: "GitHub's documentation ... makes
  environments and deployment branches available for private repositories
  only on Pro, Team or Enterprise, and other protection rules, required
  reviewers included, only on GitHub Enterprise." Plan 0007 decision B6:
  "GitHub's required-reviewer gate needs Enterprise for a private repo (a
  per-seat idle cost)". The release-workflow test only checks that a job
  names `environment: release`, not that the environment is protected.
- Suggested fix: Confirm the current GitHub and npm documentation and cite
  it. Then pick a structure that does not depend on paid private-repo
  features and add it as a blocking open decision for Rafael. Candidates:
  (1) publish from a separate public repository that holds only `packages/`
  (synced by a reviewed script), which gets provenance and free environment
  protection; (2) publish every release from Rafael's machine like
  `deploy:production` (no provenance, no CI OIDC at all, no trusted
  publisher configured); (3) a paid plan, which is a recurring fee needing
  his approval under principles section 1. Whatever is chosen, add a
  runbook check (or `gh api` call in `release:first`) that fails if the
  environment has no required reviewer and no tag-only deployment rule, and
  fix the cost and compliance sections' "public repository" wording.

### R1-2: MCP registry GitHub OIDC trusts the whole account, not this workflow

- Severity: major
- Category: security
- Finding: `mcp-publisher login github-oidc` for an `io.github.<owner>/*`
  name checks, as this reviewer understands the registry, only that the OIDC
  token's repository owner is `rafael-kennedy`. It does not check workflow
  file, environment or ref. Any workflow run in any of Rafael's repositories,
  including a `pull_request` run of an agent-pushed branch that adds
  `id-token: write`, can republish `server.json` for
  `io.github.rafael-kennedy/paperfulpost`, pointing it at a different npm
  package that declares the same `mcpName` (anyone can publish such a
  package). Agents that install from the registry listing would then run
  attacker code with their `PAPERFUL_KEY`. The release-workflow test cannot
  catch this because the attack uses a different workflow file.
- Evidence: Plan: "`mcp-registry` (after `npm`): `mcp-publisher login
  github-oidc`, publish." Decision 6: "`io.github.rafael-kennedy/paperfulpost`
  ... Rejected: `com.paperfulpost`, which needs a signing key stored as a CI
  secret." `ci.yml` runs on `pull_request` for same-repository branches.
- Suggested fix: Confirm the registry's current claim checks and cite them.
  If owner-only, either use DNS-based `com.paperfulpost` with the key held
  only on Rafael's machine (registry publish from `release:first` and a
  later hand step, not CI), or keep the GitHub namespace and add a test that
  no workflow other than `release.yml` requests `id-token`, plus a
  documented check of the listing after each release. Record the residual
  risk in Security and privacy.

### R1-3: The build job is the real trust boundary and is left open (cache, full monorepo install, unpinned downloads)

- Severity: major
- Category: security
- Finding: The publish jobs ship exactly what the `build` job uploads, so
  code that runs in `build` can ship malicious bytes with valid provenance
  and attestations without ever touching a token. The plan hardens the
  publish jobs and leaves `build` as an ordinary CI job: it "uses
  `ci.yml`'s" setup, which includes `cache: pnpm` (Actions caches written by
  `main` runs are readable by tag runs, a known poisoning path), installs the
  whole monorepo dev tree (vite, wrangler, playwright, with `esbuild`,
  `workerd` and `sharp` install scripts allowed), and the plan does not say
  how `mcp-publisher` or `uv` are obtained. `ci.yml` already fetches a binary
  with `curl | tar` and no checksum. The release-workflow test only checks
  `uses:` pins, so an unverified `run: curl ...` in a job with
  `id-token: write` passes it. Checklist section 2 asks that new
  dependencies be named with a reason and install scripts be off unless
  allowlisted.
- Evidence: Plan: "Job `build` (no `id-token`) uses `ci.yml`'s plain-git
  checkout ... builds, `pnpm pack`s, `uv build`s"; "the npm and PyPI publish
  jobs run no build code"; "Alarms on: ... an action not pinned to a
  40-character SHA". `ci.yml`: `cache: pnpm`; `curl -sSfL
  https://github.com/gitleaks/...tar.gz | tar -xz gitleaks`.
  `pnpm-workspace.yaml`: `onlyBuiltDependencies: esbuild, workerd, sharp`.
- Suggested fix: In `release.yml`: no `cache:` on any setup action; install
  only what the packages need (`pnpm install --frozen-lockfile
  --ignore-scripts --filter` the two packages and their deps); pin
  `mcp-publisher`, `uv` and Node versions and verify each downloaded binary
  against a SHA-256 written in the workflow. Extend the release-workflow
  test to alarm on `cache:` and on any `curl`/`wget` without a following
  checksum check. Name `mcp-publisher`, `pypa/gh-action-pypi-publish`,
  `rust-lang/crates-io-auth-action` and the artifact actions as new
  dependencies with reasons.

### R1-4: `cargo publish` compiles every dependency while holding the crates.io token

- Severity: major
- Category: security
- Finding: `cargo publish` verifies by building the packaged crate, which
  runs the build scripts and proc macros of the whole dependency graph
  (`serde_derive`, `reqwest`'s TLS stack and others) in the same step whose
  environment holds the 30-minute token. A compromised dependency can read
  `CARGO_REGISTRY_TOKEN` and publish its own `paperfulpost` version first.
  The plan names the risk and accepts it, but there is a cheap removal: the
  build job already compiles the package.
- Evidence: Plan: "`cargo publish --locked -p paperfulpost` (no provenance
  on crates.io yet)"; "the crates job must compile, with a 30-minute
  crate-scoped token". Tests: "CI's Rust step also runs `cargo package
  --locked`, which compiles the packaged crate."
- Suggested fix: Run `cargo package --locked` (the compile) in `build`, and
  `cargo publish --locked --no-verify -p paperfulpost` in the `crates` job,
  so no third-party code runs while the token exists. Have the
  release-workflow test assert `--no-verify` in that job and that the
  crates job has no `cargo build`, `cargo test` or `cargo package` step.

### R1-5: Dropping the old-name guard reopens a known hijack path

- Severity: major
- Category: security
- Finding: PyPI `paperful` is a different project and npm `paperful` and
  `@paperful` are unowned or unknown. Any leftover `pip install paperful`,
  `npx paperful`, `npx -y @paperful/mcp` or `cargo add paperful` in a docs
  page, llms.txt, a README, a generated snippet or CLI help text sends an
  integrator, or an agent holding a key, to someone else's code. The repo
  already has a test that guards exactly this (`npx paperful` lines), and
  the plan removes the guard's premise (`private: true`) and states it will
  add no replacement. That is the one old-name check that catches a real
  security regression, not churn.
- Evidence: Plan: "No Playwright tests (no browser change), and no
  grep-for-old-name test." `src/devtools/docs-site.test.ts`: "Unpublished:
  npx would fetch whatever package of that name a registry holds, and the
  reader would type a key into it." Current references:
  `docs-site/guides/mcp.md` "`@paperful/mcp` is an MCP server",
  `README.md` "package `@paperful/mcp`", `packages/paperful/src/cli-main.ts`
  "The `paperful` binary (npx paperful)".
- Suggested fix: Keep a narrow test, not a broad rename grep: over
  `docs-site/**` (including generated reference pages and llms.txt),
  package READMEs, root README and `paperfulpost --help` output, fail on an
  install or exec command (`npm i`, `npm install`, `pnpm add`, `npx`,
  `pip install`, `uv add`, `uv pip install`, `cargo add`, MCP `args`) whose
  package name is `paperful` not followed by `post`, or `@paperful/`.

### R1-6: The install smoke test resolves unlocked packages with install scripts on, inside `pnpm test`

- Severity: major
- Category: testing
- Finding: "install both tarballs into an empty temp project" and "import
  the wheel in an isolated `uv run`" resolve `@modelcontextprotocol/sdk`,
  `zod`, `httpx` and their trees fresh from the registries with no lockfile,
  with install scripts enabled, on every `pnpm test` on every developer and
  agent machine and in CI. That breaks checklist section 2 ("install scripts
  off unless allowlisted", lockfile committed) for the test path, makes the
  test network-dependent and flaky in sandboxes, and lets a broken upstream
  release fail unrelated PRs. The plan also contradicts itself on where it
  runs: unit 3 says "a CI step running them", Tests says "run by `pnpm
  test` in CI".
- Evidence: Plan Tests section, quoted above; Work unit 3; `AGENTS.md`
  command table lists `pnpm test` as the all-tests command agents run.
- Suggested fix: Run the npm install with `--ignore-scripts` and
  `--prefer-offline` against versions taken from `pnpm-lock.yaml` (or
  install from the pnpm store with `--offline`), and the Python import with
  `uv`'s locked versions. Put the pack and install tests behind one named
  script (for example `pnpm test:packages`) that CI runs as its own step,
  and say so in both places.

### R1-7: CI release can ship a commit that is not on `main`

- Severity: minor
- Category: security
- Finding: The hand path refuses anything but `origin/main`; the CI path
  checks only that the tag equals the manifest versions. A `v*` tag on an
  unmerged branch commit (including one with a different `release.yml`)
  builds and, once approved, ships code no one reviewed. The approval screen
  shows a tag name, not a diff. Also, the tag name should reach shell steps
  through `env:`, not `${{ }}` interpolation.
- Evidence: Plan: "`pnpm release:first` ... refuses a dirty tree or HEAD
  other than `origin/main`"; build job "checks the tag equals every manifest
  version".
- Suggested fix: In `build`, fetch `main` and fail unless the tagged commit
  is an ancestor of `origin/main`; pass `github.ref_name` via `env`. Add both
  to the release-workflow test.

### R1-8: First-publish script leaves an npm session and is vague about what it publishes

- Severity: minor
- Category: security
- Finding: `cargo logout` runs on exit; nothing logs npm out, so the
  `npm login` session stays in `~/.npmrc`. "then `npm publish` for both npm
  packages" does not say it publishes the `pnpm pack` tarballs; running
  `npm publish` in `packages/paperful-mcp` would ship the literal
  `workspace:*` range and a broken package, permanently at 0.1.0.
- Evidence: Plan, First publish paragraph.
- Suggested fix: Publish the same tarballs the pack test checked
  (`npm publish <tarball> --ignore-scripts`), and run `npm logout` in the
  same `finally` as `cargo logout`.

### R1-9: No breach detection named for the new registry integrations

- Severity: minor
- Category: compliance
- Finding: Checklist section 2 requires a plan that adds an external
  integration to say how a breach of it would be detected. A hijacked
  publish is the breach here; the plan names no detection.
- Evidence: Security and privacy section lists prevention controls only.
- Suggested fix: State that npm, PyPI and crates.io publish notification
  emails go to Rafael and that any version he did not approve triggers
  deprecate or yank plus token and trusted-publisher revocation; add one line
  to the Releasing section.

### R1-10: Docs tell agents to run whatever version is latest

- Severity: minor
- Category: security
- Finding: `npx -y paperfulpost-mcp` with a key in `env` runs the newest
  published version at every client start, so any future bad release reaches
  every configured agent automatically.
- Evidence: Plan Docs paragraph: "an `mcpServers` entry running `npx -y
  paperfulpost-mcp` with `PAPERFUL_KEY`".
- Suggested fix: Show `paperfulpost-mcp@<version>` in the docs and
  `server.json`, rendered from the manifest version, which the
  package-versions test already checks.

### R1-11: Package metadata links to a private repository

- Severity: minor
- Category: correctness
- Finding: "repository and homepage links" on public packages pointing at a
  private repo show users a 404 and publish the repo path. Ties to R1-1.
- Evidence: Plan Manifests paragraph; plan 0001 "private repo".
- Suggested fix: Point `homepage` at the docs site; set `repository` only to
  a public repository if R1-1's fix creates one.

## Compliance checklist coverage

- Section 1 (classification): applies lightly; the plan classifies artifacts
  as `public` and the OIDC and crates tokens as secrets. Covered.
- Section 2 (security): applies. Secrets and least privilege covered in
  intent; gaps in R1-1 (gates not available), R1-2, R1-3, R1-4 (supply
  chain), R1-6 (install scripts in tests), R1-9 (breach detection).
- Section 3 (privacy): does not apply; no personal data is published. The
  plan says so correctly.
- Section 4 (HR law): does not apply. Covered.
- Section 5 (SOC2): CC8 evidence claim ("environment approval, provenance")
  is not achievable as written on a private repository (R1-1).
- Section 6 (AI): does not apply to the packages themselves; the MCP server
  is test-key only.

## Out of scope

- Defensively registering npm `paperful` and the `@paperfulpost` scope, and
  PyPI and crates.io near-variants, would reduce typosquat confusion. A
  plan-level choice for Rafael, not a defect here.
- The window between R2 (PyPI pending publisher) and R6 lets anyone claim
  PyPI `paperfulpost` first, voiding the pending publisher. Worth noting in
  the runbook as "do R2 and R6 close together".
- Publishing 0.1.0 before the API shape is final freezes that shape in the
  registries; decision 3 already puts the timing to Rafael.

## Verdict rationale

The plan is careful about the publish jobs, but its central controls
(environment approval, tag-only deployment, npm provenance) assume features a
private repository on Rafael's plan most likely lacks, which the project
already learned in plan 0007; without them an agent-pushed branch can publish
to the registries. Four majors close further supply-chain paths (account-wide
MCP registry trust, an open build job, token-holding cargo compile, a dropped
old-name guard) and fix an unlocked, network-bound test.
