# ASR 02: Plan 0011 Create API keys through the MCP server

| Field | Value |
|---|---|
| Plan | `docs/plans/0011-mcp-key-provisioning/plan.md` at commit `c541907` |
| Reviewer | Claude Code subagent, Opus 5.6 |
| Date | 2026-12-29 |
| Verdict | APPROVED |

All plan and code evidence was read at commit `c541907`, not from the working
tree. This is a review by reading; no tests were run.

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | The Security section now lists reading test documents, deleting test data, endpoints that outlive the key, and the daily cap. The page says the key "can read and change test data". The last four characters are no longer offered as a defense. Remaining wording: R2-5. |
| R1-2 | Rebuttal accepted | The reverse case is described. The dashboard frame already shows the signed-in email (`src/web/app-shell.tsx`, `{session.email}`), which covers the wrong-account accident on the page. The rebuttal's cost argument for `get_api_key` holds: no public answer names the account. One claim in it is too strong, and a fix with no API change exists: R2-4. |
| R1-3 | Resolved | Open decision 2 puts the no-browser flow to Rafael with a default and a tradeoff that covers existing accounts. |
| R1-4 | Resolved, with a minor remainder | Key order, URL order, overwrite, the revoked key, which key `get_api_key` returns and the package export are all specified. The URL saved with a new key, and pairing a key with its URL, are not: R2-1. |
| R1-5 | Resolved, with a minor remainder | "`server.json` marks `PAPERFUL_KEY` as optional", and a packed-server test starts with no key. The two docs files are still not named: R2-7. |

Round 1 minors: R1-6 (30 minutes in the browser), R1-7 (wording of a refused
link), R1-8 (reason for the HMAC in the link), R1-9 (`after-sign-in-browser.test.ts`),
R1-10 (150k per round) and R1-11 (copy store drafts) are all answered in the plan.

## Findings

### R2-1: The saved key's API URL is not specified

- Severity: minor
- Category: correctness
- Finding: Two gaps remain in how a key is tied to the API that made it.
  - **Saving.** The plan does not say that `apiURL` is written with the key.
    `writeConfig` replaces the whole file. If the server runs with
    `PAPERFUL_API_URL=http://localhost:8787` and saves only the key, the CLI
    without that variable sends a local key to production, and the person's
    earlier hosted login is gone.
  - **Reading.** With `PAPERFUL_KEY` set and no `PAPERFUL_API_URL`, the MCP
    server uses the default URL today. Under the plan it would use the URL in
    the file, so a hosted key goes to whatever stack `login` last named.

  This reaches only people who use more than one API URL, so it is minor. The
  CLI also refuses a URL that is neither https nor loopback (`checkAPIURL`);
  the MCP server does not, and will now receive a raw key over that URL.
- Evidence: Plan: "The API URL is `PAPERFUL_API_URL`, then the URL saved in
  that file, then the default"; "On success it saves the key to the same file
  (mode 0600)". `packages/paperful/src/cli-config.ts`: `writeFile(path,
  JSON.stringify(config...))`. `packages/paperful-mcp/src/mcp-main.ts` reads
  only `PAPERFUL_API_URL`.
- Suggested fix: Save the URL in use with the key. Use the file's URL only
  when the key also comes from the file. Apply the CLI's URL check. Assert the
  saved URL in the end-to-end test that already reads the file.

### R2-2: A second `create_api_key` or a restart strands an approved key

- Severity: minor
- Category: correctness
- Finding: Only the last key made in this process can be collected. An agent
  that sees "pending" may call `create_api_key` again while the person is
  still signing up. The person then approves the first link, the page reports
  success, and `get_api_key` says pending until it expires. The same happens
  if the client restarts the server before collection. Each case leaves an
  active key on the account that nobody holds.
- Evidence: Plan: "It answers only for the key `create_api_key` last made in
  this process"; "a sign up takes longer" than a tool call.
- Suggested fix: While an unexpired key is pending, have `create_api_key`
  return the same link, or have `get_api_key` try every unexpired key made in
  this process. Have the pending answer say to call `get_api_key` again, not
  `create_api_key`. State the restart case as accepted.

### R2-3: What `get_api_key` does after expiry, and with `PAPERFUL_KEY` set, is not stated

- Severity: minor
- Category: correctness, cost
- Finding: The plan gives two outcomes, pending or the key. Once the link
  expires the key can never work, but an agent told "pending" will keep
  calling, and every poll opens a database transaction. Separately, when
  `PAPERFUL_KEY` is set the new key is returned but not used, so if that
  variable holds a revoked key the server keeps failing after a successful
  approval.
- Evidence: Plan: "waits up to 40 seconds for approval, then says pending, or
  returns the key"; "uses it, unless `PAPERFUL_KEY` is set".
  `src/api-kit/authenticate-api-key.ts` runs `runInTransaction` for each
  well-formed key, valid or not.
- Suggested fix: After the expiry, answer "expired, call create_api_key"
  without calling the API. When `PAPERFUL_KEY` is set, say in the answer that
  the server still uses it and that the person must change or unset it.

### R2-4: If someone else approves first, the agent carries on before the person notices

- Severity: minor
- Category: security
- Finding: The plan says the person's own approval fails and the page tells
  them. That works only if the person opens the link. If another account
  approves it first, the next poll succeeds and the agent can upload documents
  to that account straight away. The rebuttal's premise, that the link stays in
  the person's agent session, is not something the server controls: agents
  also deliver links through chat and email tools. The 30-minute window, the
  single use and test mode keep this minor.
- Evidence: Plan: "The link appears only in the person's own agent session,
  lasts 30 minutes, and works once, so the person's own approval fails".
- Suggested fix: No API change is needed. Have `create_api_key` tell the agent
  to give the link only to the person it works for, and have `get_api_key`
  tell it to confirm with that person that they approved the key ending in
  those four characters before sending documents.

### R2-5: "Undo it" overstates recovery, and nobody is told to check endpoints

- Severity: minor
- Category: security
- Finding: Revoking the key and removing endpoints stops further access. It
  does not bring back deleted test data or unread a document. The plan also
  relies on the person checking webhook endpoints but does not say where they
  learn that.
- Evidence: Plan: "Revoking the key and checking endpoints, both in the
  dashboard, undo it."
- Suggested fix: Write "stop it" instead of "undo it". Put the two recovery
  steps in the MCP guide.

### R2-6: The key's name is attacker-chosen text on the approval page

- Severity: minor
- Category: security
- Finding: Rendering the name as text stops markup, not persuasion. A sender
  can use up to 80 characters such as "Security check: press Approve to keep
  your account" on the real dashboard, next to the button. Control and
  bidirectional characters are not excluded either.
- Evidence: Plan: "The name is validated (1 to 80 characters) and rendered as
  text"; "`/keys/approve` shows the name, the last four characters and
  Approve".
- Suggested fix: Show it in quotation marks behind a fixed label, such as
  "Name given by the agent", below the warning. Refuse control and
  bidirectional formatting characters at the start call.

### R2-7: The two docs files that show a mandatory key are not named

- Severity: minor
- Category: scope
- Finding: R1-5 named `docs-site/guides/mcp.md` and
  `packages/paperful-mcp/README.md`. The revision covers `server.json` only and
  leaves the rest to "docs" in unit 1. Both files put `PAPERFUL_KEY` in their
  setup example, and the guide's "What the results contain" lists only
  `signer_url` and `pdf_url`. `docs-site/quickstart.md` says "Keys come from
  the paperfulpost dashboard", which Rafael's line replaces.
- Evidence: Work unit 1: "API, dashboard page, sign in return, MCP tools,
  tests, docs". Request: "Get a key from the paperfulpost dashboard or MCP
  server".
- Suggested fix: Name the three files. Say in the guide that `get_api_key`
  puts a key in the model's context.

### R2-8: No test would notice the new public route losing its rate limit

- Severity: minor
- Category: testing
- Finding: The start call is mounted before `authenticate()`, which is where
  `/v1` gets `RL_API_CONNECTION`. The route must therefore apply the limit
  itself, and no listed test fails if it does not. Principle 2 requires the
  limit on every unauthenticated endpoint.
- Evidence: Plan: "A plain Hono route mounted before `authenticate()`";
  "is under `RL_API_CONNECTION`". `src/api/create-api-app.ts`: the limit is
  the first line inside `authenticate()`.
- Suggested fix: Add one assertion to `key-approval.test.ts` that the start
  call is refused once the connection limit is spent.

### R2-9: The build estimate is below the calibration table

- Severity: minor
- Category: estimate
- Finding: Unit 1 covers API routes, a SQL function, a dashboard page, two
  sign-in bundles, the MCP server, a package export, docs, and vitest and
  Playwright tests in one session. That is the table's "Medium" shape, 150k to
  400k. The estimate is 130k. The review and verification rows are now sound.
- Evidence: Work unit 1: "130k". `docs/process/planning.md`: "Medium | A
  feature slice: model, API, UI, tests, generator | 150k to 400k".
- Suggested fix: Use about 200k and update the total, or say why this is
  smaller than a medium slice.

## Compliance checklist coverage

| Section | Applies | Covered |
|---|---|---|
| 1. Data classification | Yes | Yes. The table is present and the reason for a `restricted` HMAC in a link is recorded |
| 2. Security | Yes | Yes. Public route justified and limited; session, CSRF and mode checks reused; cross-account and altered-link tests listed. Small gaps in R2-4, R2-6 and R2-8 |
| 3. Privacy | Yes, through what a test key can read | Yes. The plan states the reach and adds no new collection, processor or retention |
| 4. HR and employment law | No | Nothing here scores, ranks or filters people |
| 5. SOC2 evidence | Yes | Yes. CC6: the existing trigger writes the audit row on an actual insert. CC8: plan and reviews in git |
| 6. AI-specific | No product LLM call | The key in the model's context is open decision 1 |

Checked and found sound, by reading:

- **Reuse.** `api_keys_hmac_unique` supports the conflict clause, revoking
  keeps the row, and a skipped insert fires no audit trigger. Rows are deleted
  only with a closed account.
- **Signing.** `createSignedValue` signs base64url JSON, which starts `eyJ`, so
  a link signature cannot equal the HMAC of a `pfp_` key.
- **Other tenants and signed-out browsers.** Account and mode come from the
  session. Approve needs the app origin and a JSON body, and the page cannot be
  framed. A signed-out browser gets nothing but an inert key.
- **Return after sign in.** The auth pages and dashboard share the app origin,
  so `localStorage` carries across. `RequireSignIn` checks the session before
  any screen mounts, so remembering the link where the call fails is the right
  place.
- **Paths.** The API host allows `/v1/`, and `/keys/*` already serves the
  dashboard page.
- **Cost.** Idle cost is $0. The poll rate is 30 a minute against a limit of
  600.
- **Tier.** Opus fits, for the reason given.

## Out of scope

- An email to the account when a key is created, for every way of making one.
- Recording which key created a webhook endpoint, so revoking a key can offer
  to remove its endpoints.

## Verdict rationale

All five majors from round 1 are fixed or rebutted with a reason that holds.
The core design stands up to another tenant and to a signed-out browser: an
unapproved key does nothing, the account comes only from the session, and a
used link stays used. The nine remaining findings are minor. R2-1, R2-2 and
R2-3 are the ones most worth folding in before the build, since they decide how
the MCP tools behave.
