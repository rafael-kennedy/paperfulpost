// Cloudflare Queues, behind one small interface (plan 0002, unit 4). Messages
// carry IDs only, never personal data. A send may be delayed by up to 12
// hours, the Queues maximum, which is also the longest webhook retry step.
export const MAX_QUEUE_DELAY_SECONDS = 12 * 60 * 60;
// Queues accepts at most 100 messages in one sendBatch.
const MAX_BATCH = 100;

export type QueuedMessage<M> = { readonly body: M; readonly delaySeconds?: number };

export type QueueProducer<M> = {
  readonly sendBatch: (messages: readonly QueuedMessage<M>[]) => Promise<void>;
};

type QueueBinding = {
  sendBatch: (messages: Iterable<{ body: unknown; delaySeconds?: number }>) => Promise<unknown>;
};

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) chunks.push(items.slice(start, start + size));
  return chunks;
}

function clampDelay(seconds: number | undefined): number | undefined {
  if (seconds === undefined) return undefined;
  return Math.min(Math.max(Math.round(seconds), 0), MAX_QUEUE_DELAY_SECONDS);
}

export function createBindingQueue<M>(binding: QueueBinding): QueueProducer<M> {
  return {
    sendBatch: async (messages) => {
      for (const part of chunk(messages, MAX_BATCH)) {
        await binding.sendBatch(part.map((message) => {
          const delaySeconds = clampDelay(message.delaySeconds);
          return delaySeconds === undefined ? { body: message.body } : { body: message.body, delaySeconds };
        }));
      }
    },
  };
}
