// The fixed instant generators stamp rows with (generators.md: no wall
// clock inside a generator). Scenarios override it with their own clock.
export const SEED_INSTANT = new Date('2026-01-05T15:00:00Z');
export const SEED_DAY_MS = 86_400_000;

export function daysAfterSeed(days: number): Date {
  return new Date(SEED_INSTANT.getTime() + days * SEED_DAY_MS);
}
