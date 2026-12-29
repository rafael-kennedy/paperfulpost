// The event log. recordEvent is the one writer of
// events and event_outbox rows (scripts/check-codes.mjs fails on any other
// insert): it touches the KV marker the idle sweeper reads, seals the
// event's snapshot and writes both rows in the caller's transaction. The
// caller sends the outbox IDs to the queue once that transaction commits
// (enqueueOutboxRows in webhooks-contract.ts). recordEvent lives in the events
// contract, not a file of its own, because other features call it
// (conventions rule 12).
//
// Each event's copy of its request is sealed under that request's key,
// with the field named after the event, so one event's snapshot cannot be
// swapped for another's. delete_data sets snapshots to null.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { DAY, type Clock } from '@/clock/clock-contract';
import { createPublicID } from '@/crypto/crypto-contract';
import type { AppTransaction } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { createAppError } from '@/errors/app-error';
import type { EventType } from '@/events/events-shared';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import type { SealingContext, VaultClient } from '@/vault/vault-contract';

function snapshotField(eventID: string): string {
  return `event_snapshot:${eventID}`;
}

export async function sealEventSnapshot(vault: VaultClient, sealing: SealingContext, event: { readonly eventID: string; readonly snapshot: Readonly<Record<string, unknown>> }): Promise<string> {
  const field = snapshotField(event.eventID);
  const sealed = (await vault.sealFields(sealing, { [field]: JSON.stringify(event.snapshot) }))[field];
  if (sealed === undefined) throw createAppError('ERR_INTERNAL');
  return sealed;
}

const snapshotSchema = z.record(z.string(), z.unknown());

export async function openEventSnapshot(vault: VaultClient, sealing: SealingContext, event: { readonly eventID: string; readonly sealed: string }): Promise<Record<string, unknown>> {
  const field = snapshotField(event.eventID);
  const opened = (await vault.openFields(sealing, { [field]: event.sealed }))[field] ?? '';
  let raw: unknown;
  try {
    raw = JSON.parse(opened);
  } catch (error) {
    throw createAppError('ERR_VAULT_OPEN_FAILED', error);
  }
  return snapshotSchema.parse(raw);
}

// The idle gate. A state change writes the time to this KV
// key at most about once a minute; the sweeper reads only this key and
// queries the database only while it is under 15 minutes old.
export const OUTBOX_MARKER_KEY = 'outbox:last_write';
const MARKER_REFRESH_MS = 60_000;
export const SWEEP_WINDOW_MS = 15 * 60_000;

export type MarkerStore = {
  readonly get: (key: string) => Promise<string | null>;
  readonly put: (key: string, value: string) => Promise<void>;
};

type KVBinding = { get: (key: string) => Promise<string | null>; put: (key: string, value: string) => Promise<void> };

export function createKVMarkerStore(binding: KVBinding): MarkerStore {
  return { get: async (key) => binding.get(key), put: async (key, value) => binding.put(key, value) };
}

// Tests: counts reads and writes, and can refuse writes as KV does past
// one write a second per key, or fail them as an unreachable KV does.
export function createMemoryMarkerStore(): MarkerStore & {
  readonly values: Map<string, string>; readonly counts: { reads: number; writes: number }; refuseWrites: boolean; failWrites: boolean;
} {
  const values = new Map<string, string>();
  const store = {
    values,
    counts: { reads: 0, writes: 0 },
    refuseWrites: false,
    failWrites: false,
    get: async (key: string) => {
      store.counts.reads += 1;
      return values.get(key) ?? null;
    },
    put: async (key: string, value: string) => {
      if (store.refuseWrites) throw createAppError('ERR_RATE_LIMITED');
      if (store.failWrites) throw createAppError('ERR_INTERNAL');
      store.counts.writes += 1;
      values.set(key, value);
    },
  };
  return store;
}

// The last state change's time, or null when the key is absent or not a
// time.
export async function readOutboxMarker(store: MarkerStore): Promise<Date | null> {
  const value = await store.get(OUTBOX_MARKER_KEY);
  if (value === null) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

// Reads the key and writes it only when the stored time is a minute old or
// more. A failed read or a refused write is logged and ignored: a refused
// write means another writer has just set it.
export async function touchOutboxMarker(store: MarkerStore, now: Date): Promise<void> {
  try {
    const last = await readOutboxMarker(store);
    const age = last === null ? Infinity : now.getTime() - last.getTime();
    if (age >= 0 && age < MARKER_REFRESH_MS) return;
    await store.put(OUTBOX_MARKER_KEY, now.toISOString());
  } catch (error) {
    logEvent({ level: 'error', code: 'ERR_INTERNAL', queue: OUTBOX_MARKER_KEY });
    logDebugCause(error);
  }
}

// deadlines: the DEADLINES marker store, for each event's deletion 30
// days on.
export type EventDeps = { readonly vault: VaultClient; readonly clock: Clock; readonly outboxMarker: MarkerStore; readonly deadlines: MarkerStore };

const EVENT_RETENTION_MS = 30 * DAY;

export type NewEvent = {
  readonly type: EventType;
  readonly owner: { readonly accountID: string; readonly mode: Mode };
  readonly objectID: string;
  readonly apiVersion: string;
  // The request the event is about and its snapshot, sealed under its key;
  // null for account events.
  readonly request: { readonly sealing: SealingContext; readonly snapshot: Readonly<Record<string, unknown>> } | null;
};

export type RecordedEvent = { readonly eventID: string; readonly outboxID: string };

// Writes one event and its outbox row in tx. Within an account and mode,
// each event's created_at is after the one before (at least a microsecond),
// so two events of one transaction, such as advance's received then
// completed, list and deliver in the order they happened.
export async function recordEvent(tx: AppTransaction, deps: EventDeps, event: NewEvent): Promise<RecordedEvent> {
  const now = deps.clock.now();
  await touchOutboxMarker(deps.outboxMarker, now);
  await putDeadlineMarker(deps.deadlines, { dueAt: new Date(now.getTime() + EVENT_RETENTION_MS), granularity: 'day' }, now);
  const eventID = createPublicID('evt');
  const outboxID = crypto.randomUUID();
  const snapshotSealed = event.request === null ? null
    : await sealEventSnapshot(deps.vault, event.request.sealing, { eventID, snapshot: event.request.snapshot });
  const { accountID, mode } = event.owner;
  await tx.execute(sql`
    insert into events (id, account_id, mode, type, object_id, request_id, snapshot_sealed, api_version, created_at)
    select ${eventID}, ${accountID}, ${mode}, ${event.type}, ${event.objectID}, ${event.request?.sealing.subjectID ?? null}, ${snapshotSealed},
      ${event.apiVersion}, greatest(app_now(), (select max(created_at) + interval '1 microsecond' from events where account_id = ${accountID} and mode = ${mode}))`);
  await tx.execute(sql`
    insert into event_outbox (id, event_id, account_id, mode, created_at, enqueued_at)
    values (${outboxID}::uuid, ${eventID}, ${accountID}, ${mode}, app_now(), app_now())`);
  return { eventID, outboxID };
}
