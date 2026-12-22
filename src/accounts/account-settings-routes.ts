// The dashboard's account settings: the embed origins of the mode (who may
// frame the signer page) and the balance.low threshold, one for both
// modes. Mounted only by the dashboard API; the database functions refuse
// anything but a session, and audit each change as the account user.
import { asc, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { MAX_LOW_BALANCE_CENTS, parseEmbedOrigin } from '@/accounts/accounts-shared';
import { accountsTable, embedOriginsTable } from '@/accounts/accounts-schema';
import { readAccountScope, readPrincipal, runAccountTransaction, type APIHonoEnv } from '@/api-kit/api-context';
import type { AppTransaction } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';

const originSchema = z.object({ origin: z.string().max(300) });
const lowBalanceSchema = z.object({ low_balance_cents: z.number().int().min(0).max(MAX_LOW_BALANCE_CENTS).nullable() });

async function readBody<T>(c: Context<APIHonoEnv>, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw createAppError('ERR_SETTING_INVALID');
  return parsed.data;
}

// The mode's own origins: row-level security holds the mode.
async function listOrigins(tx: AppTransaction): Promise<string[]> {
  const rows = await tx.select({ origin: embedOriginsTable.origin }).from(embedOriginsTable).orderBy(asc(embedOriginsTable.origin));
  return rows.map((row) => row.origin);
}

async function readLowBalance(tx: AppTransaction, accountID: string): Promise<number | null> {
  const rows = await tx.select({ cents: accountsTable.lowBalanceCents }).from(accountsTable).where(eq(accountsTable.id, accountID));
  return rows[0]?.cents ?? null;
}

export function createAccountSettingsRoutes() {
  const app = new Hono<APIHonoEnv>();
  app.get('/embed_origins', async (c) => c.json({ data: await runAccountTransaction(readAccountScope(c), listOrigins) }, 200));
  app.post('/embed_origins', async (c) => {
    const { origin } = await readBody(c, originSchema);
    const stored = parseEmbedOrigin(origin.trim(), readPrincipal(c).mode);
    if (stored === null) throw createAppError('ERR_SETTING_INVALID');
    const origins = await runAccountTransaction(readAccountScope(c), async (tx) => {
      await tx.execute(sql`select account_add_embed_origin(${stored})`);
      return listOrigins(tx);
    });
    return c.json({ data: origins }, 200);
  });
  app.post('/embed_origins/remove', async (c) => {
    const { origin } = await readBody(c, originSchema);
    const origins = await runAccountTransaction(readAccountScope(c), async (tx) => {
      await tx.execute(sql`select account_remove_embed_origin(${origin})`);
      return listOrigins(tx);
    });
    return c.json({ data: origins }, 200);
  });
  app.get('/low_balance', async (c) => {
    const { accountID } = readPrincipal(c);
    return c.json({ low_balance_cents: await runAccountTransaction(readAccountScope(c), async (tx) => readLowBalance(tx, accountID)) }, 200);
  });
  app.post('/low_balance', async (c) => {
    const { low_balance_cents: cents } = await readBody(c, lowBalanceSchema);
    const { accountID } = readPrincipal(c);
    const stored = await runAccountTransaction(readAccountScope(c), async (tx) => {
      await tx.execute(sql`select account_set_low_balance(${cents})`);
      return readLowBalance(tx, accountID);
    });
    return c.json({ low_balance_cents: stored }, 200);
  });
  return app;
}
