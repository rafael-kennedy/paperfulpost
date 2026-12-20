# ASR 04: Plan 0005 Make the codebase teachable

| Field | Value |
|---|---|
| Plan | `docs/plans/0005-teachable-codebase/plan.md` at commit `ca1679f` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-20 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 to R1-3, R1-5 to R1-9 | Resolved | Unchanged since asr-03. |
| R1-4 | Resolved | Carried by R2-3 and R3-1, now resolved. |
| R2-1, R2-2, R2-4 to R2-6, R2-8 | Resolved | Unchanged since asr-03. |
| R2-3 | Resolved | Via R3-1 below. |
| R3-1 | Resolved | The test is now "Forced by attaching a `file_` and using the existing `setPDFInterceptor` hook to commit a competing create with the same file during the stamp call", and asserts "a stamped object was stored during the attempt". I checked the path: `readPreflight` runs in its own committed transaction (`create-signature-request.ts:236`), the stamp call (`:249`) is before `sealAndStoreStampedPDF` (`:254`), and the in-transaction re-check (`:148`) runs for an attached file, so the competing commit does reach the branch. Two small gaps remain, see R4-3. |
| R3-2 | Resolved | Unit 3 now requires `eslint --print-config` "for one file per block, before and after, must resolve to identical rules". It does not say where the output is recorded; I accept that as a verification detail. |
| R3-3 | Resolved | Intake decoder keeps its copy and mapping; `readJSONHeader` only "whose missing-header fallback is the same". |
| R3-4 | Resolved in Unit 2, stale elsewhere | Unit 2 keeps `safeFetch`'s body path, but two later sections still describe the dropped change. See R4-2. |
| R3-5 | Resolved | "the client tolerates a reset after the status line". |
| R3-6 | Open (minor), in part | B4 removed from row 1 and unit 0's source stated. The tier mismatch for units 2, 5 and 6 is now unexplained rather than explained. See R4-4. |
| R3-7 | Resolved | "each list keeping its own filter". |
| R3-8 | Resolved | "except where a finding ID justifies a security control". |

## Findings

### R4-1: Removing the relay redirect mode breaks the only test of the relay's whole-exchange deadline, and the plan does not say to keep it

- Severity: major
- Category: testing
- Finding: Unit 2 removes "The relay guard's redirect-following mode",
  and Tests deletes "the relay-guard redirect test" (singular). Two tests
  in `relay-guard.test.ts` depend on redirect following, not one. The
  second is the V17-3 test: "ends the whole exchange at the deadline,
  across redirect hops". It calls `relayFetch` with no `redirects`
  option (today the default is to follow) and has the first hop answer
  307 after 150 ms. Once following is gone, that 307 is returned as the
  answer, the call resolves, and the test fails. Its name says
  "redirect hops", so the plan's own wording invites deleting it. It is
  the only test of `relayFetch`'s own deadline: the timer and
  `Promise.race` in `relay-guard.ts:183-200`. The other deadline tests
  cover different code (`connect-pinned.test.ts:92` tests the
  connector honouring an abort signal it is given; `relay-contract.test.ts:8`
  tests the Worker side calling the relay). With it deleted, a later
  "simplify" that drops the shared deadline (for example, trusting the
  connector's per-read abort) would fail nothing, and the relay, which
  can reach private networks and holds a static IP, goes back to the
  idle-timeout behaviour that verify-17 V17-3 found and fixed. This is
  the same pattern asr-01 to asr-03 raised: a security control on a
  path this plan edits needs an alarm that survives the edit.
- Evidence:
  - Plan, Unit 2: "The relay guard's redirect-following mode (its only
    caller refuses redirects)."
  - Plan, Tests: "Deleted: ... the relay-guard redirect test".
  - `src/relay/relay-guard.test.ts:69` "resolves and checks each redirect
    hop again" and `:83-85` "V17-3: one deadline for the whole exchange,
    across hops, not an idle timeout per connection" / "ends the whole
    exchange at the deadline, across redirect hops".
  - `src/relay/relay-guard.ts:172`: `if (options.redirects === 'refuse' || ...) return response;`,
    so without the option the loop follows.
  - `docs/plans/0002-paperfulpost-exec-a/verify-17.md:157`: "V17-3: Relay
    deadline is an idle timeout, not a 10 second deadline".
- Suggested fix: In Tests, name both: delete "resolves and checks each
  redirect hop again"; rewrite the V17-3 test for a single hop so it
  still proves one deadline covers the whole exchange (a resolver that
  takes 150 ms, then a connector that never answers until aborted, with
  `deadlineMs: 200`, settled by 300 ms on fake timers). Add a one-line
  test that a 307 from a guard call is returned as the answer with one
  connection, at the guard level, if the relay-server 307 test is not
  considered enough.

### R4-2: Security and Cost sections still describe the webhook body change that R3-4 dropped

- Severity: minor
- Category: correctness
- Finding: The R3-4 fix kept `safeFetch`'s body path, but two later
  sections were not updated. An executor reading Security first would
  make the change the plan now forbids, and the verifier would have two
  plan statements to check against.
- Evidence: Unit 2: "`safeFetch` keeps its buffered body path". Security
  and privacy: "External calls: webhook delivery stops reading the
  response body". Cost impact: "Marginal cost: none. Webhook delivery
  reads less." Rebuttals: "R3-4 is resolved by keeping `safeFetch`'s body
  path, so webhook delivery behavior does not change."
- Suggested fix: Change the Security line to "webhook delivery unchanged
  except the unused `timeoutMs` option", and drop "Webhook delivery
  reads less."

### R4-3: The R3-1 test needs a one-shot interceptor and a run before Unit 4

- Severity: minor
- Category: testing
- Finding: The competing create made inside the PDF interceptor calls the
  pdf Worker through the same client (`setup-app.ts:125-128`), so it hits
  the same interceptor, which would start a third create, and so on. The
  test must arm the interceptor for one stamp call only (or clear it
  before the competing create). Separately, the mail test says "Today's
  behavior is recorded first", but this one does not; R3-1 asked for it to
  run before and after Unit 4, which is what makes it an alarm for the
  rewrite rather than a description of the result.
- Evidence: Plan, Tests: "using the existing `setPDFInterceptor` hook to
  commit a competing create with the same file during the stamp call".
  `src/test-utils/setup-app.ts:125-128`: every pdf client call goes
  through `interceptPDF` when it is set.
- Suggested fix: Add "the interceptor acts on the first stamp call only"
  and "written and green before Unit 4, then run again after it".

### R4-4: Tiers and counts that no longer match the text

- Severity: minor
- Category: estimate
- Finding: Units 2, 5 and 6 name Sonnet, but "All units run in the
  orchestrator's session", which is Opus. The asr-02 text that recorded
  this as a deviation was deleted in this revision instead of the table
  being fixed, so the plan now states a tier it will not use, and token
  actuals will be compared against Sonnet rows that ran on Opus. The
  Executive summary's "all five test suites" does not match Goal 7, which
  names four always-run suites (`pnpm test`, `test:concurrency`,
  `test:python`, `test:rust`) and e2e only if the local stack starts. Unit
  7 budgets "3 expected" ASR rounds; this is round 4.
- Evidence: Work units rows 2, 5, 6; the line under the table; Executive
  summary; Goal 7; Work units row 7.
- Suggested fix: Name Opus for units 2, 5 and 6 with the reason
  "one session, overlapping files", per `model-tiers.md` ("Anything other
  than Sonnet needs a reason that names the specific risk or coordination
  need"). Say "four test suites, and e2e where it runs". Raise unit 7 to
  four rounds.

## Compliance checklist coverage

- 1 Data classification: applies to B3 (`data_key_wrapped` restricted,
  `key_version` internal). Covered.
- 2 Security: applies. Attacker view: an unauthenticated browser gets
  less from `signer_resolve` (B3) and can no longer crash the relay with a
  dropped body (B2). A recruiter at another tenant gains nothing: tenant
  isolation stays in RLS and `runAccountTransaction`, `cursorExists`
  keeps each list's filter under RLS, and `isValidTarget`'s checks are
  repeated by `readAdvanceTarget` (`requests-routes.ts:113-117`) on the
  only caller. A candidate (signer) gains nothing; the signer page keeps
  its headers. `outbox_targets` callers read only `endpoint_id`
  (`dispatch-outbox.ts:28`, `webhooks-functions.sql:243`), so narrowing it
  is safe. Gap: the relay deadline alarm (R4-1). Lint enforcement of
  logging and secrets bans now has a check (R3-2). Dependencies: none
  added. Agent access: generated fixtures only.
- 3 Privacy: no new flows. Retention of orphaned sealed objects has an
  alarm (R3-1), with the details in R4-3.
- 4 HR and employment law: does not apply.
- 5 SOC2: CC8 covered by per-pass commits with trailers, D2 routing the
  `AGENTS.md` change through `Approved-by:`, and finding IDs kept on
  control comments (R3-8).
- 6 AI-specific: does not apply.

## Out of scope

- `src/bytes/` will be imported by the pdf Worker, which parses untrusted
  input with egress disabled. Dependency-cruiser only bans socket modules
  there (`pdf-worker-sends-nothing`). Keeping `bytes-contract.ts` free of
  imports is enough today; a rule that the pdf Worker imports only an
  allowlist of `src/` modules would make that structural.
- `eslint --print-config` compares rules for files that are linted; it
  does not show a file that a changed `files` or `ignores` glob stops
  linting. Including one file per glob in the sample covers it.

## Verdict rationale

The plan has closed both asr-03 majors and all of its minors except some
leftover text. One new major: removing the relay's redirect mode breaks
the only test of the relay's whole-exchange deadline (V17-3), and the
plan's wording points toward deleting it rather than rewriting it (R4-1).
The fix is one sentence in Tests and needs no decision from Rafael. This
is round 4, so `asr.md`'s limit applies; the open item is small enough
that the orchestrator may prefer to fix it and note that here when
escalating.
