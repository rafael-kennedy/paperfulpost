// GET /v1/balance (api.md; plan 0006, Cleared versus refundable): three
// numbers in cents. refundable is charged to open work and comes back if
// it is not done; settled is cleared for work done, this month (UTC) and
// all time. Test mode has no top-ups, so available is 0; the ledger,
// top-ups and the available balance are plan C.
import { createRoute, z } from '@hono/zod-openapi';
import { sql } from 'drizzle-orm';
import { queryRows } from '@/database/database-contract';
import { readAPIKey, runAccountTransaction, readAccountScope } from '@/api-kit/api-context';
import { ERROR_RESPONSES, jsonResponse } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';

const balanceSchema = z.object({
  object: z.literal('balance'),
  livemode: z.boolean(),
  currency: z.literal('usd'),
  available: z.number().int(),
  refundable: z.number().int(),
  settled: z.object({ current_month: z.number().int(), all_time: z.number().int() }),
}).openapi('Balance');

const balanceRoute = createRoute({
  method: 'get', path: '/v1/balance', tags: ['Balance'], operationId: 'retrieveBalance', summary: 'Retrieve the balance',
  responses: { 200: jsonResponse('The balance in cents.', balanceSchema), ...ERROR_RESPONSES },
});

const sumsSchema = z.object({ refundable: z.number().int(), settled_month: z.number().int(), settled_all: z.number().int() });

export function createBillingRoutes() {
  const app = createRouteApp();
  app.openapi(balanceRoute, async (c) => {
    const key = readAPIKey(c);
    const sums = sumsSchema.parse((await runAccountTransaction(readAccountScope(c), async (tx) => queryRows(tx, sql`
      select
        coalesce(sum(cents) filter (where state = 'refundable'), 0)::int as refundable,
        coalesce(sum(cents) filter (where state = 'settled' and settled_at >= date_trunc('month', app_now() at time zone 'UTC') at time zone 'UTC'), 0)::int as settled_month,
        coalesce(sum(cents) filter (where state = 'settled'), 0)::int as settled_all
      from request_charges`)))[0]);
    return c.json({
      object: 'balance' as const, livemode: key.mode === 'live', currency: 'usd' as const, available: 0,
      refundable: sums.refundable, settled: { current_month: sums.settled_month, all_time: sums.settled_all },
    }, 200);
  });
  return app;
}
