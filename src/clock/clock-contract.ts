export type Clock = {
  readonly now: () => Date;
  // Non-null only for the test and local clocks; forwarded to the database.
  readonly override: () => Date | null;
};

export type TestClock = Clock & {
  readonly set: (at: Date) => void;
  readonly advance: (milliseconds: number) => void;
};

export function createTestClock(start: Date): TestClock {
  let current = new Date(start.getTime());
  return {
    now: () => new Date(current.getTime()),
    override: () => new Date(current.getTime()),
    set: (at) => {
      current = new Date(at.getTime());
    },
    advance: (milliseconds) => {
      current = new Date(current.getTime() + milliseconds);
    },
  };
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const systemClock: Clock = { now: () => new Date(), override: () => null };

// ISO 8601 UTC, as every API object's created field.
export function toISO(value: Date): string {
  return value.toISOString();
}
