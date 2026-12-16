import { z } from 'zod';
import { createAppError } from '@/errors/app-error';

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

// The edge cache (plan 0004). Workers expose caches.default, which the DOM
// CacheStorage type lacks; Node (tests) has no Cache API at all.
export type EdgeCache = {
  readonly match: (request: Request) => Promise<Response | undefined>;
  readonly put: (request: Request, response: Response) => Promise<void>;
};
