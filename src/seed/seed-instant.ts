// The fixed instant generators stamp rows with (generators.md: no wall
import { DAY } from '@/clock/clock-contract';
// clock inside a generator). Scenarios override it with their own clock.
const SEED_INSTANT = new Date('2026-01-05T15:00:00Z');

export function daysAfterSeed(days: number): Date {
  return new Date(SEED_INSTANT.getTime() + days * DAY);
}
