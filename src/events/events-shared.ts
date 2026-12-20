// The nine public event types (api.md, Webhooks). Endpoints subscribe to
// any of them, or to every type with ["*"] (V3-5).
export const EVENT_TYPES = [
  'signature_request.created', 'signature_request.updated', 'signature_request.requires_action', 'signature_request.completed',
  'signature_request.canceled', 'signature_request.expired', 'original.disposed', 'balance.low', 'account.suspended',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

// The one dated API version (api.md, Versioning). Every event row is
// stamped with it, and a Paperful-Version header may name it; any other
// value is refused.
export const API_VERSION = '2027-01-15';
