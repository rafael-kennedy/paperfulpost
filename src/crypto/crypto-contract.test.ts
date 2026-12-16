// Plan 0002 Tests, Events and webhooks: our signer matches the Standard
// Webhooks reference libraries' published known-answer vectors
// (standard-webhooks/standard-webhooks, libraries/javascript/src/
// webhook.test.ts and libraries/python/tests/test_webhooks.py, fetched
// 2026-12-16), so any Standard Webhooks library verifies our deliveries.
import { describe, expect, it } from 'vitest';
import { signStandardWebhook } from '@/crypto/crypto-contract';

const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
const MESSAGE_ID = 'msg_p5jXN8AQM9LWM0D4loKWxJek';
const TIMESTAMP = 1614265330;

describe('Standard Webhooks signing', () => {
  it('matches the published vectors for a JSON body and for every byte value', async () => {
    const json = new TextEncoder().encode('{"test": 2432232314}');
    expect(await signStandardWebhook(SECRET, { id: MESSAGE_ID, timestamp: TIMESTAMP, body: json })).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
    // Not valid UTF-8: the body is signed as the bytes sent, never re-encoded.
    const binary = Uint8Array.from({ length: 256 }, (_, index) => index);
    expect(await signStandardWebhook(SECRET, { id: MESSAGE_ID, timestamp: TIMESTAMP, body: binary })).toBe('v1,sEcZ042G8Crqgxbybb3y0eDxQR3TcfYsk11I1XULhSI=');
  });
});
