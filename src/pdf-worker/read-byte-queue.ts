// The survey's view of a streamed body: the chunks received and not yet
// consumed, refilled from the stream on demand, so the survey holds at
// most the item it is reading (an object, an xref section, or a stream's
// data it keeps), never the whole file. Bytes it skips are dropped as
// they arrive. Chunk sizes are the caller's (verify-21, V21-4), so no
// operation copies more than the bytes it hands on: chunks are joined
// only when an item needs contiguous bytes, and then only as many as it
// asks for, and kept stream data is copied once into its own buffer.
import { createParamError } from '@/errors/app-error';
import { PDF_PARAM } from '@/pdf-worker/pdf-worker-contract';
import type { PDFCursor } from '@/pdf-worker/read-pdf-object';

export type ByteQueue = {
  // File offset of the next unread byte.
  readonly offset: () => number;
  readonly done: () => boolean;
  // Reads until at least count bytes are buffered (or the stream ends),
  // and joins the first count of them, or all at the end, so a cursor
  // sees them.
  readonly gather: (count: number) => Promise<void>;
  // Over the first unread chunk; complete when it holds the rest of the
  // input.
  readonly cursor: (onName: (name: string) => void, budget?: { remaining: number }) => PDFCursor;
  // Consumes count bytes of the first chunk, as a cursor over it read.
  readonly advance: (count: number) => void;
  // The next count bytes, copied (fewer if the stream ends first).
  readonly take: (count: number) => Promise<Uint8Array>;
  readonly skip: (count: number) => Promise<void>;
  // Bytes up to the next occurrence of the marker (not consumed), kept
  // while they fit in keepLimit, else dropped, and their last two bytes
  // either way; null if the stream ends first.
  readonly readUntil: (marker: Uint8Array, keepLimit: number) => Promise<{ readonly length: number; readonly bytes: Uint8Array | null; readonly end: Uint8Array } | null>;
  readonly drain: () => Promise<void>;
};

const EMPTY = new Uint8Array(0);

function concatParts(parts: readonly Uint8Array[], length: number): Uint8Array {
  const joined = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

function findMarker(bytes: Uint8Array, marker: Uint8Array): number {
  const first = marker[0] ?? 0;
  for (let at = bytes.indexOf(first); at !== -1 && at + marker.length <= bytes.length; at = bytes.indexOf(first, at + 1)) {
    if (marker.every((byte, index) => bytes[at + index] === byte)) return at;
  }
  return -1;
}

type Chunks = {
  // Unread chunks from index first; the first one from byte headAt.
  list: Uint8Array[];
  first: number;
  headAt: number;
  buffered: number;
};

function headOf(chunks: Chunks): Uint8Array {
  return chunks.list[chunks.first]?.subarray(chunks.headAt) ?? EMPTY;
}

function chunkCount(chunks: Chunks): number {
  return chunks.list.length - chunks.first;
}

// Drops count bytes from the front, which the head chunk must hold.
function dropFromHead(chunks: Chunks, count: number): void {
  chunks.headAt += count;
  chunks.buffered -= count;
  const head = chunks.list[chunks.first];
  if (head !== undefined && chunks.headAt >= head.length) {
    chunks.first += 1;
    chunks.headAt = 0;
  }
  // The consumed slots are cut away once they are most of the list.
  if (chunks.first > 64 && chunks.first * 2 > chunks.list.length) {
    chunks.list = chunks.list.slice(chunks.first);
    chunks.first = 0;
  }
}

// The first count buffered bytes, which must be there, as one chunk.
function joinHead(chunks: Chunks, count: number): void {
  if (headOf(chunks).length >= count) return;
  const joined = new Uint8Array(count);
  for (let at = 0; at < count;) {
    const head = headOf(chunks);
    const step = Math.min(head.length, count - at);
    joined.set(head.subarray(0, step), at);
    at += step;
    dropFromHead(chunks, step);
  }
  const rest = chunks.list.slice(chunks.first);
  if (rest[0] !== undefined) rest[0] = rest[0].subarray(chunks.headAt);
  chunks.list = [joined, ...rest];
  chunks.first = 0;
  chunks.headAt = 0;
  chunks.buffered += count;
}

export function createByteQueue(reader: ReadableStreamDefaultReader<Uint8Array>, maxBytes: number): ByteQueue {
  const chunks: Chunks = { list: [], first: 0, headAt: 0, buffered: 0 };
  let consumed = 0;
  let received = 0;
  let ended = false;
  // One more chunk at the back; false at the end of the stream.
  const pull = async (): Promise<boolean> => {
    if (ended) return false;
    const next = await reader.read();
    if (next.done) {
      ended = true;
      return false;
    }
    received += next.value.length;
    if (received > maxBytes) throw createParamError('ERR_FILE_TOO_LARGE', PDF_PARAM);
    chunks.list.push(next.value);
    chunks.buffered += next.value.length;
    return true;
  };
  const fill = async (count: number): Promise<void> => {
    while (chunks.buffered < count && (await pull()));
  };
  const advance = (count: number): void => {
    dropFromHead(chunks, count);
    consumed += count;
  };
  // Consumes the next count bytes chunk by chunk, handing each piece to
  // keep (if given); stops early at the end of the stream.
  const consume = async (count: number, keep: ((piece: Uint8Array) => void) | null): Promise<number> => {
    let left = count;
    while (left > 0) {
      if (chunks.buffered === 0 && !(await pull())) break;
      const head = headOf(chunks);
      const step = Math.min(left, head.length);
      keep?.(head.subarray(0, step));
      advance(step);
      left -= step;
    }
    return count - left;
  };
  const readUntil = async (marker: Uint8Array, keepLimit: number) => {
    let parts: Uint8Array[] = [];
    let length = 0;
    let keep = keepLimit > 0;
    let end = EMPTY;
    const keepPiece = (piece: Uint8Array): void => {
      if (keep) parts.push(piece.slice());
      end = piece.length >= 2 ? piece.slice(-2) : Uint8Array.of(...end, ...piece).slice(-2);
      length += piece.length;
      advance(piece.length);
      if (keep && length > keepLimit) {
        keep = false;
        parts = [];
      }
    };
    for (;;) {
      // The marker may start in one chunk and end in the next: the head
      // is joined with enough of what follows to hold a whole marker.
      if (chunkCount(chunks) > 1 && headOf(chunks).length < marker.length) joinHead(chunks, Math.min(chunks.buffered, marker.length * 2));
      const head = headOf(chunks);
      const at = findMarker(head, marker);
      if (at !== -1) {
        keepPiece(head.subarray(0, at));
        return { length, bytes: keep ? concatParts(parts, length) : null, end };
      }
      // Keep back a marker's length less one, which may be its start.
      const safe = Math.max(0, head.length - (marker.length - 1));
      if (safe > 0) keepPiece(head.subarray(0, safe));
      if (chunkCount(chunks) <= 1 && !(await pull())) return null;
    }
  };
  return {
    offset: () => consumed,
    done: () => ended,
    gather: async (count) => {
      await fill(count);
      joinHead(chunks, Math.min(count, chunks.buffered));
    },
    cursor: (onName, budget) => {
      const cursor = { bytes: headOf(chunks), position: 0, complete: ended && chunkCount(chunks) <= 1, onName, depth: 0 };
      return budget === undefined ? cursor : { ...cursor, budget };
    },
    advance,
    take: async (count) => {
      const out = new Uint8Array(count);
      let at = 0;
      const taken = await consume(count, (piece) => {
        out.set(piece, at);
        at += piece.length;
      });
      return taken === count ? out : out.subarray(0, taken);
    },
    skip: async (count) => {
      await consume(count, null);
    },
    readUntil,
    drain: async () => {
      do {
        consumed += chunks.buffered;
        chunks.list = [];
        chunks.first = 0;
        chunks.headAt = 0;
        chunks.buffered = 0;
      } while (await pull());
    },
  };
}
