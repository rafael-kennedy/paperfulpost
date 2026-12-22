// POST /webhooks/lob/{mode} with events signed as Lob signs them. Breaks
// when a forged, replayed or stale event moves a request, when an event
// moves one backward, or when tracking events are kept twice.
import { describe, expect, it } from 'vitest';
import { MINUTE } from '@/clock/clock-contract';
import { signLobPayload } from '@/mail/mail-contract';
import { seedAccount, seedAPIKey, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { startScenario } from '@/test-utils/scenario';
import { TEST_LOB_WEBHOOK_SECRETS, useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';

const app = useTestApp();

const LETTER_ID = 'ltr_synthetic';

// A live mailed request whose letter Lob accepted.
async function arrangeAccepted(seed: number): Promise<{ client: TestClient; id: string }> {
  await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  const liveKey = await seedAPIKey(context, account, 'live');
  await seedLiveReadiness(context, account, { topUpCents: 10_000 });
  app.fetcher.handlers.set('https://api.lob.com/v1/us_verifications', () => Response.json({ deliverability: 'deliverable' }));
  app.fetcher.handlers.set('https://api.lob.com/v1/letters', () => Response.json({ id: LETTER_ID }));
  const client = createTestClient(app, liveKey.raw);
  const form = new FormData();
  form.set('file', pdfBlob(makePlainPDF(1)));
  for (const [key, value] of Object.entries({
    delivery: 'mail', 'signer[name]': 'Test Signer', 'signer[address][line1]': '1 Synthetic Way',
    'signer[address][city]': 'Testville', 'signer[address][state]': 'KY', 'signer[address][postal_code]': '40403',
  })) form.set(key, value);
  const id = String((await client.post('/v1/signature_requests', { form })).body['id']);
  await app.tasks.drain();
  return { client, id };
}

type Sent = { readonly eventID: string; readonly type: string; readonly requestID: string; readonly signedAt?: Date; readonly secret?: string };

async function sendEvent(sent: Sent): Promise<number> {
  const payload = JSON.stringify({
    id: sent.eventID, object: 'event', event_type: { id: sent.type, resource: 'letters' }, reference_id: LETTER_ID,
    date_created: app.clock.now().toISOString(), body: { id: LETTER_ID, object: 'letter', metadata: { request_id: sent.requestID } },
  });
  const timestamp = String((sent.signedAt ?? app.clock.now()).getTime());
  const signature = await signLobPayload(sent.secret ?? TEST_LOB_WEBHOOK_SECRETS.live, payload, timestamp);
  const response = await app.api.request('https://app.paperfulpost.test/webhooks/lob/live', {
    method: 'POST', body: payload, headers: { 'content-type': 'application/json', 'lob-signature': signature, 'lob-signature-timestamp': timestamp },
  });
  return response.status;
}

async function readStanding(id: string): Promise<string> {
  const [row] = await app.sql<{ status: string; status_detail: string }>('select status, status_detail from requests where id = $1', [id]);
  return `${row?.status ?? ''}/${row?.status_detail ?? ''}`;
}

describe('Lob webhooks', () => {
  it('refuses a bad signature, another mode\'s secret and a stale timestamp, changing nothing', async () => {
    const { id } = await arrangeAccepted(7901);
    expect(await sendEvent({ eventID: 'evt_forged', type: 'letter.mailed', requestID: id, secret: 'lob_whsec_forged_0000000000000000' })).toBe(400);
    expect(app.operatorAlerts).toEqual(['ALERT_LOB_SIGNATURE_FAILED']);
    expect(await sendEvent({ eventID: 'evt_other_mode', type: 'letter.mailed', requestID: id, secret: TEST_LOB_WEBHOOK_SECRETS.test })).toBe(400);
    expect(await sendEvent({ eventID: 'evt_stale', type: 'letter.mailed', requestID: id, signedAt: new Date(app.clock.now().getTime() - 6 * MINUTE) })).toBe(400);
    expect(await readStanding(id)).toBe('awaiting_signer/printing');
    expect(await app.sql('select count(*)::int as n from provider_events')).toEqual([{ n: 0 }]);
  });

  it('moves the request forward only, once per event, and lists the letter\'s journey in tracking.outbound', async () => {
    const { client, id } = await arrangeAccepted(7902);
    const steps: [string, string, string][] = [
      ['evt_1', 'letter.mailed', 'awaiting_signer/in_mail'],
      ['evt_1', 'letter.mailed', 'awaiting_signer/in_mail'],
      ['evt_2', 'letter.in_transit', 'awaiting_signer/in_mail'],
      ['evt_3', 'letter.processed_for_delivery', 'awaiting_signer/delivered'],
      ['evt_4', 'letter.mailed', 'awaiting_signer/delivered'],
      ['evt_5', 'letter.returned_to_sender', 'requires_action/undeliverable'],
    ];
    for (const [eventID, type, expected] of steps) {
      expect(await sendEvent({ eventID, type, requestID: id })).toBe(200);
      expect(await readStanding(id), `${eventID} ${type}`).toBe(expected);
    }
    const tracking = (await client.get(`/v1/signature_requests/${id}`)).body['tracking'];
    expect(tracking).toEqual({ outbound: { carrier: 'usps', events: ['mailed', 'in_transit', 'processed_for_delivery', 'mailed', 'returned_to_sender']
      .map((type) => ({ type, occurred: app.clock.now().toISOString() })) } });
    const custody = await app.sql<{ type: string; actor: string }>(`select type, actor from custody_events where request_id = $1 and type <> 'request.created' order by seq`, [id]);
    expect(custody.map((row) => `${row.type} ${row.actor}`)).toEqual([
      'letter.accepted provider:lob', 'status.changed provider:lob', 'letter.tracking provider:lob', 'status.changed provider:lob',
      'letter.tracking provider:lob', 'status.changed provider:lob',
    ]);
  });
});
