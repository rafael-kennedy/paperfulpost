import { sql } from 'drizzle-orm';
import { check, foreignKey, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { accountsTable } from '@/accounts/accounts-schema';
import { classifyTable } from '@/database/classification';
import { requestsTable } from '@/requests/requests-schema';
import { staffTable } from '@/staff/staff-schema';

const timestamps = { withTimezone: true } as const;

// The paper of one request once a custodian has it: held in a numbered
// sleeve (until hold_until for a hold; until it is shredded for a destroy
// disposition or a request that ended without an outcome), destroyed with a
// witness, or released by tracked mail to an address the account gave and
// its user confirmed. A release address is sealed under the request's key
// and deleted 90 days after the release (release_address_delete_due).
export const originalsTable = pgTable('originals', {
  requestID: text('request_id').primaryKey(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  status: text('status').notNull(),
  sleeve: text('sleeve'),
  // Set for a hold: received_at plus hold_days, later extended.
  holdUntil: timestamp('hold_until', timestamps),
  filedAt: timestamp('filed_at', timestamps).notNull(),
  filedBy: text('filed_by').notNull().references(() => staffTable.id),
  destroyedAt: timestamp('destroyed_at', timestamps),
  destroyedBy: text('destroyed_by').references(() => staffTable.id),
  witnessID: text('witness_id').references(() => staffTable.id),
  releaseID: text('release_id'),
  // pending until the account user confirms with a fresh step-up,
  // confirmed until a custodian mails it, then mailed.
  releaseStatus: text('release_status'),
  releaseAddressSealed: text('release_address_sealed'),
  releaseRequestedAt: timestamp('release_requested_at', timestamps),
  releaseConfirmedAt: timestamp('release_confirmed_at', timestamps),
  releasedAt: timestamp('released_at', timestamps),
  releasedBy: text('released_by').references(() => staffTable.id),
  trackingNumber: text('tracking_number'),
  releaseAddressDeleteDue: timestamp('release_address_delete_due', timestamps),
  // Which staff member's transaction may write this request's event,
  // charges and receipt after the intake closed (staff_original_bind):
  // the binding counts only inside the transaction that set it.
  boundBy: text('bound_by').references(() => staffTable.id),
  boundXact: text('bound_xact'),
  updatedAt: timestamp('updated_at', timestamps).notNull(),
}, (t) => [
  foreignKey({ name: 'originals_request_owner_fk', columns: [t.requestID, t.accountID, t.mode], foreignColumns: [requestsTable.id, requestsTable.accountID, requestsTable.mode] }),
  uniqueIndex('originals_release_unique').on(t.releaseID),
  check('originals_mode', sql`${t.mode} in ('test', 'live')`),
  check('originals_status', sql`(${t.status} = 'held' and ${t.sleeve} is not null and ${t.destroyedAt} is null and ${t.releasedAt} is null)
    or (${t.status} = 'destroyed' and ${t.destroyedAt} is not null and ${t.destroyedBy} is not null and ${t.witnessID} is not null and ${t.releasedAt} is null)
    or (${t.status} = 'released' and ${t.releasedAt} is not null and ${t.releasedBy} is not null and ${t.trackingNumber} is not null
      and ${t.releaseStatus} = 'mailed' and ${t.destroyedAt} is null)`),
  check('originals_sleeve', sql`${t.sleeve} is null or ${t.sleeve} ~ '^[A-Za-z0-9-]{1,32}$'`),
  check('originals_witness', sql`${t.witnessID} is null or ${t.witnessID} <> ${t.destroyedBy}`),
  check('originals_release', sql`(${t.releaseID} is null) = (${t.releaseStatus} is null)
    and (${t.releaseID} is null or (${t.releaseID} like 'rel\\_%' and ${t.releaseRequestedAt} is not null))
    and (${t.releaseStatus} is null or ${t.releaseStatus} in ('pending', 'confirmed', 'mailed'))
    and ((${t.releaseStatus} in ('confirmed', 'mailed')) = (${t.releaseConfirmedAt} is not null))
    and (${t.releaseStatus} is distinct from 'pending' or ${t.releaseAddressSealed} is not null)`),
  check('originals_tracking', sql`${t.trackingNumber} is null or ${t.trackingNumber} ~ '^[A-Za-z0-9]{8,40}$'`),
  check('originals_bound', sql`(${t.boundBy} is null) = (${t.boundXact} is null)`),
]);

export const originalsClassified = classifyTable(originalsTable, {
  requestID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  status: { classification: 'internal' },
  sleeve: { classification: 'internal' },
  holdUntil: { classification: 'internal' },
  filedAt: { classification: 'internal' },
  filedBy: { classification: 'internal' },
  destroyedAt: { classification: 'internal' },
  destroyedBy: { classification: 'internal' },
  witnessID: { classification: 'internal' },
  releaseID: { classification: 'internal' },
  releaseStatus: { classification: 'internal' },
  releaseAddressSealed: { classification: 'confidential' },
  releaseRequestedAt: { classification: 'internal' },
  releaseConfirmedAt: { classification: 'internal' },
  releasedAt: { classification: 'internal' },
  releasedBy: { classification: 'internal' },
  trackingNumber: { classification: 'internal' },
  releaseAddressDeleteDue: { classification: 'internal' },
  boundBy: { classification: 'internal' },
  boundXact: { classification: 'internal' },
  updatedAt: { classification: 'internal' },
});
