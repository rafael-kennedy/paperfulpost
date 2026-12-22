// The Lob event table. Breaks when an event moves a request to the wrong
// place, or when a late or repeated one moves it backwards or reopens it.
import { describe, expect, it } from 'vitest';
import { readLobEvent } from '@/mail/read-lob-event';

type Standing = Parameters<typeof readLobEvent>[1];

const PRINTING: Standing = { status: 'awaiting_signer', statusDetail: 'printing' };
const DELIVERED: Standing = { status: 'awaiting_signer', statusDetail: 'delivered' };
const UNDELIVERABLE: Standing = { status: 'requires_action', statusDetail: 'undeliverable' };

function readStep(type: string, standing: Standing): string | null {
  const action = readLobEvent(type, standing);
  return action.kind === 'record' ? (action.step?.statusDetail ?? null) : 'ignored';
}

describe('Lob letter events', () => {
  it('moves a request forward as the table says', () => {
    expect([
      'letter.mailed', 'letter.in_transit', 'letter.in_local_area', 'letter.re-routed', 'letter.processed_for_delivery', 'letter.delivered',
      'letter.returned_to_sender', 'letter.created',
    ].map((type) => readStep(type, PRINTING))).toEqual(['in_mail', null, null, null, 'delivered', 'delivered', 'undeliverable', 'ignored']);
  });

  it('records but never moves backwards or out of a finished leg', () => {
    expect(readStep('letter.mailed', DELIVERED)).toBeNull();
    expect(readStep('letter.delivered', UNDELIVERABLE)).toBeNull();
    expect(readStep('letter.returned_to_sender', DELIVERED)).toBe('undeliverable');
    expect(readStep('letter.returned_to_sender', { status: 'canceled', statusDetail: 'by_caller' })).toBeNull();
    expect(readStep('letter.mailed', { status: 'processing', statusDetail: 'received' })).toBeNull();
  });
});
