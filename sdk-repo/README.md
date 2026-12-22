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

## License

MIT, for everything in this repository. See `LICENSE`.
