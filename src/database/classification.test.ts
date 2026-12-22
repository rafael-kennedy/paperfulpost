// Conventions rule 10: every table has a column classification map (the
// map's type already forces every column of a classified table), so a new
// table without one fails here.
import { describe, expect, it } from 'vitest';
import { getTableName, is, Table } from 'drizzle-orm';
import type { ClassifiedTable } from '@/database/classification';
import * as accountClose from '@/account-close/account-close-schema';
import * as accounts from '@/accounts/accounts-schema';
import * as audit from '@/audit/audit-schema';
import * as auth from '@/auth/auth-schema';
import * as billing from '@/billing/billing-schema';
import * as custody from '@/custody/custody-schema';
import * as events from '@/events/events-schema';
import * as files from '@/files/files-schema';
import * as idempotency from '@/idempotency/idempotency-schema';
import * as intake from '@/intake/intake-schema';
import * as legal from '@/legal/legal-schema';
import * as mail from '@/mail/mail-schema';
import * as postal from '@/postal/postal-schema';
import * as originals from '@/originals/originals-schema';
import * as payments from '@/payments/payments-schema';
import * as platformSettings from '@/platform-settings/platform-settings-schema';
import * as receipts from '@/receipts/receipts-schema';
import * as requestLogs from '@/request-logs/request-logs-schema';
import * as requests from '@/requests/requests-schema';
import * as staff from '@/staff/staff-schema';
import * as tasks from '@/tasks/tasks-schema';
import * as webhooks from '@/webhooks/webhooks-schema';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();

const SCHEMA_MODULES: readonly Record<string, unknown>[] = [
  accountClose, accounts, audit, auth, billing, custody, events, files, idempotency, intake, legal, mail, originals, payments, platformSettings, postal, receipts, requestLogs, requests, staff, tasks, webhooks,
];

function isClassified(value: unknown): value is ClassifiedTable {
  return typeof value === 'object' && value !== null && 'table' in value && 'columns' in value && is(value.table, Table);
}

describe('column classification', () => {
  it('classifies every table in the database', async () => {
    const classified = new Set(SCHEMA_MODULES.flatMap((module) => Object.values(module).filter(isClassified).map((entry) => getTableName(entry.table))));
    const tables = await app.sql<{ name: string }>(`select tablename as name from pg_tables where schemaname = 'public' and tablename <> '__migrations'`);
    expect(tables.length).toBe(43);
    expect(tables.map((row) => row.name).filter((name) => !classified.has(name))).toEqual([]);
  });
});
