// The dashboard's account export, per mode: POST /account_exports builds
// one and GET /account_exports/{id}/download serves it to the signed-in
// account user until it is deleted, a day after creation.
//
// An export of the account's data in the session's mode, for the account
// user before they close: its requests as GET returns them (no plain-text
// personal data), its ledger with the ledger download's columns, and its
// events, as JSON lines in one object. The lines are produced a bounded
// page of rows at a time and streamed to R2, which stores them in parts
// (blobs-contract.ts), so no Worker holds the whole file. Past maxBytes
// the export stops with export_too_large. Any other failure is retried
// once; a second failure is recorded as export_failed and answered so,
// and the dashboard goes on to close: an export never blocks erasure.
// The row is written first, with the day's deadline marker, so the
// deadlines Worker deletes whatever was stored a day after creation.
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { readAccountScope, runAccountTransaction, type AccountScope, type APIHonoEnv } from '@/api-kit/api-context';
import { readLedgerPage, type LedgerPageRow } from '@/billing/billing-contract';
import { toISO } from '@/clock/clock-contract';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { AppError, createAppError } from '@/errors/app-error';
import { openEventSnapshot } from '@/events/events-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { readRequestSealings } from '@/requests/requests-contract';

type Scope = AccountScope<'vault' | 'blobs' | 'deadlines'>;

// One page of the account's requests in this mode, newest first, exactly
// as GET /v1/signature_requests lists them. The dashboard API passes the
// requests feature's own list.
export type RequestPageReader = (
  scope: AccountScope<'vault'>,
  page: { readonly limit: number; readonly startingAfter: string | undefined },
) => Promise<{ readonly data: readonly (Readonly<Record<string, unknown>> & { readonly id: string })[]; readonly hasMore: boolean }>;

type Builder = { readonly scope: Scope; readonly readRequestPage: RequestPageReader };

export type ExportLimits = { readonly maxBytes: number };

const EXPORT_LIMITS: ExportLimits = { maxBytes: 1024 * 1024 * 1024 };
const EXPORT_CONTENT_TYPE = 'application/x-ndjson';

const PAGE_ROWS = 100;
const ATTEMPTS = 2;

const beginSchema = z.object({ id: z.string(), object_key: z.string(), created_at: z.coerce.date(), delete_due: z.coerce.date() });
type AccountExportStarted = z.infer<typeof beginSchema>;

type Cursor = { readonly createdAt: Date; readonly id: string };

const eventRowSchema = z.object({
  id: z.string(), mode: z.string(), type: z.string(), request_id: z.string().nullable(), snapshot_sealed: z.string().nullable(),
  api_version: z.string(), created_at: z.coerce.date(),
});

type EventRow = z.infer<typeof eventRowSchema>;
type EventPage = { readonly rows: readonly EventRow[]; readonly objects: readonly Record<string, unknown>[] };

function toLines(records: readonly Readonly<Record<string, unknown>>[]): string {
  return records.map((record) => `${JSON.stringify(record)}\n`).join('');
}

async function* readRequestLines(builder: Builder): AsyncGenerator<string> {
  let startingAfter: string | undefined;
  for (;;) {
    const page = await builder.readRequestPage(builder.scope, { limit: PAGE_ROWS, startingAfter });
    yield toLines(page.data.map((object) => ({ section: 'signature_request', object })));
    startingAfter = page.data.at(-1)?.id;
    if (!page.hasMore || startingAfter === undefined) return;
  }
}

// available_after is carried from page to page, as the ledger download
// computes it over the whole ledger.
async function* readLedgerLines(scope: Scope): AsyncGenerator<string> {
  let after: Cursor | null = null;
  let available = 0;
  for (;;) {
    const cursor: Cursor | null = after;
    const rows: LedgerPageRow[] = await runAccountTransaction(scope, async (tx) => readLedgerPage(tx, { limit: PAGE_ROWS, after: cursor }));
    yield toLines(rows.map((row) => {
      available += row.kind === 'settle' ? 0 : row.cents;
      return {
        section: 'ledger_entry', created: toISO(row.created_at), id: row.id, kind: row.kind, amount_cents: row.cents,
        available_after_cents: available, signature_request: row.request_id, top_up: row.top_up_id, note: row.reason,
      };
    }));
    const last = rows.at(-1);
    if (rows.length < PAGE_ROWS || last === undefined) return;
    after = { createdAt: last.created_at, id: last.id };
  }
}

// Snapshots open under their request's key; one whose data is gone shows
// as null, as the events list shows it.
async function readEventObjects(scope: Scope, tx: AppTransaction, rows: readonly z.infer<typeof eventRowSchema>[]): Promise<Record<string, unknown>[]> {
  const sealings = await readRequestSealings(tx, rows.flatMap((row) => (row.request_id === null ? [] : [row.request_id])));
  return Promise.all(rows.map(async (row) => {
    const sealing = row.request_id === null ? undefined : sealings.get(row.request_id);
    const snapshot = row.snapshot_sealed === null || sealing === undefined ? null
      : await openEventSnapshot(scope.deps.vault, sealing, { eventID: row.id, sealed: row.snapshot_sealed });
    return {
      section: 'event',
      object: { id: row.id, object: 'event', type: row.type, livemode: row.mode === 'live', created: toISO(row.created_at), api_version: row.api_version, data: { object: snapshot } },
    };
  }));
}

async function* readEventLines(scope: Scope): AsyncGenerator<string> {
  let after: Cursor | null = null;
  for (;;) {
    const cursor: Cursor | null = after;
    const page: EventPage = await runAccountTransaction(scope, async (tx) => {
      const where = cursor === null ? sql`true` : sql`(created_at, id) > (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id})`;
      const rows = (await queryRows(tx, sql`select id, mode, type, request_id, snapshot_sealed, api_version, created_at from events
        where ${where} order by created_at, id limit ${PAGE_ROWS}`)).map((row) => eventRowSchema.parse(row));
      return { rows, objects: await readEventObjects(scope, tx, rows) };
    });
    yield toLines(page.objects);
    const last = page.rows.at(-1);
    if (page.rows.length < PAGE_ROWS || last === undefined) return;
    after = { createdAt: last.created_at, id: last.id };
  }
}

async function* readExportLines(builder: Builder, started: AccountExportStarted): AsyncGenerator<string> {
  const { scope } = builder;
  const { principal } = scope;
  yield toLines([{ section: 'header', object: 'account_export', id: started.id, account: principal.accountID, livemode: principal.mode === 'live', created: toISO(started.created_at) }]);
  yield* readRequestLines(builder);
  yield* readLedgerLines(scope);
  yield* readEventLines(scope);
}

type Counted = { bytes: number; tooLarge: boolean };

// One page of lines per pull, so the stream holds at most one page ahead
// of the part being filled.
function streamLines(lines: AsyncGenerator<string>, limits: ExportLimits, counted: Counted): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      const next = await lines.next();
      if (next.done === true) {
        controller.close();
        return;
      }
      const bytes = encoder.encode(next.value);
      counted.bytes += bytes.length;
      if (counted.bytes > limits.maxBytes) {
        counted.tooLarge = true;
        controller.error(createAppError('ERR_EXPORT_TOO_LARGE'));
        return;
      }
      controller.enqueue(bytes);
    },
  });
}

async function endExport(scope: Scope, exportID: string, ended: { readonly status: 'ready' | 'failed' | 'too_large'; readonly sizeBytes: number | null }): Promise<void> {
  await runAccountTransaction(scope, async (tx) => tx.execute(sql`select account_export_end(${exportID}, ${ended.status}, ${ended.sizeBytes})`));
}

async function beginExport(scope: Scope): Promise<AccountExportStarted> {
  return runAccountTransaction(scope, async (tx) => {
    const [row] = await queryRows(tx, sql`select * from account_export_begin()`);
    const started = beginSchema.parse(row);
    await putDeadlineMarker(scope.deps.deadlines, { dueAt: started.delete_due, granularity: 'day' }, scope.deps.clock.now());
    return started;
  });
}

export type AccountExportResult = AccountExportStarted & { readonly sizeBytes: number };

export async function createAccountExport(builder: Builder, limits: ExportLimits = EXPORT_LIMITS): Promise<AccountExportResult> {
  const { scope } = builder;
  const started = await beginExport(scope);
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const counted: Counted = { bytes: 0, tooLarge: false };
    try {
      await scope.deps.blobs.putStream(started.object_key, streamLines(readExportLines(builder, started), limits, counted), EXPORT_CONTENT_TYPE);
      await endExport(scope, started.id, { status: 'ready', sizeBytes: counted.bytes });
      return { ...started, sizeBytes: counted.bytes };
    } catch (error) {
      if (counted.tooLarge) {
        await endExport(scope, started.id, { status: 'too_large', sizeBytes: null });
        throw createAppError('ERR_EXPORT_TOO_LARGE');
      }
      logEvent({ level: 'error', code: error instanceof AppError ? error.code : 'ERR_INTERNAL', queue: 'account_export' });
      logDebugCause(error);
    }
  }
  await endExport(scope, started.id, { status: 'failed', sizeBytes: null });
  throw createAppError('ERR_EXPORT_FAILED');
}

const EXPORT_ID = /^exp_[a-f0-9]{32}$/u;
const storedSchema = z.object({ object_key: z.string() });

function toExportObject(result: AccountExportResult) {
  return {
    id: result.id, object: 'account_export' as const, status: 'ready' as const, size_bytes: result.sizeBytes,
    created: toISO(result.created_at), expires: toISO(result.delete_due),
  };
}

export function createAccountExportRoutes(readRequestPage: RequestPageReader) {
  const app = new Hono<APIHonoEnv>();
  app.post('/account_exports', async (c) => c.json(toExportObject(await createAccountExport({ scope: readAccountScope(c), readRequestPage })), 201));
  app.get('/account_exports/:id/download', async (c) => {
    const exportID = c.req.param('id');
    if (!EXPORT_ID.test(exportID)) throw createAppError('ERR_NOT_FOUND');
    const scope = readAccountScope(c);
    const rows = await runAccountTransaction(scope, async (tx) => queryRows(tx, sql`select object_key from account_exports
      where id = ${exportID} and status = 'ready' and deleted_at is null and delete_due > app_now()`));
    const [row] = rows;
    if (row === undefined) throw createAppError('ERR_NOT_FOUND');
    const stream = await scope.deps.blobs.getStream(storedSchema.parse(row).object_key);
    if (stream === null) throw createAppError('ERR_NOT_FOUND');
    return c.body(stream, 200, {
      'Content-Type': EXPORT_CONTENT_TYPE,
      'Content-Disposition': `attachment; filename="paperfulpost-export-${scope.principal.mode}-${exportID}.ndjson"`,
    });
  });
  return app;
}
