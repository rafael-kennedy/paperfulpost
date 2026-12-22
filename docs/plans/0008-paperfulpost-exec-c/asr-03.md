# ASR 03: Plan 0008 paperfulpost self-serve accounts, billing and outbound mail (execution plan C)

| Field | Value |
|---|---|
| Plan | `docs/plans/0008-paperfulpost-exec-c/plan.md` at commit `36d34b4` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-21 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R2-1 | Resolved | C12 step 3 puts the now and 30 day markers; C6 handles `charge.dispute.closed` lost with `lost_at` and a 30 day marker; plan B's deadlines Worker owns every retention delete, and both plans' touch-point tables now say so. |
| R2-2 | Resolved | Sealed-link signup, password chosen at completion, no unverified row; pre-hijack test listed. |
| R2-3 | Resolved, but the fix opens a new hole | `app_live_ready` is now enforced in the database for keys and sessions. The trigger fires on `update` as well as `insert`, which blocks erasure, revocation, close and every system transition once an account stops being ready (R3-1). |
| R2-4 | Resolved | Stripe called first, `refund_to_card` only on success, refused refunds become `refund_owed`, disputed top-ups skipped, close always reaches `closed`. One late-money path is still missing (R3-3). |
| R2-5 | Resolved | C1 builds `src/ops-alerts/`; plan B only calls it; both plans agree. |
| R2-6 | Resolved | Plan B deletes the user row and profile columns 30 days after close on plan C's marker; re-signup rule stated. |
| R2-7 | Resolved | Per-account verification share of 50, signer email shares of 500 live and 20 test, `email_delivery` admin-only. A related auth email budget problem is new (R3-6). |
| R2-8 | Resolved | `step_up_at` and `require_step_up(interval)` named; plan B calls it. Attempt limits on step-up are not stated (R3-4). |
| R2-9 | Resolved | Dead-lettered `close_account` alerts and is re-driven. |
| R2-10 | Resolved | `pfp-tasks`, `TASKS`, "task" identifiers; no `job` identifier left outside the history tables. |

## Findings

### R3-1: The go-live trigger fires on update, so an account that stops being ready cannot revoke keys, erase signer data or close, and system transitions on its live requests fail

- Severity: blocker
- Category: correctness
- Finding: `app_live_ready` becomes false for every live account the moment
  a newer terms, DPA or AUP version takes effect (the plan says so). The
  trigger then raises on every **update** of that account's live
  `requests`, `api_keys` and `webhook_endpoints` rows, whoever makes it,
  because a row trigger does not care which role or function wrote. That
  blocks, for every live account until its one user logs in and accepts:
  - revoking a leaked live API key (an update of `api_keys`), which is
    the first thing an account does after a key leak;
  - `delete_data` and cancel on live requests, which the plan promises
    stay open ("so the account can still honor signer erasure requests");
  - close step 1, which "revoke[s] every key" and then cancels requests,
    so close fails for exactly the accounts most likely to leave over a
    terms change;
  - Lob webhook transitions under `pfp_provider` (`in_mail`, `delivered`,
    `undeliverable`), settle and refund updates, plan B's staff outcome
    functions and plan B's deadlines Worker (expiry, and the 90 day
    deletion of signer name, address and PDFs, which are updates on
    `requests`). Signer data then outlives its stated retention, and Lob
    events are retried by Lob until it gives up.
  Disabling or rotating a webhook endpoint is blocked the same way. The
  test list checks only that writes are refused, never that these paths
  still work.
- Evidence: C4: "A `before insert or update` trigger on live rows of
  `requests`, `api_keys` and `webhook_endpoints`, and `ledger_append` for a
  live `charge`, raise `ERR_LIVE_NOT_READY` ... when it is false." "A newer
  document version asks for acceptance at the next login; until accepted,
  live reads work through existing keys and live writes refuse." Freeze:
  "Everything else stays allowed while frozen: reads, `delete_data`,
  cancel, endpoint management, export and close, so the account can still
  honor signer erasure requests (R1-6)." C12 step 1: "set `closing`, revoke
  every key and session". Tests: "a newer DPA version blocks live writes
  until accepted" (no test that revoke, `delete_data`, cancel, close or a
  provider transition still works).
- Suggested fix: Enforce readiness only where new live spend or new live
  capability starts: `before insert` on live `requests`, `api_keys` and
  `webhook_endpoints` (and `ledger_append` for live `charge`), the same
  shape as the freeze trigger. If any update must be gated (for example
  re-enabling a disabled endpoint), gate that column change explicitly.
  Add a test: with a newer DPA version in effect, the account can revoke a
  live key, cancel and `delete_data` a live request and close; a Lob
  webhook and a deadlines expiry still move its live requests.

### R3-2: Dispute handling assumes every dispute withdraws funds and ends won or lost, so inquiries freeze accounts and debit them forever

- Severity: major
- Category: correctness
- Finding: Stripe sends `charge.dispute.created` for inquiries (statuses
  `warning_needs_response`, `warning_under_review`) as well as for
  chargebacks. An inquiry withdraws no funds and closes as
  `warning_closed`. The plan debits a `dispute` entry "for the disputed
  amount" and freezes on every `created`, handles `closed` only for `won`
  and `lost`, and ignores everything else. An inquiry therefore leaves a
  permanent debit that Stripe never took, and a permanent `dispute`
  freeze that no code clears (only plan B's admin can clear
  `staff_suspension`; nobody can clear `dispute`). The ledger then no
  longer matches Stripe, and close refunds less than the account is owed.
  Separately, fees and withdrawals are mirrored from the dispute's
  `balance_transactions` at `created`, but Stripe records the withdrawal
  in its own `charge.dispute.funds_withdrawn` event and any reinstatement
  in `charge.dispute.funds_reinstated`; those are not handled, so a
  reversal "mirroring what Stripe returned" depends on the timing of
  events the plan ignores.
- Evidence: C6: "`charge.dispute.created`: `top_ups.dispute_status = open`,
  `dispute` entry for the disputed amount, `dispute_fee` entries mirroring
  the dispute's `balance_transactions`, `account_freeze(..., 'dispute')`."
  "`charge.dispute.closed` with `status: won` ..." "`... status: lost` ..."
  "Anything else: 200 and ignored." Test: "A dispute writes its entries and
  freezes; a won dispute reverses and unfreezes" (no inquiry case).
- Suggested fix: Write `dispute` and `dispute_fee` entries from
  `charge.dispute.funds_withdrawn` and `dispute_reversal` from
  `charge.dispute.funds_reinstated`, each keyed by its balance transaction
  ID, instead of inferring them from `created` and `closed`. Treat any
  terminal status other than `lost` (`won`, `warning_closed`) as clearing
  the dispute freeze when no other dispute is open. Decide whether an
  inquiry freezes at all (a default-proceeds choice is enough). Test: an
  inquiry that closes as `warning_closed` leaves the balance unchanged and
  the account unfrozen.

### R3-3: A won dispute or an admin adjustment after close leaves money on a closed account with nothing to refund it

- Severity: major
- Category: correctness
- Finding: Close re-drives only for two named sources of late money. A
  dispute won after close writes a positive `dispute_reversal`, and plan
  B's admin `adjustment` can credit a closed account, but neither
  enqueues `close_account`. Close skips disputed top-ups, so a dispute
  open at close is the common case for a won-after-close reversal. The
  money then sits in `available` on a `closed` account, owed to a user
  whose row plan B deletes 30 days later, and no admin task lists it.
- Evidence: C12: "Money that lands later (a lob_failure refund, a Checkout
  tab paid after close) enqueues the task again, which refunds it." C6:
  only `checkout.session.completed` says "If the account is closing or
  closed, the `close_account` task is enqueued again"; the `won` bullet
  does not. Ledger table: "`dispute_reversal` | + | C6, on a won dispute";
  "`adjustment` | plus or minus | plan B's admin action, through
  `ledger_append`". C12 step 2: "skipping any with an open or lost
  dispute."
- Suggested fix: Put the rule in one place: `ledger_append`, after any
  entry that leaves `available` positive on a `closing` or `closed`
  account, writes the `close_account` task row through the outbox. Drop
  the per-source wording. Test: a dispute open at close and won afterwards
  is refunded to card (or becomes `refund_owed`).

### R3-4: Step-up has no attempt limit, so a stolen session can guess the password and then take over the account

- Severity: major
- Category: security
- Finding: Step-up accepts the password, which is a new path (OnlyHuman's
  re-auth for users without MFA is an emailed code, and only its TOTP
  re-auth counts failures). The plan caps second-factor failures at
  sign-in, rate limits sign up, sign in and reset, but names no limit,
  failure count or Turnstile for the step-up endpoint, and no rate limit
  binding for it. Someone holding a session cookie (a shared computer, a
  stolen cookie, a browser extension) can guess the password without the
  sign-in limits, and one success unlocks email change, password change,
  MFA removal and live key creation: full takeover of an account that
  holds signer data and a live balance. It is also unclear whether a
  wrong TOTP at step-up counts toward the 5-failure revocation.
- Evidence: C2: "`account_sessions.step_up_at` is set when the user
  re-enters the password, or a TOTP code when MFA is on." "a session
  revoked after 5 second-factor failures, plus a per-user hourly counter".
  Bindings: `pfp-auth` rate limits are "`RL_SIGN_UP_IP`, `RL_SIGN_IN_IP`,
  `RL_SIGN_IN_EMAIL`, `RL_RESET_IP`, `RL_EMAIL_LINK`" (none for step-up).
  OnlyHuman `src/auth/create-auth-app.ts`: `handleReauthRequest` issues an
  emailed code; `handleReauthTOTP` calls `recordSecondFactorFailure`.
- Suggested fix: Count step-up failures, password and TOTP alike, on the
  session (`second_factor_failures` or a sibling column) with the same
  revoke-at-5 rule and the per-user hourly counter, and add a per-user
  rate limit binding. Test: the fifth wrong step-up password revokes the
  session.

### R3-5: Test mode takes real signer data and sends it to Lob before the caller has accepted the DPA

- Severity: major
- Category: compliance
- Finding: The plan states that a public deploy is real data in test mode
  too, and gives the lawful basis for signer data as processing "under
  our DPA with the caller". But signup completion records only the terms
  and AUP; the DPA is accepted only as a go-live step. Test mode is open to
  every signed-up account, stores real uploaded documents and signer
  details, and sends signer name, address and document to Lob's test API,
  where they stay up to 90 days out of reach of `delete_data`. For all of
  that test-mode processing there is no DPA in place with the controller,
  which contradicts the plan's own stated basis.
- Evidence: Auth (C2): "completion creates, in one transaction, ... the
  account ..., acceptance of the current terms and AUP (C4), and one test
  key". C4: the go-live checklist includes "accepted the latest effective
  version of each kind" (terms, DPA, AUP). Compliance impact: "Any public
  deploy is real data, test mode included: real people sign up and upload
  real documents." "Signer data to Lob: processing on the caller's
  instruction under our DPA with the caller." Lob (C7): "Test mode uses the
  Lob test key, which renders and validates without printing". Checklist
  section 3: "Lawful basis per purpose".
- Suggested fix: Record DPA acceptance at signup completion with the terms
  and AUP, and include the DPA in the `terms_unavailable` check (go-live
  then re-checks only that the latest version is accepted). Alternatively
  keep test mode on the fake mail provider so no test signer data reaches
  Lob, and say in the compliance section what covers test-mode storage.

### R3-6: Unauthenticated signups share one daily email budget with password resets and operator alerts

- Severity: major
- Category: security
- Finding: The plan separates auth email from signer email so strangers
  cannot drain paying accounts' signer email, but inside the auth budget
  an anonymous sign up link competes with existing users' password resets
  and email change confirmations. Signup sends to any address, needs only
  Turnstile, and is limited to five a minute per connection, so a modest
  botnet with a Turnstile solving service spends the 1,000 daily sends in
  minutes. Every existing user then loses account recovery for the day,
  and the attacker has sent 1,000 unsolicited mails from our domain, which
  hurts sender reputation during Email Service's beta. The plan also does
  not say which budget operator alerts draw on; if it is auth, the 80%
  budget alert and every other alert are suppressed by the same attack.
- Evidence: Email: "Every send takes a slot first, from one of two separate
  global daily budgets (auth email, and signer email ...), so
  unauthenticated signups cannot use up paying accounts' signer email."
  "Emails sent: sign up link, account exists notice, password reset, email
  change (to both addresses), and the signer email (C8)." Tests: "the
  sixth signup a minute from one connection is rate limited". Operator
  alerts: "`sendOperatorAlert(code, ids)` sends to `OPERATOR_ALERT_EMAIL`
  ... over the email module". Checklist section 2: "Rate limiting and
  abuse: any unauthenticated endpoint, any endpoint that sends email".
- Suggested fix: Split the auth budget by recipient: mail to registered
  users (reset, email change, account exists, step-up) and mail to
  unregistered addresses (sign up link), each with its own daily cap.
  Exempt operator alerts from both (they are already capped at one per
  code per hour) or give them a small budget of their own. Test: an
  exhausted sign up budget leaves password reset and operator alerts
  working.

### R3-7: Lob events can arrive out of order and move a request backwards

- Severity: minor
- Category: correctness
- Finding: Lob does not guarantee delivery order, and its webhook retries
  can deliver `letter.mailed` after `letter.processed_for_delivery`. The
  mapping table moves state on each event without saying that a later
  stage is never overwritten by an earlier one.
- Evidence: C7 mapping: "`letter.mailed` | `awaiting_signer / in_mail`";
  "`letter.processed_for_delivery` ... | `awaiting_signer / delivered`".
- Suggested fix: Map each event to a rank and apply it only when it moves
  forward (custody still records it). Test the reversed pair.

### R3-8: Re-driving a dead-lettered letter after Lob's 24 hour idempotency window can print twice

- Severity: minor
- Category: correctness
- Finding: The duplicate-print guard is Lob's idempotency key, which Lob
  keeps for 24 hours. A `send_letter` that dead-letters is alerted to
  Rafael for manual handling; a re-drive after 24 hours posts a fresh
  letter even if the first one was accepted.
- Evidence: C7: "backoff spread inside Lob's 24 hour idempotency window";
  "Dead letter: the request stays at `printing` and Rafael is alerted".
- Suggested fix: Send the request ID in Lob `metadata` and have the task
  first list letters by that metadata when the request has been at
  `printing` longer than the window; say so in the runbook step.

### R3-9: Plan C's binding list omits the alert bindings plan B adds to the webhooks and deadlines Workers

- Severity: minor
- Category: correctness
- Finding: Plan B gives `pfp-webhooks` and `pfp-deadlines` `EMAIL`,
  `OPS_ALERTS` and `OPERATOR_ALERT_EMAIL` so they can call C1's sender,
  and its config test requires each production block's binding names to
  equal the local block's. Plan C's list and C13's local wiring cover only
  `pfp-auth` and `pfp-api`, so either CI fails or the local blocks for
  those two Workers go unowned.
- Evidence: Plan B: "`pfp-deadlines` | ... `EMAIL` and `OPS_ALERTS` KV
  (alerts)", "`pfp-webhooks` | ... `EMAIL` and `OPS_ALERTS` KV (alerts)",
  "each production block's binding names equal its local block's". Plan
  C, Bindings and secrets: rows only for `pfp-auth`, `pfp-api`,
  `pfp-vault`.
- Suggested fix: Add the two Workers' rows to plan C's table and to C13,
  or have plan B's touch-point row say B adds their local bindings.

### R3-10: The close task needs account-wide powers that the authz statement says `pfp_provider` lacks

- Severity: minor
- Category: security
- Finding: The `close_account` task runs on the `pfp-tasks` consumer,
  which runs as `pfp_provider`, and it cancels every open request of an
  account and refunds its top-ups. The Security section says
  `pfp_provider` reaches rows only through functions "scoped to one user,
  one top-up or one letter", which this task does not fit. The Stripe
  webhook shares the role, so the close functions should guard
  themselves.
- Evidence: C7: "consumed by the api Worker as `pfp_provider`". Security,
  Authz: "`pfp_auth` and `pfp_provider` reach rows only through definer
  functions scoped to one user, one top-up or one letter."
- Suggested fix: State that the close functions are definer functions
  that refuse unless `accounts.close_state` is `closing` or `closed`, and
  correct the Authz line. A catalog test can check the guard.

### R3-11: Ledger uniqueness does not fit every kind it is meant to deduplicate

- Severity: minor
- Category: correctness
- Finding: The unique index is (`kind`, `provider_object_id`), but C6
  writes "`dispute_fee` entries" (plural) for one dispute ID, and
  `refund_owed` from C12 has no provider object, so a null key gives no
  deduplication. R3-2's fix (keying by balance transaction ID) resolves
  the first; the second needs a stated key such as `close:<top_up_id>`.
- Evidence: Data model: "unique (`kind`, `provider_object_id`)". C6:
  "`dispute_fee` entries mirroring the dispute's `balance_transactions`".
- Suggested fix: Name the `provider_object_id` for every kind written by
  a retried path.

## Compliance checklist coverage

- Section 1, classification: applies; covered by the Security table.
- Section 2, security: applies; mostly covered. Gaps: step-up has no
  attempt limit (R3-4); auth email budget shared with anonymous signup
  (R3-6); provider role scope misstated (R3-10). Rate limits, CSRF, CSP,
  cookie flags, SSRF and secrets are covered.
- Section 3, privacy: applies. Processors gated by decision C2; Lob
  residual retention stated; deletion now owned by plan B on plan C's
  markers. Gaps: the readiness trigger blocks `delete_data` and plan B's
  retention updates (R3-1); test-mode processing before any DPA (R3-5).
- Section 4, HR law: not touched; the plan says so.
- Section 5, SOC2: applies; CC6, CC7, CC8, CC9 hooks named. CC7 depends on
  operator alerts surviving budget exhaustion (R3-6).
- Section 6, AI: not applicable; no LLM calls.

## Out of scope

- Publishing a new terms, DPA or AUP version stops every customer's live
  creates until their user logs in. That is the plan's stated intent and a
  business choice for Rafael, but an `effective_at` set some days after
  publication with a dashboard notice would avoid breaking integrations
  overnight.
- Webhook secret rotation keeps the old secret valid 24 hours with no
  "expire now" option for a leaked secret.
- Round 2's notes on a separate dashboard host and CSV formula escaping
  still apply.

## Verdict rationale

Every round 2 finding is resolved, and the two plans now agree on
freeze, close, markers, alerts, step-up and bindings, apart from a small
binding gap (R3-9). One blocker remains: the round 2 fix put the go-live
check on updates, so any new legal version stops key revocation,
erasure, close and system transitions for every live account. Five
majors remain: dispute inquiries, late money after close, step-up
guessing, test mode before a DPA, and the shared auth email budget. Each
has a contained fix that needs no decision from Rafael.
