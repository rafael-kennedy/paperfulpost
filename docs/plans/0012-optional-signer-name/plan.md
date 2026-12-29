# Plan 0012: The signer's name is optional when the signer prints

| Field | Value |
|---|---|
| Status | Done |
| Requested by | Rafael |
| Author | Claude Code, Opus 5.6 |
| Date | 2026-12-29 |
| ASR rounds | See ASR history |

## Request

Rafael, 2026-12-29, on the Decision desk, about the homepage copy:

> Ok try again, seriously this time. Don't say it says nothing about who
> signed it. Don't ever cut the product down. Just don't claim that we do know
> who signed it. We also don't need the name.

"We also don't need the name" is read here as: a caller need not send
`signer.name`. A letter we mail still needs an addressee, so the two mail
deliveries keep it. That limit is ours, not his words.

## Executive summary

Today every request must name its signer. Nothing we do needs the name unless
we address a letter. This plan makes `signer.name`, and the whole `signer`
object, optional for `link` and `email` delivery. For `mail` and
`mail_with_return_envelope` a missing name fails with `parameter_missing` on
`signer.name`. A name that is sent is stored and used as today. No migration, no
cost. The one loss: an envelope on which no page code can be read is found by
signer name. Without a name, staff find it only if the caller gives the request
ID. One readable page is enough to place the rest. About 170k tokens.

## Goals

- `link` and `email` requests, and quotes, work with no signer name.
- The first call in the quickstart and the reference needs only a file.
- Mail deliveries refuse a missing name before anything is stored or charged.

## Non-goals

- Dropping the name field, or how a sent name is stored.
- Marketing copy. The website thread owns it.
- `signer.email` for `email` delivery, and `signer.address` for mail: still
  required, as today.

## Approach

One rule in one place. The body schema stops requiring the name, and
`checkRequestOptions`, which already refuses a mail delivery with no address and
is shared by create and quote, refuses one with no name.

- `signerSchema.name` becomes optional, with a description that says when it is
  required. `signer` in `requestOptionsShape` defaults to `{}`, so both bodies
  may omit it.
- `sealSignerAndMetadata` seals and indexes only what was sent. With no name,
  `signer_name_sealed` and `name_hmac` are null, as they already are once data
  is deleted. With neither name nor address it makes no vault call for the signer.
  `signer.name_hmac` in responses is already nullable.
- The letter address check and `send-letter-task.ts` read the name after the
  check above; the task keeps its own refusal of a null.
- The unmatched search already skips a null `name_hmac`.
- OpenAPI, the reference pages and the TypeScript, Python and Rust SDKs are
  regenerated. The hand-written Python `create` methods make `signer` optional.
  The MCP server's `create_signature_request` and `create_quote` do the same.
- In Rust the generated `signer` and `name` setters then take an `Option`, so a
  caller writes `.signer(Some(...))` and `.name(Some("..."))`. That breaks source for a Rust caller that sends a name.
  Nothing is published yet, so nobody is hit; our examples and tests change.
- Examples drop the placeholder name: the quickstart, home page, guides,
  reference, the three package READMEs and the Rust crate docs.

Rejected: a stand-in name such as "Signer" (it would be indexed and found by
every search); making the name optional for mail too (Lob needs a recipient, and
a letter to nobody at a shared address may not arrive).

## Work units

| # | Unit | Model tier | Why this tier | Token estimate |
|---|---|---|---|---|
| 1 | Schema, sealing, SDKs, MCP, docs, tests | Opus | Same session; public API | 60k |
| 2 | ASR | Opus | Public API and personal data | 50k |
| 3 | Verification | Opus | Same trigger | 60k |
| | **Total** | | | 170k |

## Data model changes

None. `signer_name_sealed` and `name_hmac` are already nullable.
`generate-request.ts` gains `generateRequestWithoutSignerName`, so the case is
seeded and checked against the table's constraints.

## Tests

- A `link` request created with only a file succeeds, answers
  `signer.name_hmac: null`, stores no sealed name, and completes through the
  test helper. Alarms if a later change needs the name again.
- A `link` request with an address and no name stores the address HMAC as
  `address_hmac` and leaves `name_hmac` null.
- `mail` and `mail_with_return_envelope`, create and quote, without a name but
  with an address: 400 `parameter_missing`, `param` `signer.name`, no request row
  and no charge.
- A blank name is still refused.
- The unmatched search ignores a nameless request of the right page count.
- MCP: `create_signature_request` with no signer reaches the API with none.
- `generator-validity.test.ts` covers the new generator.

## Security and privacy

| Data | Classification | Read by | Written by | Logged? | Retention |
|---|---|---|---|---|---|
| Signer name, now optional | `confidential`, sealed | As today | API caller | No | As today |

Fewer personal data are collected. No new access, input, secret or route.

## Compliance impact

Data minimization improves: a caller no longer has to send a person's name.

## Cost impact

- Idle cost: $0.
- Marginal cost per use: none.

## Open decisions for Rafael

None.

## ASR history

| Round | File | Verdict |
|---|---|---|
| 1 | [asr-01.md](asr-01.md) | CHANGES REQUIRED, 2 majors, 2 minors; all folded in |
| 2 | [asr-02.md](asr-02.md) | APPROVED, 1 minor, folded in |

### Rebuttals

None yet.

## Verification

| Round | File | Verdict |
|---|---|---|
| 1 | [verify-01.md](verify-01.md) | PASS, 2 minors, both fixed |

## Concerns

None.

## Deviations

None.

## Token actuals

| # | Unit | Estimate | Input + output | Cache reads | Ratio | Source |
|---|---|---|---|---|---|---|
| 1 | Schema, sealing, SDKs, MCP, docs, tests | 60k | about 80k | not measured | 1.3 | estimated, shared session |
| 2 | ASR, 2 rounds | 50k | about 100k | not measured | 2.0 | estimated |
| 3 | Verification, 1 round | 60k | 121k | included | 2.0 | harness subagent total |
| | **Total** | 170k | about 300k | | 1.8 | |

## Retrospective

1. **Where:** the review and verification readers, not the build.
2. **Why:** each fresh agent loads the process documents, the plan and the diff
   before it checks anything, whatever the size of the change.
3. **Estimate or work:** the estimate. The change was small, so the fixed cost
   of a reader was most of it.
4. **Prevention:** estimate at least 100k for each fresh review or verification
   round, however small the change.
