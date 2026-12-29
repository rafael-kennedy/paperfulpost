// The dashboard's side of a pending release of an original, per mode: the
// destination address and its confirmation. Mounted only by the dashboard
// API: the database functions refuse anything but a session, and the
// confirmation one not stepped up in the last 10 minutes.
import { createRoute, z } from '@hono/zod-openapi';
import { readAccountScope } from '@/api-kit/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { confirmOriginalRelease, readPendingReleaseAddress } from '@/requests/release-original';
import { releaseAddressViewSchema } from '@/requests/requests-shared';

const confirmedSchema = z.object({
  id: z.string(),
  object: z.literal('original_release'),
  status: z.literal('confirmed'),
  signature_request: z.string(),
}).openapi('OriginalReleaseConfirmed');

const confirmRoute = createRoute({
  method: 'post', path: '/original_releases/{id}/confirm', tags: ['Originals'], operationId: 'confirmOriginalRelease', summary: 'Confirm a release',
  description: 'Dashboard only, within 10 minutes of a step-up. Charges the release fee and its postage; we then mail the original by USPS Priority Mail.',
  request: { params: idParamsSchema('rel') },
  responses: { 200: jsonResponse('The confirmed release.', confirmedSchema), ...ERROR_RESPONSES },
});

const addressRoute = createRoute({
  method: 'get', path: '/original_releases/{id}/address', tags: ['Originals'], operationId: 'readOriginalReleaseAddress', summary: 'Read where a pending release goes',
  description: 'Dashboard only. The address a pending release would mail the original to.',
  request: { params: idParamsSchema('rel') },
  responses: { 200: { description: 'The destination address.', content: { 'application/json': { schema: releaseAddressViewSchema } } }, ...ERROR_RESPONSES },
});

export function createOriginalReleaseRoutes() {
  const app = createRouteApp();
  app.openapi(confirmRoute, async (c) => {
    const { id } = c.req.valid('param');
    const requestID = await confirmOriginalRelease(readAccountScope(c), id);
    return c.json({ id, object: 'original_release' as const, status: 'confirmed' as const, signature_request: requestID }, 200);
  });
  app.openapi(addressRoute, async (c) => {
    const address = await readPendingReleaseAddress(readAccountScope(c), c.req.valid('param').id);
    return c.json({ address }, 200);
  });
  return app;
}
