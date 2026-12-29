// The public error shape (api.md, Errors): { error: { type, code, message,
// param, doc_url, request_id } }. Messages come from the registry and never
// echo request values.
import { HTTPException } from 'hono/http-exception';
import { routePath } from 'hono/route';
import type { ZodError } from 'zod';
import { AppError, createParamError, toAppError } from '@/errors/app-error';
import { ERROR_DOCS_URL, PUBLIC_ERROR_CODES } from '@/errors/errors-shared';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import type { APIContext } from '@/api-kit/api-context';

// Hono and the validators throw HTTPException for malformed JSON and
// unsupported media types.
function fromHTTPException(error: HTTPException): AppError {
  if (error.status === 415) return new AppError('ERR_UNSUPPORTED_MEDIA_TYPE');
  if (error.status === 404) return new AppError('ERR_ROUTE_NOT_FOUND');
  if (error.status < 500) return new AppError('ERR_INVALID_REQUEST', { cause: error });
  return new AppError('ERR_INTERNAL', { cause: error });
}

function buildErrorBody(appError: AppError, requestRef: string) {
  const entry = PUBLIC_ERROR_CODES[appError.code];
  return {
    error: {
      type: entry.type,
      code: entry.code,
      message: entry.message,
      param: appError.param,
      doc_url: `${ERROR_DOCS_URL}#${entry.code}`,
      request_id: requestRef,
    },
  };
}

export function respondToAPIError(error: unknown, c: APIContext): Response {
  const appError = error instanceof HTTPException ? fromHTTPException(error) : toAppError(error);
  if (appError.status >= 500) {
    // Codes only; never the cause, which may hold personal data.
    logEvent({ level: 'error', code: appError.code, path: routePath(c) });
    logDebugCause(error);
  }
  return new Response(JSON.stringify(buildErrorBody(appError, c.var.requestRef)), { status: appError.status, headers: { 'content-type': 'application/json' } });
}

// A failed schema check names the first field at fault. A missing value is
// parameter_missing; anything else is parameter_invalid.
export function throwValidationError(error: ZodError, prefix: readonly (string | number)[] = []): never {
  const issue = error.issues[0];
  const path = [...prefix, ...(issue?.path ?? [])].map(String).join('.');
  const missing = issue?.code === 'invalid_type' && issue.message.endsWith('received undefined');
  throw createParamError(missing ? 'ERR_PARAMETER_MISSING' : 'ERR_INVALID_REQUEST', path === '' ? 'body' : path);
}
