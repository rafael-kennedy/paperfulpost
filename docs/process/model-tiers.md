# Model tiers

Default to the cheapest model that will get the unit right the first time. A
cheap model that needs three attempts is not cheap.

| Tier | Use for | Examples |
|---|---|---|
| Sonnet (default) | Most work. Well-specified units with clear patterns to follow. | A CRUD slice following an existing slice; a generator; a UI form; a test |
| Opus | Finicky work where small mistakes are costly or hard to spot. | Auth and permission logic; data migrations; consent and retention logic; concurrency; the first instance of a new pattern; policy text |
| Fable | Large coordinated work across many units where one mind must hold the whole design. | Cross-cutting refactors; orchestrating a multi-slice feature; architecture changes |

## Rules

- Every work unit in a plan names a tier and a one-line reason.
- Anything other than Sonnet needs a reason that names the specific risk or
  coordination need. "It is important" or "wording matters" is not a reason.
- If a Sonnet unit fails twice on the same problem, escalate it to Opus and note
  it under Deviations. The retrospective considers whether the plan misjudged
  the tier.
- Pin model families here, not version IDs. Version IDs live in tooling config
  so upgrading is a one-line change.

## Reviewers and verifiers

This is the only place reviewer tiers are set.

- ASR reviewer: at least the tier of the most capable author in the plan, and
  never lower than Sonnet. Opus for any plan touching auth, permissions,
  personal data, consent, retention, payments, external data flows or policy.
- Verifier: Sonnet, or Opus under the same triggers as the ASR reviewer.
