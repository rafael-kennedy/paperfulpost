import { createAppError } from '@/errors/app-error';
import { hasMethods, readBinding, type WorkerEnv } from '@/env/env-contract';

// Shapes the Workers Rate Limiting binding supports: 10 or 60 second
// periods only (B2). Longer windows live in Postgres usage_counters.
export type RateLimitPeriod = 10 | 60;

export type RateLimitRule = { readonly name: RateLimitName; readonly limit: number; readonly period: RateLimitPeriod };

// Empty until unit 2 adds paperfulpost's limit keys; OnlyHuman's keys are not
// copied. Until then a name is any RL_ constant (rule 9); unit 2 narrows this
// to the closed union of the keys it adds.
export type RateLimitName = `RL_${string}`;

export const RATE_LIMIT_RULES: Readonly<Record<RateLimitName, RateLimitRule>> = {};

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
    reset: () => windows.clear(),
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

export type RateLimitBinding = { limit: (options: { key: string }) => Promise<{ success: boolean }> };

// Production: one binding per rule, configured with the same limit and
// period in the Wrangler config.
export function createBindingRateLimiter(bindings: Readonly<Partial<Record<RateLimitName, RateLimitBinding>>>): RateLimiter {
  return {
    check: async (rule, key) => {
      const binding = bindings[rule.name];
      if (binding === undefined) throw createAppError('ERR_CONFIG_INVALID');
      return (await binding.limit({ key })).success;
    },
  };
}

// Worker entries: one binding per rule the Worker enforces, named after it.
export function readRateLimitBindings(env: WorkerEnv, names: readonly RateLimitName[]): RateLimiter {
  const bindings: Partial<Record<RateLimitName, RateLimitBinding>> = {};
  for (const name of names) bindings[name] = readBinding<RateLimitBinding>(env, name, hasMethods('limit'));
  return createBindingRateLimiter(bindings);
}
