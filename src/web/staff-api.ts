// The staff console's one door to the server (conventions rule 29): the
// JSON calls under /staff-api on the staff host, and the bytes of a
// document view from the files origin. Same-origin POSTs carry a JSON
// content type, which the staff Worker's checkCSRF requires; every answer
// is parsed with the schema the call names before a screen sees it, and
// every failure is an error code.
import { z } from 'zod';
import { STAFF_API_PATH, staffErrorSchema } from '@/staff/staff-shared';

export type StaffAnswer<T> = { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'error'; readonly code: string };

const UNREADABLE = { kind: 'error', code: 'ERR_INTERNAL' } as const;

async function send<T>(path: string, init: RequestInit, schema: z.ZodType<T>): Promise<StaffAnswer<T>> {
  try {
    const response = await fetch(`${STAFF_API_PATH}${path}`, { credentials: 'same-origin', ...init });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) {
      const parsed = schema.safeParse(body);
      return parsed.success ? { kind: 'ok', value: parsed.data } : UNREADABLE;
    }
    const error = staffErrorSchema.safeParse(body);
    return error.success ? { kind: 'error', code: error.data.error } : UNREADABLE;
  } catch {
    return UNREADABLE;
  }
}

export const staffAPI = {
  get: async <T>(path: string, schema: z.ZodType<T>) => send(path, {}, schema),
  post: async <T>(target: { readonly path: string; readonly body?: unknown }, schema: z.ZodType<T>) =>
    send(target.path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(target.body ?? {}) }, schema),
  // A short-lived link on the files origin, which takes no cookie.
  download: async (url: string): Promise<StaffAnswer<ArrayBuffer>> => {
    try {
      const response = await fetch(url, { credentials: 'omit' });
      return response.ok ? { kind: 'ok', value: await response.arrayBuffer() } : UNREADABLE;
    } catch {
      return UNREADABLE;
    }
  },
};
