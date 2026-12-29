# Plan 0011: Create API keys through the MCP server

| Field | Value |
|---|---|
| Status | In ASR |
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
service or money cost. About 250k tokens. Main risk: a person approves a
link that someone else sent them, which gives that sender a test key on the
person's account; the page names the key and says so, and the dashboard can
revoke it.

## Goals

- An agent with only the MCP server configured can get a working test key,
  with one approval by a person in the browser.
- The person needs no account beforehand: the approval survives sign in and
  sign up in the same browser.
- The key works for the MCP server at once, and the agent can put it in the
  project it is building.

## Non-goals

- Live keys. The MCP server and CLI refuse them.
- `paperfulpost login` through the browser. The same link would serve it, but
  nobody asked for it yet.
- A flow with no browser at all. See the rejected alternatives.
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
link in `localStorage` before going to sign in. The three places that send a
signed-in person to the dashboard (sign in, second factor, the sign up welcome
link) go to the remembered link instead, and the page forgets it on opening.
The remembered value is checked against the signed value's shape and only
ever becomes the fragment of `/keys/approve`, so it cannot redirect elsewhere.

**MCP server.** Key order: `PAPERFUL_KEY`, then the file `paperfulpost login`
writes, then none. Two new tools:

- `create_api_key {name}` returns the link, the last four characters and the
  expiry, and tells the agent to give the link to the person.
- `get_api_key` waits up to 40 seconds for approval, then says pending, or
  returns the key. On success it saves the key to the same file (mode 0600)
  and uses it, unless `PAPERFUL_KEY` is set.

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
| 2 | ASR rounds (1 expected) | Opus | Touches auth | 60k |
| 3 | Verification | Opus | Same trigger | 60k |
| | **Total** | | | 250k |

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
  under `RL_API_CONNECTION`. The name is validated (1 to 80 characters) and
  rendered as text.
- Link forgery needs `API_KEY_PEPPER`. The HMAC in the link reveals nothing
  about the key without it. The signed payload always starts with the
  base64url of `{`, never `pfp_`, so a signature is never a key's HMAC.
- Someone else's link: described in the summary. The page says to approve only
  a key you just asked for, and shows its last four characters, which the
  agent also shows.
- Tenant isolation: the account and mode come from the session in the
  database, as for every dashboard key. No new secret, dependency or
  external call.

## Compliance impact

Section 2 (authentication, authorization, CSRF, rate limits, audit) is met as
above. CC6: key creation keeps its audit row. No personal data, HR or LLM
section applies: no candidate or signer data is touched.

## Cost impact

- Idle cost: $0.
- Marginal cost: a few Worker requests per key, plus one poll every 2 seconds
  while an agent waits, which the connection limit caps.

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| 1 | Does the agent see the key? | default-proceeds | Yes | It can put the key in the project itself, but the key is in the conversation. Test keys only. | None |

## ASR history

| Round | File | Verdict |
|---|---|---|

### Rebuttals

None yet.

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

None.

## Deviations

None yet.

## Token actuals

_Appended after completion._

## Retrospective

_Required if any ratio exceeds 1.5._
