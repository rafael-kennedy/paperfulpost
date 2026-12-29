# Business go-live: every step only Rafael can do, in order

This is the business half of going live: forming the company, registering
it, and opening its money accounts. The technical half is
[go-live.md](go-live.md). Do this list top to bottom. Where a step here
must happen before a step there, both lists say so, and the table in
Part 6 shows every link between them.

Facts were checked on official sites on 2026-12-29 unless a step says
otherwise. Running costs and future deadlines live in the
[deadlines tracker](https://claude.ai/artifact/5B33X7cY2dfufDt6Yf4fPR);
this file holds the steps.

## How to read the links and markers

**Links.** None of these government and banking forms accept prefilled
values in the link, so every link opens the right page and the click path
takes you from there. The values to type are in the step.

**Who does it.** Same markers as go-live.md. Claude drives the browser in
the Claude desktop app on your Mac. Ask in this project, for example "do
business step 8 in my browser". Claude stops at every sign-in. It never
types your SSN, date of birth, a password, payment details or an identity
check answer, and it never clicks a button that pays or signs.

- 🤖 **Claude can do it**: once you are signed in, Claude does the whole
  step in the browser.
- 🤝 **Claude fills, you finish**: Claude types the company details. You
  type the personal ones, pay, sign, or press the final button.
- 👤 **Only you**: a physical errand, reading your own contract, or a
  conversation.

**Required or not.**

- ⚖️ **Required by law** for a Delaware corporation run from Berea, in Madison County.
- 🔧 **Needed in practice**: no law requires it, but launch does.
- ➕ **Optional**: nothing waits on it.

## Part 1: decisions

1. ✅ **Delaware C corporation, registered in Kentucky.** Settled
   2026-12-17.
2. ✅ **Form it with Stripe Atlas ($500).** It files the charter, gets the
   EIN, issues your stock and files your 83(b). Settled 2026-12-17.
3. ✅ **Submit on January 1, 2027.** A company formed in 2026 owes a full
   2026 Delaware tax year (about $450) and 2026 tax returns. Settled
   2026-12-21.
4. ✅ **One company owns paperfulpost and OnlyHuman.** No data agreement
   between them is needed. Settled 2026-12-21.
5. ❓ **Kentucky registered agent.** On the
   [Decision desk](https://claude.ai/artifact/5Zfgoc9xdzAFjDHosquqcW):
   you at home (free, but your home address goes on the public record) or
   a commercial agent (about $50 to $125 a year). Needed by step 12.

## Part 2: before January 1

6. 👤 ➕ **Your employment agreement.** If you have a job now, read it for
   an invention assignment clause. If it could reach work you did on your
   own time and equipment, spend an hour with a startup lawyer before
   step 9, because step 9 assigns your code to the company. If you have
   no job, or the clause is limited to work for the employer, skip this.
7. 👤 🔧 **PO box.** This is [go-live step 8](go-live.md). Do it now: the
   box address goes on the terms, the privacy policy and the cover sheet.
8. 🤝 🔧 **Fill in the Atlas application, but do not submit.**
   [Create an Atlas account](https://dashboard.stripe.com/register/atlas)
   (you: email, password, 2FA). Then Claude fills these from the
   application screens and saves as it goes:

   | Field | Value |
   |---|---|
   | Company structure | Delaware C corporation |
   | Legal name | Paperfulpost, Inc. Atlas checks Delaware availability as you type. Fallback: Paperful Post, Inc. |
   | Description | Your site's home description, then one line saying the company also builds OnlyHuman, a hiring platform that uses it. Naming OnlyHuman makes its code "company-related", so Atlas assigns it |
   | Website | https://paperfulpost.com |
   | Ownership | You, 100% of founder shares. Equity pool 10% |
   | Board | You, sole director |
   | Officers | You, as President and Secretary |
   | Vesting | 4 years, 1-year cliff, start date December 9, 2026 (first OnlyHuman commit). Atlas allows up to 24 months back |

   You type: company address (your Berea street address; the IRS
   mails the EIN letter there, and it is not public), your mobile number,
   your legal name as on your ID, date of birth, SSN and home address.
   Stop on the summary page.

## Part 3: January 1, incorporate

9. 🤝 ⚖️ **Submit Atlas and pay $500.** You: open the saved application >
   summary page > Submit > pay. Delaware is closed on January 1, so the
   charter files on the next business day, Monday January 4, and that is
   the company's formation date.
10. 👤 ⚖️ **Sign what Atlas sends.** Atlas emails documents to e-sign in
    order: charter, bylaws, board consent, stock purchase and IP
    assignment, and your 83(b). Sign each as it arrives.
    **Hard deadline**: the 83(b) must reach the IRS within 30 days of the
    stock grant, about February 3. Atlas files it once you sign. A late
    83(b) cannot be fixed.
11. 🤖 **Check that the EIN arrived.** One to three business days after
    formation, with your SSN, a US address and a US phone. Claude can read
    it from the
    [Atlas dashboard](https://dashboard.stripe.com/atlas) and confirm the
    company name and formation date match.

## Part 4: once Delaware files (around January 4 to 7)

12. 🤝 ⚖️ **Kentucky certificate of authority ($90).** Needs step 5.
    [KY FastTrack: foreign entity](https://web.sos.ky.gov/FastTrack/filefbe.aspx)
    > Entity type: Profit corporation. Claude fills: exact name as on the
    Delaware charter, state Delaware, formation date, perpetual duration,
    principal office mailing address (the PO box), the registered agent
    and Kentucky street address from step 5, and you as director and
    officer. You: sign and pay. Kentucky treats you as doing business
    from this date, so the company files Kentucky returns for 2027.
    [Form PDF, for reference](https://web.sos.ky.gov/forms/corp/FBE-Certificate%20of%20Authorization_Foreign%20Business%20Entity.pdf).
13. 🤝 🔧 **Bank account.** In the
    [Atlas dashboard](https://dashboard.stripe.com/atlas) > Banking >
    apply for Stripe Treasury within 7 days of forming, for the $500
    credit. Claude fills the company details. You: identity questions and
    submit. If Treasury is not offered, use Mercury instead; Claude fills
    that application the same way. Keep company money only here: mixing
    it with yours weakens the protection the corporation gives you.
14. 🤝 🔧 **Stripe payments.** This replaces the Stripe sign-up in
    [go-live step 11](go-live.md): Atlas already made the account. Open
    the Atlas "your company is incorporated" email > Activate payments, or
    Atlas dashboard > Payments. Most fields are prefilled. You: bank
    account for payouts (step 13), identity, and submit. Claude can then
    set the statement descriptor to `PAPERFULPOST` and the support email
    to hello@paperfulpost.com in
    [Settings > Business > Public details](https://dashboard.stripe.com/settings/public).
15. 🤝 ⚖️ **Kentucky Department of Revenue.** Needs the EIN (step 11) and
    step 12. [MyTaxes](https://mytaxes.ky.gov/) > Register a new business
    (you: account and identity). Claude fills the business details. Ask
    for corporation income tax and limited liability entity tax (Form
    720). Leave withholding off until you pay a salary. Sales tax: see
    step 19 first; if the answer is yes, add a sales and use tax account
    here.
16. 🤝 ⚖️ **Berea and Madison County business licenses.** Both tax
    the same net profit, so register with both before doing business.
    These steps assume your home is inside Berea city limits; if it is
    outside, skip the Berea half and tell Claude, and the county half
    covers you.
    - **Berea ($25, one time).**
      [Berea financial forms](https://bereaky.gov/government/city-departments/finance-department/financial-forms/)
      > Business License Application. Claude can fill the PDF for you to
      sign. Return it with $25 to the Finance Department, 212 Chestnut St,
      Berea, KY 40403, (859) 986-7218. The license renews each year when
      you file the net profit return: 2% of net profit earned in Berea,
      $25 minimum, due April 15
      ([Berea net profit fee](https://bereaky.gov/government/city-departments/finance-department/net-profit-license-fee/)).
      A 2% payroll fee applies only once you pay wages.
    - **Madison County ($50, one time).** Madison County Planning and
      Development > New Business License Application, online, with
      payment (you: payment). Claude fills the business details. The
      county's occupational tax is 1% of net profit, due April 15 with a
      copy of the federal return
      ([county ordinance 06-18](https://cc.madisoncountyky.us/CountyWeb/dist/saas/Ordinances/2006-18.pdf),
      [license ordinance 2022-11](https://cc.madisoncountyky.us/CountyWeb/dist/saas/Ordinances/2022-11.pdf)).
      When you call, ask one thing: whether the $50 license applies
      inside Berea city limits, since Berea issues its own.
17. 👤 ⚖️ **Berea home occupation permit.** In Berea, a home business is a
    conditional use in every residential district: you apply to Codes
    and Planning, the Board of Adjustment holds a hearing, and neighbors
    get written notice 14 days before. Rules that matter to you: at most
    one non-family employee, no more than 25% of the home's floor area,
    no outside sign over 6 square feet, nothing visible from the street
    ([Berea development ordinance, section 408.B](https://bereaky.gov/wp-content/uploads/2025/04/2024-Land-Management-and-Development-Ordinance-Updated-APR-2025.pdf)).
    Mail intake and paper storage fit inside those rules. The fee is in
    the ordinance's Appendix I, which I could not read. Call Codes and
    Planning first and ask whether an office with no visitors still needs
    the hearing; some cities waive it. Allow a month for the hearing, so
    start in early January.
18. 🤖 **Update the company details everywhere.** Claude replaces the
    placeholders in the terms, privacy policy and data processing
    addendum with the exact legal name and the PO box, and records the
    formation date in the tracker.

## Part 5: optional, any time

19. 👤 ➕ **One question for an accountant.** "Is a paperfulpost request
    taxable in Kentucky as prewritten computer software access, and do I
    need a sales tax permit?" Kentucky has taxed that category at 6% since
    2023; a hosted API may fall under it and the mail handling may not.
    If yes, step 15 adds the account and Stripe Tax can collect it. The
    same accountant can do the 2027 returns.
20. 👤 ➕ **Lawyer review of the legal pages.** Only if you want it. Nothing
    waits on it.
21. 👤 ➕ **Insurance.** General liability and cyber cover. Not required by
    law. Some enterprise buyers ask for a certificate before signing.
22. ✅ **Beneficial ownership report.** Nothing to do: FinCEN exempted US
    companies permanently in August 2026.

## Part 6: where this list and go-live.md meet

| go-live.md step | Waits for business step | Why |
|---|---|---|
| 8, PO box | Nothing | Business step 7 is the same errand. Do it first: steps 12 and 18 need the address |
| 9, USPS Mailer ID | 9 (company formed) | The USPS business account is in the company's name |
| 11, Stripe | 13 and 14 | Atlas creates the Stripe account. Do not sign up separately, or you will have two |
| 11, Lob | 13 | Lob bills the company card |
| 12 to 37, domain, Cloudflare, Neon, GitHub, npm, PyPI, crates.io | Nothing | Free plans in your name are fine. Move billing to the company card once you pay for any of them |
| 40, prices and legal documents | 18 | The documents name the company and its address |
| 42, live mode | 9, 12, 14, 15 and 16 | Live mode takes real money in the company's name, in Kentucky |

## Part 7: deadlines this creates

| Date | What | Required |
|---|---|---|
| About Feb 3, 2027 | 83(b) at the IRS (Atlas files once you sign) | ⚖️ Hard deadline, no fix if missed |
| Jan 1, 2028 | Delaware registered agent renews through Atlas, $100 | ⚖️ |
| Mar 1, 2028 | Delaware annual report ($50) and franchise tax for 2027. File by the assumed par value method: minimum $400. The default notice will show a huge number; ignore it | ⚖️ $200 late fee plus 1.5% a month |
| Apr 15, 2028 | Federal Form 1120 and Kentucky Form 720 for 2027 | ⚖️ |
| Apr 15, 2028 | Berea net profit return (2%, $25 minimum) and Madison County occupational tax return (1%) for 2027 | ⚖️ |
| Jan 1 to Jun 30, 2028 | Kentucky annual report, $15. Missing it loses the certificate of authority | ⚖️ |

Sources: [Atlas](https://docs.stripe.com/atlas/signup),
[Atlas pricing](https://stripe.com/pricing),
[Atlas equity terms](https://docs.stripe.com/atlas/equity-terms),
[Delaware franchise tax](https://corp.delaware.gov/frtax/),
[Kentucky annual reports](https://sos.ky.gov/bus/business-filings/Pages/Annual-Reports.aspx),
[Kentucky DOR registration](https://revenue.ky.gov/Business/Pages/Register-Business.aspx),
[Berea finance](https://bereaky.gov/government/city-departments/finance-department/financial-forms/),
[Madison County occupational tax](https://cc.madisoncountyky.us/CountyWeb/dist/saas/Ordinances/2006-18.pdf),
[FinCEN rule](https://www.mofo.com/resources/insights/260820-fincen-ends-beneficial-ownership-reporting).
