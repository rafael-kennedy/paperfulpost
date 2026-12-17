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

// Horspool's search (verify-24, V24-5): the byte under the marker's last
// position says how far the marker can move, so a run of bytes that
// repeat its start (95 MB of "e") costs one comparison a byte, not a
// call per byte.
const SHIFTS = new WeakMap<Uint8Array, Uint32Array>();

function readShifts(marker: Uint8Array): Uint32Array {
  const known = SHIFTS.get(marker);
  if (known !== undefined) return known;
  const shifts = new Uint32Array(256).fill(marker.length);
  for (let index = 0; index < marker.length - 1; index += 1) shifts[marker[index] ?? 0] = marker.length - 1 - index;
  SHIFTS.set(marker, shifts);
  return shifts;
}

function matchesAt(bytes: Uint8Array, marker: Uint8Array, at: number): boolean {
  for (let index = marker.length - 1; index >= 0; index -= 1) if (bytes[at + index] !== marker[index]) return false;
  return true;
}

function findMarker(bytes: Uint8Array, marker: Uint8Array): number {
  if (marker.length === 0) return 0;
  const shifts = readShifts(marker);
  const last = marker.length - 1;
  for (let at = 0; at + marker.length <= bytes.length; at += shifts[bytes[at + last] ?? 0] ?? marker.length) {
    if (matchesAt(bytes, marker, at)) return at;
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

// What readUntil has passed so far: its length, its bytes while they fit
// in the limit, and its last two bytes.
type Found = { parts: Uint8Array[]; length: number; keep: boolean; end: Uint8Array; readonly limit: number };

function createFound(limit: number): Found {
  return { parts: [], length: 0, keep: limit > 0, end: EMPTY, limit };
}

function addPiece(found: Found, piece: Uint8Array): void {
  if (found.keep) found.parts.push(piece.slice());
  found.end = piece.length >= 2 ? piece.slice(-2) : Uint8Array.of(...found.end, ...piece).slice(-2);
  found.length += piece.length;
  if (found.keep && found.length > found.limit) {
    found.keep = false;
    found.parts = [];
  }
}

function finishFound(found: Found): { readonly length: number; readonly bytes: Uint8Array | null; readonly end: Uint8Array } {
  return { length: found.length, bytes: found.keep ? concatParts(found.parts, found.length) : null, end: found.end };
}

// The marker may start in the head's last bytes and end in the next
// chunk. When that chunk holds the rest of a marker, the boundary is
// searched in a small window: the marker's index in the head, or -1 when
// none starts there, so the head can be consumed whole. Joining the head
// with a marker's length of what follows instead consumed only that much
// at a time (verify-24, V24-5). null: no next chunk, a head long enough
// to search, or a next chunk too short, which the caller joins.
function findAcrossBoundary(chunks: Chunks, marker: Uint8Array): number | null {
  const next = chunks.list[chunks.first + 1];
  const rest = headOf(chunks);
  if (next === undefined || rest.length >= marker.length || next.length < marker.length - 1) return null;
  const at = findMarker(concatParts([rest, next.subarray(0, marker.length - 1)], rest.length + marker.length - 1), marker);
  return at < rest.length ? at : -1;
}

// A head shorter than the marker, before chunks too short for
// findAcrossBoundary, is joined with enough of what follows to hold one.
function joinShortHead(chunks: Chunks, marker: Uint8Array): void {
  if (chunkCount(chunks) > 1 && headOf(chunks).length < marker.length) joinHead(chunks, Math.min(chunks.buffered, marker.length * 2));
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
    const found = createFound(keepLimit);
    const keepPiece = (piece: Uint8Array): void => {
      addPiece(found, piece);
      advance(piece.length);
    };
    for (;;) {
      const across = findAcrossBoundary(chunks, marker);
      if (across !== null) {
        const rest = headOf(chunks);
        keepPiece(across === -1 ? rest : rest.subarray(0, across));
        if (across !== -1) return finishFound(found);
        continue;
      }
      joinShortHead(chunks, marker);
      const head = headOf(chunks);
      const at = findMarker(head, marker);
      if (at !== -1) {
        keepPiece(head.subarray(0, at));
        return finishFound(found);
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
