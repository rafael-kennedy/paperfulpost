// GET /v1/request_logs: the last 7 days of this key's account and mode,
// newest first (R1-12).
import { createRoute, z } from '@hono/zod-openapi';
import { and, eq, gte } from 'drizzle-orm';
import { requestLogsTable } from '@/request-logs/request-logs-schema';
import { runAccountTransaction, readAccountScope } from '@/api-kit/api-context';
import { ERROR_RESPONSES, jsonResponse, listSchema, paginationQuerySchema } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { fetchPage } from '@/api-kit/fetch-page';
import { DAY, toISO } from '@/clock/clock-contract';

const RETENTION_MS = 7 * DAY;

const requestLogSchema = z.object({
  id: z.string(),
  object: z.literal('request_log'),
  method: z.string(),
  path: z.string(),
  status: z.number().int(),
  request_id: z.string(),
  created: z.string(),
}).openapi('RequestLog');

const listRoute = createRoute({
  method: 'get', path: '/v1/request_logs', tags: ['Request logs'], operationId: 'listRequestLogs', summary: 'List recent API calls',
  description: 'The last 7 days. Paths are stored without their query strings.',
  request: { query: paginationQuerySchema },
  responses: { 200: jsonResponse('A page of request logs.', listSchema(requestLogSchema)), ...ERROR_RESPONSES },
});

const logColumns = {
  id: requestLogsTable.id, method: requestLogsTable.method, path: requestLogsTable.path, status: requestLogsTable.status,
  requestRef: requestLogsTable.requestRef, createdAt: requestLogsTable.createdAt,
};

export function createRequestLogsRoutes() {
  const app = createRouteApp();
  app.openapi(listRoute, async (c) => {
    const since = gte(requestLogsTable.createdAt, new Date(c.var.deps.clock.now().getTime() - RETENTION_MS));
    const page = await runAccountTransaction(readAccountScope(c), async (tx) => fetchPage(c.req.valid('query'), {
      direction: 'desc',
      table: requestLogsTable,
      columns: { position: [requestLogsTable.createdAt], id: requestLogsTable.id },
      cursorExists: async (id) => z.uuid().safeParse(id).success
        && (await tx.select({ id: requestLogsTable.id }).from(requestLogsTable).where(eq(requestLogsTable.id, id))).length > 0,
      select: async (cursor, orderBy, limit) => tx.select(logColumns).from(requestLogsTable).where(and(since, cursor)).orderBy(...orderBy).limit(limit),
    }));
    return c.json({
      object: 'list' as const,
      data: page.rows.map((row) => ({ id: row.id, object: 'request_log' as const, method: row.method, path: row.path, status: row.status, request_id: row.requestRef, created: toISO(row.createdAt) })),
      has_more: page.hasMore,
    }, 200);
  });
  return app;
}
