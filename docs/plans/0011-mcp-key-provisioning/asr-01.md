# ASR 01: Plan 0011 Create API keys through the MCP server

| Field | Value |
|---|---|
| Plan | `docs/plans/0011-mcp-key-provisioning/plan.md` at commit `e166e9d` |
| Reviewer | Claude Code subagent, Opus 5.6 |
| Date | 2026-12-29 |
| Verdict | CHANGES REQUIRED |

All code evidence was read at commit `e166e9d`, not from the working tree. No
tests were run.

## Prior findings

None. This is round 1.

## Findings

### R1-1: The plan understates what a wrongly approved key exposes, and says no signer data is touched

- Severity: major
- Category: security, privacy
- Finding: The plan's main risk is that a person approves a link an attacker
  sent. It describes the result as a test key that "cannot print, mail or
  charge" and that "the dashboard can revoke". The key does much more:
  - It lists every test request. For an open one made in the last 24 hours,
    `POST /v1/signature_requests/{id}/signer_link` returns a new `pdf_url`
    and `signer_url` and revokes the signer's current link. So the attacker
    can read the document of each new test request while the key lives, and
    break the real signer's link.
  - It can delete a closed test request's data with `delete_data`.
  - It creates webhook endpoints. Endpoints belong to the account, not to the
    key, so revoking the key leaves the attacker's endpoint receiving every
    later test event, metadata included.

  Plan 0008 already settled that test mode holds real data, so the
  compliance statement here is wrong. The proposed safeguard does not help
  either: the attacker made the key, so they can quote its last four
  characters in the message that carries the link.
- Evidence: Plan: "gives that sender a test key on the person's account; the
  page names the key and says so, and the dashboard can revoke it"; "No
  personal data, HR or LLM section applies: no candidate or signer data is
  touched"; "shows its last four characters, which the agent also shows".
  `src/requests/requests-routes.ts:75`: "Returns new signer_url and pdf_url
  and revokes the previous ones." `src/requests/rotate-signer-links.ts` holds
  the 24 hour limit. `src/webhooks/webhook-endpoints-routes.ts`
  creates endpoints with a key, and nothing in `src/webhooks/` refers to the
  key that made one. Plan 0008, Compliance impact: "Any public deploy is real
  data, test mode included: real people sign up and upload real documents."
- Suggested fix: State the real reach in the summary, Security and Compliance
  sections, and apply checklist section 3. Make the approval page say what
  the key can do (read this account's new test documents, delete test data, add
  webhooks) and which account it is for. Do not present the last four
  characters as protection against a sent link. Say in the docs that after a
  mistaken approval the person must revoke the key and also check webhook
  endpoints.

### R1-2: Whoever opens the link first decides which account the agent works for, and nobody is told

- Severity: major
- Category: security
- Finding: The reverse attack is missing. The link is not tied to the person
  who asked. Any signed-in account holder who sees it within 30 minutes (a
  shared channel the agent posts in, a forwarded message, a screen share) can
  approve it on their own account. The agent's key then works, and the agent
  uploads its user's documents and signer details into the other tenant's
  account, where that tenant can get a `pdf_url` for each document. The same
  happens by accident when a person is signed in to the wrong account. The
  rightful person sees only "link invalid"; the agent sees success.
- Evidence: Plan: "The account comes from the session, never from the link";
  `get_api_key` "says pending, or returns the key". Nothing returned names the
  account. The Security section considers only "Someone else's link".
- Suggested fix: Name this risk. Have the approval page show the account it
  will use, and have `get_api_key` return something the person can check
  against it (the account name or ID), with a tool description telling the
  agent to confirm it before sending documents. Have `create_api_key` tell
  the agent to give the link only to the person it works for.

### R1-3: The request's "without a browser step" is dropped without asking Rafael

- Severity: major
- Category: scope
- Finding: Rafael wrote "with or without a browser step". That can mean
  "either is fine" or "support both". The plan picks the first reading, puts
  the second under Non-goals, and does not list the choice as an open
  decision. `docs/process/planning.md` says open decisions are for "choices
  that change the goal". The reason given for rejecting the emailed code
  covers new accounts only; it says nothing about a person who already has an
  account.
- Evidence: Request: "MCP should allow provisioning keys, with or without a
  browser step." Non-goals: "A flow with no browser at all. See the rejected
  alternatives." Rejected: "so a new account needs the browser anyway." The
  only open decision is "Does the agent see the key?"
- Suggested fix: Add a `default-proceeds` decision that states both readings,
  recommends browser approval only, and gives the tradeoff for existing
  accounts. Say in the executive summary that a browser is always needed.

### R1-4: Sharing the CLI's config file is underspecified and can break or replace the person's login

- Severity: major
- Category: correctness
- Finding: The MCP server will read and write the file `paperfulpost login`
  owns, but the plan covers only the key:
  - **API URL.** The file also holds `apiURL`. The MCP server today uses only
    `PAPERFUL_API_URL` or the default. A key saved by a login against a local
    stack would be sent to production and refused. Saving without `apiURL`
    drops the stored one, so the CLI then sends the key to the wrong host.
  - **Overwrite.** If a key is already saved, a model that calls
    `create_api_key` and gets approval silently replaces the person's CLI
    key. The old raw key cannot be recovered.
  - **Dead key.** If the saved key is revoked, the server has a key, so the
    "call create_api_key" answer never appears and tools only return 401.
  - **Which key `get_api_key` returns.** With no pending request it might
    return the saved key, which would hand the model a key the person gave
    only to the CLI.
  - **Key check.** The "test keys only" check must also cover a key read from
    the file.
  - **Package boundary.** `readConfig` and `writeConfig` are in the
    `paperfulpost` package, which does not export them. The plan names
    neither a new public export nor a second copy.
- Evidence: Plan: "Key order: `PAPERFUL_KEY`, then the file `paperfulpost
  login` writes, then none"; "On success it saves the key to the same file".
  `packages/paperful/src/cli-config.ts`: `CLIConfig = { apiKey; apiURL? }`,
  and `writeConfig` replaces the whole file. `packages/paperful/package.json`
  exports only `.`, `./errors`, `./webhooks`, `./embed`, `./node` and
  `./api-types`.
- Suggested fix: Specify each case. Use the file's key only with the file's
  URL, and save both together. Say what happens when a key is already saved
  (refuse unless told to replace, or keep a separate MCP file). Make
  `get_api_key` return only the key from this process's pending request.
  Point an `invalid_api_key` answer at `create_api_key`. Name the export.
  Add a test for the URL pairing and for not silently replacing a saved key.

### R1-5: The registry listing still makes the key mandatory

- Severity: major
- Category: correctness
- Finding: The first goal is that "an agent with only the MCP server
  configured can get a working test key". `server.json`, the MCP registry
  listing, declares `PAPERFUL_KEY` with `isRequired: true`, so a client that
  installs from the registry will ask for a key before it starts the server.
  The plan never mentions this file, and its tests would all pass with it
  unchanged. Unit 1 says only "docs"; the package README and
  `docs-site/guides/mcp.md` also put a key in every config example.
- Evidence: `packages/paperful-mcp/server.json`: `"name": "PAPERFUL_KEY"`,
  `"isRequired": true`. `docs-site/guides/mcp.md` and
  `packages/paperful-mcp/README.md` both show `"PAPERFUL_KEY":
  "pfp_test_..."`.
- Suggested fix: Name the three files in the plan and make the key optional in
  `server.json`. The guide's "What the results contain" section must also say
  that `get_api_key` puts a key in the model's context.

### R1-6: The remembered link has no expiry in the browser

- Severity: minor
- Category: security
- Finding: The browser forgets the link only "on opening". A person who opens
  a link signed out and walks away keeps it in `localStorage`. The next sign
  in lands on Approve instead of the dashboard. Within 30 minutes this helps
  an attacker, since the page now follows the person's own sign in. Later, it
  is a dead page, possibly weeks on or for another user of the machine.
- Evidence: Plan: "the browser remembers the link in `localStorage` before
  going to sign in"; "the page forgets it on opening."
- Suggested fix: Store the link's expiry with it, ignore and delete it once
  passed, and clear it on sign out.

### R1-7: Approving twice reports failure after success

- Severity: minor
- Category: correctness
- Finding: If the approve response is lost, or the person reopens the link,
  the second approval raises `ERR_LINK_INVALID` although the key works. That
  error's API message is also about an "email link".
- Evidence: Plan: "raising `ERR_LINK_INVALID` when the key already exists".
  `src/errors/errors-shared.ts:171`: "This email link is not valid, was
  already used or has expired."
- Suggested fix: When the existing key belongs to the same account and is not
  revoked, answer that it is already approved. Otherwise refuse, with wording
  that fits an approval link.

### R1-8: A `restricted` value goes in a URL without a recorded exception

- Severity: minor
- Category: compliance
- Finding: The plan classes the key's HMAC as `restricted`, then puts it in a
  link and in `localStorage`. Checklist section 1 bars `confidential` data
  from URLs, and `restricted` inherits that. The practical risk is low: the
  key is 256 random bits, the HMAC is useless without the pepper, and a
  fragment is not sent to servers. The rule still needs an explicit answer.
- Evidence: Data table: "HMAC `restricted`, rest `internal`". Checklist
  section 1: "never in logs, URLs, analytics".
- Suggested fix: Record the exception and its reason in the plan, or seal the
  link as sign up does with `sealText`, which would need its own key.

### R1-9: The redirect safety claim has no test

- Severity: minor
- Category: testing
- Finding: Three sign-in exits will now follow a stored value. The plan claims
  it "cannot redirect elsewhere", but no listed test would fail if the shape
  check were removed.
- Evidence: Tests section: the only browser test is the successful sign up
  path.
- Suggested fix: One small vitest on the function that turns the stored value
  into a path: a malformed or expired value gives the normal dashboard path.

### R1-10: Review and verification estimates repeat a known mistake

- Severity: minor
- Category: estimate
- Finding: The plan allows 60k each for one ASR round and verification. Plan
  0010, a small plan, used 138k and 168k for the same two steps, and its
  retrospective tells authors to use the 120k floor on small plans too. With
  a second ASR round now needed, the 250k total in the summary is too low.
- Evidence: Work units 2 and 3. Plan 0010, Token actuals and Retrospective:
  "Authors apply it to ASR and verification rows on small plans too."
- Suggested fix: Use about 120k to 170k per round, plan for two ASR rounds,
  and update the total in the summary.

### R1-11: New user-facing copy is not mentioned

- Severity: minor
- Category: conventions
- Finding: The approval page's warning is the main defense against R1-1, yet
  the plan does not say that its text goes through the copy store or needs
  Rafael's approval before production.
- Evidence: Conventions rule 32: "Production renders only strings with an
  approval record from Rafael". The plan says only "The page says to approve
  only a key you just asked for".
- Suggested fix: Put the proposed warning text in the plan and note that it
  joins the pending copy approval.

## Compliance checklist coverage

| Section | Applies | Covered |
|---|---|---|
| 1. Data classification | Yes | Partly. Table present; `restricted` in a URL not justified (R1-8) |
| 2. Security | Yes | Partly. CSRF, session-derived account, rate limit and audit are sound; the two link risks are understated or missing (R1-1, R1-2) |
| 3. Privacy | Yes, though the plan says no | No. The key reaches real signer data and documents in test mode (R1-1) |
| 4. HR and employment law | No | Nothing here scores, ranks or filters people |
| 5. SOC2 evidence | Yes | Yes for CC6 and CC8. The existing trigger audits key creation as the account user |
| 6. AI-specific | No product LLM call | The key in the model's context is put to Rafael as open decision 1 |

Checked and found sound: `api_keys_hmac_unique` exists, so `on conflict
(key_hmac)` works; functions are reapplied on every database run, so no
migration is needed; a signed payload cannot collide with a key's HMAC; the
API host allows `/v1/`; the start call writes nothing; idle cost is $0; polling
every 2 seconds is well inside the 600 a minute connection limit; the Opus
tier fits.

## Out of scope

- Tying webhook endpoints to the key that created them, so that revoking a
  key can offer to remove them.
- An email to the account when a key is created. It would help with R1-1 but
  applies to every key, not only these.
- `paperfulpost login` through the same link, already a stated non-goal.

## Verdict rationale

The core design is sound: nothing is stored before approval, the account comes
from the session, and a used link cannot be reused. Five majors remain. The
plan misstates what a wrongly approved key exposes, misses the case where the
wrong account approves, drops half of the request without asking, leaves the
shared config file unspecified, and omits the registry listing that blocks its
first goal. All can be fixed by revising the plan; none needs Rafael before
work continues, so this is not an escalation.
