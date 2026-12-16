// The survey's view of a streamed body: a window of the bytes not yet
// consumed, refilled from the stream on demand, so the survey holds at
// most the item it is reading (an object, an xref section, or a stream's
// data it keeps), never the whole file. Bytes it skips are dropped as
// they arrive.
import { createParamError } from '@/errors/app-error';
import { PDF_PARAM } from '@/pdf-worker/pdf-worker-contract';
import type { PDFCursor } from '@/pdf-worker/read-pdf-object';

export type ByteQueue = {
  // File offset of the next unread byte.
  readonly offset: () => number;
  readonly available: () => number;
  readonly done: () => boolean;
  // Reads until at least count bytes are available or the stream ends.
  readonly fill: (count: number) => Promise<void>;
  readonly cursor: (onName: (name: string) => void, budget?: { remaining: number }) => PDFCursor;
  readonly advance: (count: number) => void;
  // The next count bytes, copied, or dropped.
  readonly take: (count: number) => Promise<Uint8Array>;
  readonly skip: (count: number) => Promise<void>;
  // Bytes up to the next occurrence of the marker (not consumed), kept
  // while they fit in keepLimit, else dropped; null if the stream ends
  // first.
  readonly readUntil: (marker: Uint8Array, keepLimit: number) => Promise<{ readonly length: number; readonly bytes: Uint8Array | null } | null>;
  readonly drain: () => Promise<void>;
};

function joinBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const joined = new Uint8Array(left.length + right.length);
  joined.set(left);
  joined.set(right, left.length);
  return joined;
}

function concatParts(parts: readonly Uint8Array[], length: number): Uint8Array {
  const joined = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

function findMarker(bytes: Uint8Array, marker: Uint8Array, from: number): number {
  const first = marker[0] ?? 0;
  for (let at = bytes.indexOf(first, from); at !== -1 && at + marker.length <= bytes.length; at = bytes.indexOf(first, at + 1)) {
    if (marker.every((byte, index) => bytes[at + index] === byte)) return at;
  }
  return -1;
}

export function createByteQueue(reader: ReadableStreamDefaultReader<Uint8Array>, maxBytes: number): ByteQueue {
  let window: Uint8Array = new Uint8Array(0);
  let position = 0;
  let windowOffset = 0;
  let received = 0;
  let ended = false;
  const pull = async (): Promise<void> => {
    const next = await reader.read();
    if (next.done) {
      ended = true;
      return;
    }
    received += next.value.length;
    if (received > maxBytes) throw createParamError('ERR_FILE_TOO_LARGE', PDF_PARAM);
    windowOffset += position;
    window = joinBytes(window.subarray(position), next.value);
    position = 0;
  };
  const available = (): number => window.length - position;
  const fill = async (count: number): Promise<void> => {
    while (available() < count && !ended) await pull();
  };
  const advance = (count: number): void => {
    position += count;
  };
  const skip = async (count: number): Promise<void> => {
    let left = count;
    for (;;) {
      const step = Math.min(left, available());
      advance(step);
      left -= step;
      if (left === 0 || ended) return;
      window = new Uint8Array(0);
      windowOffset += position;
      position = 0;
      await pull();
    }
  };
  const readUntil = async (marker: Uint8Array, keepLimit: number) => {
    let parts: Uint8Array[] = [];
    let length = 0;
    let keep = keepLimit > 0;
    for (;;) {
      if (keep && length > keepLimit) {
        keep = false;
        parts = [];
      }
      const at = findMarker(window, marker, position);
      if (at !== -1) {
        const piece = window.subarray(position, at);
        if (keep) parts.push(piece.slice());
        length += piece.length;
        advance(piece.length);
        return { length, bytes: keep ? concatParts(parts, length) : null };
      }
      if (ended) return null;
      // Keep a marker's length back, which may be its start.
      const safe = Math.max(0, available() - marker.length);
      if (keep) parts.push(window.slice(position, position + safe));
      length += safe;
      advance(safe);
      await pull();
    }
  };
  return {
    offset: () => windowOffset + position,
    available,
    done: () => ended,
    fill,
    cursor: (onName, budget) => {
      const cursor = { bytes: window.subarray(position), position: 0, complete: ended, onName, depth: 0 };
      return budget === undefined ? cursor : { ...cursor, budget };
    },
    advance,
    take: async (count) => {
      await fill(count);
      const bytes = window.slice(position, position + count);
      advance(bytes.length);
      return bytes;
    },
    skip,
    readUntil,
    drain: async () => {
      while (!ended) {
        window = new Uint8Array(0);
        windowOffset += position;
        position = 0;
        await pull();
      }
    },
  };
}
