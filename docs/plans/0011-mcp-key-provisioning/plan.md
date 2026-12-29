# Plan 0011: Create API keys through the MCP server

| Field | Value |
|---|---|
| Status | Done |
| Requested by | Rafael |
| Author | Claude Code, Opus 5.6 |
| Date | 2026-12-29 |
| ASR rounds | See ASR history |

## Request

Rafael, 2026-12-29, on the Decision desk (answers/copy-quickstart):

> MCP should allow provisioning keys, with or without a browser step.

His Quickstart line, which this makes true:

> Get a key from the paperfulpost dashboard or MCP server

## Executive summary

Today `paperfulpost-mcp` exits unless someone has already made a test key in
the dashboard. After this plan it starts without one. The agent asks for a
key and gets a link. The person opens it, signs in or signs up, and presses
Approve. The key turns on, the agent receives it, and the MCP server saves it
and uses it from then on, including after a restart. Only test keys can be
made this way, as the MCP server takes only test keys. No new table, secret,
service or money cost. About 580k tokens. Main risk: a person approves a
link that someone else sent them, which gives that sender a test key on the
person's account; the page warns about this, and the dashboard can revoke it.

## Goals

- An agent with only the MCP server configured can get a working test key,
  with one approval by a person in the browser.
- The person needs no account beforehand: the approval survives sign in and
  sign up in the same browser.
- The key works for the MCP server at once, and the agent can put it in the
  project it is building.
- `docs-site/quickstart.md` step 1 carries Rafael's line; `docs-site/guides/mcp.md`
  and the package README describe the new start.

## Non-goals

- Live keys. The MCP server and CLI refuse them.
- `paperfulpost login` through the browser. The same link would serve it, but
  nobody asked for it yet.
- A flow with no browser at all. Rafael accepts either; see open decision 2.
- `docs-site/index.md`, which another thread is rewriting.

## Approach

It works like activating a bank card. The API hands the agent a key that does
nothing yet, and a link. When a signed-in person approves the link, the key is
added to their account and starts working. The agent just keeps trying the key
until it works. This is the sign-in pattern of the GitHub and Stripe command
line tools, with one simplification: the server stores nothing until the
person approves.

**API, start.** `POST /v1/api_key_approvals` with `{name}`, no key needed. It
makes a random test key, computes its HMAC, and answers
`{object: 'api_key_approval', key, hint, approval_url, expires}`. It writes no
row. `approval_url` is `{app}/keys/approve#approval={signed value}`: the
existing `createSignedValue` over a purpose, the key's HMAC, its last four
characters, the name and a 30-minute expiry, signed with `API_KEY_PEPPER`.
The raw key is never in the link. A plain Hono route mounted before
`authenticate()`, so it is not in `openapi.json` and no SDK changes.

**API, approve.** Two dashboard routes, session only, under the dashboard's
CSRF check and limits: `POST /api_key_approvals/read` checks the link and
answers the name and last four characters; `POST /api_key_approvals/approve`
calls the existing `api_key_create` with the HMAC in the link. Both refuse
live mode. The account comes from the session, never from the link.
`api_key_create` gains `on conflict (key_hmac) do nothing`, raising
`ERR_LINK_INVALID` when the key already exists, so a used link cannot be
used again, by this account or another, even after the key is revoked.

**Dashboard.** `/keys/approve` shows the name, the last four characters and
Approve. When a call finds no session on that page, the browser remembers the
link in `localStorage`, for 30 minutes, before going to sign in. The three places that send a
signed-in person to the dashboard (sign in, second factor, the sign up welcome
link) go to the remembered link instead, and the page forgets it on opening.
The remembered value is checked against the signed value's shape and only
ever becomes the fragment of `/keys/approve`, so it cannot redirect elsewhere.
A refused link says it expired or was already used, and that if the person did
not approve it they should have the agent make a new key. The new words are
drafts in the copy store, like every other string in the dashboard.

**MCP server.** Key order, as in the CLI: `PAPERFUL_KEY`, then the file
`paperfulpost login` writes, then none. The API URL is `PAPERFUL_API_URL`, then
the URL saved in that file (not used with `PAPERFUL_KEY`, so that key only goes
where its owner pointed it), then the default. The URL is saved with the key. `readConfig`, `writeConfig` and
`resolveConfigDirectory` become the export `paperfulpost/cli-config`, so one
module owns the file. `server.json` marks `PAPERFUL_KEY` as optional. Two new
tools:

- `create_api_key {name}` returns the link, the last four characters and the
  expiry, and tells the agent to give the link to the person.
- `get_api_key` waits up to 40 seconds for approval, then says pending, or
  returns the key. It answers only for the key `create_api_key` last made in
  this process. On success it saves the key to the same file (mode 0600) and
  uses it, unless `PAPERFUL_KEY` is set. That replaces a key saved earlier, as
  `login` does, so a revoked saved key is replaced the same way. The answer
  names the file.

The other tools answer with "call create_api_key" while there is no key. Two
tools rather than one that blocks, because MCP clients time out a tool call at
about a minute and a sign up takes longer.

**The key is returned to the model.** The point of getting a key is to put it
in the project being built. It is a test key: it cannot print, mail or charge,
and `signer_url` already reaches the model the same way.

Rejected:

- A stored pending request with a short code to type (RFC 8628). It suits
  devices with no way to open a link. It needs a table, unauthenticated
  writes and a retention job, for the same steps on screen.
- An emailed code with no browser. Sign up needs the terms accepted and a
  password chosen, so a new account needs the browser anyway.
- A key that creates keys. Today a leaked key can be revoked and is gone; a
  key that could make others would outlive its own revocation.
- An OAuth server. MCP's own sign-in standard covers HTTP servers; this one
  runs on the person's machine over stdio.

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | API, dashboard page, sign in return, MCP tools, tests, docs | Opus | Issues credentials; a mistake binds a key to the wrong account | 130k |
| 2 | ASR rounds (2) | Opus | Touches auth | 150k each |
| 3 | Verification | Opus | Same trigger | 150k |
| | **Total** | | | 580k |

## Data model changes

None. `api_key_create` is a function, reloaded with the schema; no table,
migration or generator changes.

## Tests

Integration (vitest):

- `key-approval.test.ts`: a pending key is refused by `/v1`, works after a
  signed-in approval, and belongs to the approver's account. Alarms if a key
  works before approval or lands on the wrong account.
- Same file: refused without a session, in live mode, for an altered or
  expired link, and for a second use by another account and after revocation.
- `devtools-end-to-end.test.ts`: the MCP server with no key, through
  `create_api_key`, approval and `get_api_key`, to a created request against
  the real API; the key is on disk with mode 0600 and a new server reads it.
- `after-sign-in-browser.test.ts`: only a link of the right shape, under 30
  minutes old, is returned to; anything else goes to the dashboard. Alarms on
  an open redirect after sign in.
- `package-contents.test.ts`: the packed MCP server starts with no key.

Playwright, `@critical`, in the existing `critical-path.e2e.ts`: open an
approval link signed out, sign up, land back on it and approve. vitest cannot
cover it because it crosses two page bundles, the mailbox and browser storage.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Raw test key | `restricted` | The caller that asked for it | API, in one response | No | Not stored by us; on the person's disk, mode 0600 |
| Key HMAC, last four characters, name in the link | HMAC `restricted`, rest `internal` | Whoever holds the link | API | No; a URL fragment is not sent to servers | 30 minutes |
| `api_keys` row | Existing | Existing | `api_key_create` | Existing audit trigger, as the account user | Existing |

- Public route: the start call. It writes nothing and grants nothing, and is
  under `RL_API_CONNECTION`. The name is validated (1 to 80 characters, no
  control or invisible characters) and rendered as text.
- Link forgery needs `API_KEY_PEPPER`. The HMAC in the link reveals nothing
  about the key without it. The signed payload always starts with the
  base64url of `{`, never `pfp_`, so a signature is never a key's HMAC.
- An attacker's link, approved by a victim: the attacker holds a test key on
  the victim's account. It can do all a test key can: read test requests and
  their documents, delete test data, add webhook endpoints that outlive the
  key, and use up the daily test cap. It cannot print, mail, charge or touch
  live data. The page says to approve only a key you just asked your own agent
  for, and that the key can read and change test data. The last four characters
  match the right link to the right agent; they do not detect this attack.
  Revoking the key and removing endpoints, both in the dashboard, end the
  access; what was read or deleted stays so.
- A person's link, approved by someone else first: the agent would then work in
  the wrong account. The link appears only in the person's own agent session,
  lasts 30 minutes, and works once, so the person's own approval fails and
  the page tells them to have the agent make a new key.
- The HMAC is `restricted` as a stored column. It is in the link's fragment
  because it identifies the key without a stored row; it is not usable as a
  key, and cannot be reversed or checked without `API_KEY_PEPPER`.
- Tenant isolation: the account and mode come from the session in the
  database, as for every dashboard key. No new secret, dependency or
  external call.

## Compliance impact

Section 2 (authentication, authorization, CSRF, rate limits, audit) is met as
above. CC6: key creation keeps its audit row. No new personal data is
collected or shown. A test key reads whatever its account put in test mode, as
every test key does today; this plan adds a way to get one, not a new reach. HR
and LLM sections do not apply.

## Cost impact

- Idle cost: $0.
- Marginal cost: a few Worker requests per key, plus one poll every 2 seconds
  while an agent waits, which the connection limit caps.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| 1 | Does the agent see the key? | default-proceeds | Yes | It can put the key in the project itself, but the key is in the conversation. Test keys only. | None |
| 2 | Also build a flow with no browser? | default-proceeds | No | He allowed either. An emailed code would suit a machine with no browser, but a new account still needs the sign up page, and it adds stored state and an email path. | None |

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | CHANGES REQUIRED |
| 2 | [asr-02.md](asr-02.md) | APPROVED |

### Rebuttals

- R1-2 (in part): the reverse case is now described, with what the person sees.
  `get_api_key` does not name the account. No API call tells a key its account,
  and adding one changes the public spec and three SDKs to detect an attacker
  who already reads the person's agent session within 30 minutes.

## Verification

| Round | File | Verdict |
|---|---|---|
| 1 | [verify-01.md](verify-01.md) | FINDINGS |
| 2 | [verify-02.md](verify-02.md) | PASS |

## Concerns

None.

## Deviations

- `resolveConfigDirectory` uses the home directory when `HOME` is unset, for
  the CLI too (verification V1-1). `checkAPIURL` moved to `cli-config.ts` so
  the MCP server applies it.
- ASR R2-2: a second `create_api_key` replaces the first. The tool text says to
  ask again only when the link expired. R2-4: not done, for the reason in the
  R1-2 rebuttal.
- Left as they are: V2-1, an empty `HOME` or a relative `XDG_CONFIG_HOME` still
  resolves under the working directory; V2-2, a plain http URL edited into
  `config.json` by hand is not refused by the MCP server.

## Token actuals

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| 1 | Build, tests, docs and plan (orchestrator session) | 130k | not known | not known | not known | not reported to the session |
| 2 | ASR rounds 1 and 2 | 300k | 344k | not split out | 1.1 | subagent usage reports |
| 3 | Verification rounds 1 and 2 | 150k | 203k | not split out | 1.4 | subagent usage reports |

## Retrospective

None: no measured ratio exceeds 1.5.
