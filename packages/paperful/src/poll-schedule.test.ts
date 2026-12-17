// The listen command's pacing (plan 0002, unit 16, R3-10): 2 s, then 30 s
// after 5 idle minutes, and an exit after 8 idle hours.
import { describe, expect, it } from 'vitest';
import { decidePoll } from './poll-schedule.ts';

const MINUTE = 60_000;

describe('listen polling schedule', () => {
  it('polls every 2 seconds, backs off to 30 seconds after 5 idle minutes, and stops after 8 hours', () => {
    expect(decidePoll(0)).toEqual({ stop: false, waitMilliseconds: 2000 });
    expect(decidePoll(5 * MINUTE - 1)).toEqual({ stop: false, waitMilliseconds: 2000 });
    expect(decidePoll(5 * MINUTE)).toEqual({ stop: false, waitMilliseconds: 30_000 });
    expect(decidePoll(8 * 60 * MINUTE - 1)).toEqual({ stop: false, waitMilliseconds: 30_000 });
    expect(decidePoll(8 * 60 * MINUTE)).toEqual({ stop: true });
  });
});
