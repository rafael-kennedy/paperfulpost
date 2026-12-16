// Routes that take a PDF accept JSON or multipart (api.md: the curl example
// sends -F "signer[name]=..."). The PDF streams to receiveFile as it
// arrives; fields after it are still read and checked. Multipart fields use bracket paths, which
// become the same nested object the JSON body has, and are then checked by
// the same schema. Values arrive as strings, so the schemas accept "true"
// and numeric strings where JSON would send booleans and numbers.
import type { z } from 'zod';
import { createAppError, createParamError } from '@/errors/app-error';
import { throwValidationError } from '@/server/respond-to-api-error';
import type { APIContext } from '@/server/api-context';
import { MAX_FIELD_BYTES, readMultipartStream, type MultipartField } from '@/server/read-upload-stream';

// The upload cap plus room for the other fields and part headers.
const MULTIPART_OVERHEAD_BYTES = MAX_FIELD_BYTES + 64 * 1024;

// The field tree is built from Maps, so no field name can reach
// Object.prototype while it is built (V3-1).
type FieldNode = string | FieldTree;
type FieldTree = Map<string, FieldNode>;

// Names that reach Object.prototype or a constructor through a plain
// object. Refused outright, never skipped, so a caller learns at once.
const FORBIDDEN_SEGMENTS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

function splitBracketPath(name: string): string[] | null {
  const match = /^([A-Za-z0-9_]+)((?:\[[A-Za-z0-9_]*\])*)$/u.exec(name);
  if (match === null) return null;
  const rest = [...(match[2] ?? '').matchAll(/\[([A-Za-z0-9_]*)\]/gu)].map((part) => part[1] ?? '');
  const path = [match[1] ?? '', ...rest];
  return path.some((segment) => FORBIDDEN_SEGMENTS.has(segment)) ? null : path;
}

function setPath(target: FieldTree, path: readonly string[], value: string): void {
  let node = target;
  for (const [index, key] of path.entries()) {
    if (index === path.length - 1) {
      node.set(key, value);
      return;
    }
    const child = node.get(key) ?? new Map<string, FieldNode>();
    if (typeof child === 'string') throw createParamError('ERR_INVALID_REQUEST', path.slice(0, index + 1).join('.'));
    node.set(key, child);
    node = child;
  }
}

// Maps keyed 0, 1, 2 ... become arrays, as signature_fields[0][page]. The
// plain objects are built by Object.fromEntries, which defines own
// properties and never invokes the __proto__ setter.
function toPlain(node: FieldNode): unknown {
  if (typeof node === 'string') return node;
  const keys = [...node.keys()];
  const values = [...node.values()].map(toPlain);
  if (keys.length > 0 && keys.every((key, position) => key === String(position))) return values;
  return Object.fromEntries(keys.map((key, position) => [key, values[position]]));
}

export type UploadBody<T, Received> = { readonly input: T; readonly upload: Received | null };

function parseInput<Schema extends z.ZodType>(schema: Schema, raw: unknown): z.infer<Schema> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throwValidationError(parsed.error);
  return parsed.data;
}

// The route's media type gate has refused anything but JSON here; an
// absent body is checked as {}.
async function readJSONBody(c: APIContext, contentType: string): Promise<unknown> {
  if (!/^application\/json/iu.test(contentType)) return {};
  return c.req.json().catch((error: unknown) => {
    throw createAppError('ERR_INVALID_REQUEST', error);
  });
}

// Bracketed field names become nested objects.
function buildFieldTree(fields: readonly MultipartField[]): FieldTree {
  const tree: FieldTree = new Map();
  for (const { name, value } of fields) {
    const path = splitBracketPath(name);
    if (path === null) throw createParamError('ERR_INVALID_REQUEST', name);
    setPath(tree, path, value);
  }
  return tree;
}

export type UploadOptions<Schema extends z.ZodType, Received> = {
  readonly schema: Schema;
  readonly maxUploadBytes: number;
  // Reads the PDF, named file, to its end as it arrives (plan 0002,
  // Revision: streaming upload and incremental stamping).
  readonly receiveFile: (stream: ReadableStream<Uint8Array>) => Promise<Received>;
  // Undoes receiveFile when the rest of the body is refused.
  readonly discardFile: (received: Received) => Promise<void>;
};

// A body that declares more than the cap is refused before any of it is read.
function readMultipartBody(c: APIContext, maxUploadBytes: number): ReadableStream<Uint8Array> {
  const declared = Number(c.req.header('content-length') ?? 'NaN');
  if (Number.isFinite(declared) && declared > maxUploadBytes + MULTIPART_OVERHEAD_BYTES) throw createParamError('ERR_FILE_TOO_LARGE', 'file');
  if (c.req.raw.body === null) throw createAppError('ERR_INVALID_REQUEST');
  return c.req.raw.body;
}

export async function readUploadBody<Schema extends z.ZodType, Received>(c: APIContext, options: UploadOptions<Schema, Received>): Promise<UploadBody<z.infer<Schema>, Received>> {
  const contentType = c.req.header('content-type') ?? '';
  if (!/^multipart\/form-data/iu.test(contentType)) return { input: parseInput(options.schema, await readJSONBody(c, contentType)), upload: null };
  const { fields, received } = await readMultipartStream(readMultipartBody(c, options.maxUploadBytes), contentType, { receiveFile: options.receiveFile, discardFile: options.discardFile });
  try {
    return { input: parseInput(options.schema, toPlain(buildFieldTree(fields))), upload: received?.value ?? null };
  } catch (error) {
    if (received !== null) await options.discardFile(received.value);
    throw error;
  }
}
