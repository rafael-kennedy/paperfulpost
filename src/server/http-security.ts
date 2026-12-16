import type { Context, MiddlewareHandler } from 'hono';
import type { ValidationTargets } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { ZodType } from 'zod';
import { createAppError, toAppError } from '@/errors/app-error';
import type { ErrorCode } from '@/errors/errors-shared';
import { logDebugCause, logEvent } from '@/server/log-event';

// Per-request framing and referrer (unit 3): the signer page sets the
// frame origins of its request's mode, which are known only once the
// request is looked up, and the signer and file routes ask for no
// referrer, and the signer page may fetch its download from the files
// origin (verify-13, V13-6). The middleware below reads them after the
// handler ran.
declare module 'hono' {
  interface ContextVariableMap {
    frameAncestors?: readonly string[];
    noReferrer?: boolean;
    connectSources?: readonly string[];
  }
}

// An origin as stored (R2-12): scheme, host and port, nothing else. Each
// is checked again here, at render, so no stored value can add a CSP
// directive or a wildcard to frame-ancestors.
export function isSerializedOrigin(origin: string): boolean {
  if (!/^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/u.test(origin)) return false;
  try {
    return new URL(origin).origin === origin;
  } catch {
    return false;
  }
}

type SecurityOptions = {
  // Extra script and frame sources (none today; kept for a bot check or an
  // embedded payment frame if a later plan adds one).
  readonly extraScriptSources: readonly string[];
  // Per-route framing (R3-4). Absent means the default: nobody may frame the
  // route (`frame-ancestors 'none'` and `X-Frame-Options: DENY`). Only the
  // signer route passes origins, built from the account's stored embed origins.
  readonly frameAncestors?: readonly string[];
  // Signer and file routes send `Referrer-Policy: no-referrer` (plan 0006);
  // everything else keeps same-origin.
  readonly noReferrer?: boolean;
  // Origins the page may fetch from besides its own (the signer page's
  // files origin).
  readonly connectSources?: readonly string[];
};

export function buildContentSecurityPolicy(options: SecurityOptions): string {
  const scripts = ["'self'", ...options.extraScriptSources].join(' ');
  const frames = options.extraScriptSources.length > 0 ? options.extraScriptSources.join(' ') : "'none'";
  const allowed = (options.frameAncestors ?? []).filter(isSerializedOrigin);
  const ancestors = allowed.length === 0 ? "'none'" : allowed.join(' ');
  const connect = ["'self'", ...(options.connectSources ?? []).filter(isSerializedOrigin)].join(' ');
  return [
    "default-src 'self'",
    `script-src ${scripts}`,
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${connect}`,
    `frame-src ${frames}`,
    `frame-ancestors ${ancestors}`,
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

export function securityHeaders(options: SecurityOptions): MiddlewareHandler {
  return async (c, next) => {
    await next();
    const frameAncestors = (c.get('frameAncestors') ?? options.frameAncestors ?? []).filter(isSerializedOrigin);
    const framed = frameAncestors.length > 0;
    const connectSources = c.get('connectSources') ?? options.connectSources ?? [];
    c.header('Content-Security-Policy', buildContentSecurityPolicy({ ...options, frameAncestors, connectSources }));
    c.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    c.header('X-Content-Type-Options', 'nosniff');
    // X-Frame-Options cannot list origins, so a framed route omits it and
    // relies on frame-ancestors.
    if (framed) c.res.headers.delete('X-Frame-Options');
    else c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', (c.get('noReferrer') ?? options.noReferrer) === true ? 'no-referrer' : 'same-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (c.req.path.startsWith('/v1/') && !c.res.headers.has('Cache-Control')) {
      c.header('Cache-Control', 'no-store');
    }
  };
}

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// CSRF applies only to the cookie-bearing /signer/* routes: SameSite=Strict
// cookies plus, for every state-changing request, the signer Origin and a JSON
// body. /v1/* routes are bearer-key and take JSON or multipart, so they never
// call this.
export function checkCSRF(request: Request, signerOrigin: string): void {
  if (!STATE_CHANGING.has(request.method)) return;
  const origin = request.headers.get('Origin');
  const contentType = (request.headers.get('Content-Type') ?? '').split(';')[0]?.trim() ?? '';
  if (origin !== signerOrigin || contentType !== 'application/json') throw createAppError('ERR_CSRF_REJECTED');
}

export function respondToError(error: unknown, c: Context): Response {
  const appError = toAppError(error);
  if (appError.status >= 500) {
    // Codes only; never the cause, which may hold personal data.
    logEvent({ level: 'error', code: appError.code, path: c.req.path });
    logDebugCause(error);
  }
  return c.json({ error: appError.code satisfies ErrorCode }, appError.status as 400);
}

// Request validation with the app's error shape: a failed check is
// ERR_INVALID_REQUEST, never the schema library's message.
export function validateRequest<Target extends keyof ValidationTargets, Schema extends ZodType>(target: Target, schema: Schema) {
  return zValidator(target, schema, (result) => {
    if (!result.success) throw createAppError('ERR_INVALID_REQUEST');
  });
}
