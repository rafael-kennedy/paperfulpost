// Multipart field names become nested objects. Names that reach an
// object's prototype must be refused, or one account's upload sets option
// defaults for every later request in the isolate, from any account (V3-1).
import { afterEach, describe, expect, it } from 'vitest';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode } from '@/test-utils/test-client';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';

const app = useTestApp();

const POLLUTING_NAMES = [
  '__proto__[polluted]',
  'signer[__proto__][webhook_endpoint]',
  'constructor[prototype][polluted]',
  'signer[constructor][prototype][delivery]',
  'metadata[prototype]',
];

function readPolluted(): unknown {
  const probe: Record<string, unknown> = {};
  return probe['polluted'] ?? probe['webhook_endpoint'] ?? probe['delivery'];
}

// A failure here must not poison the rest of the worker's test files.
afterEach(() => {
  const prototype = Object.prototype as Record<string, unknown>;
  delete prototype['polluted'];
  delete prototype['webhook_endpoint'];
  delete prototype['delivery'];
});

describe('multipart field names', () => {
  it('refuses prototype paths with 400 and leaves other accounts\' creates untouched', async () => {
    const context = startScenario(app, 71);
    await seedPriceList(context);
    const attacker = createTestClient(app, (await seedAccount(context)).testKey.raw);
    const victim = createTestClient(app, (await seedAccount(context)).testKey.raw);
    const pdf = makePlainPDF(1);

    const outcomes: unknown[] = [];
    for (const route of ['/v1/quotes', '/v1/signature_requests', '/v1/files']) {
      for (const name of POLLUTING_NAMES) {
        const form = new FormData();
        form.set('file', pdfBlob(pdf));
        form.set('signer[name]', 'Test Signer');
        form.set(name, name.includes('webhook_endpoint') ? 'we_attacker00000000' : 'certified_mail');
        const response = await attacker.post(route, { form });
        outcomes.push([route, name, response.status, errorCode(response)]);
      }
    }

    // The isolate-wide damage first, so the test names it when it fails.
    expect(readPolluted()).toBeUndefined();
    const quoted = await victim.post('/v1/quotes', { json: { page_count: 2, signer: { name: 'Test Signer' }, metadata: { ref: 'q-1' } } });
    expect(quoted.status, JSON.stringify(quoted.body)).toBe(200);
    expect(quoted.body['metadata']).toEqual({ ref: 'q-1' });
    expect(quoted.body['delivery'] ?? 'link').toBe('link');
    expect(outcomes.every((outcome) => Array.isArray(outcome) && outcome[2] === 400 && outcome[3] === 'parameter_invalid'), JSON.stringify(outcomes)).toBe(true);
    expect((await victim.get('/v1/signature_requests?metadata[__proto__]=x')).status).toBe(400);
  });
});
