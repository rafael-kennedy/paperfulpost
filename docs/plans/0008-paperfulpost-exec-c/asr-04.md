# ASR 04: Plan 0008 paperfulpost self-serve accounts, billing and outbound mail (execution plan C)

| Field | Value |
|---|---|
| Plan | `docs/plans/0008-paperfulpost-exec-c/plan.md` at commit `6537958` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-21 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R3-1 | Resolved | C4 now says "A `before insert` trigger on live rows" and "Updates are never blocked by it", listing revocation, cancel, `delete_data`, close, provider, settle, staff and deadlines paths; the test list checks each of them under a newer DPA. |
| R3-2 | Resolved, but see R4-1 and R4-2 | `created` freezes with no entry; entries come from `funds_withdrawn` and `funds_reinstated` keyed by balance transaction; `won` and `warning_closed` unfreeze; inquiry test listed. The unfreeze rule it introduced clears a lost dispute's freeze (R4-1), and none of it distinguishes test-mode disputes (R4-2). |
| R3-3 | Resolved | `ledger_append`: "Any credit (a positive entry) to a `closed` account also writes a `close_account` task row"; won-after-close test listed. |
| R3-4 | Resolved | Step-up passwords go through `RL_SIGN_IN_IP`, `RL_SIGN_IN_EMAIL` and the per-user 20 an hour `password_failure` counter, after which step-up refuses; wrong step-up TOTP is a second-factor failure. A stolen session therefore gets no more guesses than sign in already allows. Test listed. |
| R3-5 | Resolved | Signup completion records terms, AUP and DPA together; `terms_unavailable` covers all three; compliance section says the DPA covers test mode. |
| R3-6 | Rebuttal accepted | The plan gives auth mail its own global budget, `RL_AUTH_EMAIL_IP` at 5 a minute, Turnstile on every sending form, and operator alerts outside every budget, so the 80% alert reaches Rafael, who can raise `auth_emails_daily_global` in `platform_settings`. Reset mails go only to registered addresses, so a split budget would mainly add a counter. The residual risk is a one-day availability loss under a paid attack, not a confidentiality one. |
| R3-7 to R3-11 (minors) | Resolved | Forward-only ranks; `metadata.request_id` lookup past 24 hours; alert bindings for `pfp-webhooks`, `pfp-deadlines`, `pfp-staff`; close functions guarded and Authz line corrected; `provider_object_id` per kind. |

## Findings

### R4-1: A second dispute that is won or closes as an inquiry clears the freeze left by a lost dispute

- Severity: major
- Category: correctness
- Finding: There is at most one open `dispute` freeze row per account. A
  lost dispute keeps that row open and sets `lost_at` on it "so the
  account stays frozen". If a second top-up is later disputed, its
  `created` finds the row already open; when that second dispute closes
  `won` or `warning_closed`, C6 calls `account_unfreeze(..., 'dispute')`
  "if no other dispute is open". The lost one has status `lost`, not
  `open`, so the condition holds and the one row, `lost_at` and all, is
  cleared. An account that lost a chargeback (the fraud case the freeze
  exists for) is unfrozen by any later inquiry that the same payer can
  open and let lapse, and spend resumes. Plan B's lost-dispute pass also
  keys off that row.
- Evidence: C4: "`reason` in `dispute`, `staff_suspension` and at most one
  open row per account and reason"; "A lost dispute sets `lost_at` on the
  open `dispute` row, which stays open." C6: "`charge.dispute.closed` with
  `status: won` or `warning_closed`: ... `account_unfreeze(..., 'dispute')`
  if no other dispute is open." Tests cover one dispute at a time only.
- Suggested fix: `account_unfreeze` for `dispute` refuses (or is not
  called) while the open row has `lost_at` set, or while any top-up of the
  account has `dispute_status` `open` or `lost`. Test: dispute A lost,
  then dispute B created and won; the account stays frozen and `lost_at`
  is unchanged.

### R4-2: Test-mode Stripe disputes and refund failures act on the whole account, so a developer playing with Stripe test cards can freeze live mode for good and trigger plan B's destroy path

- Severity: major
- Category: correctness
- Finding: Test top-ups go through Stripe test mode, where documented test
  cards create disputes and test evidence makes them lost. C6 handles
  `/webhooks/stripe/test` exactly like live: `created` calls
  `account_freeze(..., 'dispute')`, which is account-wide "in both modes"
  (decision C7), and a lost test dispute sets `lost_at` and puts the
  30-day marker. Only plan B's admin wrappers clear freezes, and they
  clear only `staff_suspension`, so nothing can lift it. Plan B's pass then
  "finds the account by `lost_at` and sends its open requests and held
  originals down their `destroy` path", with no mode filter, so live
  requests and real paper originals are destroyed because of a test-card
  event. Smaller cousin: a failed test refund writes `refund_owed`, an
  admin task "for plan B's admin to repay by hand" and an operator alert
  for money that does not exist; close's step 2 does the same for test
  top-ups Stripe refuses.
- Evidence: C5: "Developers can still try top-ups in test mode with
  Stripe's test cards." C6: "`POST /webhooks/stripe/{test|live}` ... one
  URL per mode"; the event bullets carry no mode condition. Decision C7:
  "a frozen account ... refuses ... in both modes". Plan B: "that pass
  finds the account by `lost_at` and sends its open requests and held
  originals down their `destroy` path unless still frozen for another
  reason or on legal hold." C12 step 2: "for each mode with positive
  `available`, refund to card".
- Suggested fix: In test mode, record dispute entries and
  `top_ups.dispute_status` (so developers see the flow) but do not call
  `account_freeze`, set `lost_at` or put the marker; and write test-mode
  `refund_owed` without an admin task or alert. Alternatively scope the
  freeze row by mode. Test: a lost dispute on a test top-up leaves live
  creates working and puts no marker.

### R4-3: Close waits for every open request, but requests in `processing` cannot be canceled, and for a frozen account staff cannot finish them, so close stalls and dead-letters

- Severity: major
- Category: correctness
- Finding: C12 step 2 cancels "every cancelable open request", and step 3
  closes only "when no open request ... remain". Plan A's code makes only
  `awaiting_signer` and `requires_action` cancelable, so any request whose
  paper has arrived (`processing`: `received`, `checking`, `attesting`)
  keeps close in `closing` until staff finish it. That routinely takes
  longer than the task's retry budget ("`max_retries` 10, backoff spread
  inside Lob's 24 hour idempotency window"), so ordinary closes
  dead-letter and alert Rafael. Worse, an account closing while frozen
  (a dispute, or a staff suspension, both of which leave close open by
  design) never completes: plan B's "content check, field check,
  attestation and outcome functions refuse with `ERR_ACCOUNT_FROZEN`", so
  those requests can never leave `processing`, close never reaches
  `closed`, the balance is never refunded and the `now` and 30-day
  deletion markers are never put. The account user can no longer sign in
  ("Sign in refuses for an account that is `closing`"), so nobody can act.
- Evidence: `src/requests/cancel-signature-request.ts`: `const CANCELABLE =
  ['awaiting_signer', 'requires_action'];`. Plan C12: "cancel every
  cancelable open request with `account_closed` ...; requests
  mid-transition (a letter at `printing`) finish first and the task
  retries later"; "When no open request and no positive `available`
  remain, one transaction sets `closed`". C4: "Everything else stays
  allowed while frozen: ... export and close". Plan B, Frozen accounts
  bullet, quoted above. Tests: no close case with a request in
  `processing` or on a frozen account.
- Suggested fix: Define close's cancel set explicitly: close cancels
  every non-terminal request except one at `printing` (a close-only
  `account_closed` transition allowed from `processing` too, with paper
  that arrives later going to the shred list as plan B already does for
  late envelopes), or let step 3 complete with `processing` requests left
  to plan B's post-close path. Either way state how a frozen account's
  in-flight paper is resolved, and agree it with plan B. Test: a frozen
  account with one request at `checking` reaches `closed` and gets its
  markers.

### R4-4: Per-account verification share is half the per-account letter cap, and the stated reason for it does not hold

- Severity: minor
- Category: correctness
- Finding: Every live mailed create needs one address verification, so
  the 50 a month verification share silently caps an account at 50 live
  letters, not the stated 100, and returns a confusing refusal at the
  51st. Plan B's release also spends from the same share. Separately,
  "so twenty accounts cannot exhaust the global 1,000" is false: 20 times
  50 is exactly 1,000.
- Evidence: C7: "a per-account monthly share of 50 (so twenty accounts
  cannot exhaust the global 1,000)"; Cost impact: "letters ... 100 per
  account; verifications ... 50 a month per account".
- Suggested fix: Set the verification share at or above the letter share
  plus expected releases (or below the letter share deliberately, with
  the refusal code named), and fix the sentence.

### R4-5: Plan B expects `ledger_append` and account close to put yearly markers; plan C does not say it does

- Severity: minor
- Category: correctness
- Finding: Plan B's marker writers include "`ledger_append`, request
  close, account close ... put a yearly one (7 years)". Plan C's list of
  its `putDeadlineMarker` calls names close (now and 30 days), lost
  dispute, sessions, email tokens and `provider_events`, but not a yearly
  marker from `ledger_append` or close. Audit and custody writers on the
  same day usually cover it, so the practical gap is small, but the two
  plans disagree on who writes it.
- Evidence: Plan B, Markers: "audit and custody writers, `ledger_append`,
  request close, account close and staff disable put a yearly one".
  Plan C, Shared touch points `putDeadlineMarker` row: "close completion
  (now, and 30 days for user and profile), lost dispute (30 days), and on
  write for sessions, email tokens and `provider_events`".
- Suggested fix: Add the yearly marker to `ledger_append` and to close
  completion in plan C (C5, C12) and the touch-point row, or have plan B
  drop them from its list.

### R4-6: Close requires a fresh export whose size and failure behaviour are unbounded

- Severity: minor
- Category: correctness
- Finding: The export zip is built on the files Worker with no stated
  size bound, streaming or retry, and close cannot start without it. For a
  large account a Worker memory or CPU limit makes export fail, which
  then blocks close, the user's route to erasure.
- Evidence: C12: "The dashboard's close flow requires a fresh export and
  step-up first. The export is a zip ... built on the files Worker".
- Suggested fix: Stream the zip to R2 in bounded pages, or offer the
  export before close without making its success a precondition.

## Shared touch points with plan B

Checked against `docs/plans/0007-paperfulpost-exec-b/plan.md`. They agree
on: one `app_current_staff_id()` definition (C3 stub, B1 replaces in
place); actor kinds `account_user` and `staff` added by C3; freeze owned
by C with admin-only `staff_suspend_account` and `staff_unsuspend_account`
and no grant to `pfp_staff`; `lost_at` and the 30-day marker from C6;
close markers (now and 30 days) from C12 with B owning every delete;
`require_step_up('10 minutes')` in `confirmOriginalRelease`;
`sendOperatorAlert` built by C1 and only called by B; `pfp-tasks`,
`OPS_ALERTS` and alert bindings in B's deploy lists; `ledger:adjust`
through `ledger_append`; `refund_owed` admin list in B5; decision A4 as
plan B's decision B5. Disagreements: yearly markers (R4-5); the frozen
staff rule and close's wait for open requests (R4-3); the lost-dispute
destroy path acting on test-mode disputes (R4-2).

## Compliance checklist coverage

- Section 1, classification: applies; covered by the Security table.
- Section 2, security: applies; covered (sessions, MFA, step-up limits,
  CSRF, CSP, cookies, SSRF, secrets, audit, rate limits, signature checks).
  R4-1 weakens the dispute control.
- Section 3, privacy: applies. DPA at signup, processors gated by
  decision C2, Lob residual retention stated, deletes owned by plan B on
  plan C's markers. Gaps: close can stall before markers are put (R4-3);
  test events can destroy live data (R4-2); export can block close (R4-6).
- Section 4, HR law: not touched; the plan says so.
- Section 5, SOC2: applies; CC6, CC7, CC8, CC9 hooks named.
- Section 6, AI: not applicable; no LLM calls.

## Out of scope

- Live Checkout sessions can be created by any free signup before going
  live (the top-up is a go-live step), which makes the dashboard a card
  testing surface; Stripe's own protections and a per-account limit on
  pending top-ups would help.
- Round 2's notes on a separate dashboard host and CSV formula escaping
  still apply.
- This is round 4. Per `asr.md`, if the next revision is not approved the
  orchestrator escalates the open findings to Rafael; all three majors
  above have contained fixes needing no decision from him.

## Verdict rationale

All round 3 findings are resolved or, for R3-6, soundly rebutted, and
the two plans now agree on almost every shared seam. Three majors
remain: the round 3 dispute fix lets a later dispute clear a lost
dispute's freeze, test-mode disputes act on live state up to plan B's
destroy path, and close cannot finish while requests are in `processing`,
never for a frozen account. Each has a contained fix.
