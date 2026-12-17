// How `paperful listen` paces its polling of /v1/events (plan 0002, unit
// 16, R3-10): every 2 seconds; every 30 seconds once 5 minutes pass with
// no event; back to 2 seconds on the next event; and it stops after 8
// hours with none.
export const FAST_POLL_MILLISECONDS = 2000;
export const SLOW_POLL_MILLISECONDS = 30_000;
export const SLOW_AFTER_MILLISECONDS = 5 * 60 * 1000;
export const GIVE_UP_AFTER_MILLISECONDS = 8 * 60 * 60 * 1000;

export type PollDecision = { readonly stop: true } | { readonly stop: false; readonly waitMilliseconds: number };

export function decidePoll(idleMilliseconds: number): PollDecision {
  if (idleMilliseconds >= GIVE_UP_AFTER_MILLISECONDS) return { stop: true };
  return { stop: false, waitMilliseconds: idleMilliseconds >= SLOW_AFTER_MILLISECONDS ? SLOW_POLL_MILLISECONDS : FAST_POLL_MILLISECONDS };
}
