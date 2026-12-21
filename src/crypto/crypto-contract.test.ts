// Our signer matches the Standard
// Webhooks reference libraries' published known-answer vectors
// (standard-webhooks/standard-webhooks, libraries/javascript/src/
// webhook.test.ts and libraries/python/tests/test_webhooks.py, fetched
// 2026-12-16), so any Standard Webhooks library verifies our deliveries.
import { describe, expect, it } from 'vitest';
import { computeTOTPCode, openSealedText, sealText, signStandardWebhook, verifyTOTPCode } from '@/crypto/crypto-contract';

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

// RFC 6238 appendix B, SHA-1 rows, last six digits: any authenticator app
// computes the same codes.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('TOTP', () => {
  it('matches the RFC 6238 vectors and refuses a step it already accepted', async () => {
    expect(await computeTOTPCode(RFC_SECRET, Math.floor(59 / 30))).toBe('287082');
    expect(await computeTOTPCode(RFC_SECRET, Math.floor(1111111109 / 30))).toBe('081804');
    const at = new Date(1111111109 * 1000);
    const step = await verifyTOTPCode({ secret: RFC_SECRET, code: '081804', at, lastStep: null });
    expect(step).toBe(Math.floor(1111111109 / 30));
    expect(await verifyTOTPCode({ secret: RFC_SECRET, code: '081804', at, lastStep: step })).toBeNull();
  });
});

describe('sealed text', () => {
  it('opens only under the same key and purpose', async () => {
    const key = 'A'.repeat(43);
    const sealed = await sealText(key, 'sign_up', 'someone@example.com');
    expect(await openSealedText(key, 'sign_up', sealed)).toBe('someone@example.com');
    expect(await openSealedText(key, 'change_email', sealed)).toBeNull();
    expect(await openSealedText('B'.repeat(43), 'sign_up', sealed)).toBeNull();
  });
});
