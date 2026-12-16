// Schemas every route shares, registered through @hono/zod-openapi so the
// spec is emitted from the routes themselves (plan 0002, unit 2).
import { z } from '@hono/zod-openapi';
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
