// The dashboard's top-ups, per mode: list them, and open one, which
// answers the Stripe Checkout URL to send the browser to. The balance is
// credited only by the Stripe webhook, never here. Mounted only by the
// dashboard API, and top_up_create refuses anything but a session.
import { createRoute, z } from '@hono/zod-openapi';
import { desc, sql } from 'drizzle-orm';
import { toISO } from '@/clock/clock-contract';
import { queryRows } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { readAccountScope, readPrincipal, runAccountTransaction } from '@/api-kit/api-context';
import { ERROR_RESPONSES, jsonResponse } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { topUpsTable } from '@/payments/payments-schema';
import { TOP_UP_RETURN_PATH } from '@/payments/payments-shared';

const TAG = ['Top-ups'];
const LISTED_TOP_UPS = 20;


const topUpCreateSchema = z.object({ amount_cents: z.number().int().positive() }).openapi('TopUpCreate');

const topUpSchema = z.object({
  id: z.string(),
  object: z.literal('top_up'),
  livemode: z.boolean(),
  amount_cents: z.number().int(),
  status: z.enum(['pending', 'paid', 'expired']),
  dispute_status: z.enum(['open', 'won', 'warning_closed', 'lost']).nullable(),
  created: z.string(),
  paid: z.string().nullable(),
  checkout_url: z.string().nullable().openapi({ description: 'Stripe Checkout, only in the create response.' }),
}).openapi('TopUp');

const routes = {
  list: createRoute({
    method: 'get', path: '/top_ups', tags: TAG, operationId: 'listTopUps', summary: 'List recent top-ups',
    responses: { 200: jsonResponse('The 20 latest top-ups, newest first.', z.object({ data: z.array(topUpSchema) })), ...ERROR_RESPONSES },
  }),
  create: createRoute({
    method: 'post', path: '/top_ups', tags: TAG, operationId: 'createTopUp', summary: 'Open a top-up',
    request: { body: { required: true, content: { 'application/json': { schema: topUpCreateSchema } } } },
    responses: { 201: jsonResponse('The pending top-up and its Checkout URL.', topUpSchema), ...ERROR_RESPONSES },
  }),
};

const rowSchema = z.object({
  id: z.string(), mode: z.string(), amountCents: z.number().int(), status: z.enum(['pending', 'paid', 'expired']),
  disputeStatus: z.enum(['open', 'won', 'warning_closed', 'lost']).nullable(), createdAt: z.date(), paidAt: z.date().nullable(),
});

function toTopUpObject(raw: unknown, checkoutURL: string | null): z.infer<typeof topUpSchema> {
  const row = rowSchema.parse(raw);
  return {
    id: row.id, object: 'top_up', livemode: row.mode === 'live', amount_cents: row.amountCents, status: row.status, dispute_status: row.disputeStatus,
    created: toISO(row.createdAt), paid: row.paidAt === null ? null : toISO(row.paidAt), checkout_url: checkoutURL,
  };
}

const topUpColumns = {
  id: topUpsTable.id, mode: topUpsTable.mode, amountCents: topUpsTable.amountCents, status: topUpsTable.status,
  disputeStatus: topUpsTable.disputeStatus, createdAt: topUpsTable.createdAt, paidAt: topUpsTable.paidAt,
};

const createdSchema = z.object({ id: z.string() });

export function createTopUpRoutes() {
  const app = createRouteApp();
  app.openapi(routes.list, async (c) => {
    const rows = await runAccountTransaction(readAccountScope(c), async (tx) => tx.select(topUpColumns).from(topUpsTable)
      .orderBy(desc(topUpsTable.createdAt), desc(topUpsTable.id)).limit(LISTED_TOP_UPS));
    return c.json({ data: rows.map((row) => toTopUpObject(row, null)) }, 200);
  });
  app.openapi(routes.create, async (c) => {
    const scope = readAccountScope(c);
    const principal = readPrincipal(c);
    const provider = scope.deps.payments.providers[principal.mode];
    if (provider === null) throw createAppError('ERR_CONFIG_INVALID');
    const amountCents = c.req.valid('json').amount_cents;
    const { id } = createdSchema.parse((await runAccountTransaction(scope, async (tx) => queryRows(tx, sql`select top_up_create(${amountCents}) as id`)))[0]);
    const returnURL = `${scope.deps.origins.app}${TOP_UP_RETURN_PATH}?mode=${principal.mode}&top_up=${id}`;
    const session = await provider.createCheckout({
      topUpID: id, accountID: principal.accountID, mode: principal.mode, amountCents, successURL: `${returnURL}&checkout=success`, cancelURL: `${returnURL}&checkout=cancel`,
    });
    const row = await runAccountTransaction(scope, async (tx) => {
      await queryRows(tx, sql`select top_up_attach_session(${id}, ${session.sessionID})`);
      return (await tx.select(topUpColumns).from(topUpsTable).where(sql`${topUpsTable.id} = ${id}`))[0];
    });
    return c.json(toTopUpObject(row, session.checkoutURL), 201);
  });
  return app;
}
