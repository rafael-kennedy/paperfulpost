# Security, privacy and compliance checklist

Used by plan authors in the Security, Privacy and Compliance sections, and by
ASR reviewers. Each section says when it applies.

This is an engineering checklist, not legal advice. Laws in this space change
often. When a plan depends on a specific legal requirement, the author checks
its current text and status at plan time and cites the source in the plan. A
"needs a lawyer" flag names the specific provision and the concrete question,
per `docs/process/escalation.md`; otherwise it is an ordinary open decision.

## 1. Data classification

Every field a plan touches gets one class.

| Class | Examples | Rules |
|---|---|---|
| `public` | Published job posts, company name | No restrictions |
| `internal` | Pipeline stage names, feature flags | Authenticated tenant users only |
| `confidential` | Candidate name, email, phone, resume, interview notes, compensation | Tenant-scoped; access logged; never in logs, URLs, analytics, error reports or LLM prompts sent outside approved processors |
| `restricted` | Government IDs, background check results, protected characteristics (race, sex, age, disability, veteran status, etc.), health data, EEO self-identification | Everything for `confidential`, plus: stored separately or encrypted at field level, never visible to hiring decision makers unless the law requires it, explicit retention period, explicit justification in plan |

Classification lives in code next to the field definition, in the form fixed
by `docs/architecture/conventions.md`, so a grep for the class name finds
every field of that class.

## 2. Security (always applies)

- Authentication: which routes are public, and why. Credential storage,
  session lifetime and revocation. MFA required for staff and admin roles.
- Authorization: every read and write checks tenant and role. Default deny.
  Any new endpoint touching `confidential` or `restricted` data has a test
  with a cross-tenant access attempt. Any endpoint touching `restricted` data
  also has a same-tenant wrong-role test (for example, a hiring manager
  reading EEO data).
- Encryption: TLS in transit everywhere; encryption at rest for every data
  store and backup; field-level encryption for `restricted`.
- Browser: CSRF protection on state-changing requests; security headers
  (CSP, HSTS, frame options).
- SSRF: any server-side fetch of a user-supplied URL (portfolio links, ATS
  imports) goes through an allowlist or a sandboxed fetcher.
- Input validation at every boundary, with a schema, before any use.
- Injection: no string-built queries, no unescaped HTML, no shell or eval of
  user input.
- File uploads (resumes): size and type limits, content sniffing, malware
  scanning decision, no serving uploads from the app origin.
- Secrets: never in the repo, logs, or client bundles. Named in the plan by
  their config key, not value.
- Dependencies: new dependencies are named in the plan with a reason. Prefer
  none. Supply chain: lockfile committed, vulnerability scan in CI, install
  scripts off unless allowlisted, a known-vulnerable dependency is fixed or
  has a dated exception in the plan.
- Rate limiting and abuse: any unauthenticated endpoint, any endpoint that
  sends email or calls a paid API.
- Logging: security-relevant events (login, permission change, export, delete,
  access to `restricted`) go to an audit log. Logs contain IDs, not PII. The
  audit log is append-only to the application, with a stated retention.
- Agent and tooling access: development agents and CI get no read access to
  production personal data. Production debugging uses IDs and aggregate
  queries. A plan names any deploy or secret access its work needs. Any
  exception is a blocking open decision for Rafael.
- Incident response: a plan that adds a data store or external integration
  says how a breach of it would be detected.

## 3. Privacy (applies when personal data is touched)

- Purpose: why each field is collected. Collect the minimum.
- Lawful basis per purpose (GDPR and similar). Consent is often not a valid
  basis in employment contexts; say which basis applies.
- Consent and notice: what the person was told, and where that is recorded.
- DPIA: high-risk processing (automated assessment of candidates, large-scale
  `restricted` data, monitoring) needs a data protection impact assessment.
  It is a `blocking` open decision for any unit that processes real personal
  data; work on fake data may proceed.
- Breach notification: who is notified, by whom, within what window, for the
  data the plan touches.
- Retention: how long, and what deletes it. No "forever" without a reason.
- Data subject rights: can the record be exported and deleted on request,
  including from backups within the stated window, derived data, search
  indexes and caches?
- Processors: any third party that receives personal data is in
  `docs/compliance/processors.md`. A new processor is a blocking open
  decision for Rafael; only his approval adds a row.
- Cross-border transfer: where data is stored and processed.

## 4. HR and employment law (applies to candidate or employee data, and to anything that affects who gets hired)

Regimes to consider. The author checks current applicability; this list is a
prompt, not a determination.

- **Anti-discrimination** (US: Title VII, ADEA, ADA and state equivalents; UK
  Equality Act; EU equivalents). Features must not filter, rank or expose
  candidates on protected characteristics or obvious proxies (graduation year
  as age proxy, names, photos, addresses as race proxy).
- **Accessibility**: candidate-facing flows must be usable with assistive tech
  (ADA, and WCAG as the working standard). Reasonable accommodation requests
  must have a path.
- **Automated decision tools and AI in hiring.** Any feature that scores, ranks,
  filters or recommends candidates using automation may trigger bias audit,
  notice, opt-out or human-review duties (examples: NYC Local Law 144, Illinois
  AI Video Interview Act, Colorado AI Act, EU AI Act high-risk category for
  recruitment, GDPR Article 22). Such features are an automatic open decision
  for Rafael, and a "human first" product should default to a human making the
  decision.
- **Background and credit checks** (US FCRA and state ban-the-box and fair
  chance laws): disclosure, authorization, adverse action process, timing
  restrictions.
- **Salary history bans and pay transparency** laws: what may be asked, what
  must be posted.
- **Record retention**: employment law often requires keeping applicant
  records for a minimum period, which can conflict with deletion requests.
  Plans touching deletion must state how that conflict resolves.
- **EEO data** (voluntary self-identification): collected separately, never
  shown to decision makers, used only for aggregate reporting.
- **Privacy law for candidates and employees**: GDPR, UK GDPR, CCPA/CPRA
  (which covers applicants and employees), and others by location.
- **Employee records**: medical and leave records kept separate from
  personnel files; statutory retention periods for payroll, I-9 style
  eligibility documents and personnel records.

## 5. SOC2 evidence (always applies)

SOC2 is evidence that controls exist and operate. Plans should leave evidence
behind, not just controls. Common hooks, by trust services criterion:

- **CC6 (logical access)**: role definitions in code; access tests; audit log
  entries for privileged actions.
- **CC7 (system operations)**: alerting on errors and anomalies; incident
  response hooks; dependency vulnerability scanning.
- **CC8 (change management)**: plan, ASR and verification report in git.
  Every commit carries a `Plan:` trailer naming the plan path. Commits that
  touch policy also carry `Approved-by:`. A hook (added by the first code
  plan) enforces both, from the commit that approved plan 0000 onward.
  Tests run before deploy.
- **CC9 (risk mitigation, vendors)**: processors in
  `docs/compliance/processors.md`.
- **A1 (availability)**: backups and restore tested for new data stores.
- **C1 (confidentiality)** and **P (privacy)**: classification and retention as
  above.

The ASR report's "Compliance checklist coverage" section maps the plan to
these items.

## 6. AI-specific (applies when the product or pipeline calls an LLM)

- Product LLM calls: no `confidential` or `restricted` data in prompts unless
  the provider is in `docs/compliance/processors.md` for that class. Only
  Rafael adds rows there.
- Development agents (the agents building this product) never see real
  personal data. See the agent access item in section 2.
- No LLM output makes or silently shapes a hiring decision. See section 4.
- Prompt injection: candidate-supplied text (resumes, cover letters) is
  untrusted input to any LLM call.
- Cost: every LLM call path has a per-request token cap and a hard spend cap.
  See `docs/architecture/principles.md`.
