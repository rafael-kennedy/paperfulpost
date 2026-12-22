// The six public statuses and their details (api.md, Public statuses).
import { z } from 'zod';

export const REQUEST_STATUS_DETAILS = {
  awaiting_signer: ['printing', 'in_mail', 'delivered', 'return_in_mail'],
  processing: ['received', 'checking', 'attesting'],
  requires_action: ['content_mismatch', 'missing_page', 'blank_field', 'undeliverable', 'unreadable'],
  completed: [],
  canceled: ['by_caller', 'by_staff', 'lob_failure', 'account_closed'],
  expired: [],
} as const;

export type RequestStatus = keyof typeof REQUEST_STATUS_DETAILS;

// The details a status allows, as plain strings, for checks on input.
export function readStatusDetails(status: RequestStatus): readonly string[] {
  return REQUEST_STATUS_DETAILS[status];
}
export const REQUEST_STATUSES = ['awaiting_signer', 'processing', 'requires_action', 'completed', 'canceled', 'expired'] as const satisfies readonly RequestStatus[];

export const REQUEST_OUTCOMES = ['signed', 'refused', 'rejected'] as const;
export type RequestOutcome = (typeof REQUEST_OUTCOMES)[number];
export const DELIVERY_METHODS = ['link', 'mail', 'mail_with_return_envelope', 'email'] as const;

// The deliveries that print and post a letter.
export function isMailedDelivery(delivery: string): boolean {
  return delivery === 'mail' || delivery === 'mail_with_return_envelope';
}
export const BRANDING_STYLES = ['standard', 'unbranded'] as const;
export const ORIGINAL_DISPOSITIONS = ['destroy', 'hold'] as const;
export const SIGNATURE_FIELD_SOURCES = ['tag', 'anchor', 'rect', 'appended'] as const;
export const SIGNATURE_FIELD_KINDS = ['sign', 'date'] as const;
// A field's result at the verifier's field check.
export const SIGNATURE_FIELD_RESULTS = ['signed', 'blank', 'unclear', 'alternative_method'] as const;
// The shortest expires_in_days a request may have.
export const MIN_EXPIRES_IN_DAYS = 7;
// The attester's three outcomes.
export const ATTESTATION_OUTCOMES = ['no_sign_of_printing', 'printed', 'alternative_method'] as const;

// A signature request as the dashboard reads it from the dashboard API:
// the fields its screens show.
export const requestViewSchema = z.object({
  id: z.string(),
  created: z.string(),
  updated: z.string(),
  status: z.enum(REQUEST_STATUSES),
  status_detail: z.string().nullable(),
  options: z.object({
    delivery: z.enum(DELIVERY_METHODS), branding: z.enum(BRANDING_STYLES), attestation: z.boolean(), original: z.enum(ORIGINAL_DISPOSITIONS),
    hold_days: z.number().nullable(), scan_retention_days: z.number(),
  }),
  tracking: z.object({ outbound: z.object({ events: z.array(z.object({ type: z.string(), occurred: z.string() })) }).nullable() }),
  price: z.object({
    total: z.number(),
    lines: z.array(z.object({ code: z.string(), quantity: z.number(), amount: z.number(), state: z.enum(['refundable', 'settled', 'refunded']), settles_on: z.string() })),
  }),
  result: z.object({
    outcome: z.enum(REQUEST_OUTCOMES),
    received_at: z.string().nullable(),
    scan: z.string().nullable(),
    receipt: z.string().nullable(),
    attestation: z.enum(ATTESTATION_OUTCOMES).nullable(),
    original: z.object({ state: z.string(), held_until: z.string().nullable(), release: z.object({ id: z.string(), status: z.string(), tracking_number: z.string().nullable() }).nullable() }),
  }).nullable(),
  expires_at: z.string(),
  data_deleted: z.boolean(),
  metadata: z.record(z.string(), z.unknown()),
});
export type RequestView = z.infer<typeof requestViewSchema>;

// The short-lived link to a returned scan on the files origin.
export const scanLinkSchema = z.object({ url: z.url(), expires_at: z.string() });

export const releaseAddressViewSchema = z.object({
  address: z.object({
    name: z.string(), line1: z.string(), line2: z.string().optional(), city: z.string(), state: z.string(), postal_code: z.string(),
  }),
});

export const releaseConfirmedSchema = z.object({ id: z.string(), status: z.literal('confirmed') });
