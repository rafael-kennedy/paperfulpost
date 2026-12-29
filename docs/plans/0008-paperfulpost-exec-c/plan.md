# Plan 0008: paperfulpost self-serve accounts, billing and outbound mail (execution plan C)

| Field | Value |
|---|---|
| Status | Done |
| Requested by | Rafael |
| Author | Claude Code, Opus 5.5 |
| Date | 2026-12-21 |
| ASR rounds | See ASR history |

## Request

Rafael, 2026-12-21, project chat:

> Ok, I want to use the next couple days (before Christmas) to get
> everything I can ready. That means paperwork ready, website live, app
> working

His choice on the decision card "Which launch scope should paperfulpost
hit before Christmas?" (2026-12-21 17:06 UTC):

> Full self-serve v1: Build plans B and C first: signup, Stripe, full
> staff console with roles.

The parent spec is [plan 0001](../0001-paperfulpost/plan.md) (approved
2026-12-16) with [api.md](../0001-paperfulpost/api.md). Its Work units
section splits execution into plans A, B and C; this is C: units 9a, 9b,
10 and 11, plus everything [plan A](../0002-paperfulpost-exec-a/plan.md)
handed to C. [Plan 0004](../0004-unreturned-refund/plan.md) changed the
base price line. Plan B (`docs/plans/0007-paperfulpost-exec-b/plan.md`) is
written in parallel and owns the staff console, receipts, retention, IMb
and the first production deploy.

## Executive summary

After this plan a stranger can sign up at app.paperfulpost.com, confirm
their email, get test keys at once, and later go live by accepting the
terms, filling in a business profile and topping up by card through
Stripe. Each request is paid from that balance when it is created, and
unfinished work comes back to it. A dashboard shows keys, webhooks,
requests, the balance and its ledger, and account settings. Mailed
requests are printed and sent by Lob, with tracking. Estimate 4.92M
tokens; the code can be done by 2026-12-23. Nothing opens to the public,
test mode included, until Rafael approves the Cloudflare, Neon, Stripe and
Lob processor rows; live mode also waits on prices, the vendor accounts
and the legal text. No idle cost: Stripe, Lob's Developer plan and
Turnstile have no monthly fee. Risk: money and logins; every money and
auth unit is Opus.

## Goals

1. Signup with email, password and a verified email link, behind
   Turnstile and rate limits; login sessions; optional TOTP MFA with
   recovery codes; password reset. One user per account.
2. Test keys at signup. Live keys issue at once, with no manual review,
   once the account has accepted the current terms, DPA and AUP, filled
   in its business profile, and completed one live top-up.
3. A dashboard SPA on `app.paperfulpost.com` in the logo's brand: API
   keys, webhook endpoints (add, rotate secret, deliveries, resend),
   requests list and detail, balance with `available`, `refundable` and
   `settled`, ledger CSV, account settings (profile, embed origins,
   support contact, low balance threshold, MFA, legal acceptances), and
   close account with export first.
4. An append-only ledger; a prepaid balance checked and charged at create
   under a row lock; Stripe Checkout top-ups; Stripe webhooks for
   payments and disputes; account freeze and account close, each one
   mechanism shared with plan B; `balance.low`; every spend counter plan
   0001 names.
5. Lob behind the existing `MailProvider` contract, sent from a queue,
   Lob test keys for test mode, Lob webhooks mapped to `status_detail`,
   refunds on a definitive Lob rejection.
6. Plan A's carry-forwards: signer email for `email_delivery` accounts
   with test-only routing; a decision on the test signer page login gate;
   the static IP relay host.
7. A list of every binding and secret plan C adds, so plan B's first
   deploy includes them.

## Non-goals

- Deploy configuration, DNS, the production runbook and the copy approval
  record. Plan B owns the first deploy; this plan lists what it must add
  (see Bindings and secrets for plan B).
- Staff console, staff roles, suspension screens, staff work rules for
  frozen accounts, receipts, retention jobs, data deletion and purge of
  closed accounts, held originals, release of originals, IMb and IV-MTR
  (plan B). This plan provides the functions plan B calls for freeze,
  charge and settle (see Shared touch points).
- The text of the terms, DPA, AUP and marketing pages. The paperwork
  effort writes them; this plan stores versioned document IDs and
  records acceptance against them.
- Team accounts, invoicing, auto top-up, saved cards, Stripe Tax
  (plan 0001 Non-goals and decision 13).
- Selling static IPs (see decision C5).
- Publishing SDKs (plan A, at go-live).

## Approach

### In plain terms

A developer signs up like on any modern site: email, password, a link in
their inbox. They land in a dashboard with test keys already made, so they
can try the API in minutes for free. When they want real mail to go out,
a short checklist asks for three things: agree to the terms, tell us who
they are, and load money onto the account. Loading money opens Stripe's
own payment page, so card numbers never touch us. Once the money lands,
the dashboard offers live keys.

The balance works like a transit card. Each request deducts its price the
moment it is created; if the work is not done (the paper never comes
back, we could not mail it), the money returns to the balance. The
dashboard shows three numbers side by side: what you can spend, what is
held for work in progress, and what has been earned for work done. Every
movement is a line in a ledger that is never edited, only added to.

When a caller asks us to mail the paper, Lob prints and posts it with a
return envelope, and Lob's tracking updates become the same webhooks a
caller already gets. If Lob refuses the letter, the request is canceled
and fully refunded.

### Build order and timeline

Plan A built the seams this plan fills: `MailProvider` with a fake
provider, `request_charges` with settle and refund steps, an
`AuthenticatedKey` brand, and live keys refused in two places. Plan C
first lands one schema unit (C0) so every other unit can work in
parallel against fixed tables and functions.

| When (UTC) | Units |
|---|---|
| 2026-12-21 evening | C0 schema; C1 email; C7 Lob client and letter build; C9 SPA shell and brand |
| 2026-12-22 | After C0: C2 auth, C3 session scope and dashboard API, C4 go-live gate and freeze, C5 ledger at create, C6 Stripe, C7b letter task and Lob webhook, C8 signer email |
| 2026-12-23 | After C3: C10 and C11 dashboard screens; C12 close and export; C13 critical path test; verification rounds |
| 2026-12-24 | Fixes from verification; handoff to plan B's deploy |

Any public traffic, test mode included, needs decision C2 (processor
rows): a public deploy is real data, since people sign up with real
emails and upload real documents. Building, local and CI runs proceed
meanwhile. Live mode also needs the other blocking items below, plan B's
deploy, and the parent's go-live decisions (4, 9, 10, 19, 20).

### Reuse from OnlyHuman

OnlyHuman already runs the same pieces on the same stack, so plan C copies
them and adapts names, as plan 0001 says ("as OnlyHuman's auth (copied in
unit 0)"; unit 0 did not copy auth, so C2 does):

| paperfulpost target | Copied from `/home/user/onlyhuman/` |
|---|---|
| `src/auth/` (Worker, routes, functions, pages) | `src/auth/*`, `workers/auth/wrangler.jsonc` |
| `src/crypto/crypto-contract.ts` additions | `hashPassword`, `verifyPassword`, `burnPasswordTime`, `generateTOTPSecret`, `verifyTOTPCode`, `generateRecoveryCode`, `equalInConstantTime` |
| `src/email/` | `src/email/email-contract.ts`, `email-functions.sql`, `email-schema.ts` |
| `src/bot-check/` | `src/bot-check/*` (Turnstile siteverify and the local fake) |
| `src/payments/` | `src/payments/payments-contract.ts` (Stripe by `fetch`, signature check, fake checkout signed with the same scheme) |
| `src/web/` shell | `src/web/api-client.ts`, `app-shell.tsx`, `use-session.tsx`, `start-web-app.tsx`, `use-action.ts` |
| `src/http/session-cookie.ts` | `src/server/session-cookie.ts` |
| `src/legal/` | `src/terms/terms-schema.ts` (versioned documents pinned by content hash) |

No Stripe or Lob SDK: both are called with `fetch` and validated with zod
at the boundary, as OnlyHuman does for Stripe (conventions rule 23).
Rejected: Stripe's and Lob's Node SDKs (Workers compatibility shims and
large dependency trees for six endpoints); a third-party auth service such
as Clerk or Auth0 (a new processor of account data, a monthly fee past the
free tier, and OnlyHuman's auth already passed its reviews).

### Identity for a logged-in user (C3)

Today every caller transaction sets `pfp.api_key` and the database derives
account and mode from the key's HMAC (`src/database/identity-helpers.sql`).
The dashboard has a session, not a key. C3 adds a second source in the
same functions: `pfp.session` (the session token's HMAC) and
`pfp.session_mode`. `app_current_account_id()` and `app_current_mode()`
return the session's account and the requested mode when the session is
unrevoked, before both `expires_at` and `idle_expires_at`, the second
factor done if the user has MFA (`u.mfa_enabled_at
is null or s.mfa_verified_at is not null`, as OnlyHuman), the account
neither closing nor closed, and (for `live`)
`platform_settings.live_mode_enabled` true. A transaction that sets both
a key and a session resolves to nothing. RLS policies do not change, so
every existing policy covers the dashboard.

Who acted: C3 adds `app_current_session_id()` and
`app_current_account_user_id()`, and extends `app_audit` and
`custody_append` in one edit with two actor kinds: `account_user`
(custody actor `account_user:<id>`) and `staff` (custody actor
`staff:<id>`, from `app_current_staff_id()`). C3 defines
`app_current_staff_id()` once, in `identity-helpers.sql`, as a stub
returning null; plan B's B1 replaces that body in place, so there is never
a second definition. Dashboard and staff actions are then
attributed, and custody appends from either do not hit the `notNull`
actor; plan B does not edit these two functions.

In TypeScript, `AuthenticatedKey` becomes one arm of
`AuthenticatedPrincipal` (`{ kind: 'key' } | { kind: 'session' }`, same
brand technique, made only in `src/api-kit/authenticate-api-key.ts` and
the new `src/api-kit/authenticate-session.ts`). `AccountScope.key`
becomes `AccountScope.principal`; `runAccountTransaction` sets the
matching setting.
Operations such as `createSignatureRequest`, `retrieveSignatureRequest`,
the webhook endpoint operations and `resendEvent` then serve the dashboard
unchanged. The dashboard API lives in a new shell, `src/dashboard-api/`
(a leaf like `src/api/`), mounted by the api Worker at
`/dashboard/api/{test|live}/...`, with the session cookie, a CSRF Origin
check (`checkCSRF`), and its own rate limit. Rejected: having the SPA hold
an API key (a long-lived secret in the browser); a separate dashboard
Worker (a second shell around the same operations).

### Auth (C2)

A `pfp-auth` Worker, as in OnlyHuman, reached only by service binding
from the api Worker, `workers_dev` off. It alone connects as a new role
`pfp_auth`, which alone can read `account_users.password_hash`,
`mfa_secret_sealed` and recovery code HMACs. It renders the auth pages
itself as separate documents, as OnlyHuman does (sign up, sign in, second
factor, reset, email link), so only those documents carry the Turnstile
CSP. Routes, proxied by the api Worker under `/auth/*`, every
state-changing one behind the same `checkCSRF` Origin check as the
dashboard API: sign up, complete sign up, sign in, second factor, sign
out, password reset (request and complete), change email, change
password, MFA enroll, confirm and remove, recovery codes. Passwords use
OnlyHuman's `hashPassword` with `PASSWORD_PEPPER`. MFA secrets are sealed
by the vault under a new `ACCOUNT_SECRET_KEK` (named in plan 0001,
escrowed under decision 19). Session cookie `__Host-pfp_session`,
`HttpOnly; Secure; SameSite=Strict; Path=/`, the token stored only as an
HMAC under `SESSION_PEPPER`.

Session and MFA controls are OnlyHuman's, copied with their values: 7
day absolute and 12 hour idle expiry; `mfa_last_step` so a TOTP code
cannot be replayed; a session revoked after 5 second-factor failures, plus
a per-user hourly counter; the token rotated when the second factor
completes (`p_new_token_hmac`). Sign out, password change, email change
and completing a password reset revoke every session of the user.

**Step-up.** `account_sessions.step_up_at` is set when the user re-enters
the password, or a TOTP code when MFA is on. The SQL helper
`require_step_up(interval)` raises `ERR_STEP_UP_REQUIRED` unless the
current session's `step_up_at` is within the interval. Email change,
password change, MFA removal, recovery code regeneration, live key
creation and close call it with 10 minutes; plan B's
`confirmOriginalRelease` calls it with 10 minutes too; MFA stays
optional (decision 11), so release needs no MFA enrollment. Step-up
attempts share sign in's limits, as OnlyHuman's sign in sets them: a
step-up password goes through `RL_SIGN_IN_IP` and `RL_SIGN_IN_EMAIL` and
bumps the same per-user hourly `password_failure` counter, and at that
counter's cap (20 an hour, where sign in would ask for Turnstile) step-up
refuses until the hour passes; a wrong step-up TOTP is a second-factor
failure (session revoked at 5, per-user hourly counter). An email change also emails the old address. Turnstile (invisible) on sign up, sign in and reset;
rate limits by connection and by email, as OnlyHuman's `RL_SIGN_UP_IP`
family.

Signup is OnlyHuman's link flow: the sign up form takes only the email.
It writes no row; it sends a link carrying `{ email, expiresAt }` sealed
under `SIGNUP_LINK_KEY`, valid 30 minutes. The password is chosen only on
the complete sign up page, and completion creates, in one transaction,
the verified `account_users` row, the account (with its index key from
the vault), acceptance of the current terms, AUP and DPA together (C4;
the DPA covers signer data in test mode too), and one test
key shown once on the welcome screen. No unverified row holds a
password, so nobody can claim an address before its owner. An email
that is already registered gets the same response and timing, an
`EMAIL_ACCOUNT_EXISTS` email pointing to sign in and reset, and an audit
row; completing a link for a registered email refuses. Reset answers the
same for known and unknown emails. While no effective `legal_documents`
row of each kind exists, completion refuses with `terms_unavailable` and
the sign up page says signup is not open yet. Sign in refuses for an
account that is `closing` or `closed`. `accounts.api_version` is pinned at
creation, as today.

### Going live and freezing (C4)

`legal_documents` holds one row per published version (`id` such as
`terms_2026_12_23`, `kind` `terms`, `dpa` or `aup`, `content_sha256`,
`url`, `effective_at`). The paperwork effort supplies the text and URL; a
row is inserted by a migration once Rafael approves that text, and local
and test databases seed placeholder rows. `legal_acceptances` records
account, user, document ID and time. The go-live checklist in the
dashboard shows three items: accepted the latest effective version of
each kind (all three are accepted at signup, so this re-checks only for
a newer version); business profile (legal name, website, support contact, one
line on use); one paid live top-up.

The gate is enforced in the database where new live spend or capability
starts, through both API keys and sessions, not only at key issue.
`app_live_ready(account_id)` is true when all three items hold for the
current document versions. A `before insert` trigger on live rows of
`requests`, `api_keys` and `webhook_endpoints` (the same shape as the
freeze trigger), and `ledger_append` for a live `charge`, raise
`ERR_LIVE_NOT_READY` (`403 authentication_error / live_not_ready`) when it
is false. Updates are never blocked by it: key revocation, cancel,
`delete_data`, endpoint changes, close, Lob and Stripe transitions under
`pfp_provider`, settle and refund, plan B's staff functions and its
deadlines Worker all keep working for an account that is not ready. The go-live steps themselves
(acceptances, profile, live top-up) and reads stay open, so an account
can become ready. `account_create_api_key(mode, name)` (definer, session
identity only, step-up) issues a live key only when the account is ready,
not frozen and live mode is on. A newer document version asks for
acceptance at the next login; until accepted, live reads and updates
work through existing keys and new live requests, keys and endpoints
refuse.
`authenticateAPIKey` drops its hard live refusal; the database already
refuses live identity while `live_mode_enabled` is false.

**Freeze** is the one mechanism for disputes and staff suspension.
`account_freezes (account_id, reason, dispute_id, set_at, set_by,
lost_at, cleared_at)`, with `reason` in `dispute`, `staff_suspension`:
**one row per dispute** (`dispute_id` the Stripe dispute ID, unique) and
at most one open `staff_suspension` row per account, so every hold is
independent: the account is frozen while any row is open. A lost
dispute sets `lost_at` on its own row, which stays open.
`account_freeze(account_id, reason, dispute_id)` and
`account_unfreeze(account_id, reason, dispute_id)` are SECURITY DEFINER
and audited; for `dispute`, `account_unfreeze` clears only that
dispute's row and refuses a row with `lost_at` set, so a lost dispute's
freeze is never cleared by another dispute (nothing in either plan
clears it; plan B's destroy path runs 30 days after the loss). C6 calls them for live-mode disputes
only. They are not granted to `pfp_staff`: plan
B's admin-only definer wrapper `staff_suspend_account` (and its
pair `staff_unsuspend_account`) calls them with the literal reason `staff_suspension`,
so no staff path can clear a dispute freeze. `app_account_frozen(account_id)` is the one check,
enforced in the database, so the key and session paths behave the same:
a `before insert` trigger on `requests`, `ledger_append` for `charge`,
`account_create_api_key` and top-up creation raise `ERR_ACCOUNT_FROZEN`
(`403 authentication_error / account_frozen`), in both modes. Everything
else stays allowed while frozen: reads, `delete_data`, cancel, endpoint
management, export and close, so the account can still honor signer
erasure requests (R1-6). Plan B owns what staff may do with a frozen
account's envelopes; it reads `app_account_frozen`.

### Ledger and charging (C0, C5)

`ledger_entries` is append-only: `pfp_app` may insert only through
`ledger_append`, nobody may update or delete (grants plus a trigger), and
the catalog test checks both. Kinds and their effect on `available`:

| Kind | Effect | Written by |
|---|---|---|
| `top_up` | + | C6, on `checkout.session.completed` |
| `charge` | minus the request total | C5, in the create transaction |
| `refund` | + the line | C5, beside `refundOpenCharges` |
| `settle` | 0 (records the line moving to `settled`) | C5, beside `settleCharges` |
| `refund_to_card` | minus | C12, on close, only after Stripe accepts the refund |
| `refund_to_card_failed` | + (Stripe reported the refund failed) | C6 |
| `refund_owed` | minus (money owed back by hand: Stripe refused or failed the refund) | C12 and C6, with an admin task for plan B's admin |
| `refund_fee` | minus, only if decision C8 keeps the default | C12 |
| `dispute`, `dispute_fee` | minus | C6, on `charge.dispute.funds_withdrawn` |
| `dispute_reversal` | + | C6, on `charge.dispute.funds_reinstated` |
| `adjustment` | plus or minus, with a reason | plan B's B5 admin path (`pnpm admin --production`), through `ledger_append` |

`provider_object_id` per kind, for every kind a retried path writes:
`top_up` the Checkout Session ID; `dispute`, `dispute_fee` and
`dispute_reversal` the Stripe balance transaction ID; `refund_to_card`
and `refund_fee` the Stripe refund ID; `refund_to_card_failed` and C6's
`refund_owed` the failed refund's ID; C12's `refund_owed` `owed:<ID of
the mode's latest ledger entry>`, which changes only when money moves.
`charge`, `refund` and `settle` are written inside the request's own
transition, which `request_charges` already makes idempotent, so they
leave it null (the unique index ignores nulls).

`account_balances (account_id, mode, available_cents)` caches the sum.
`ledger_append` locks that row (`select ... for update`), inserts the
entry, updates the cache, and for a `charge` in live mode raises
`ERR_INSUFFICIENT_BALANCE` (`402 balance_error / insufficient_balance`)
when `available` would go below zero. Test mode writes the same entries
but never refuses for balance, because plan 0001 makes test mode free;
the test `available` may go negative and the dashboard shows it as is.
Developers can still try top-ups in test mode with Stripe's test cards.
After each append, if `available` crossed below `accounts.low_balance_cents`,
`balance.low` is recorded with the same transaction's outbox row. Any
credit (a positive entry) to a `closed` account also writes a
`close_account` task row through the outbox in the same transaction, so
late money of any source (a won dispute, an adjustment, a `lob_failure`
refund, a Checkout tab paid after close) goes back to the card.

The invariant, per account and mode: `available + refundable + settled`
equals top-ups, minus refunds to card, refunds owed and refund fees, plus
failed refunds, minus disputes and dispute fees, plus reversals, plus
adjustments. A property test runs random sequences
of creates, settles, refunds, top-ups and disputes and checks it, and
that no line is both settled and refunded (the existing check constraint).

Lock order: create locks `account_balances` and inserts a new request;
transitions lock the request row, then `account_balances`. Create never
locks an existing request, so the order cannot cycle. The concurrency
suite proves it.

`priceRequest` (`src/billing/billing-contract.ts`) gains the lines plan
0001 lists, each read from `price_list` and charged only when present:
`attestation` (settles on `attestation_done`), `hold` (settles on
`hold_filed`) and `release` (settles on `release_accepted`), whose settle
events plan B fires, and `outbound_letter`, `outbound_page` and
`return_envelope` (settle on `lob_accepted`). A mailed create with no
`outbound_letter` row in effect refuses with `ERR_CONFIG_INVALID` in live
mode, which turns plan 0004's launch gate into code.

### Stripe (C6)

`src/payments/payments-contract.ts`, adapted from OnlyHuman: create a
Checkout Session (`mode: payment`, card only, `client_reference_id` the
`top_ups` row, metadata account and mode, `price_data` inline, `usd`).
No Stripe customer object is created: Checkout collects the payer's
email on Stripe's page, and refunds and disputes are tied back through
the payment intent on `top_ups`. This avoids per-mode customer IDs (R1-9)
and a banned glossary word in our schema. Amounts: $25, $100, $500, or a
custom amount between the minimum and $2,000 (decision C3). Success and
cancel URLs return to the dashboard. Test mode uses Stripe test keys;
live uses live keys.

`POST /webhooks/stripe/{test|live}` on the api Worker (no API key): one
URL per mode, so each is checked with that mode's endpoint secret (`t=`,
`v1=` scheme, 5 minute tolerance) and the payload's `livemode` must match
the path. Idempotent on the Stripe event ID through `provider_events` and
on the provider object ID through a unique index on ledger entries.
Events:

- `checkout.session.completed` with `payment_status: paid`: `currency`
  must be `usd` and `amount_total` must equal the top-up's amount; then
  `top_up` entry, `top_ups.paid_at` (on a closed account,
  `ledger_append` enqueues `close_account`, as above).
- `checkout.session.expired`: `top_ups.status = expired`.
- **Test mode touches only the test-mode ledger.** On
  `/webhooks/stripe/test` the dispute and refund events below record
  `top_ups.dispute_status` and the test-mode ledger entries, so
  developers see the flow, and do nothing else: no `account_freeze`, no
  `lost_at`, no deadline marker, no admin task and no operator alert.
  Each bullet's freeze, marker, task and alert apply to live mode only.
- `charge.dispute.created` (a chargeback or an inquiry, `warning_*`
  status): `top_ups.dispute_status = open` and, in live mode,
  `account_freeze(..., 'dispute', <dispute ID>)`. No ledger entry: an
  inquiry withdraws no money.
- `charge.dispute.funds_withdrawn` and `charge.dispute.funds_reinstated`:
  for each of the dispute's `balance_transactions` not yet in the ledger,
  a withdrawal writes `dispute` (its amount) and `dispute_fee` (its fee),
  a reinstatement writes `dispute_reversal`, each keyed by the balance
  transaction ID, so the ledger matches what Stripe actually moved
  whatever the event order.
- `charge.dispute.closed` with `status: won` or `warning_closed`:
  `top_ups.dispute_status` set to it; `account_unfreeze(..., 'dispute',
  <dispute ID>)` clears that dispute's row only. The account stays
  frozen while any other row is open, a lost dispute's included. An
  inquiry therefore freezes only while open and leaves the balance
  unchanged.
- `charge.dispute.closed` with `status: lost`: the `dispute` entry stays;
  `top_ups.dispute_status = lost`; in live mode, `lost_at` set on that
  dispute's freeze row, so the account stays frozen, and, in the same
  transaction, `putDeadlineMarker` 30 days out for plan B's destroy
  path.
- `charge.refund.updated` with `status: failed` for one of our refunds:
  `refund_to_card_failed` and `refund_owed` entries in one transaction
  (so `available` stays zero and close is not reopened) and, in live
  mode only, an admin task for plan B's admin to repay by hand and an
  operator alert. A refund we did not make
  (from the Stripe dashboard) also alerts; the runbook says refunds are
  made only through close.
- Anything else: 200 and ignored.

The webhook runs as a new role `pfp_provider` whose definer functions
resolve the account from the top-up row (as the dev intake's role does in
`src/intake/intake-functions.sql`), so no caller key is needed and no
other account is reachable. The close functions the `close_account` task
calls are definer functions that refuse unless `accounts.close_state` is
`closing` or `closed`. Refunds to card (`POST /v1/refunds` against a
top-up's payment intent, idempotency key per top-up and close) are a
contract function C12 calls.

### Lob (C7)

`createLobMailProvider` in `src/mail/mail-contract.ts`, beside the fake.
One letter per request, `POST /v1/letters` with an `Idempotency-Key` of
the request ID:

- `file`: the stamped PDF followed by the cover sheet, as today's letter;
  `address_placement: insert_blank_page` adds Lob's address page in front.
- `color: false`, `double_sided: false`, `mail_type: usps_first_class`,
  `use_type: operational`, `to` the signer's address, `from` the PO box.
- `mail_with_return_envelope`: `return_envelope: true` and
  `perforated_page` set to the cover sheet's page number (Lob does not
  count the inserted address page).

The PDF goes to Lob as a multipart file, never a URL, so no signed link to
a document is handed out. Test mode uses the Lob test key, which renders
and validates without printing; local runs and CI keep the fake provider.
Test letters still move to `in_mail` at once, as today, because Lob sends
no tracking events in test.

A live mailed create first checks that `available` covers its price (a
read, before any paid call), then calls Lob US Verifications for the
signer address (`verifyAddress` in `mail-contract.ts`, which plan B's
release also uses) and refuses an undeliverable result with the existing
`address_undeliverable`. The verification takes its `spend_counters`
slot, from the global monthly cap and from a per-account monthly share of
120 (the 100 letters a month per account plus room for plan B's
releases, so the share never caps letters below 100; no single account
can take more than 12% of the global 1,000, and at least nine accounts
at their share are needed to exhaust it), in its own
transaction before the call. Test mode makes no verification call. The letter slot is taken in
the create transaction, so a create that does not commit gives it back,
and a definitive Lob rejection returns it.

**Sending.** The create transaction writes a `send_letter` task row
through the existing outbox, flushed to a new `pfp-tasks` queue consumed
by the api Worker as `pfp_provider` (`max_retries` 10, backoff spread inside Lob's 24 hour
idempotency window, dead letter queue `pfp-tasks-dlq`). The consumer
posts the letter with `Idempotency-Key` set to the request ID and
`metadata.request_id`, so a retry after an unknown outcome returns the
same letter instead of printing a second one. Lob keeps idempotency keys
24 hours, so a task for a request at `printing` longer than that (a
re-drive from the dead letter queue) first lists letters by
`metadata[request_id]` and adopts one it finds instead of posting:

- 2xx: the outbound lines settle (`lob_accepted`) and Lob's letter ID
  goes in the existing `requests.mail_tracking_id`.
- 408, 409, 429, 5xx, timeouts and network errors: retry by queue
  redelivery. A request stuck at `printing` (a Worker that died after
  commit) is picked up the same way.
- 401 and 403 (our credentials): retry and alert Rafael.
- Any other 4xx, a definitive rejection: `canceled / lob_failure`, which
  refunds every line including the creation fee (plan 0004).
- Dead letter: the request stays at `printing` and Rafael is alerted; it
  is not refunded, because the outcome is unknown. The runbook step
  re-drives it, and the metadata lookup above prevents a second print.

`POST /webhooks/lob/{test|live}`: `Lob-Signature` is HMAC-SHA256 of
`Lob-Signature-Timestamp + "." + raw body` under that mode's webhook
secret, checked in constant time with a 5 minute tolerance; idempotent
on Lob's event ID through `provider_events`. An event for a canceled
request is recorded as custody only. Mapping, through the shared
`transitionSignatureRequest` under `pfp_provider`'s letter identity:

| Lob event | Result |
|---|---|
| `letter.mailed` | `awaiting_signer / in_mail` |
| `letter.in_transit`, `letter.in_local_area`, `letter.re-routed` | custody event and `tracking.outbound.events` only |
| `letter.processed_for_delivery` (and `letter.delivered` where Lob sends it) | `awaiting_signer / delivered` |
| `letter.returned_to_sender` | `requires_action / undeliverable` |

Each mapped state has a rank (`in_mail` before `delivered` before
`undeliverable`); an event moves the request only forward, so a late
`letter.mailed` after `letter.processed_for_delivery` is recorded as
custody only.

C7 confirms the exact event names against Lob's event list
(docs.lob.com, Webhooks) before coding the table, and records any change
under Deviations.

**Where the current Lob docs differ from plan 0001** (checked
2026-12-21: lob.com/pricing, help.lob.com pricing details, letter specs,
letter envelopes, using webhooks):

1. The Developer plan is now described as up to 6,000 mailings a year;
   the pricing details page still says 500 a month. The 450 a month
   global counter fits both.
2. The Developer plan allows **one** live webhook. One endpoint receives
   every letter event we need, so this is enough.
3. Perforation costs $0.06 a letter on top of the $0.04 return envelope,
   and the inserted address page is charged as a page ($0.101). The cost
   floor for decision C1 includes both.
4. A return envelope fits at most **6 sheets** tri-folded, single window
   #9, in the #10 outer envelope; Lob does not offer it with the flat
   envelope. With one address page and one cover sheet, that leaves at
   most 4 document pages single-sided. `mail_with_return_envelope` above 4
   pages refuses at create with a new code
   `page_limit_for_return_envelope` (`invalid_request_error`, param
   `delivery`), documented in the OpenAPI source. Plain `mail` goes flat
   above 6 sheets, up to Lob's 60.
5. Lob's return envelope tracking (its own IMb in the window) is
   Enterprise only; we print our own IMb on the cover sheet (plan B), so
   nothing changes.
6. Address verification is $0.05 each on Developer. The global monthly
   verification counter defaults to 1,000 ($50), 120 per account.
7. `use_type` is a required letter field (not in plan 0001).
8. Retention (help.lob.com, Data retention, checked 2026-12-21): Lob
   deletes mailpiece data, including inline addresses, after 90 days by
   default and keeps it at least 33 days for billing; API logs are kept 30
   days. There is no deletion API; a shorter period is by request to Lob.
   We send addresses inline, never through Lob's Addresses API (which is
   not deleted). So `delete_data` does not reach Lob: a residual copy
   lives up to 90 days there. The API reference for `delete_data` and the
   Lob processor row (decision C2) state this.

### Email (C1, C8)

Cloudflare Email Service, through a `send_email` binding
(`env.EMAIL.send({ from, to, subject, text, html })`). Checked
2026-12-21 at developers.cloudflare.com/email-service: Email Sending is
in beta; sending to unverified recipients needs the Workers Paid plan,
which the shared Cloudflare account already has (plan 0001 decision 1);
the sender domain must be onboarded (DNS records, plan B's runbook). The
contract is OnlyHuman's `src/email/email-contract.ts`: a capturing
provider locally and in tests, the Cloudflare provider in production,
with no network fallback. Every caller-triggered send takes a slot first,
from one of two separate budgets (as OnlyHuman's
`email_budget_<category>`), so unauthenticated signups cannot use up
paying accounts' signer email. Auth mail (sign up link, account exists
notice, password reset, email change) has its own global daily budget
and a per-connection limit (`RL_AUTH_EMAIL_IP`, 5 a minute, checked before any auth
send), so one source cannot spend the day's auth mail. Operator alerts
are never counted against any caller budget; their own cap is one per
code per hour. Signer email also takes a
per-account monthly share: 500 live, 20 test, so free test accounts
cannot drain the global budget. At a limit it refuses with a logged
code, and Rafael gets one alert at 80% of a global budget.

Emails sent: sign up link, account exists notice, password reset, email
change (to both addresses), and the signer email (C8).

**Operator alerts** (C1). C1 builds `src/ops-alerts/`, the one alert
sender for both plans, over the email module:
`sendOperatorAlert(code, ids)` sends to `OPERATOR_ALERT_EMAIL`, at most
one email per code per hour (KV key in `OPS_ALERTS`), body holding codes,
counts and IDs only. Plan B only calls it. Stripe sends card receipts.
Each body is copy keys (rule 32). Every interpolated value is
HTML-escaped; the only link in any email is our own (the signer link or
an auth link); the caller's business name and support contact are plain
text, never links.

**Signer email** (C8). For an account with `email_delivery`, a
`delivery: "email"` create sends one email after commit (the
`email_delivery` feature is set only by plan B's B5 admin path,
`pnpm admin --production`, for enterprise
accounts as plan 0001 says; there is no self-serve path) with the signer
link and the caller's support contact. In live mode it goes to
`signer.email`. In test mode it goes only to the account user's verified
email, subject prefixed `[TEST]`, with a line naming the signer address
it would have gone to; the signer address never receives anything.
`signer_url` is in the body only, never the subject.

### Carry-forwards from plan A

- **Test signer page login gate: retired.** Plan A asked plan C to
  restore "an unauthenticated browser gets 404 on a test-mode signer
  page" or record its retirement. Retired: the dashboard cookie is
  `SameSite=Strict`, so a signer link opened from the caller's own app
  never carries it, and the gate would break the common test flow of
  clicking `signer_url`. Decision A4's controls (watermark on every page,
  24-hour links, registered origins, 50 test requests a day) stay. A
  separate `SameSite=Lax` gate cookie was rejected: developers commonly
  open a test signer link on a phone or another browser, where no cookie
  exists. C8 records this under Deviations; it takes effect only with
  Rafael's confirmation of A4, which plan B lists as B5 before any test
  document is reachable on the internet.
- **Signer email with test-only routing:** C8 above.
- **Static IP relay host:** not chosen; see decision C5.

### Close and export (C12)

Plan C owns close; plan B's work starts only once the account reaches
`closed`. The dashboard's close flow offers a fresh export, lists any
pending release of an original (a tracked return must be requested and
confirmed before close; plan B offers none after it), and requires
step-up. The export (requests as JSON without plain-text personal data,
as GET returns them; the ledger CSV; events) is built on the files
Worker and streamed to R2 in parts through an R2 multipart upload, each
part at most 5 MB from one bounded page of rows, so no Worker holds the
whole file; it is capped at 1 GB and refuses with `export_too_large`
above it. The object is served by a 5-minute signed link, as other files
are, and deleted 1 day after creation by plan B's deadlines Worker on
the daily marker its creation puts. A failed export is retried once;
if the retry fails too, close records `AUDIT_ACCOUNT_EXPORT_FAILED`
(`export_failed`) and proceeds, so an export can never block erasure.

Close is a resumable state machine on `accounts.close_state` (`closing`,
`closed`):

1. One transaction, holding the account's `account_balances` rows for
   update: set `closing`, revoke every key and session, enqueue a
   `close_account` task on `pfp-tasks`. From here identity resolves to
   nothing for the account, so a create racing close either committed
   before this transaction or is refused.
2. The task, idempotent and safe to rerun: cancel every cancelable open
   request with `account_closed` (plan 0004 keeps the creation fee).
   Close does **not** wait for requests in flight (a letter at
   `printing`, paper at `received`, `checking` or `attesting`): their
   refundable lines settle or refund normally later, and any later
   credit to the closed account enqueues the refund through
   `ledger_append` (C5). A frozen account's in-flight paper is resolved
   by plan B's frozen-account rules (lost-dispute and suspension destroy
   paths), not by close. Then for each mode with positive `available`,
   refund to card against paid top-ups newest first, skipping any with
   an open or lost dispute. Each refund calls Stripe first, with
   idempotency key `close:<top_up_id>`; on success it writes
   `refund_to_card` (and `refund_fee` if decision C8 holds), keyed by
   Stripe's refund ID, so a rerun after a crash gets the same refund
   back and writes nothing twice. A 408, 409, 429, 5xx or timeout
   retries the task. A refund Stripe refuses at once (any other 4xx, such
   as a top-up past the refund window) writes no `refund_to_card`; the
   amount is written as `refund_owed` and, in live mode only, an admin
   task for plan B's admin and an operator alert (a test-mode remainder
   is written as `refund_owed` alone). Money that no refundable top-up
   covers is written the same way.
3. When no positive `available` remains, one transaction sets `closed`
   and `closed_at` and puts `putDeadlineMarker` for now (plan B's data
   deletion), for 30 days later (plan B deletes the user and profile,
   below) and for `closed_at` plus 7 years (the ledger, top-ups,
   acceptances, `account_freezes` and the account row, consistent with
   plan B's self-renewing markers), and emails the user. Requests still
   in flight do not hold it. Because every remainder becomes
   `refund_owed`, close never stays in `closing` for money or work.

Money that lands later, from any source, enqueues the task again through
`ledger_append` (C5), and the task refunds it; on an account already
`closed` the task runs only the refund step (no second markers or
email). A refund that fails
later comes back through `charge.refund.updated` (C6) as `refund_owed`.
A routine close does not dead-letter: it waits on nothing but Stripe.
A `close_account` task that dead-letters anyway (Stripe unreachable
through every retry) alerts Rafael, who re-drives it from
`pfp-tasks-dlq`; any late money enqueue re-drives it too.

After close, plan B's deadlines Worker owns every delete (see Shared
touch points): request data on the `now` marker; 30 days after close,
the `account_users` row (email, password hash, MFA secret, recovery
codes) and the profile columns (website, use case, support contact).
The business name, legal acceptances, ledger, top-ups, audit and custody
stay 7 years as the ledger and tax record. Until that delete, a signup
with the closed account's email gets the `EMAIL_ACCOUNT_EXISTS` notice
and sign in refuses; after it, the email can sign up as new.

### Dashboard (C9, C10, C11)

React SPA in `src/web/` (rules 26 to 32), built by Vite from a new
`dashboard.html` entry into the api Worker's assets, served at `/` on the
app origin (the signer page keeps `/signer`). Brand from
[logo.jpg](../0001-paperfulpost/logo.jpg): navy and green tokens and the
script wordmark added to `src/ui/tokens.css`; the logo is served as a
static asset. All browser calls go through `src/web/api-client.ts`.
CSP: `script-src 'self'`; the Turnstile host is allowed only on the auth
Worker's own pages (C2); Checkout by redirect, so no Stripe script. A
test/live switch sets the path segment; live screens show the go-live
checklist until live is unlocked.

Screens (the auth pages are C2's): overview with
the three balance numbers; API keys (create, name, reveal once, revoke,
per mode); webhook endpoints (add, edit, rotate secret with 24 hours where
both secrets sign, recent deliveries, resend); requests (list with
filters, detail with price lines and states, postal tracking, scans by
short-lived link, custody timeline); events with resend; balance (top-up,
low balance threshold, ledger with CSV download); settings (profile,
embed origins per mode, support contact, MFA, legal acceptances, close).
Release confirmation is plan B's operation; C11 adds its screen, with
the step-up above (password, or TOTP when MFA is on), behind a feature
check so it appears when plan B lands. Plan B's
`confirmOriginalRelease` itself calls `require_step_up('10 minutes')`,
so the rule holds in the function, not only in the screen.

Dashboard and email copy are drafted as real text, not placeholders, so
Rafael can approve it in one pass with plan B's copy approval record.

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| C0 | Schema and money core: every table below with RLS, grants and generators; `ledger_append` with row lock and append-only trigger; `account_balances`; `account_freezes`; close state; `spend_counter_take`; `platform_settings` limit columns; `pfp-tasks` task rows in the outbox; glossary entry; scenario update; concurrency test for overspend | Opus | Append-only grants, RLS per account and mode, and the balance lock are easy to get subtly wrong and every other unit builds on them | 240k |
| C1 | Email: `src/email/` from OnlyHuman, Cloudflare `send_email` provider, capturing provider and local mailbox, separate auth and signer budgets with per-account monthly shares, escaping; `src/ops-alerts/` operator alert sender | Sonnet | A copy of a working module behind an existing contract shape | 90k |
| C2 | Auth Worker: `src/auth/`, `main` and the local block in the `workers/auth/wrangler.jsonc` plan B's B10a created (no `env.production` edit), auth pages, `pfp_auth` role, signup by sealed email link with the password set at completion and no enumeration, sessions with idle expiry and rotation, sign in, reset, change email and password, step-up (`step_up_at`, `require_step_up`), TOTP MFA with replay and failure caps, recovery codes, Turnstile, CSRF, rate limits, crypto additions, `ACCOUNT_SECRET_KEK` in the vault | Opus | Authentication and credential storage (model-tiers.md) | 420k |
| C3 | Session identity: `AuthenticatedPrincipal`, `authenticate-session.ts`, identity helper changes with the MFA condition, `account_user` and `staff` actors in `app_audit` and `custody_append`, `runAccountTransaction` for both kinds, `src/dashboard-api/` shell with CSRF and rate limit, routes over existing operations, webhook secret rotation with overlap, deliveries list | Opus | Changes how every RLS policy derives identity; a slip leaks across accounts | 280k |
| C4 | Go-live gate and freeze: `src/legal/`, acceptances, business profile, `app_live_ready` enforced on live inserts, `authenticateAPIKey` live path, `account_freeze`, `account_unfreeze` (one row per dispute, a lost row never cleared), `app_account_frozen` and its enforcement points | Opus | Permission logic deciding who may spend real money | 170k |
| C5 | Charging: price lines (attestation, hold, release, outbound), charge at create through `ledger_append`, ledger writes beside settle and refund, live balance check, `GET /v1/balance` from the cache, `balance.low`, ledger CSV, invariant property test | Opus | Money and concurrency | 200k |
| C6 | Stripe: payments contract, `top_ups`, Checkout, `/webhooks/stripe/{mode}` under `pfp_provider`, expiry, disputes (live: freeze per dispute on open, lost with marker; test: ledger only), entries from funds withdrawn and reinstated, inquiries, failed refunds as `refund_owed` (admin task and alert in live only), refund to card function, fake checkout for local and CI | Opus | Payment webhooks: forged or replayed events credit money | 220k |
| C7 | Lob client: provider, letter build and page limit, `verifyAddress` with the balance pre-check, counters, Lob event mapping table, `outbound_events` | Sonnet | One vendor API behind an existing contract and test mode; charges and counters are C0's and C5's functions | 150k |
| C7b | Letter task and Lob webhook: `pfp-tasks` consumer for `send_letter`, outcome handling and `lob_failure` refund, `/webhooks/lob/{mode}` signature check | Opus | A new signature scheme and the rules that refund money (model-tiers.md: first instance, money) | 150k |
| C8 | Signer email with test-only routing; retire the test signer login gate (Deviations) | Opus | Test mode must not become an email relay to strangers | 90k |
| C9 | SPA shell, brand tokens, typed client | Sonnet | Follows OnlyHuman's shell | 140k |
| C10 | Dashboard: keys, webhook endpoints, requests, events | Sonnet | Pages over C3's routes | 180k |
| C11 | Dashboard: balance and top-up, ledger CSV, settings, go-live checklist, MFA, close flow, release confirm screen | Sonnet | Pages over C4, C5, C6 and C12 functions | 180k |
| C12 | Close and export: export streamed to R2 in parts with a size cap and `export_failed` fallback, close state machine and `close_account` task that does not wait for in-flight requests, refunds to card and `refund_owed` (admin task and alert in live only), revocation, pending-release check, deadline markers (now, 30 days, 7 years) | Opus | Irreversible account action moving money back to cards | 220k |
| C13 | `@critical` Playwright path and local wiring: `setup-local.ts` secrets, local wrangler bindings and queue (local blocks only; plan B's B10a owns every `env.production` block and deploy-order row), seed, local-block checks in `worker-config.test.ts` | Sonnet | Test and config following existing patterns | 130k |
| R | ASR rounds (4, as plan A took, about 100k each) | Opus | Auth, payments, personal data and external data flows | 400k |
| V | Author revisions across ASR rounds | Opus | Same | 160k |
| W | Verification, 30 rounds of about 50k (plan A took 36 for fewer money paths; C's units are smaller and each has its own round) | Opus | Same triggers | 1,500k |
| | **Total** | | | **4.92M** |

Plan 0001 allotted these units 0.66M (9a 150k, 9b 150k, 10 230k, 11
130k). Plan C is far over that, for the same reasons plan A was: the
identity change (C3), copying and adapting a whole auth Worker, close and
export, and review counts based on plan A's record (4 ASR rounds; 36
verification rounds against 8 estimated). It is recorded here for the
retrospective.

**Can start immediately:** C0, C1, C7 (letter build and the Lob client
need no new table; counters and `outbound_events` join after C0), C9
(shell and brand). **After C0:** C2, C3, C4, C5, C6, C7b, C8 (also after
C1). **After C3:** C10, C11, C12. **Last:** C13. Merge order where
files overlap: C0, C3, then the rest.

## Data model changes

One migration per unit that adds tables, each with a down file, numbered
after plan A's last migration in `drizzle/`. Generators in the same
commit (`docs/process/generators.md`); `scenario-developer-account` gains
a user, a session, accepted documents, a paid top-up and ledger entries.

| Table or field | Key fields | Generator | Unit |
|---|---|---|---|
| `account_users` | `id` (`usr_`), `account_id` (not null, unique: one user per account; created at sign up completion), `email` (unique, lower-cased), `email_verified_at`, `password_hash`, `mfa_secret_sealed`, `mfa_key_version`, `mfa_enabled_at`, `mfa_last_step`, `recovery_code_hmacs`, `created_at` | `src/auth/generate-account-user.ts` | C0 |
| `account_sessions` | `id`, `user_id`, `account_id`, `token_hmac` (unique), `created_at`, `expires_at`, `idle_expires_at`, `mfa_verified_at`, `step_up_at`, `second_factor_failures`, `revoked_at` | `src/auth/generate-account-session.ts` | C0 |
| `auth_email_tokens` | `id`, `purpose` (`reset`, `change_email`; sign up uses the sealed link, no row), `token_hmac`, `user_id` or `pending_email_sealed`, `expires_at`, `used_at` | `src/auth/generate-auth-email-token.ts` | C0 |
| `legal_documents` | `id`, `kind`, `version`, `content_sha256`, `url`, `effective_at` | `src/legal/generate-legal-document.ts` | C0 |
| `legal_acceptances` | `account_id`, `user_id`, `document_id`, `accepted_at` | `src/legal/generate-legal-acceptance.ts` | C0 |
| `accounts` new columns | `website`, `use_case`, `close_state` (`closing`, `closed`; null while open), `closing_at` | `generate-account.ts` updated | C0 |
| `account_freezes` | `account_id`, `reason` (`dispute`, `staff_suspension`), `dispute_id` (Stripe dispute ID, unique; null for `staff_suspension`), `set_at`, `set_by`, `lost_at` (dispute lost; plan B reads it), `cleared_at`; one row per dispute, at most one open `staff_suspension` row per account; live mode only | `src/accounts/generate-account-freeze.ts` | C0 |
| `ledger_entries` | `id` (`le_`), `account_id`, `mode`, `kind`, `cents` (signed), `request_id`, `top_up_id`, `provider_object_id` (per kind, see Ledger), `reason`, `created_at`; unique (`kind`, `provider_object_id`) | `src/billing/generate-ledger-entry.ts` | C0 |
| `account_balances` | `account_id`, `mode`, `available_cents`, `updated_at` | with accounts | C0 |
| `top_ups` | `id` (`tu_`), `account_id`, `mode`, `amount_cents`, `checkout_session_id` (unique), `payment_intent_id`, `status` (`pending`, `paid`, `expired`), `dispute_status` (null, `open`, `won`, `warning_closed`, `lost`), `refunded_cents`, `created_at`, `paid_at`; refunds keyed by Stripe refund ID in `ledger_entries` | `src/payments/generate-top-up.ts` | C0 |
| `provider_events` | `provider` (`stripe`, `lob`), `event_id`, `type`, `received_at`; primary key (`provider`, `event_id`); kept 90 days | `src/payments/generate-provider-event.ts` | C0 |
| `spend_counters` | `counter`, `account_id` (`'*'` for global), `period_start`, `used`; primary key on all but `used` | `src/billing/generate-spend-counter.ts` | C0 |
| `outbound_events` | `request_id`, `account_id`, `mode`, `lob_event_id` (unique), `type`, `occurred_at` | `src/mail/generate-outbound-event.ts` | C0 |
| `webhook_endpoints` new columns | `previous_secret_wrapped`, `previous_key_version`, `previous_secret_expires_at` | `generate-webhook-endpoint.ts` updated | C0 |
| `platform_settings` new columns | `letters_monthly_global`, `letters_monthly_account`, `letters_alert_at`, `verifications_monthly_global`, `verifications_monthly_account`, `auth_emails_daily_global`, `signer_emails_daily_global`, `signer_emails_monthly_account_live`, `signer_emails_monthly_account_test`, `top_up_minimum_cents`, `top_up_maximum_cents`, `refund_fee_deducted` (decision C8) | `generate-platform-settings.ts` updated | C0 |
| `price_list` rows | `attestation`, `hold`, `release`, `outbound_letter`, `outbound_page`, `return_envelope` (test values in seeds; production rows by migration after decision C1) | `generate-price-line.ts` updated | C5 |

Roles: `pfp_auth` (auth Worker) and `pfp_provider` (Stripe and Lob
webhooks), each with a login, in `src/database/create-roles.sql`,
`create-local-roles.sql`, `bound-login-sessions.sql` and
`function-grants.json`. Rollback: each down file drops what its up file
adds; nothing existing changes type. The `requests.mail_tracking_id`
column is reused for Lob's letter ID, so plan 0001's `outbound_letters`
table is not built (the signer address is already sealed on the request;
tracking is in `outbound_events`). Recorded under Deviations.

Plan B's deadlines Worker deletes the short-window rows; plan C has no
delete job. Each writer puts the daily marker for its row's deletion
day (named, as plan B's markers are, for the end of that day: the
midnight after it) through plan B's `putDeadlineMarker`, in the writing transaction
(read first and memoized per isolate, so usually no KV write): session
create (`expires_at` plus 7 days), email token create (`expires_at`
plus 1 day), `provider_events` insert (90 days), export object (1
day). Close completion puts `closed_at` plus 7 years (C12); 7-year rows
otherwise need no call-site marker, since plan B's pass renews each
retention class's next marker itself. C0 adds an **account user** entry to `docs/glossary.md`
(the one person who signs in to an account's dashboard; identifiers use
`account_user`; not `member` or `owner`).

## Tests

All vitest integration tests on the PGlite and concurrency databases
unless marked; Stripe, Lob, Turnstile and Email Service are faked at the
`fetch` or binding boundary only.

- A session for account A cannot read or write any row of account B, on
  every `account_id` table (extends `cross-account-access.test.ts`).
  Alarms on the new identity path leaking.
- A transaction with both a key and a session resolves to no identity;
  a revoked, expired or idle session resolves to none; live
  mode through a session resolves to none while live mode is off. Alarms
  on identity confusion.
- A password-only session for a user with MFA resolves to no identity and
  gets 401 on a dashboard route. Alarms on MFA bypass.
- A dashboard cancel appends custody with an `account_user:` actor; a
  live key issued from the dashboard audits the user. Alarms on
  unattributed actions.
- Dashboard and `/auth/*` POSTs without the app Origin are refused.
  Alarms on CSRF and login CSRF.
- Signup without a passing Turnstile token is refused; the sixth signup a
  minute from one connection is rate limited. Alarms on bot signups.
- Sign in with MFA enabled needs a valid TOTP or an unused recovery code;
  a used recovery code or TOTP code fails the second time. Alarms on MFA
  bypass.
- Password change and completed reset revoke every session; an email
  change without a fresh step-up is refused. Alarms on takeover
  surviving recovery.
- Signup and reset answer identically for a registered and an unknown
  email. Alarms on account enumeration.
- An attacker submits sign up for a victim's email; no row is written;
  the victim completes their own link with their password; only the
  victim's password signs in. Alarms on account pre-hijacking.
- A step-up action 11 minutes after `step_up_at` refuses with
  `ERR_STEP_UP_REQUIRED`; re-entering the password (or TOTP with MFA)
  allows it. Wrong step-up passwords bump the sign in failure counter,
  and the 21st in an hour refuses even with the right password; the
  fifth wrong step-up TOTP revokes the session. Alarms on stale sessions
  making sensitive changes and on password guessing through step-up.
- `pfp_app` cannot select `password_hash` or `mfa_secret_sealed` (catalog
  test). Alarms on credential exposure.
- Signup completion records terms, AUP and DPA acceptance together and
  refuses with `terms_unavailable` while any kind has no effective row.
  Live key creation fails until terms, DPA, AUP, profile and a paid live
  top-up are all present, and succeeds after. An account with a live
  top-up but no DPA acceptance cannot create a live request or webhook
  endpoint through a session or a key; a newer DPA version blocks new
  live requests, keys and endpoints until accepted. With that newer DPA
  in effect, the account can still revoke a live key, cancel and
  `delete_data` a live request and close, and a Lob webhook, a settle and
  a deadlines expiry still move its live requests. Alarms on the go-live
  gate and on it blocking erasure, revocation or system transitions.
- A frozen account refuses create, charge and key issue through both a
  key and a session; its GET, `delete_data` and export work; clearing
  the dispute freeze leaves a staff freeze in place. Alarms on disputes
  not stopping spend and on frozen accounts blocking erasure.
- Two concurrent live creates whose total exceeds `available`: exactly one
  succeeds (concurrency suite). Alarms on overspend.
- `ledger_entries` refuses update and delete from every role (catalog).
  Alarms on ledger edits.
- Property test of the balance invariant over random sequences. Alarms on
  money appearing or vanishing.
- Settle and refund through the existing transitions write matching
  ledger entries; a `lob_failure` cancel returns the whole total to
  `available`. Alarms on charge state and ledger drifting apart.
- `balance.low` fires once when `available` crosses below the threshold,
  not on each later charge. Alarms on webhook floods.
- Same Stripe event twice credits once; bad signature, wrong mode,
  currency or amount mismatch credits nothing. Alarms on forged or
  replayed payments.
- A test top-up then a live top-up both complete. Alarms on mode mixups
  at Stripe.
- A dispute freezes on `created` with no entry; `funds_withdrawn` writes
  `dispute` and `dispute_fee` once even if delivered twice or before
  `created`; `funds_reinstated` writes `dispute_reversal`; a won dispute
  unfreezes; an inquiry that closes `warning_closed` leaves the balance
  unchanged and the account unfrozen; a lost dispute keeps the entry and the freeze, sets
  `lost_at` and puts a marker 30 days out. Alarms on chargebacks without
  a freeze and on lost disputes never reaching the destroy path.
- Dispute A is lost, then dispute B on another top-up is created and
  closes `won` (and, separately, `warning_closed`): the account stays
  frozen, A's row keeps `lost_at`, and `account_unfreeze` for A refuses.
  Two open disputes: the first won leaves the account frozen until the
  second closes. Alarms on a later dispute lifting a lost one's freeze.
- A test-mode dispute created and lost writes test-mode entries and
  `dispute_status` only: no freeze row, no `lost_at`, no marker, no
  admin task, no alert, and live creates keep working; a failed
  test-mode refund writes `refund_owed` with no admin task or alert.
  Alarms on Stripe test cards freezing live mode or reaching plan B's
  destroy path.
- `pfp_staff` cannot execute `account_freeze` or `account_unfreeze`
  (catalog). Alarms on any staff role clearing a dispute freeze.
- Lob webhook with a bad signature or stale timestamp is rejected; each
  mapped event moves the request as the table says; a repeat is ignored;
  `letter.mailed` after `letter.processed_for_delivery` leaves it
  `delivered`. A re-drive past 24 hours of a letter Lob accepted adopts
  it by metadata and posts nothing.
  Alarms on forged tracking.
- Lob 422 cancels with `lob_failure` and refunds the fee; 429, 5xx or a
  timeout after Lob accepted, then success, sends one letter with one
  idempotency key and no refund; a send task redelivered after a crash at
  `printing` completes it. Alarms on stuck, double or wrongly refunded
  letters.
- The letter body has `insert_blank_page`, `perforated_page` at the cover
  sheet, `return_envelope` only for that delivery, and no URL to our
  files. A 5-page `mail_with_return_envelope` refuses. Alarms on letters
  Lob prints wrong.
- The 451st live letter of a month and the 101st of one account refuse
  with `outbound_capacity` before any charge; email and verification
  counters likewise. An underfunded live create makes no verification
  call, and an account past its 120 verifications a month makes none,
  while its 100th live letter of a month still verifies; an
  exhausted auth email budget leaves signer email and operator alerts
  working; the sixth auth email a minute from one connection is refused;
  an account
  past its 20 test signer emails a month leaves other accounts' signer
  email working.
  Alarms on plan overrun and on budget exhaustion by strangers.
- A test `delivery: "email"` sends only to the account's own address,
  prefixed `[TEST]`; a live one goes to the signer. Alarms on test mode as
  an email relay.
- Close refuses every key and session first, cancels open requests with
  `account_closed`, refunds to card newest top-up first and records
  `refund_to_card`; rerunning the task after a crash makes no second
  refund; a top-up paid after close is refunded; a refund Stripe refuses
  with a 400 writes no `refund_to_card`, writes `refund_owed`, and the
  account still reaches `closed`; reaching `closed` puts the now,
  30-day and 7-year markers; an account with one request at `checking`
  (and, separately, a frozen account with one) reaches `closed` without
  waiting, and a later `lob_failure` refund on a closed account's letter
  is refunded to card by a new `close_account` task; a dispute open at
  close and won afterwards is refunded
  to card or becomes `refund_owed`; a close function called for an open
  account refuses. Concurrency: a create racing close either commits
  before it or is refused. Alarms on money kept, paid twice or misstated
  after close, and on closed accounts never deleted or stuck in
  `closing`.
- An export larger than one part is written to R2 in parts and no part
  exceeds 5 MB; an export past 1 GB refuses with `export_too_large`; an
  export that fails twice records `export_failed` and close still
  reaches `closed`. Alarms on export blocking erasure.
- Creating a session, an email token, a `provider_events` row or an
  export object calls `putDeadlineMarker` with the marker for the end of
  the row's deletion day. Alarms on short-window
  rows kept forever.
- Two operator alerts with one code in an hour send one email whose body
  holds only codes, counts and IDs. Alarms on alert floods and on
  personal data in alerts.
- Playwright `@critical` (C13): sign up, confirm by the local mailbox,
  copy the test key, create a request, top up in test with the fake
  checkout, see the three numbers change. It is the one path tying auth,
  dashboard and billing together, so it earns a critical slot.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Account user email | `confidential` | The user; auth Worker; plan B's admin | User | IDs only | Until 30 days after close (plan B's deadlines Worker, on plan C's marker) |
| Password hash, MFA secret, recovery code HMACs | `restricted` | `pfp_auth` only | User | Never | Until 30 days after close, as above |
| Session and email token HMACs | `restricted` | Identity functions; `pfp_auth` | Auth Worker | Never | Sessions 7 days after expiry; email tokens 1 day; deleted by plan B's deadlines Worker |
| Business name | `confidential` | The user; staff (plan B) | User | IDs only | 7 years, with the ledger |
| Website, use case, support contact | `confidential` | The user; staff (plan B) | User | IDs only | Until 30 days after close, as above |
| Legal acceptances | `internal` | The user; staff | User | Audit event | 7 years |
| Ledger entries, top-ups, balances | `confidential` | The account (both auth kinds); staff | Definer functions only | IDs only | 7 years |
| Stripe session, payment intent and refund IDs | `internal` | System | `pfp_provider`, C6 | IDs | With the ledger |
| Signer name, address and document sent to Lob | `confidential` | Lob | System | Never | Lob deletes mailpiece data after 90 days (minimum 33); not reached by `delete_data` (C7 item 8); ours unchanged (90 days) |
| Signer email for `email_delivery` | `confidential` | Email Service in transit | System | Never | Unchanged (90 days) |
| Lob tracking events | `confidential` | Owning account | `pfp_provider` | IDs | With the request |
| Provider event IDs | `internal` | System | `pfp_provider` | IDs | 90 days; deleted by plan B's deadlines Worker |

- **Authn.** New public routes: `/auth/*` (Turnstile and rate limits),
  `/webhooks/stripe/{mode}` and `/webhooks/lob/{mode}` (signature checked
  before any database call, rate limited by connection). Sessions need
  the second factor when MFA is on; sensitive changes need step-up. Everything else under
  `/dashboard/api/` needs a session. API keys unchanged, except that live
  keys can now resolve.
- **Authz.** RLS by account and mode for both kinds of caller; `pfp_auth`
  and `pfp_provider` reach rows only through definer functions scoped to
  one user, one top-up or one letter, except the close functions, which
  act on one whole account and refuse unless its `close_state` is
  `closing` or `closed` (catalog test).
- **Browser.** `__Host-` cookie, `SameSite=Strict`, CSRF Origin check on
  `/auth/*` and `/dashboard/api/`, CSP as above, frame options deny on the dashboard (the signer page keeps its
  own `frame-ancestors`).
- **SSRF.** No user URL is fetched; Stripe, Lob, Turnstile hosts are
  fixed constants.
- **Secrets.** Named under Bindings and secrets for plan B; none in the
  repo; local values from `pnpm setup:local`. Agents get no production
  secret.
- **Audit.** Signup, sign in, failed sign in, MFA change, password and
  email change, session revocation, live key issue, legal acceptance,
  freeze and unfreeze, top-up, dispute, refund to card, close: each an
  `audit_events` row through triggers or `app_audit`, with actor kind
  `account_user` for session actions.
- **Breach detection.** Provider webhook signature failures and
  counter limits are logged with codes and alert Rafael through plan B's
  `sendOperatorAlert` (C1) above a threshold per hour (codes and IDs only); Stripe and Lob dashboards show API key use.
- **Dependencies.** Two new, both added by C9 for the dashboard shell
  it copies from OnlyHuman, which pins the same majors: `react-router`
  (routing between the dashboard screens) and `@tanstack/react-query`
  (query state and refetching for the screens). Both run in the browser
  only and handle no secrets. Turnstile's script loads from Cloudflare at
  run time on auth pages only.

## Compliance impact

- **Section 1 and 3.** Classification per the table. Lawful basis for
  account data: contract. Signer data to Lob: processing on the caller's
  instruction under our DPA with the caller, accepted at signup, so it
covers test mode too.
- **Section 3, processors.** Any public deploy is real data, test mode
  included: real people sign up and upload real documents. So decision C2
  (Cloudflare including Email Service and Turnstile, Neon, Stripe, Lob
  rows in `docs/compliance/processors.md`) blocks all public traffic.
  Until then only local and CI runs with generated data. Plan B's B1 adds
  Email Service to its Cloudflare row.
- **Section 3, retention at Lob.** Up to 90 days at Lob, not reachable
  by `delete_data`; stated in the API reference and the Lob row.
- **Section 3, subject rights.** Account export and close in C12; signer
  rights unchanged.
- **Section 4.** No hiring decision is touched.
- **Section 5.** CC6: role and identity tests, audit rows. CC7: counters
  and alerts. CC8: this plan, ASR and verification. CC9: processor rows.
- **Section 6.** No LLM calls.
- **Legal flag, raised once.** Prepaid balances that never expire are
  stored value; refund duty, unclaimed property and money transmitter
  questions are counsel point 9 in plan 0001. This plan does not change
  the answer; it implements refunds to card on close, with the fee
  question as decision C8 linked to that point.

## Cost impact

- **Idle cost: $0.** Stripe, Lob Developer plan and Turnstile have no
  monthly fee. Email Service needs Workers Paid, which the account
  already has. New Hyperdrive configs and rate limit bindings cost nothing
  idle. No timer queries the database.
- **Marginal.** Stripe 2.9% plus $0.30 per top-up. Lob per letter on
  Developer: $1.066 first page, $0.101 per extra page and for the inserted
  address page, $0.04 return envelope, $0.06 perforation; $0.05 per address
  verification. Email per Cloudflare's published price for beyond the
  included volume, confirmed in C1. All prepaid by the caller except
  email and verification of creates that then fail, which the counters
  cap, and Stripe's fee on top-ups refunded at close (decision C8).
- **Fan-out per create:** at most 1 verification, 1 letter (queue
  retries reuse one idempotency key, so Lob prints at most one), 1 signer
  email, 1 `balance.low` event. Queues bill per operation, nothing idle.
- **Caps (defaults in `platform_settings`):** letters 450 a month global,
  alert at 400, 100 per account; verifications 1,000 a month global, 120
  a month per account; signer email 1,000 a day global, 500 a month per
  account live and 20 test; auth email 1,000 a day global, separate, and
`RL_AUTH_EMAIL_IP` per connection; operator alerts outside every budget.
  Alerts go through `sendOperatorAlert` (C1).

## Bindings and secrets for plan B

Plan B owns every `env.production` block and every deploy-order row,
these included: its B10a writes them on day 1 with `pending:` IDs that
provisioning (R7) fills, and its deploy puts the new `pfp-auth` Worker
before `pfp-api`, which binds it. Plan C edits only local blocks: C2
adds `main` and the local block to the `workers/auth/wrangler.jsonc`
B10a created, and C13 adds the local blocks for every other row,
including the alert bindings of `pfp-webhooks`, `pfp-deadlines` and
`pfp-staff` once those Workers exist. A local binding plan C adds that
is not in this table fails plan B's config test until plan B adds its
production half, so plan C updates this table in the same commit. Production deploys run from Rafael's machine
(`pnpm deploy:production`), not CI, because GitHub environment reviewers
need Enterprise on a private repository. The secrets below feed that
script; nothing in CI holds a Stripe or Lob live key. C13 adds their
local equivalents and local-block checks to `worker-config.test.ts`.

| Worker | Kind | Name | Value or note |
|---|---|---|---|
| `pfp-auth` | Worker | `workers/auth/wrangler.jsonc` | new; `workers_dev` off, no route, reached only by service binding |
| `pfp-auth` | Hyperdrive | `DB_AUTH` | login `pfp_auth_login` |
| `pfp-auth` | service | `VAULT` | `pfp-vault` |
| `pfp-auth` | send_email | `EMAIL` | sender `no-reply@paperfulpost.com` |
| `pfp-auth` | vars | `EMAIL_FROM`, `TURNSTILE_SITE_KEY`, `APP_ORIGIN`, `OPERATOR_ALERT_EMAIL` | |
| `pfp-auth` | secrets | `PASSWORD_PEPPER`, `SESSION_PEPPER`, `EMAIL_TOKEN_PEPPER`, `SIGNUP_LINK_KEY`, `API_KEY_PEPPER`, `TURNSTILE_SECRET_KEY` | |
| `pfp-auth` | KV | `DEADLINES`, `OPS_ALERTS` | plan B's `DEADLINES` namespace; `OPS_ALERTS` new (C1) |
| `pfp-auth` | rate limits | `RL_SIGN_UP_IP`, `RL_SIGN_IN_IP`, `RL_SIGN_IN_EMAIL`, `RL_RESET_IP`, `RL_EMAIL_LINK`, `RL_AUTH_EMAIL_IP` | `RL_SIGN_IN_*` also cover step-up |
| `pfp-api` | service | `AUTH` | `pfp-auth` |
| `pfp-api` | Hyperdrive | `DB_PROVIDER` | login `pfp_provider_login` |
| `pfp-api` | send_email | `EMAIL` | as above |
| `pfp-api` | queue producer and consumer | `TASKS` | `pfp-tasks`, `max_retries` 10, dead letter `pfp-tasks-dlq` |
| `pfp-api` | vars | `EMAIL_FROM`, `MAIL_FROM_ADDRESS` (PO box, JSON), `OPERATOR_ALERT_EMAIL` | |
| `pfp-api` | KV | `DEADLINES`, `OPS_ALERTS` | as above |
| `pfp-api` | secrets | `SESSION_PEPPER`, `STRIPE_SECRET_KEY_TEST`, `STRIPE_SECRET_KEY_LIVE`, `STRIPE_WEBHOOK_SECRET_TEST`, `STRIPE_WEBHOOK_SECRET_LIVE`, `LOB_API_KEY_TEST`, `LOB_API_KEY_LIVE`, `LOB_WEBHOOK_SECRET_TEST`, `LOB_WEBHOOK_SECRET_LIVE` | |
| `pfp-api` | rate limits | `RL_DASHBOARD_SESSION`, `RL_PROVIDER_WEBHOOK` | |
| `pfp-vault` | secret | `ACCOUNT_SECRET_KEK` | generated offline by Rafael, escrowed (decision 19) |
| `pfp-webhooks`, `pfp-deadlines` | send_email, KV, var | `EMAIL`, `OPS_ALERTS`, `OPERATOR_ALERT_EMAIL` | callers of C1's `sendOperatorAlert` |
| `pfp-staff` | send_email, KV, var | `EMAIL`, `OPS_ALERTS`, `OPERATOR_ALERT_EMAIL` | caller of `sendOperatorAlert` (admin-bind alert) |

Outside Workers, for the runbook: create the `pfp-tasks` queue and its
dead letter queue and the `OPS_ALERTS` KV namespace; onboard `paperfulpost.com` to Email Service (DNS
records); a Turnstile widget for `app.paperfulpost.com`; Stripe webhook
endpoints `https://app.paperfulpost.com/webhooks/stripe/test` and
`/live` with the event types in C6; Lob webhooks at
`/webhooks/lob/test` and `/live` with the letter events in C7 (one live
webhook, the Developer plan's limit); no refunds from the Stripe
dashboard; production `legal_documents` and `price_list` rows once
Rafael approves them; `live_mode_enabled` flipped last.

## Shared touch points with plan B

| Touch point | Plan C provides | Plan B uses or provides |
|---|---|---|
| `workers/*/wrangler.jsonc`, `scripts/setup-local.ts`, `scripts/deploy-order.json` | Local blocks only: C2 adds `main` and the local block to the `workers/auth/wrangler.jsonc` that B10a created, C13 the other local bindings and secrets. Plan C never edits an `env.production` block or a deploy-order row | Plan B owns every `env.production` block and deploy-order row, `pfp-auth` and plan C's bindings included, written in B10a with `pending:` IDs that provisioning (R7) fills; its config test accepts the `pending:` form until then and fails a local binding missing from production; runbook |
| `src/database/create-roles.sql`, `function-grants.json`, `bound-login-sessions.sql` | `pfp_auth`, `pfp_provider` | Staff roles. Both append; merge conflicts are expected and mechanical |
| `src/database/identity-helpers.sql`, `src/custody/custody-functions.sql` | Session identity; `app_audit` and `custody_append` gain actor kinds `account_user` and `staff` in one edit; `app_current_staff_id()` defined once, as a stub returning null (C3) | B1 replaces the stub's body in place (no second definition) and adds its staff helpers in its own SQL; does not edit `app_audit` or `custody_append`; C3 lands first |
| Freeze (one mechanism, plan C owns) | `account_freezes` with one row per live dispute (`dispute_id`) and `lost_at`, a lost row never cleared by another dispute, no freeze from test mode, SECURITY DEFINER `account_freeze` and `account_unfreeze` (not granted to `pfp_staff`), `app_account_frozen`, enforcement on key and session paths, code `account_frozen` (C4) | Admin-only definer wrappers `staff_suspend_account` and `staff_unsuspend_account` call them with `staff_suspension`; no `suspended_at` columns or `account_suspended` code; the staff-work rule for frozen accounts |
| `putDeadlineMarker` (plan B's B8) | Calls it: close completion (now, 30 days for user and profile, and `closed_at` plus 7 years), live lost dispute (30 days), and on write for sessions, email tokens, `provider_events` and export objects (the end of their deletion day) | Deadlines Worker owns every retention delete: closed-account request data (each in-flight request after its outcome), user and profile 30 days after close, 7-year rows on its self-renewing markers, the lost-dispute destroy path, plan C's short-window rows and export objects |
| Charges | `chargeAccount`, prices and lines (`attestation`, `hold`, `release`) in `billing-contract.ts` (C5) | Settle events `attestation_done`, `hold_filed`, `release_accepted`; ledger `adjustment` from B5's `pnpm admin --production` |
| Close (plan C owns) | Revoke keys and sessions first, cancel cancelable requests without waiting for in-flight ones, refund to card, `refund_owed` with an admin task (live) for refused or failed refunds, resumable state to `closed`, markers (now, 30 days, 7 years), streamed export that cannot block close, pending releases listed before close (C12) | B9: only data deletion, originals and purge once `close_state = closed`; no `closeAccount` cancel or refund, no `refundBalanceToCard` call; admin list of `refund_owed` tasks |
| `src/ui/`, `src/ui/tokens.css` | Brand tokens (C9) | Staff console primitives; both append |
| `src/copy/copy-drafts.json` | Dashboard, auth and email keys | Copy approval record at first deploy |
| `src/errors/errors-shared.ts`, `src/audit/audit-shared.ts`, `src/events/events-shared.ts` | New codes, actions, `balance.low` | Their own; append only |
| Release of originals | Confirm screen with step-up prompt (C11); `account_sessions.step_up_at` and `require_step_up(interval)` (C2) | `confirmOriginalRelease` calls `require_step_up('10 minutes')` (password, or TOTP when MFA is on); MFA enrollment not required (decision 11) |
| Processors | Decision C2 lists Email Service | B1 adds Email Service to its Cloudflare row |
| Operator alerts | Builds `src/ops-alerts/` `sendOperatorAlert` over `src/email/` (C1) | Calls it only |
| Production deploy | Bindings and secrets list above | `pnpm deploy:production` from Rafael's machine; no production secret in CI |
| `email_delivery` and `traceability` features | Signer email (C8) | B5's `pnpm admin --production` sets them per account |
| `src/mail/mail-contract.ts` | `verifyAddress` with Lob (C7) | Release calls it |

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| C1 | Production prices (plan 0001 decision 12, after plan 0004): pages, minimum, creation fee, unbranded, attestation, hold, outbound letter, extra page, return envelope | blocking (prices are Rafael's) | Keep $0.50 a page, $2.00 minimum, 5 cent fee, $1.00 unbranded. Add: attestation $3.00; hold $5.00 per year; outbound letter $2.50 (covers Lob's $1.066, address page $0.101, perforation $0.06, and Stripe's share); extra page $0.20; return envelope $0.50 | Margins over Lob and Stripe at low volume; higher prices reduce early use | Live mode (production `price_list` rows); no build unit |
| C2 | Approve the processor rows in `docs/compliance/processors.md` for Cloudflare (Workers, Email Service, Turnstile and the rest of plan B's B1 list), Neon (B1), Stripe and Lob, each DPA and SOC 2 report on file. Lob's row states its 90 day retention, which `delete_data` does not reach | blocking: any public traffic, test mode included (checklist section 3) | Approve | Same vendors as OnlyHuman for Cloudflare and Neon; Stripe sees payers' names, emails and cards; Lob sees signer names, addresses and documents | Public launch only; building, local and CI runs proceed |
| C3 | Top-up amounts: $25, $100, $500, custom from $25 to $2,000 | default-proceeds | As stated | $25 keeps Stripe's $0.30 under 1.5% of the top-up; the cap limits dispute exposure per payment | none |
| C4 | Stripe and Lob accounts in the business's name, Lob on the Developer plan (plan 0001 decisions 7 and 12) | blocking (outward accounts) | Yes | No monthly fee for either | Live top-ups and live mailed requests; C6 and C7 build on fakes and test keys meanwhile |
| C5 | Static IP webhooks: not offered at launch; `static_ip` stays unsettable; the relay host is chosen when the first account asks | default-proceeds | As stated | No idle cost and no new processor now; an account that needs fixed IPs must wait | none |
| C6 | Stripe Tax off at launch (plan 0001 decision 13) | default-proceeds | Off until an accountant says otherwise | Possible back taxes in states where the service is taxable | none |
| C7 | Freeze scope: a frozen account (dispute or staff suspension) refuses new requests, charges, key issue and top-ups in both modes; reads, `delete_data`, cancel, endpoints, export and close stay open | default-proceeds | As stated | Plan 0001 froze live only; refusing test too keeps one rule and stops a suspended account using test mode as a relay | none |
| C8 | Refund to card on close (counsel point 9): refund `available` minus Stripe's fee not returned on each refunded top-up (`refund_fee`), versus a full refund | blocking for live close; C12 builds both behind `refund_fee_deducted` | Deduct the fee | Deducting stops close-and-refund cycles costing about $58 per $2,000 top-up and card testers getting refunds; a full refund is friendlier and may be what counsel requires | Live close only |

Parent decisions still open that gate live mode, not this build: 4 (PO
box), 9 (counsel packet), 10 (domain), 14 (processor rows, now C2), 19
(key escrow, now including `ACCOUNT_SECRET_KEK`), 20 (DPIA).

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | CHANGES REQUIRED (2 blockers, 12 majors, 9 minors) |
| 2 | [asr-02.md](asr-02.md) | CHANGES REQUIRED (1 blocker, 6 majors, 3 minors) |
| 3 | [asr-03.md](asr-03.md) | CHANGES REQUIRED (1 blocker, 5 majors, 5 minors) |
| 4 | [asr-04.md](asr-04.md) | CHANGES REQUIRED (3 majors, 3 minors) |

Round 1, all findings fixed in the plan:

| ID | Where fixed |
|---|---|
| R1-1 | Identity (C3): MFA condition on `mfa_verified_at`; test |
| R1-2 | Timeline, Compliance impact, decision C2: processor rows block all public traffic; B1 adds Email Service |
| R1-3 | Auth (C2): step-up list, reset revokes, old email notified, last step, failure cap, rotation, idle expiry; tests |
| R1-4 | Identity (C3): `account_user` actor in `app_audit` and `custody_append`; tests |
| R1-5, R1-6, R1-18 | Going live and freezing (C4): one `account_freezes` mechanism with independent reasons, enforced in the database for both paths; erasure and export stay open; decision C7; touch points agreed with plan B |
| R1-7 | Close and export (C12): revoke first, resumable state and job, late money, failed refunds (C6); concurrency test |
| R1-8 | Lob (C7): `pfp-jobs` queue, one idempotency key, retry 408, 409, 429, 5xx and timeouts, cancel only on a definitive 4xx, dead letter alerts without refund; canceled requests take custody only |
| R1-9 | Stripe (C6): no Stripe customer object; test then live top-up test |
| R1-10 | Lob (C7) and Email: balance pre-check before verification, letter slot in the create transaction, separate auth email budget; tests |
| R1-11 | Decision C8, linked to counsel point 9 |
| R1-12 | Auth (C2): user row first with null `account_id`, same response for known emails, `terms_unavailable`; test |
| R1-13 | `AuthenticatedPrincipal`, `AccountScope.principal`, no Stripe customer field; glossary entry for account user (C0) |
| R1-14 | Lob item 8, Security table, decision C2: Lob's 90 day retention cited, residual stated |
| R1-15 | Auth pages rendered by the auth Worker; SPA CSP has no Turnstile |
| R1-16 | `checkCSRF` on `/auth/*`; test |
| R1-17 | Stripe (C6): expiry, currency, per-mode URLs, out-of-band refunds alert and are barred in the runbook |
| R1-19 | Carry-forwards: gated on B5; Lax cookie rejection reason |
| R1-20 | Data model: deletes on write |
| R1-21 | Work units: R 4 rounds, W 30 rounds |
| R1-22 | C7b on Opus |
| R1-23 | Email: escaping, one link, support contact as plain text |

Round 2, all findings fixed in the plan, with plan B applying the mirror
side of R2-1, R2-5, R2-6 and R2-8:

| ID | Where fixed |
|---|---|
| R2-1 | C12 step 3 puts `putDeadlineMarker` (now and 30 days) when close completes; C6 handles `charge.dispute.closed` lost (entry stays, freeze stays with `lost_at`, 30 day marker); plan B's deadlines Worker owns every retention delete, plan C writers put daily markers for sessions, email tokens and `provider_events`; plan C's own deletes removed; touch points; tests |
| R2-2 | Auth (C2): OnlyHuman's sealed-link signup; password set only at completion; no unverified row; pre-hijack test |
| R2-3 | Going live (C4): `app_live_ready` enforced in the database on every live write through keys and sessions; test |
| R2-4 | Close (C12): Stripe called first, `refund_to_card` only on success; refused or failed refunds become `refund_owed` with an admin task; disputed top-ups skipped; close always reaches `closed`; test |
| R2-5 | Email: C1 builds `src/ops-alerts/` `sendOperatorAlert`; plan B only calls it; bindings; test |
| R2-6 | Close (C12) and Security table: plan B deletes the user row and profile columns 30 days after close on plan C's marker; business name and ledger kept 7 years; re-signup rule stated |
| R2-7 | Lob (C7) and Email: verification share 50 a month per account; signer email 500 a month live and 20 test per account; `email_delivery` set only by admin; tests |
| R2-8 | Auth (C2): `step_up_at` and `require_step_up(interval)`; plan B calls it with 10 minutes (password, or TOTP when MFA is on; MFA stays optional, decision 11); C11 step-up prompt |
| R2-9 | Close (C12): a dead-lettered `close_account` alerts and is re-driven from `pfp-tasks-dlq` or by late money |
| R2-10 | Queue renamed `pfp-tasks`, binding `TASKS`, "task" in all identifiers (`job` is in `id-denylist`) |

Also from plan B's round 2: freeze functions are not granted to
`pfp_staff` (plan B's R2-3); C3 adds the `staff` actor kind beside
`account_user` (plan B's R2-5); production deploys run from Rafael's
machine (plan B's R2-1).

Round 3, all findings fixed in the plan (R3-6 partly; see Rebuttals):

| ID | Where fixed |
|---|---|
| R3-1 | Going live (C4): the readiness trigger is `before insert` only, as the freeze trigger, plus live key creation; updates, revocation, cancel, `delete_data`, close, provider and staff transitions never blocked; test |
| R3-2 | Stripe (C6): `created` freezes with no entry; `dispute`, `dispute_fee` and `dispute_reversal` from `charge.dispute.funds_withdrawn` and `funds_reinstated`, keyed by balance transaction; `won` and `warning_closed` unfreeze; test |
| R3-3 | Ledger (C5): any credit to a `closed` account enqueues `close_account` in `ledger_append`; the task only refunds on a closed account; per-source wording dropped; test |
| R3-4 | Auth (C2): step-up shares sign in's `RL_SIGN_IN_*` limits and per-user `password_failure` cap (OnlyHuman's 20 an hour); wrong step-up TOTP is a second-factor failure; test |
| R3-5 | Auth (C2), Going live (C4), Compliance impact: signup accepts terms, AUP and DPA together; the DPA covers test mode; test |
| R3-6 | Email: auth mail has its own global daily budget and `RL_AUTH_EMAIL_IP`; operator alerts outside every caller budget; test |
| R3-7 | Lob (C7): forward-only ranks; test |
| R3-8 | Lob (C7): `metadata.request_id`, lookup before posting past 24 hours; runbook re-drive; test |
| R3-9 | Bindings: alert bindings for `pfp-webhooks`, `pfp-deadlines` and `pfp-staff`; C13 adds the local blocks |
| R3-10 | Stripe (C6) and Authz: close functions refuse unless `closing` or `closed`; catalog test |
| R3-11 | Ledger: `provider_object_id` named per kind |

Also from plan B's round 3: `app_current_staff_id()` is defined once, by
C3 as a stub, and B1 replaces its body in place (plan B's R3-11); the
ledger `adjustment` and the `email_delivery` and `traceability` features
are set through B5's `pnpm admin --production` (plan B's R3-7).

Round 4, all findings fixed in the plan, with plan B applying the mirror
side of R4-3 (its B10a owns every production block), R4-5 (self-renewing
markers) and R4-6 (no return after close, export objects deleted):

| ID | Where fixed |
|---|---|
| R4-1 | Freeze (C4), Stripe (C6), data model: one `account_freezes` row per dispute (`dispute_id`); `account_unfreeze` for a dispute clears only that dispute's row and refuses a row with `lost_at`; test with a lost dispute followed by a won one and by `warning_closed` |
| R4-2 | Stripe (C6), Close (C12): test-mode Stripe events touch only the test-mode ledger and `dispute_status`; no freeze, `lost_at`, marker, admin task or operator alert; test-mode `refund_owed` without task or alert; test |
| R4-3 | Close (C12): close does not wait for in-flight requests; it revokes, cancels what is cancelable and refunds `available`; later refunds return through `ledger_append`'s closed-account rule; frozen accounts' paper left to plan B's frozen rules; no dead letter on a routine close; tests with a request at `checking`, frozen and not |
| R4-4 (minor) | Lob (C7), Cost: verification share 120 a month per account, above the 100-letter share; arithmetic corrected; test |
| R4-5 (minor) | Close (C12), Data model, touch points: close puts `closed_at` plus 7 years through `putDeadlineMarker`; other 7-year rows ride plan B's self-renewing markers; short-window markers named for the end of their day |
| R4-6 (minor) | Close (C12): export streamed to R2 in parts of at most 5 MB, capped at 1 GB (`export_too_large`), deleted after 1 day; a failed retry records `export_failed` and close proceeds; pending releases listed before close; test |

Also from plan B's round 4: plan B owns every `env.production` block and
deploy-order row, plan C's included, written in B10a with `pending:` IDs
(plan B's R4-3); plan C's touch-point table, C2 and C13 now edit local
blocks only. The R line's four rounds are now all spent; a fifth round
goes to Rafael under asr.md and would exceed the estimate.

### Rebuttals

**R3-6 (split by recipient).** Not adopted: auth mail gets its own
global budget and a per-connection limit instead of separate budgets for
registered and unregistered recipients. A per-connection limit of 5 a
minute means draining 1,000 sends needs a large pool of addresses each
solving Turnstile, and the 80% alert (now outside every budget) tells
Rafael early. A second auth budget adds a counter and a setting for the
same attacker, who would then spend the reset budget through resets.
Operator alerts are exempt from every budget, as suggested.

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

_None yet._

## Deviations

_Filled during execution. Expected at plan time: the test signer page
login gate retired (C8); `outbound_letters` not built, Lob's letter ID in
`requests.mail_tracking_id` (C0); new error codes
`page_limit_for_return_envelope` (C7), `terms_unavailable` and
`step_up_required` (C2), and `live_not_ready` (C4); a
freeze refuses test mode too (decision C7); letters sent from the
`pfp-tasks` queue on the api Worker, not a separate Worker (C7b)._

C0 (schema and money core):

- C0 creates the `pfp_auth` and `pfp_provider` roles (role files, local
  logins, default-deny lists, `DB_ROLES`) so C2, C6 and C7b do not each
  add them. Neither has a table grant; C0 grants only the task sweep
  functions to `pfp_provider`. C2 and C6 grant their own functions.
- `app_current_staff_id()` is defined in C0 (as the stub returning
  null), not C3, as the work split asked. C3 still owns the actor kinds.
- The task outbox is a new table, `task_outbox`, not rows in
  `event_outbox`: an outbox row there needs an event and is swept by the
  webhooks Worker. Same pattern (insert in the work's transaction, send
  after commit, sweep undispatched rows after a minute), with
  `task_outbox_pending` and `task_mark_dispatched` for the consumer and
  `src/tasks/tasks-contract.ts` for the message schema.
- `accounts.frozen_at` and `frozen_reason` (never written) are dropped:
  `account_freezes` is the one freeze mechanism.
- `ledger_append` holds the lock, the live balance check, idempotency by
  `(kind, provider_object_id)` and the closed-account `close_account`
  task. It returns `available` before and after, so C5 decides
  `balance.low`; C4 adds the frozen and live-ready checks to it. Ledger
  `cents` are the signed effect on `available`, except `settle`, whose
  positive cents are the amount settled. pfp_app may append only
  `charge`, `refund` and `settle` for its own account and mode.
- The ledger refuses update and delete from every role, its owner
  included (trigger). Plan B's 7-year deletion of ledger rows needs its
  own exception there.
- `spend_counter_take(kind, account, mode)` returns whether the slot was
  taken, which cap refused it and whether the global alert point was
  reached, instead of raising, so each caller picks its error code. The
  per-account signer email counters are `signer_email_live` and
  `signer_email_test`. Giving a letter slot back on a Lob rejection is
  left to C7b.
- `app_current_api_key_id()` already resolves nothing for a `closing` or
  `closed` account (`close_state is null`).
- `legal_acceptances.user_id` is nullable (set null when plan B deletes
  the user 30 days after close); `ledger_entries.request_id` has no
  foreign key, as `events.object_id`.
- `ERR_INSUFFICIENT_BALANCE` (`402 balance_error / insufficient_balance`)
  is added in C0, since `ledger_append` raises it.

C1 (email and operator alerts):

- The local mailbox is `GET /mail` on `pnpm webhooks:receive`, which the
  local provider posts to (`DEV_MAILBOX_ORIGIN`, localhost only), not a
  `dev_mailbox` table as in OnlyHuman, so no table or grant exists for it.
  There is no `email_outbox` or `email_functions.sql`: every email is sent
  after its work commits.
- `sendBudgetedEmail` takes the slot, the connection check and the alert
  sender as functions, so each Worker supplies its own role and limiter;
  C2 passes `RL_AUTH_EMAIL_IP` as `allowConnection` and grants
  `spend_counter_take` to `pfp_auth`.
- The staff Worker's local block gains the `OPS_ALERTS` namespace (C13
  adds the others' local bindings).

C2 (auth Worker):

- The session cookie helpers (`readSessionToken`, `writeSessionToken`,
  `clearSessionToken`, `computeSessionHMAC`) live in
  `src/http/http-contract.ts`, not `src/http/session-cookie.ts`: other
  features may import only a feature's contract (one door).
- Failure counters (`password_failure`, `second_factor_failure`,
  `reset_email`, hourly per account) are new `spend_counters` kinds
  (migration 0012), not a new table. There is one user per account.
- The TOTP secret is sealed and checked inside the vault under a new
  `ACCOUNT_SECRET_KEK` (`POST /totp-secrets`, `/totp-checks`), so it
  leaves the vault only at enrollment. The vault gains that secret.
- Error codes beyond the expected two: `not_signed_in`, `sign_in_failed`,
  `second_factor_invalid` (401), `link_invalid` (400),
  `bot_check_failed` (403) and `mfa_state_invalid` (409). Each says
  dashboard sign-in only.
- The plan's test asks for the sixth sign up from one IP to be refused;
  the carry-forward limit `RL_SIGN_UP_IP` is 2 a minute, so the test
  refuses the third.
- C2 adds the API Worker's local `AUTH` service binding and its
  `/auth/*` pass-through (before its own security headers, so the auth
  Worker's Turnstile CSP reaches the browser).
- No `putDeadlineMarker` calls for session or email token expiry: plan
  B's B8 helper does not exist yet.
- Audit rows use actor `system` with the account user in `related_ids`
  until C3 adds the `account_user` actor kind.
- `require_step_up(interval)` reads the session token's HMAC from the
  `pfp.session` setting, which C3's dashboard transactions must set.
- A TOTP code on a session already past its second factor is audited as
  `AUDIT_STEP_UP`.
- The 0010 down migration drops `auth_email_tokens` and
  `account_sessions` with cascade, since auth definer functions return
  those rows (as 0006 does for `intakes`).
- `CheckboxField` is copied from OnlyHuman into `src/ui/form-controls.tsx`
  for the legal documents box. The Turnstile loader is
  `src/auth/turnstile-browser.ts`; `src/auth/auth-api-client.ts` is the
  fourth recorded rule 29 fetch exception.

C3 (session identity and dashboard API):

- Paths: the public API's own route groups (requests, files, webhook
  endpoints, events, balance, request logs) are served to a session at
  `/dashboard/api/{test|live}/v1/...`, unchanged; the dashboard-only
  routes sit beside them at `/dashboard/api/{mode}/api_keys`,
  `.../webhook_endpoints/{id}/rotate_secret` and
  `.../webhook_endpoints/{id}/deliveries`. The dashboard app is a plain
  Hono app mounted by `createAPIApp`, so none of it enters `openapi.json`.
  Secret rotation is not in the public API.
- Dashboard keys: `api_key_create` and `api_key_revoke` act only for a
  session (an API key gets `ERR_NOT_SIGNED_IN`) and create test keys
  only; live creation refuses with `ERR_LIVE_MODE_UNAVAILABLE` until C4
  replaces that with `require_step_up` and the go-live check.
- The auth Worker's functions receive the session token HMAC as an
  argument, not as `pfp.session`, so they audit through an ungranted
  helper, `app_audit_account_user(user, ...)`, as actor `account_user`.
  The anonymous existing-email sign up and the test key made inside sign
  up stay `system`.
- `custody_append` accepts the acting staff member for any request; only
  `staff_*` definer functions (each behind its role check) can reach it,
  since `pfp_staff` holds no grant on it.
- `app_current_session_id()` and `app_current_account_user_id()` are
  granted to `pfp_app` for the dashboard's session check, and
  `session_touch()` pushes idle expiry (12 hours, capped at the absolute
  expiry) on each dashboard request.
- The API Worker reads `SESSION_PEPPER` (local `.dev.vars` from
  `pnpm setup:local`; production needs `wrangler secret put` on
  `pfp-api`) and binds `RL_DASHBOARD_SESSION` locally. The dashboard also
  applies `RL_API_CONNECTION` by connection before the session lookup.
- Every dashboard POST needs `Content-Type: application/json`, empty
  bodies included, because `checkCSRF` requires it.
- No custody timeline route yet; C10 adds it if its screen needs one.

C4 (go-live gate and freeze):

- The gate and the freeze checks pass for a superuser caller
  (`app_caller_is_superuser()`, the role outside the definer call), so
  the database owner arranging state in tests and the seed can still
  insert live and frozen rows directly, as it already bypasses RLS. Every
  request role and every definer function reached from one is held.
  `seedLiveReadiness` (`src/seed/scenarios/seed-live-readiness.ts`) makes
  an account ready for tests that charge in live mode as `pfp_app`.
- Live key creation keeps the existing name `api_key_create(name, hmac,
  hint)` (the plan's `account_create_api_key`); the mode is the
  session's. It checks the freeze, then readiness, then step-up, so an
  account that is not ready is told so before being asked for a
  password. The dev admin command still makes test keys only.
- `account_freeze` and `account_unfreeze` take `(account_id, reason,
  dispute_id)` and return whether a row changed; a repeated freeze for
  one dispute changes nothing, and a dispute ID already held by another
  account raises `ERR_INTERNAL`. Unfreezing a lost dispute raises
  `ERR_ACCOUNT_FROZEN` (the hold stands) rather than a new code. Added
  `account_freeze_mark_lost(account_id, dispute_id)` (also granted to no
  role) so C6 sets `lost_at` through this file, opening the row if the
  created event never came. A staff suspension's `set_by` is
  `staff:<id>` from `app_current_staff_id()`, else `system`.
- Top-up creation is refused for a frozen account by a `before insert`
  trigger on `top_ups` (as on `requests`), so C6 needs no call of its
  own. No request role inserts top-ups yet, so that trigger is untested
  until C6 adds its definer function.
- `authenticateAPIKey` no longer refuses `pfp_live_` keys itself; a live
  key that does not resolve while live mode is off still answers
  `live_mode_unavailable`, read through `app_live_mode_enabled()`, now
  granted to `pfp_app`.
- Dashboard-only routes, per mode: `GET /legal_documents` (versions in
  effect, each with `accepted`), `POST /legal_acceptances` (`{documents:
  [id]}`, only versions in effect), `GET /go_live` (the three items,
  `live_ready`, `frozen`, `live_mode_enabled`), `GET` and `POST
  /account_profile` (name, https website, support contact, use case; all
  four required). Business name changes are now audited with the other
  account settings.

C5 (charging):

- Settle and refund entries are written by an `after update` trigger on
  `request_charges` (`app_request_charge_ledger` in
  `src/billing/billing-functions.sql`), one entry per line with the line
  code as `reason`, not by TypeScript calls beside `settleCharges` and
  `refundOpenCharges`: the dev intake role (and later plan B's staff and
  C7b's provider paths) update lines directly and hold no grant on
  `ledger_append`. The trigger refuses a line leaving `settled` or
  `refunded`, or a change to its cents. A refund to a `closed` account
  from a transition leaves its `close_account` task row for the task
  sweep rather than sending it after commit.
- The charge is one `charge` entry per create for the request total,
  through `chargeAccount(tx, deps, {owner, price})`, which stores the
  lines, appends the entry and records `balance.low` (both modes,
  `data.object` null, `object_id` the account) when `available` crosses
  from at or above `low_balance_cents` to below it.
- The letter's lines (`outbound_letter`, `outbound_page`,
  `return_envelope`) settle on `lob_accepted`, which the transition to
  `awaiting_signer / in_mail` and the first return also fire, so the fake
  provider's letters settle; C7b settles on Lob's 2xx with
  `settleCharges(tx, id, 'lob_accepted')`.
- `outbound_page` is charged for each page of the caller's document:
  a quote cannot know whether a signature page is appended, so quote and
  create agree only on the document's pages. `outbound_letter` covers
  Lob's address page and our cover sheet; an appended signature page and
  the unbranded return sheet are not charged.
- Hold is charged by the year begun (`ceil(hold_days / 365)`) and
  settles on `hold_filed`, as this plan says (plan 0001 had it settle at
  create).
- Placeholder prices are decision C1's proposed defaults, in
  `TEST_PRICE_LINES` (seeds and tests only), marked pending Rafael's
  decision. C1 proposes no release price, so `release` is not seeded and
  `priceRelease` returns no line until a row exists.
- A live mailed create or quote with no `outbound_letter` row answers
  `ERR_CONFIG_INVALID`'s existing public form, `500 service_misconfigured`.
- A live create first compares the cached `available` with the price
  (`readAvailableBalance`, `checkBalanceCovers`) before stamping, and
  `ledger_append` re-checks under the lock in the commit.
- The ledger download is `GET /dashboard/api/{mode}/ledger.csv`, a plain
  dashboard route outside `openapi.json`, with `available_after_cents`
  per entry and spreadsheet formulas neutralized in the note column.

C6 (Stripe):

- The `refund_owed` admin task is the live `refund_owed` ledger entry
  itself (keyed by the failed refund's ID), which plan B's B5 lists, plus
  `ALERT_STRIPE_REFUND_FAILED`; no separate task table. A refund not
  made by close (no `pfp_top_up_id` metadata and no `refund_to_card`
  entry) alerts `ALERT_STRIPE_REFUND_UNKNOWN`, live only.
- `pfp_provider` writes `balance.low` through `recordBalanceLow` (now
  exported from the billing contract) under RLS policies scoped to the one
  top-up its `stripe_*` function bound (`pfp.provider_top_up`): select of
  `accounts (id, low_balance_cents)`, select and insert on `events`,
  insert on `event_outbox`. Only dispute debits record it; a failed
  refund's pair nets to zero.
- `putDeadlineMarker` did not exist; C6 adds its narrow writer side in
  `src/deadlines/deadlines-contract.ts` (hourly and daily keys, read
  first, a rate-limited put counts as written). The per-isolate memo and
  the deadlines Worker stay with plan B's B8. The webhook puts a daily
  marker for each `provider_events` row (90 days) and an hourly one 30
  days after a live lost dispute.
- `ledger_append` no longer writes a `close_account` task for
  `refund_to_card_failed`: its `refund_owed` lands in the same
  transaction, so close is not reopened. `top_ups.refunded_cents` is left
  as close set it on a failed refund.
- Top-ups are dashboard routes, `GET` and `POST
  /dashboard/api/{mode}/top_ups` (`{amount_cents}` within
  `top_up_minimum_cents` and `top_up_maximum_cents`, answering
  `checkout_url`); Checkout returns to `/balance?mode=&top_up=&checkout=`.
  `top_up_create` and `top_up_attach_session` act only for a session.
- The fake Checkout is `/dev/fake_checkout` on the api Worker (there is no
  devtools Worker), refused in production; it signs its event with the
  test webhook secret and runs the real check.
- Stripe secrets are optional, so a deploy without them refuses only
  that mode's top-ups and webhooks: `STRIPE_SECRET_KEY_TEST`,
  `STRIPE_SECRET_KEY_LIVE`, `STRIPE_WEBHOOK_SECRET_TEST`,
  `STRIPE_WEBHOOK_SECRET_LIVE` on `pfp-api`. Locally test mode uses the
  fake provider and live mode has none.
- A bad signature, stale timestamp or `livemode` that does not match the
  path answers `400 parameter_invalid` (no new public code) and logs
  `METRIC_STRIPE_EVENT_REFUSED`; the hourly operator alert on signature
  failures is not built.
- A dispute closed before its `created` event opens and clears its own
  freeze row, so a late `created` cannot freeze again (two audit rows).
- A top-up credited to a closed account leaves its `close_account` task
  row to the task sweep (the api Worker has no tasks producer in its
  deps yet).
- The api Worker's local block gains `DB_PROVIDER`, `DEADLINES`,
  `OPS_ALERTS` and `RL_PROVIDER_WEBHOOK`; `pnpm setup:local` writes
  `STRIPE_WEBHOOK_SECRET_TEST`, `DEV_MAILBOX_ORIGIN` and
  `OPERATOR_ALERT_EMAIL` to its `.dev.vars`. Alerts read their settings
  when sent, so a Worker without them still serves requests.

C7 (Lob client, letter build, verification, budgets, event table):

- Lob's fields and event names were checked against Lob's OpenAPI spec
  (github.com/lob/lob-openapi) on 2026-12-22; the event names match the
  table. The spec marks `letter.mailed` as enabled only for some Print &
  Mail Editions. If the Developer plan does not send it, a live request
  stays `printing` until `letter.processed_for_delivery` (C7b and the
  runbook to confirm at account setup).
- The stamped PDF already opens with the cover sheet, so the file is sent
  as it is and `perforated_page` is 1. No second cover sheet is appended.
- The return envelope limit counts every sheet, not only the caller's
  pages: 2 (address page, cover sheet) plus document pages, an appended
  signature page and the unbranded return sheet, at most 6. A plain
  4 page PDF with no signature field refuses; with a field it passes.
  Quotes refuse on the same rule without the signature page.
- Mailed requests (both modes, quotes included) refuse address `line1`
  plus `line2` over 50 characters, Lob's limit, so it is not found out as
  a rejected letter after the charge. A signer name over 40 characters
  continues on Lob's `company` line.
- New error code `outbound_capacity` (429, from plan 0001) for the letter
  and verification budgets. The letter slot is taken after the charge in
  the create transaction, so every transaction locks the balance before
  the counter.
- `outbound_events` is written by `outbound_event_record`, a definer
  function for `pfp_provider` (C0 gave the role no table grant).
- The API Worker reads only `LOB_API_KEY_LIVE`, for verification. It
  still wires the fake mail provider; C7b wires `createLobMailProvider`
  with its consumer. `tracking.outbound` in the request object is still
  null: no unit row names that read.

C7b (letter task and Lob webhook):

- A mailed create writes its `send_letter` row in the create transaction
  and sends it after commit; it no longer mails synchronously, so a test
  mailed create answers `printing` and moves to `in_mail` when its task
  runs (the fake provider locally and in CI). A live letter Lob accepts
  stays at `printing`, with its lines settled and custody
  `letter.accepted`, until `letter.mailed`.
- The task sweep runs on the api Worker's own cron, each minute. The cron
  and the local `TASKS` producer and consumer are in the top-level block
  of `workers/api/wrangler.jsonc`; the production block (plan B's) has the
  queue but needs `"triggers": {"crons": ["* * * * *"]}` added.
- Nothing consumes `pfp-tasks-dlq`, so its messages stay there for the
  runbook's re-drive; the consumer alerts `ALERT_LETTER_DEAD_LETTER` on a
  letter's last attempt (attempt 11) instead. Retries wait 1, 2, 5, 10
  and 30 minutes, then 1, 2, 3, 4 and 6 hours (about 17 hours in all).
  The metadata lookup runs from 23 hours after create, an hour inside
  Lob's 24-hour key window for clock skew. A refused key alerts
  `ALERT_LOB_CREDENTIALS`.
- `close_account` messages are not consumed yet (C12): they are retried
  and then held in the dead letter queue.
- `pfp_provider` reaches a request through `lob_request_bind`, which binds
  `pfp.provider_request` for the transaction; policies on `requests`,
  `request_charges`, `signature_fields`, `outbound_events`, `events` and
  `event_outbox` scope the shared transition to that request, and
  `custody_append` accepts it with actor `provider:lob`. The letter ID is
  written by `lob_letter_accepted`; `lob_letter_slot_return` gives a
  rejected live letter's slot back (account share and global count, for
  the month of the create); `lob_event_claim` claims Lob event IDs.
- Lob's docs (help.lob.com, Using webhooks, checked 2026-12-22) confirm
  the signature scheme but not the timestamp's unit; a timestamp of 13 or
  more digits is read as milliseconds, else seconds. A bad signature, a
  stale timestamp or another mode's secret answers `400 parameter_invalid`
  and logs `METRIC_LOB_EVENT_REFUSED`. The request comes from the letter's
  `metadata.request_id` and the path's mode; an event for a different
  letter than the one recorded is ignored.
- `tracking.outbound` is `{carrier: "usps", events: [{type, occurred}]}`
  for mail deliveries (types without Lob's `letter.` prefix, oldest
  first) and null for others; plan 0001's `expected_delivery` is left out
  because nothing stores it. The dev intake may read its request's
  `outbound_events` for the snapshot.
- Deploys use Lob only when `MAIL_FROM_ADDRESS` parses (a set but invalid
  value fails closed): test letters go to Lob with `LOB_API_KEY_TEST`, else
  to the fake; live letters and live verification need
  `LOB_API_KEY_LIVE`. New optional secrets `LOB_WEBHOOK_SECRET_TEST` and
  `LOB_WEBHOOK_SECRET_LIVE`. `MailProvider.removeLetter` is removed, since
  nothing calls it now.

C8 (signer email and the test signer page):

- **Test signer page login gate: retired**, as Carry-forwards from plan A
  describe: a test-mode signer page opens for whoever holds its link, with
  decision A4's controls (watermark on every page, 24-hour links,
  registered origins, 50 test requests a day) and no dashboard session
  check. The parent plan's test "An unauthenticated browser gets 404 on a
  test-mode signer page" is retired with it. No code changed: no gate was
  ever built. This takes effect only once Rafael confirms decision A4,
  which plan B lists as B5, blocking before any test document is
  reachable on the internet (B12 checks it at the first deploy).
- The signer email slot is taken inside the create's transaction (after
  the charge, as the letter slot), not through `sendBudgetedEmail` after
  commit: a spent share refuses the create with `outbound_capacity` before
  anything is charged, and a create that rolls back gives the slot back.
  The email itself is sent after commit through the new `APIDeps.email`
  (the api Worker's `EMAIL` binding in production, already configured;
  the local mailbox locally). `outbound_capacity`'s message and its
  `errors.md` entry now name signer email too; OpenAPI and the SDKs are
  regenerated for the `delivery` description.
- A send the provider refuses after commit is not retried: the request
  stays created and charged, the error is logged and the new
  `ALERT_SIGNER_EMAIL_FAILED` alert names the request. A retry would need
  the signer address and the raw signer token kept after commit, which
  this plan stores nowhere. The caller can rotate the link and send it
  themselves.
- A test email create is refused with `feature_unavailable` for an
  account with no user (one made by the staff console's test accounts):
  it has no own address for the email to go to.
- Templates `EMAIL_SIGNER` and `EMAIL_SIGNER_TEST` (draft copy keys
  `COPY_EMAIL_SIGNER_*`, pending Rafael's copy approval). The `[TEST]`
  subject prefix is in the test subject's copy; the test alarms if it is
  lost. With no support contact set, the email says so
  (`COPY_EMAIL_SIGNER_SUPPORT_UNSET`).

C9 (SPA shell and brand):

- The typed client (`src/web/api-client.ts`) is not Hono's `hc`: the route
  files register with `app.openapi` without chaining, so their types do not
  reach a client. Each call names a zod schema and the answer is parsed with
  it, as the auth and signer clients do.
- New dependencies `react-router` and `@tanstack/react-query`, as
  OnlyHuman's shell uses (routing, and query state for the screens).
- The script wordmark is the logo cropped to a static image, with a black
  only copy for print, not a font: no script font is shipped.
- The mode is `?mode=live` in the page address (test by default), matching
  the Checkout return address.
- The overview and the other screens are titles only until C10 and C11.

C10 (dashboard: keys, webhook endpoints, requests, events):

- One new dashboard-only route, `GET
  /dashboard/api/{mode}/v1/signature_requests/{id}/scan_link`: no route
  served a returned scan. It answers a 5-minute link to a new door on the
  files Worker, `GET /r/{link}`, signed with `FILES_LINK_SIGNING_KEY` and
  re-checked by `files_resolve_result_scan`, so delete_data ends it. The
  public API still has no scan download.
- Postal data is what the request object holds: outbound tracking events,
  the return's received time and a released original's tracking number.
  The postmark is null in v1 and the envelope image has no caller route,
  so neither is shown.
- Events are listed oldest first, as the events route orders them.
- The webhook screen has add, edit, rotate, deliveries and resend. It has
  no delete, and the request page has no cancel: neither is in the screen
  list.

C11 (balance, settings, close and release screens):

- Added dashboard-only routes the screens needed and no earlier unit
  built, per mode under `/dashboard/api/{mode}`: `GET` and `POST
  /embed_origins`, `POST /embed_origins/remove`, `GET` and `POST
  /low_balance` (`{low_balance_cents}`, null turns `balance.low` off,
  one value for both modes), over new session-only definer functions
  `account_add_embed_origin`, `account_remove_embed_origin` and
  `account_set_low_balance`.
- The release confirmation sits on the request's detail page, not a
  screen of its own. No route serves the sealed release address, so the
  user confirms without seeing it; the screen says so. Showing it needs
  a new session-only read of that address.
- The close button appears once an export was tried or the user ticks
  that they need none, so an export never blocks close.

C12 (close and export):

- The export is built on the api Worker, not the files Worker, and is
  served through the dashboard session at `GET
  /dashboard/api/{mode}/account_exports/{id}/download`, not a 5-minute
  signed link: the files Worker resolves only as `pfp_public` and has no
  session, and the `SameSite=Strict` session already limits the download
  to its account user. One export covers the session's mode. It is one
  JSON lines object (`application/x-ndjson`) with sections `header`,
  `signature_request` (as the list returns each), `ledger_entry` (the
  ledger download's columns) and `event`, not a separate CSV file.
- R2 needs every multipart part but the last to be one size of at least
  5 MiB, so parts are exactly 5 MiB (5,242,880 bytes). `R2_PART_BYTES`
  went from 8 MiB to 5 MiB for every upload.
- The export runs before close, from its own route (`POST
  /dashboard/api/{mode}/account_exports`): close revokes the session, so
  an export made inside close could not be downloaded. It is tried twice;
  a second failure records `AUDIT_ACCOUNT_EXPORT_FAILED` and answers the
  new public error `export_failed` (503), and close never checks for an
  export. Past 1 GB it answers `export_too_large` (413) and keeps nothing.
  Rows live in a new `account_exports` table; the deadlines Worker
  removes each object a day after creation through a new
  `account_exports` retention class (daily marker put at creation).
- A refund close has chosen is stored on its top-up
  (`close_refund_cents`, `close_fee_cents`) before Stripe is called, and
  the idempotency key is `close:<top-up>:<cents already refunded>`, not
  `close:<top-up>`: late money refunded to the same top-up needs a new
  key, and a rerun must send the same amount under a repeated key, as
  Stripe requires.
- `refund_fee` (live only, while `refund_fee_deducted`, which defaults to
  true; decision C8 is still open): Stripe's fee is read from the payment
  intent's latest charge (`PaymentProvider.readPaymentFee`, a GET), taken
  once per top-up. A fee that takes all of available is written keyed
  `fee:<top-up>` with no refund call. A refused refund owes its amount
  plus the fee it would have kept, and counts as refunded on its top-up,
  so close moves to the next top-up (`AUDIT_REFUND_REFUSED`,
  `AUDIT_REFUND_OWED`; live alerts `ALERT_CLOSE_REFUND_OWED`).
- Close cancels requests at `awaiting_signer` (except `printing`) and
  `requires_action`, as `pfp_provider` bound by `close_cancelable_next`;
  custody records actor `system:close` and source `close`.
- A create racing close: a new `before insert` trigger on `requests`
  takes the account's balance row (which close holds while it revokes)
  before it checks `close_state`, and raises the new public error
  `account_closed` (401). OpenAPI and the SDKs are regenerated for the
  three new codes.
- The close email to the user is not sent: the api Worker has no email
  provider and no template or approved copy exists for it.
- A dead-lettered `close_account` alerts `ALERT_CLOSE_DEAD_LETTER`; the
  runbook re-drives it from `pfp-tasks-dlq` (the pending refund is sent
  again under its key). Nothing sweeps accounts left in `closing`.
- `GET /dashboard/api/{mode}/account_close` lists the mode's held
  originals with any release (`held_originals`), for the close screen.

C13 (critical path and local wiring):

- The path the unit asks for goes live, which a local run could not do. So
  `APP_ENV=local` now fakes live mode as it fakes test mode: the fake
  Checkout takes live sessions (refused under any other environment), the
  fake mail provider takes live letters, and addresses are checked by a
  fake that refuses only postal code 00000. Deploys are unchanged.
- The test adds what the brief names to the path under Tests: accepting
  documents at sign up, the profile, a live top-up and key, a mailed live
  request, the staff console and the `completed` webhook.
- Added the session-only, audited `GET
  /dashboard/api/{mode}/original_releases/{id}/address`, so the release
  confirm screen shows where the original would go. This closes the C11
  note above.
- The local-block check in `worker-config.test.ts` is that every production
  binding has a local one, apart from a named list only a deploy can have.
- The browser tests' shared steps are in `src/test-utils/` (imports use the
  `@/` alias).

Verification round 1 fixes (`verify-01.md`):

- V1-1: the api Worker's minute task sweep is gated by the existing
  `outbox:last_write` KV marker rather than a marker of its own. Every
  request create or transition records an event, which touches it; close
  begin and every applied Stripe event touch it too. A positive admin
  ledger adjustment on a closed account (`pnpm admin`, run by hand) is the
  one task writer that does not: its close task waits for the next marker
  write, or for the runbook's re-drive.
- V1-2: caller cancel, and the staff admin cancel with it, refuses a
  request at `printing` with no tracking ID only when a `send_letter` task
  row exists for it. A request put at `printing` by a test helper or a
  seed has no letter in flight and stays cancelable.
- V1-3: a signature failure on either provider webhook sends
  `ALERT_LOB_SIGNATURE_FAILED` or `ALERT_STRIPE_SIGNATURE_FAILED` on the
  first failure, capped at one an hour per code by `sendOperatorAlert`,
  rather than above a count threshold.
- V1-5: the reset email is sent after the response through a new
  `AuthDeps.runAfterResponse` (the auth Worker's `waitUntil`, with its
  connections closed once that work settles).
- V1-6 (MFA enrollment without a step-up) is left as built, matching the
  approved plan's step-up list; accepted for Rafael's review.

Verification round 2 fixes (`verify-02.md`):

- V2-1: the role setup revokes `TEMPORARY` on the database from `PUBLIC`
  and from every pfp role and `definer_owner`, the conventional Postgres
  hardening (the other option, moving the line-to-ledger write out of
  `pfp_app`'s reach, would rework the charge path). No role used
  temporary objects. It runs as the database owner on every apply,
  production included; a catalog test checks no request role or login
  has the privilege.
- V2-2: `admin_ledger_adjustment` now answers the `close_account` task it
  made along with the entry, and `pnpm admin ledger:adjust --production`
  then writes `outbox:last_write` through the Cloudflare API
  (`scripts/open-task-sweep.ts`, `putKVValue`), so the sweep sends it
  within a minute. This needs `CLOUDFLARE_ACCOUNT_ID` and
  `PFP_CLOUDFLARE_API_TOKEN` (KV Edit, already in the runbook's token) in
  the admin shell. New: `pnpm admin task:redrive <task> <subject>` (the
  audited `admin_task_redrive`, `AUDIT_TASK_REDRIVEN`, marks the
  subject's latest task unsent and opens the sweep) and `pnpm admin
  tasks:sweep` for rows left by a queue outage. Steps in
  `docs/runbooks/task-outbox.md`. Locally `pnpm dev` fires no api cron,
  so the command says the task is not sent there.
- V2-3: the expiry pass (`deadline_expire_due`, `deadline_request_bind`,
  and the class's next due time) skips a request whose letter is in
  flight (`app_request_letter_in_flight`: at `printing`, no tracking ID,
  a `send_letter` task), the same test staff cancel now uses. When the
  task later records the letter on a request at least 7 days old (the
  shortest `expires_in_days`), it puts a deadline marker for the current
  hour so the next pass expires it if it is due; a rejection cancels it
  with `lob_failure` as before.
- Cover sheet return address: the cover sheet printed placeholder copy
  (`COPY_COVER_ADDRESS`, now removed). It prints `MAIL_FROM_ADDRESS`, the
  api Worker's var that provisioning already fills, which the API sends
  to the pdf Worker as `returnAddress` in the stamp instructions, so the
  pdf Worker keeps no vars and provisioning is unchanged. A live create
  without it refuses with `ERR_CONFIG_INVALID` before any paid call; a
  test create without it prints a synthetic address marked not for
  mailing. `pnpm setup:local` writes a synthetic address to the api
  Worker's `.dev.vars`. No other signer-facing page printed an address.

## Token actuals

Recorded by the orchestrator. Figures are the harness-reported total tokens of each unit's agent run (the harness does not split input, output and cache reads, so the Ratio column compares totals against the estimate). Planning, four ASR rounds, revisions and two verification rounds ran as separate agents of about 100k to 300k each and are not itemized.

| # | Unit | Estimate | Total reported | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| C0 | C0 | see Work units | 314,727 | not reported | see note | harness agent usage |
| C1 | C1 | see Work units | 249,839 | not reported | see note | harness agent usage |
| C2 | C2 | see Work units | 153,590 | not reported | see note | harness agent usage |
| C3 | C3 | see Work units | 325,040 | not reported | see note | harness agent usage |
| C4 | C4 | see Work units | 267,188 | not reported | see note | harness agent usage |
| C5 | C5 | see Work units | 227,216 | not reported | see note | harness agent usage |
| C6 | C6 | see Work units | 336,092 | not reported | see note | harness agent usage |
| C7 | C7 | see Work units | 265,010 | not reported | see note | harness agent usage |
| C7b | C7b | see Work units | 340,038 | not reported | see note | harness agent usage |
| C12 | C12 | see Work units | 52,717 | not reported | see note | harness agent usage |
| C8 | C8 | see Work units | 182,881 | not reported | see note | harness agent usage |
| C9 | C9 | see Work units | 214,708 | not reported | see note | harness agent usage |
| C10 | C10 | see Work units | 275,747 | not reported | see note | harness agent usage |
| C11 | C11 | see Work units | 259,191 | not reported | see note | harness agent usage |
| C13 | C13 | see Work units | 286,998 | not reported | see note | harness agent usage |

## Retrospective

_Required if any ratio exceeds 1.5. See `docs/process/token-retrospective.md`._
