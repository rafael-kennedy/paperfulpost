// The dashboard page's side of the dashboard API: an account whose user
// is signed in (a session row holding the HMAC of a fresh token, as the
// auth Worker writes one), and calls with the session cookie, the app
// Origin and JSON.
import { accountSessionsTable, accountUsersTable } from '@/auth/auth-schema';
import { generateAccountSession } from '@/auth/generate-account-session';
import { generateAccountUser, generateAccountUserWithMFA } from '@/auth/generate-account-user';
import { HOUR } from '@/clock/clock-contract';
import { generateRandomToken } from '@/crypto/crypto-contract';
import { computeSessionHMAC } from '@/http/http-contract';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, type ScenarioContext, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { TEST_API_SECRETS, TEST_ORIGINS, type TestApp } from '@/test-utils/setup-app';
import type { APIResponse } from '@/test-utils/test-client';

export type DashboardCall = { readonly json?: unknown; readonly origin?: string | null; readonly token?: string | null; readonly bearer?: string };

export async function callDashboard(app: TestApp, request: { readonly method: string; readonly path: string }, options: DashboardCall): Promise<APIResponse> {
  const { method, path } = request;
  const headers = new Headers({ 'cf-connecting-ip': '198.51.100.20' });
  const origin = options.origin === undefined ? TEST_ORIGINS.app : options.origin;
  if (origin !== null) headers.set('origin', origin);
  if (options.token !== undefined && options.token !== null) headers.set('cookie', `__Host-pfp_session=${options.token}`);
  if (options.bearer !== undefined) headers.set('authorization', `Bearer ${options.bearer}`);
  if (method !== 'GET') headers.set('content-type', 'application/json');
  const response = await app.api.request(`${TEST_ORIGINS.app}/dashboard/api${path}`, {
    method, headers, body: method === 'GET' ? null : JSON.stringify(options.json ?? {}),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: (text === '' ? {} : JSON.parse(text)) as Record<string, unknown> };
}

export type SignedInAccount = { readonly account: SeededAccount; readonly userID: string; readonly token: string };

export async function seedSignedInAccount(
  app: TestApp,
  context: ScenarioContext,
  options: { readonly mfa?: boolean; readonly mfaVerified?: boolean; readonly steppedUp?: boolean } = {},
): Promise<SignedInAccount> {
  const account = await seedAccount(context);
  const user = (options.mfa === true ? generateAccountUserWithMFA : generateAccountUser)({ accountID: account.accountID }, context.rng);
  await insertGeneratedRow(app.sql, accountUsersTable, user);
  const token = generateRandomToken();
  const now = app.clock.now();
  await insertGeneratedRow(app.sql, accountSessionsTable, generateAccountSession({
    userID: user.id, accountID: account.accountID, tokenHMAC: await computeSessionHMAC(TEST_API_SECRETS.sessionPepper, token),
    createdAt: now, expiresAt: new Date(now.getTime() + 7 * 24 * HOUR), idleExpiresAt: new Date(now.getTime() + HOUR),
    mfaVerifiedAt: options.mfaVerified === true ? now : null, stepUpAt: options.steppedUp === true ? now : null,
  }, context.rng));
  return { account, userID: user.id, token };
}
