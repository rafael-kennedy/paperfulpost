// The dashboard's one door to the server (conventions rule 29): the calls
// under /dashboard/api/{mode} and /auth/api, on the app origin with the
// session cookie. Every answer is parsed with the schema the caller names
// before a screen sees it, and every failure is an error code. A call that
// finds no signed-in session sends the browser to the sign in page.
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { AUTH_API_PATH, AUTH_PAGE_PATH } from '@/auth/auth-shared';
import { rememberKeyApproval } from '@/web/after-sign-in-browser';

export type APICall<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'error'; readonly code: string; readonly param: string | null };

export const SIGN_IN_PAGE = `${AUTH_PAGE_PATH}/sign-in`;

// The dashboard API answers the public error shape; the auth Worker
// answers {error: 'ERR_...'}.
const errorSchema = z.object({ error: z.union([z.string(), z.object({ code: z.string(), param: z.string().nullish() })]) });
const SIGNED_OUT_CODES: readonly string[] = ['not_signed_in', 'ERR_NOT_SIGNED_IN'];
const UNREADABLE = { kind: 'error', code: 'internal_error', param: null } as const;

function readFailure(body: unknown): APICall<never> {
  const parsed = errorSchema.safeParse(body);
  if (!parsed.success) return UNREADABLE;
  const { error } = parsed.data;
  const failure = typeof error === 'string' ? { code: error, param: null } : { code: error.code, param: error.param ?? null };
  if (SIGNED_OUT_CODES.includes(failure.code)) {
    rememberKeyApproval();
    window.location.assign(SIGN_IN_PAGE);
  }
  return { kind: 'error', ...failure };
}

// The server's CSRF check wants a JSON content type on every POST, one
// with nothing to send included.
function buildRequest(body: unknown): RequestInit {
  if (body === undefined) return { credentials: 'same-origin' };
  return { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function send<T>(url: string, body: unknown, schema: z.ZodType<T>): Promise<APICall<T>> {
  try {
    const response = await fetch(url, buildRequest(body));
    // A 204 has no body and reads as null.
    const answer: unknown = await response.json().catch(() => null);
    if (!response.ok) return readFailure(answer);
    const parsed = schema.safeParse(answer);
    return parsed.success ? { kind: 'ok', value: parsed.data } : UNREADABLE;
  } catch {
    return UNREADABLE;
  }
}

type DashboardTarget = { readonly mode: Mode; readonly path: string };

function buildDashboardURL({ mode, path }: DashboardTarget): string {
  return `/dashboard/api/${mode}${path}`;
}

export const dashboardAPI = {
  get: async <T>(target: DashboardTarget, schema: z.ZodType<T>) => send(buildDashboardURL(target), undefined, schema),
  post: async <T>(target: DashboardTarget & { readonly body?: unknown }, schema: z.ZodType<T>) => send(buildDashboardURL(target), target.body ?? {}, schema),
};

export const authAPI = {
  get: async <T>(path: string, schema: z.ZodType<T>) => send(`${AUTH_API_PATH}${path}`, undefined, schema),
  post: async <T>(target: { readonly path: string; readonly body?: unknown }, schema: z.ZodType<T>) => send(`${AUTH_API_PATH}${target.path}`, target.body ?? {}, schema),
};
