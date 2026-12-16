// Webhook endpoints (api.md: create, retrieve, update, list, delete; secret
// shown once; enabled_events filter). At most 16 per account and mode
// (R2-5). Each URL passes the fetch guard at create and update; unit 4
// checks it again at every delivery. static_ip is not settable until the
// add-on exists (R1-25). Audit rows come from the table's trigger.
import { createRoute, z } from '@hono/zod-openapi';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { createPublicID } from '@/crypto/crypto-contract';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import { EVENT_TYPES } from '@/events/events-shared';
import { checkCallerURL } from '@/fetch/fetch-contract';
import { readAPIKey, readOwnHosts, runAccountTransaction, type APIContext } from '@/server/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse, listSchema, paginationQuerySchema, toISO } from '@/server/api-schemas';
import { createRouteApp } from '@/server/create-route-app';
import { fetchPage } from '@/server/fetch-page';
import { runIdempotentRoute } from '@/server/run-idempotent-route';
import { webhookEndpointsTable } from '@/webhooks/webhooks-schema';

export const MAX_ENDPOINTS_PER_MODE = 16;
const TAG = ['Webhook endpoints'];
const PAYLOAD_STYLES = ['rich', 'doorbell'] as const;

const endpointBodySchema = z.object({
  url: z.string().max(2048),
  enabled_events: z.array(z.enum(EVENT_TYPES)).max(EVENT_TYPES.length).default([]),
  payload_style: z.enum(PAYLOAD_STYLES).default('rich'),
}).openapi('WebhookEndpointCreate');

const endpointUpdateSchema = z.object({
  url: z.string().max(2048).optional(),
  enabled_events: z.array(z.enum(EVENT_TYPES)).max(EVENT_TYPES.length).optional(),
  payload_style: z.enum(PAYLOAD_STYLES).optional(),
}).openapi('WebhookEndpointUpdate');

const endpointSchema = z.object({
  id: z.string(),
  object: z.literal('webhook_endpoint'),
  livemode: z.boolean(),
  created: z.string(),
  url: z.string(),
  enabled_events: z.array(z.string()),
  payload_style: z.enum(PAYLOAD_STYLES),
  secret: z.string().nullable().openapi({ description: 'The signing secret, only in the create response.' }),
}).openapi('WebhookEndpoint');

const deletedSchema = z.object({ id: z.string(), object: z.literal('webhook_endpoint'), deleted: z.literal(true) }).openapi('WebhookEndpointDeleted');

type EndpointObject = z.infer<typeof endpointSchema>;
const endpointParams = idParamsSchema('we');

const routes = {
  create: createRoute({
    method: 'post', path: '/v1/webhook_endpoints', tags: TAG, summary: 'Create a webhook endpoint',
    request: { body: { required: true, content: { 'application/json': { schema: endpointBodySchema } } } },
    responses: { 201: jsonResponse('The endpoint, with its secret this once.', endpointSchema), ...ERROR_RESPONSES },
  }),
  list: createRoute({
    method: 'get', path: '/v1/webhook_endpoints', tags: TAG, summary: 'List webhook endpoints',
    request: { query: paginationQuerySchema },
    responses: { 200: jsonResponse('A page of endpoints.', listSchema(endpointSchema)), ...ERROR_RESPONSES },
  }),
  retrieve: createRoute({
    method: 'get', path: '/v1/webhook_endpoints/{id}', tags: TAG, summary: 'Retrieve a webhook endpoint',
    request: { params: endpointParams },
    responses: { 200: jsonResponse('The endpoint.', endpointSchema), ...ERROR_RESPONSES },
  }),
  update: createRoute({
    method: 'post', path: '/v1/webhook_endpoints/{id}', tags: TAG, summary: 'Update a webhook endpoint',
    request: { params: endpointParams, body: { required: true, content: { 'application/json': { schema: endpointUpdateSchema } } } },
    responses: { 200: jsonResponse('The endpoint.', endpointSchema), ...ERROR_RESPONSES },
  }),
  remove: createRoute({
    method: 'delete', path: '/v1/webhook_endpoints/{id}', tags: TAG, summary: 'Delete a webhook endpoint',
    request: { params: endpointParams },
    responses: { 200: jsonResponse('The endpoint was deleted.', deletedSchema), ...ERROR_RESPONSES },
  }),
};

const endpointColumns = {
  id: webhookEndpointsTable.id, mode: webhookEndpointsTable.mode, createdAt: webhookEndpointsTable.createdAt, url: webhookEndpointsTable.url,
  enabledEvents: webhookEndpointsTable.enabledEvents, payloadStyle: webhookEndpointsTable.payloadStyle,
};
const styleSchema = z.enum(PAYLOAD_STYLES);

function toEndpointObject(row: { id: string; mode: string; createdAt: Date; url: string; enabledEvents: string[]; payloadStyle: string }, secret: string | null): EndpointObject {
  return {
    id: row.id, object: 'webhook_endpoint', livemode: row.mode === 'live', created: toISO(row.createdAt), url: row.url,
    enabled_events: row.enabledEvents, payload_style: styleSchema.parse(row.payloadStyle), secret,
  };
}

function checkEndpointURL(c: APIContext, url: string): string {
  try {
    return checkCallerURL(url, { ownHosts: readOwnHosts(c.var.deps) }).toString();
  } catch {
    throw createParamError('ERR_URL_REFUSED', 'url');
  }
}

async function selectEndpoint(tx: AppTransaction, endpointID: string): Promise<EndpointObject> {
  const row = (await tx.select(endpointColumns).from(webhookEndpointsTable)
    .where(and(eq(webhookEndpointsTable.id, endpointID), isNull(webhookEndpointsTable.deletedAt))))[0];
  if (row === undefined) throw createAppError('ERR_NOT_FOUND');
  return toEndpointObject(row, null);
}

const countSchema = z.object({ n: z.number().int() });

async function createEndpoint(c: APIContext, input: z.infer<typeof endpointBodySchema>): Promise<EndpointObject> {
  const deps = c.var.deps;
  const key = readAPIKey(c);
  const url = checkEndpointURL(c, input.url);
  const endpointID = createPublicID('we');
  const issued = await deps.vault.issueWebhookSecret({ accountID: key.accountID, mode: key.mode, subjectID: endpointID });
  const now = deps.clock.now();
  const created = await runAccountTransaction(c, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('webhook_endpoints:' || app_current_account_id() || ':' || app_current_mode(), 0))`);
    const count = countSchema.parse((await queryRows(tx, sql`select count(*)::int as n from webhook_endpoints where deleted_at is null`))[0]).n;
    if (count >= MAX_ENDPOINTS_PER_MODE) throw createAppError('ERR_ENDPOINT_LIMIT_REACHED');
    await tx.insert(webhookEndpointsTable).values({
      id: endpointID, accountID: key.accountID, mode: key.mode, url, secretWrapped: issued.secretWrapped, secretKeyVersion: issued.keyVersion,
      payloadStyle: input.payload_style, enabledEvents: input.enabled_events, createdAt: now, updatedAt: now,
    });
    return selectEndpoint(tx, endpointID);
  });
  return { ...created, secret: issued.secret };
}

async function updateEndpoint(c: APIContext, endpointID: string, input: z.infer<typeof endpointUpdateSchema>): Promise<EndpointObject> {
  const url = input.url === undefined ? undefined : checkEndpointURL(c, input.url);
  const changes = {
    ...(url === undefined ? {} : { url }),
    ...(input.enabled_events === undefined ? {} : { enabledEvents: input.enabled_events }),
    ...(input.payload_style === undefined ? {} : { payloadStyle: input.payload_style }),
    updatedAt: c.var.deps.clock.now(),
  };
  return runAccountTransaction(c, async (tx) => {
    await selectEndpoint(tx, endpointID);
    await tx.update(webhookEndpointsTable).set(changes).where(and(eq(webhookEndpointsTable.id, endpointID), isNull(webhookEndpointsTable.deletedAt)));
    return selectEndpoint(tx, endpointID);
  });
}

export function createWebhookEndpointsRoutes() {
  const app = createRouteApp();
  app.openapi(routes.create, async (c) => {
    const input = c.req.valid('json');
    const created = await runIdempotentRoute(c, { body: input, responseSchema: endpointSchema, status: 201 }, async () => {
      const endpoint = await createEndpoint(c, input);
      return { body: endpoint, savedBody: { ...endpoint, secret: null }, sealing: null };
    });
    return c.json(created, 201);
  });
  app.openapi(routes.list, async (c) => {
    const page = await runAccountTransaction(c, async (tx) => fetchPage(c.req.valid('query'), {
      direction: 'desc',
      columns: { createdAt: webhookEndpointsTable.createdAt, id: webhookEndpointsTable.id },
      findCursor: async (id) => (await tx.select({ createdAt: webhookEndpointsTable.createdAt, id: webhookEndpointsTable.id }).from(webhookEndpointsTable)
        .where(and(eq(webhookEndpointsTable.id, id), isNull(webhookEndpointsTable.deletedAt))))[0] ?? null,
      select: async (cursor, orderBy, limit) => tx.select(endpointColumns).from(webhookEndpointsTable)
        .where(and(isNull(webhookEndpointsTable.deletedAt), cursor)).orderBy(...orderBy).limit(limit),
    }));
    return c.json({ object: 'list' as const, data: page.rows.map((row) => toEndpointObject(row, null)), has_more: page.hasMore }, 200);
  });
  app.openapi(routes.retrieve, async (c) => c.json(await runAccountTransaction(c, async (tx) => selectEndpoint(tx, c.req.valid('param').id)), 200));
  app.openapi(routes.update, async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const updated = await runIdempotentRoute(c, { body: { id, ...input }, responseSchema: endpointSchema, status: 200 }, async () => {
      const endpoint = await updateEndpoint(c, id, input);
      return { body: endpoint, savedBody: endpoint, sealing: null };
    });
    return c.json(updated, 200);
  });
  app.openapi(routes.remove, async (c) => {
    const { id } = c.req.valid('param');
    await runAccountTransaction(c, async (tx) => {
      await selectEndpoint(tx, id);
      await tx.update(webhookEndpointsTable).set({ deletedAt: c.var.deps.clock.now() }).where(eq(webhookEndpointsTable.id, id));
    });
    return c.json({ id, object: 'webhook_endpoint' as const, deleted: true as const }, 200);
  });
  return app;
}
