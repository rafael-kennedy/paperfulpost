// The event log (api.md: retrieve and list, kept 30 days). The list runs
// in log order, (transaction_id, created_at, id), and shows only events
// whose transaction is below the oldest one still running, so polling with
// starting_after=<last listed> reads every later event once, in order, even
// when transactions commit out of order. Resend sends an event again to its
// endpoints as they are now: at most 16 deliveries, each on the usual
// retry schedule. It opens the sweeper's window (the KV marker) and
// event_resend leaves the outbox row undispatched, so a send that fails
// after commit is logged, not a 500: the sweeper re-enqueues the row and
// the consumer sends what was never attempted.
import { createRoute, z } from '@hono/zod-openapi';
import { and, eq, gte, sql, type SQL } from 'drizzle-orm';
import { createAppError } from '@/errors/app-error';
import { openEventSnapshot, touchOutboxMarker } from '@/events/events-contract';
import { eventsTable } from '@/events/events-schema';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { logDebugCause, logEvent, METRIC_EVENTS_HORIZON_HELD } from '@/logging/logging-contract';
import { ALERT_EVENTS_HORIZON_HELD } from '@/ops-alerts/ops-alerts-shared';
import { enqueueFirstAttempts, WEBHOOK_QUEUE_NAME } from '@/webhooks/webhooks-contract';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import { readRequestSealings } from '@/requests/requests-contract';
import { readPrincipal, runAccountTransaction, type APIContext, readAccountScope } from '@/api-kit/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse, listSchema, paginationQuerySchema } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { fetchPage } from '@/api-kit/fetch-page';
import { DAY, toISO } from '@/clock/clock-contract';

const TAG = ['Events'];
const RETENTION_MS = 30 * DAY;
// How far before the retention window the list's lower bound is taken
// (retainedFrom). It must exceed the longest transaction that writes an
// event; app transactions are a few statements under 30 s timeouts.
const RETAINED_MARGIN_MS = DAY;
// A held event this old is logged.
const HORIZON_HELD_LOG_MS = 60 * 1000;

const eventSchema = z.object({
  id: z.string(),
  object: z.literal('event'),
  type: z.string(),
  livemode: z.boolean(),
  created: z.string(),
  api_version: z.string(),
  data: z.object({ object: z.record(z.string(), z.unknown()).nullable() }),
}).openapi('Event');

type EventObject = z.infer<typeof eventSchema>;
const eventParams = idParamsSchema('evt');

const routes = {
  list: createRoute({
    method: 'get', path: '/v1/events', tags: TAG, operationId: 'listEvents', summary: 'List events',
    description: 'In log order, oldest first, for 30 days. Poll with starting_after set to the last event this list returned: every later event appears after it, once, even one whose transaction committed late. An event can reach a webhook a moment before it is listed here, and its created time can be slightly earlier than that of the event listed before it.',
    request: { query: paginationQuerySchema },
    responses: { 200: jsonResponse('A page of events.', listSchema(eventSchema)), ...ERROR_RESPONSES },
  }),
  retrieve: createRoute({
    method: 'get', path: '/v1/events/{id}', tags: TAG, operationId: 'retrieveEvent', summary: 'Retrieve an event',
    request: { params: eventParams },
    responses: { 200: jsonResponse('The event.', eventSchema), ...ERROR_RESPONSES },
  }),
  resend: createRoute({
    method: 'post', path: '/v1/events/{id}/resend', tags: TAG, operationId: 'resendEvent', summary: 'Resend an event to its endpoints',
    description: 'Sends the event again to every endpoint that would receive it now. A delivery still retrying keeps its schedule; a finished one starts over.',
    request: { params: eventParams },
    responses: { 202: jsonResponse('The event, queued for delivery.', eventSchema), ...ERROR_RESPONSES },
  }),
};

const eventColumns = {
  id: eventsTable.id, mode: eventsTable.mode, type: eventsTable.type, requestID: eventsTable.requestID,
  snapshotSealed: eventsTable.snapshotSealed, apiVersion: eventsTable.apiVersion, createdAt: eventsTable.createdAt,
};

type EventRecord = { id: string; mode: string; type: string; requestID: string | null; snapshotSealed: string | null; apiVersion: string; createdAt: Date };

// Snapshots open under their request's key; one that is gone (deleted
// data) shows as null.
async function serializeEvents(c: APIContext, tx: AppTransaction, rows: readonly EventRecord[]): Promise<EventObject[]> {
  const sealings = await readRequestSealings(tx, rows.flatMap((row) => (row.requestID === null ? [] : [row.requestID])));
  return Promise.all(rows.map(async (row) => {
    const sealing = row.requestID === null ? undefined : sealings.get(row.requestID);
    const snapshot = row.snapshotSealed === null || sealing === undefined ? null
      : await openEventSnapshot(c.var.deps.vault, sealing, { eventID: row.id, sealed: row.snapshotSealed });
    return { id: row.id, object: 'event' as const, type: row.type, livemode: row.mode === 'live', created: toISO(row.createdAt), api_version: row.apiVersion, data: { object: snapshot } };
  }));
}

function retentionStart(c: APIContext): Date {
  return new Date(c.var.deps.clock.now().getTime() - RETENTION_MS);
}

// The list's lower bound in log order: events are not
// purged yet, and the position index leads with transaction_id, so the
// 30-day filter alone cannot stop a list from the start of the log
// walking every expired event of the account. Take the transaction ID of
// the newest event created a day before the window (one row from
// events_account_idx, read under the same row security, so of this
// account and mode), and list only from it. That transaction took its
// ID before it ended, so before the window opened; every retained event's
// transaction began inside the window and took its ID later. So no
// retained event is below the bound, and the scan starts at most a day of
// events before the window. This assumes no transaction that writes
// events stays open for a day (app transactions run under 30 s limits).
// The bound is inclusive: one transaction that wrote
// events on both sides of it (a backfill or bulk import) costs a few
// extra rows read, not hidden events. It is a scalar subquery: a bare coalesce is not leakproof, so under row
// security Postgres would apply it as a filter after walking the expired
// rows; a subquery is a parameter, and so an index condition on
// events_position_idx. A purge after 30 days, not built
// yet, is the fix for the table.
function retainedFrom(c: APIContext): SQL {
  const before = new Date(retentionStart(c).getTime() - RETAINED_MARGIN_MS);
  return sql`${eventsTable.transactionID} >= (select coalesce((select older.transaction_id from ${eventsTable} as older
    where older.created_at < ${before.toISOString()}::timestamptz order by older.created_at desc, older.id desc limit 1), '0'::xid8))`;
}

// How long the oldest committed event of this account and mode has waited
// above the horizon. Every tenant's list waits on the oldest transaction
// on the instance, and nothing else measures it. Read
// only when a list is caught up; logged past a minute, and the caller
// alerts the operator on the seconds returned.
async function logHeldEvents(c: APIContext, tx: AppTransaction): Promise<number | null> {
  const rows = await tx.select({ createdAt: sql<Date | null>`min(${eventsTable.createdAt})`.mapWith(eventsTable.createdAt) }).from(eventsTable)
    .where(and(gte(eventsTable.createdAt, retentionStart(c)), sql`${eventsTable.transactionID} >= pg_snapshot_xmin(pg_current_snapshot())`));
  const oldest = rows[0]?.createdAt ?? null;
  if (oldest === null) return null;
  const heldMs = c.var.deps.clock.now().getTime() - oldest.getTime();
  if (heldMs < HORIZON_HELD_LOG_MS) return null;
  const seconds = Math.floor(heldMs / 1000);
  logEvent({ level: 'info', metric: METRIC_EVENTS_HORIZON_HELD, seconds });
  return seconds;
}

async function retrieveEvent(c: APIContext, eventID: string): Promise<EventObject> {
  const event = await runAccountTransaction(readAccountScope(c), async (tx) => {
    const rows = await tx.select(eventColumns).from(eventsTable).where(and(eq(eventsTable.id, eventID), gte(eventsTable.createdAt, retentionStart(c))));
    return (await serializeEvents(c, tx, rows))[0];
  });
  if (event === undefined) throw createAppError('ERR_NOT_FOUND');
  return event;
}

export function createEventsRoutes() {
  const app = createRouteApp();
  app.openapi(routes.list, async (c) => {
    await enforceRateLimit(c.var.deps.rateLimiter, RATE_LIMIT_RULES.RL_API_POLLING, readPrincipal(c).accountID);
    const since = gte(eventsTable.createdAt, retentionStart(c));
    // The horizon: every transaction below it has ended, so no event can
    // still appear before the last one listed. Read in the same statement
    // as the rows, so the snapshot that defines it is the one that reads.
    const settled = sql`${eventsTable.transactionID} < pg_snapshot_xmin(pg_current_snapshot())`;
    const retained = retainedFrom(c);
    const listed = await runAccountTransaction(readAccountScope(c), async (tx) => {
      const page = await fetchPage(c.req.valid('query'), {
        direction: 'asc',
        table: eventsTable,
        columns: { position: [eventsTable.transactionID, eventsTable.createdAt], id: eventsTable.id },
        cursorExists: async (id) => (await tx.select({ id: eventsTable.id }).from(eventsTable).where(eq(eventsTable.id, id))).length > 0,
        select: async (cursor, orderBy, limit) => tx.select(eventColumns).from(eventsTable).where(and(since, retained, settled, cursor)).orderBy(...orderBy).limit(limit),
      });
      const held = page.hasMore ? null : await logHeldEvents(c, tx);
      return { data: await serializeEvents(c, tx, page.rows), has_more: page.hasMore, held };
    });
    const { held, ...found } = listed;
    // After the transaction: sending must not hold one open.
    if (held !== null) await c.var.deps.alertOperator(ALERT_EVENTS_HORIZON_HELD, { seconds: held });
    return c.json({ object: 'list' as const, ...found }, 200);
  });
  app.openapi(routes.retrieve, async (c) => c.json(await retrieveEvent(c, c.req.valid('param').id), 200));
  app.openapi(routes.resend, async (c) => {
    const eventID = c.req.valid('param').id;
    const { deps } = c.var;
    // Before the transaction, as recordEvent does, so the window is open
    // whenever the row it leaves undispatched exists.
    await touchOutboxMarker(deps.outboxMarker, deps.clock.now());
    const deliveries = await runAccountTransaction(readAccountScope(c), async (tx) => {
      const rows = await queryRows(tx, sql`select * from event_resend(${eventID}) as id`);
      return rows.map((row) => z.object({ id: z.uuid() }).parse(row).id);
    });
    try {
      await enqueueFirstAttempts(deps.queue, deliveries);
    } catch (error) {
      logEvent({ level: 'error', code: 'ERR_INTERNAL', queue: WEBHOOK_QUEUE_NAME });
      logDebugCause(error);
    }
    return c.json(await retrieveEvent(c, eventID), 202);
  });
  return app;
}
