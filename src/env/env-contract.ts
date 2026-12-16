import { z } from 'zod';
import { createAppError } from '@/errors/app-error';

export const APP_ENV_NAMES = ['local', 'test', 'production'] as const;
export type AppEnvName = (typeof APP_ENV_NAMES)[number];

// Fails closed: no default. Only .dev.vars sets local.
export function readAppEnvName(raw: unknown): AppEnvName {
  const parsed = z.enum(APP_ENV_NAMES).safeParse(raw);
  if (!parsed.success) throw createAppError('ERR_CONFIG_INVALID');
  return parsed.data;
}

export function readRequiredURL(raw: unknown): string {
  const parsed = z.url().safeParse(raw);
  if (!parsed.success) throw createAppError('ERR_CONFIG_INVALID');
  return parsed.data.replace(/\/$/u, '');
}

export function readRequiredSecret(raw: unknown): string {
  const parsed = z.string().min(16).safeParse(raw);
  if (!parsed.success) throw createAppError('ERR_CONFIG_INVALID');
  return parsed.data;
}

// Worker env objects: bindings and strings. Read only through these helpers,
// the one boundary for env access (rule 17).
export type WorkerEnv = Readonly<Record<string, unknown>>;

export function readWorkerEnv(raw: unknown): WorkerEnv {
  const parsed = z.record(z.string(), z.unknown()).safeParse(raw);
  if (!parsed.success) throw createAppError('ERR_CONFIG_INVALID');
  return parsed.data;
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the binding type it expects
export function readBinding<T>(env: WorkerEnv, name: string, isShape: (value: object) => boolean): T {
  const value = env[name];
  if (typeof value !== 'object' || value === null || !isShape(value)) throw createAppError('ERR_CONFIG_INVALID');
  // Checked by isShape above; a binding's full type cannot be validated.
  return value as T;
}

export function hasMethods(...names: string[]): (value: object) => boolean {
  // Binding methods live on the prototype, so a schema cannot see them.
  return (value) => names.every((name) => name in value && typeof (value as Record<string, unknown>)[name] === 'function');
}

// A Hyperdrive binding's connection string (a local Postgres URL in dev).
export function readHyperdriveURL(env: WorkerEnv, name: string): string {
  const parsed = z.object({ connectionString: z.string().min(1) }).safeParse(env[name]);
  if (!parsed.success) throw createAppError('ERR_CONFIG_INVALID');
  return parsed.data.connectionString;
}

// The edge cache (plan 0004). Workers expose caches.default, which the DOM
// CacheStorage type lacks; Node (tests) has no Cache API at all.
export type EdgeCache = {
  readonly match: (request: Request) => Promise<Response | undefined>;
  readonly put: (request: Request, response: Response) => Promise<void>;
};
