// The signature_request resource's request and response schemas (api.md).
// Registered through @hono/zod-openapi, so they are both
// the runtime validation and the emitted spec.
import { z } from '@hono/zod-openapi';
import {
  ATTESTATION_OUTCOMES, BRANDING_STYLES, DELIVERY_METHODS, MIN_EXPIRES_IN_DAYS, REQUEST_OUTCOMES, REQUEST_STATUSES, SIGNATURE_FIELD_KINDS, SIGNATURE_FIELD_RESULTS, SIGNATURE_FIELD_SOURCES,
} from '@/requests/requests-shared';
import { metadataSchema, prefixedIDSchema } from '@/api-kit/api-schemas';
import { ORIGINAL_STATES, RELEASE_STATES } from '@/originals/originals-shared';

// Multipart sends every value as a string, so these accept "true", "false"
// and numeric strings beside the JSON types.
const booleanParam = z.union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')]);
function integerParam(min: number, max: number) {
  return z.union([z.number(), z.string().regex(/^-?\d+$/u).transform(Number)]).pipe(z.number().int().min(min).max(max));
}
function numberParam(min: number, max: number) {
  return z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/u).transform(Number)]).pipe(z.number().min(min).max(max));
}

// US only in v1. postal_code "00000" is the test address that
// USPS cannot deliver to.
const addressSchema = z.object({
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(100),
  state: z.string().regex(/^[A-Z]{2}$/u),
  postal_code: z.string().regex(/^\d{5}(-\d{4})?$/u),
});

// Signer coordinates: checked, then discarded. Nothing reads
// them after validation until local PO boxes exist, so they are never
// sealed, stored, logged or echoed. Bounds and descriptions sit on each
// property so the spec and the reference pages carry them.
const COORDINATES_NOTE = 'Not stored: checked and discarded until local return boxes exist. Does not replace signer.address for mailed delivery. Send only coordinates you already hold; never prompt a signer for device location for this field.';
const coordinatesSchema = z.object({
  latitude: numberParam(-90, 90).openapi({ minimum: -90, maximum: 90, description: `Latitude in decimal degrees. ${COORDINATES_NOTE}` }),
  longitude: numberParam(-180, 180).openapi({ minimum: -180, maximum: 180, description: `Longitude in decimal degrees. ${COORDINATES_NOTE}` }),
}).openapi('SignerCoordinates');

const signerSchema = z.object({
  name: z.string().trim().min(1).max(200).optional().openapi({
    description: 'Required for mail and mail_with_return_envelope delivery, to address the letter. Optional otherwise: the signer signs on paper.',
  }),
  address: addressSchema.optional().openapi({
    description: 'The postal address. Required for mail and mail_with_return_envelope delivery. Its city and state are kept with the request until its data is deleted.',
  }),
  coordinates: coordinatesSchema.optional(),
  email: z.email().max(254).optional(),
});

const originalSchema = z.discriminatedUnion('disposition', [
  z.object({ disposition: z.literal('destroy') }),
  z.object({ disposition: z.literal('hold'), hold_days: integerParam(30, 2555) }),
]);

// Rectangles in PDF points on the page as displayed: from the lower left
// corner of its CropBox, after its /Rotate. Anchors and the text tags found
// in the PDF itself resolve to rectangles in the same space.
const rectFieldSchema = z.object({
  page: integerParam(1, 30),
  x: numberParam(0, 14400),
  y: numberParam(0, 14400),
  width: numberParam(1, 14400),
  height: numberParam(1, 14400),
  kind: z.enum(SIGNATURE_FIELD_KINDS).default('sign'),
  label: z.string().max(100).optional(),
}).openapi('SignatureFieldRect', {
  description: 'A rectangle in PDF points on the page as displayed: x and y from the lower left corner of its CropBox, after its /Rotate. It must lie on the page.',
});
const anchorFieldSchema = z.object({
  anchor: z.string().min(1).max(200),
  offset_x: numberParam(-14400, 14400).default(0),
  offset_y: numberParam(-14400, 14400).default(0),
  kind: z.enum(SIGNATURE_FIELD_KINDS).default('sign'),
  label: z.string().max(100).optional(),
}).openapi('SignatureFieldAnchor', {
  description: 'Text to find in the PDF. Every occurrence gets a field (180 by 36 points to sign, 108 by 24 for a date) that starts at the end of the text on its baseline, moved by offset_x and offset_y and kept on the page. Text not found fails with signature_field_not_found.',
});

const requestOptionsShape = {
  signer: signerSchema.default({}),
  delivery: z.enum(DELIVERY_METHODS).default('link').openapi({
    description: 'mail_with_return_envelope holds at most 4 pages, counting a signature page we add and the unbranded return sheet; more fails with page_limit_for_return_envelope. A live mail delivery verifies the address first, and fails with outbound_capacity when the month is full. For either mail delivery, address line1 and line2 together are at most 50 characters. email needs the email_delivery feature and signer.email, and emails the signer link once the request is created: in live mode to signer.email; in test mode only to your account\'s own email address, marked [TEST], and never to the signer. Either can fail with outbound_capacity.',
  }),
  branding: z.enum(BRANDING_STYLES).default('standard'),
  attestation: booleanParam.default(false),
  original: originalSchema.default({ disposition: 'destroy' }),
  expires_in_days: integerParam(MIN_EXPIRES_IN_DAYS, 180).default(60),
  scan_retention_days: integerParam(30, 2555).default(365),
  keep_envelope_image: booleanParam.default(false),
  signature_fields: z.array(z.union([rectFieldSchema, anchorFieldSchema])).max(20).optional().openapi({
    description: 'Where the signer signs, beside the text tags {{sign}}, {{sign:Label}} and {{date}} found in the PDF. With no tags and no fields, a signature page is appended.',
  }),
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

export const extendOriginalBodySchema = z.object({
  hold_days: z.number().int().min(30).max(2555).openapi({ description: 'Days to add to held_until.' }),
}).openapi('OriginalExtend');

export const releaseOriginalBodySchema = z.object({
  to: addressSchema.extend({ name: z.string().trim().min(1).max(200) }).openapi({
    description: 'Who receives the original, at a US address. Sealed under the request\'s key and deleted 90 days after the release.',
  }),
}).openapi('OriginalRelease');

const priceSchema = z.object({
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
}).openapi('Price', {
  description: 'Charged at create, in cents. A line stays refundable until its settles_on event. pages settles when the first return is received; creation_fee (part of the pages price, not added to it) settles on caller_end: a return, a caller cancel or an expiry. outbound_letter (which includes the return envelope and the first 3 pages of the document) and outbound_page (each page after those) settle once the letter is mailed; attestation when the attestation is done; hold (the first year) and hold_further_year (each further year begun) when the original is filed. A release, charged when it is confirmed, adds release and release_postage, which settle when staff mail the original. A cancel or an expiry with nothing returned refunds every other line still refundable. A request we end (the letter was rejected for mailing, or staff canceled it) refunds every line, the creation fee included. amount may differ from quantity times unit_amount (the minimum, and the creation fee carved out of pages). total excludes refunded lines.',
});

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
    result: z.enum(SIGNATURE_FIELD_RESULTS).nullable().openapi({ description: 'What staff found in the field on the returned page; null until it is checked. A correction may change it (signature_request.corrected).' }),
  })),
  tracking: z.object({
    outbound: z.object({
      carrier: z.literal('usps'),
      events: z.array(z.object({
        type: z.string().openapi({ description: 'mailed, in_transit, in_local_area, re-routed, processed_for_delivery, delivered or returned_to_sender.' }),
        occurred: z.string(),
      })),
    }).nullable().openapi({ description: 'The outbound letter\'s journey, oldest first, for mail deliveries; null for others. Test mode letters report no events.' }),
  }),
  price: priceSchema,
  result: z.object({
    outcome: z.enum(REQUEST_OUTCOMES),
    received_at: z.string().nullable(),
    postmark: z.null(),
    scan: z.string().nullable(),
    receipt: z.string().nullable().openapi({ description: 'Traceability accounts only: the signed custody receipt, a compact JWS (EdDSA) to verify against the published key set of the request\'s mode; null otherwise or until the request is final. Test receipts say livemode false and verify only against the test keys.' }),
    original: z.object({
      disposition: z.enum(['destroy', 'hold']),
      state: z.enum(ORIGINAL_STATES).openapi({ description: 'pending until the paper is filed or destroyed; held; destroyed; released by tracked mail. original.disposed fires when it is filed for a hold, destroyed or released.' }),
      held_until: z.string().nullable().openapi({ description: 'For a hold, the end of the hold; extend it before then with extend_original.' }),
      release: z.object({
        id: z.string(),
        status: z.enum(RELEASE_STATES).openapi({ description: 'pending until the account user confirms it in the dashboard; confirmed until we mail it; mailed with a tracking number.' }),
        tracking_number: z.string().nullable().openapi({ description: 'USPS Priority Mail tracking, once mailed.' }),
      }).nullable().openapi({ description: 'The release asked for with release_original, if any.' }),
    }),
    attestation: z.enum(ATTESTATION_OUTCOMES).nullable().openapi({ description: 'What staff found on the paper when attestation was ordered and done: no_sign_of_printing, printed (outcome rejected) or alternative_method (a stamp, a mark, an assistive device); null otherwise.' }),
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
  // Echoed from the body: a quote stores nothing.
  metadata: metadataSchema,
}).openapi('Quote');

export const listRequestsQuerySchema = z.object({
  status: z.enum(REQUEST_STATUSES).optional().openapi({ param: { name: 'status', in: 'query' } }),
  'created[gte]': z.iso.datetime().optional().openapi({ param: { name: 'created[gte]', in: 'query' } }),
  'created[lte]': z.iso.datetime().optional().openapi({ param: { name: 'created[lte]', in: 'query' } }),
  'updated[gte]': z.iso.datetime().optional().openapi({ param: { name: 'updated[gte]', in: 'query' } }),
});
