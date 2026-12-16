// The webhooks queue in tests: each message waits until the test clock
// reaches its delay, as Queues delays it, and a test can make the next
// sends fail as a Queues outage would.
import type { TestClock } from '@/clock/clock-contract';
import type { QueuedMessage, QueueProducer } from '@/queues/queues-contract';

// retries: how many times the consumer has already crashed on it.
export type TimedMessage<M> = { readonly body: M; readonly dueAt: number; readonly delaySeconds: number; readonly retries: number };

export function createTimedQueue<M>(clock: TestClock): QueueProducer<M> & {
  readonly pending: TimedMessage<M>[];
  readonly failNext: (count: number) => void;
  readonly takeDue: () => TimedMessage<M>[];
  // Puts a message the consumer crashed on back, as message.retry does.
  readonly retry: (message: TimedMessage<M>, delaySeconds: number) => void;
  readonly reset: () => void;
} {
  const pending: TimedMessage<M>[] = [];
  let failures = 0;
  return {
    pending,
    failNext: (count) => {
      failures = count;
    },
    takeDue: () => {
      const now = clock.now().getTime();
      const due = pending.filter((message) => message.dueAt <= now);
      pending.splice(0, pending.length, ...pending.filter((message) => message.dueAt > now));
      return due;
    },
    retry: (message, delaySeconds) => {
      pending.push({ body: message.body, dueAt: clock.now().getTime() + delaySeconds * 1000, delaySeconds, retries: message.retries + 1 });
    },
    reset: () => {
      pending.length = 0;
      failures = 0;
    },
    sendBatch: async (messages: readonly QueuedMessage<M>[]) => {
      if (failures > 0) {
        failures -= 1;
        throw new TypeError('timed queue: send refused');
      }
      const now = clock.now().getTime();
      for (const message of messages) {
        const delaySeconds = message.delaySeconds ?? 0;
        pending.push({ body: message.body, dueAt: now + delaySeconds * 1000, delaySeconds, retries: 0 });
      }
    },
  };
}
