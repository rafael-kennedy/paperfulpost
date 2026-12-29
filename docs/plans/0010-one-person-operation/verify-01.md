# Verification 01: Plan 0010 One person can run everything

| Field | Value |
|---|---|
| Plan | `docs/plans/0010-one-person-operation/plan.md` |
| Commits | `1d8f1b3..22626ab` (both, inclusive) |
| Verifier | Claude Code subagent, Opus 5.6 |
| Date | 2026-12-29 |
| Verdict | PASS, 5 minors |

## Checks

| # | Check | Result | Note |
|---|---|---|---|
| 1 | Planned tests exist and pass; no stray scaffolding tests | Pass | `originals.test.ts` and `receipts.test.ts` rerun: 10 of 10 pass. The one-person test disables every other staff row and uses `STAFF.everyone` at each step (R1-2). The full typecheck, lint and test results are the author's, not rerun. The Playwright change was read, not run; CI runs it |
| 2 | Security and privacy controls implemented | Pass | The four shred functions keep the custodian check and their claim, legal-hold, reason and state checks. Grants match the new signatures. A verifier still gets 403 on the original and unmatched shred routes |
| 3 | Migration, rollback, generator changes | Pass | Exercised, see below. `generateDestroyedOriginal` lost `witnessID`; `drizzle-kit check` is clean |
| 4 | Non-lint conventions | Pass | Some rewritten comments were not rewrapped (V1-5) |
| 5 | No unplanned idle cost, processor, dependency, prod access, or policy change; policy changes carry `Approved-by:` | Pass | No policy path, dependency or processor touched |
| 6 | Deviations listed | Pass | None found that needs listing. Verification row and token actuals are still to be filled before `Done` |
| 7 | `Plan:` trailers present | Pass | Both commits; `check-trailers` passes |

### What was exercised

A scratch vitest file outside the repo, since deleted, against PGlite with
the real staff app. Every staff row but the one holding all five roles was
disabled.

- That one person did pickup, scan, check, attest, shred at intake, reopen
  assigned to themself, file, and all three kinds on the shred list
  (original, duplicate page, unmatched envelope). No custody entry has a
  `witness` key. The page and unmatched shreds have no committed route test,
  before or after this plan.
- `0023` down, with two rows shredded without a witness present: succeeds,
  rows unchanged. The old rules then bind new writes: a shred without a
  witness, or with oneself as witness, is refused. As `NOT VALID` implies,
  any later update of a witnessless shredded row is refused too.
- `0023` up again, with those rows and one witnessed row: succeeds,
  constraints identical to before, `witness_id` gone, rows updatable.

### Search for two-person wording

Searched tracked files, except ASR and verification reports, this plan's
folder and Drizzle snapshots, for the terms in R1-1 and wider ones
(colleague, someone else, another staff member, dual control, approver).
`witness` remains only in migrations 0017 and 0023 and as a signer's field
label. GitHub release review names only Rafael, with self-review allowed.
What is left is V1-1 and V1-2.

## Findings

### V1-1: A sole admin cannot clear their own sign-in binding

- Severity: minor
- Finding: If the operator's Cloudflare Access subject changes under the same
  email, sign-in is refused until an admin clears the old subject, and an
  admin cannot clear their own. With one person nobody can. `pnpm
  staff:grant` says it can "recover" an admin, but for the same email it
  finds the bound row and changes nothing. This predates the plan and is
  outside daily work; the ways out are a grant to a second email or SQL as
  the database owner, and neither is written down.
- Evidence: `staff_clear_subject` in `src/admin/admin-functions.sql`
  (`p_staff_id = v_admin` raises); `staff_bind_subject` in
  `src/staff/staff-functions.sql`; `app_staff_grant_role`.
- Fix: let `pnpm staff:grant` clear the subject from the owner's machine
  (a flag), and add one runbook line. Small follow-up, or a Deviations entry.

### V1-2: Some error and console text still points at another person

- Severity: minor
- Finding: Staff-only text assumes other staff: "Ask an admin for the role",
  "someone else holds it", "claimed by someone else", "ask an admin",
  "held by someone else". The first three are also in the API error docs.
  They gate nothing and are true if staff are ever added, but the goal says
  no product text implies two people.
- Evidence: `src/errors/errors-shared.ts:167-169`; `docs/api/errors.md:265`,
  `:319`, `:325`; `src/copy/copy-drafts.json:140`, `:171`.
- Fix: neutral wording, for example "It needs the X role" and "already
  claimed". Regenerate the error docs.

### V1-3: The unmatched shred entry does not record a role

- Severity: minor
- Finding: The plan says custody entries "still hold the actor, role, time
  and reason". Entries on the `pickups` chain have a null role, so an
  unmatched envelope's shred records actor and time only, and no reason.
  Predates the plan; only the plan's statement is wrong.
- Evidence: `app_custody_append_global` in
  `src/intake/intake-functions.sql:114` never sets `role`; observed null in
  the scratch run.
- Fix: set `role` there as `app_custody_append_request` does, or correct the
  sentence in the plan.

### V1-4: Public receipt sentence lost its comma

- Severity: minor
- Finding: "which checks were made on it and by which staff role and the
  attester's finding when attestation was ordered" now reads as one item.
- Evidence: `docs-site/guides/verify-receipt.md:5`.
- Fix: "by which staff role, and the attester's finding when attestation was
  ordered."

### V1-5: Comments not rewrapped after the edit

- Severity: minor
- Finding: Three function comments run past the file's line width and
  several others break mid-line.
- Evidence: `src/originals/originals-functions.sql`, comments above
  `staff_original_shred`, `staff_page_shred` and `staff_unmatched_shred`.
- Fix: rewrap.
