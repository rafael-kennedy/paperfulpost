import type { requestLogsTable } from '@/request-logs/request-logs-schema';
import type { Rng } from '@/seed/create-rng';
import { generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type RequestLogRow = typeof requestLogsTable.$inferInsert;

const CALLS = [
  { method: 'POST', path: '/v1/signature_requests', status: 201 },
  { method: 'GET', path: '/v1/signature_requests', status: 200 },
  { method: 'GET', path: '/v1/events', status: 200 },
  { method: 'POST', path: '/v1/quotes', status: 200 },
  { method: 'POST', path: '/v1/signature_requests', status: 400 },
] as const;

// Path without its query string (R2-11).
export function generateRequestLog(overrides: Partial<RequestLogRow> & { readonly accountID: string; readonly apiKeyID: string }, rng: Rng): RequestLogRow {
  const call = rng.pick(CALLS);
  return {
    id: rng.uuid(),
    mode: 'test',
    method: call.method,
    path: call.path,
    status: call.status,
    requestRef: generateTypedID(rng, 'req'),
    createdAt: daysAfterSeed(-rng.integer(0, 6)),
    ...overrides,
  };
}
