// The event log (api.md: retrieve and list, kept 30 days). The list runs
// oldest first, so polling with starting_after=<last seen> reads every
// later event once, in order. Resend (unit 4) sends an event again to its
// endpoints as they are now: at most 16 deliveries, each on the usual
// retry schedule. It opens the sweeper's window (the KV marker) and
// event_resend leaves the outbox row undispatched, so a send that fails
// after commit is logged, not a 500: the sweeper re-enqueues the row and
// the consumer sends what was never attempted (verify-17 V17-4).
import { createRoute, z } from '@hono/zod-openapi';
import { and, eq, gte, sql } from 'drizzle-orm';
import { createAppError } from '@/errors/app-error';
import { openEventSnapshot, touchOutboxMarker } from '@/events/events-contract';
import { eventsTable } from '@/events/events-schema';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { logDebugCause, logEvent } from '@/server/log-event';
import { enqueueFirstAttempts, WEBHOOK_QUEUE_NAME } from '@/webhooks/webhooks-contract';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import { readRequestSealings } from '@/requests/requests-contract';
import { readAPIKey, runAccountTransaction, type APIContext } from '@/server/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse, listSchema, paginationQuerySchema, toISO } from '@/server/api-schemas';
import { createRouteApp } from '@/server/create-route-app';
import { fetchPage } from '@/server/fetch-page';

const TAG = ['Events'];
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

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
    description: 'Oldest first, for 30 days. Poll with starting_after set to the last event seen.',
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

async function retrieveEvent(c: APIContext, eventID: string): Promise<EventObject> {
  const event = await runAccountTransaction(c, async (tx) => {
    const rows = await tx.select(eventColumns).from(eventsTable).where(and(eq(eventsTable.id, eventID), gte(eventsTable.createdAt, retentionStart(c))));
    return (await serializeEvents(c, tx, rows))[0];
  });
  if (event === undefined) throw createAppError('ERR_NOT_FOUND');
  return event;
}

export function createEventsRoutes() {
  const app = createRouteApp();
  app.openapi(routes.list, async (c) => {
    await enforceRateLimit(c.var.deps.rateLimiter, RATE_LIMIT_RULES.RL_API_POLLING, readAPIKey(c).accountID);
    const since = gte(eventsTable.createdAt, retentionStart(c));
    const listed = await runAccountTransaction(c, async (tx) => {
      const page = await fetchPage(c.req.valid('query'), {
        direction: 'asc',
        table: eventsTable,
      columns: { createdAt: eventsTable.createdAt, id: eventsTable.id },
        findCursor: async (id) => (await tx.select({ id: eventsTable.id }).from(eventsTable).where(eq(eventsTable.id, id)))[0] ?? null,
        select: async (cursor, orderBy, limit) => tx.select(eventColumns).from(eventsTable).where(and(since, cursor)).orderBy(...orderBy).limit(limit),
      });
      return { data: await serializeEvents(c, tx, page.rows), has_more: page.hasMore };
    });
    return c.json({ object: 'list' as const, ...listed }, 200);
  });
  app.openapi(routes.retrieve, async (c) => c.json(await retrieveEvent(c, c.req.valid('param').id), 200));
  app.openapi(routes.resend, async (c) => {
    const eventID = c.req.valid('param').id;
    const { deps } = c.var;
    // Before the transaction, as recordEvent does, so the window is open
    // whenever the row it leaves undispatched exists.
    await touchOutboxMarker(deps.outboxMarker, deps.clock.now());
    const deliveries = await runAccountTransaction(c, async (tx) => {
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
