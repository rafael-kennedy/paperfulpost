# Verification 01: Plan 0011 Create API keys through the MCP server

| Field | Value |
|---|---|
| Plan | `docs/plans/0011-mcp-key-provisioning/plan.md` |
| Commits | `e166e9d..011f020` (code: `011f020`) |
| Verifier | Claude Code subagent, Opus 5.6 |
| Date | 2026-12-29 |
| Verdict | FINDINGS |

One major and five minors. The API, SQL, approval page and return after sign
in are sound. The findings are in the MCP server's handling of the key on the
person's machine, and in docs and comments.

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | All five vitest entries and the Playwright test exist. Rerun here: `key-approval.test.ts`, `after-sign-in-browser.test.ts` and the MCP package's tests, 12 passed in 4 files. The full run (765 tests), lint, typecheck and Playwright results are as reported by the orchestrator, not rerun. |
| 2 | Security and privacy controls implemented | Pass, except V1-1 and V1-3 | Cross-account reuse, no session, live mode, altered, expired and revoked links are tested, as are the rate limit and hidden characters in names. The gaps are where the key is saved and which URLs it is sent to. |
| 3 | Migration, rollback, generator changes | Pass | No table change. `api_key_create` keeps its signature, and `api_keys_hmac_unique` supports the conflict clause. |
| 4 | Non-lint conventions | Pass | |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | No dependency or policy file changed. The glossary is not policy. |
| 6 | Deviations listed | Pass | No unlisted departure from the plan's text found, apart from the defects below. |
| 7 | `Plan:` trailers present | Pass | All four commits. |

## Findings

### V1-1: Without `HOME`, the raw key is saved in the working directory

- Severity: major
- Finding: `resolveConfigDirectory` falls back to `.` when `HOME` is unset.
  Windows does not normally set `HOME`, and the MCP SDK's default inherited
  variables on Windows do not include it. An MCP server there writes the key
  to `.config/paperful/config.json` under its working directory, which can be
  the person's project, where it can be committed. A start from another
  directory does not find the key. The guide and README both say it is saved
  in `~/.config/paperful/config.json`, and the guide covers Windows. The
  fallback is older than this plan, but until now only a person running
  `login` reached it. Now an agent's tool call does.
- Evidence: `packages/paperful/src/cli-config.ts`:
  `join(env['HOME'] ?? '.', '.config')`. Reproduced on Linux with the built
  `key-session.js` and an environment without `HOME`: `get_api_key` answered
  `"saved_to": ".config/paperful/config.json"` and the file appeared in the
  working directory. `DEFAULT_INHERITED_ENV_VARS` for `win32` in
  `@modelcontextprotocol/sdk` 1.32.2 lists `USERPROFILE`, not `HOME`. Not run
  on Windows.
- Fix: Fall back to `homedir()` from `node:os`, never to `.`. Add one
  assertion that an environment without `HOME` gives an absolute path outside
  the working directory.

### V1-2: If the key cannot be saved, the agent never receives it

- Severity: minor
- Finding: `awaitKey` returns the key only after `writeConfig` succeeds. With
  a read-only or missing home directory, as in some containers, the person's
  approval succeeds but every `get_api_key` call fails with "The request
  failed before the API answered", which is untrue. The server does use the
  key until it stops. The agent is likely to ask for another key, which fails
  the same way and leaves another active key on the account.
- Evidence: `packages/paperful-mcp/src/key-session.ts`, `adoptKey`. Reproduced
  with `PAPERFUL_CONFIG_DIR=/dev/null/x`: two calls, the same error twice.
- Fix: Catch the write failure, return the key, and say it was not saved and
  that the server will need it in `PAPERFUL_KEY` after a restart. `savedTo:
  null` already means "`PAPERFUL_KEY` is set", so use a separate case.

### V1-3: The MCP server accepts a key over plain http to any host

- Severity: minor
- Finding: The CLI refuses an API URL that is neither https nor loopback, so
  the key is not sent in the clear. The MCP server has no such check, and now
  also receives a new raw key over that URL and saves the URL for the CLI.
  ASR finding R2-1 suggested the check. It needs a mistaken
  `PAPERFUL_API_URL`, so it is minor.
- Evidence: `openKeySession` uses `PAPERFUL_API_URL` as given. Reproduced:
  `PAPERFUL_API_URL=http://api.example.test` was accepted by
  `create_api_key`. Compare `checkAPIURL` in
  `packages/paperful/src/cli-client.ts`.
- Fix: Apply the same rule at startup, sharing `checkAPIURL`, or list the gap
  in Deviations.

### V1-4: A refused key request is reported as no answer from the API

- Severity: minor
- Finding: `requestKey` throws a plain `Error` for any refusal, and
  `asFailure` turns that into "The request failed before the API answered". A
  rate limit, or a name with hidden characters, reads as a network fault, so
  the agent retries instead of waiting or changing the name. The guide says
  refusals carry the error `code`, `param` and documentation link.
- Evidence: `key-session.ts`, `if (!response.ok) throw new Error(...)`.
  Reproduced with a 429 answer. `docs-site/guides/mcp.md`: "API refusals come
  back as tool errors with the error `code`, `param` and documentation link."
- Fix: Read the API's error body into a `PaperfulError`, as the SDK's
  transport does.

### V1-5: The guide does not say how to end access after a wrong approval

- Severity: minor
- Finding: The plan relies on revoking the key and removing webhook endpoints
  to end access. The guide mentions revoking only, so a person would not learn
  that an endpoint added with the key keeps receiving events. ASR finding R2-5
  suggested adding both steps.
- Evidence: Plan: "add webhook endpoints that outlive the key".
  `docs-site/guides/mcp.md`, "Getting a key": "You can see and revoke every
  key in the dashboard".
- Fix: Add one sentence: after approving a key by mistake, revoke it and
  remove any webhook endpoint you did not add.

### V1-6: A README line and a code comment are now untrue

- Severity: minor
- Finding: The root README still says to run the MCP server "with
  `PAPERFUL_KEY` set". A comment in the API app says the API host "serves
  key-authenticated calls only", but the start call there needs no key.
- Evidence: `README.md`, MCP server row; `src/api/create-api-app.ts`, comment
  above `API_HOST_PATHS`.
- Fix: Drop "with `PAPERFUL_KEY` set", and name the key request as the
  exception in the comment.

## Checked and found sound

- **Approval link.** The signed value has its own purpose and strict shape.
  The other signed values use other keys. The raw key is not in the link.
- **Account binding.** Account and mode come from the session. A second use
  raises `ERR_LINK_INVALID` on any account, also after revocation, and an
  insert that is skipped writes no audit row.
- **Return after sign in.** The stored value is checked against the link's
  shape and only becomes the fragment of `/keys/approve`. All three uses of
  `AFTER_SIGN_IN_PATH` were replaced.
- **Key order.** The saved URL is not used with `PAPERFUL_KEY`, and the raw key
  does not reach the model before approval.
- **ASR minors.** R2-2 and R2-3 are handled in the tool texts and the expiry
  answer. The accepted point about naming the account was not raised again.
