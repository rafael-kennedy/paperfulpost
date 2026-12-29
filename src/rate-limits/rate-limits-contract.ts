import { createAppError } from '@/errors/app-error';
import { hasMethods, readBinding, type WorkerEnv } from '@/env/env-contract';

// Shapes the Workers Rate Limiting binding supports: 10 or 60 second
// periods only. The test-mode daily create cap is counted in Postgres.
type RateLimitPeriod = 10 | 60;

// Every /v1 call by connection before the key
// is checked, then by API key, and the polling routes by account (api.md:
// 10 requests a second per account).
export const RL_API_CONNECTION = 'RL_API_CONNECTION';
export const RL_API_KEY = 'RL_API_KEY';
export const RL_API_POLLING = 'RL_API_POLLING';
// The unauthenticated signer and files routes, by
// connection, so guessing or hammering costs the guesser. A signer page
// visit is about six calls.
export const RL_SIGNER_CONNECTION = 'RL_SIGNER_CONNECTION';
export const RL_FILES_CONNECTION = 'RL_FILES_CONNECTION';
// The marketing site's page requests, by connection (assets
// bypass the site Worker, so a page view is one request).
export const RL_SITE_CONNECTION = 'RL_SITE_CONNECTION';
// Every staff host request by connection, before the Access JWT is checked.
export const RL_STAFF_CONNECTION = 'RL_STAFF_CONNECTION';
// The auth Worker: sign up, sign in (also every step-up password) and
// reset by connection, sign in by email and source network, emailed links
// by connection, and auth email sends by connection.
export const RL_SIGN_UP_IP = 'RL_SIGN_UP_IP';
export const RL_SIGN_IN_IP = 'RL_SIGN_IN_IP';
export const RL_SIGN_IN_EMAIL = 'RL_SIGN_IN_EMAIL';
export const RL_RESET_IP = 'RL_RESET_IP';
export const RL_EMAIL_LINK = 'RL_EMAIL_LINK';
export const RL_AUTH_EMAIL_IP = 'RL_AUTH_EMAIL_IP';
// Every dashboard API call by session, after the connection limit.
export const RL_DASHBOARD_SESSION = 'RL_DASHBOARD_SESSION';
// The Stripe (and later Lob) webhooks by connection, before the signature
// is checked.
export const RL_PROVIDER_WEBHOOK = 'RL_PROVIDER_WEBHOOK';

export type RateLimitName = typeof RL_API_CONNECTION | typeof RL_API_KEY | typeof RL_API_POLLING | typeof RL_SIGNER_CONNECTION | typeof RL_FILES_CONNECTION
  | typeof RL_STAFF_CONNECTION | typeof RL_SIGN_UP_IP | typeof RL_SIGN_IN_IP | typeof RL_SIGN_IN_EMAIL | typeof RL_RESET_IP | typeof RL_EMAIL_LINK
  | typeof RL_AUTH_EMAIL_IP | typeof RL_DASHBOARD_SESSION | typeof RL_PROVIDER_WEBHOOK | typeof RL_SITE_CONNECTION;

export type RateLimitRule = { readonly name: RateLimitName; readonly limit: number; readonly period: RateLimitPeriod };

// workers/api/wrangler.jsonc (workers/files/ for RL_FILES_CONNECTION,
// workers/staff/ for RL_STAFF_CONNECTION, workers/site/ for RL_SITE_CONNECTION, workers/auth/ for the RL_SIGN_*,
// RL_RESET_IP, RL_EMAIL_LINK and RL_AUTH_EMAIL_IP rules) configures one binding per rule
// with the same limit and period; worker-config.test.ts checks they agree.
export const RATE_LIMIT_RULES: Readonly<Record<RateLimitName, RateLimitRule>> = {
  RL_API_CONNECTION: { name: RL_API_CONNECTION, limit: 600, period: 60 },
  RL_API_KEY: { name: RL_API_KEY, limit: 250, period: 10 },
  RL_API_POLLING: { name: RL_API_POLLING, limit: 100, period: 10 },
  RL_SIGNER_CONNECTION: { name: RL_SIGNER_CONNECTION, limit: 120, period: 60 },
  RL_DASHBOARD_SESSION: { name: RL_DASHBOARD_SESSION, limit: 250, period: 10 },
  RL_PROVIDER_WEBHOOK: { name: RL_PROVIDER_WEBHOOK, limit: 600, period: 60 },
  RL_FILES_CONNECTION: { name: RL_FILES_CONNECTION, limit: 60, period: 60 },
  RL_SITE_CONNECTION: { name: RL_SITE_CONNECTION, limit: 600, period: 60 },
  RL_STAFF_CONNECTION: { name: RL_STAFF_CONNECTION, limit: 120, period: 60 },
  RL_SIGN_UP_IP: { name: RL_SIGN_UP_IP, limit: 2, period: 60 },
  RL_SIGN_IN_IP: { name: RL_SIGN_IN_IP, limit: 5, period: 60 },
  RL_SIGN_IN_EMAIL: { name: RL_SIGN_IN_EMAIL, limit: 5, period: 60 },
  RL_RESET_IP: { name: RL_RESET_IP, limit: 2, period: 60 },
  RL_EMAIL_LINK: { name: RL_EMAIL_LINK, limit: 5, period: 60 },
  RL_AUTH_EMAIL_IP: { name: RL_AUTH_EMAIL_IP, limit: 5, period: 60 },
};

export type RateLimiter = {
  // True when allowed.
  readonly check: (rule: RateLimitRule, key: string) => Promise<boolean>;
};

export async function enforceRateLimit(limiter: RateLimiter, rule: RateLimitRule, key: string): Promise<void> {
  if (!(await limiter.check(rule, key))) throw createAppError('ERR_RATE_LIMITED');
}

export function createMemoryRateLimiter(now: () => Date): RateLimiter & { readonly reset: () => void } {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    reset: () => {
      windows.clear();
    },
    check: async (rule, key) => {
      const periodMs = rule.period * 1000;
      const start = Math.floor(now().getTime() / periodMs) * periodMs;
      const id = `${rule.name}:${key}`;
      const current = windows.get(id);
      const next = current === undefined || current.start !== start ? { start, count: 0 } : current;
      next.count += 1;
      windows.set(id, next);
      return next.count <= rule.limit;
    },
  };
}

type RateLimitBinding = { limit: (options: { key: string }) => Promise<{ success: boolean }> };

// Worker entries: one binding per rule, named after it.
export function readRateLimitBindings(env: WorkerEnv, names: readonly RateLimitName[]): RateLimiter {
  const bindings: Partial<Record<RateLimitName, RateLimitBinding>> = {};
  for (const name of names) bindings[name] = readBinding<RateLimitBinding>(env, name, hasMethods('limit'));
  return {
    check: async (rule, key) => {
      const binding = bindings[rule.name];
      if (binding === undefined) throw createAppError('ERR_CONFIG_INVALID');
      return (await binding.limit({ key })).success;
    },
  };
}
