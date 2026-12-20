// A multipart/form-data body read as it arrives (plan 0002, Revision:
// streaming upload and incremental stamping). The file part is handed on
// as a stream, so a 100 MB upload is never held whole; every other part is
// a text field, held up to the field cap. Parts are found by their
// boundary only: headers past 8 KB, fields past 256 KB in all, a second
// file, or a body that ends before its closing boundary are refused.
import { createAppError, createParamError } from '@/errors/app-error';

const MAX_HEADER_BYTES = 8 * 1024;
export const MAX_FIELD_BYTES = 256 * 1024;

const CRLF = Uint8Array.of(0x0d, 0x0a);
const HEADER_END = Uint8Array.of(0x0d, 0x0a, 0x0d, 0x0a);
const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder('utf-8', { fatal: true });

// buffer is the unread bytes, a view of store, which has room after it
// for more: appending copies each byte once, whatever the chunk sizes
// (verify-21, V21-4).
type BodyCursor = { readonly reader: ReadableStreamDefaultReader<Uint8Array>; buffer: Uint8Array; store: Uint8Array; ended: boolean };

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  const [first] = needle;
  for (let at = haystack.indexOf(first ?? 0, from); at >= 0 && at <= haystack.length - needle.length; at = haystack.indexOf(first ?? 0, at + 1)) {
    let matched = true;
    for (let step = 1; step < needle.length && matched; step += 1) matched = haystack[at + step] === needle[step];
    if (matched) return at;
  }
  return -1;
}

function malformed(): never {
  throw createAppError('ERR_INVALID_REQUEST');
}

// Appends the next chunk; false at the end of the body.
async function fill(cursor: BodyCursor): Promise<boolean> {
  if (cursor.ended) return false;
  const next = await cursor.reader.read().catch((error: unknown) => {
    throw createAppError('ERR_INVALID_REQUEST', error);
  });
  if (next.done) {
    cursor.ended = true;
    return false;
  }
  append(cursor, next.value);
  return true;
}

function append(cursor: BodyCursor, chunk: Uint8Array): void {
  const start = cursor.buffer.byteOffset - cursor.store.byteOffset;
  const end = start + cursor.buffer.length;
  const length = cursor.buffer.length + chunk.length;
  if (cursor.buffer.buffer === cursor.store.buffer && end + chunk.length <= cursor.store.length) {
    cursor.store.set(chunk, end);
    cursor.buffer = cursor.store.subarray(start, end + chunk.length);
    return;
  }
  const store = new Uint8Array(Math.max(2 * length, 64 * 1024));
  store.set(cursor.buffer);
  store.set(chunk, cursor.buffer.length);
  cursor.store = store;
  cursor.buffer = store.subarray(0, length);
}

// The bytes up to marker, at most limit of them, and drops the marker.
async function readUntil(cursor: BodyCursor, marker: Uint8Array, limit: number): Promise<Uint8Array> {
  for (let from = 0; ;) {
    const at = indexOfBytes(cursor.buffer, marker, from);
    if (at >= 0) {
      if (at > limit) malformed();
      const taken = cursor.buffer.slice(0, at);
      cursor.buffer = cursor.buffer.subarray(at + marker.length);
      return taken;
    }
    // The next search starts where this one could not have found a match.
    from = Math.max(0, cursor.buffer.length - marker.length + 1);
    if (cursor.buffer.length > limit + marker.length || !(await fill(cursor))) malformed();
  }
}

async function readBytes(cursor: BodyCursor, count: number): Promise<Uint8Array> {
  while (cursor.buffer.length < count) if (!(await fill(cursor))) malformed();
  const taken = cursor.buffer.slice(0, count);
  cursor.buffer = cursor.buffer.subarray(count);
  return taken;
}

type PartHeaders = { readonly name: string; readonly isFile: boolean };

function readPartHeaders(bytes: Uint8Array): PartHeaders {
  const disposition = latin1.decode(bytes).split('\r\n').find((line) => /^content-disposition:/iu.test(line));
  if (disposition === undefined || !/^content-disposition:\s*form-data\s*;/iu.test(disposition)) malformed();
  const name = /;\s*name="([^"]*)"/iu.exec(disposition)?.[1];
  if (name === undefined) malformed();
  return { name, isFile: /;\s*filename\*?=/iu.test(disposition) };
}

// The file part's content as a stream, up to the next delimiter. Bytes
// that could be the start of the delimiter are held back until the next
// chunk shows they are not.
function streamPart(cursor: BodyCursor, at: { readonly delimiter: Uint8Array; readonly state: { ended: boolean } }): ReadableStream<Uint8Array> {
  const { delimiter, state } = at;
  return new ReadableStream<Uint8Array>({
    pull: async (stream) => {
      for (;;) {
        const found = indexOfBytes(cursor.buffer, delimiter);
        if (found >= 0) {
          if (found > 0) stream.enqueue(cursor.buffer.slice(0, found));
          cursor.buffer = cursor.buffer.subarray(found + delimiter.length);
          state.ended = true;
          stream.close();
          return;
        }
        const safe = cursor.buffer.length - (delimiter.length - 1);
        if (safe > 0) {
          stream.enqueue(cursor.buffer.slice(0, safe));
          cursor.buffer = cursor.buffer.subarray(safe);
          return;
        }
        if (!(await fill(cursor))) malformed();
      }
    },
  });
}

export type MultipartField = { readonly name: string; readonly value: string };

export type MultipartHandlers<Received> = {
  readonly receiveFile: (stream: ReadableStream<Uint8Array>) => Promise<Received>;
  // Undoes receiveFile when the body is refused after the file part.
  readonly discardFile: (received: Received) => Promise<void>;
};

function readBoundary(contentType: string): Uint8Array {
  const boundary = /;\s*boundary=(?:"([^"]{1,70})"|([^\s;]{1,70}))/iu.exec(contentType);
  const text = boundary?.[1] ?? boundary?.[2];
  if (text === undefined) malformed();
  return Uint8Array.from(`--${text}`, (character) => character.charCodeAt(0) & 0xff);
}

type Collected<Received> = { readonly fields: MultipartField[]; received: { readonly value: Received } | null; fieldBytes: number };

async function readPart<Received>(cursor: BodyCursor, at: { readonly delimiter: Uint8Array; readonly handlers: MultipartHandlers<Received>; readonly collected: Collected<Received> }): Promise<void> {
  const headers = readPartHeaders(await readUntil(cursor, HEADER_END, MAX_HEADER_BYTES));
  const { collected } = at;
  if (headers.isFile) {
    if (headers.name !== 'file') throw createParamError('ERR_INVALID_REQUEST', headers.name);
    if (collected.received !== null) throw createParamError('ERR_INVALID_REQUEST', 'file');
    const state = { ended: false };
    collected.received = { value: await at.handlers.receiveFile(streamPart(cursor, { delimiter: at.delimiter, state })) };
    // A handler returns only once it has read the whole part.
    if (!state.ended) throw createAppError('ERR_INTERNAL');
    return;
  }
  const value = await readUntil(cursor, at.delimiter, MAX_FIELD_BYTES - collected.fieldBytes);
  collected.fieldBytes += value.length;
  try {
    collected.fields.push({ name: headers.name, value: utf8.decode(value) });
  } catch {
    malformed();
  }
}

// The text fields, and what receiveFile returned for the file part, if
// there was one. receiveFile must read its stream to the end or fail.
export async function readMultipartStream<Received>(body: ReadableStream<Uint8Array>, contentType: string, handlers: MultipartHandlers<Received>): Promise<{ readonly fields: readonly MultipartField[]; readonly received: { readonly value: Received } | null }> {
  const boundary = readBoundary(contentType);
  const delimiter = new Uint8Array(CRLF.length + boundary.length);
  delimiter.set(CRLF);
  delimiter.set(boundary, CRLF.length);
  const store = new Uint8Array(0);
  const cursor: BodyCursor = { reader: body.getReader(), buffer: store, store, ended: false };
  const collected: Collected<Received> = { fields: [], received: null, fieldBytes: 0 };
  try {
    // The preamble, if any, ends at the first boundary.
    await readUntil(cursor, boundary, MAX_HEADER_BYTES);
    for (;;) {
      const after = latin1.decode(await readBytes(cursor, 2));
      if (after === '--') break;
      if (after !== '\r\n') malformed();
      await readPart(cursor, { delimiter, handlers, collected });
    }
  } catch (error) {
    // Any refusal after the file was stored removes it (verify-21, V21-5).
    if (collected.received !== null) await handlers.discardFile(collected.received.value);
    throw error;
  } finally {
    await cursor.reader.cancel().catch(() => undefined);
  }
  return collected;
}
