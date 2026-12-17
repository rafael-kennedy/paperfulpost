// Standard Webhooks verification against the standard's published vector
// (the same secret, id, timestamp and body every library's tests use), so
// a change to how we hash or compare breaks here before it breaks a
// caller's handler.
import { describe, expect, it } from 'vitest';
import { PaperfulWebhookError } from './paperful-error.ts';
import { createWebhookHeaders, signWebhook, verifyWebhook } from './verify-webhook.ts';

const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
const MESSAGE = { id: 'msg_p5jXN8AQM9LWM0D4loKWxJek', timestamp: 1614265330, body: '{"test": 2432232314}' } as const;
const SIGNATURE = 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=';
const headers = { 'webhook-id': MESSAGE.id, 'webhook-timestamp': String(MESSAGE.timestamp), 'webhook-signature': SIGNATURE };
const options = { secret: SECRET, nowSeconds: MESSAGE.timestamp + 10 };

async function reasonOf(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    if (error instanceof PaperfulWebhookError) return error.reason;
    throw error;
  }
  return 'accepted';
}

describe('webhook verification', () => {
  it('signs the standard vector', async () => {
    expect(await signWebhook(SECRET, MESSAGE)).toBe(SIGNATURE);
  });

  it('accepts the vector and returns the parsed body', async () => {
    expect(await verifyWebhook(MESSAGE.body, headers, options)).toEqual({ test: 2432232314 });
    expect(await verifyWebhook(new TextEncoder().encode(MESSAGE.body), new Headers(headers), options)).toEqual({ test: 2432232314 });
  });

  it('rejects a body changed by one byte, and a signature changed by one character', async () => {
    expect(await reasonOf(verifyWebhook('{"test": 2432232315}', headers, options))).toBe('no_matching_signature');
    expect(await reasonOf(verifyWebhook(MESSAGE.body, { ...headers, 'webhook-signature': SIGNATURE.replace('g0hM', 'g0hN') }, options))).toBe('no_matching_signature');
    expect(await reasonOf(verifyWebhook(MESSAGE.body, { ...headers, 'webhook-id': 'msg_other' }, options))).toBe('no_matching_signature');
  });

  it('accepts any matching entry in a list, and a rotated secret', async () => {
    const list = `v1,AAAA ${SIGNATURE} v2,ignored`;
    expect(await reasonOf(verifyWebhook(MESSAGE.body, { ...headers, 'webhook-signature': list }, options))).toBe('accepted');
    const rotated = ['whsec_bm90LXRoZS1jdXJyZW50LXNlY3JldA==', SECRET];
    expect(await reasonOf(verifyWebhook(MESSAGE.body, headers, { ...options, secret: rotated }))).toBe('accepted');
    expect(await reasonOf(verifyWebhook(MESSAGE.body, headers, { ...options, secret: [] }))).toBe('secret_invalid');
  });

  it('refuses a stale or future timestamp, a missing header and a bad secret', async () => {
    expect(await reasonOf(verifyWebhook(MESSAGE.body, headers, { ...options, nowSeconds: MESSAGE.timestamp + 301 }))).toBe('timestamp_outside_tolerance');
    expect(await reasonOf(verifyWebhook(MESSAGE.body, headers, { ...options, nowSeconds: MESSAGE.timestamp - 301 }))).toBe('timestamp_outside_tolerance');
    expect(await reasonOf(verifyWebhook(MESSAGE.body, headers, { ...options, nowSeconds: MESSAGE.timestamp + 301, toleranceSeconds: 600 }))).toBe('accepted');
    expect(await reasonOf(verifyWebhook(MESSAGE.body, { ...headers, 'webhook-timestamp': 'soon' }, options))).toBe('timestamp_invalid');
    expect(await reasonOf(verifyWebhook(MESSAGE.body, { 'webhook-id': MESSAGE.id }, options))).toBe('missing_headers');
    expect(await reasonOf(verifyWebhook(MESSAGE.body, headers, { ...options, secret: 'not-a-secret' }))).toBe('secret_invalid');
  });

  it('createWebhookHeaders makes headers the verifier accepts, for a caller testing its handler', async () => {
    const made = await createWebhookHeaders(SECRET, { id: 'msg_test', timestamp: 1_700_000_000, body: '{"id":"evt_1"}' });
    expect(await verifyWebhook('{"id":"evt_1"}', made, { secret: SECRET, nowSeconds: 1_700_000_000 })).toEqual({ id: 'evt_1' });
  });
});
