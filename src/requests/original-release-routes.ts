// The dashboard's confirmation of a pending release of an original, per
// mode. Mounted only by the dashboard API: the database function refuses
// anything but a session stepped up in the last 10 minutes.
import { createRoute, z } from '@hono/zod-openapi';
import { readAccountScope } from '@/api-kit/api-context';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { confirmOriginalRelease } from '@/requests/release-original';

const confirmedSchema = z.object({
  id: z.string(),
  object: z.literal('original_release'),
  status: z.literal('confirmed'),
  signature_request: z.string(),
}).openapi('OriginalReleaseConfirmed');

const confirmRoute = createRoute({
  method: 'post', path: '/original_releases/{id}/confirm', tags: ['Originals'], operationId: 'confirmOriginalRelease', summary: 'Confirm a release',
  description: 'Dashboard only, within 10 minutes of a step-up. Charges the release line; we then mail the original by USPS Priority Mail.',
  request: { params: idParamsSchema('rel') },
  responses: { 200: jsonResponse('The confirmed release.', confirmedSchema), ...ERROR_RESPONSES },
});

export function createOriginalReleaseRoutes() {
  const app = createRouteApp();
  app.openapi(confirmRoute, async (c) => {
    const { id } = c.req.valid('param');
    const requestID = await confirmOriginalRelease(readAccountScope(c), id);
    return c.json({ id, object: 'original_release' as const, status: 'confirmed' as const, signature_request: requestID }, 200);
  });
  return app;
}
