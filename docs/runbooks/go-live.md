# Go live: every step only Rafael can do, in order

This is the one list. Do it top to bottom. Each step is either a decision
(answer it in chat, one word is enough) or a click path with a link. Long
reference tables stay in [first-deploy.md](first-deploy.md) (the app) and
[sdk-repo/README.md](../../sdk-repo/README.md) (the SDKs); this list links
to them only for tables, never for a step.

Every value marked **save** goes in your password manager and nowhere
else. Agents never see those values.

Already settled, nothing to do: the SDKs, CLI and MCP server are MIT
licensed (`packages/` only); they publish from a new public repository,
`paperfulpost-sdks`; and production deploys run from your Mac.

## How to read the links and markers

**Links.** A link marked **prefilled** opens the form with the values
already in it; check them and click the final button. Those use URL
parameters that the vendor documents (GitHub repository, release and
fine-grained token forms; Cloudflare API token templates). Every other
link opens the right page, and the click path takes you from there.
Cloudflare drops a token permission it can't match without saying so, so
step 14 says what to check.

**Who does it.** Claude can drive the browser inside the Claude desktop
app on your Mac. Ask in this project, for example "do step 16 in my
browser". Claude stops at every sign-in and asks you to sign in on the
page. It never types a password, payment detail, 2FA code or
identity-check answer, and it never reveals or copies a secret.

- 🤖 **Claude can do it**: once you are signed in, Claude does the whole
  step in the browser.
- 🤝 **Claude fills, you finish**: Claude fills the form. You do the part
  named in the step: sign up, add 2FA or payment details, or click the
  button that reveals a secret and copy it to your password manager.
- 👤 **Only you**: a decision, a physical errand, a command in your own
  terminal (the production scripts refuse to run inside an agent session),
  or a step that shows a secret on screen from start to finish.

## Part 1: decisions

All settled on 2026-12-29 through the
[decision page](https://claude.ai/artifact/5Zfgoc9xdzAFjDHosquqcW). Kept
here as the record.

1. ✅ **Processor approvals (B1, C2).** Settled: you approved all five
   (Cloudflare, Neon, GitHub, Stripe, Lob) on 2026-12-29; the rows are in
   [processors.md](../compliance/processors.md). Nothing else blocks
   launch. If a vendor's data processing terms need a separate
   click-through rather than coming with the terms you accept at sign-up,
   🤝 Claude can find it during that vendor's step and you accept it.
2. ✅ **Test documents readable for 24 hours (B5, decision A4).** Settled:
   confirmed on 2026-12-29, by link for 24 hours, as built.
3. ✅ **Key escrow (B3).** Settled: you alone, in your password manager,
   2026-12-29.
4. ✅ **Deploys only from your Mac (B6).** Settled: you said yes on
   2026-12-29.
5. ✅ **Prices (C1).** Settled 2026-12-29 19:30 UTC: the December 15
   list. $0.50 a page, $2.00 minimum, 5 cent creation fee, $1.00
   unbranded; attestation $5.00; outbound letter $3.00 with the return
   envelope and 3 printed pages included, then $0.20 a page; hold $2.00 for
   the first year and $1.50 for each further year; release of a held
   original $8.00 plus postage, $11.97 (USPS Priority Mail Flat Rate
   Envelope, Commercial price, Notice 123 effective 2026-10-04 through
   2027-01-17). They load into production by migration
   `0025_dec15_prices` when you deploy (plan 0013); nothing to paste.
6. ✅ **Refund on close (C8).** Settled 2026-12-29: refund the balance
   minus the Stripe fee Stripe keeps.
7. ✅ **Two-factor setup without a fresh sign-in.** Settled 2026-12-29:
   accepted for v1.

## Part 2: accounts and paperwork (any order, start early)

8. 👤 **PO box (decision 4).** Rent the smallest box at the post office you
   visit most. Online start:
   [usps.com PO boxes](https://www.usps.com/manage/po-boxes.htm) > Reserve
   a PO Box. You collect the keys in person with two IDs. Send its address
   in chat; it goes on the cover sheet.
9. 🤝 **USPS Mailer ID and IV-MTR (B4).**
   [gateway.usps.com](https://gateway.usps.com) > Register (you: account
   and identity check) > business account in the company's name > Manage
   account > request a Mailer ID and Informed Visibility (IV-MTR). Claude
   can fill the business details and the two service requests. Not
   blocking: without it, no barcode prints and scans aren't pulled.
10. 👤 **Lawyer review (optional).** If you want a lawyer to read the terms
    and privacy policy you will publish, ask an agent for a short packet
    and send it. Nothing waits on it.
11. 🤝 **Stripe and Lob accounts.**
    [Stripe sign up](https://dashboard.stripe.com/register) > activate the
    account in the business's name (you: identity, bank and tax details).
    [Lob sign up](https://dashboard.lob.com/register) > Developer plan
    (you: billing). The keys come later, in steps 20 and 21.

## Part 3: deploy the app

Before you start: on your Mac, this repository on `main`,
`pnpm install --frozen-lockfile`, Node 22.18 or later, and `gh auth login`
done once. Run every command in your own terminal.

12. 🤝 **Domain.**
    [Cloudflare: onboard a domain](https://dash.cloudflare.com/?to=/:account/add-site):
    `paperfulpost.com` > Free > keep the scanned records > Continue. Copy
    the two nameservers it shows. At your registrar, replace the domain's
    nameservers with those two. Claude can do both sides, but you sign in
    to the registrar. Then
    [Account home](https://dash.cloudflare.com/) > **...** beside the
    account name > Copy account ID. That is `CLOUDFLARE_ACCOUNT_ID` (not a
    secret).
13. 🤝 **Neon.**
    [Neon: projects](https://console.neon.tech/app/projects) > New
    project: name `paperfulpost`, Postgres 16, AWS, US East (N. Virginia),
    free plan > Create. Claude can create it and read the project ID.
    - Settings > General > Project ID: `NEON_PROJECT_ID`.
    - You: dashboard > Connect: branch `main`, database `neondb`, role
      `neondb_owner`, Connection pooling off > copy: **save** as
      `NEON_OWNER_URL`.
    - You:
      [Neon: API keys](https://console.neon.tech/app/settings/api-keys) >
      Create new API key, name `pfp-deploy`: **save** as `NEON_API_KEY`.
14. 🤝 **Cloudflare on your Mac.** You: `pnpm exec wrangler login`, then
    approve in the browser. Then the
    [API token form, **prefilled**](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22access%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22access_acct%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22hyperdrive%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_r2%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_kv_storage%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22queues%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_logs%22%2C%22type%22%3A%22read%22%7D%5D&accountId=*&zoneId=all&name=pfp-owner-scripts)
    with name `pfp-owner-scripts`. Check that it lists exactly these seven
    Account permissions, and add any that is missing: Access: Apps and
    Policies Read; Access: Organizations, Identity Providers, and Groups
    Read; Hyperdrive Edit; Workers R2 Storage Edit; Workers KV Storage
    Edit; Queues Edit; Logs Read. Account Resources: Include, your
    account. Claude can do the checking. You: Continue to summary > Create
    Token, then **save** it as `PFP_CLOUDFLARE_API_TOKEN` (not
    `CLOUDFLARE_API_TOKEN`).
15. 🤖 **Staff GitHub organization.**
    [New organization](https://github.com/account/organizations/new?plan=free):
    Free, name `paperfulpost-staff`. Then
    [Authentication security](https://github.com/organizations/paperfulpost-staff/settings/security) >
    tick "Require two-factor authentication for everyone" > Save. Then
    [People](https://github.com/orgs/paperfulpost-staff/people) > Invite
    member: yourself, if you are not listed already.
16. 🤝 **Access in front of the staff console.**
    [Zero Trust](https://one.dash.cloudflare.com/): team name
    `paperfulpost`, Free plan (you: the payment method it asks for; the
    plan costs nothing).
    - [New OAuth app in the staff org](https://github.com/organizations/paperfulpost-staff/settings/applications/new):
      name `paperfulpost staff`; Homepage
      `https://paperfulpost.cloudflareaccess.com`; callback
      `https://paperfulpost.cloudflareaccess.com/cdn-cgi/access/callback`
      > Register > Generate a new client secret. Claude fills and
      registers it. You: generate the secret and paste the ID and secret
      into Cloudflare in the next step.
    - Zero Trust > Settings > Authentication > Login methods > Add new >
      GitHub: paste Client ID and secret > Save > Test.
    - 🤖 Access > Applications > Add an application > Self-hosted. Name
      `paperfulpost staff`; Session Duration 24 hours; Add public
      hostname: subdomain `staff`, domain `paperfulpost.com`, path empty.
      Login methods: turn off "Accept all available identity providers",
      tick GitHub only, Instant Auth on. Policies > Add a policy: name
      `staff organization`, Allow, Include > GitHub organization >
      `paperfulpost-staff`. Save the policy, save the application.
    - 🤖 Application > Overview > Application Audience (AUD) Tag: that is
      `ACCESS_AUD` (public). `ACCESS_TEAM_ORIGIN` is
      `https://paperfulpost.cloudflareaccess.com`.
    - You: `pnpm check:access` passes.
17. 🤖 **Email sending.**
    [Cloudflare](https://dash.cloudflare.com/) > `paperfulpost.com` >
    Email > Email Sending > Onboard domain > `paperfulpost.com`. Let it
    add SPF, DKIM and DMARC. Before confirming, DNS > Records: only one
    `v=spf1` TXT record on the apex (merge any others into it). Wait for
    Verified.
18. 🤝 **Turnstile.**
    [Turnstile](https://dash.cloudflare.com/?to=/:account/turnstile) > Add
    widget: name `paperfulpost auth`, hostname `app.paperfulpost.com`,
    Managed, pre-clearance No > Create. Claude creates it and reads the
    Site Key (public, for step 19). You: copy the Secret Key when step 22
    asks for it.
19. 👤 **Provision.** With `NEON_OWNER_URL`, `CLOUDFLARE_ACCOUNT_ID` and
    `PFP_CLOUDFLARE_API_TOKEN` in the shell: `pnpm production:provision`.
    - It prints the admin URL once: **save** as `PFP_ADMIN_URL`.
    - It asks for `ACCESS_AUD` and `ACCESS_TEAM_ORIGIN` (step 16),
      `TURNSTILE_SITE_KEY` (step 18) and `MAIL_FROM_ADDRESS`, the PO box
      on one line:
      `{"name":"Paperful Post","line1":"PO Box 123","city":"...","state":"KY","postal_code":"..."}`.
      Blank leaves one pending; rerun later. The deploy refuses until it
      is set: the legal pages and the signer cover sheet print it, and
      live requests refuse without it.
    - Tell an agent "commit the production IDs". Nothing in them is
      secret. The PO box is among them, so the site build can read it.
20. 🤝 **Stripe webhooks and keys.** Test mode first, then live.
    - 🤖 [Test webhooks](https://dashboard.stripe.com/test/webhooks)
      (live: [webhooks](https://dashboard.stripe.com/webhooks)) > Create
      an event destination: Your account, Snapshot, URL
      `https://app.paperfulpost.com/webhooks/stripe/test` (live:
      `.../stripe/live`). Events: `checkout.session.completed`,
      `checkout.session.expired`, `charge.dispute.created`,
      `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`,
      `charge.dispute.closed`, `charge.refund.updated`. Stripe has no
      prefilled form for this, so Claude filling it saves the most
      clicking.
    - You: the endpoint > Signing secret > Reveal, and
      [test API keys](https://dashboard.stripe.com/test/apikeys) (live:
      [API keys](https://dashboard.stripe.com/apikeys)) > Secret key >
      Reveal. Both go in at step 22.
    - Never refund from the Stripe dashboard. Refunds go through account
      close so the ledger stays right.
21. 🤝 **Lob webhooks and keys.**
    - 🤖 [Lob webhooks](https://dashboard.lob.com/webhooks) > Create in
      Test: URL `https://app.paperfulpost.com/webhooks/lob/test`, events
      `letter.mailed`, `letter.in_transit`, `letter.in_local_area`,
      `letter.re-routed`, `letter.processed_for_delivery`,
      `letter.delivered`, `letter.returned_to_sender`. Same in Live with
      `.../lob/live`.
    - You: each webhook's secret, and
      [API keys](https://dashboard.lob.com/settings/api-keys): the Test
      key now, the Live key once billing is verified.
22. 👤 **Secrets.** `pnpm production:secrets`. For each generated value it
    prints once: **save** it, then type `saved`. Paste vendor values when
    asked (Stripe from step 20, Lob from 21, the Turnstile secret from 18)
    and `OPERATOR_ALERT_EMAIL` (where alerts go). Blank skips; rerun any
    time a value arrives. Which values must be saved: the secrets table in
    [first-deploy.md R8](first-deploy.md#r8-secrets). Then tell an agent
    "commit the receipt public keys".
23. 👤 **Deploy.** `pnpm exec playwright install chromium` once. Then, on
    a clean `main` with all five values from steps 12 to 14 in the shell:
    `pnpm deploy:production`. It refuses anything unsafe and says why.
    The first deploy sets today as the legal pages' effective date in
    `src/site/site-launch.json`. Tell an agent "commit site-launch.json"
    before the next deploy.
24. 👤 **Your staff role.** `admin` covers every staff step:
    `pnpm staff:grant <your email> admin --production`
    🤖 Then Claude can open
    [the staff console](https://staff.paperfulpost.com), where you sign in
    with GitHub. Check that the admin sign-in alert reached
    `OPERATOR_ALERT_EMAIL`.
25. 🤝 **Smoke account.** 🤖
    [Staff console](https://staff.paperfulpost.com) > Create test account.
    You: **save** the key it shows once as `PFP_SMOKE_TEST_KEY`. Then, with
    `PFP_ADMIN_URL` in the shell,
    `pnpm admin --production feature:set <account id> traceability on`.
    Run `pnpm deploy:production` again with `PFP_SMOKE_TEST_KEY` set. This
    time it runs the end to end smoke test (request, letter, return,
    review, webhook) in test mode.

The app is now live in test mode.

## Part 4: publish the SDKs, CLI and MCP server

Tools on your Mac: Node 24 with `corepack enable pnpm`, gitleaks, uv,
rustup with `cargo install cargo-audit --locked`, and Go. Do steps 27 and
35 within a day of each other, so nobody can claim the PyPI name in
between.

26. 🤝 **npm.** [Sign up](https://www.npmjs.com/signup) (you: password,
    email check). Then avatar > Account > Two-Factor Authentication >
    Enable 2FA, "Authorization and writes" (you: scan the code).
27. 🤝 **PyPI.** [Register](https://pypi.org/account/register/) (you:
    password, email check), then
    [two-factor](https://pypi.org/manage/account/two-factor/) > Add 2FA
    with authentication application (you). 🤖
    [Publishing](https://pypi.org/manage/account/publishing/) > Add a new
    pending publisher > GitHub: project `paperfulpost`, owner
    `rafael-kennedy`, repository `paperfulpost-sdks`, workflow
    `release.yml`, environment `release` > Add.
28. 🤖 **Public repository.**
    [New repository, **prefilled**](https://github.com/new?owner=rafael-kennedy&name=paperfulpost-sdks&visibility=public):
    tick "Add a README file" > Create. Then:
    - [Actions settings](https://github.com/rafael-kennedy/paperfulpost-sdks/settings/actions) >
      "Require approval for all external contributors" > Save.
    - [Rulesets](https://github.com/rafael-kennedy/paperfulpost-sdks/settings/rules) >
      New ruleset > New branch ruleset: name `main`, Active, Add target >
      Include default branch. Tick Restrict deletions, Require a pull
      request before merging, Require status checks to pass (Add checks >
      `checks`), Block force pushes. Empty bypass list > Create.
    - [New environment](https://github.com/rafael-kennedy/paperfulpost-sdks/settings/environments/new)
      `release`: Required reviewers `rafael-kennedy`; Prevent self-review
      off; Deployment branches and tags > Selected > Add rule > Tag, `v*`
      > Save.
    - [Rulesets](https://github.com/rafael-kennedy/paperfulpost-sdks/settings/rules) >
      New ruleset > New tag ruleset: name `release tags`, Active, Include
      by pattern `v*`, tick Restrict creations, updates and deletions;
      Bypass list > Repository admin > Create.
29. 🤝 **Sync token.**
    [Fine-grained token, **prefilled**](https://github.com/settings/personal-access-tokens/new?name=sdks-sync&expires_in=90&target_name=rafael-kennedy&contents=write&workflows=write):
    name, 90 days, Contents and Workflows read and write. Claude sets
    Repository access to Only select repositories > `paperfulpost-sdks`
    (the URL can't select a repository) and checks that nothing else is
    granted. You: Generate token, then **save** it.
30. 🤝 **crates.io.** [Log in with GitHub](https://crates.io/) (you), then
    🤖 [Account settings](https://crates.io/settings/profile): add your
    email. You: click the link in the verification email.
31. 👤 **MCP registry key.** In this repository:
    `pnpm release:mcp-listing --init`. **Save** the private key as
    "paperfulpost MCP registry key", then clear the terminal scrollback.
    🤖 Claude can add the DNS record:
    [Cloudflare](https://dash.cloudflare.com/) > `paperfulpost.com` > DNS
    > Records > Add record: TXT, Name `@`, Content the printed
    `v=MCPv1; k=ed25519; p=...` line (public) > Save. Tell an agent
    "commit the MCP public key".
32. 🤝 **First sync.** You: `pnpm sdks:sync`. Read the file list, type `y`,
    paste the `sdks-sync` token. 🤖 Claude opens the printed compare URL >
    Create pull request > waits for `checks` > Merge pull request.
33. 👤 **First npm and crates.io publish.**
    [New crates.io token](https://crates.io/settings/tokens/new):
    `first-publish`, 1 day, scope `publish-new`, crate `paperfulpost` >
    Generate (keep the page open). Run `npm logout` and `cargo logout`.
    Then
    `git clone https://github.com/rafael-kennedy/paperfulpost-sdks.git`,
    and in it `pnpm release:first`. Answer `y` for each package after
    reading its file list. At `npm login`, use your browser and 2FA; at
    `cargo login`, paste the token. Afterwards:
    [crates.io tokens](https://crates.io/settings/tokens) >
    `first-publish` > Revoke.
34. 🤝 **Trusted publishers.** 🤖
    [paperfulpost on npm: settings](https://www.npmjs.com/package/paperfulpost/access) >
    Trusted Publisher > GitHub Actions: `rafael-kennedy`,
    `paperfulpost-sdks`, `release.yml`, environment `release` > Set up
    connection. Same page: Publishing access > "Require two-factor
    authentication and disallow tokens" > Update (you: the 2FA code npm
    asks for). Repeat on
    [paperfulpost-mcp](https://www.npmjs.com/package/paperfulpost-mcp/access).
    🤖 [crates.io: paperfulpost settings](https://crates.io/crates/paperfulpost/settings) >
    Trusted Publishing > Add: the same four values > Add. Turn on "trusted
    publishing only" if it is offered.
35. 🤝 **Tag 0.1.0.** 🤖
    [New release, **prefilled**](https://github.com/rafael-kennedy/paperfulpost-sdks/releases/new?tag=v0.1.0&target=main&title=v0.1.0) >
    Publish release. You:
    [release runs](https://github.com/rafael-kennedy/paperfulpost-sdks/actions/workflows/release.yml) >
    the new run > Review deployments. Check that the commit is the tip of
    `main` > tick `release` > Approve and deploy. Claude can open the run
    and show you the commit, but the approval stays with you. PyPI
    publishes; npm and crates.io skip what step 33 published.
36. 👤 **MCP listing.** In the clone: `git fetch --tags origin`,
    `git checkout v0.1.0`, `pnpm release:mcp-listing`. Answer `y`, then
    paste the MCP key. 🤖 Claude can confirm the listing at
    [the MCP registry](https://registry.modelcontextprotocol.io/).
37. 👤 **Docs site.** Only now, since the install lines name packages that
    now exist, and once the MCP key-creation feature, the optional signer
    name and your approved home page wording are on `main` (an agent tells
    you when): `pnpm deploy:production` from `main` publishes the docs at
    [app.paperfulpost.com/docs](https://app.paperfulpost.com/docs).

If a release you did not start ever appears, follow "If a release you did
not approve appears" in [sdk-repo/README.md](../../sdk-repo/README.md).

## Part 5: before live mode (real money, real mail)

38. 🤖 **Restore rehearsal (optional).** Worth doing once so a restore
    isn't new on a bad day. Nothing waits on it.
    [Neon: projects](https://console.neon.tech/app/projects) >
    `paperfulpost` > Branches > New branch from a `pre-migrate-` branch,
    with a compute > Create. SQL Editor on it:
    `select tag from __migrations order by tag desc limit 1;` and
    `select count(*) from accounts;`, then compare with `main`. Delete the
    branch the same day (Branches > **...** > Delete). These queries
    return a migration name and row counts, no personal data. Claude
    records the date and result in first-deploy.md R11.
39. 👤 **Copy.** Edit `src/copy/copy-drafts.json` (every word a user sees;
    the `[Placeholder: ...]` entries first). Whatever you don't edit ships
    as drafted.
40. 👤 **Legal documents.** When your terms and privacy policy are ready,
    ask an agent for the SQL file with the documents. Neon console > SQL
    Editor, database `neondb` > paste > Run. Prices are already loaded by
    the deploy (step 5).
    Note: USPS changes the Flat Rate Envelope price on 2027-01-17. When it
    publishes that price, ask an agent for a migration adding a dated
    `release_postage` row; until then releases are charged $11.97.
41. 👤 **Live keys.** Rerun `pnpm production:secrets` with the live Stripe
    and Lob values if you skipped them.
42. 👤 **Switch on.** `pnpm admin --production` sets `live_mode_enabled`.
    Ask an agent for the exact command once steps 8, 40 and 41 are done.
    Live requests need the PO box for returns, the documents loaded, and
    the live keys.
