# Plan 0008: paperfulpost self-serve accounts, billing and outbound mail (execution plan C)

| Field | Value |
|---|---|
| Status | Draft |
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
requests are printed and sent by Lob, with tracking. Estimate 3.77M
tokens; the code can be done by 2026-12-23, but live mode still waits on
Rafael's items: prices, the Stripe and Lob accounts and approvals, and the
legal text. No idle cost: Stripe, Lob's Developer plan and Turnstile have
no monthly fee. Risk: money and logins; every money and auth unit is Opus.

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
   payments and disputes; refunds to card on close; `balance.low`; every
   spend counter plan 0001 names.
5. Lob behind the existing `MailProvider` contract, Lob test keys for test
   mode, Lob webhooks mapped to `status_detail`, refunds on Lob failure.
6. Plan A's carry-forwards: signer email for `email_delivery` accounts
   with test-only routing; a decision on the test signer page login gate;
   the static IP relay host.
7. A list of every binding and secret plan C adds, so plan B's first
   deploy includes them.

## Non-goals

- Deploy configuration, DNS, the production runbook and the copy approval
  record. Plan B owns the first deploy; this plan lists what it must add
  (see Bindings and secrets for plan B).
- Staff console, staff roles, suspension screens, receipts, retention
  jobs, data deletion of closed accounts, held originals, release of
  originals, IMb and IV-MTR (plan B). This plan provides the functions
  plan B calls for freeze, charge and settle (see Shared touch points).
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
| 2026-12-22 | After C0: C2 auth, C3 session scope and dashboard API, C4 go-live gate, C5 ledger at create, C6 Stripe, C8 signer email |
| 2026-12-23 | After C3: C10 and C11 dashboard screens; C12 close and export; C13 critical path test; verification rounds |
| 2026-12-24 | Fixes from verification; handoff to plan B's deploy |

Live mode on 2026-12-24 needs Rafael's blocking items below, plan B's
deploy, and the parent's go-live decisions (4, 9, 10, 14, 19, 20). If
those are not in, the deploy goes out in test mode, which is still a
working, public, self-serve product.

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
| `src/web/` shell | `src/web/api-client.ts`, `app-shell.tsx`, `use-session.tsx`, `start-web-app.tsx`, `use-action.ts`, `bot-token.ts` |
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
live, unexpired and unrevoked, its user verified, the account open, and
(for `live`) `platform_settings.live_mode_enabled` true. A transaction
that sets both a key and a session resolves to nothing. RLS policies do
not change, so every existing policy covers the dashboard.

In TypeScript, `AuthenticatedKey` becomes one arm of `AuthenticatedCaller`
(`{ kind: 'key' } | { kind: 'session' }`, same brand technique, made only
in `src/api-kit/authenticate-api-key.ts` and the new
`src/api-kit/authenticate-session.ts`). `AccountScope.key` becomes
`AccountScope.caller`; `runAccountTransaction` sets the matching setting.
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
`mfa_secret_sealed` and recovery code HMACs. Routes, proxied by the api
Worker under `/auth/*`: sign up, confirm email link, sign in, second
factor, sign out, password reset (request and complete), change email,
change password, MFA enroll, confirm and remove, recovery codes. Passwords
use OnlyHuman's `hashPassword` with `PASSWORD_PEPPER`. MFA secrets are
sealed by the vault under a new `ACCOUNT_SECRET_KEK` (named in plan 0001,
escrowed under decision 19). Session cookie `__Host-pfp_session`,
`HttpOnly; Secure; SameSite=Strict; Path=/`, 7 days, the token stored
only as an HMAC under `SESSION_PEPPER`; sign out, password change and
email change revoke every session of the user. Turnstile (invisible) on
sign up, sign in and reset; rate limits by connection and by email, as
OnlyHuman's `RL_SIGN_UP_IP` family. Signup confirms the email first; the
confirm step creates the account (with its index key from the vault),
the user, accepts the current terms and AUP (C4), and creates one test
key shown once on the welcome screen. `accounts.api_version` is pinned
at creation, as today.

### Going live and freezing (C4)

`legal_documents` holds one row per published version (`id` such as
`terms_2026_12_23`, `kind` `terms`, `dpa` or `aup`, `content_sha256`,
`url`, `effective_at`). The paperwork effort supplies the text and URL; a
row is inserted by a migration once Rafael approves that text, and local
and test databases seed placeholder rows. `legal_acceptances` records
account, user, document ID and time. The go-live checklist in the
dashboard shows three items: accepted the latest effective version of
each kind; business profile (legal name, website, support contact, one
line on use); one paid live top-up. `account_create_api_key(mode, name)`
(definer, session identity only) issues a live key only when all three
hold, the account is not frozen and live mode is on. A newer document
version asks for acceptance at the next login and blocks new live keys
until accepted; existing keys keep working.
`authenticateAPIKey` drops its hard live refusal; the database already
refuses live identity while `live_mode_enabled` is false.

Freeze: `account_freeze(account_id, reason)` and `account_unfreeze`
(definer, audited, `reason` in `dispute`, `staff`). A frozen account's
live key keeps every GET (so the caller can collect finished results) and
every mutating live call returns `403 authentication_error /
account_frozen`. Test mode is unaffected. C6 freezes on a dispute; plan
B's staff suspension calls the same functions.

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
| `refund_to_card` | minus | C12, on close |
| `dispute`, `dispute_fee` | minus | C6 |
| `dispute_reversal` | + | C6, on a won dispute |
| `adjustment` | plus or minus, with a reason | plan B's admin action, through `ledger_append` |

`account_balances (account_id, mode, available_cents)` caches the sum.
`ledger_append` locks that row (`select ... for update`), inserts the
entry, updates the cache, and for a `charge` in live mode raises
`ERR_INSUFFICIENT_BALANCE` (`402 balance_error / insufficient_balance`)
when `available` would go below zero. Test mode writes the same entries
but never refuses for balance, because plan 0001 makes test mode free;
the test `available` may go negative and the dashboard shows it as is.
Developers can still try top-ups in test mode with Stripe's test cards.
After each append, if `available` crossed below `accounts.low_balance_cents`,
`balance.low` is recorded with the same transaction's outbox row.

The invariant, per account and mode: `available + refundable + settled`
equals top-ups, minus refunds to card, minus disputes and dispute fees,
plus reversals, plus adjustments. A property test runs random sequences
of creates, settles, refunds, top-ups and disputes and checks it, and
that no line is both settled and refunded (the existing check constraint).

Lock order: create locks `account_balances` and inserts a new request;
transitions lock the request row, then `account_balances`. Create never
locks an existing request, so the order cannot cycle. The concurrency
suite proves it.

`priceRequest` (`src/billing/billing-contract.ts`) gains the lines plan
0001 lists, each read from `price_list` and charged only when present:
`attestation` (settles on `attestation_done`, plan B calls it),
`hold` (settled at create), `outbound_letter` and `outbound_page` and
`return_envelope` (settle on `lob_accepted`). A mailed create with no
`outbound_letter` row in effect refuses with `ERR_CONFIG_INVALID` in live
mode, which turns plan 0004's launch gate into code.

### Stripe (C6)

`src/payments/payments-contract.ts`, adapted from OnlyHuman: create a
Checkout Session (`mode: payment`, card only, `client_reference_id` the
`top_ups` row, metadata account and mode, `price_data` inline, Stripe
customer created once and stored in `accounts.stripe_customer_id`).
Amounts: $25, $100, $500, or a custom amount between the minimum and
$2,000 (decision C3). Success and cancel URLs return to the dashboard.
Test mode uses Stripe test keys; live uses live keys.

`POST /webhooks/stripe` on the api Worker (no API key): signature checked
with the mode's endpoint secret (`t=`, `v1=` scheme, 5 minute tolerance),
`livemode` matched to the top-up's mode, idempotent on the Stripe event ID
through `provider_events` and on the session ID through a unique index on
ledger entries. Events:

- `checkout.session.completed` with `payment_status: paid`: the top-up's
  amount must equal `amount_total`; then `top_up` entry, `top_ups.paid_at`.
- `charge.dispute.created`: `dispute` entry for the disputed amount,
  `dispute_fee` entries mirroring the dispute's `balance_transactions`,
  freeze with reason `dispute`.
- `charge.dispute.closed` with `status: won`: `dispute_reversal` mirroring
  what Stripe returned; unfreeze if no other dispute is open and the freeze
  reason is `dispute`.
- Anything else: 200 and ignored.

The webhook runs as a new role `pfp_provider` whose definer functions
resolve the account from the top-up row (as the dev intake's role does in
`src/intake/intake-functions.sql`), so no caller key is needed and no
other account is reachable. Refunds to card (`POST /v1/refunds` against a
top-up's payment intent, idempotency key per top-up) are a contract
function C12 calls.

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

Before charging, a live mailed create calls Lob US Verifications for the
signer address and refuses an undeliverable result with the existing
`address_undeliverable`. Verification, letter and email calls each take a
slot from `spend_counters` first (see Cost impact).

On a 4xx from Lob, the request moves to `canceled / lob_failure`, which
refunds every line including the creation fee (plan 0004). On a 5xx or
network error it retries twice with the same idempotency key, then fails
the same way, so no request is left at `printing`. On acceptance the
outbound lines settle (`lob_accepted`) and Lob's letter ID goes in the
existing `requests.mail_tracking_id`.

`POST /webhooks/lob`: `Lob-Signature` is HMAC-SHA256 of
`Lob-Signature-Timestamp + "." + raw body` under the webhook secret,
checked in constant time with a 5 minute tolerance; idempotent on Lob's
event ID through `provider_events`. Mapping, through the shared
`transitionSignatureRequest` under `pfp_provider`'s letter identity:

| Lob event | Result |
|---|---|
| `letter.mailed` | `awaiting_signer / in_mail` |
| `letter.in_transit`, `letter.in_local_area`, `letter.re-routed` | custody event and `tracking.outbound.events` only |
| `letter.processed_for_delivery` (and `letter.delivered` where Lob sends it) | `awaiting_signer / delivered` |
| `letter.returned_to_sender` | `requires_action / undeliverable` |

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
   verification counter defaults to 1,000 ($50).
7. `use_type` is a required letter field (not in plan 0001).

### Email (C1, C8)

Cloudflare Email Service, through a `send_email` binding
(`env.EMAIL.send({ from, to, subject, text, html })`). Checked
2026-12-21 at developers.cloudflare.com/email-service: Email Sending is
in beta; sending to unverified recipients needs the Workers Paid plan,
which the shared Cloudflare account already has (plan 0001 decision 1);
the sender domain must be onboarded (DNS records, plan B's runbook). The
contract is OnlyHuman's `src/email/email-contract.ts`: a capturing
provider locally and in tests, the Cloudflare provider in production,
with no network fallback. Every send takes a slot from the global daily
counter and the account's daily share first; at the limit it refuses
with a logged code, and Rafael gets one alert email at 80%.

Emails sent: email confirmation, password reset, email change, the
signer email (C8), and Rafael's operator alerts. Stripe sends card
receipts. Each body is copy keys (rule 32).

**Signer email** (C8). For an account with `email_delivery`, a
`delivery: "email"` create sends one email after commit with the signer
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
  24-hour links, registered origins, 50 test requests a day) stay. C8
  records this under Deviations and removes the open item from plan A's
  carry-forwards.
- **Signer email with test-only routing:** C8 above.
- **Static IP relay host:** not chosen; see decision C5.

### Close and export (C12)

The dashboard's close flow requires a fresh export first. The export is a
zip (requests as JSON without plain-text personal data, as GET returns
them; the ledger CSV; events) built on the files Worker and served by a
5-minute signed link, as other files are. Close then, in order: cancels
every open request with `account_closed` (plan 0004 keeps the creation
fee), refunds `available` to card against paid top-ups newest first
through C6, writes `refund_to_card` entries, revokes every key and
session, and sets `closed_at`. A remainder Stripe will not refund is
listed for plan B's admin. Data deletion, held originals and the 7 year
records are plan B's retention work on `closed_at` (see Shared touch
points).

### Dashboard (C9, C10, C11)

React SPA in `src/web/` (rules 26 to 32), built by Vite from a new
`dashboard.html` entry into the api Worker's assets, served at `/` on the
app origin (the signer page keeps `/signer`). Brand from
[logo.jpg](../0001-paperfulpost/logo.jpg): navy and green tokens and the
script wordmark added to `src/ui/tokens.css`; the logo is served as a
static asset. All browser calls go through `src/web/api-client.ts`.
CSP: `script-src 'self' https://challenges.cloudflare.com` on auth pages
only, `frame-src https://challenges.cloudflare.com`, Checkout by
redirect, so no Stripe script. A test/live switch sets the path segment;
live screens show the go-live checklist until live is unlocked.

Screens: sign up, confirm, sign in, second factor, reset; overview with
the three balance numbers; API keys (create, name, reveal once, revoke,
per mode); webhook endpoints (add, edit, rotate secret with 24 hours where
both secrets sign, recent deliveries, resend); requests (list with
filters, detail with price lines and states, postal tracking, scans by
short-lived link, custody timeline); events with resend; balance (top-up,
low balance threshold, ledger with CSV download); settings (profile,
embed origins per mode, support contact, MFA, legal acceptances, close).
Release confirmation with MFA is plan B's operation; C11 adds its screen
behind a feature check so it appears when plan B lands.

Dashboard and email copy are drafted as real text, not placeholders, so
Rafael can approve it in one pass with plan B's copy approval record.

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| C0 | Schema and money core: every table below with RLS, grants and generators; `ledger_append` with row lock and append-only trigger; `account_balances`; `spend_counter_take`; `platform_settings` limit columns; scenario update; concurrency test for overspend | Opus | Append-only grants, RLS per account and mode, and the balance lock are easy to get subtly wrong and every other unit builds on them | 220k |
| C1 | Email: `src/email/` from OnlyHuman, Cloudflare `send_email` provider, capturing provider and local mailbox, counters wired, operator alert | Sonnet | A copy of a working module behind an existing contract shape | 90k |
| C2 | Auth Worker: `src/auth/`, `workers/auth/`, `pfp_auth` role, signup with email confirm, sessions, sign in, reset, change email and password, TOTP MFA and recovery codes, Turnstile, rate limits, crypto additions, `ACCOUNT_SECRET_KEK` in the vault | Opus | Authentication and credential storage (model-tiers.md) | 320k |
| C3 | Session identity: `AuthenticatedCaller`, `authenticate-session.ts`, identity helper changes, `runAccountTransaction` for both kinds, `src/dashboard-api/` shell with CSRF and rate limit, routes over existing operations, webhook secret rotation with overlap, deliveries list | Opus | Changes how every RLS policy derives identity; a slip leaks across accounts | 260k |
| C4 | Go-live gate and freeze: `src/legal/`, acceptances, business profile, `account_create_api_key` with live gate, `authenticateAPIKey` live path, frozen-account refusal, freeze and unfreeze functions | Opus | Permission logic deciding who may spend real money | 150k |
| C5 | Charging: price lines (attestation, hold, outbound), charge at create through `ledger_append`, ledger writes beside settle and refund, live balance check, `GET /v1/balance` from the cache, `balance.low`, ledger CSV, invariant property test | Opus | Money and concurrency | 200k |
| C6 | Stripe: payments contract, `top_ups`, Checkout, `/webhooks/stripe` under `pfp_provider`, disputes freeze and reverse, refund to card function, fake checkout for local and CI | Opus | Payment webhooks: forged or replayed events credit money | 200k |
| C7 | Lob: provider, letter build and page limit, address verification, counters, retries and `lob_failure`, `/webhooks/lob` with signature and status mapping, `outbound_events` for tracking | Sonnet | One vendor API behind an existing contract and test mode; charges and counters are C0's and C5's functions | 230k |
| C8 | Signer email with test-only routing; retire the test signer login gate (Deviations) | Opus | Test mode must not become an email relay to strangers | 90k |
| C9 | SPA shell, brand tokens, typed client, auth screens | Sonnet | UI over C2's routes; follows OnlyHuman's shell | 200k |
| C10 | Dashboard: keys, webhook endpoints, requests, events | Sonnet | Pages over C3's routes | 180k |
| C11 | Dashboard: balance and top-up, ledger CSV, settings, go-live checklist, MFA, close flow, release confirm screen | Sonnet | Pages over C4, C5, C6 and C12 functions | 180k |
| C12 | Close and export: export zip, close order, refunds to card, session and key revocation | Opus | Irreversible account action moving money back to cards | 160k |
| C13 | `@critical` Playwright path and local wiring: `setup-local.ts` secrets, local wrangler bindings, seed, `worker-config.test.ts` | Sonnet | Test and config following existing patterns | 120k |
| R | ASR rounds (3 expected, about 100k each) | Opus | Auth, payments, personal data and external data flows | 300k |
| V | Author revisions across ASR rounds | Opus | Same | 120k |
| W | Verification, one round per unit plus a final (15 x about 50k) | Opus | Same triggers | 750k |
| | **Total** | | | **3.77M** |

Plan 0001 allotted these units 0.66M (9a 150k, 9b 150k, 10 230k, 11
130k). Plan C is far over that, for the same reasons plan A was: the
identity change (C3), copying and adapting a whole auth Worker, close and
export, and a review count matching plan A's record (36 verification
rounds against 8 estimated). It is recorded here for the retrospective.

**Can start immediately:** C0, C1, C7 (letter build, Lob client and
webhook parsing need no new table; counters and `outbound_events` join
after C0), C9 (shell and brand; auth screens once C2 commits
`src/auth/auth-shared.ts`). **After C0:** C2, C3, C4, C5, C6, C8 (also
after C1). **After C3:** C10, C11, C12. **Last:** C13. Merge order where
files overlap: C0, C3, then the rest.

## Data model changes

One migration per unit that adds tables, each with a down file, numbered
after plan A's last migration in `drizzle/`. Generators in the same
commit (`docs/process/generators.md`); `scenario-developer-account` gains
a user, a session, accepted documents, a paid top-up and ledger entries.

| Table or field | Key fields | Generator | Unit |
|---|---|---|---|
| `account_users` | `id` (`usr_`), `account_id` (unique: one user per account), `email` (unique, lower-cased), `email_verified_at`, `password_hash`, `mfa_secret_sealed`, `mfa_key_version`, `mfa_enabled_at`, `recovery_code_hmacs`, `created_at` | `src/auth/generate-account-user.ts` | C0 |
| `account_sessions` | `id`, `user_id`, `account_id`, `token_hmac` (unique), `created_at`, `last_seen_at`, `expires_at`, `second_factor_at`, `revoked_at` | `src/auth/generate-account-session.ts` | C0 |
| `auth_email_tokens` | `id`, `purpose` (`confirm`, `reset`, `change_email`), `token_hmac`, `user_id` or `pending_email_sealed`, `expires_at`, `used_at` | `src/auth/generate-auth-email-token.ts` | C0 |
| `legal_documents` | `id`, `kind`, `version`, `content_sha256`, `url`, `effective_at` | `src/legal/generate-legal-document.ts` | C0 |
| `legal_acceptances` | `account_id`, `user_id`, `document_id`, `accepted_at` | `src/legal/generate-legal-acceptance.ts` | C0 |
| `accounts` new columns | `website`, `use_case`, `stripe_customer_id` | `generate-account.ts` updated | C0 |
| `ledger_entries` | `id` (`le_`), `account_id`, `mode`, `kind`, `cents` (signed), `request_id`, `top_up_id`, `provider_object_id`, `reason`, `created_at`; unique (`kind`, `provider_object_id`) | `src/billing/generate-ledger-entry.ts` | C0 |
| `account_balances` | `account_id`, `mode`, `available_cents`, `updated_at` | with accounts | C0 |
| `top_ups` | `id` (`tu_`), `account_id`, `mode`, `amount_cents`, `checkout_session_id` (unique), `payment_intent_id`, `status` (`pending`, `paid`, `expired`), `refunded_cents`, `created_at`, `paid_at` | `src/payments/generate-top-up.ts` | C0 |
| `provider_events` | `provider` (`stripe`, `lob`), `event_id`, `type`, `received_at`; primary key (`provider`, `event_id`); kept 90 days | `src/payments/generate-provider-event.ts` | C0 |
| `spend_counters` | `counter`, `account_id` (`'*'` for global), `period_start`, `used`; primary key on all but `used` | `src/billing/generate-spend-counter.ts` | C0 |
| `outbound_events` | `request_id`, `account_id`, `mode`, `lob_event_id` (unique), `type`, `occurred_at` | `src/mail/generate-outbound-event.ts` | C0 |
| `webhook_endpoints` new columns | `previous_secret_wrapped`, `previous_key_version`, `previous_secret_expires_at` | `generate-webhook-endpoint.ts` updated | C0 |
| `platform_settings` new columns | `letters_monthly_global`, `letters_monthly_account`, `letters_alert_at`, `verifications_monthly_global`, `verifications_monthly_account`, `emails_daily_global`, `emails_daily_account`, `top_up_minimum_cents`, `top_up_maximum_cents` | `generate-platform-settings.ts` updated | C0 |
| `price_list` rows | `attestation`, `hold`, `outbound_letter`, `outbound_page`, `return_envelope` (test values in seeds; production rows by migration after decision C1) | `generate-price-line.ts` updated | C5 |

Roles: `pfp_auth` (auth Worker) and `pfp_provider` (Stripe and Lob
webhooks), each with a login, in `src/database/create-roles.sql`,
`create-local-roles.sql`, `bound-login-sessions.sql` and
`function-grants.json`. Rollback: each down file drops what its up file
adds; nothing existing changes type. The `requests.mail_tracking_id`
column is reused for Lob's letter ID, so plan 0001's `outbound_letters`
table is not built (the signer address is already sealed on the request;
tracking is in `outbound_events`). Recorded under Deviations.

## Tests

All vitest integration tests on the PGlite and concurrency databases
unless marked; Stripe, Lob, Turnstile and Email Service are faked at the
`fetch` or binding boundary only.

- A session for account A cannot read or write any row of account B, on
  every `account_id` table (extends `cross-account-access.test.ts`).
  Alarms on the new identity path leaking.
- A transaction with both a key and a session resolves to no identity;
  a revoked, expired or unverified session resolves to none; live mode
  through a session resolves to none while live mode is off. Alarms on
  identity confusion.
- Dashboard POST without the app Origin is refused. Alarms on CSRF.
- Signup without a passing Turnstile token is refused; the sixth signup a
  minute from one connection is rate limited. Alarms on bot signups.
- Sign in with MFA enabled needs a valid TOTP or an unused recovery code;
  a used recovery code fails the second time. Alarms on MFA bypass.
- Password change revokes every other session. Alarms on stolen sessions
  surviving.
- `pfp_app` cannot select `password_hash` or `mfa_secret_sealed` (catalog
  test). Alarms on credential exposure.
- Live key creation fails until terms, DPA, AUP, profile and a paid live
  top-up are all present, and succeeds after. Alarms on the go-live gate.
- A frozen account's live POST returns `account_frozen`; its GET works.
  Alarms on disputes not stopping spend.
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
- Same Stripe event twice credits once; bad signature or wrong mode
  credits nothing; amount mismatch credits nothing. Alarms on forged or
  replayed payments.
- A dispute writes its entries and freezes; a won dispute reverses and
  unfreezes. Alarms on chargebacks without a freeze.
- Lob webhook with a bad signature or stale timestamp is rejected; each
  mapped event moves the request as the table says; a repeat is ignored.
  Alarms on forged tracking.
- Lob 4xx cancels with `lob_failure` and refunds the fee; a 5xx twice then
  success sends one letter (same idempotency key). Alarms on stuck or
  double letters.
- The letter body has `insert_blank_page`, `perforated_page` at the cover
  sheet, `return_envelope` only for that delivery, and no URL to our
  files. A 5-page `mail_with_return_envelope` refuses. Alarms on letters
  Lob prints wrong.
- The 451st live letter of a month and the 101st of one account refuse
  with `outbound_capacity` before any charge; email and verification
  counters likewise. Alarms on plan overrun.
- A test `delivery: "email"` sends only to the account's own address,
  prefixed `[TEST]`; a live one goes to the signer. Alarms on test mode as
  an email relay.
- Close cancels open requests with `account_closed`, refunds to card
  newest top-up first and records `refund_to_card`, then refuses every key
  and session. Alarms on money kept after close.
- Playwright `@critical` (C13): sign up, confirm by the local mailbox,
  copy the test key, create a request, top up in test with the fake
  checkout, see the three numbers change. It is the one path tying auth,
  dashboard and billing together, so it earns a critical slot.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Account user email | `confidential` | The user; auth Worker; plan B's admin | User | IDs only | Life of account plus 1 year |
| Password hash, MFA secret, recovery code HMACs | `restricted` | `pfp_auth` only | User | Never | Life of account |
| Session and email token HMACs | `restricted` | Identity functions; `pfp_auth` | Auth Worker | Never | Sessions 7 days after expiry; email tokens 1 day |
| Business name, website, use case, support contact | `confidential` | The user; staff (plan B) | User | IDs only | Life of account plus 1 year |
| Legal acceptances | `internal` | The user; staff | User | Audit event | 7 years |
| Ledger entries, top-ups, balances | `confidential` | The account (both auth kinds); staff | Definer functions only | IDs only | 7 years |
| Stripe customer, session and payment intent IDs | `internal` | System | `pfp_provider`, C6 | IDs | With the ledger |
| Signer name and address sent to Lob | `confidential` | Lob | System | Never | Lob's retention under its DPA; ours unchanged (90 days) |
| Signer email for `email_delivery` | `confidential` | Email Service in transit | System | Never | Unchanged (90 days) |
| Lob tracking events | `confidential` | Owning account | `pfp_provider` | IDs | With the request |
| Provider event IDs | `internal` | System | `pfp_provider` | IDs | 90 days |

- **Authn.** New public routes: `/auth/*` (Turnstile and rate limits),
  `/webhooks/stripe` and `/webhooks/lob` (signature checked before any
  database call, rate limited by connection). Everything else under
  `/dashboard/api/` needs a session. API keys unchanged, except that live
  keys can now resolve.
- **Authz.** RLS by account and mode for both kinds of caller; `pfp_auth`
  and `pfp_provider` reach rows only through definer functions scoped to
  one user, one top-up or one letter.
- **Browser.** `__Host-` cookie, `SameSite=Strict`, CSRF Origin check, CSP
  as above, frame options deny on the dashboard (the signer page keeps its
  own `frame-ancestors`).
- **SSRF.** No user URL is fetched; Stripe, Lob, Turnstile hosts are
  fixed constants.
- **Secrets.** Named under Bindings and secrets for plan B; none in the
  repo; local values from `pnpm setup:local`. Agents get no production
  secret.
- **Audit.** Signup, sign in, failed sign in, MFA change, password and
  email change, session revocation, live key issue, legal acceptance,
  freeze and unfreeze, top-up, dispute, refund to card, close: each an
  `audit_events` row through triggers or `app_audit`.
- **Breach detection.** Provider webhook signature failures and
  counter limits are logged with codes and alert Rafael by email above a
  threshold per hour; Stripe and Lob dashboards show API key use.
- **Dependencies.** None new. Turnstile's script loads from Cloudflare at
  run time on auth pages only.

## Compliance impact

- **Section 1 and 3.** Classification per the table. Lawful basis for
  account data: contract. Signer data to Lob: processing on the caller's
  instruction under our DPA with the caller.
- **Section 3, processors.** Stripe and Lob are new processors (decisions
  C2, C4, already plan 0001 decisions 7 and 12). Cloudflare Email Service
  and Turnstile are inside plan 0001 decision 14. No real personal data
  reaches any processor before Rafael approves its row; until then only
  test mode with fake data runs.
- **Section 3, subject rights.** Account export and close in C12; signer
  rights unchanged.
- **Section 4.** No hiring decision is touched.
- **Section 5.** CC6: role and identity tests, audit rows. CC7: counters
  and alerts. CC8: this plan, ASR and verification. CC9: processor rows.
- **Section 6.** No LLM calls.
- **Legal flag, raised once.** Prepaid balances that never expire are
  stored value; refund duty, unclaimed property and money transmitter
  questions are counsel point 9 in plan 0001. This plan does not change
  the answer; it only implements refunds to card on close.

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
  email and verification of creates that then fail, which the counters cap.
- **Fan-out per create:** at most 1 verification, 1 letter (plus 2
  retries of the same letter), 1 signer email, 1 `balance.low` event.
- **Caps (defaults in `platform_settings`):** letters 450 a month global,
  alert at 400, 100 per account; verifications 1,000 a month global, 200
  per account; emails 1,000 a day global, 50 per account (auth emails
  count against the global only). Alerts email Rafael at
  `OPERATOR_ALERT_EMAIL`.

## Bindings and secrets for plan B

Plan B's first deploy adds these to the `env.production` blocks and the
runbook. C13 adds their local equivalents and `worker-config.test.ts`
checks.

| Worker | Kind | Name | Value or note |
|---|---|---|---|
| `pfp-api` | service | `AUTH` | `pfp-auth` |
| `pfp-api` | Hyperdrive | `DB_PROVIDER` | login `pfp_provider_login` |
| `pfp-api` | send_email | `EMAIL` | sender `no-reply@paperfulpost.com` |
| `pfp-api` | vars | `EMAIL_FROM`, `OPERATOR_ALERT_EMAIL`, `MAIL_FROM_ADDRESS` (PO box, JSON), `TURNSTILE_SITE_KEY` | |
| `pfp-api` | secrets | `SESSION_PEPPER`, `STRIPE_SECRET_KEY_TEST`, `STRIPE_SECRET_KEY_LIVE`, `STRIPE_WEBHOOK_SECRET_TEST`, `STRIPE_WEBHOOK_SECRET_LIVE`, `LOB_API_KEY_TEST`, `LOB_API_KEY_LIVE`, `LOB_WEBHOOK_SECRET_TEST`, `LOB_WEBHOOK_SECRET_LIVE` | |
| `pfp-api` | rate limits | `RL_DASHBOARD_SESSION`, `RL_PROVIDER_WEBHOOK` | |
| `pfp-auth` | Hyperdrive | `DB_AUTH` | login `pfp_auth_login` |
| `pfp-auth` | service | `VAULT` | `pfp-vault` |
| `pfp-auth` | send_email | `EMAIL` | as above |
| `pfp-auth` | secrets | `PASSWORD_PEPPER`, `SESSION_PEPPER`, `EMAIL_TOKEN_PEPPER`, `API_KEY_PEPPER`, `TURNSTILE_SECRET_KEY` | |
| `pfp-auth` | rate limits | `RL_SIGN_UP_IP`, `RL_SIGN_IN_IP`, `RL_SIGN_IN_EMAIL`, `RL_RESET_IP`, `RL_EMAIL_LINK` | |
| `pfp-vault` | secret | `ACCOUNT_SECRET_KEK` | generated offline by Rafael, escrowed (decision 19) |

Outside Workers, for the runbook: onboard `paperfulpost.com` to Email
Service (DNS records); a Turnstile widget for `app.paperfulpost.com`;
Stripe webhook endpoints `https://app.paperfulpost.com/webhooks/stripe`
for test and live with the four event types; one Lob live webhook and one
test webhook at `https://app.paperfulpost.com/webhooks/lob` with the
letter events in C7; production `legal_documents` and `price_list` rows
once Rafael approves them; `live_mode_enabled` flipped last.

## Shared touch points with plan B

| Touch point | Plan C provides | Plan B uses or provides |
|---|---|---|
| `workers/*/wrangler.jsonc`, `scripts/setup-local.ts` | Local bindings and secrets (C13) | `env.production` blocks, runbook |
| `src/database/create-roles.sql`, `function-grants.json`, `bound-login-sessions.sql` | `pfp_auth`, `pfp_provider` | Staff roles. Both append; merge conflicts are expected and mechanical |
| `src/database/identity-helpers.sql` | Session identity (C3) | Staff identity. Recommend each puts its helpers in its feature's SQL and only the two `app_current_*` functions are shared; C3 lands first |
| Freeze | `account_freeze`, `account_unfreeze` (C4) | Staff suspension calls them; emits `account.suspended` |
| Charges | `chargeAccount` and `settleCharges(..., 'attestation_done')` in `billing-contract.ts` (C5) | Attestation settle; release line charge; admin `adjustment` |
| Close | Account side: cancel, refund to card, revoke, `closed_at`, export (C12) | Data deletion, originals, 7-year records keyed on `closed_at` |
| `src/crypto/crypto-contract.ts` TOTP and password helpers | C2 copies them from OnlyHuman | Staff MFA reuses them; whoever lands first copies |
| `src/ui/`, `src/ui/tokens.css` | Brand tokens (C9) | Staff console primitives; both append |
| `src/copy/copy-drafts.json` | Dashboard, auth and email keys | Copy approval record at first deploy |
| `src/errors/errors-shared.ts`, `src/audit/audit-shared.ts`, `src/events/events-shared.ts` | New codes, actions, `balance.low` | Their own; append only |
| Release of originals | Confirm screen with MFA step-up (C11) | `release_original` operation |

## Open decisions for Rafael

| # | Decision | Kind | Recommended default | Tradeoff | Gates units |
|---|---|---|---|---|---|
| C1 | Production prices (plan 0001 decision 12, after plan 0004): pages, minimum, creation fee, unbranded, attestation, hold, outbound letter, extra page, return envelope | blocking (prices are Rafael's) | Keep $0.50 a page, $2.00 minimum, 5 cent fee, $1.00 unbranded. Add: attestation $3.00; hold $5.00 per year; outbound letter $2.50 (covers Lob's $1.066, address page $0.101, perforation $0.06, and Stripe's share); extra page $0.20; return envelope $0.50 | Margins over Lob and Stripe at low volume; higher prices reduce early use | Live mode (production `price_list` rows); no build unit |
| C2 | Stripe as payment processor, its DPA and SOC 2 report on file, and a Stripe account in the business's name (plan 0001 decision 12) | blocking (new processor, outward account) | Yes | Standard, no monthly fee; Stripe sees account holders' names and emails | Live top-ups; C6 builds and tests on fakes and Stripe test keys meanwhile |
| C3 | Top-up amounts: $25, $100, $500, custom from $25 to $2,000 | default-proceeds | As stated | $25 keeps Stripe's $0.30 under 1.5% of the top-up; the cap limits dispute exposure per payment | none |
| C4 | Lob as outbound processor on the Developer plan, its DPA and SOC 2 report on file, and a Lob account (plan 0001 decision 7) | blocking (new processor, outward account) | Yes | No idle cost; Lob sees signer names, addresses and documents | Live mailed requests; C7 builds on the fake and Lob test keys meanwhile |
| C5 | Static IP webhooks: not offered at launch; `static_ip` stays unsettable; the relay host is chosen when the first customer asks | default-proceeds | As stated | No idle cost and no new processor now; a customer who needs fixed IPs must wait | none |
| C6 | Stripe Tax off at launch (plan 0001 decision 13) | default-proceeds | Off until an accountant says otherwise | Possible back taxes in states where the service is taxable | none |

Parent decisions still open that gate live mode, not this build: 4 (PO
box), 9 (counsel packet), 10 (domain), 14 (Cloudflare and Neon processor
rows), 19 (key escrow, now including `ACCOUNT_SECRET_KEK`), 20 (DPIA).

## ASR history

| Round | File | Verdict |
|---|---|---|

### Rebuttals

_None yet._

## Verification

| Round | File | Verdict |
|---|---|---|

## Concerns

_None yet._

## Deviations

_Filled during execution. Expected at plan time: the test signer page
login gate retired (C8); `outbound_letters` not built, Lob's letter ID in
`requests.mail_tracking_id` (C0); new error code
`page_limit_for_return_envelope` (C7)._

## Token actuals

_Appended after completion._

Estimate and ratio use input (incl. cache writes) plus output. Cache reads are
recorded separately. See `docs/process/planning.md`.

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|

## Retrospective

_Required if any ratio exceeds 1.5. See `docs/process/token-retrospective.md`._
