import type { signatureFieldsTable } from '@/requests/requests-schema';
import { SIGNATURE_FIELD_KINDS, SIGNATURE_FIELD_SOURCES } from '@/requests/requests-shared';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type SignatureFieldRow = typeof signatureFieldsTable.$inferInsert;

const LABELS = ['Signer', 'Witness', 'Lessee signature', 'Guarantor', 'Date'];
const ANCHORS = ['Signature:', 'Sign here', 'Signed:', 'X ______'];

// A resolved field on a US Letter page (612 by 792 points).
export function generateSignatureField(
  overrides: Partial<SignatureFieldRow> & { readonly requestID: string; readonly accountID: string },
  rng: Rng,
): SignatureFieldRow {
  const source = overrides.source ?? rng.pick(SIGNATURE_FIELD_SOURCES);
  const width = rng.integer(120, 260);
  const height = rng.integer(24, 60);
  return {
    id: rng.uuid(),
    mode: 'test',
    position: 1,
    source,
    kind: rng.pick(SIGNATURE_FIELD_KINDS),
    label: rng.chance(0.4) ? rng.pick(LABELS) : null,
    anchorText: source === 'anchor' ? rng.pick(ANCHORS) : null,
    page: rng.integer(1, 3),
    x: rng.integer(36, 612 - 36 - width),
    y: rng.integer(36, 792 - 36 - height),
    width,
    height,
    result: null,
    checkedBy: null,
    dataDeletedAt: null,
    ...overrides,
  };
}

// After delete_data: the caller's label and anchor text are gone,
// the rectangle stays.
export function generateSignatureFieldWithDeletedData(
  overrides: Partial<SignatureFieldRow> & { readonly requestID: string; readonly accountID: string },
  rng: Rng,
): SignatureFieldRow {
  return generateSignatureField({ label: null, anchorText: null, dataDeletedAt: daysAfterSeed(0), ...overrides }, rng);
}

const FIELD_RESULTS = ['signed', 'signed', 'signed', 'blank', 'unclear', 'alternative_method'] as const;

// Checked by a verifier at intake, mostly signed.
export function generateCheckedSignatureField(
  overrides: Partial<SignatureFieldRow> & { readonly requestID: string; readonly accountID: string; readonly checkedBy: string },
  rng: Rng,
): SignatureFieldRow {
  return generateSignatureField({ result: rng.pick(FIELD_RESULTS), ...overrides }, rng);
}
