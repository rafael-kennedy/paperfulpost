import type { Context, MiddlewareHandler } from 'hono';
import type { ValidationTargets } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { zValidator } from '@hono/zod-validator';
import type { ZodType } from 'zod';
import { computeHMAC } from '@/crypto/crypto-contract';
import type { AppEnvName } from '@/env/env-contract';
import { createAppError, toAppError } from '@/errors/app-error';
import type { ErrorCode } from '@/errors/errors-shared';
import { logDebugCause, logEvent } from '@/logging/logging-contract';

// Per-request framing and referrer: the signer page sets the
// frame origins of its request's mode, which are known only once the
// request is looked up, and the signer and file routes ask for no
// referrer, and the signer page may fetch its download from the files
// origin. The middleware below reads them after the
// handler ran.
declare module 'hono' {
  interface ContextVariableMap {
    frameAncestors?: readonly string[];
    noReferrer?: boolean;
    connectSources?: readonly string[];
  }
}

// An origin as stored: scheme, host and port, nothing else. Each
// is checked again here, at render, so no stored value can add a CSP
// directive or a wildcard to frame-ancestors.
function isSerializedOrigin(origin: string): boolean {
  if (!/^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/u.test(origin)) return false;
  try {
    return new URL(origin).origin === origin;
  } catch {
    return false;
  }
}

// The files Worker asks for no referrer on every route; the API sets it
// per route through the context variable. Only the auth Worker's own
// pages load Turnstile's script and frame.
// The docs site alone allows inline styles: its highlighted code carries
// its colors in style attributes, and it shows no account data.
type SecurityOptions = { readonly noReferrer?: boolean; readonly turnstile?: boolean; readonly inlineStyles?: boolean };

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

function buildContentSecurityPolicy(frameAncestors: readonly string[], connectSources: readonly string[], options: SecurityOptions): string {
  const turnstile = options.turnstile === true;
  const ancestors = frameAncestors.length === 0 ? "'none'" : frameAncestors.join(' ');
  return [
    "default-src 'self'",
    turnstile ? `script-src 'self' ${TURNSTILE_ORIGIN}` : "script-src 'self'",
    options.inlineStyles === true ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${["'self'", ...connectSources].join(' ')}`,
    turnstile ? `frame-src ${TURNSTILE_ORIGIN}` : "frame-src 'none'",
    `frame-ancestors ${ancestors}`,
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

// Framing is denied unless a route sets frameAncestors: only the
// signer route does, from the account's stored embed origins.
export function securityHeaders(options: SecurityOptions = {}): MiddlewareHandler {
  return async (c, next) => {
    await next();
    const frameAncestors = (c.get('frameAncestors') ?? []).filter(isSerializedOrigin);
    const connectSources = (c.get('connectSources') ?? []).filter(isSerializedOrigin);
    c.header('Content-Security-Policy', buildContentSecurityPolicy(frameAncestors, connectSources, options));
    c.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    c.header('X-Content-Type-Options', 'nosniff');
    // X-Frame-Options cannot list origins, so a framed route omits it and
    // relies on frame-ancestors.
    if (frameAncestors.length > 0) c.res.headers.delete('X-Frame-Options');
    else c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', (c.get('noReferrer') ?? options.noReferrer) === true ? 'no-referrer' : 'same-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (c.req.path.startsWith('/v1/') && !c.res.headers.has('Cache-Control')) {
      c.header('Cache-Control', 'no-store');
    }
  };
}

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// CSRF applies to the cookie-bearing routes (/signer/*, /auth/*, the
// staff host): SameSite=Strict cookies plus, for every state-changing
// request, the page's own Origin and a JSON body. /v1/* routes are
// bearer-key and take JSON or multipart, so they never call this.
export function checkCSRF(request: Request, allowedOrigin: string): void {
  if (!STATE_CHANGING.has(request.method)) return;
  const origin = request.headers.get('Origin');
  const contentType = (request.headers.get('Content-Type') ?? '').split(';')[0]?.trim() ?? '';
  if (origin !== allowedOrigin || contentType !== 'application/json') throw createAppError('ERR_CSRF_REJECTED');
}

// The dashboard session cookie. Locally the app origin is plain http, so
// the __Host- prefix and Secure are dropped only when APP_ENV is local.
const SESSION_COOKIE = '__Host-pfp_session';
const LOCAL_SESSION_COOKIE = 'pfp_session';
const SESSION_COOKIE_SECONDS = 7 * 24 * 60 * 60;

function readSessionCookieName(appEnv: AppEnvName): string {
  return appEnv === 'local' ? LOCAL_SESSION_COOKIE : SESSION_COOKIE;
}

export function readSessionToken(c: Context, appEnv: AppEnvName): string | null {
  const value = getCookie(c, readSessionCookieName(appEnv));
  return value === undefined || value.length === 0 ? null : value;
}

export function writeSessionToken(c: Context, appEnv: AppEnvName, token: string): void {
  setCookie(c, readSessionCookieName(appEnv), token, {
    httpOnly: true, secure: appEnv !== 'local', sameSite: 'Strict', path: '/', maxAge: SESSION_COOKIE_SECONDS,
  });
}

export function clearSessionToken(c: Context, appEnv: AppEnvName): void {
  deleteCookie(c, readSessionCookieName(appEnv), { path: '/', secure: appEnv !== 'local' });
}

// The session token is stored and matched only as this HMAC under
// SESSION_PEPPER, so a leaked row cannot be replayed as a cookie.
export async function computeSessionHMAC(pepper: string, token: string): Promise<string> {
  return computeHMAC(pepper, `session:${token}`);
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
