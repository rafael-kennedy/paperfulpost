// The dashboard's API keys, per mode: list, create (the raw key shown
// once) and revoke. Mounted only by the dashboard API: a key cannot make
// or revoke keys, and the database functions refuse anything but a
// session. Audit rows come from the table's trigger, as the account user.
import { toISO } from '@/clock/clock-contract';
import { createRoute, z } from '@hono/zod-openapi';
import { eq, sql } from 'drizzle-orm';
import { API_KEY_PREFIXES } from '@/accounts/accounts-shared';
import { apiKeysTable } from '@/accounts/accounts-schema';
import { computeHMAC, generateRandomToken } from '@/crypto/crypto-contract';
import { queryRows } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { readPrincipal, runAccountTransaction, readAccountScope } from '@/api-kit/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse, listSchema, paginationQuerySchema } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { fetchPage } from '@/api-kit/fetch-page';

const TAG = ['API keys'];

const keyCreateSchema = z.object({ name: z.string().trim().min(1).max(80) }).openapi('APIKeyCreate');

const keySchema = z.object({
  id: z.string(),
  object: z.literal('api_key'),
  livemode: z.boolean(),
  name: z.string(),
  // The last four characters, for telling keys apart.
  hint: z.string(),
  created: z.string(),
  revoked: z.string().nullable(),
  key: z.string().nullable().openapi({ description: 'The raw key, only in the create response.' }),
}).openapi('APIKey');

const keyParams = idParamsSchema('key');

const routes = {
  list: createRoute({
    method: 'get', path: '/api_keys', tags: TAG, operationId: 'listAPIKeys', summary: 'List API keys',
    request: { query: paginationQuerySchema },
    responses: { 200: jsonResponse('A page of keys, revoked ones included.', listSchema(keySchema)), ...ERROR_RESPONSES },
  }),
  create: createRoute({
    method: 'post', path: '/api_keys', tags: TAG, operationId: 'createAPIKey', summary: 'Create an API key',
    request: { body: { required: true, content: { 'application/json': { schema: keyCreateSchema } } } },
    responses: { 201: jsonResponse('The key, with the raw key this once.', keySchema), ...ERROR_RESPONSES },
  }),
  revoke: createRoute({
    method: 'post', path: '/api_keys/{id}/revoke', tags: TAG, operationId: 'revokeAPIKey', summary: 'Revoke an API key',
    request: { params: keyParams },
    responses: { 200: jsonResponse('The revoked key.', keySchema), ...ERROR_RESPONSES },
  }),
};

const keyColumns = {
  id: apiKeysTable.id, mode: apiKeysTable.mode, name: apiKeysTable.name, keyHint: apiKeysTable.keyHint,
  createdAt: apiKeysTable.createdAt, revokedAt: apiKeysTable.revokedAt,
};

type KeyRow = { id: string; mode: string; name: string; keyHint: string; createdAt: Date; revokedAt: Date | null };

function toKeyObject(row: KeyRow, rawKey: string | null): z.infer<typeof keySchema> {
  return {
    id: row.id, object: 'api_key', livemode: row.mode === 'live', name: row.name, hint: row.keyHint, created: toISO(row.createdAt),
    revoked: row.revokedAt === null ? null : toISO(row.revokedAt), key: rawKey,
  };
}

const createdSchema = z.object({ id: z.string() });

export function createAPIKeysRoutes() {
  const app = createRouteApp();
  app.openapi(routes.list, async (c) => {
    const page = await runAccountTransaction(readAccountScope(c), async (tx) => fetchPage(c.req.valid('query'), {
      direction: 'desc',
      table: apiKeysTable,
      columns: { position: [apiKeysTable.createdAt], id: apiKeysTable.id },
      cursorExists: async (id) => (await tx.select({ id: apiKeysTable.id }).from(apiKeysTable).where(eq(apiKeysTable.id, id))).length > 0,
      select: async (cursor, orderBy, limit) => tx.select(keyColumns).from(apiKeysTable).where(cursor).orderBy(...orderBy).limit(limit),
    }));
    return c.json({ object: 'list' as const, data: page.rows.map((row) => toKeyObject(row, null)), has_more: page.hasMore }, 200);
  });
  app.openapi(routes.create, async (c) => {
    const { name } = c.req.valid('json');
    const deps = c.var.deps;
    const rawKey = `${API_KEY_PREFIXES[readPrincipal(c).mode]}${generateRandomToken()}`;
    const keyHMAC = await computeHMAC(deps.secrets.apiKeyPepper, rawKey);
    const row = await runAccountTransaction(readAccountScope(c), async (tx) => {
      const { id } = createdSchema.parse((await queryRows(tx, sql`select api_key_create(${name}, ${keyHMAC}, ${rawKey.slice(-4)}) as id`))[0]);
      return (await tx.select(keyColumns).from(apiKeysTable).where(eq(apiKeysTable.id, id)))[0];
    });
    if (row === undefined) throw createAppError('ERR_INTERNAL');
    return c.json(toKeyObject(row, rawKey), 201);
  });
  app.openapi(routes.revoke, async (c) => {
    const { id } = c.req.valid('param');
    const row = await runAccountTransaction(readAccountScope(c), async (tx) => {
      await tx.execute(sql`select api_key_revoke(${id})`);
      return (await tx.select(keyColumns).from(apiKeysTable).where(eq(apiKeysTable.id, id)))[0];
    });
    if (row === undefined) throw createAppError('ERR_INTERNAL');
    return c.json(toKeyObject(row, null), 200);
  });
  return app;
}
