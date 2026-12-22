# ASR 01: Plan 0008 paperfulpost self-serve accounts, billing and outbound mail (execution plan C)

| Field | Value |
|---|---|
| Plan | `docs/plans/0008-paperfulpost-exec-c/plan.md` at commit `496c8b2` |
| Reviewer | Claude Code subagent, Opus 5.5 |
| Date | 2026-12-21 |
| Verdict | CHANGES REQUIRED |

## Prior findings

None. This is round 1.

## Findings

### R1-1: A password-only session on an MFA account gets full dashboard identity

- Severity: blocker
- Category: security
- Finding: The plan lists exactly when a session yields an account and mode
  in the database, and that list leaves out the second factor. As written,
  a user with MFA enabled who passes only the password step holds a session
  row that `app_current_account_id()` resolves. That session can then call
  every `/dashboard/api/` route: it can read scans and requests, create keys
  and top up. Someone with a stolen password gets past MFA. OnlyHuman, which
  the plan says it copies, blocks this inside the identity function. The
  plan's own schema has nowhere to record that the second factor is done.
  It has `second_factor_at` but no `mfa_verified_at`, and that column is
  what OnlyHuman's guard reads.
- Evidence: Plan, "Identity for a logged-in user (C3)": "`app_current_account_id()` and `app_current_mode()`
  return the session's account and the requested mode when the session is
  live, unexpired and unrevoked, its user verified, the account open, and
  (for `live`) `platform_settings.live_mode_enabled` true." OnlyHuman
  `src/database/identity-helpers.sql`: "A password-only session on an
  account with MFA enrolled has no identity outside the auth functions that
  complete the second factor ... `and (u.mfa_enabled_at is null or
  s.mfa_verified_at is not null)`". The Tests section checks the sign-in
  flow ("Sign in with MFA enabled needs a valid TOTP") but not what a
  half-signed-in session can reach.
- Suggested fix: Add the MFA condition to the session identity function,
  using a column in `account_sessions` that is set only when the second
  factor completes. Add a test that a session for an MFA user without the
  second factor resolves to no identity and gets 401 on a dashboard route.

### R1-2: A public test-mode launch sends real personal data to processors no one has approved

- Severity: blocker
- Category: compliance
- Finding: The plan treats test mode as fake data. Once deployed in public,
  it is not. Account users sign up with real emails and passwords. Callers
  in test mode upload real documents with real signer names and addresses.
  The plan routes that data to processors in production test mode: Lob,
  through the Lob test key, which receives names, addresses and the
  document; Stripe, through test Checkout, which receives the account
  user's email when the customer is created; and Cloudflare Email Service.
  Stripe and Lob are gated only for "live" (C2, C4). The plan also offers a
  public test-mode launch as the fallback. Approving processors is blocking
  and Rafael's alone (checklist section 3). Separately, plan B's decision
  B1 lists the Cloudflare products for the processor row, and Email Service
  is not among them.
- Evidence: Compliance impact: "No real personal data reaches any processor
  before Rafael approves its row; until then only test mode with fake data
  runs." Lob (C7): "Test mode uses the Lob test key, which renders and
  validates without printing; local runs and CI keep the fake provider."
  Decision C4 gates "Live mailed requests" only. Timeline: "the deploy goes
  out in test mode, which is still a working, public, self-serve product."
  Plan B, B1: "Cloudflare (Workers, R2, KV, Queues, Hyperdrive, Access,
  Email Routing, rate limiting, Turnstile)", with no Email Service.
- Suggested fix: Treat every production deploy, test mode included, as real
  data. In production, enable the Lob provider (test key included) only
  after C4 and the Stripe provider only after C2. Until then, production
  test mode uses the fake mail provider and the fake checkout, or test
  top-ups and mailed delivery are switched off. Hand plan B an explicit
  request to add Email Service to B1's Cloudflare row. Rewrite the
  Compliance impact sentence to match.

### R1-3: Sensitive account changes have no step-up, and account recovery leaves sessions alive

- Severity: major
- Category: security
- Finding: A stolen or hijacked session can take over the account for good.
  It can change the email (the confirmation link goes to the attacker's new
  address), remove MFA, regenerate recovery codes and close the account,
  which sends money to cards. Nothing asks for the password or a fresh
  second factor, and nothing notifies the old email address. OnlyHuman
  requires a fresh factor for these actions (`app_require_fresh_factor_if_mfa`,
  `app_has_fresh_second_factor`). Other gaps against the design the plan
  says it copies:
  - Completing a password reset is not in the list of actions that revoke
    sessions, though it is the main way to recover from a compromise.
  - There is no `mfa_last_step` column, so a TOTP code can be replayed.
  - There is no cap on second-factor failures per session.
  - The token is not rotated when the second factor completes. OnlyHuman
    passes `p_new_token_hmac`, which prevents session fixation.
  - Sessions have no idle expiry. OnlyHuman has `idle_expires_at`.
- Evidence: Auth (C2): "sign out, password change and email change revoke
  every session of the user" (reset is not listed). The `account_users`
  columns list `mfa_secret_sealed`, `mfa_key_version`, `mfa_enabled_at`,
  `recovery_code_hmacs` and no last step. `account_sessions` has
  `last_seen_at` and `expires_at` but no idle expiry. The plan's only
  session test is "Password change revokes every other session."
- Suggested fix: Require the current password, plus a fresh second factor
  when MFA is on, for email change, password change, MFA removal, recovery
  code regeneration, live key creation and close. Revoke every session on
  reset. Email the old address when the email changes. Copy OnlyHuman's
  last step, failure cap, token rotation and idle expiry. Add a test that
  reset revokes sessions and a test that an email change without a fresh
  factor is refused.

### R1-4: Audit and custody actors are wrong or missing for session callers

- Severity: major
- Category: correctness
- Finding: Two definer functions work out who acted only from the API key.
  `app_audit` records `actor_kind = 'system'` with a null actor for every
  action taken through a session. That includes most of the plan's audit
  list (live key issue, legal acceptance, close, MFA change), so the CC6
  evidence would not say who acted. `custody_append` builds its actor as
  `coalesce('api_key:' || app_current_api_key_id(), 'intake_dev:' || app_current_intake_id())`.
  Under a session both parts are null, and `custody_events.actor` is
  `notNull()`. Any existing operation that appends custody therefore fails
  when called from the dashboard (cancel, data delete, close cancelling
  open requests). The plan says these operations "serve the dashboard
  unchanged."
- Evidence: `src/database/identity-helpers.sql` (`v_key text :=
  app_current_api_key_id(); ... v_kind := 'api_key'`); the
  `audit_events_actor_kind` check allows only `('api_key', 'admin_dev',
  'system')`; `src/custody/custody-functions.sql:77`;
  `src/custody/custody-schema.ts:22`. The plan's Audit bullet lists the
  actions but never mentions `app_audit`, `actor_kind` or `custody_append`.
- Suggested fix: In C3, add `app_current_session_id()` and an actor kind
  `account_user` (check constraint, `app_audit`, the `custody_append`
  actor). Add tests: a dashboard cancel appends custody with a `user:`
  actor, and a live key issued from the dashboard audits the user.

### R1-5: Freeze is enforced only in the key authenticator, not in the database or on the session path

- Severity: major
- Category: security
- Finding: Freeze refusal is placed in `authenticateAPIKey`. The dashboard
  path runs "existing operations" under a session and bypasses that file,
  and the plan never says where a frozen account is refused there. The
  plan only says `account_create_api_key` checks "not frozen." Principle 4
  asks for enforcement in one place, as low as possible. An account frozen
  over a dispute could still spend or change live state through the
  dashboard, and plan B's suspension clause in the same TypeScript file
  would have the same gap.
- Evidence: Work unit C4: "`authenticateAPIKey` live path, frozen-account
  refusal". Going live and freezing: "A frozen account's live key keeps
  every GET ... and every mutating live call returns `403`". The only
  freeze test is "A frozen account's live POST returns `account_frozen`".
- Suggested fix: Enforce the freeze in the database: `ledger_append`
  refuses a `charge`, and the definer functions for create and key issue
  refuse on a frozen account in live mode, whichever kind of caller it is.
  Add a test that a session cannot create or charge on a frozen live
  account.

### R1-6: A frozen account cannot delete signer data

- Severity: major
- Category: privacy
- Finding: The plan refuses "every mutating live call" on a frozen account.
  Plan 0001 refused only new creates. Under the plan's wording, a caller
  frozen over a dispute can no longer call `delete_data` or cancel, so it
  cannot honor signer erasure requests (checklist section 3, data subject
  rights). A freeze can last a long time, since a lost dispute never
  unfreezes.
- Evidence: Plan: "every mutating live call returns `403
  authentication_error / account_frozen`". Plan 0001: "freezes the
  account: no new creates, live keys refuse with `account_frozen`.
  Requests already received are finished".
- Suggested fix: Refuse only creates, top-up-funded spend and live key
  issue. Keep `delete_data`, cancel and endpoint management open. Add a
  test that `delete_data` succeeds on a frozen account.

### R1-7: Close runs in an order that lets money and requests slip past it, and cannot resume after a failure

- Severity: major
- Category: correctness
- Finding: Close cancels open requests, then refunds `available` to the
  card, and only then revokes keys and sessions. Between the cancel step
  and the revoke step, a live key can create a new request. That request
  is charged, stays open on a closed account, and its refundable lines
  never reach the card. A `lob_failure` or expiry refund that lands after
  the card refund leaves a balance on a closed account. A Stripe
  `checkout.session.completed` that arrives after close (Checkout left open
  in another tab) credits a closed account, and the plan does not block
  creating a checkout during close. Close also makes several external
  Stripe calls in sequence. The plan does not say how a Worker failure
  halfway through is detected or resumed, and refunds that Stripe later
  fails are never reconciled. This is the irreversible action the plan
  itself names as the reason C12 is Opus.
- Evidence: Close and export (C12): "Close then, in order: cancels every
  open request ... refunds `available` to card ... writes `refund_to_card`
  entries, revokes every key and session, and sets `closed_at`." Stripe
  (C6) handles only four event types; "Anything else: 200 and ignored."
- Suggested fix: Make the first step one transaction that sets a `closing`
  state and refuses new creates, top-ups and checkouts for the account. Make
  close idempotent and resumable from that state. Credit a top-up that is
  paid after close straight to `refund_to_card`. Handle `refund.failed` (or
  `charge.refund.updated`) by reversing the entry and listing it for plan
  B's admin. Add a concurrency test: a create racing close either commits
  before the cancel step or is refused.

### R1-8: Lob is called after commit in the request path, so ambiguous outcomes and crashes go wrong

- Severity: major
- Category: correctness
- Finding: The letter is still sent inline after the create commits, as
  today's fake is. The plan adds "on a 5xx or network error it retries
  twice ... then fails the same way" (cancel and full refund). The plan
  has three problems here:
  - A timeout after Lob accepted the letter is an unknown outcome, not a
    failure. The request is canceled and refunded, but the letter still
    prints and mails at our cost. The signer may then return pages for a
    canceled request, and a later `letter.mailed` webhook arrives for it
    with no mapping.
  - If the Worker dies or is evicted between commit and the Lob call, the
    request stays at `printing`, charged, and nothing picks it up again.
    The plan asserts "no request is left at `printing`," but no job or
    queue backs that claim, and plan 0001 placed letter sending in the jobs
    Worker.
  - Lob's 429 and 409 responses are 4xx, so the plan's rule cancels on them
    where it should retry.
- Evidence: Lob (C7): "On a 4xx from Lob, the request moves to `canceled /
  lob_failure` ... On a 5xx or network error it retries twice with the same
  idempotency key, then fails the same way, so no request is left at
  `printing`." `src/requests/create-signature-request.ts` `mailLetter`: "If
  the provider or the transition fails, the request stays at printing and
  the failure is logged". Plan 0001 secrets table: "The jobs Worker gets
  the document from the files Worker to build the letter".
- Suggested fix: Send the letter from a queue message enqueued in the
  create transaction (the outbox pattern already exists). Give it a bounded
  retry count and max run time (principle 2) and the request ID as the Lob
  idempotency key. Cancel only on a definitive 4xx (not 408, 409 or 429).
  When the outcome is unknown, read the letter back with GET by idempotency
  or metadata, then decide. Map Lob events for a canceled request to
  custody only. Add a test that a timeout after acceptance does not refund.

### R1-9: One `stripe_customer_id` column cannot serve both test and live mode

- Severity: major
- Category: correctness
- Finding: Stripe keeps test-mode and live-mode customers apart. A customer
  created with the test key does not exist for the live key. The plan
  stores one customer ID per account, created once. Developers start in
  test mode and do test top-ups first, so that column holds a test
  customer. The first live Checkout then fails with "No such customer."
  That blocks the paid live top-up the go-live gate needs.
- Evidence: Stripe (C6): "Stripe customer created once and stored in
  `accounts.stripe_customer_id`"; Data model: "`accounts` new columns |
  `website`, `use_case`, `stripe_customer_id`". "Developers can still try
  top-ups in test mode with Stripe's test cards."
- Suggested fix: Store the customer per account and mode (on
  `account_balances` or a small per-mode table), or do not create customers
  and pass `customer_email`. Add a test: test top-up, then live checkout
  creation succeeds.

### R1-10: Cheap abuse can exhaust the global spend counters and lock every account out

- Severity: major
- Category: security
- Finding: The global caps protect cost but are shared by every account,
  and a few cheap actors can use them up:
  - A live mailed create calls Lob verification "before charging." The
    balance is checked only at commit, in `ledger_append`. An account with
    a $25 top-up can send creates it cannot afford and burn 200 paid
    verifications. Five such accounts exhaust the 1,000 global
    verifications for the month, and live mailed creates stop for every
    customer.
  - Auth emails (signup confirm, reset) count against the same global daily
    email counter as signer emails. Anyone unauthenticated can trigger them
    from rotating connections. Turnstile slows this down but does not stop
    it. Signups and resets to many addresses can spend the 1,000 daily
    sends, and that blocks paying accounts' signer emails.
  - The plan does not say whether a letter slot taken by a create that
    later fails is given back.
- Evidence: Lob (C7): "Before charging, a live mailed create calls Lob US
  Verifications ... Verification, letter and email calls each take a slot
  from `spend_counters` first". Cost impact: "emails 1,000 a day global, 50
  per account (auth emails count against the global only)". Checklist
  section 2: "Rate limiting and abuse: any unauthenticated endpoint, any
  endpoint that sends email or calls a paid API."
- Suggested fix: Pre-check the live balance for the create's price before
  verification. Give auth email its own global budget apart from signer
  email. Release a letter slot when the create does not commit. Add tests
  that an underfunded create makes no verification call, and that
  exhausting the auth email budget leaves signer email working.

### R1-11: Refunds to card on close lose Stripe's fee on every cycle, with no limit

- Severity: major
- Category: cost
- Finding: Stripe keeps its 2.9% plus $0.30 when a payment is refunded. A
  new account can top up up to $2,000, close, and get the full `available`
  back, and the platform pays about $58 in fees with no revenue. Fresh
  signups can repeat this. It also gives a refund path to anyone testing
  stolen cards. The plan's cost section and decision C1 price the fee "over
  the requests it funds" and do not cover a top-up that funds nothing.
  Principle 2 asks for bounded, predictable paid paths.
- Evidence: Close (C12): "refunds `available` to card against paid top-ups
  newest first". Cost impact: "Stripe 2.9% plus $0.30 per top-up". Decision
  C3: custom amounts "from $25 to $2,000".
- Suggested fix: Add an open decision for Rafael. Options: deduct the
  unrecovered Stripe fee from refunds to card, or cap how often refunds can
  happen or how much new accounts can top up. Default either way, but
  record the cost per close. This touches counsel point 9 (stored value),
  so link it there and do not decide it in code.

### R1-12: Where a pending signup lives before the account exists is undefined

- Severity: major
- Category: correctness
- Finding: "Signup confirms the email first; the confirm step creates the
  account ... the user". The password hash and email submitted at signup
  have to be stored somewhere until the link is clicked. `account_users`
  has a unique, required-looking `account_id`, and `auth_email_tokens`
  holds only `user_id or pending_email_sealed`, with no password hash. That
  differs from OnlyHuman, which creates the user first, so the "copy" does
  not fit. The plan also does not say:
  - what signup returns for an email that is already registered. OnlyHuman
    audits it and answers the same as a new signup, so a stranger cannot
    learn who has an account. The same applies to password reset.
  - what the confirm step does when no production `legal_documents` row
    exists, which is the state of every production deploy until Rafael
    approves the text.
- Evidence: Data model rows for `account_users` and `auth_email_tokens`;
  "a row is inserted by a migration once Rafael approves that text";
  OnlyHuman `sign_up` (`AUDIT_SIGN_UP_EXISTING_EMAIL`, `return query select
  v_user, false`).
- Suggested fix: Choose a design. Either the user row exists before the
  account, with a nullable `account_id`, or signup data sits in a sealed
  pending row with an expiry. Specify identical responses for known and
  unknown emails on signup and reset. Specify that confirm refuses (or that
  signup is closed) while no effective terms row exists. Test the
  enumeration case.

### R1-13: Planned identifiers use words the glossary bans, so lint will fail

- Severity: major
- Category: conventions
- Finding: The glossary bans `caller` and `customer` in identifiers.
  `id-denylist` in `eslint.config.mjs` includes `caller` and `customer`,
  and cspell `flagWords` includes `customer`. The plan names
  `AuthenticatedCaller`, `AccountScope.caller`, `accounts.stripe_customer_id`,
  and a zod schema for Stripe's `customer` field. Either lint fails or
  each name needs a waiver, which hurts grep. The plan also introduces
  "user" (`account_users`, `usr_`) as a new domain term without a glossary
  entry or a decision on banned synonyms.
- Evidence: Glossary: "**account** ... Not: customer, caller, tenant (in
  identifiers ...)". Plan C3: "`AuthenticatedKey` becomes one arm of
  `AuthenticatedCaller` ... `AccountScope.key` becomes
  `AccountScope.caller`".
- Suggested fix: Rename the session and key union (for example
  `AuthenticatedPrincipal`, `AccountScope.principal`). Name the Stripe
  field after the vendor's object only at the boundary, with a glossary
  note that allows `stripe_customer_id` as a vendor field, or store it as
  `stripe_payer_id`. Add an "account user" glossary entry.

### R1-14: Signer data sent to Lob has no stated retention, and data deletion does not reach it

- Severity: major
- Category: privacy
- Finding: Every mailed request sends Lob the signer's name, address and the
  whole document. The plan's retention cell says "Lob's retention under its
  DPA," which is not a period. Nothing says whether `delete_data` (or plan
  B's retention deletion) reaches the letter Lob keeps. The checklist asks
  "how long, and what deletes it" and whether records can be deleted on
  request, including derived data.
- Evidence: Security and privacy table: "Signer name and address sent to
  Lob | `confidential` | Lob | System | Never | Lob's retention under its
  DPA; ours unchanged (90 days)". Compliance impact: "signer rights
  unchanged."
- Suggested fix: Look up and cite Lob's actual retention for letters and
  rendered PDFs, and any deletion API or account setting. State what
  `delete_data` does at Lob, or record the residual window in the API docs
  and in decision C4 so Rafael sees it when approving Lob.

### R1-15: A per-page CSP does not fit an SPA whose auth screens are client routes

- Severity: minor
- Category: correctness
- Finding: The plan applies the Turnstile CSP "on auth pages only." It also
  makes the auth screens part of the SPA (C9), served from a single
  `dashboard.html`. A CSP header applies to a whole document. A client-side
  move from the dashboard to sign in therefore runs under the dashboard's
  CSP, and Turnstile will not load. The table of copied code also lists
  auth "pages" in the auth Worker, so it is unclear which pages exist.
- Evidence: "CSP: `script-src 'self' https://challenges.cloudflare.com` on
  auth pages only"; C9 "auth screens"; reuse table "`src/auth/` (Worker,
  routes, functions, pages)".
- Suggested fix: Choose one. Either auth pages are separate documents (a
  separate entry, or rendered by the auth Worker), or the dashboard
  document allows the Turnstile host.

### R1-16: The CSRF Origin check covers the dashboard API but not `/auth/*`

- Severity: minor
- Category: security
- Finding: `checkCSRF` is named only for `/dashboard/api/`. The `/auth/*`
  POSTs (sign in, sign out, MFA, change email) have no stated Origin check.
  SameSite=Strict covers the routes that need the cookie, but not a forged
  sign-in, which needs no cookie (login CSRF).
- Evidence: C3: "with the session cookie, a CSRF Origin check
  (`checkCSRF`), and its own rate limit"; C2 lists the auth routes and
  names no CSRF check.
- Suggested fix: Apply the same Origin check to every state-changing
  `/auth/*` route, and extend the CSRF test to cover them.

### R1-17: Stripe edge events are left unhandled

- Severity: minor
- Category: correctness
- Finding: The plan leaves several Stripe cases unhandled:
  - `checkout.session.expired` is ignored, so `top_ups.status = 'expired'`
    is never written.
  - Nothing checks the currency on `checkout.session.completed`.
  - Refunds Rafael makes in the Stripe dashboard (`charge.refunded`) are
    never written to the ledger, so the invariant drifts from Stripe.
  - Nothing says how a single URL picks between the test and live webhook
    secrets.
- Evidence: Stripe (C6) event list and "Anything else: 200 and ignored";
  `top_ups.status (pending, paid, expired)`.
- Suggested fix: Handle `checkout.session.expired`, require `currency ==
  usd`, and either ledger out-of-band refunds or forbid them in the
  runbook. Say that verification tries both secrets and the `livemode` of
  the matching one must agree.

### R1-18: The freeze reason is one value and does not match plan B's suspension

- Severity: minor
- Category: scope
- Finding: There is one `reason`, so a dispute freeze on an account that
  staff have already frozen overwrites the staff reason. A won dispute then
  unfreezes it. Plan B also does not call `account_freeze`: it adds its own
  `suspended_at` and `suspended_reason` and a clause in
  `authenticate-api-key.ts`. That contradicts this plan's touch-point row.
- Evidence: Plan C: "Staff suspension calls them; emits
  `account.suspended`". Plan B touch points: "`suspended_at`,
  `suspended_reason` (B5)", "One added clause next to plan C's live-key and
  frozen checks".
- Suggested fix: Agree on one mechanism with plan B. If both stay, keep
  dispute and staff holds independent and refuse when either is set.

### R1-19: Retiring the test signer gate omits the A4 confirmation and skips cheaper alternatives

- Severity: minor
- Category: scope
- Finding: Plan A allows retirement as a deviation. Plan B lists Rafael's
  confirmation of A4 (B5) as a deploy precondition, and this plan does not
  mention that dependency. The reason given for retiring rules out only a
  Strict cookie. A gate cookie with `SameSite=Lax`, or an "open as signer"
  button in the dashboard, would keep the gate and the click-through flow.
- Evidence: "Retired: the dashboard cookie is `SameSite=Strict`, so a
  signer link opened from the caller's own app never carries it". Plan A:
  "Rafael confirms or changes it before any test document is reachable on
  the internet."
- Suggested fix: Name B5 as the gate on this deviation. Record why a Lax
  gate cookie was rejected, or adopt it.

### R1-20: Short retention windows have no stated deleter

- Severity: minor
- Category: privacy
- Finding: The plan sets windows of 7 days for sessions after expiry, 1 day
  for email tokens and 90 days for provider events. It also says "No timer
  queries the database," and the touch-point table hands none of these to
  plan B's retention work.
- Evidence: Security and privacy table; Cost impact: "No timer queries the
  database."
- Suggested fix: Add the three tables to the touch points for plan B's
  retention job, which uses Queues delayed messages under the idle rule,
  or delete opportunistically on write.

### R1-21: The verification and ASR estimate is below plan A's own record

- Severity: minor
- Category: estimate
- Finding: The plan cites plan A's 36 verification rounds against 8
  estimated, then estimates 15 for a larger and riskier plan. ASR is
  estimated at 3 rounds, and plan A took 4.
- Evidence: "a review count matching plan A's record (36 verification
  rounds against 8 estimated)"; "W | Verification ... (15 x about 50k) |
  750k"; `docs/plans/0002-paperfulpost-exec-a/` holds `asr-01` to `asr-04`
  and `verify-01` to `verify-36`.
- Suggested fix: Base W and R on plan A's actuals, or say why C will need
  fewer rounds.

### R1-22: C7 on Sonnet covers money and a new signature scheme

- Severity: minor
- Category: estimate
- Finding: C7 holds the Lob webhook signature check, which is a first
  instance of the scheme in this codebase. It also holds the
  failure-to-refund state logic and the ambiguous-outcome handling from
  R1-8. Model-tiers puts the first instance of a pattern and money-moving
  logic at Opus.
- Evidence: "C7 | Lob ... retries and `lob_failure`, `/webhooks/lob` with
  signature and status mapping ... | Sonnet".
- Suggested fix: Split the webhook verifier and failure handling into an
  Opus sub-unit, or give a specific reason for keeping Sonnet.

### R1-23: Caller-supplied text in outbound emails has no escaping or link rule

- Severity: minor
- Category: security
- Finding: The live signer email includes "the caller's support contact"
  and possibly the business name. These are free text set by the caller
  and sent from paperfulpost's domain, which makes them a phishing lever.
  The plan does not say they are escaped in HTML bodies or kept from
  becoming links.
- Evidence: "a `delivery: "email"` create sends one email after commit with
  the signer link and the caller's support contact."
- Suggested fix: State that interpolated values are HTML-escaped, that
  only our signer link is a link, and that the support contact is validated
  as an email or a phone number.

## Compliance checklist coverage

- Section 1, classification: applies. Covered by the table; R1-13 affects
  how field names grep.
- Section 2, security: applies. Partly covered. Gaps: MFA identity (R1-1),
  step-up and session controls (R1-3), freeze location (R1-5), abuse of
  paid paths (R1-10), CSRF on auth (R1-16), audit attribution (R1-4).
  Cross-account session test present. No restricted-data wrong-role case
  applies, since there is one user per account.
- Section 3, privacy: applies. Processors in public test mode (R1-2), Lob
  retention and deletion (R1-14), short-window deleters (R1-20), frozen
  accounts and deletion (R1-6). Lawful basis stated.
- Section 4, HR law: does not apply to this plan's own data. Section 4
  accessibility applies to the signer email. The plan does not restate
  WCAG for the new signer email; plan 0001 covers it.
- Section 5, SOC2: CC6 is weakened by R1-4. CC8 is covered. CC9 depends on
  R1-2.
- Section 6, AI: does not apply (no LLM calls).

## Out of scope

- Plan 0001 contradicts itself: its security section says MFA is "required
  for both" dashboard users and staff, and decision 11 says "MFA optional
  for callers." This plan follows decision 11. Rafael may want to resolve
  the text, given that an account user controls money and signer scans.
- The dashboard session cookie shares the `app.paperfulpost.com` origin
  with the embeddable signer page, which strangers visit. That was settled
  in plan 0001, but any XSS in the signer page now reaches dashboard
  sessions. A separate dashboard host is worth considering later.
- Card-testing defenses beyond Turnstile (Stripe Radar rules, a per-account
  rate limit on checkout creation) are worth a line in plan B's runbook.

## Verdict rationale

Two blockers. Session identity as specified skips MFA, and a public
test-mode deploy would send real personal data to Lob, Stripe and Email
Service before their processor rows exist. Twelve majors cover the core
auth, money and mail paths: step-up auth, audit attribution, freeze
placement, close ordering, inline Lob sends, per-mode Stripe customers,
counter exhaustion, fee loss on refund, undefined pending signup, glossary
collisions, and Lob retention. Each has a concrete fix within the plan's
goals, so this is CHANGES REQUIRED, not ESCALATE.
