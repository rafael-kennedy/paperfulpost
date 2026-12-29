// Breakage alarms for the nightly IV-MTR pull, with USPS answered by a
// mocked fetch: a pull outside its hour or with nothing open, an inferred
// event moving a request, scans kept twice, a chain of nights that stops
// while a piece can still arrive, or a refused sign-in tried over and over.
import { describe, expect, it } from 'vitest';
import { runImbPull } from '@/deadlines/run-imb-pull';
import { createIVMTRClient } from '@/postal/postal-contract';
import { seedAccount, seedAPIKey, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';
import { createRequestThroughAPI } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

const AUTHENTICATE_URL = 'https://services.usps.com/oauth/authenticate';
const PIECE_URL = 'https://iv.usps.com/ivws_api/informedvisapi/api/mt/get/piece/imb/';
// The test clock starts at 2026-01-05T15:00Z.
const FIRST_NIGHT = new Date('2026-01-06T08:00:00Z');
const SECOND_NIGHT = new Date('2026-01-07T08:00:00Z');

async function arrange(seed: number): Promise<TestClient> {
  await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
  app.imb.settings = { mailerID: '123456', serviceTypeID: '040', routingCode: '40403' };
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  const liveKey = await seedAPIKey(context, account, 'live');
  await seedLiveReadiness(context, account, { topUpCents: 10_000 });
  return createTestClient(app, liveKey.raw);
}

async function createWithBarcode(client: TestClient): Promise<{ id: string; digits: string }> {
  const id = await createRequestThroughAPI(client);
  const [row] = await app.sql<{ imb_digits: string }>('select imb_digits from requests where id = $1', [id]);
  return { id, digits: row?.imb_digits ?? '' };
}

function answerUSPS(digits: string, scans: readonly Readonly<Record<string, string>>[]): void {
  app.fetcher.handlers.set(AUTHENTICATE_URL, () => Response.json({ token_type: 'Bearer', access_token: 'synthetic-token' }));
  app.fetcher.handlers.set(`${PIECE_URL}${digits}`, () => Response.json({ message: null, data: { imb: digits, scans } }));
}

const scan = (handlingEventType: string, time: string) => (
  { scan_date_time: time, scan_event_code: '918', scan_facility_zip: '40511', handling_event_type: handlingEventType }
);

async function pull() {
  const ivmtr = createIVMTRClient({ username: 'synthetic', password: 'synthetic' }, app.fetcher.fetch);
  return runImbPull({ ...app.deadlinePass.deps, ivmtr });
}

async function readState(id: string) {
  const [request] = await app.sql<{ status_detail: string }>('select status_detail from requests where id = $1', [id]);
  const events = await app.sql<{ kind: string; facility_zip: string }>('select kind, facility_zip from postal_events where request_id = $1 order by occurred_at', [id]);
  const updates = await app.sql('select 1 from events where request_id = $1 and type = $2', [id, 'signature_request.updated']);
  return { detail: request?.status_detail, events: events.map((event) => event.kind), updates: updates.length };
}

function imbMarkers(): string[] {
  return [...app.deadlines.values.keys()].filter((key) => key.startsWith('due:imb:'));
}

describe('the nightly IV-MTR pull', () => {
  it('waits for the night, then moves a request on its first machine read, once', async () => {
    const { id, digits } = await createWithBarcode(await arrange(9401));
    expect(imbMarkers()).toEqual(['due:imb:2026-01-06T08']);
    const inferred = scan('Assumed Logical', '2026-01-05T17:00:00');
    answerUSPS(digits, [inferred]);
    expect(await pull()).toBeNull();
    app.clock.set(FIRST_NIGHT);
    expect(await pull()).toEqual({ asked: 1, failed: 0 });
    expect(await readState(id)).toEqual({ detail: 'delivered', events: ['logical'], updates: 0 });
    expect(imbMarkers()).toEqual(['due:imb:2026-01-07T08']);

    answerUSPS(digits, [inferred, scan('A', '2026-01-06T11:44:32')]);
    app.clock.set(SECOND_NIGHT);
    await pull();
    expect(await readState(id)).toEqual({ detail: 'return_in_mail', events: ['logical', 'physical'], updates: 1 });
    app.clock.set(new Date('2026-01-08T08:00:00Z'));
    await pull();
    expect(await readState(id)).toEqual({ detail: 'return_in_mail', events: ['logical', 'physical'], updates: 1 });
  });

  it('stops waking once no barcode can still be scanned', async () => {
    const client = await arrange(9402);
    const { id } = await createWithBarcode(client);
    expect((await client.post(`/v1/signature_requests/${id}/cancel`)).status).toBe(200);
    app.clock.set(FIRST_NIGHT);
    expect(await pull()).toEqual({ asked: 0, failed: 0 });
    expect(imbMarkers()).toEqual([]);
    expect(app.fetcher.requests.filter((request) => request.url === AUTHENTICATE_URL)).toEqual([]);
  });

  it('tries a refused sign-in once a night and says so', async () => {
    const client = await arrange(9403);
    await createWithBarcode(client);
    await createWithBarcode(client);
    app.fetcher.handlers.set(AUTHENTICATE_URL, () => new Response('denied', { status: 401 }));
    app.clock.set(FIRST_NIGHT);
    expect(await pull()).toEqual({ asked: 2, failed: 2 });
    app.clock.set(new Date('2026-01-06T09:00:00Z'));
    expect(await pull()).toBeNull();
    expect(app.fetcher.requests.filter((request) => request.url === AUTHENTICATE_URL)).toHaveLength(1);
    expect(app.operatorAlerts).toContain('ALERT_IMB_PULL_FAILED');
    expect(imbMarkers()).toEqual(['due:imb:2026-01-07T08']);
  });
});
