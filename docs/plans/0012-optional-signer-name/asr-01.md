# ASR 01: Plan 0012 The signer's name is optional when the signer prints

| Field | Value |
|---|---|
| Plan | `docs/plans/0012-optional-signer-name/plan.md`, uncommitted, on top of commit `467b213` |
| Reviewer | Claude Code subagent, Opus 5.6 |
| Date | 2026-12-29 |
| Verdict | CHANGES REQUIRED |

## Findings

### R1-1: The stated fallback for an unreadable envelope does not exist

- Severity: major
- Category: correctness
- Finding: The plan tells Rafael the only loss is the name search, because "The
  printed hint and request ID still match it." The request ID is not printed on
  the paper, and the hint matches nothing without it. When no page code in an
  envelope reads, the name search is how staff get the request ID. A nameless
  request in that state can be matched only if someone outside gives us the ID.
- Evidence: `src/intake/match-intake.ts`: "A typed hint matches only within the
  sr_ ID typed with it or the one request the intake's pages already name."
  `staff_intake_match_hint` raises `ERR_PARAMETER_MISSING` when it has neither.
  `staff_unmatched_reopen` is commented "match its pages by hint with the
  request ID the search found". `stampPage` draws only a logo, the hint and the
  QR code; the cover sheet and the unbranded return sheet carry no `sr_` ID.
  If one page of the envelope does read, the hint works for the others, so the
  loss is limited to envelopes where no page reads.
- Suggested fix: Correct the executive summary: with no readable page code and
  no name, staff cannot find the request unless the caller supplies its ID. No
  new mechanism is required. The new `signer.name` description could say in one
  clause what sending a name is for.

### R1-2: Regenerating the Rust SDK breaks every Rust call that sends a name

- Severity: major
- Category: correctness
- Finding: The plan says the Rust SDK is "regenerated" and that a sent name works
  "as today". With both fields optional, the builder setters take
  `Option<String>` and `Option<SignatureRequestCreateSigner>`. The current form,
  `.signer(SignatureRequestCreateSigner::builder().name("..."))`, no longer
  compiles.
- Evidence: I ran the repository's Rust generator on a copy of `openapi.json`
  with `name` optional and `signer` defaulting to `{}`, then `cargo check
  --examples --tests` on a temporary copy of the crate. It fails with E0277:
  "the trait `From<&str>` is not implemented for `Option<std::string::String>`",
  and the same for `Option<SignatureRequestCreateSigner>`. Failing files:
  `examples/devtools_end_to_end.rs`, `examples/docs_snippets.rs`,
  `tests/client_against_fake_server.rs`. The Python generator accepted the same
  spec with no warning.
- Suggested fix: Say in the plan that this is a source change for Rust callers
  who send a name, and either adopt the `Some(...)` form in the tests, examples
  and docs, or keep the current form working in the generator. State whether
  the crate has been published; I did not check.

### R1-3: An address without a name can land in the name column

- Severity: minor
- Category: testing
- Finding: `link` delivery accepts an address, so address without name becomes a
  reachable state. The current code assigns HMACs by position, so simply
  dropping the name label would store the address HMAC in `name_hmac`. The plan
  states the right result, but no listed test covers it.
- Evidence: `const [nameHMAC, addressHMAC] = await vault.computeIndexHMACs(...)`
  in `seal-signer-and-metadata.ts`. The listed test creates "with only a file".
- Suggested fix: Add one `link` case with an address and no name: `name_hmac`
  null, `address_hmac` set.

### R1-4: Some places that show or type the name are not listed

- Severity: minor
- Category: scope
- Finding: "Quickstart, guide and reference examples" leaves out
  `docs-site/index.md`, the READMEs in `packages/paperful`, `packages/python`
  and `packages/rust`, and the example in `packages/rust/src/lib.rs`. All still
  show the placeholder name.
- Evidence: `grep "Example Holdings Test Co"`. `docs_snippets.rs` is generated
  from `scripts/docs-examples.ts` and the docs site, so it follows them.
- Suggested fix: Add these files to unit 1.

## Claims checked and found correct

- `checkRequestOptions` is shared by create and quote, and runs before the
  charge, the paid address check and the request row.
- A multipart upload is stored before that check and removed on refusal, as
  happens today for a missing address.
- `signer_name_sealed` and `name_hmac` are nullable, and no table constraint
  requires them. `signer.name_hmac` in responses is nullable.
- The unmatched search SQL requires `r.name_hmac is not null`, and the match
  joins on equality, so a null never matches.
- `send-letter-task.ts` already refuses a null name.
- The multipart parser leaves `signer` absent when no `signer[...]` field is
  sent, so the schema default applies.
- The signer email does not use the signer's name.
- Retention and `delete_data` set the name columns to null and do not read them.

## Compliance checklist coverage

- 1 Data classification: applies; covered, class unchanged.
- 2 Security: applies; covered. No new route, access path or secret. Tenant
  checks are unchanged.
- 3 Privacy: applies; covered. Less personal data is collected; retention and
  deletion are unchanged.
- 4 HR and employment law: no scoring, filtering or ranking; not affected.
- 5 SOC2 evidence: applies; covered by the plan, this review and verification.
- 6 AI-specific: no product LLM call; not applicable.

## Out of scope

- Finding an envelope by its hint alone, without a request ID, would remove the
  loss in R1-1. The request does not ask for it.

## Verdict rationale

The approach is sound, small and matches the request, and I found no security or
privacy problem. Two statements in the plan are wrong: the fallback for an
unreadable envelope, and the effect on Rust callers. Both can be fixed by
editing the plan, with a small addition to unit 1.
