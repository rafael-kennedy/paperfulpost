// The dashboard's ledger download, per mode: every entry of the account's
// ledger as CSV, oldest first, with available after each entry. Mounted
// only by the dashboard API; the rows are the account's own under RLS.
import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { toISO } from '@/clock/clock-contract';
import { queryRows } from '@/database/database-contract';
import { readAccountScope, runAccountTransaction, type APIHonoEnv } from '@/api-kit/api-context';

const LEDGER_CSV_COLUMNS = ['created', 'id', 'kind', 'amount_cents', 'available_after_cents', 'signature_request', 'top_up', 'note'] as const;

const ledgerRowSchema = z.object({
  id: z.string(),
  created_at: z.coerce.date(),
  kind: z.string(),
  cents: z.number().int(),
  available_after: z.number().int(),
  request_id: z.string().nullable(),
  top_up_id: z.string().nullable(),
  reason: z.string().nullable(),
});

// RFC 4180 quoting, and a leading formula character neutralized so a
// spreadsheet never runs a cell as a formula. Amounts are written as
// numbers and need neither.
function formatCSVText(value: string | null): string {
  if (value === null) return '';
  const safe = /^[=+\-@\t\r]/u.test(value) ? `'${value}` : value;
  return /[",\r\n]/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function formatLedgerRow(row: z.infer<typeof ledgerRowSchema>): string {
  return [
    toISO(row.created_at), row.id, row.kind, String(row.cents), String(row.available_after),
    formatCSVText(row.request_id), formatCSVText(row.top_up_id), formatCSVText(row.reason),
  ].join(',');
}

export function createLedgerRoutes() {
  const app = new Hono<APIHonoEnv>();
  app.get('/ledger.csv', async (c) => {
    const scope = readAccountScope(c);
    const rows = await runAccountTransaction(scope, async (tx) => queryRows(tx, sql`
      select id, created_at, kind, cents, request_id, top_up_id, reason,
        (sum(case when kind = 'settle' then 0 else cents end) over (order by created_at, id))::int as available_after
      from ledger_entries order by created_at, id`));
    const lines = [LEDGER_CSV_COLUMNS.join(','), ...rows.map((row) => formatLedgerRow(ledgerRowSchema.parse(row)))];
    return c.body(`${lines.join('\r\n')}\r\n`, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="paperfulpost-ledger-${scope.principal.mode}.csv"`,
    });
  });
  return app;
}
