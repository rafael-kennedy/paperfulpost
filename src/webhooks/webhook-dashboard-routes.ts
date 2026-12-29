// What the dashboard does with webhook endpoints beyond the public API:
// rotate an endpoint's signing secret, with the old secret signing too
// for 24 hours, and list an endpoint's recent deliveries. Mounted only by
// the dashboard API. Rotation is audited by the endpoint table's trigger.
import { DAY, toISO } from '@/clock/clock-contract';
import { createRoute, z } from '@hono/zod-openapi';
import { and, eq, gte, isNull, sql } from 'drizzle-orm';
import { readPrincipal, runAccountTransaction, readAccountScope } from '@/api-kit/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse, listSchema, paginationQuerySchema } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { fetchPage } from '@/api-kit/fetch-page';
import { queryRows } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { webhookDeliveriesTable, webhookEndpointsTable } from '@/webhooks/webhooks-schema';

const TAG = ['Webhook endpoints'];
// The dashboard shows deliveries of the last 30 days, the window in which
// an event can still be resent.
const DELIVERY_WINDOW_DAYS = 30;

const rotatedSchema = z.object({
  id: z.string(),
  object: z.literal('webhook_endpoint'),
  secret: z.string().openapi({ description: 'The new signing secret, shown this once.' }),
  previous_secret_expires: z.string().openapi({ description: 'Until then, deliveries carry a signature from the old secret too.' }),
}).openapi('WebhookSecretRotated');

const deliverySchema = z.object({
  id: z.string(),
  object: z.literal('webhook_delivery'),
  event: z.string(),
  event_type: z.string(),
  status: z.enum(['pending', 'succeeded', 'failed']),
  attempts: z.number().int(),
  last_status_code: z.number().int().nullable(),
  next_attempt: z.string().nullable(),
  created: z.string(),
  updated: z.string(),
}).openapi('WebhookDelivery');

const endpointParams = idParamsSchema('we');

const routes = {
  rotate: createRoute({
    method: 'post', path: '/webhook_endpoints/{id}/rotate_secret', tags: TAG, operationId: 'rotateWebhookSecret', summary: 'Rotate an endpoint\'s signing secret',
    request: { params: endpointParams },
    responses: { 200: jsonResponse('The new secret, this once.', rotatedSchema), ...ERROR_RESPONSES },
  }),
  deliveries: createRoute({
    method: 'get', path: '/webhook_endpoints/{id}/deliveries', tags: TAG, operationId: 'listWebhookDeliveries', summary: 'List an endpoint\'s recent deliveries',
    request: { params: endpointParams, query: paginationQuerySchema },
    responses: { 200: jsonResponse('A page of deliveries, newest first.', listSchema(deliverySchema)), ...ERROR_RESPONSES },
  }),
};

const deliveryColumns = {
  id: webhookDeliveriesTable.id, eventID: webhookDeliveriesTable.eventID, status: webhookDeliveriesTable.status,
  attempts: webhookDeliveriesTable.attempts, lastStatusCode: webhookDeliveriesTable.lastStatusCode, nextAttemptAt: webhookDeliveriesTable.nextAttemptAt,
  createdAt: webhookDeliveriesTable.createdAt, updatedAt: webhookDeliveriesTable.updatedAt,
  eventType: sql<string>`(select e.type from events e where e.id = ${webhookDeliveriesTable.eventID})`,
};

const deliveryStatusSchema = deliverySchema.shape.status;
const rotatedRowSchema = z.object({ expires: z.coerce.date() });

export function createWebhookDashboardRoutes() {
  const app = createRouteApp();
  app.openapi(routes.rotate, async (c) => {
    const { id } = c.req.valid('param');
    const deps = c.var.deps;
    const principal = readPrincipal(c);
    const scope = readAccountScope(c);
    const exists = await runAccountTransaction(scope, async (tx) => tx.select({ id: webhookEndpointsTable.id }).from(webhookEndpointsTable)
      .where(and(eq(webhookEndpointsTable.id, id), isNull(webhookEndpointsTable.deletedAt))));
    if (exists.length === 0) throw createAppError('ERR_NOT_FOUND');
    const issued = await deps.vault.issueWebhookSecret({ accountID: principal.accountID, mode: principal.mode, subjectID: id });
    const rows = await runAccountTransaction(scope, async (tx) =>
      queryRows(tx, sql`select webhook_endpoint_rotate_secret(${id}, ${issued.secretWrapped}, ${issued.keyVersion}) as expires`));
    const { expires } = rotatedRowSchema.parse(rows[0]);
    return c.json({ id, object: 'webhook_endpoint' as const, secret: issued.secret, previous_secret_expires: toISO(expires) }, 200);
  });
  app.openapi(routes.deliveries, async (c) => {
    const { id } = c.req.valid('param');
    const since = new Date(c.var.deps.clock.now().getTime() - DELIVERY_WINDOW_DAYS * DAY);
    const ofEndpoint = and(eq(webhookDeliveriesTable.endpointID, id), gte(webhookDeliveriesTable.createdAt, since));
    const page = await runAccountTransaction(readAccountScope(c), async (tx) => {
      const endpoint = await tx.select({ id: webhookEndpointsTable.id }).from(webhookEndpointsTable).where(eq(webhookEndpointsTable.id, id));
      if (endpoint.length === 0) throw createAppError('ERR_NOT_FOUND');
      return fetchPage(c.req.valid('query'), {
        direction: 'desc',
        table: webhookDeliveriesTable,
        columns: { position: [webhookDeliveriesTable.createdAt], id: webhookDeliveriesTable.id },
        cursorExists: async (cursor) => z.uuid().safeParse(cursor).success
          && (await tx.select({ id: webhookDeliveriesTable.id }).from(webhookDeliveriesTable).where(and(eq(webhookDeliveriesTable.id, cursor), ofEndpoint))).length > 0,
        select: async (cursor, orderBy, limit) => tx.select(deliveryColumns).from(webhookDeliveriesTable).where(and(ofEndpoint, cursor)).orderBy(...orderBy).limit(limit),
      });
    });
    return c.json({
      object: 'list' as const,
      data: page.rows.map((row) => ({
        id: row.id, object: 'webhook_delivery' as const, event: row.eventID, event_type: row.eventType, status: deliveryStatusSchema.parse(row.status),
        attempts: row.attempts, last_status_code: row.lastStatusCode, next_attempt: row.nextAttemptAt === null ? null : toISO(row.nextAttemptAt),
        created: toISO(row.createdAt), updated: toISO(row.updatedAt),
      })),
      has_more: page.hasMore,
    }, 200);
  });
  return app;
}
