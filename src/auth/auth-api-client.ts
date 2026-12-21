// The auth pages' one fetch boundary, the fourth recorded rule 29 exception
// (like staff-api-client.ts). Same-origin calls to the auth Worker under
// /auth/api; every answer is parsed with the shared schema before the page
// sees it, and any failure becomes an error code.
import type { z } from 'zod';
import { AUTH_API_PATH, authConfigSchema, authErrorSchema, authStatusSchema, noContentSchema, signUpCompleteSchema, type AuthConfig } from '@/auth/auth-shared';

export type AuthCall<T> = { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'error'; readonly code: string };

async function readAnswer<T>(response: Response, schema: z.ZodType<T>): Promise<AuthCall<T>> {
  const body: unknown = await response.json().catch(() => null);
  const value = schema.safeParse(body);
  if (response.ok && value.success) return { kind: 'ok', value: value.data };
  const error = authErrorSchema.safeParse(body);
  return { kind: 'error', code: error.success ? error.data.error : 'ERR_INTERNAL' };
}

async function callAuth<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<AuthCall<T>> {
  try {
    const init: RequestInit = body === undefined
      ? { credentials: 'same-origin' }
      : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    return await readAnswer(await fetch(`${AUTH_API_PATH}${path}`, init), schema);
  } catch {
    return { kind: 'error', code: 'ERR_INTERNAL' };
  }
}

export const fetchAuthConfig = async (): Promise<AuthCall<AuthConfig>> => callAuth('/config', undefined, authConfigSchema);

export const requestSignUp = async (email: string, botToken: string | null) => callAuth('/sign-up', { email, botToken }, authStatusSchema);

export const completeSignUp = async (token: string, password: string) =>
  callAuth('/sign-up/complete', { token, password, acceptLegalDocuments: true }, signUpCompleteSchema);

export const signIn = async (email: string, password: string, botToken: string | null) => callAuth('/sign-in', { email, password, botToken }, authStatusSchema);

// A six-digit code from the app, or a recovery code.
export const passSecondFactor = async (code: string) =>
  callAuth('/second-factor', /^\d{6}$/u.test(code.trim()) ? { code: code.trim() } : { recoveryCode: code }, authStatusSchema);

export const requestPasswordReset = async (email: string, botToken: string | null) => callAuth('/password-reset', { email, botToken }, authStatusSchema);

export const completePasswordReset = async (token: string, password: string) => callAuth('/password-reset/complete', { token, password }, noContentSchema);

export const confirmEmailChange = async (token: string) => callAuth('/email/confirm', { token }, noContentSchema);
