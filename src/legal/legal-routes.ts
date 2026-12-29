// The dashboard's go-live checklist and legal acceptance, per mode:
// the terms, DPA and AUP versions in effect with whether the account
// accepted each, accepting them, and the checklist itself. Mounted only by
// the dashboard API; the database functions refuse anything but a
// session. Acceptances are audited as the account user.
import { toISO } from '@/clock/clock-contract';
import { createRoute, z } from '@hono/zod-openapi';
import { sql } from 'drizzle-orm';
import { readAccountScope, runAccountTransaction, type AccountScope } from '@/api-kit/api-context';
import { ERROR_RESPONSES, jsonResponse, listSchema } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { queryRows } from '@/database/database-contract';

const TAG = ['Going live'];
// One version per kind is in effect at a time.
const MAX_DOCUMENTS = 3;

const documentSchema = z.object({
  id: z.string(),
  object: z.literal('legal_document'),
  kind: z.enum(['terms', 'dpa', 'aup']),
  version: z.string(),
  url: z.string(),
  effective: z.string(),
  accepted: z.boolean(),
}).openapi('LegalDocument');

const acceptSchema = z.object({ documents: z.array(z.string().regex(/^(terms|dpa|aup)_[A-Za-z0-9_]{1,100}$/u)).min(1).max(MAX_DOCUMENTS) }).openapi('LegalAcceptance');

const goLiveSchema = z.object({
  object: z.literal('go_live_status'),
  live_ready: z.boolean(),
  live_mode_enabled: z.boolean().openapi({ description: 'Whether live mode is switched on for every account. Until it is, nothing live resolves.' }),
  frozen: z.boolean(),
  checklist: z.object({ legal_documents: z.boolean(), business_profile: z.boolean(), live_top_up: z.boolean() }),
}).openapi('GoLiveStatus');

const routes = {
  documents: createRoute({
    method: 'get', path: '/legal_documents', tags: TAG, operationId: 'listLegalDocuments', summary: 'List the legal documents in effect',
    responses: { 200: jsonResponse('The terms, DPA and AUP versions in effect.', listSchema(documentSchema)), ...ERROR_RESPONSES },
  }),
  accept: createRoute({
    method: 'post', path: '/legal_acceptances', tags: TAG, operationId: 'acceptLegalDocuments', summary: 'Accept legal documents',
    request: { body: { required: true, content: { 'application/json': { schema: acceptSchema } } } },
    responses: { 200: jsonResponse('The documents in effect, after acceptance.', listSchema(documentSchema)), ...ERROR_RESPONSES },
  }),
  status: createRoute({
    method: 'get', path: '/go_live', tags: TAG, operationId: 'readGoLiveStatus', summary: 'Read the go-live checklist',
    responses: { 200: jsonResponse('The checklist and the account hold.', goLiveSchema), ...ERROR_RESPONSES },
  }),
};

const documentRowSchema = z.object({
  id: z.string(), kind: documentSchema.shape.kind, version: z.string(), url: z.string(), effective_at: z.coerce.date(), accepted: z.boolean(),
});

const statusRowSchema = z.object({
  legal_accepted: z.boolean(), profile_complete: z.boolean(), live_top_up_paid: z.boolean(), frozen: z.boolean(), live_mode_enabled: z.boolean(),
});

async function listCurrentDocuments(scope: AccountScope) {
  const rows = await runAccountTransaction(scope, async (tx) => queryRows(tx, sql`select * from legal_current_documents()`));
  const documents = rows.map((row) => documentRowSchema.parse(row)).map((row) => ({
    id: row.id, object: 'legal_document' as const, kind: row.kind, version: row.version, url: row.url, effective: toISO(row.effective_at), accepted: row.accepted,
  }));
  return { object: 'list' as const, data: documents, has_more: false };
}

export function createLegalRoutes() {
  const app = createRouteApp();
  app.openapi(routes.documents, async (c) => c.json(await listCurrentDocuments(readAccountScope(c)), 200));
  app.openapi(routes.accept, async (c) => {
    const { documents } = c.req.valid('json');
    const scope = readAccountScope(c);
    await runAccountTransaction(scope, async (tx) => tx.execute(sql`select legal_accept(array[${sql.join(documents.map((id) => sql`${id}`), sql`, `)}]::text[])`));
    return c.json(await listCurrentDocuments(scope), 200);
  });
  app.openapi(routes.status, async (c) => {
    const rows = await runAccountTransaction(readAccountScope(c), async (tx) => queryRows(tx, sql`select * from account_go_live_status()`));
    const status = statusRowSchema.parse(rows[0]);
    const liveReady = status.legal_accepted && status.profile_complete && status.live_top_up_paid;
    return c.json({
      object: 'go_live_status' as const, live_ready: liveReady, live_mode_enabled: status.live_mode_enabled, frozen: status.frozen,
      checklist: { legal_documents: status.legal_accepted, business_profile: status.profile_complete, live_top_up: status.live_top_up_paid },
    }, 200);
  });
  return app;
}
