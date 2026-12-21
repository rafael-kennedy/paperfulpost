# ASR 01: Plan 0005 Make the codebase teachable

| Field | Value |
|---|---|
| Plan | `docs/plans/0005-teachable-codebase/plan.md` at commit `3a964fef0543` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-20 |
| Verdict | CHANGES REQUIRED |

## Prior findings

_Round 1: none._

## Findings

### R1-1: B3 as written removes columns the signer page reads

- Severity: blocker
- Category: correctness
- Finding: The B3 fix returns only `request_id` from `signer_resolve`, on the
  claim that "no caller reads" the other columns. The production signer
  route reads seven of them. Applied as written, every signer page load
  fails (the select names columns that no longer exist), which takes down
  the one unauthenticated candidate-facing path. The bug itself (wrapped key
  columns returned to `pfp_public`) is real; the fix is wrong.
- Evidence: Plan, Unit 1 table: "`signer_resolve` returns `data_key_wrapped`,
  `key_version` and four more columns to `pfp_public`; no caller reads them |
  Return only `request_id`." Data model changes: "`signer_resolve` and
  `outbox_targets` change their return types". Code:
  `src/signer/signer-routes.ts:64` selects
  `request_id, mode, page_count, support_contact, embed_origins, account_name, stamped_object_key, link_generation from signer_resolve(...)`;
  `src/seed/scenarios/scenario-developer-account.test.ts:35` selects
  `request_id, embed_origins from signer_resolve($1, $2)`. The function
  (`src/signer/signer-functions.sql:36-39`) returns 14 columns; only six are
  unread (`account_id`, `status`, `status_detail`, `expires_at`,
  `data_key_wrapped`, `key_version`).
- Suggested fix: Drop exactly the six unread columns and say so. Make the
  catalog test assert the exact returned column list (so re-adding a key
  column goes red), not only "no key columns". Correct the "no caller reads
  them" sentence, since the same reasoning is applied to `outbox_targets`
  and the dead-code unit, and a reader of the lessons doc will copy it.

### R1-2: securityHeaders options are not "passed empty" by every caller

- Severity: major
- Category: security
- Finding: Unit 2 deletes the `securityHeaders` options "that every caller
  passes empty" and moves tests "to the context-variable path production
  uses". The files Worker passes `noReferrer: true` through the options
  path, and that is the only production use of the option. Removing the
  option, or rewriting the only test that checks `no-referrer`, silently
  drops a control a past plan set on purpose (files origin serves
  token-bearing download URLs) and leaves it untested. No files route test
  asserts the header today.
- Evidence: Plan, Unit 2: "`securityHeaders` options that every caller
  passes empty; tests move to the context-variable path production uses."
  `src/files/create-files-app.ts:121`:
  `app.use(securityHeaders({ extraScriptSources: [], noReferrer: true }));`.
  `src/server/http-security.ts:42-44`: "Signer and file routes send
  `Referrer-Policy: no-referrer`". The only assertion of `no-referrer` is
  `src/server/http-security.test.ts:27`, via options.
- Suggested fix: Remove only `extraScriptSources` (every caller passes `[]`),
  or move the files Worker to `c.set('noReferrer', true)` in a middleware.
  Either way, add one assertion on a real files Worker response (and keep
  the signer route one) that `Referrer-Policy` is `no-referrer`, so the
  control has an alarm at the route, not only in the helper.

### R1-3: Unnamed "redundant" checks removed from the untrusted PDF parser

- Severity: major
- Category: security
- Finding: Unit 2 removes "two checks in `survey-pdf` that earlier code
  already guarantees" without naming them or the guaranteeing code. The
  checks in `survey-pdf.ts` are the encryption refusal and two page count
  comparisons between independent parsers (the streaming skeleton, pdf-lib
  via `inspectPDF`, pdf.js via `readPDFLayout`). Disagreement between
  parsers on attacker-supplied PDFs is a classic exploit class, and here a
  page map that does not match the document stamps signer codes on the
  wrong pages. "Earlier code guarantees" is rarely true across two different
  parsers. Separately, `SkeletonPage.contents` is to be deleted "if the
  survey tests stay green without it", which treats coverage as proof of
  deadness.
- Evidence: Plan, Unit 2: "two checks in `survey-pdf` that earlier code
  already guarantees ... `SkeletonPage.contents` if the survey tests stay
  green without it". `src/pdf-worker/survey-pdf.ts:67` (`Encrypt` trailer
  refusal), `:77` and `:82` (page count across parsers), `:53`
  (`stampOrder.pushes.length !== pageMap.pages.length`). The plan's own
  Risk line: "a refactor slip in the pdf Worker".
- Suggested fix: Name each check, the line that guarantees it, and why the
  guarantee holds for hostile input. Keep every cross-parser consistency
  check regardless (they are cheap and they are the alarm). Delete a field
  only when a grep shows no reader, not when tests stay green.

### R1-4: createSignatureRequest cleanup rewrite has no named test

- Severity: major
- Category: testing
- Finding: Unit 4 replaces three cleanup mechanisms in the create path with
  "one owner per phase". This path decides whether stored, charged objects
  are deleted. A slip either deletes a committed request's PDF (data loss on
  a charged request) or orphans uploads. The plan names no test for it. The
  existing suite asserts blob counts for some failed creates, but nothing
  exercises the post-commit branch: no test makes the mail provider fail
  after the commit.
- Evidence: Plan, Unit 4: "give upload cleanup one owner per phase instead
  of three mechanisms. The try block ends at the transaction, so post-commit
  work can never delete a committed letter." Tests section lists nothing for
  Unit 4. `grep sendLetter` over test files finds only
  `src/intake/intake-guards.test.ts:123`. Current invariant lives in
  `src/requests/create-signature-request.ts:320-322` (`at.cleanup.keys = []`
  after commit) and `:333-339`.
- Suggested fix: Add one integration test before the refactor: a mailed
  create whose fake mail provider throws after the commit returns 201, the
  request stays at `printing`, and the stored objects remain. Name the
  existing test that covers "transaction fails, objects removed"
  (`signature-requests.test.ts` around line 76 if that is it).

### R1-5: Deleting jscpd removes a check that approved policy names

- Severity: major
- Category: compliance
- Finding: D1 deletes `report:duplication` and the `jscpd` dependency as a
  "one-off diagnostic" and marks it `default-proceeds`. The conventions file
  (policy, rule 10) lists jscpd in its Enforcement table, and CI runs it as
  the report the policy asks for. Removing a policy-named control is a
  policy change and needs Rafael's approval, so it cannot default-proceed.
  It is also odd for a plan whose Unit 3 is about duplication to remove the
  duplication detector.
- Evidence: Plan, D1: "Delete; both are one-off diagnostics outside CI
  gates", kind `default-proceeds`. `docs/architecture/conventions.md`,
  Enforcement row 23: "Knip in CI (error); jscpd duplication as a report,
  not a gate". `.github/workflows/ci.yml:75`:
  `run: pnpm -s report:duplication || true`.
- Suggested fix: Keep jscpd, or make its removal a `blocking` decision that
  also proposes the conventions edit for Rafael's `Approved-by:`.

### R1-6: measure:pdf deleted in the plan that refactors the code it measures

- Severity: major
- Category: testing
- Finding: `measure:pdf` is the instrument plan 0002 used, repeatedly, to
  show the pdf Worker stays inside its memory limit at 100 MB uploads. Unit 3
  then refactors exactly that code (shared sheet and white-out code,
  `readPageContent`, header readers). Memory regressions are invisible to
  the vitest suite the plan relies on. Deleting the tool removes the only
  way to verify this plan did not regress memory.
- Evidence: Plan, Executive summary: "Risk: a refactor slip in the pdf
  Worker or upload path; the existing 448 tests and typecheck guard both."
  D1: "Re-running the memory measurement means restoring from history".
  `docs/plans/0002-paperfulpost-exec-a/plan.md:3420`, `:3468`, `:3535`,
  `:3571`, `:3604` and `verify-26.md:408` all cite `pnpm measure:pdf`
  results.
- Suggested fix: Keep `measure:pdf` (or at least until after this plan),
  run it before and after the pdf Worker passes, and record both numbers in
  the plan for the verifier.

### R1-7: Deleting serve-cached.test.ts breaks the AGENTS.md command

- Severity: major
- Category: conventions
- Finding: The one-test-file command in `AGENTS.md` names the test this plan
  deletes. After Unit 2 every agent session is told to run a file that does
  not exist. `AGENTS.md` is policy (rule 10) and a stated non-goal, so the
  plan cannot fix it itself and does not raise it as a decision.
- Evidence: `AGENTS.md`, Commands: "One test file |
  `pnpm exec vitest run src/server/serve-cached.test.ts`". Plan, Tests:
  "Deleted: `serve-cached.test.ts`". Non-goals: "Policy edits (... `AGENTS.md`)".
- Suggested fix: Add a blocking open decision proposing the replacement
  example (a test file that will outlive this plan) for Rafael's
  `Approved-by:`, and do not delete the file until it is approved, or
  delete it and land the approved AGENTS.md change in the same commit.

### R1-8: Sealing-context consolidation has no invariant or alarm

- Severity: major
- Category: security
- Finding: Unit 3 folds three sealing-context builders in `files-contract.ts`
  into one and makes the open helpers "take a kind". The contexts bind each
  ciphertext to its account, mode, subject, kind and object ID (the stamped
  PDF uses its object key as `objectID`, the original and skeleton use the
  file ID, and `attachedSealing` takes the account from the caller, not the
  row). Tests seal and open through the same builder, so a consistent
  change to any of these fields passes the whole suite while weakening the
  binding or making already stored objects unopenable. The plan states no
  invariant and names no test.
- Evidence: Plan, Unit 3: "`files-contract.ts`: three sealing-context
  builders become one, open helpers take a kind". `src/files/files-contract.ts:83`,
  `:132`, `:161`, `:289`, `:329`, `:353`.
- Suggested fix: State the invariant ("every context produced is field for
  field identical to today's") as a verification check on the diff. Name the
  existing test that tries to open one account's file through another
  account's key (or add one, through the API), since that is the attack the
  caller-derived account field stops.

### R1-9: B4 widens retries without naming the path or checking side effects

- Severity: minor
- Category: correctness
- Finding: The plan does not name a real call site that produces a doubly
  wrapped deadlock. Walking four causes also means a nested
  `runInTransaction` that exhausted its retries (its `toAppError` wrap holds
  the deadlock two levels down) is retried again by the outer one, and work
  with side effects inside the transaction (for example `deps.queue.sendBatch`
  in `finishAttempt`) runs more times.
- Evidence: Plan, B4. `src/database/database-contract.ts:66-75`;
  `src/webhooks/deliver-webhook.ts` `finishAttempt`.
- Suggested fix: Name the wrapping path, and state that retried work is safe
  to repeat or that nesting does not occur.

### R1-10: "One definition" crosses boundaries that forbid sharing

- Severity: minor
- Category: conventions
- Finding: Several copies cannot import a server contract: browser code
  (rule 31: `src/intake/intake-api-client.ts` has its own `encodeBase64`,
  imported by `intake-page.tsx`), `packages/` and `scripts/` (dependency
  rule `packages-and-scripts-stay-out-of-src`). The plan's "about 15"
  `concatBytes` count appears to include such copies. Executing literally
  fails lint or tempts moving codecs into a `-shared.ts` door.
- Evidence: Plan, Unit 3: "base64 and base64url codecs exported once from
  the crypto contract"; "`concatBytes` (written about 15 times)".
  `.dependency-cruiser.cjs` rule `packages-and-scripts-stay-out-of-src`.
- Suggested fix: List which copies stay and why; record the boundary cost in
  the lessons doc.

### R1-11: Model tier table contradicts itself

- Severity: minor
- Category: conventions
- Finding: Unit 3 is tiered Fable, then a pre-recorded deviation says it
  runs on Opus. Deviations record what happened, not the plan. The reason
  given (one session editing files in sequence) argues for one session, not
  for a lower tier; that session could be Fable. `model-tiers.md` also sets
  the ASR reviewer at "at least the tier of the most capable author", which
  the table makes Fable while unit 7 says Opus.
- Evidence: Plan, Work units row 3 and Deviations.
- Suggested fix: Name Opus for unit 3 with a risk-specific reason, or run
  the orchestrator on Fable. Keep the table and reality the same.

### R1-12: ASR and verification estimates ignore recorded actuals

- Severity: minor
- Category: estimate
- Finding: 160k for two ASR rounds and 80k for one verification on a diff
  touching signer SQL, relay, vault helpers, the pdf Worker, three packages,
  scripts and e2e. Plan 0003 recorded ASR 540k (4.2x) and verification
  360k (5.1x); plan 0004 recorded ASR 330k (6.6x) and verification 110k.
- Evidence: Plan, Work units rows 7 and 8; token actuals of plans 0003 and
  0004.
- Suggested fix: Estimate from those actuals (or explain why this plan will
  differ) so the retrospective trigger means something.

### R1-13: Security table misclassifies key_version

- Severity: minor
- Category: compliance
- Finding: The table marks `key_version` as `restricted`; the schema marks it
  `internal`.
- Evidence: Plan, Security and privacy table; `src/requests/requests-schema.ts:136`
  `keyVersion: { classification: 'internal' }`.
- Suggested fix: Use the schema's classes.

### R1-14: Rename and engines items are underspecified

- Severity: minor
- Category: correctness
- Finding: `OH_DEBUG` is set from `OH_DEBUG_ERRORS` in
  `src/test-utils/block-network.ts:11-12`; the plan renames only one.
  "Engines raised to match" does not say which `package.json`; raising
  `engines` in the published `packages/paperful` and `packages/paperful-mcp`
  (which ship `dist`, not TypeScript) would be a needless breaking change
  for SDK users. The relay `Dockerfile` CMD carries the same flags.
- Evidence: Plan, Unit 2 and Unit 5.
- Suggested fix: Rename both variables; raise engines in the root only;
  include the Dockerfile CMD in the flag cleanup.

### R1-15: Tests section misses rewrites the removals force

- Severity: minor
- Category: testing
- Finding: Removing the buffered body path changes
  `src/webhooks/webhook-delivery.test.ts:70` ("reads at most 256 KB of the
  answer, and follows no redirect"); its redirect half must survive.
  Removing the relay follow mode changes `relay-guard.test.ts:85` (deadline
  "across redirect hops"). Also, `safeFetchStream` (file-by-URL) shares
  `fetchFinal` and must keep following checked redirects; Unit 2's wording
  ("production refuses redirects") could be read as removing that too.
  B2's 413 needs `readBody` to tell over-size from a bad chunk; today both
  return `null`.
- Evidence: Plan, Unit 2 and Tests; `src/fetch/fetch-contract.ts:141-151`;
  `src/relay/relay-server.ts:20-31`.
- Suggested fix: List these rewrites, and scope the redirect removal to the
  relay guard and `safeFetch` only.

## Compliance checklist coverage

- 1 Data classification: applies (B3 columns). Covered, with one wrong class
  (R1-13).
- 2 Security: applies. Authorization unchanged and B3 narrows a definer
  function (good, once R1-1 is fixed). Gaps: browser headers (R1-2),
  untrusted PDF input (R1-3), encryption binding (R1-8). SSRF guard and
  redirect refusal are kept but need the test wording in R1-15.
  Dependencies: one removed (jscpd, R1-5), none added. Agent access: only
  generated fixtures, stated.
- 3 Privacy: no new personal data flows; retention unchanged. Covered.
- 4 HR and employment law: does not apply; no change to who gets hired.
- 5 SOC2: CC8 per-pass commits with plan trailers, covered. Removing a
  policy-named check (R1-5) and leaving policy stale (R1-7) need Rafael's
  approval trail.
- 6 AI-specific: does not apply; no product LLM calls.

## Out of scope

- The relay reads the request body with no time limit, so a slow client can
  hold a connection open before any signature check. The relay is not
  deployed; worth a line in the lessons doc or a later plan.
- `collectStream` copies in `files-contract.ts` buffer whole originals
  without a cap of their own; unchanged by this plan.
- The `outbox_targets` narrowing is the same pattern as B3 and could be
  listed with it in the lessons doc as one lesson: definer functions should
  return only what their callers select.

## Verdict rationale

B3's fix as written breaks the signer page, a blocker. Several majors come
from the same root cause: "unused" or "redundant" was asserted without
checking callers, policy or the reason a check exists (R1-2, R1-3, R1-5,
R1-6, R1-7), and the two riskiest refactors (create cleanup, sealing
contexts) have no named alarm (R1-4, R1-8). All are fixable in the plan
without a decision beyond the policy items Rafael already owns.
