# Testing

Tests are **breakage alarms**. A test earns its place if a plausible future
change would break real behavior and the test would go red. Coverage is not a
goal. Test time is a budget, not free.

## What to write

- Feature work includes tests. The plan lists each one and the breakage it
  alarms on.
- Prefer **integration tests**: real backend, real frontend rendering where
  relevant, a real database created for the test and torn down after it.
- Mock only what you cannot run locally at zero cost: third-party APIs, email
  delivery, payment, LLM calls. Mocks sit at the network boundary, never
  between our own modules.
- Unit tests only for logic that is pure, dense and easy to get wrong (date
  math, permission matrices, parsers).

## What not to write

- Tests that restate the implementation (asserting a function calls another
  function).
- Tests for framework or library behavior.
- Snapshot tests of large structures. They go red on every change and get
  updated without reading.
- Several tests that would all fail for the same breakage. Keep the clearest.

**Scaffolding tests.** An agent may write a test to exercise code while
building it. Before finishing the unit, it decides: would this alarm on a real
regression? If not, delete it. If kept, it must meet the rules above.

## Where

Colocated with the code they test:

```
src/candidates/create-candidate.ts
src/candidates/create-candidate.test.ts
```

Playwright tests are colocated too, with a distinct suffix so they never run
under vitest: `*.e2e.ts`.

## Tools

- **vitest** for unit and integration tests. This is most tests.
- **Playwright** only for the three categories below.

## Playwright categories

Tagged in the test title so a grep or `--grep` selects them.

| Tag | Purpose | Runs |
|---|---|---|
| `@critical` | Sanity check of a critical user path end to end (apply to a job, recruiter moves candidate, candidate deletes data) | On every deploy candidate |
| `@smoke` | Release smoke test against a deployed environment | After every deploy |
| `@screenshot` | Exercise UI and capture screenshots for review, docs or visual checks | **Manual only.** Never in CI or default scripts |

The default Playwright config excludes `@screenshot`. A separate script runs
it. Adding a `@critical` or `@smoke` test needs a line in the plan saying why
vitest cannot cover it.

## Budget

Starting targets, to be revised once real numbers exist:

- One integration test: under 1 second wall time, excluding first-run setup.
- Full vitest suite: under 60 seconds locally.
- `@critical` plus `@smoke`: under 3 minutes.

A plan that pushes past a target says so and why. Slow tests are a
retrospective topic.

## Test utilities

A shared library at `src/test-utils/`. The API below is a sketch for the first
code-bearing plan to implement. Names are fixed now so they stay greppable;
signatures may change in that plan's ASR.

```ts
// Start the app (backend, and frontend render harness where needed) wired to
// a fresh isolated database. One app per test file. Low level: most tests use
// useTestApp instead.
export async function setupApp(options?: {
  seed?: DBState;          // initial data, built with generators
  clock?: Date;            // frozen time; default a fixed instant
  as?: TestActor;          // default actor for requests
}): Promise<TestApp>;

// The default entry point. Call at describe scope. Registers beforeAll
// (setupApp), afterEach (resetDBState) and afterAll (teardownApp), so every
// test starts from the seed state and no author can forget the reset. A lint
// rule flags direct setupApp calls in test files.
export function useTestApp(options?: Parameters<typeof setupApp>[0]): TestApp;

// Stop the app and destroy its database. Always safe to call twice.
export async function teardownApp(app: TestApp): Promise<void>;

// Run fn with the database in a given state, then restore the prior state.
// Use for tests in one file that need different data.
export async function withDatabaseState<T>(
  app: TestApp,
  state: DBState,
  fn: () => Promise<T>,
): Promise<T>;

// Return the database to the state setupApp created. Cheaper than a new app.
// Called automatically after each test; call directly only mid-test.
export async function resetDBState(app: TestApp): Promise<void>;

// Make requests as a specific actor (candidate, recruiter at tenant X,
// admin, anonymous). Used for authorization tests.
export function actAs(app: TestApp, actor: TestActor): TestClient;

export type TestApp = {
  client: TestClient;      // requests as the default actor
  db: TestDB;              // direct read access for assertions
  clock: TestClock;        // advance time
  sentEmails: () => SentEmail[]; // captured outbound email
};

export type DBState = {
  // Built from generators, e.g. { tenants: [generateTenant()], ... }.
  // Exact shape follows the data model.
};
```

**How this meets "a fixture database per test".** Each test file gets its own
database, and each test starts from a reset copy of the seed. From a test's
point of view that is a fresh fixture database; creating a new database per
test would cost more time than the spec's budget allows.

Reset strategy (truncate and reseed, or clone from a template database) is
chosen with the stack. See `docs/decisions/0001-stack.md`. Per-test
transaction rollback is **not** allowed: it hides commit-time behavior
(deferred constraints, triggers, multi-connection code) and can mask
row-level security bugs. Whatever is chosen must keep a single test under the
budget above and let test files run in parallel.

Standard pattern:

```ts
describe('createCandidate', () => {
  const app = useTestApp({ seed: scenarioOneTenantOneJob() }); // wraps setupApp

  it('rejects a recruiter from another tenant', async () => { /* ... */ });
});
```

## Test hygiene

- No network in tests. A setup file makes outbound requests throw unless they
  hit a registered mock.
- No `.only` committed. No `.skip` without a comment naming the reason and
  the plan that will fix it.
- No wall-clock time or unseeded randomness. Use the app clock and generator
  seeds.
