// Byte helpers that several features need. Kept apart from crypto and
// files so that neither has to import the other for a one-line loop.

// One array holding every part, in order.
export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

// A stream that yields bytes once. The copy detaches nothing the caller
// still holds.
export function streamBytes(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new Response(new Uint8Array(bytes)).body ?? new ReadableStream();
}

// Everything a stream yields, held at once: only for streams the caller
// knows are bounded.
export async function readStreamBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
