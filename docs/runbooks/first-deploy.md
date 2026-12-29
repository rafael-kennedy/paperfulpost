# First production deploy: the steps only Rafael can do

Plan: [docs/plans/0007-paperfulpost-exec-b/plan.md](../plans/0007-paperfulpost-exec-b/plan.md)
(section "Runbook: steps only Rafael can do"). Step IDs R1 to R12 match
that table.

Every step here needs an account, a credential or a decision that only
Rafael holds. Agents never run these steps and never see the values they
produce, except the public IDs that R7 and R8 write into the repository
for an agent to commit.

Dashboards change their labels from time to time. Each step says what it
is for, so if a label differs, pick the option that does that.

## Before you start

You need, on your own machine:

- This repository on `main`, `pnpm install --frozen-lockfile` done.
- Node 22.18 or later and pnpm (as in `package.json`).
- The GitHub CLI, signed in once: `gh auth login` (the deploy asks GitHub
  whether the commit passed CI).
- A password manager. Every value below marked "save" goes there and
  nowhere else: not in a file in this repository, not in a shell profile,
  not in a chat with an agent.

Shell values, loaded only for the session that needs them, then the
terminal closed:

| Name | What | Where it comes from | Used by |
|---|---|---|---|
| `NEON_OWNER_URL` | Neon owner connection string | R3 | provision, migrate, deploy, `staff:grant --production` |
| `NEON_API_KEY` | Neon API key | R3 | migrate, deploy |
| `NEON_PROJECT_ID` | Neon project ID (not secret) | R3 | migrate, deploy |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID (not secret) | R2 | provision, deploy, `check:access` |
| `PFP_CLOUDFLARE_API_TOKEN` | Scoped Cloudflare API token | R4 | provision, deploy, `check:access` |
| `PFP_ADMIN_URL` | The `pfp_admin_login` URL | R7 (shown once) | `pnpm admin --production` |
| `PFP_SMOKE_TEST_KEY` | Test key of the smoke account | R10 | deploy (smoke test) |

The production scripts refuse to run when `CI`, `GITHUB_ACTIONS` or
`CLAUDECODE` is set, so they cannot run in CI or inside an agent session.
Run them in your own terminal, not in a terminal an agent opened.

## R1: decisions

Decide plan B's open decisions B1, B3, B5 and B6 (B2 and B4 can follow),
and plan C's C2 (processor rows) before any public traffic. B5 (test
documents readable by their link holder for 24 hours) must be decided
before any test document is reachable on the internet.

## R2: domain and Cloudflare account

1. Confirm `paperfulpost.com` is registered to the business.
2. Cloudflare dashboard (dash.cloudflare.com), **Account home**, **Onboard
   a domain** (or **Add**, **Connect a domain**). Enter `paperfulpost.com`,
   choose **Free**, keep the scanned DNS records, **Continue**.
3. Copy the two nameservers Cloudflare shows. At your registrar, replace
   the domain's nameservers with those two. DNS can take hours; continue
   with other steps meanwhile.
4. Account ID: **Account home**, the **...** menu beside the account name,
   **Copy account ID**. This is `CLOUDFLARE_ACCOUNT_ID` (not a secret).

## R3: Neon project

1. console.neon.tech, **New project**. Name `paperfulpost`, Postgres
   version **16** (what local development and CI run), cloud **AWS**,
   region **US East (N. Virginia)**, free plan. **Create**.
2. Project ID: the project, **Settings**, **General**, **Project ID**.
   This is `NEON_PROJECT_ID`.
3. Owner URL: the project dashboard, **Connect**. Branch `main` (or
   `production`, the default branch), database `neondb`, role
   `neondb_owner`, **Connection pooling off**. Copy the connection
   string. Save it as `NEON_OWNER_URL`. (Provisioning strips `-pooler`
   from the host anyway, since Hyperdrive pools itself.)
4. API key: your avatar, **Account settings**, **API keys**, **Create new
   API key**, name `pfp-deploy`. Save it as `NEON_API_KEY`.
5. History: the project, **Settings**, **Storage** (or **Instant
   restore**). Note the restore window your plan gives. The deploy's
   `pre-migrate-` branches cover 7 days regardless.

Nothing goes in GitHub.

## R4: Cloudflare credentials on your machine

1. In the repository: `pnpm exec wrangler login`, approve in the browser.
   The deploy and secrets scripts use this login for `wrangler deploy` and
   `wrangler secret`.
2. Scoped API token for the REST calls (wrangler's login does not carry
   the Access and Logpush read scopes): dashboard, your avatar, **My
   Profile**, **API Tokens**, **Create Token**, **Create Custom Token**,
   **Get started**. Name `pfp-owner-scripts`. Permissions, all
   **Account**:
   - **Access: Apps and Policies**: Read
   - **Access: Organizations, Identity Providers, and Groups**: Read
   - **Hyperdrive**: Edit
   - **Workers R2 Storage**: Edit
   - **Workers KV Storage**: Edit
   - **Queues**: Edit
   - **Logs**: Read

   **Account Resources**: Include, your account. **Continue to summary**,
   **Create Token**. Save it as `PFP_CLOUDFLARE_API_TOKEN`. Do not name it
   `CLOUDFLARE_API_TOKEN`: wrangler would then use it in place of your
   login, and it lacks the deploy permissions.

## R5: GitHub organization for staff

1. github.com, **+** (top right), **New organization**, **Free**. Name it,
   for example `paperfulpost-staff`. Staff accounts only.
2. The organization, **Settings**, **Authentication security**, tick
   **Require two-factor authentication for everyone in the organization**,
   **Save**.
3. **People**, **Invite member**: yourself, if you are not listed already.

## R6: Access in front of the staff console

1. Dashboard, **Zero Trust**. First time: choose a team name (for example
   `paperfulpost`) and the **Free** plan (it asks for a payment method; the
   plan costs nothing).
2. GitHub login method:
   1. In GitHub: the staff organization, **Settings**, **Developer
      settings**, **OAuth Apps**, **New OAuth App**. Application name
      `paperfulpost staff`; Homepage URL `https://<team>.cloudflareaccess.com`;
      Authorization callback URL
      `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`.
      **Register application**, **Generate a new client secret**.
   2. Zero Trust, **Settings**, **Authentication**, **Login methods**,
      **Add new**, **GitHub**. Paste the Client ID and Client secret,
      **Save**, then **Test** and sign in.
3. The application: **Access**, **Applications**, **Add an application**,
   **Self-hosted**.
   - Application name `paperfulpost staff`; **Session Duration** `24 hours`
     (no longer).
   - **Add public hostname**: subdomain `staff`, domain
     `paperfulpost.com`, **path empty** (the whole host, assets included).
   - **Login methods**: turn off **Accept all available identity
     providers**, tick **GitHub** only (One-time PIN unticked). Turn on
     **Instant Auth**.
   - **Policies**, **Add a policy**: name `staff organization`, action
     **Allow**, **Include**, selector **GitHub organization**, value your
     staff organization's name, login method GitHub. No other rule.
     **Save**.
   - **Save** the application.
4. AUD tag: the application, **Overview** (or **Basic information**),
   **Application Audience (AUD) Tag**. This is `ACCESS_AUD` (public).
5. Team origin: **Settings**, **Custom Pages** (or **General**), **Team
   domain**: `<team>.cloudflareaccess.com`. `ACCESS_TEAM_ORIGIN` is
   `https://<team>.cloudflareaccess.com`.
6. **Logs**, **Access**: note how long Access keeps login logs on your
   plan, and write it in the processor record.
7. Check it from the repository: `pnpm check:access` (needs
   `CLOUDFLARE_ACCOUNT_ID` and `PFP_CLOUDFLARE_API_TOKEN`). It fails
   unless GitHub is the only login, the one organization is the only
   include rule, the session is at most 24 hours, and the application
   covers the whole host. The deploy runs the same check.

## R6b: Email, Turnstile, Stripe, Lob

### Email Service (sending from `no-reply@paperfulpost.com`)

1. Dashboard, the `paperfulpost.com` zone, **Email**, **Email Sending**,
   **Onboard domain** (or **Get started**), domain `paperfulpost.com`.
2. Let it add the DNS records (SPF, DKIM, DMARC). Before confirming, open
   **DNS**, **Records** and check there is only one SPF (`v=spf1`) TXT
   record on `paperfulpost.com`: if the apex website or another mail
   service already has one, merge the `include:` parts into one record.
   Check the MX records do not clash with the website's mail.
3. Wait for the domain to show **Verified**.

### Turnstile (bot check on sign up and sign in)

1. Dashboard, **Turnstile**, **Add widget**. Name `paperfulpost auth`,
   hostname `app.paperfulpost.com`, widget mode **Managed**,
   pre-clearance **No**. **Create**.
2. **Site Key**: entered at R7 when asked for `TURNSTILE_SITE_KEY`
   (public).
3. **Secret Key**: entered at R8 when asked for `TURNSTILE_SECRET_KEY`.

### Stripe (account in the business's name, decision C4)

Do each step twice: first in **Test mode** (toggle top right), then live.

1. **Developers**, **API keys**, **Secret key**, **Reveal**. Entered at R8
   as `STRIPE_SECRET_KEY_TEST` (`sk_test_...`), then
   `STRIPE_SECRET_KEY_LIVE` (`sk_live_...`).
2. **Developers**, **Webhooks** (in Workbench: **Webhooks**, **Create an
   event destination**). Events from **Your account**, payload style
   **Snapshot**, endpoint URL
   `https://app.paperfulpost.com/webhooks/stripe/test` in test mode and
   `https://app.paperfulpost.com/webhooks/stripe/live` in live mode.
   Events:
   - `checkout.session.completed`
   - `checkout.session.expired`
   - `charge.dispute.created`
   - `charge.dispute.funds_withdrawn`
   - `charge.dispute.funds_reinstated`
   - `charge.dispute.closed`
   - `charge.refund.updated`
3. The endpoint, **Signing secret**, **Reveal**. Entered at R8 as
   `STRIPE_WEBHOOK_SECRET_TEST` (`whsec_...`), then
   `STRIPE_WEBHOOK_SECRET_LIVE`.
4. Never refund from the Stripe dashboard: refunds go through account
   close, so the ledger stays right.

### Lob (Developer plan, decision C4)

1. dashboard.lob.com, **Settings**, **API Keys**. The **Test** key
   (`test_...`) is entered at R8 as `LOB_API_KEY_TEST`; the **Live** key
   (`live_...`, shown once billing and verification are done) as
   `LOB_API_KEY_LIVE`.
2. **Webhooks**, **Create**, in the **Test** environment: URL
   `https://app.paperfulpost.com/webhooks/lob/test`, events
   `letter.mailed`, `letter.in_transit`, `letter.in_local_area`,
   `letter.re-routed`, `letter.processed_for_delivery`,
   `letter.delivered`, `letter.returned_to_sender`. Copy its secret:
   `LOB_WEBHOOK_SECRET_TEST` at R8.
3. The same in **Live**, URL `https://app.paperfulpost.com/webhooks/lob/live`
   (the Developer plan allows one live webhook):
   `LOB_WEBHOOK_SECRET_LIVE`. `letter.mailed` may need a paid edition; the
   others are enough to track a letter.
4. On the first live event, tell an agent whether Lob's signature
   timestamp was in seconds or milliseconds (the code accepts both).

### Production prices and legal documents

Production `price_list` and `legal_documents` rows are loaded once you
approve the prices (decision C1) and the documents (counsel). No script
loads them yet: ask an agent for a reviewed SQL file, then run it in the
Neon console, the project, **SQL Editor**, database `neondb`. Live mode
(`live_mode_enabled`) is switched on last, after everything else here.

## R7: provision

With `NEON_OWNER_URL`, `CLOUDFLARE_ACCOUNT_ID` and
`PFP_CLOUDFLARE_API_TOKEN` in the shell:

```
pnpm production:provision
```

It creates, or finds if they exist:

- R2 bucket `pfp-documents` (location hint `enam`, no versioning).
- KV namespaces `pfp-outbox-state`, `pfp-deadlines`, `pfp-ops-alerts`.
- Queues `pfp-webhooks`, `pfp-webhooks-dlq`, `pfp-tasks`, `pfp-tasks-dlq`
  (4 days retention).
- The database schema (first run only; later migrations run in the
  deploy, after a restore point).
- One login per Worker role (`pfp_app_login`, `pfp_public_login`,
  `pfp_queue_webhooks_login`, `pfp_staff_login`, `pfp_deadlines_login`,
  `pfp_purge_login`, `pfp_auth_login`, `pfp_provider_login`), each with a
  random password that is never printed, and one Hyperdrive config of
  the same name per login, caching off.
- `pfp_admin_login`: its URL is printed **once**. Save it as
  `PFP_ADMIN_URL`. If it is lost, `pnpm production:provision
  --renew-admin-url` sets a new password and prints the new URL.

It then asks for the public values it cannot create (blank leaves one
pending for a later run):

| Asked for | Value |
|---|---|
| `ACCESS_AUD` | R6 step 4 |
| `ACCESS_TEAM_ORIGIN` | R6 step 5 |
| `TURNSTILE_SITE_KEY` | R6b Turnstile |
| `MAIL_FROM_ADDRESS` | The PO box (parent decision 4) as JSON on one line: `{"name":"Paperful Post","line1":"PO Box 123","city":"...","state":"KY","postal_code":"40403"}` |

It writes `workers/production-ids.json` and fills the `pending:` values in
`workers/*/wrangler.jsonc`. None of that is secret: ask an agent to
commit both. Run it again whenever a value was left pending; it changes
nothing that exists.

## R8: secrets

```
pnpm production:secrets
```

It lists each deployed Worker's secret names (never values) and decides
per name:

- Held by every Worker that needs it: nothing.
- Held by none: a generated value is printed **once**; save it, type
  `saved`, and it is put on every Worker that needs it. A vendor value
  (Stripe, Lob, Turnstile) or `OPERATOR_ALERT_EMAIL` is asked for (vendor
  values hidden); blank skips it until the next run.
- Held by some Workers and missing on others (a new Worker): paste the
  saved value; it is never generated again, since a new value would split
  the secret. Blank stops the run.

| Secret | Workers | Save it? |
|---|---|---|
| `DOCUMENT_KEK`, `ACCOUNT_KEY_KEK`, `ACCOUNT_SECRET_KEK`, `WEBHOOK_SECRET_KEK` | vault | Yes: losing one loses documents, account keys, MFA secrets or endpoint secrets |
| `RECEIPT_KEY_LIVE`, `RECEIPT_KEY_TEST` | vault | Yes. The public halves are added to `src/receipts/receipt-public-keys.json`; ask an agent to commit it before the next deploy |
| `PAGE_CODE_PEPPER` | api, staff | Yes: losing it orphans pages in the mail |
| `API_KEY_PEPPER` | api, auth, staff | Recommended |
| `SIGNER_LINK_PEPPER` | api, files | Recommended |
| `SIGNER_SESSION_KEY` | api | Recommended |
| `SESSION_PEPPER` | api, auth | Recommended |
| `PASSWORD_PEPPER` | auth | Yes: losing it makes every password unusable |
| `FILES_LINK_SIGNING_KEY` | api, files | Only to add a Worker later |
| `STAFF_FILES_LINK_KEY` | staff, files | Only to add a Worker later |
| `EMAIL_TOKEN_PEPPER`, `SIGNUP_LINK_KEY` | auth | No |
| `TURNSTILE_SECRET_KEY` | auth | Kept by Cloudflare |
| `STRIPE_SECRET_KEY_TEST`, `STRIPE_SECRET_KEY_LIVE`, `STRIPE_WEBHOOK_SECRET_TEST`, `STRIPE_WEBHOOK_SECRET_LIVE` | api | Kept by Stripe |
| `LOB_API_KEY_TEST`, `LOB_API_KEY_LIVE`, `LOB_WEBHOOK_SECRET_TEST`, `LOB_WEBHOOK_SECRET_LIVE` | api | Kept by Lob |
| `USPS_MAILER_ID`, `USPS_SERVICE_TYPE_ID`, `USPS_ROUTING_CODE` | api | Not credentials. Blank until USPS gives a Mailer ID; without it no barcode is printed. The service type is the 3-digit code for our mail class; the routing code (the PO box ZIP) is optional |
| `IV_MTR_CREDENTIALS` | deadlines | Kept by USPS. One line: `{"username":"...","password":"..."}` of the USPS business gateway account that has IV-MTR; blank skips the nightly scan pull |
| `OPERATOR_ALERT_EMAIL` | api, auth, webhooks, deadlines, staff | Not a credential: the address operator alerts go to |

A Worker that was never deployed is created as an empty draft by its
first secret, then replaced by the deploy. Rerun R8 whenever a vendor
secret arrives or a new Worker is added.

## R9: your staff roles

After the staff Worker is deployed, with `NEON_OWNER_URL` in the shell:

```
for r in receiver verifier attester custodian admin; do pnpm staff:grant <your email> $r --production; done
```

Open `https://staff.paperfulpost.com`, sign in with GitHub, and confirm
the admin sign-in alert reached `OPERATOR_ALERT_EMAIL`.

If the console later refuses your sign-in because your GitHub account
changed, run `pnpm staff:grant <your email> admin --rebind --production`
and sign in again.

## R10: smoke account

On the staff console, **Create test account** (or sign up at
`https://app.paperfulpost.com`). Save the test key shown once as
`PFP_SMOKE_TEST_KEY`. Then, with `PFP_ADMIN_URL` in the shell:

```
pnpm admin --production feature:set <account id> traceability on
```

No KEK or pepper is pasted anywhere for this. The smoke test needs the
feature (it checks a receipt) and the production price rows. To run it
without deploying, with `PFP_SMOKE_TEST_KEY` in the shell:

```
pnpm exec playwright test e2e/production-smoke.e2e.ts --trace off
```

## R10b: deploy

After each merge you want live, from a clean `main` that has passed the
`ci` workflow on GitHub, with `NEON_OWNER_URL`, `NEON_API_KEY`,
`NEON_PROJECT_ID`, `CLOUDFLARE_ACCOUNT_ID` and `PFP_CLOUDFLARE_API_TOKEN`
in the shell, and `PFP_SMOKE_TEST_KEY` from R10 on (without it the
smoke test does not run and the deploy says so). The smoke test drives a
browser, so run `pnpm exec playwright install chromium` once:

```
pnpm deploy:production
```

In order, it:

1. Refuses unless the checkout is `main`, clean, equal to `origin/main`,
   and that commit has a passed `ci` run.
2. Refuses if any Worker it would deploy still has a `pending:` value;
   skips a Worker whose code is not written yet, and refuses if a
   deployed Worker binds a skipped one.
3. Deletes `pre-migrate-` Neon branches older than 7 days.
4. Builds the apps and the docs (served at
   `app.paperfulpost.com/docs`); runs the Logpush check (no job may export
   Workers trace events) and the Access check.
5. Creates the restore point: Neon branch `pre-migrate-<commit>`, no
   compute, expiring in 7 days.
6. Applies migrations and definitions as the owner, printing migration
   names only.
7. Deploys vault, pdf, auth, webhooks, deadlines, files, staff, api, in
   that order.
8. Runs the smoke test and, if it passes, deletes the restore point.
   Without `PFP_SMOKE_TEST_KEY` (the first deploy, before R10) it does not
   run, the restore point stays and Neon removes it after 7 days.

`pnpm production:migrate` runs steps 3, 5 and 6 alone, for a migration
that must land before code.

## Rollback

- A Worker: dashboard, **Workers & Pages**, the Worker (for example
  `pfp-api`), **Deployments**, the previous version, **Rollback**.
  Migrations are expand-then-contract, so the previous code still runs
  on the migrated schema.
- Data: the restore point. Neon console, the project, **Branches**,
  `pre-migrate-<commit>` holds the data as it was before the migration.
  Before touching `main`, ask an agent for a restore plan: restoring
  changes the database host the Hyperdrive configs point at, unless you
  use **Branches**, the default branch, **Restore**, a time just before
  the deploy (within your plan's restore window, R3 step 5).

## R11: restore rehearsal (once, before live mode)

1. Neon console, **Branches**, **New branch**. Parent: a
   `pre-migrate-` branch from the last 7 days (or the default branch with
   **Past data** at a chosen time). Include a compute. **Create**.
2. **Connect** to the new branch as `neondb_owner` in the **SQL Editor**
   and run `select tag from __migrations order by tag desc limit 1;` and
   a count of a few tables (for example `select count(*) from accounts;`).
   Compare with the default branch.
3. Delete the new branch the same day (**Branches**, the branch, **...**,
   **Delete**).
4. Record the date and the result here, below, as the restore evidence.

| Date | Branch | Result |
|---|---|---|

## R12: copy

Approve the copy keys you want shown in production. Placeholder copy
keeps test mode usable meanwhile.

## Live mode

Live mode also needs plan C's gates and parent decisions 9 (counsel
packet), 12 (prices) and 20 (DPIA). Switch `live_mode_enabled` on last.
