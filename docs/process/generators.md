# Data generators

Every data model change ships with generator changes **in the same commit**.
Generators feed tests, demo environments and local seeding from one source.

## Shape

One generator per entity, colocated with the entity's model:

```
src/candidates/candidate.ts
src/candidates/generate-candidate.ts
```

```ts
// Realistic by default. Override any field to get a specific case.
export function generateCandidate(
  overrides?: Partial<Candidate>,
  rng?: Rng,
): Candidate;
```

Rules:

- **Deterministic.** Takes a seeded `rng`. Same seed, same data. No
  `Math.random()` or wall-clock time inside generators.
- **Realistic by default**: plausible names, varied lengths, Unicode names,
  apostrophes and hyphens, missing optional fields at realistic rates.
- **Specific on demand** through `overrides`, plus named variants for common
  cases worth a name: `generateCandidateWithdrawn()`,
  `generateCandidateWithAccommodationRequest()`.
- **Valid.** Output passes the entity's own validation schema. A test in the
  generator file checks this for a few hundred seeds. This is one of the few
  tests that is always worth keeping.
- **Relational helpers** build consistent graphs: `generateTenantWithPipeline({
  candidates: 50 })`. A helper that spans features lives in
  `src/seed/generators/`, since generator files may not import each other
  across features.
- **Scenarios** for seeding: named, composable functions in
  `src/seed/scenarios/` such as `scenarioSmallAgency()`. Local seed, demo
  environments and test `DBState` all use them.

## No real personal data, ever

- Emails use reserved domains only (`example.com`, `example.org`, `.test`).
- Phone numbers use ranges reserved for fiction (US `555-0100` to `555-0199`)
  or clearly invalid formats.
- No real addresses, government ID formats that validate as real, or photos of
  real people.
- Names come from a generated or public-domain list, never from production
  data, scraped data, or a real applicant.
- Protected characteristics (for EEO data) are generated at realistic
  aggregate distributions, never copied from anywhere.

## Migrations

A plan that changes the model includes: the migration, its rollback, the
generator change, and any scenario changes. The ASR checks all four.
