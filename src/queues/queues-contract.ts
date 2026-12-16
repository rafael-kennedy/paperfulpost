// Queue messages carry IDs only, never personal data. Unit 4 adds the outbox
// and delivery message schemas; OnlyHuman's message kinds are not copied.
export type QueueProducer<M> = {
  readonly send: (message: M, options?: { delaySeconds?: number }) => Promise<void>;
};

type QueueBinding<M> = { send: (message: M, options?: { delaySeconds?: number }) => Promise<void> };

export function createBindingQueue<M>(binding: QueueBinding<M>): QueueProducer<M> {
  return { send: async (message, options) => binding.send(message, options) };
}

// Tests: messages wait until the test drains them.
export function createMemoryQueue<M>(): QueueProducer<M> & { readonly pending: M[] } {
  const pending: M[] = [];
  return {
    pending,
    send: async (message) => {
      pending.push(message);
    },
  };
}
