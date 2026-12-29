// The dashboard's link to a request's returned scan: a 5-minute link to the
// files origin, which opens the scan through the vault. Mounted only by the
// dashboard API; the public API has no download of a scan.
import { createRoute, z } from '@hono/zod-openapi';
import { and, eq, isNull } from 'drizzle-orm';
import { readAccountScope, runAccountTransaction } from '@/api-kit/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { MINUTE, toISO } from '@/clock/clock-contract';
import { createAppError } from '@/errors/app-error';
import { createResultScanPath } from '@/files/files-contract';
import { requestsTable } from '@/requests/requests-schema';

const SCAN_LINK_MS = 5 * MINUTE;

const scanLinkRoute = createRoute({
  method: 'get', path: '/v1/signature_requests/{id}/scan_link', tags: ['Signature requests'], operationId: 'createScanLink', summary: 'Link to the returned scan',
  request: { params: idParamsSchema('sr') },
  responses: { 200: jsonResponse('A link that expires in 5 minutes.', z.object({ url: z.string(), expires_at: z.string() })), ...ERROR_RESPONSES },
});

export function createScanLinkRoutes() {
  const app = createRouteApp();
  app.openapi(scanLinkRoute, async (c) => {
    const { id } = c.req.valid('param');
    const deps = c.var.deps;
    const [request] = await runAccountTransaction(readAccountScope(c), async (tx) => tx.select({ fileID: requestsTable.resultScanFileID })
      .from(requestsTable).where(and(eq(requestsTable.id, id), isNull(requestsTable.dataDeletedAt))));
    if (request?.fileID === null || request?.fileID === undefined) throw createAppError('ERR_NOT_FOUND');
    const expiresAt = deps.clock.now().getTime() + SCAN_LINK_MS;
    const path = await createResultScanPath(deps.secrets.filesLinkSigningKey, { requestID: id, fileID: request.fileID, expiresAt });
    return c.json({ url: `${deps.origins.files}${path}`, expires_at: toISO(new Date(expiresAt)) }, 200);
  });
  return app;
}
