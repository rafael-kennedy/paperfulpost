// The dashboard's business profile, the go-live checklist's second item:
// the legal name, website, support contact and one line on what the
// account sends. Read by either mode's session, set only through
// account_set_profile, which holds the same rules again and refuses
// anything but a session. Changes are audited by the accounts trigger.
import { createRoute, z } from '@hono/zod-openapi';
import { eq, sql } from 'drizzle-orm';
import { parseSupportContact } from '@/accounts/accounts-shared';
import { accountsTable } from '@/accounts/accounts-schema';
import { readAccountScope, readPrincipal, runAccountTransaction } from '@/api-kit/api-context';
import { ERROR_RESPONSES, jsonResponse } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { createAppError } from '@/errors/app-error';

const TAG = ['Going live'];
const MAX_WEBSITE_LENGTH = 2048;

const WEBSITE_SHAPE = /^https:\/\/[^\s<>"\p{Cc}]+$/u;

const profileSchema = z.object({
  id: z.string(),
  object: z.literal('account_profile'),
  name: z.string(),
  website: z.string().nullable(),
  support_contact: z.string().nullable(),
  use_case: z.string().nullable(),
}).openapi('AccountProfile');

const profileUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  website: z.string().max(MAX_WEBSITE_LENGTH).regex(WEBSITE_SHAPE),
  support_contact: z.string().refine((value) => parseSupportContact(value) !== null, { error: 'mailto: or https: only' }),
  use_case: z.string().trim().min(1).max(500),
}).openapi('AccountProfileUpdate');

const routes = {
  read: createRoute({
    method: 'get', path: '/account_profile', tags: TAG, operationId: 'readAccountProfile', summary: 'Read the business profile',
    responses: { 200: jsonResponse('The business profile.', profileSchema), ...ERROR_RESPONSES },
  }),
  update: createRoute({
    method: 'post', path: '/account_profile', tags: TAG, operationId: 'updateAccountProfile', summary: 'Set the business profile',
    request: { body: { required: true, content: { 'application/json': { schema: profileUpdateSchema } } } },
    responses: { 200: jsonResponse('The business profile as stored.', profileSchema), ...ERROR_RESPONSES },
  }),
};

const profileColumns = {
  id: accountsTable.id, name: accountsTable.name, website: accountsTable.website,
  supportContact: accountsTable.supportContact, useCase: accountsTable.useCase,
};

type ProfileRow = { id: string; name: string; website: string | null; supportContact: string | null; useCase: string | null };

function toProfileObject(row: ProfileRow | undefined): z.infer<typeof profileSchema> {
  if (row === undefined) throw createAppError('ERR_INTERNAL');
  return { id: row.id, object: 'account_profile', name: row.name, website: row.website, support_contact: row.supportContact, use_case: row.useCase };
}

export function createAccountProfileRoutes() {
  const app = createRouteApp();
  app.openapi(routes.read, async (c) => {
    const { accountID } = readPrincipal(c);
    const rows = await runAccountTransaction(readAccountScope(c), async (tx) =>
      tx.select(profileColumns).from(accountsTable).where(eq(accountsTable.id, accountID)));
    return c.json(toProfileObject(rows[0]), 200);
  });
  app.openapi(routes.update, async (c) => {
    const body = c.req.valid('json');
    const { accountID } = readPrincipal(c);
    const rows = await runAccountTransaction(readAccountScope(c), async (tx) => {
      await tx.execute(sql`select account_set_profile(${body.name}, ${body.website}, ${body.support_contact}, ${body.use_case})`);
      return tx.select(profileColumns).from(accountsTable).where(eq(accountsTable.id, accountID));
    });
    return c.json(toProfileObject(rows[0]), 200);
  });
  return app;
}
