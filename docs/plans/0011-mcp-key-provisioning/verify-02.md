# Verification 02: Plan 0011 Create API keys through the MCP server

| Field | Value |
|---|---|
| Plan | `docs/plans/0011-mcp-key-provisioning/plan.md` |
| Commits | `e166e9d..f8de7c5` (reviewed here: `f8de7c5`) |
| Verifier | Claude Code subagent, Opus 5.6 |
| Date | 2026-12-29 |
| Verdict | PASS |

All six round 1 findings are fixed as reported. Two new minors remain, both
in unusual configurations.

## Checks

Only the fix commit was reviewed. Checks 3 and 5 carry over from round 1, as
the commit touches no schema, dependency or policy file.

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | `pnpm exec vitest run packages src/devtools/devtools-end-to-end.test.ts`: 41 passed in 8 files. The new test covers V1-1 and V1-2. Typecheck and lint on this commit, and the full run (765) on the commit before it, are as reported by the orchestrator, not rerun. |
| 2 | Security and privacy controls implemented | Pass | V1-1 and V1-3 are fixed. See V2-1 and V2-2 for the remaining edges. |
| 3 | Migration, rollback, generator changes | Pass | None in this commit. |
| 4 | Non-lint conventions | Pass | |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | None in this commit. |
| 6 | Deviations listed | Pass | The home directory fallback and the `checkAPIURL` move are listed. |
| 7 | `Plan:` trailers present | Pass | All five commits. |

## Round 1 findings

| Finding | Result | Evidence |
|---|---|---|
| V1-1 (major) | Fixed | With `HOME` unset, the path is under `homedir()`. Run on Linux only, not on Windows. |
| V1-2 | Fixed | A failed write returns the key with `savedTo: null` and `inUse: true`, and the answer says to set `PAPERFUL_KEY` after a restart. Covered by the new test. |
| V1-3 | Fixed | The built server exits 2 for `http://api.example.test` and for a value that is not a URL. It starts with https, with http to localhost, and with an empty value. |
| V1-4 | Fixed | A 429 gives a `PaperfulError` with the API's code, message and documentation link. A 502 without JSON gives `unknown_error` and `HTTP 502`. |
| V1-5 | Fixed | The guide now says to remove webhook endpoints the person did not add, after the line on revoking keys. |
| V1-6 | Fixed | The README row and the `API_HOST_PATHS` comment are now true. |

## Findings

### V2-1: An empty `HOME` or `XDG_CONFIG_HOME` still saves in the working directory

- Severity: minor
- Finding: `??` replaces only an unset variable. An empty `HOME` or
  `XDG_CONFIG_HOME`, or a relative `XDG_CONFIG_HOME`, still gives a path
  under the working directory. This needs an unusual environment and is older
  than this commit, so it is not the V1-1 case, where Windows reached it by
  default.
- Evidence: `resolveConfigDirectory({ HOME: '' })` gives `.config/paperful`,
  and `{ XDG_CONFIG_HOME: '', HOME: '/h' }` gives `paperful`.
- Fix: Use `XDG_CONFIG_HOME` and `HOME` only when they are absolute paths.
  `homedir()` itself reads `HOME`, so check its answer as well, or fall back
  to `userInfo().homedir`.

### V2-2: The MCP server does not check a saved API URL

- Severity: minor
- Finding: The new check covers `PAPERFUL_API_URL` only. The CLI checks the
  URL it ends up using, including the one in `config.json`. The MCP server
  uses a saved plain http URL as given. `login` and the MCP server both
  refuse to save such a URL now, so it takes a file edited by hand or written
  by the MCP server before this fix.
- Evidence: `mcp-main.ts` checks `process.env['PAPERFUL_API_URL']`, while
  `openKeySession` falls back to `saved?.apiURL`. Found by reading, not run.
- Fix: Check the resolved URL in `openKeySession`, or list it in Deviations.
