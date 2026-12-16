import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';

const timestamps = { withTimezone: true } as const;

// The account's own API calls for GET /v1/request_logs, kept 7 days
// (R2-11): no bodies, and the path without its query string.
export const requestLogsTable = pgTable('request_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  apiKeyID: text('api_key_id').notNull(),
  method: text('method').notNull(),
  path: text('path').notNull(),
  status: integer('status').notNull(),
  requestRef: text('request_ref').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  index('request_logs_account_idx').on(t.accountID, t.mode, t.createdAt),
  check('request_logs_mode', sql`${t.mode} in ('test', 'live')`),
  check('request_logs_path_has_no_query', sql`position('?' in ${t.path}) = 0`),
  check('request_logs_method', sql`${t.method} in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')`),
]);

export const requestLogsClassified = classifyTable(requestLogsTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  apiKeyID: { classification: 'internal' },
  method: { classification: 'internal' },
  path: { classification: 'internal' },
  status: { classification: 'internal' },
  requestRef: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});
