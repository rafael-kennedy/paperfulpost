// Webhook endpoints (api.md: create, retrieve, update, list, delete; secret
// shown once; enabled_events filter). At most 16 per account and mode
// (R2-5). Each URL passes the fetch guard at create and update; unit 4
// checks it again at every delivery. static_ip is not settable until the
// add-on exists (R1-25). Audit rows come from the table's trigger.
// metadata (V3-6) is sealed under a data key the endpoint gets when it
// first has metadata, and so is a saved idempotent response holding it.
import { toISO } from '@/clock/clock-contract';
import { createRoute, z } from '@hono/zod-openapi';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { createPublicID } from '@/crypto/crypto-contract';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { MODES } from '@/accounts/accounts-shared';
import { createAppError, createParamError } from '@/errors/app-error';
import { EVENT_TYPES } from '@/events/events-shared';
import { checkCallerURL } from '@/fetch/fetch-contract';
import { readAPIKey, readOwnHosts, runAccountTransaction, type APIContext, readAccountScope } from '@/api-kit/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse, listSchema, mergeMetadata, metadataSchema, paginationQuerySchema } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { fetchPage } from '@/api-kit/fetch-page';
import { runIdempotentRoute } from '@/api-kit/run-idempotent-route';
import type { BindClaim, IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { openMetadataField, sealMetadataField, type SealingContext, type VaultClient } from '@/vault/vault-contract';
import { webhookEndpointsTable } from '@/webhooks/webhooks-schema';
import { PAYLOAD_STYLES } from '@/webhooks/build-webhook-body';

const payloadStyleSchema = z.enum(PAYLOAD_STYLES);

const MAX_ENDPOINTS_PER_MODE = 16;
const TAG = ['Webhook endpoints'];

// ["*"] subscribes to every event type, as in Stripe; otherwise a list of
// types. An empty list is refused, so it can never be read as "all" or
// "none" (V3-5).
const ALL_EVENTS = '*';
const enabledEventsSchema = z.array(z.enum([ALL_EVENTS, ...EVENT_TYPES])).min(1).max(EVENT_TYPES.length)
  .refine((types) => !types.includes(ALL_EVENTS) || types.length === 1)
  .openapi({ description: '["*"] for every event type, or a non-empty list of event types. An empty list is refused.', example: [ALL_EVENTS] });

const endpointBodySchema = z.object({
  url: z.string().max(2048),
  enabled_events: enabledEventsSchema.default([ALL_EVENTS]),
  payload_style: payloadStyleSchema.default('rich'),
  metadata: metadataSchema.optional(),
}).openapi('WebhookEndpointCreate');

const endpointUpdateSchema = z.object({
  url: z.string().max(2048).optional(),
  enabled_events: enabledEventsSchema.optional(),
  payload_style: payloadStyleSchema.optional(),
  metadata: metadataSchema.optional().openapi({ description: 'Merged into the stored metadata: each key given replaces its value, and a key set to null is removed.' }),
}).openapi('WebhookEndpointUpdate');

const endpointSchema = z.object({
  id: z.string(),
  object: z.literal('webhook_endpoint'),
  livemode: z.boolean(),
  created: z.string(),
  url: z.string(),
  enabled_events: z.array(z.string()),
  payload_style: payloadStyleSchema,
  secret: z.string().nullable().openapi({ description: 'The signing secret, only in the create response. A create replayed with the same Idempotency-Key (after a lost response, for example) returns secret: null; delete the endpoint and create it again to get a new secret.' }),
  metadata: metadataSchema,
}).openapi('WebhookEndpoint');

const deletedSchema = z.object({ id: z.string(), object: z.literal('webhook_endpoint'), deleted: z.literal(true) }).openapi('WebhookEndpointDeleted');

type EndpointObject = z.infer<typeof endpointSchema>;
const endpointParams = idParamsSchema('we');

const routes = {
  create: createRoute({
    method: 'post', path: '/v1/webhook_endpoints', tags: TAG, operationId: 'createWebhookEndpoint', summary: 'Create a webhook endpoint',
    request: { body: { required: true, content: { 'application/json': { schema: endpointBodySchema } } } },
    responses: { 201: jsonResponse('The endpoint, with its secret this once.', endpointSchema), ...ERROR_RESPONSES },
  }),
  list: createRoute({
    method: 'get', path: '/v1/webhook_endpoints', tags: TAG, operationId: 'listWebhookEndpoints', summary: 'List webhook endpoints',
    request: { query: paginationQuerySchema },
    responses: { 200: jsonResponse('A page of endpoints.', listSchema(endpointSchema)), ...ERROR_RESPONSES },
  }),
  retrieve: createRoute({
    method: 'get', path: '/v1/webhook_endpoints/{id}', tags: TAG, operationId: 'retrieveWebhookEndpoint', summary: 'Retrieve a webhook endpoint',
    request: { params: endpointParams },
    responses: { 200: jsonResponse('The endpoint.', endpointSchema), ...ERROR_RESPONSES },
  }),
  update: createRoute({
    method: 'post', path: '/v1/webhook_endpoints/{id}', tags: TAG, operationId: 'updateWebhookEndpoint', summary: 'Update a webhook endpoint',
    request: { params: endpointParams, body: { required: true, content: { 'application/json': { schema: endpointUpdateSchema } } } },
    responses: { 200: jsonResponse('The endpoint.', endpointSchema), ...ERROR_RESPONSES },
  }),
  remove: createRoute({
    method: 'delete', path: '/v1/webhook_endpoints/{id}', tags: TAG, operationId: 'deleteWebhookEndpoint', summary: 'Delete a webhook endpoint',
    request: { params: endpointParams },
    responses: { 200: jsonResponse('The endpoint was deleted.', deletedSchema), ...ERROR_RESPONSES },
  }),
};

const endpointColumns = {
  id: webhookEndpointsTable.id, accountID: webhookEndpointsTable.accountID, mode: webhookEndpointsTable.mode, createdAt: webhookEndpointsTable.createdAt,
  url: webhookEndpointsTable.url, enabledEvents: webhookEndpointsTable.enabledEvents, payloadStyle: webhookEndpointsTable.payloadStyle,
  dataKeyWrapped: webhookEndpointsTable.dataKeyWrapped, keyVersion: webhookEndpointsTable.keyVersion, metadataSealed: webhookEndpointsTable.metadataSealed,
};
const modeSchema = z.enum(MODES);

type EndpointRow = {
  id: string; accountID: string; mode: string; createdAt: Date; url: string; enabledEvents: string[]; payloadStyle: string;
  dataKeyWrapped: string | null; keyVersion: number | null; metadataSealed: string | null;
};

// null until the endpoint first has metadata.
function toEndpointSealing(row: Pick<EndpointRow, 'id' | 'accountID' | 'mode' | 'dataKeyWrapped' | 'keyVersion'>): SealingContext | null {
  if (row.dataKeyWrapped === null || row.keyVersion === null) return null;
  return { accountID: row.accountID, mode: modeSchema.parse(row.mode), subjectID: row.id, dataKeyWrapped: row.dataKeyWrapped, keyVersion: row.keyVersion };
}

async function toEndpointObject(vault: VaultClient, row: EndpointRow, secret: string | null): Promise<EndpointObject> {
  const sealing = toEndpointSealing(row);
  return {
    id: row.id, object: 'webhook_endpoint', livemode: row.mode === 'live', created: toISO(row.createdAt), url: row.url,
    enabled_events: row.enabledEvents, payload_style: payloadStyleSchema.parse(row.payloadStyle), secret,
    metadata: sealing === null ? {} : await openMetadataField(vault, sealing, row.metadataSealed),
  };
}

// The response's sealing for the idempotency store: only a response that
// holds metadata needs one.
function sealingOf(endpoint: EndpointObject, sealing: SealingContext | null): SealingContext | null {
  return Object.keys(endpoint.metadata).length === 0 ? null : sealing;
}

function checkEndpointURL(c: APIContext, url: string): string {
  try {
    return checkCallerURL(url, { ownHosts: readOwnHosts(c.var.deps) }).toString();
  } catch {
    throw createParamError('ERR_URL_REFUSED', 'url');
  }
}

async function selectEndpointRow(tx: AppTransaction, endpointID: string, options: { readonly lock: boolean }): Promise<EndpointRow> {
  const query = tx.select(endpointColumns).from(webhookEndpointsTable)
    .where(and(eq(webhookEndpointsTable.id, endpointID), isNull(webhookEndpointsTable.deletedAt)));
  const row = (await (options.lock ? query.for('update') : query))[0];
  if (row === undefined) throw createAppError('ERR_NOT_FOUND');
  return row;
}

async function selectEndpoint(c: APIContext, tx: AppTransaction, endpointID: string): Promise<EndpointObject> {
  return toEndpointObject(c.var.deps.vault, await selectEndpointRow(tx, endpointID, { lock: false }), null);
}

// For a replay: the key of an endpoint this account has, deleted or not.
async function readEndpointSealing(c: APIContext, endpointID: string): Promise<SealingContext> {
  const row = (await runAccountTransaction(readAccountScope(c), async (tx) => tx.select(endpointColumns).from(webhookEndpointsTable).where(eq(webhookEndpointsTable.id, endpointID))))[0];
  const sealing = row === undefined ? null : toEndpointSealing(row);
  if (sealing === null) throw createAppError('ERR_INTERNAL');
  return sealing;
}

const countSchema = z.object({ n: z.number().int() });

// The endpoint as it is now, without its secret, for a replay whose saved
// response is missing (V4-1).
async function renderEndpoint(c: APIContext, endpointID: string): Promise<IdempotentOutcome<EndpointObject>> {
  const row = (await runAccountTransaction(readAccountScope(c), async (tx) => tx.select(endpointColumns).from(webhookEndpointsTable).where(eq(webhookEndpointsTable.id, endpointID))))[0];
  if (row === undefined) throw createAppError('ERR_INTERNAL');
  const endpoint = await toEndpointObject(c.var.deps.vault, row, null);
  return { body: endpoint, savedBody: endpoint, sealing: sealingOf(endpoint, toEndpointSealing(row)) };
}

// bind ties the Idempotency-Key claim to the endpoint in the insert's
// transaction (V4-1).
async function createEndpoint(c: APIContext, input: z.infer<typeof endpointBodySchema>, bind: BindClaim): Promise<{ endpoint: EndpointObject; sealing: SealingContext | null }> {
  const deps = c.var.deps;
  const key = readAPIKey(c);
  const url = checkEndpointURL(c, input.url);
  const endpointID = createPublicID('we');
  const subject = { accountID: key.accountID, mode: key.mode, subjectID: endpointID };
  const issued = await deps.vault.issueWebhookSecret(subject);
  const metadata = input.metadata ?? {};
  const sealing: SealingContext | null = Object.keys(metadata).length === 0 ? null : { ...subject, ...(await deps.vault.createDataKey(subject)) };
  const metadataSealed = sealing === null ? null : await sealMetadataField(deps.vault, sealing, metadata);
  const now = deps.clock.now();
  const created = await runAccountTransaction(readAccountScope(c), async (tx) => {
    await bind(tx, endpointID);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('webhook_endpoints:' || app_current_account_id() || ':' || app_current_mode(), 0))`);
    const count = countSchema.parse((await queryRows(tx, sql`select count(*)::int as n from webhook_endpoints where deleted_at is null`))[0]).n;
    if (count >= MAX_ENDPOINTS_PER_MODE) throw createAppError('ERR_ENDPOINT_LIMIT_REACHED');
    await tx.insert(webhookEndpointsTable).values({
      id: endpointID, accountID: key.accountID, mode: key.mode, url, secretWrapped: issued.secretWrapped, secretKeyVersion: issued.keyVersion,
      payloadStyle: input.payload_style, enabledEvents: input.enabled_events, createdAt: now, updatedAt: now,
      dataKeyWrapped: sealing?.dataKeyWrapped ?? null, keyVersion: sealing?.keyVersion ?? null, metadataSealed,
    });
    return selectEndpoint(c, tx, endpointID);
  });
  return { endpoint: { ...created, secret: issued.secret }, sealing };
}

// The endpoint's key, made the first time it needs one.
async function ensureEndpointSealing(c: APIContext, row: EndpointRow): Promise<SealingContext> {
  const existing = toEndpointSealing(row);
  if (existing !== null) return existing;
  const subject = { accountID: row.accountID, mode: modeSchema.parse(row.mode), subjectID: row.id };
  return { ...subject, ...(await c.var.deps.vault.createDataKey(subject)) };
}

async function sealMetadataChanges(c: APIContext, row: EndpointRow, changes: Readonly<Record<string, unknown>>) {
  const sealing = await ensureEndpointSealing(c, row);
  const merged = mergeMetadata(await openMetadataField(c.var.deps.vault, sealing, row.metadataSealed), changes);
  return { sealing, columns: { dataKeyWrapped: sealing.dataKeyWrapped, keyVersion: sealing.keyVersion, metadataSealed: await sealMetadataField(c.var.deps.vault, sealing, merged) } };
}

async function updateEndpoint(c: APIContext, endpointID: string, input: z.infer<typeof endpointUpdateSchema>): Promise<{ endpoint: EndpointObject; sealing: SealingContext | null }> {
  const url = input.url === undefined ? undefined : checkEndpointURL(c, input.url);
  return runAccountTransaction(readAccountScope(c), async (tx) => {
    const row = await selectEndpointRow(tx, endpointID, { lock: true });
    const sealed = input.metadata === undefined ? null : await sealMetadataChanges(c, row, input.metadata);
    await tx.update(webhookEndpointsTable).set({
      ...(url === undefined ? {} : { url }),
      ...(input.enabled_events === undefined ? {} : { enabledEvents: input.enabled_events }),
      ...(input.payload_style === undefined ? {} : { payloadStyle: input.payload_style }),
      ...(sealed === null ? {} : sealed.columns),
      updatedAt: c.var.deps.clock.now(),
    }).where(and(eq(webhookEndpointsTable.id, endpointID), isNull(webhookEndpointsTable.deletedAt)));
    const updated = await selectEndpointRow(tx, endpointID, { lock: false });
    return { endpoint: await toEndpointObject(c.var.deps.vault, updated, null), sealing: sealed?.sealing ?? toEndpointSealing(updated) };
  });
}

export function createWebhookEndpointsRoutes() {
  const app = createRouteApp();
  app.openapi(routes.create, async (c) => {
    const input = c.req.valid('json');
    const created = await runIdempotentRoute(c, {
      body: input, responseSchema: endpointSchema, status: 201, readSealing: async (endpointID) => readEndpointSealing(c, endpointID),
      renderCurrent: async (endpointID) => renderEndpoint(c, endpointID),
    }, async (bind) => {
      const { endpoint, sealing } = await createEndpoint(c, input, bind);
      return { body: endpoint, savedBody: { ...endpoint, secret: null }, sealing: sealingOf(endpoint, sealing) };
    });
    return c.json(created, 201);
  });
  app.openapi(routes.list, async (c) => {
    const page = await runAccountTransaction(readAccountScope(c), async (tx) => fetchPage(c.req.valid('query'), {
      direction: 'desc',
      table: webhookEndpointsTable,
      columns: { position: [webhookEndpointsTable.createdAt], id: webhookEndpointsTable.id },
      cursorExists: async (id) => (await tx.select({ id: webhookEndpointsTable.id }).from(webhookEndpointsTable)
        .where(and(eq(webhookEndpointsTable.id, id), isNull(webhookEndpointsTable.deletedAt)))).length > 0,
      select: async (cursor, orderBy, limit) => tx.select(endpointColumns).from(webhookEndpointsTable)
        .where(and(isNull(webhookEndpointsTable.deletedAt), cursor)).orderBy(...orderBy).limit(limit),
    }));
    const endpoints = await Promise.all(page.rows.map(async (row) => toEndpointObject(c.var.deps.vault, row, null)));
    return c.json({ object: 'list' as const, data: endpoints, has_more: page.hasMore }, 200);
  });
  app.openapi(routes.retrieve, async (c) => c.json(await runAccountTransaction(readAccountScope(c), async (tx) => selectEndpoint(c, tx, c.req.valid('param').id)), 200));
  app.openapi(routes.update, async (c) => {
    const { id } = c.req.valid('param');
    const input = c.req.valid('json');
    const updated = await runIdempotentRoute(c, {
      body: { id, ...input }, responseSchema: endpointSchema, status: 200, readSealing: async (endpointID) => readEndpointSealing(c, endpointID),
    }, async () => {
      const { endpoint, sealing } = await updateEndpoint(c, id, input);
      return { body: endpoint, savedBody: endpoint, sealing: sealingOf(endpoint, sealing) };
    });
    return c.json(updated, 200);
  });
  app.openapi(routes.remove, async (c) => {
    const { id } = c.req.valid('param');
    await runAccountTransaction(readAccountScope(c), async (tx) => {
      await selectEndpointRow(tx, id, { lock: false });
      await tx.update(webhookEndpointsTable).set({ deletedAt: c.var.deps.clock.now() }).where(eq(webhookEndpointsTable.id, id));
    });
    return c.json({ id, object: 'webhook_endpoint' as const, deleted: true as const }, 200);
  });
  return app;
}
