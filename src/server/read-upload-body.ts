// Routes that take a PDF accept JSON or multipart (api.md: the curl example
// sends -F "signer[name]=..."). Multipart fields use bracket paths, which
// become the same nested object the JSON body has, and are then checked by
// the same schema. Values arrive as strings, so the schemas accept "true"
// and numeric strings where JSON would send booleans and numbers.
import type { z } from 'zod';
import { createAppError, createParamError } from '@/errors/app-error';
import { throwValidationError } from '@/server/respond-to-api-error';
import type { APIContext } from '@/server/api-context';

// The upload cap plus room for the other fields.
const MULTIPART_OVERHEAD_BYTES = 256 * 1024;

type Nested = { [key: string]: Nested | string };

function splitBracketPath(name: string): string[] | null {
  const match = /^([A-Za-z0-9_]+)((?:\[[A-Za-z0-9_]*\])*)$/u.exec(name);
  if (match === null) return null;
  const rest = [...(match[2] ?? '').matchAll(/\[([A-Za-z0-9_]*)\]/gu)].map((part) => part[1] ?? '');
  return [match[1] ?? '', ...rest];
}

function setPath(target: Nested, path: readonly string[], value: string): void {
  let node = target;
  for (const [index, key] of path.entries()) {
    if (index === path.length - 1) {
      node[key] = value;
      return;
    }
    const child = node[key];
    if (typeof child === 'string') throw createParamError('ERR_INVALID_REQUEST', path.slice(0, index + 1).join('.'));
    node = child ?? (node[key] = {});
  }
}

// Objects keyed 0, 1, 2 ... become arrays, as signature_fields[0][page].
function toPlain(node: Nested | string): unknown {
  if (typeof node === 'string') return node;
  const keys = Object.keys(node);
  const plain = Object.fromEntries(keys.map((key) => [key, toPlain(node[key] ?? '')]));
  if (keys.length > 0 && keys.every((key, position) => key === String(position))) return keys.map((key) => plain[key]);
  return plain;
}

export type UploadBody<T> = { readonly input: T; readonly upload: Uint8Array | null };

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

async function readMultipartForm(c: APIContext, maxUploadBytes: number): Promise<FormData> {
  const declared = Number(c.req.header('content-length') ?? 'NaN');
  if (Number.isFinite(declared) && declared > maxUploadBytes + MULTIPART_OVERHEAD_BYTES) throw createParamError('ERR_FILE_TOO_LARGE', 'file');
  try {
    return await c.req.raw.formData();
  } catch (error) {
    throw createAppError('ERR_INVALID_REQUEST', error);
  }
}

// Bracketed field names become nested objects; the one blob allowed is
// the PDF, named file.
async function collectFields(form: FormData, maxUploadBytes: number): Promise<{ fields: Nested; upload: Uint8Array | null }> {
  const fields: Nested = {};
  let upload: Uint8Array | null = null;
  for (const [name, value] of form.entries()) {
    if (typeof value !== 'string') {
      if (name !== 'file') throw createParamError('ERR_INVALID_REQUEST', name);
      if (value.size > maxUploadBytes) throw createParamError('ERR_FILE_TOO_LARGE', 'file');
      upload = new Uint8Array(await value.arrayBuffer());
      continue;
    }
    const path = splitBracketPath(name);
    if (path === null) throw createParamError('ERR_INVALID_REQUEST', name);
    setPath(fields, path, value);
  }
  return { fields, upload };
}

export async function readUploadBody<Schema extends z.ZodType>(
  c: APIContext,
  options: { readonly schema: Schema; readonly maxUploadBytes: number },
): Promise<UploadBody<z.infer<Schema>>> {
  const contentType = c.req.header('content-type') ?? '';
  if (!/^multipart\/form-data/iu.test(contentType)) return { input: parseInput(options.schema, await readJSONBody(c, contentType)), upload: null };
  const { fields, upload } = await collectFields(await readMultipartForm(c, options.maxUploadBytes), options.maxUploadBytes);
  return { input: parseInput(options.schema, toPlain(fields)), upload };
}
