// One stream read by several consumers in lockstep (plan 0002, Revision:
// streaming upload and incremental stamping): the next chunk is read only
// once every branch still reading has taken the last one, so a slow branch
// holds the others back instead of making them buffer. Each branch holds
// at most one chunk. A branch that is cancelled stops counting; an error
// in the source errors every branch.

type Branch = { readonly queue: Uint8Array[]; active: boolean; controller: ReadableStreamDefaultController<Uint8Array> | null };

type FanOut = {
  readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  readonly branches: Branch[];
  reading: Promise<void> | null;
  done: boolean;
  failure: { readonly error: unknown } | null;
  waiters: (() => void)[];
};

function wake(state: FanOut): void {
  const { waiters } = state;
  state.waiters = [];
  for (const resolve of waiters) resolve();
}

async function readNext(state: FanOut): Promise<void> {
  try {
    const next = await state.reader.read();
    if (next.done) state.done = true;
    else for (const branch of state.branches.filter((candidate) => candidate.active)) branch.queue.push(next.value);
  } catch (error) {
    state.failure = { error };
    for (const branch of state.branches) branch.controller?.error(error);
  } finally {
    state.reading = null;
    wake(state);
  }
}

async function pullBranch(state: FanOut, branch: Branch, controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
  for (;;) {
    const chunk = branch.queue.shift();
    if (chunk !== undefined) {
      controller.enqueue(chunk);
      wake(state);
      return;
    }
    if (state.failure !== null) throw state.failure.error;
    if (state.done) {
      controller.close();
      return;
    }
    const behind = state.branches.some((other) => other.active && other.queue.length > 0);
    if (state.reading === null && !behind) state.reading = readNext(state);
    await (state.reading ?? new Promise<void>((resolve) => state.waiters.push(resolve)));
  }
}

export type FannedOut = {
  readonly branches: ReadableStream<Uint8Array>[];
  // Ends every branch with this error and stops reading the source: for a
  // consumer that failed without reading its branch to the end.
  readonly abort: (error: unknown) => Promise<void>;
};

export function fanOutStream(source: ReadableStream<Uint8Array>, count: number): FannedOut {
  const state: FanOut = { reader: source.getReader(), branches: [], reading: null, done: false, failure: null, waiters: [] };
  const branches = Array.from({ length: count }, () => {
    const branch: Branch = { queue: [], active: true, controller: null };
    state.branches.push(branch);
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        branch.controller = controller;
      },
      pull: async (controller) => pullBranch(state, branch, controller),
      cancel: async (reason) => {
        branch.active = false;
        branch.queue.length = 0;
        wake(state);
        if (state.branches.every((other) => !other.active)) await state.reader.cancel(reason);
      },
    }, { highWaterMark: 0 });
  });
  const abort = async (error: unknown) => {
    if (state.failure !== null || state.done) return;
    state.failure = { error };
    for (const branch of state.branches) {
      branch.active = false;
      try {
        branch.controller?.error(error);
      } catch {
        // Already closed or errored.
      }
    }
    wake(state);
    await state.reader.cancel(error).catch(() => undefined);
  };
  return { branches, abort };
}
