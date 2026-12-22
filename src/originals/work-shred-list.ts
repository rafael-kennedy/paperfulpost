// The custodian's work after intakes close: the shred list (held paper
// whose hold ended, whose request ended with nothing to keep, or whose data
// the caller deleted; test pages and duplicates; unmatched envelopes after
// 90 days), each shredded before a witness, and the releases account users
// confirmed, each mailed by USPS Priority Mail with its tracking number.
// The release address is opened only for its label, and is deleted 90 days
// after the release (the marker is put before the commit).
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { settleCharges } from '@/billing/billing-contract';
import { toISO } from '@/clock/clock-contract';
import { queryRows } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { createAppError } from '@/errors/app-error';
import { finishOriginalChange } from '@/originals/finish-original-change';
import { releaseListItemSchema, shredListItemSchema, type ReleaseListItem, type ShredListItem } from '@/originals/originals-shared';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';
import { openJSONField } from '@/vault/vault-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

const datedSchema = z.object({ due: z.coerce.date() }).loose();

export async function readShredList(call: StaffCall): Promise<ShredListItem[]> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select * from staff_shred_list()`));
  return rows.map((row) => shredListItemSchema.parse({ ...row, due: toISO(datedSchema.parse(row).due) }));
}

const closedRowSchema = z.object({ closed: z.boolean() });

export async function shredOriginal(call: StaffCall, shredded: { readonly requestID: string; readonly witnessID: string }): Promise<void> {
  const { deps } = call;
  const recorded = await runStaffTransaction(deps, call.login, async (tx) => {
    const row = closedRowSchema.parse((await queryRows(tx, sql`select staff_original_shred(${shredded.requestID}, ${shredded.witnessID}) as closed`))[0]);
    return finishOriginalChange(tx, deps, { requestID: shredded.requestID, disposed: true, closed: row.closed });
  });
  if (recorded !== null) await enqueueOutboxRows(deps.queue, [recorded.outboxID]);
}

const pageRowSchema = z.object({ request_id: z.string(), bound: z.boolean() });

type ShreddedPage = { readonly intakeID: string; readonly scanPage: number; readonly witnessID: string };

export async function shredPage(call: StaffCall, shredded: ShreddedPage): Promise<void> {
  const { deps } = call;
  await runStaffTransaction(deps, call.login, async (tx) => {
    const row = pageRowSchema.parse((await queryRows(tx,
      sql`select * from staff_page_shred(${shredded.intakeID}, ${shredded.scanPage}, ${shredded.witnessID})`))[0]);
    if (row.bound) await finishOriginalChange(tx, deps, { requestID: row.request_id, disposed: false, closed: false });
  });
}

export async function shredUnmatched(call: StaffCall, shredded: { readonly intakeID: string; readonly witnessID: string }): Promise<void> {
  await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select staff_unmatched_shred(${shredded.intakeID}, ${shredded.witnessID})`));
}

const releaseRowSchema = z.object({ confirmed_at: z.coerce.date() }).loose();

export async function readReleaseList(call: StaffCall): Promise<ReleaseListItem[]> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select * from staff_release_list()`));
  return rows.map((row) => releaseListItemSchema.parse({ ...row, confirmed_at: toISO(releaseRowSchema.parse(row).confirmed_at) }));
}

const addressRowSchema = z.object({
  account_id: z.string(), mode: z.enum(['test', 'live']), data_key_wrapped: z.string(), key_version: z.number().int(), address_sealed: z.string(),
});

const releaseAddressSchema = z.object({
  name: z.string(), line1: z.string(), line2: z.string().optional(), city: z.string(), state: z.string(), postal_code: z.string(),
});
export type ReleaseAddress = z.infer<typeof releaseAddressSchema>;

// The address for the label, opened by the vault under the request's key.
export async function readReleaseAddress(call: StaffCall, requestID: string): Promise<ReleaseAddress> {
  const { deps } = call;
  const row = addressRowSchema.parse((await runStaffTransaction(deps, call.login, async (tx) =>
    queryRows(tx, sql`select * from staff_release_address(${requestID})`)))[0]);
  const sealing = { accountID: row.account_id, mode: row.mode, subjectID: requestID, dataKeyWrapped: row.data_key_wrapped, keyVersion: row.key_version };
  const parsed = releaseAddressSchema.safeParse(await openJSONField(deps.vault, sealing, { name: 'release_address', sealed: row.address_sealed }));
  if (!parsed.success) throw createAppError('ERR_INTERNAL');
  return parsed.data;
}

const mailedRowSchema = z.object({ delete_due: z.coerce.date() });

export async function mailRelease(call: StaffCall, mailed: { readonly requestID: string; readonly trackingNumber: string }): Promise<void> {
  const { deps } = call;
  const recorded = await runStaffTransaction(deps, call.login, async (tx) => {
    const row = mailedRowSchema.parse((await queryRows(tx, sql`select staff_release_mail(${mailed.requestID}, ${mailed.trackingNumber}) as delete_due`))[0]);
    await putDeadlineMarker(deps.deadlines, { dueAt: row.delete_due, granularity: 'hour' }, deps.clock.now());
    await settleCharges(tx, mailed.requestID, 'release_accepted');
    return finishOriginalChange(tx, deps, { requestID: mailed.requestID, disposed: true, closed: false });
  });
  if (recorded !== null) await enqueueOutboxRows(deps.queue, [recorded.outboxID]);
}
