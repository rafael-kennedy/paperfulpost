# paperfulpost SDKs

The published client packages for the paperfulpost API: have a person sign a
PDF on paper and follow it to the result.

| Registry | Package | Folder |
| --- | --- | --- |
| npm | `paperfulpost` (SDK and CLI) | `packages/paperful` |
| npm | `paperfulpost-mcp` (MCP server) | `packages/paperful-mcp` |
| PyPI | `paperfulpost` | `packages/python` |
| crates.io | `paperfulpost` | `packages/rust` |

Each folder's README shows how to install and use its package. The API
reference and guides are at https://app.paperfulpost.com/docs.

This repository is a publishing mirror. Its contents are copied from the
private paperfulpost repository, and a change made here is replaced by the
next copy, so it does not take pull requests. For questions and problems,
contact support through https://app.paperfulpost.com/docs.

## How releases work

`ci.yml` checks every pull request and every push to `main`: the packages
build and pass their tests, pack with nothing missing or extra, and their
locked dependencies have no known high advisory.

`release.yml` runs on a `v*` tag. Its `build` job checks that the tagged
commit is on `main` and that the tag names every package's version, audits,
compiles and packs everything. The `npm`, `pypi` and `crates` jobs wait for
approval in the `release` environment, then publish the files `build`
checked by trusted publishing: each registry accepts a short-lived token
GitHub issues to this workflow, and this repository stores no registry
token.
npm releases carry provenance and PyPI releases carry attestations.

## Releasing

For the maintainer. A publish cannot be undone: a registry keeps every
version for good, and this repository is public for good. Every step
below that publishes asks you first, and the scripts stop at any check
that does not hold, before anything is published.

No workflow or agent holds a token for this repository or a registry. The
sync token is yours, typed at a prompt per sync, and CI holds no
long-lived token: each release job gets a short-lived one from GitHub
after you approve it.

### What you need on your machine

Node 24 with corepack (`corepack enable pnpm`), gitleaks (for the sync),
uv, a Rust toolchain (rustup) with cargo-audit (`cargo install
cargo-audit --locked`, for the first publish), and Go (for the MCP
listing only). The
scripts check for each tool they call and name any that is missing. No
`gh` login is needed: the scripts read GitHub's public API without one.

Steps R1 to R3 can happen any time; R4 to R7 after the packages are ready
on `main`. Do R2 and R6 close together: until PyPI has the first release,
anyone could claim the name and void the pending publisher.

### R1 npm account

npmjs.com > Sign Up. Then avatar > Account > Two-Factor Authentication >
Enable 2FA, mode "Authorization and writes".

### R2 PyPI account and pending publisher

pypi.org > Register > verify your email > Account settings > Add 2FA with
authentication application. Then Your account > Publishing > Add a new
pending publisher > GitHub: project `paperfulpost`, owner
`rafael-kennedy`, repository `paperfulpost-sdks`, workflow `release.yml`,
environment `release` > Add.

### R3 GitHub repository, crates.io, MCP key, first sync

1. GitHub > Settings > Password and authentication: two-factor
   authentication on.
2. GitHub > New repository: name `paperfulpost-sdks`, Public, no
   template, tick "Add a README file", object format SHA-1 (the default)
   > Create repository.
3. In it, Settings > Actions > General > "Require approval for all
   external contributors" > Save.
4. Settings > Rules > Rulesets > New ruleset > New branch ruleset: name
   `main`, Enforcement status Active, Target branches > Add target >
   Include default branch; tick "Restrict deletions", "Require a pull
   request before merging", "Require status checks to pass" (Add checks >
   type `checks`, the job of the `ci` workflow > pick it) and "Block force
   pushes"; leave the bypass list empty > Create.
5. Settings > Environments > New environment: name `release` > Configure
   environment. Tick "Required reviewers" and add `rafael-kennedy`; leave
   "Prevent self-review" off (you both tag and approve). Deployment
   branches and tags: Selected branches and tags > Add deployment branch
   or tag rule > Ref type Tag, name pattern `v*` > Add rule. Save
   protection rules.
6. Settings > Rules > Rulesets > New ruleset > New tag ruleset: name
   `release tags`, Enforcement status Active, Target tags > Add target >
   Include by pattern `v*`; tick "Restrict creations", "Restrict updates"
   and "Restrict deletions"; Bypass list > Add bypass > Repository admin
   > Create.
7. GitHub > Settings > Developer settings > Personal access tokens >
   Fine-grained tokens > Generate new token: name `sdks-sync`, expiration
   90 days, Repository access: Only select repositories >
   `paperfulpost-sdks`; Permissions > Repository permissions: Contents
   Read and write, Workflows Read and write, nothing else > Generate
   token. Save it in your password manager; it is never stored anywhere
   else.
8. crates.io > Log in with GitHub > Account Settings > add and verify
   your email.
9. MCP registry key, once, before the first sync. In the private
   repository: `pnpm release:mcp-listing --init`. It prints a new private
   key (save it in your password manager as "paperfulpost MCP registry
   key", then clear the terminal's scrollback), the TXT record, and writes
   the public key to `sdk-repo/mcp-public-key.txt`. Cloudflare >
   paperfulpost.com > DNS > Records > Add record: Type TXT, Name `@`,
   Content the printed `v=MCPv1; k=ed25519; p=...` value > Save. Commit
   `sdk-repo/mcp-public-key.txt` and merge it.
10. First sync, in the private repository: `pnpm sdks:sync`. Read the
    printed file list and diff stat, type `y`, paste the `sdks-sync` token
    at the hidden prompt. Open the printed compare URL > Create pull
    request, wait for the `ci` check > Merge pull request.

`pnpm release:first` reads these settings from GitHub's public API and
stops if the repository is not public, `release` has no required
reviewer `rafael-kennedy` or admits anything but the tag rule `v*`, the
`main` rules lack the pull request, force push, deletion or `checks`
status check rule, or no active tag ruleset restricts `v*`.

### R4 first publish of npm and crates.io

npm and crates.io cannot trust a workflow for a package that does not
exist yet, so the first version of each is published by hand. PyPI's
first comes from the workflow (R2's pending publisher), so no PyPI token
ever exists.

1. crates.io > Account Settings > API Tokens > New Token: name
   `first-publish`, expiration 1 day, scopes `publish-new` only, crates
   `paperfulpost` > Generate Token. Keep the page open.
2. A fresh clone: `git clone https://github.com/rafael-kennedy/paperfulpost-sdks.git`,
   then in it `pnpm release:first`. Be logged out of npm and cargo
   (`npm logout`, `cargo logout`) with no `NPM_TOKEN` or
   `CARGO_REGISTRY_TOKEN` in the shell; it checks.
3. It checks the clone (clean, at the tip of `origin/main`), the GitHub
   settings, that the `ci` workflow passed on that commit, and that no
   registry login exists; installs with scripts off, compiles and packs
   every package with `check-packages.mjs`, checks that the crate repacks
   to the same bytes, runs `pnpm audit`, `pip-audit` and `cargo audit`,
   and checks that no credential provider or token helper appeared in
   `~/.cargo/config.toml` or `~/.npmrc`. It shows each package's file
   list and SHA-256 and asks `y` for each. Any other answer stops it with
   nothing published.
4. Only then: `npm login` (your browser or password and 2FA), and
   `cargo login`, where you paste the token. It publishes the checked
   tarballs, SDK then MCP server, with `--ignore-scripts` (npm asks your
   2FA code), then the crate with `--no-verify`. `npm logout` and
   `cargo logout` run at the end even when something fails.
5. crates.io > Account Settings > API Tokens > `first-publish` > Revoke.

What the order does not cover: the build runs third-party code (cargo
build scripts and proc macros, the Python build backend) before the
login, and that code could leave something on your machine that acts
after it, such as a cargo credential provider that receives the token you
paste, or a background process that reads `~/.cargo/credentials.toml` or
`~/.npmrc` once written. The script refuses the first; it cannot see the
second. Both need a malicious locked dependency that the audits and CI did
not flag. If in doubt, run R4 on a fresh user account or virtual machine.

If it stops halfway (a 2FA timeout, a network error), run it again from a
fresh clone: a package the registry already has with the same bytes is
skipped, and one with other bytes stops it.

### R5 trusted publishers

npmjs.com/package/paperfulpost > Settings > Trusted Publisher > GitHub
Actions: Organization or user `rafael-kennedy`, Repository
`paperfulpost-sdks`, Workflow filename `release.yml`, Environment name
`release` > Set up connection. Same page, Publishing access > "Require
two-factor authentication and disallow tokens" > Update Package
Settings. Repeat for npmjs.com/package/paperfulpost-mcp.

crates.io/crates/paperfulpost > Settings > Trusted Publishing > Add:
repository owner `rafael-kennedy`, repository name `paperfulpost-sdks`,
workflow filename `release.yml`, environment `release` > Add. If the page
offers "trusted publishing only", turn it on.

### R6 tag a release

github.com/rafael-kennedy/paperfulpost-sdks > Releases > Draft a new
release > Choose a tag: type `v0.1.0` (the version in every manifest) >
Create new tag on publish; Target `main`; title `v0.1.0` > Publish
release. Then Actions > release > the new run > Review deployments: check
that the commit shown is the tip of `main` and that you started this run
> tick `release` > Approve and deploy. For 0.1.0, PyPI publishes and npm
and crates.io skip the versions R4 published.

Later versions: bump the version in the private repository, merge,
`pnpm sdks:sync`, merge the pull request here, then tag and approve as
above. Approve only a run you started by tagging, on the tip of `main`.

### R7 MCP registry listing

After each release, in a clone of this repository at the released tag:

```sh
git fetch --tags origin
git checkout v0.1.0
pnpm release:mcp-listing
```

It checks that the clone is clean, at a `v*` tag that origin has at the
same commit and that is on `main`; that `server.json` names that version
and the npm package, which npm already has; and that the TXT records of
paperfulpost.com hold exactly one MCP key, the one in
`mcp-public-key.txt`. It builds mcp-publisher from its pinned source
(checked against the Go checksum pinned in the script), shows
`server.json` and asks `y`, then asks for the key at a hidden prompt and
checks it against `mcp-public-key.txt`. It logs in, publishes and logs
out in a throwaway home folder, and prints the listing it reads back from
registry.modelcontextprotocol.io.

### Rotating the MCP key

When the key may have leaked: Cloudflare > paperfulpost.com > DNS >
Records, delete the old MCPv1 TXT record. In the private repository delete
`sdk-repo/mcp-public-key.txt`, run `pnpm release:mcp-listing --init`, add
the new TXT record, commit the new public key, merge and sync. The next
R7 uses the new key; replace the old one in your password manager.

### If a release you did not approve appears

npm, PyPI and crates.io email the owner on every publish. A version you
did not approve, or a release run you did not start, means:

1. Mark it unusable: `npm deprecate paperfulpost@<version> "compromised, do not use"`
   (and `paperfulpost-mcp`); pypi.org > Your projects > paperfulpost >
   Manage > Releases > the version > Options > Yank; crates.io:
   `cargo yank --version <version> paperfulpost` (a 1-day token, revoked
   after).
2. Remove the trusted publishers: npm package Settings > Trusted
   Publisher > remove; PyPI project > Manage > Publishing > remove;
   crates.io crate Settings > Trusted Publishing > remove.
3. Revoke every token: the `sdks-sync` token (GitHub > Settings >
   Developer settings > Fine-grained tokens > Delete), any crates.io or
   npm token, and GitHub sessions and OAuth apps you do not recognize.
4. Read this repository's Actions log (who started which run, which
   commit, who approved), its rulesets and environment settings, and the
   history of `main`.
5. Check the MCP listing (registry.modelcontextprotocol.io, search
   `com.paperfulpost/mcp`) and the TXT records of paperfulpost.com. Anyone
   who can edit that zone can add a key and rewrite the listing, so check
   Cloudflare > Manage Account > Members and My Profile > API Tokens: no
   token may hold Zone DNS Edit (the owner scripts' `pfp-owner-scripts`
   token holds none). Remove any MCPv1 record that is not yours, then
   rotate the key as above.
6. Publish a fixed version through the normal path (R6), and say what
   happened where users will see it.

## License

MIT, for everything in this repository. See `LICENSE`.
