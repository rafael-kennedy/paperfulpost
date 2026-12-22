// What each Lob letter event does to a request. Event names are Lob's
// letter event types (docs.lob.com, Webhooks). A request only moves
// forward, so a late or repeated event is recorded and changes nothing.
import type { RequestStatus } from '@/requests/requests-shared';

type MailStep =
  | { readonly status: 'awaiting_signer'; readonly statusDetail: 'in_mail' | 'delivered' }
  | { readonly status: 'requires_action'; readonly statusDetail: 'undeliverable' };

const IN_MAIL = { status: 'awaiting_signer', statusDetail: 'in_mail' } as const;
const DELIVERED = { status: 'awaiting_signer', statusDetail: 'delivered' } as const;
const UNDELIVERABLE = { status: 'requires_action', statusDetail: 'undeliverable' } as const;

// null: a tracking event that is recorded without moving the request.
// A type not listed is not about the letter's journey and is ignored.
const LOB_EVENTS: ReadonlyMap<string, MailStep | null> = new Map<string, MailStep | null>([
  ['letter.mailed', IN_MAIL],
  ['letter.in_transit', null],
  ['letter.in_local_area', null],
  ['letter.re-routed', null],
  ['letter.processed_for_delivery', DELIVERED],
  ['letter.delivered', DELIVERED],
  ['letter.returned_to_sender', UNDELIVERABLE],
]);

const RANKS = { printing: 0, in_mail: 1, delivered: 2, undeliverable: 3 } as const;

type Standing = { readonly status: RequestStatus; readonly statusDetail: string | null };

// How far along the outbound letter a request is; null when it has left the
// outbound leg (canceled, returned, completed), which no event reopens.
function readRank(standing: Standing): number | null {
  const { status, statusDetail } = standing;
  if (status === 'requires_action') return statusDetail === 'undeliverable' ? RANKS.undeliverable : null;
  if (status !== 'awaiting_signer') return null;
  if (statusDetail === 'printing' || statusDetail === 'in_mail' || statusDetail === 'delivered') return RANKS[statusDetail];
  return null;
}

export type LobEventAction =
  | { readonly kind: 'ignore' }
  // step is null when the event is custody and tracking only.
  | { readonly kind: 'record'; readonly step: MailStep | null };

export function readLobEvent(type: string, standing: Standing): LobEventAction {
  const target = LOB_EVENTS.get(type);
  if (target === undefined) return { kind: 'ignore' };
  const rank = readRank(standing);
  const forward = target !== null && rank !== null && RANKS[target.statusDetail] > rank;
  return { kind: 'record', step: forward ? target : null };
}
