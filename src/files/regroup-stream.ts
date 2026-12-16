// An upload regrouped into chunks of at least minBytes, except the last
// (verify-23, V23-4). The caller's framing (a multipart body or a URL
// answer dripped a byte at a time) would otherwise reach every consumer
// of the fan-out, and the survey pays a fixed cost per chunk: an 8 MiB
// file in 1-byte chunks cost 13 s of survey work. Each byte is copied at
// most once; a chunk already large enough passes through uncopied.
export const MIN_UPLOAD_CHUNK_BYTES = 64 * 1024;

type Pending = { buffer: Uint8Array; length: number };

function takePending(pending: Pending): Uint8Array {
  const chunk = pending.buffer.subarray(0, pending.length);
  pending.buffer = new Uint8Array(pending.buffer.length);
  pending.length = 0;
  return chunk;
}

// Adds a chunk; true once something was handed on.
function addChunk(pending: Pending, chunk: Uint8Array, controller: ReadableStreamDefaultController<Uint8Array>): boolean {
  const minBytes = pending.buffer.length;
  if (pending.length === 0 && chunk.length >= minBytes) {
    controller.enqueue(chunk);
    return true;
  }
  const room = minBytes - pending.length;
  pending.buffer.set(chunk.subarray(0, room), pending.length);
  pending.length += Math.min(room, chunk.length);
  if (pending.length < minBytes) return false;
  controller.enqueue(takePending(pending));
  // The rest of a chunk that filled the buffer starts the next one.
  const rest = chunk.subarray(room);
  if (rest.length >= minBytes) {
    controller.enqueue(rest);
    return true;
  }
  pending.buffer.set(rest);
  pending.length = rest.length;
  return true;
}

export function regroupStream(source: ReadableStream<Uint8Array>, minBytes = MIN_UPLOAD_CHUNK_BYTES): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const pending: Pending = { buffer: new Uint8Array(minBytes), length: 0 };
  return new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      for (;;) {
        const next = await reader.read();
        if (next.done) {
          if (pending.length > 0) controller.enqueue(takePending(pending));
          controller.close();
          return;
        }
        if (addChunk(pending, next.value, controller)) return;
      }
    },
    cancel: async (reason) => reader.cancel(reason),
  }, { highWaterMark: 0 });
}
