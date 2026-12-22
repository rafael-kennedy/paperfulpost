// The six public statuses and their details (api.md, Public statuses).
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
// The attester's three outcomes.
export const ATTESTATION_OUTCOMES = ['no_sign_of_printing', 'printed', 'alternative_method'] as const;
