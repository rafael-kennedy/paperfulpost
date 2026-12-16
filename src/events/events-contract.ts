// The event log's sealed snapshots (R1-9): each event's copy of its
// request is sealed under that request's key, with the field named after
// the event, so one event's snapshot cannot be swapped for another's.
// delete_data sets snapshots to null (R3-2). Unit 4's recordEvent writes
// them through sealEventSnapshot.
import { z } from 'zod';
import { createAppError } from '@/errors/app-error';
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
