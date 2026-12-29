import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';

const timestamps = { withTimezone: true } as const;

// A staff member of the console. A grant creates the row with its email
// and no subject; the first sign-in through Cloudflare Access binds the
// Access subject (staff_bind_subject). Disabling keeps the row, and its ID
// in audit and custody; the email is cleared 7 years after disabled_at.
export const staffTable = pgTable('staff', {
  id: text('id').primaryKey(),
  email: text('email'),
  accessSubject: text('access_subject'),
  // The iat of the last Access login recorded, so each login writes one
  // sign-in event however many requests it makes.
  lastSignInIat: bigint('last_sign_in_iat', { mode: 'number' }),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  disabledAt: timestamp('disabled_at', timestamps),
}, (t) => [
  uniqueIndex('staff_access_subject_unique').on(t.accessSubject),
  uniqueIndex('staff_email_active_unique').on(t.email).where(sql`${t.disabledAt} is null`),
  check('staff_id_prefix', sql`${t.id} like 'stf\\_%'`),
  check('staff_email_lower', sql`${t.email} is null or (${t.email} = lower(${t.email}) and ${t.email} like '%_@_%')`),
  check('staff_email_until_disabled', sql`${t.email} is not null or ${t.disabledAt} is not null`),
]);

export const staffClassified = classifyTable(staffTable, {
  id: { classification: 'internal' },
  email: { classification: 'confidential' },
  accessSubject: { classification: 'confidential' },
  lastSignInIat: { classification: 'internal' },
  createdAt: { classification: 'internal' },
  disabledAt: { classification: 'internal' },
});

// One row per grant; a revoke sets revoked_at and a later grant is a new
// row, so the history stays. granted_by is null for a grant made from the
// command line (pnpm staff:grant), never from the console.
export const staffRolesTable = pgTable('staff_roles', {
  staffID: text('staff_id').notNull().references(() => staffTable.id),
  role: text('role').notNull(),
  grantedBy: text('granted_by').references(() => staffTable.id),
  grantedAt: timestamp('granted_at', timestamps).notNull(),
  revokedAt: timestamp('revoked_at', timestamps),
}, (t) => [
  primaryKey({ columns: [t.staffID, t.role, t.grantedAt] }),
  uniqueIndex('staff_roles_active_unique').on(t.staffID, t.role).where(sql`${t.revokedAt} is null`),
  check('staff_roles_role', sql`${t.role} in ('receiver', 'verifier', 'attester', 'custodian', 'admin')`),
  check('staff_roles_revoked_after_grant', sql`${t.revokedAt} is null or ${t.revokedAt} >= ${t.grantedAt}`),
]);

export const staffRolesClassified = classifyTable(staffRolesTable, {
  staffID: { classification: 'internal' },
  role: { classification: 'internal' },
  grantedBy: { classification: 'internal' },
  grantedAt: { classification: 'internal' },
  revokedAt: { classification: 'internal' },
});
