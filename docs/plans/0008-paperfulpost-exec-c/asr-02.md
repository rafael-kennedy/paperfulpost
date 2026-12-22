# ASR 02: Plan 0008 paperfulpost self-serve accounts, billing and outbound mail (execution plan C)

| Field | Value |
|---|---|
| Plan | `docs/plans/0008-paperfulpost-exec-c/plan.md` at commit `7b4cb1b` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-21 |
| Verdict | CHANGES REQUIRED |

## Prior findings

| ID | Status | Note |
|---|---|---|
| R1-1 | Resolved | Identity requires `u.mfa_enabled_at is null or s.mfa_verified_at is not null`; test listed. |
| R1-2 | Resolved | Decision C2 now blocks "any public traffic, test mode included". |
| R1-3 | Resolved | Step-up list, reset revokes sessions, old address notified, `mfa_last_step`, failure cap, rotation, idle expiry. The step-up contract with plan B has a small gap (R2-8). |
| R1-4 | Resolved | `account_user:<id>` actor in `app_audit` and `custody_append`; test listed. |
| R1-5 | Resolved | Freeze enforced in the database (`requests` trigger, `ledger_append`, key issue, top-up) for both paths. |
| R1-6 | Resolved | Reads, `delete_data`, cancel, export and close stay open while frozen; test listed. |
| R1-7 | Resolved, with a residual | Closing state, revoke first, resumable job, late money, failed refund webhook. A refund Stripe refuses synchronously is still unhandled; raised as R2-4 with new evidence. |
| R1-8 | Resolved | `pfp-jobs` queue, request ID as idempotency key, retry on 408, 409, 429, 5xx, cancel only on definitive 4xx, dead letter without refund. |
| R1-9 | Resolved | No Stripe customer object; test then live top-up test. |
| R1-10 | Resolved for the cases named, with a residual | Underfunded creates make no verification call and auth email has its own budget. Funded creates to undeliverable addresses and test-mode signer email still drain global budgets; raised as R2-7 with new evidence. |
| R1-11 | Resolved | Decision C8, linked to counsel point 9. |
| R1-12 | Resolved, but the chosen design opens a new hole | User row first with null `account_id`, same response for known emails, `terms_unavailable`. Storing the password at signup enables account pre-hijacking (R2-2). |
| R1-13 | Resolved | `AuthenticatedPrincipal`, `account_user` glossary entry, no customer field. A different banned identifier is likely (R2-10). |
| R1-14 | Resolved | Lob's 90 day retention cited in C7 item 8, the Security table and decision C2. |

## Findings

### R2-1: Close and lost disputes never put plan B's deadline marker, so closed-account data is never deleted

- Severity: blocker
- Category: compliance
- Finding: Plan B's retention pass wakes only on KV `due:` markers, and
  it expects plan C to put one in the final close transaction and in the
  transaction that records a lost dispute. Plan C does neither. It never
  mentions `putDeadlineMarker`, and C6 handles only a **won** dispute; a
  lost dispute writes nothing, so plan B's 30 day destroy path for a
  lost dispute has no trigger. The result: after an account reaches
  `closed`, its signer names, addresses and documents are kept with no
  deleter, and the lost-dispute destroy path never runs. That is
  retention with no "what deletes it" (checklist section 3) for
  `confidential` data. The touch-point tables also disagree on the short
  window tables: plan C says they are deleted on write and plan B "uses
  Nothing"; plan B says its pass deletes "the short-window tables plan C
  hands over" on daily markers.
- Evidence: Plan B, Deadlines: "Any transaction that creates a deadline
  puts the marker for that hour **before** its commit, through
  `putDeadlineMarker` ... plan C's lost dispute (30 days) and plan C's
  close (now)." Plan B touch points: "`putDeadlineMarker` | B8 defines it
  | Plan C calls it in its close and lost-dispute transactions, and for
  its short-window tables." Plan B, Frozen accounts: "When plan C records
  a lost dispute, its transaction puts a marker 30 days out". Plan C, C6
  events: "`charge.dispute.closed` with `status: won`: ..." and "Anything
  else: 200 and ignored." Plan C, C12 step 3: "set `closed` and
  `closed_at`, and email the user" (no marker). Plan C touch points:
  "Short-window deletes | Sessions, email tokens, provider events,
  unverified users deleted on write | Nothing".
- Suggested fix: In C12 step 3, call `putDeadlineMarker` (now) in the
  transaction that sets `closed`. In C6, handle `charge.dispute.closed`
  with `status: lost`: record the loss (a ledger-visible or freeze-row
  field plan B can read) and put the 30 day marker in that transaction;
  keep the freeze. Add both to the touch-point table with plan B's
  function name, and add tests: closing puts a marker; a lost dispute
  puts a marker and leaves the account frozen. Agree with plan B which
  plan deletes the short-window rows (either is fine; one table must
  say it).

### R2-2: Storing the password at signup lets an attacker pre-hijack any email address

- Severity: major
- Category: security
- Finding: Signup stores the submitted password hash on an unverified
  `account_users` row and emails the confirm link to that address. If
  the address is already registered, the response is identical and
  nothing else is specified. An unauthenticated attacker can sign up
  first with a victim's address and the attacker's password. Then
  either:
  - the victim's later signup sends (or re-sends) the confirm link for
    the existing row, the victim clicks it, and the account is created
    with the attacker's password, so the attacker signs in to the
    victim's account and later its live balance and signer data; or
  - nothing is sent, and the victim cannot sign up for 7 days, for any
    address the attacker chooses (a targeted denial of signup).
  The plan calls this "as OnlyHuman's `sign_up`", but OnlyHuman's link
  flow seals the email in the link and takes the password when the link
  is completed, which avoids both cases.
- Evidence: Auth (C2): "it creates an unverified `account_users` row
  (`account_id` null) with the password hash and sends the confirm link.
  An email that is already registered gets the same response and timing,
  and an audit row"; "Unverified users older than 7 days are deleted by
  the next signup". OnlyHuman `src/auth/create-auth-app.ts`: the sign-up
  handler seals `{ email, expiresAt }` into the link
  (`EMAIL_SIGN_UP_LINK`), and `handleCompleteSignUp` calls
  `sign_up(email, passwordHash, displayName, true)` at completion.
- Suggested fix: Copy OnlyHuman's sealed-link flow: signup sends a link
  carrying the sealed email and expiry; the password is chosen on the
  completion page; the user row is created verified at completion, with
  no pending row to squat. If the row-first design stays, a signup for an
  unverified address must replace the stored hash, invalidate older
  confirm tokens and send a fresh link, and confirm must require the
  password entered at the latest signup. Test: an attacker signs up a
  victim's address, the victim then signs up and confirms, and the
  attacker's password does not sign in.

### R2-3: The go-live gate guards live key issue only, so a session can create live requests without the DPA, AUP or business profile

- Severity: major
- Category: compliance
- Finding: The three go-live items (current terms, DPA and AUP; business
  profile; paid live top-up) are checked only in
  `account_create_api_key`. A session's live identity needs only
  `live_mode_enabled`, and the dashboard serves `createSignatureRequest`
  "unchanged". A live top-up is itself a go-live item, so it can happen
  before the DPA is accepted. An account that tops up live can then
  create live requests through the dashboard (or any session route that
  reaches create) with no DPA acceptance and no business profile. Live
  requests send real signer data to Lob, and the plan's lawful basis for
  that is "processing on the caller's instruction under our DPA with the
  caller". The same gap lets a session keep creating live requests after
  a newer document version, which the plan says should block live use
  until accepted.
- Evidence: Identity (C3): "`app_current_account_id()` and
  `app_current_mode()` return the session's account and the requested
  mode when the session is unrevoked ... and (for `live`)
  `platform_settings.live_mode_enabled` true"; "Operations such as
  `createSignatureRequest` ... then serve the dashboard unchanged."
  Going live (C4): "`account_create_api_key(mode, name)` ... issues a live
  key only when all three hold". Compliance impact: "Signer data to Lob:
  processing on the caller's instruction under our DPA with the caller."
- Suggested fix: Enforce readiness where live spend happens, in the
  database: a `before insert` check on live `requests` (beside the
  freeze trigger) that the account has accepted the current DPA, AUP and
  terms and has a business profile, or make session live identity require
  it. Alternatively, state that the dashboard API exposes no create route
  in live mode and test that. Add a test: an account with a live top-up
  but no DPA acceptance cannot create a live request through a session.

### R2-4: A refund Stripe refuses at once leaves the ledger saying money went back, and close can never finish

- Severity: major
- Category: correctness
- Finding: Close writes `refund_to_card` before calling Stripe and relies
  on `charge.refund.updated` to reverse failures. A refund Stripe
  refuses synchronously (for example a disputed charge, an amount above
  what remains refundable, or a charge past the refund window) creates
  no refund object, so no webhook ever arrives. The ledger then shows
  money returned to a card that received nothing, and the retry with the
  same idempotency key returns the same error forever. Separately, step
  3 sets `closed` only when "no positive `available` remain[s]", while
  the text accepts that some remainder is "listed for plan B's admin".
  Such an account stays in `closing` indefinitely, never reaches
  `closed`, and so never starts plan B's deletion (see R2-1). Nothing
  says a disputed top-up is skipped when choosing which top-up to refund.
- Evidence: C12 step 2: "each refund writes its `refund_to_card` entry
  ... in the transaction that records the refund, then calls Stripe with
  idempotency key `close:<top_up_id>`, so a crash between the two is
  retried with the same key. A remainder Stripe will not refund (a top-up
  past Stripe's refund window) is listed for plan B's admin." Step 3:
  "When no open request and no positive `available` remain, set
  `closed`". C6: `refund_to_card_failed` is written only on
  "`charge.refund.updated` with `status: failed`".
- Suggested fix: Classify Stripe's refund response. On a definitive 4xx,
  write `refund_to_card_failed` (or a distinct `refund_to_card_refused`)
  in the job and list the amount for plan B's admin. Skip top-ups with an
  open or lost dispute. Let close reach `closed` when the only remainder
  is listed for manual handling, recording the amount. Test: a refund
  that Stripe refuses with a 400 restores `available`, lists the amount,
  and the account still reaches `closed`.

### R2-5: Neither plan builds the operator alert sender

- Severity: major
- Category: correctness
- Finding: Plan C says alerts go through plan B's `src/ops-alerts/`.
  Plan B says plan C defines the alert sender in `src/email/` (C1), and
  that B11 only calls it. As written, no unit builds it. Plan C relies on
  alerts for its key safeguards: Lob credential failures, letters that
  dead-letter at `printing`, the 80% email budget alert, failed and
  out-of-band refunds, and webhook signature failure spikes. Principle 2
  requires that a path guarded by an alert names who receives it.
- Evidence: Plan C, Email: "Operator alerts go through plan B's
  `src/ops-alerts/`, the one alert sender." Plan C touch points:
  "Operator alerts | Uses `src/ops-alerts/` | One alert sender
  (`src/ops-alerts/`)". Plan B: "**Ops alerts**: plan C's operator alert
  sender (`src/email/`, Email Service `send_email` to
  `OPERATOR_ALERT_EMAIL`), one sender for both plans"; plan B touch
  points: "Operator alerts (`src/email/`) | B11 calls the sender | Plan C
  defines it (C1)".
- Suggested fix: Assign it to one unit in one plan. C1 already builds the
  email provider, so the simplest fix is C1 owning the sender (one email
  per code per hour by KV key, codes and IDs only, to
  `OPERATOR_ALERT_EMAIL`), with that secret added to the Bindings table.
  Update the touch-point row so both plans name the same file.

### R2-6: Account user credentials and profile data have a retention period but no deleter

- Severity: major
- Category: privacy
- Finding: The Security table gives account user email and business
  profile data "Life of account plus 1 year", and credentials "Life of
  account". No unit deletes any of them. Plan B's after-close pass deletes
  "the account's request data" and keeps audit, custody, receipts and
  ledger; it does not mention `account_users`, `accounts` profile columns,
  sealed MFA secrets or recovery code HMACs. So the email, password hash,
  MFA secret, website, use case and support contact of a closed account
  are kept forever. The email's unique index also means a closed
  account's owner can never sign up again with that address.
- Evidence: Security table rows "Account user email | ... | Life of
  account plus 1 year", "Password hash, MFA secret, recovery code HMACs |
  ... | Life of account", "Business name, website, use case, support
  contact | ... | Life of account plus 1 year". Plan B, Deletion and
  account close: "Plan B's pass then deletes the account's request data
  ... and keeps audit, custody, receipts and ledger 7 years." Checklist
  section 3: "Retention: how long, and what deletes it."
- Suggested fix: In C12's final transaction, delete the password hash,
  sealed MFA secret, recovery codes and every session (no reason to keep
  them past close). Hand the email and profile to plan B's pass with a
  marker one year out, and add the row to the touch-point table. Say what
  a new signup with a closed account's email does. Test that a closed
  account's user row has no credentials.

### R2-7: Global verification and signer email budgets can still be drained cheaply

- Severity: major
- Category: security
- Finding: R1-10's fix closes the underfunded case, but the same lockout
  remains by two cheap routes:
  - Verification: the pre-check needs only that `available` covers the
    price. A funded account can submit creates to undeliverable addresses.
    Each costs a $0.05 verification and is refused, so the account is
    never charged. At 200 per account, five accounts with $25 top-ups (and
    the top-ups come back on close, less Stripe's fee under C8) use the
    1,000 global verifications, which stops every live mailed create and
    plan B's releases for the rest of the month.
  - Signer email: test-mode signer email goes to the account's own
    address but still draws on the one signer budget. Test accounts are
    free and need only a confirmed address, so 20 test accounts at 50 a
    day exhaust the 1,000 daily global and stop paying accounts' signer
    email, if test accounts can use `delivery: "email"` (the plan does not
    say how an account gets `email_delivery`).
- Evidence: Lob (C7): "A live mailed create first checks that `available`
  covers its price ... then calls Lob US Verifications ... and refuses an
  undeliverable result". Cost impact: "verifications 1,000 a month
  global, 200 per account; signer email 1,000 a day global, 50 per
  account". Email: "two separate global daily budgets (auth email, and
  signer email with its per-account share)". Checklist section 2: "Rate
  limiting and abuse: any unauthenticated endpoint, any endpoint that
  sends email or calls a paid API."
- Suggested fix: Give test-mode signer email its own budget (or count it
  against the account's auth budget), separate from live signer email.
  For verification, charge a small non-refundable verification line on
  an undeliverable result, or cap undeliverable results per account far
  below the global share (for example 20 a month) and alert on the
  global. State how an account gets `email_delivery`. Tests: exhausting
  the test signer budget leaves live signer email working; an account
  past its undeliverable cap makes no verification call.

### R2-8: The step-up contract plan B reads is not defined

- Severity: minor
- Category: correctness
- Finding: Plan B's `confirmOriginalRelease` refuses without "an MFA
  step-up within the last 10 minutes (plan C's session step-up time)" and
  refuses a user with no MFA. Plan C defines step-up as
  `app_require_fresh_factor_if_mfa` plus a password check and stores
  `mfa_verified_at` and `second_factor_at`, but does not name the column
  or function that records when a step-up happened, nor where a password
  re-check is recorded. C11's release screen also needs to send a user
  without MFA to enroll, since plan B refuses them outright.
- Evidence: Plan C, Auth (C2): "Step-up (`app_require_fresh_factor_if_mfa`
  and a password check, within 10 minutes)". Data model:
  `account_sessions` fields. Plan B: "refuses with
  `ERR_MFA_STEP_UP_REQUIRED` unless the session completed an MFA step-up
  within the last 10 minutes ... and with `ERR_MFA_NOT_ENROLLED` when the
  user has no MFA".
- Suggested fix: Name one column (for example `stepped_up_at`) and one
  function plan B calls, and add the not-enrolled path to C11.

### R2-9: A close job blocked by a letter that dead-letters has no way out

- Severity: minor
- Category: correctness
- Finding: The close job waits for requests "mid-transition" and retries.
  A letter that dead-letters "stays at `printing`" with no refund, so the
  close job also exhausts its 10 retries and dead-letters, leaving the
  account in `closing` with no stated re-drive.
- Evidence: C12 step 2: "requests mid-transition (a letter at
  `printing`) finish first and the job retries later." C7: "Dead letter:
  the request stays at `printing` and Rafael is alerted".
- Suggested fix: Say that a dead-lettered `close_account` alerts and how
  it is re-driven (an admin action in plan B, or the next late-money
  enqueue), and that close proceeds once the letter is resolved by hand.

### R2-10: Queue code will likely use banned identifiers

- Severity: minor
- Category: conventions
- Finding: ESLint's `id-denylist` bans the identifiers `job` and `jobs`
  (glossary: not a synonym for request). The plan's vocabulary is "job
  row", "`send_letter` job", "`close_account` job", `JOBS`, so the
  consumer's natural `for (const job of batch.messages)` fails lint.
- Evidence: `eslint.config.mjs`: `'id-denylist': ['error', ..., 'job',
  'jobs', ...]`. Plan: "writes a `send_letter` job row".
- Suggested fix: Pick the identifier for a queued task now (for example
  `task`, `taskMessage`) and use it in the plan's names.

## Compliance checklist coverage

- Section 1, classification: applies; covered by the Security table.
- Section 2, security: applies; mostly covered. Gaps: signup pre-hijack
  (R2-2), live gate bypass through sessions (R2-3), cheap budget
  exhaustion (R2-7), alert sender unowned (R2-5).
- Section 3, privacy: applies. Processors gated by decision C2; Lob
  residual retention stated. Gaps: closed-account deletion never
  triggered (R2-1); no deleter for account user and profile data (R2-6).
- Section 4, HR law: not touched (no hiring decision); the plan says so.
- Section 5, SOC2: applies; CC6, CC7, CC8, CC9 hooks named. CC7 depends on
  the alert sender in R2-5.
- Section 6, AI: not applicable; no LLM calls.

## Out of scope

- The dashboard is served from the same origin as the signer page, which
  is framed by caller-chosen origins and renders caller-supplied text.
  `SameSite=Strict` and `script-src 'self'` make this low risk, and plan
  0001 chose the origins, but a separate dashboard host would make the
  `checkCSRF` Origin check meaningful against the signer page too. Worth
  a note for Rafael when the domain decision (parent decision 10) is
  taken.
- Ledger CSV export should neutralise cells that begin with `=`, `+`,
  `-` or `@` if any free-text field (such as an adjustment `reason`) is
  included.

## Verdict rationale

The round 1 findings are fixed, and the money and identity design is
largely sound. One blocker remains: close and lost disputes never put the
marker plan B's retention pass needs, so closed accounts' signer data is
never deleted. Six majors remain: signup pre-hijacking, the live gate
bypassable through sessions, refunds Stripe refuses at once, the unowned
alert sender, missing deleters for account user data, and cheap global
budget exhaustion. Each has a contained fix that does not need a decision
from Rafael.
