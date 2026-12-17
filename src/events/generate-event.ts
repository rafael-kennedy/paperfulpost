import type { eventOutboxTable, eventsTable } from '@/events/events-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

// transaction_id is left out: the database fills it with the inserting
// transaction's ID, the only value that keeps the event listable in order.
// A generated one could sit above the list's horizon for good.
export type EventRow = Omit<typeof eventsTable.$inferInsert, 'transactionID'> & { readonly id: string };
export type OutboxRow = typeof eventOutboxTable.$inferInsert & { readonly id: string };

const REQUEST_EVENT_TYPES = [
  'signature_request.created', 'signature_request.updated', 'signature_request.requires_action',
  'signature_request.completed', 'signature_request.canceled', 'signature_request.expired',
] as const;

// An event about a request; the snapshot is an opaque stand-in for one
// sealed under that request's key.
export function generateEvent(overrides: Partial<EventRow> & { readonly accountID: string; readonly requestID: string }, rng: Rng): EventRow {
  return {
    id: generateTypedID(rng, 'evt'),
    mode: 'test',
    type: rng.pick(REQUEST_EVENT_TYPES),
    objectID: overrides.requestID,
    snapshotSealed: `v1.${generateOpaqueText(rng, 400)}`,
    apiVersion: '2027-01-15',
    createdAt: daysAfterSeed(-rng.integer(0, 29)),
    ...overrides,
  };
}

// After delete_data on its request (R3-2): the event stays, its sealed
// copy of the request is gone.
export function generateEventWithDeletedSnapshot(overrides: Partial<EventRow> & { readonly accountID: string; readonly requestID: string }, rng: Rng): EventRow {
  return generateEvent({ snapshotSealed: null, ...overrides }, rng);
}

export function generateOutboxRow(overrides: Partial<OutboxRow> & { readonly eventID: string; readonly accountID: string }, rng: Rng): OutboxRow {
  const createdAt = daysAfterSeed(-rng.integer(0, 29));
  const dispatched = rng.chance(0.9);
  return {
    id: rng.uuid(),
    mode: 'test',
    createdAt,
    enqueuedAt: createdAt,
    dispatchedAt: dispatched ? new Date(createdAt.getTime() + rng.integer(50, 5000)) : null,
    ...overrides,
  };
}
