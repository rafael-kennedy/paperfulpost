import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';
import { accountUsersTable } from '@/auth/auth-schema';

const timestamps = { withTimezone: true } as const;

// One row per published version of the terms, the DPA or the AUP, pinned
// by the SHA-256 of its text. Production rows are inserted by a migration
// once Rafael approves the text; local and test databases seed
// placeholders. Not account data.
export const legalDocumentsTable = pgTable('legal_documents', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  version: text('version').notNull(),
  contentSHA256: text('content_sha256').notNull(),
  url: text('url').notNull(),
  effectiveAt: timestamp('effective_at', timestamps).notNull(),
}, (t) => [
  uniqueIndex('legal_documents_kind_version_unique').on(t.kind, t.version),
  check('legal_documents_kind', sql`${t.kind} in ('terms', 'dpa', 'aup')`),
  check('legal_documents_id_prefix', sql`${t.id} like ${t.kind} || '\\_%'`),
  check('legal_documents_sha256', sql`${t.contentSHA256} ~ '^[0-9a-f]{64}$'`),
  check('legal_documents_url', sql`${t.url} like 'https://%'`),
]);

export const legalDocumentsClassified = classifyTable(legalDocumentsTable, {
  id: { classification: 'public' },
  kind: { classification: 'public' },
  version: { classification: 'public' },
  contentSHA256: { classification: 'public' },
  url: { classification: 'public' },
  effectiveAt: { classification: 'public' },
});

// An account's acceptance of one document version, kept 7 years with the
// ledger. user_id goes null when the account user row is deleted 30 days
// after close; the acceptance stays.
export const legalAcceptancesTable = pgTable('legal_acceptances', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  userID: text('user_id').references(() => accountUsersTable.id, { onDelete: 'set null' }),
  documentID: text('document_id').notNull().references(() => legalDocumentsTable.id),
  acceptedAt: timestamp('accepted_at', timestamps).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('legal_acceptances_account_document_unique').on(t.accountID, t.documentID),
  index('legal_acceptances_user_idx').on(t.userID),
]);

export const legalAcceptancesClassified = classifyTable(legalAcceptancesTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  userID: { classification: 'internal' },
  documentID: { classification: 'internal' },
  acceptedAt: { classification: 'internal' },
});
