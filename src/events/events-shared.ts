// The ten public event types (api.md, Webhooks, and
// signature_request.corrected for staff corrections). Endpoints subscribe
// to any of them, or to every type with ["*"].
import { z } from 'zod';

export const EVENT_TYPES = [
  'signature_request.created', 'signature_request.updated', 'signature_request.requires_action', 'signature_request.completed',
  'signature_request.canceled', 'signature_request.expired', 'original.disposed', 'balance.low', 'account.suspended',
  'signature_request.corrected',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

// The one dated API version (api.md, Versioning). Every event row is
// stamped with it, and a Paperful-Version header may name it; any other
// value is refused.
export const API_VERSION = '2027-01-15';

// An event as the dashboard reads it. data.object is the snapshot the
// webhook carried, or null once its request's data is deleted.
export const eventViewSchema = z.object({
  id: z.string(), type: z.string(), created: z.string(), data: z.object({ object: z.looseObject({ id: z.string().optional(), object: z.string().optional() }).nullable() }),
});
export type EventView = z.infer<typeof eventViewSchema>;
