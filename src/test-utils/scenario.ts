import { createScenarioContext, type ScenarioContext } from '@/seed/scenarios/scenario-builders';
import type { TestApp } from '@/test-utils/setup-app';

// A scenario context on the test app: its database, vault, peppers and
// clock, with a deterministic RNG.
export function startScenario(app: TestApp, seed = 1): ScenarioContext {
  return createScenarioContext(app.sql, app.scenarioDeps, { seed, now: app.clock.now() });
}
