// Schemas every route shares, registered through @hono/zod-openapi so the
// spec is emitted from the routes themselves (plan 0002, unit 2).
import { z } from '@hono/zod-openapi';
import { createParamError } from '@/errors/app-error';
import { PUBLIC_ERROR_CODES, PUBLIC_ERROR_TYPES, type PublicErrorCode } from '@/errors/errors-shared';

const PUBLIC_CODES = Object.values(PUBLIC_ERROR_CODES).map((entry): PublicErrorCode => entry.code);

export const errorSchema = z.object({
  error: z.object({
    type: z.enum(PUBLIC_ERROR_TYPES),
    code: z.enum(PUBLIC_CODES),
    message: z.string(),
    param: z.string().nullable(),
    doc_url: z.string(),
    request_id: z.string(),
  }),
}).openapi('Error');

// Every operation answers errors with the one Error schema; check-codes.mjs
// checks the emitted spec for it.
export const ERROR_RESPONSES = {
  '4XX': { description: 'A request error. See error.code.', content: { 'application/json': { schema: errorSchema } } },
  '5XX': { description: 'Our error; safe to retry.', content: { 'application/json': { schema: errorSchema } } },
} as const;

export function jsonResponse<Schema extends z.ZodType>(description: string, schema: Schema) {
  return { description, content: { 'application/json': { schema } } };
}

// Typed public IDs (api.md): the prefix is checked before any lookup.
export function prefixedIDSchema(prefix: string) {
  return z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9]{1,64}$`, 'u'));
}

export function idParamsSchema(prefix: string) {
  return z.object({ id: prefixedIDSchema(prefix).openapi({ param: { name: 'id', in: 'path' }, example: `${prefix}_2MqT8wY4hFz` }) });
}

// Cursor pagination (api.md, Pagination).
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(10).openapi({ param: { name: 'limit', in: 'query' } }),
  starting_after: z.string().max(80).optional().openapi({ param: { name: 'starting_after', in: 'query' } }),
  ending_before: z.string().max(80).optional().openapi({ param: { name: 'ending_before', in: 'query' } }),
});

export function listSchema<Entry extends z.ZodType>(entrySchema: Entry) {
  return z.object({ object: z.literal('list'), data: z.array(entrySchema), has_more: z.boolean() });
}

// ISO 8601 UTC, as every object's created field.
export function toISO(value: Date): string {
  return value.toISOString();
}

// metadata on every object (api.md; Rafael, 2026-12-16): any JSON object, at most 4 KB serialized
// and 5 levels deep. Plan 0002 adds Stripe's caps of 50 keys of up to 40
// characters, which also bound the index HMACs one call computes.
const METADATA_MAX_BYTES = 4096;
const METADATA_MAX_DEPTH = 5;
const METADATA_MAX_KEYS = 50;

function measureDepth(value: unknown): number {
  if (Array.isArray(value)) return 1 + Math.max(0, ...value.map(measureDepth));
  if (typeof value === 'object' && value !== null) return 1 + Math.max(0, ...Object.values(value).map(measureDepth));
  return 0;
}

// Keys that name an object's prototype or constructor are refused (V3-1),
// as in multipart field names and metadata[key] filters. A JSON __proto__
// key never reaches here: the schema library drops it from its output.
const RESERVED_METADATA_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export function isReservedMetadataKey(key: string): boolean {
  return RESERVED_METADATA_KEYS.has(key);
}

export const metadataSchema = z.record(z.string().min(1).max(40).refine((key) => !isReservedMetadataKey(key)), z.unknown()).superRefine((value, context) => {
  if (Object.keys(value).length > METADATA_MAX_KEYS) context.addIssue({ code: 'custom', message: 'too many keys' });
  if (new TextEncoder().encode(JSON.stringify(value)).length > METADATA_MAX_BYTES) context.addIssue({ code: 'custom', message: 'over 4 KB' });
  if (measureDepth(value) > METADATA_MAX_DEPTH) context.addIssue({ code: 'custom', message: 'over 5 levels' });
}).openapi('Metadata', { description: 'Any JSON object up to 4 KB serialized, 5 levels deep and 50 keys. No personal data. On signature requests, top-level string values can be filtered on.' });

// POST .../metadata and an endpoint update: the given keys are merged into
// the stored metadata and a key set to null is removed; the result is held
// to the same limits as at create.
export function mergeMetadata(stored: Readonly<Record<string, unknown>>, changes: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const merged = Object.fromEntries(Object.entries({ ...stored, ...changes }).filter(([, value]) => value !== null));
  if (!metadataSchema.safeParse(merged).success) throw createParamError('ERR_INVALID_REQUEST', 'metadata');
  return merged;
}
