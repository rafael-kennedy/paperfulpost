import type { auditEventsTable } from '@/audit/audit-schema';
import {
  AUDIT_API_KEY_CREATED, AUDIT_REQUEST_DATA_DELETED, AUDIT_SIGNER_LINK_ROTATED, AUDIT_WEBHOOK_ENDPOINT_CREATED,
} from '@/audit/audit-shared';
import type { Rng } from '@/seed/create-rng';
import { generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type AuditEventRow = typeof auditEventsTable.$inferInsert;

// Weighted toward API keys, as most audited changes come from callers.
const ACTORS = [
  { kind: 'api_key', idPrefix: 'key' }, { kind: 'api_key', idPrefix: 'key' }, { kind: 'api_key', idPrefix: 'key' },
  { kind: 'account_user', idPrefix: 'usr' }, { kind: 'staff', idPrefix: 'stf' }, { kind: 'admin_dev', idPrefix: null },
  { kind: 'admin', idPrefix: null },
] as const;

// IDs only, as app_audit writes them.
export function generateAuditEvent(overrides: Partial<AuditEventRow>, rng: Rng): AuditEventRow {
  const action = rng.pick([AUDIT_API_KEY_CREATED, AUDIT_WEBHOOK_ENDPOINT_CREATED, AUDIT_SIGNER_LINK_ROTATED, AUDIT_REQUEST_DATA_DELETED]);
  const actor = rng.pick(ACTORS);
  return {
    id: rng.uuid(),
    actorKind: actor.kind,
    actorID: actor.idPrefix === null ? null : generateTypedID(rng, actor.idPrefix),
    accountID: generateTypedID(rng, 'acct'),
    mode: 'test',
    action,
    subjectType: action === AUDIT_API_KEY_CREATED ? 'api_key' : 'request',
    subjectID: generateTypedID(rng, action === AUDIT_API_KEY_CREATED ? 'key' : 'sr'),
    relatedIDs: {},
    at: daysAfterSeed(-rng.integer(0, 365)),
    ...overrides,
  };
}
