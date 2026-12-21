// Every feature's routes are an OpenAPIHono app with this validation hook,
// so a failed check is the public error shape, naming the parameter.
import { OpenAPIHono } from '@hono/zod-openapi';
import type { APIHonoEnv } from '@/api-kit/api-context';
import { throwValidationError } from '@/api-kit/respond-to-api-error';

export function createRouteApp() {
  return new OpenAPIHono<APIHonoEnv>({
    defaultHook: (result) => {
      if (!result.success) throwValidationError(result.error);
    },
  });
}
