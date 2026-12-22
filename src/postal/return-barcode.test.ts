// Breakage alarms for which requests get an Intelligent Mail barcode: a
// test letter or a deploy without a Mailer ID printing one, two requests
// sharing a serial, or the stored digits not being the printed ones.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedAPIKey, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';
import { createRequestThroughAPI } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

const SETTINGS = { mailerID: '123456', serviceTypeID: '040', routingCode: '40403' };

async function arrange(seed: number): Promise<{ test: TestClient; live: TestClient }> {
  await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  const liveKey = await seedAPIKey(context, account, 'live');
  await seedLiveReadiness(context, account, { topUpCents: 10_000 });
  return { test: createTestClient(app, account.testKey.raw), live: createTestClient(app, liveKey.raw) };
}

async function readDigits(requestID: string): Promise<string | null | undefined> {
  return (await app.sql<{ imb_digits: string | null }>('select imb_digits from requests where id = $1', [requestID]))[0]?.imb_digits;
}

describe('the return barcode of a new request', () => {
  it('gives each live request its own serial, and a test request or a deploy without a Mailer ID none', async () => {
    const { test, live } = await arrange(9301);
    expect(await readDigits(await createRequestThroughAPI(live))).toBeNull();
    app.imb.settings = SETTINGS;
    expect(await readDigits(await createRequestThroughAPI(test))).toBeNull();
    const first = await readDigits(await createRequestThroughAPI(live));
    const second = await readDigits(await createRequestThroughAPI(live));
    // Barcode ID, service type, Mailer ID, 9-digit serial, routing ZIP.
    expect(first).toMatch(/^00040123456\d{9}40403$/u);
    expect(second).toMatch(/^00040123456\d{9}40403$/u);
    expect(second).not.toBe(first);
  });
});
