// The nine public event types (api.md, Webhooks). Endpoints subscribe to
// any of them; an empty list means all.
export const EVENT_TYPES = [
  'signature_request.created', 'signature_request.updated', 'signature_request.requires_action', 'signature_request.completed',
  'signature_request.canceled', 'signature_request.expired', 'original.disposed', 'balance.low', 'account.suspended',
] as const;
