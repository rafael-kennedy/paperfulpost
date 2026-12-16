// The signature_request resource's request and response schemas (api.md;
// plan 0006, API). Registered through @hono/zod-openapi, so they are both
// the runtime validation and the emitted spec.
import { z } from '@hono/zod-openapi';
import { BRANDING_STYLES, DELIVERY_METHODS, REQUEST_OUTCOMES, REQUEST_STATUSES, SIGNATURE_FIELD_KINDS, SIGNATURE_FIELD_SOURCES } from '@/requests/requests-shared';
import { prefixedIDSchema } from '@/server/api-schemas';

// Multipart sends every value as a string, so these accept "true", "false"
// and numeric strings beside the JSON types.
const booleanParam = z.union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')]);
function integerParam(min: number, max: number) {
  return z.union([z.number(), z.string().regex(/^-?\d+$/u).transform(Number)]).pipe(z.number().int().min(min).max(max));
}
function numberParam(min: number, max: number) {
  return z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/u).transform(Number)]).pipe(z.number().min(min).max(max));
}

// metadata (Rafael, 2026-12-16): any JSON object, at most 4 KB serialized
// and 5 levels deep. Plan 0002 adds Stripe's caps of 50 keys of up to 40
// characters, which also bound the index HMACs one call computes.
export const METADATA_MAX_BYTES = 4096;
const METADATA_MAX_DEPTH = 5;
const METADATA_MAX_KEYS = 50;

function measureDepth(value: unknown): number {
  if (Array.isArray(value)) return 1 + Math.max(0, ...value.map(measureDepth));
  if (typeof value === 'object' && value !== null) return 1 + Math.max(0, ...Object.values(value).map(measureDepth));
  return 0;
}

export const metadataSchema = z.record(z.string().min(1).max(40), z.unknown()).superRefine((value, context) => {
  if (Object.keys(value).length > METADATA_MAX_KEYS) context.addIssue({ code: 'custom', message: 'too many keys' });
  if (new TextEncoder().encode(JSON.stringify(value)).length > METADATA_MAX_BYTES) context.addIssue({ code: 'custom', message: 'over 4 KB' });
  if (measureDepth(value) > METADATA_MAX_DEPTH) context.addIssue({ code: 'custom', message: 'over 5 levels' });
}).openapi('Metadata', { description: 'Any JSON object up to 4 KB serialized, 5 levels deep and 50 keys. No personal data. Top-level string values can be filtered on.' });

// US only in v1 (plan 0006). postal_code "00000" is the test address that
// USPS cannot deliver to.
const addressSchema = z.object({
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(100),
  state: z.string().regex(/^[A-Z]{2}$/u),
  postal_code: z.string().regex(/^\d{5}(-\d{4})?$/u),
});

const signerSchema = z.object({
  name: z.string().trim().min(1).max(200),
  address: addressSchema.optional(),
  email: z.email().max(254).optional(),
});

const originalSchema = z.discriminatedUnion('disposition', [
  z.object({ disposition: z.literal('destroy') }),
  z.object({ disposition: z.literal('hold'), hold_days: integerParam(30, 2555) }),
]);

// Rectangles in PDF points from the page's lower left corner. Anchors are
// resolved by unit 2b, with text tags found in the PDF itself.
const rectFieldSchema = z.object({
  page: integerParam(1, 30),
  x: numberParam(0, 14400),
  y: numberParam(0, 14400),
  width: numberParam(1, 14400),
  height: numberParam(1, 14400),
  kind: z.enum(SIGNATURE_FIELD_KINDS).default('sign'),
  label: z.string().max(100).optional(),
});
const anchorFieldSchema = z.object({
  anchor: z.string().min(1).max(200),
  offset_x: numberParam(-14400, 14400).default(0),
  offset_y: numberParam(-14400, 14400).default(0),
  kind: z.enum(SIGNATURE_FIELD_KINDS).default('sign'),
  label: z.string().max(100).optional(),
});

const requestOptionsShape = {
  signer: signerSchema,
  delivery: z.enum(DELIVERY_METHODS).default('link'),
  branding: z.enum(BRANDING_STYLES).default('standard'),
  attestation: booleanParam.default(false),
  original: originalSchema.default({ disposition: 'destroy' }),
  expires_in_days: integerParam(7, 180).default(60),
  scan_retention_days: integerParam(30, 2555).default(365),
  keep_envelope_image: booleanParam.default(false),
  signature_fields: z.array(z.union([rectFieldSchema, anchorFieldSchema])).max(20).optional(),
  webhook_endpoint: prefixedIDSchema('we').optional(),
  metadata: metadataSchema.optional(),
};

export const createRequestBodySchema = z.object({
  file: z.string().max(2048).optional().openapi({ description: 'A file_ ID from POST /v1/files, an https URL we fetch once, or (multipart) the PDF itself.' }),
  ...requestOptionsShape,
}).openapi('SignatureRequestCreate');

export type CreateRequestInput = z.infer<typeof createRequestBodySchema>;

// Same body as a create; a page count may stand in for the file.
export const quoteBodySchema = z.object({
  file: z.string().max(2048).optional(),
  page_count: integerParam(1, 30).optional(),
  ...requestOptionsShape,
}).openapi('QuoteCreate');

export const metadataBodySchema = z.object({ metadata: metadataSchema }).openapi('SignatureRequestMetadataUpdate', {
  description: 'Merged into the stored metadata: each key given replaces its value, and a key set to null is removed.',
});

export const priceSchema = z.object({
  currency: z.literal('usd'),
  total: z.number().int(),
  lines: z.array(z.object({
    code: z.string(),
    quantity: z.number().int(),
    unit_amount: z.number().int(),
    amount: z.number().int(),
    state: z.enum(['refundable', 'settled', 'refunded']),
    settles_on: z.string(),
  })),
}).openapi('Price');

export const signatureRequestSchema = z.object({
  id: z.string(),
  object: z.literal('signature_request'),
  livemode: z.boolean(),
  created: z.string(),
  updated: z.string(),
  status: z.enum(REQUEST_STATUSES),
  status_detail: z.string().nullable(),
  file: z.string().nullable(),
  signer: z.object({ name_hmac: z.string().nullable(), address_hmac: z.string().nullable() }),
  options: z.object({
    branding: z.enum(BRANDING_STYLES),
    delivery: z.enum(DELIVERY_METHODS),
    attestation: z.boolean(),
    original: z.enum(['destroy', 'hold']),
    hold_days: z.number().int().nullable(),
    scan_retention_days: z.number().int(),
    keep_envelope_image: z.boolean(),
  }),
  signature_fields: z.array(z.object({
    page: z.number().int(), x: z.number(), y: z.number(), width: z.number(), height: z.number(),
    kind: z.enum(SIGNATURE_FIELD_KINDS), source: z.enum(SIGNATURE_FIELD_SOURCES), label: z.string().nullable(),
  })),
  tracking: z.object({ outbound: z.null() }),
  price: priceSchema,
  result: z.object({
    outcome: z.enum(REQUEST_OUTCOMES),
    received_at: z.string().nullable(),
    postmark: z.null(),
    scan: z.string().nullable(),
    receipt: z.null(),
    original: z.object({ disposition: z.enum(['destroy', 'hold']), held_until: z.string().nullable() }),
  }).nullable(),
  webhook_endpoint: z.string().nullable(),
  expires_at: z.string(),
  data_deleted: z.boolean(),
  signer_url: z.string().nullable().openapi({ description: 'Only in the create and signer_link responses; never stored or replayed.' }),
  pdf_url: z.string().nullable().openapi({ description: 'Only in the create and signer_link responses; never stored or replayed.' }),
  metadata: z.record(z.string(), z.unknown()),
}).openapi('SignatureRequest');

export type SignatureRequestObject = z.infer<typeof signatureRequestSchema>;

export const quoteSchema = z.object({
  id: z.string(),
  object: z.literal('quote'),
  livemode: z.boolean(),
  created: z.string(),
  page_count: z.number().int(),
  price: priceSchema,
}).openapi('Quote');

export const listRequestsQuerySchema = z.object({
  status: z.enum(REQUEST_STATUSES).optional().openapi({ param: { name: 'status', in: 'query' } }),
  'created[gte]': z.iso.datetime().optional().openapi({ param: { name: 'created[gte]', in: 'query' } }),
  'created[lte]': z.iso.datetime().optional().openapi({ param: { name: 'created[lte]', in: 'query' } }),
  'updated[gte]': z.iso.datetime().optional().openapi({ param: { name: 'updated[gte]', in: 'query' } }),
});
