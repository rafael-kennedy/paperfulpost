// Signed receipts and the custody timeline: a test receipt verifies only
// against the test key set and says livemode false, a live one only
// against the live set, either fails after one byte changes, the vault
// refuses a payload whose livemode disagrees with the key's mode, the
// chain inside a receipt recomputes to its final hash, later entries get
// a signed addendum, an account without traceability gets no hashes and
// no receipt, and the timeline shows corrections and staff roles to the
// owning account only.
import { describe, expect, it } from 'vitest';
import { decodeBase64URL, encodeBase64URL } from '@/crypto/crypto-contract';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { createIntakeFixtures, STAFF } from '@/test-utils/create-intake-fixtures';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type TestClient } from '@/test-utils/test-client';
import { createRequestThroughAPI } from '@/test-utils/webhook-fixtures';

const app = useTestApp();
const intakeFixtures = createIntakeFixtures(app);

type PublicKey = { kid: string; x: string };
type ChainRow = Record<string, unknown> & { seq: number; prev_hash: string; hash: string };

const decoder = new TextDecoder();
const encoder = new TextEncoder();

async function readKeySet(path: string): Promise<PublicKey[]> {
  const response = await createTestClient(app, null).get(path);
  expect(response.status).toBe(200);
  return response.body['keys'] as PublicKey[];
}

// The verification guide's steps: find the key by kid, check the EdDSA
// signature over header.payload, then read the payload.
async function verifyJWS(jws: string, keys: readonly PublicKey[]): Promise<Record<string, unknown> | null> {
  const [header, payload, signature] = jws.split('.');
  if (header === undefined || payload === undefined || signature === undefined) return null;
  const { kid } = JSON.parse(decoder.decode(decodeBase64URL(header))) as { kid: string };
  const key = keys.find((one) => one.kid === kid);
  if (key === undefined) return null;
  const publicKey = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: key.x }, { name: 'Ed25519' }, false, ['verify']);
  const valid = await crypto.subtle.verify({ name: 'Ed25519' }, publicKey, new Uint8Array(decodeBase64URL(signature)), encoder.encode(`${header}.${payload}`));
  return valid ? JSON.parse(decoder.decode(decodeBase64URL(payload))) as Record<string, unknown> : null;
}

// RFC 8785 for the values custody rows hold: sorted keys, no spaces.
function canonicalJSON(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJSON((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

async function sha256Hex(text: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Each row's hash from the row and the hash before it, ending at the head
// the payload names.
async function recomputeChain(rows: readonly ChainRow[], start: string): Promise<string> {
  let previous = start;
  for (const row of rows) {
    const { prev_hash: prevHash, hash, ...hashed } = row;
    expect(prevHash).toBe(previous);
    expect(await sha256Hex(prevHash + canonicalJSON(hashed))).toBe(hash);
    previous = hash;
  }
  return previous;
}

// One byte of the payload changed, the signature kept.
function tamper(jws: string): string {
  const [header, payload, signature] = jws.split('.');
  const bytes = decodeBase64URL(payload ?? '');
  bytes[10] = (bytes[10] ?? 0) ^ 1;
  return `${header ?? ''}.${encodeBase64URL(bytes)}.${signature ?? ''}`;
}

async function arrangeTestAccount(seed: number, traceability: boolean): Promise<TestClient> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  await app.sql('update accounts set features = $2 where id = $1', [account.accountID, traceability ? ['traceability'] : []]);
  return createTestClient(app, account.testKey.raw);
}

const advancePath = (id: string): string => `/v1/test_helpers/signature_requests/${id}/advance`;
const timelinePath = (id: string): string => `/v1/signature_requests/${id}/custody_events`;

describe('receipts', () => {
  it('signs a test receipt at completed that verifies only against the test keys, recomputes its chain, and gets an addendum for a later entry', async () => {
    const client = await arrangeTestAccount(701, true);
    const id = await createRequestThroughAPI(client);
    const advanced = await client.post(advancePath(id), { json: { status: 'completed' } });
    expect(advanced.status, JSON.stringify(advanced.body)).toBe(200);
    const result = advanced.body['result'] as { receipt: string; scan: string };
    const testKeys = await readKeySet('/.well-known/paperfulpost-test-keys.json');
    const liveKeys = await readKeySet('/.well-known/paperfulpost-keys.json');
    expect(testKeys.some((key) => liveKeys.some((live) => live.kid === key.kid || live.x === key.x))).toBe(false);

    const payload = await verifyJWS(result.receipt, testKeys);
    expect(await verifyJWS(result.receipt, liveKeys)).toBeNull();
    expect(await verifyJWS(tamper(result.receipt), testKeys)).toBeNull();
    expect(payload).toMatchObject({ object: 'receipt', request: id, livemode: false, outcome: 'signed', one_person_several_roles: false });
    const [scan] = await app.sql<{ sha256: string }>('select sha256 from files where id = $1', [result.scan]);
    expect(payload?.['scans']).toEqual([{ file: result.scan, sha256: scan?.sha256 }]);
    const events = payload?.['events'] as ChainRow[];
    expect(events.map((row) => row['type'])).toEqual(['request.created', 'status.changed', 'status.changed']);
    expect(await recomputeChain(events, '0'.repeat(64))).toBe(payload?.['final_hash']);

    const timeline = await client.get(timelinePath(id));
    expect(timeline.body).toMatchObject({ object: 'custody_timeline', signature_request: id, livemode: false, receipt: result.receipt, receipt_addenda: [] });
    expect((timeline.body['events'] as { hash: string | null }[]).at(-1)?.hash).toBe(payload?.['final_hash']);

    expect((await client.post(`/v1/signature_requests/${id}/delete_data`)).status).toBe(200);
    const after = await client.get(timelinePath(id));
    const [addendum] = after.body['receipt_addenda'] as string[];
    const continued = await verifyJWS(addendum ?? '', testKeys);
    expect(continued).toMatchObject({ object: 'receipt_addendum', addendum: 1, livemode: false, receipt_final_hash: payload?.['final_hash'], continues_from: payload?.['final_hash'] });
    const later = continued?.['events'] as ChainRow[];
    expect(later.map((row) => row['type'])).toEqual(['request.data_deleted']);
    expect(await recomputeChain(later, String(payload?.['final_hash']))).toBe(continued?.['final_hash']);
    // The receipt itself is never rebuilt.
    expect(after.body['receipt']).toBe(result.receipt);
  });

  it('gives an account without traceability the timeline without hashes and no receipt', async () => {
    const client = await arrangeTestAccount(702, false);
    const id = await createRequestThroughAPI(client);
    const advanced = await client.post(advancePath(id), { json: { status: 'completed' } });
    expect(advanced.body).toMatchObject({ status: 'completed', result: { receipt: null } });
    const timeline = await client.get(timelinePath(id));
    expect(timeline.body).toMatchObject({ receipt: null, receipt_addenda: [] });
    const events = timeline.body['events'] as { type: string; actor: string; hash: string | null; prev_hash: string | null }[];
    expect(events.map((event) => [event.type, event.actor, event.hash, event.prev_hash])).toEqual([
      ['request.created', 'account', null, null], ['status.changed', 'account', null, null], ['status.changed', 'account', null, null],
    ]);
    expect(await app.sql('select count(*)::int as receipts from receipts where request_id = $1', [id])).toEqual([{ receipts: 0 }]);
  });

  it('signs live payloads only with the live key, and the vault refuses a payload whose livemode disagrees', async () => {
    const liveKeys = await readKeySet('/.well-known/paperfulpost-keys.json');
    const testKeys = await readKeySet('/.well-known/paperfulpost-test-keys.json');
    const live = await app.vault.signReceipt({ mode: 'live', kind: 'receipt', payload: { object: 'receipt', livemode: true, final_hash: 'f'.repeat(64) } });
    expect(await verifyJWS(live, liveKeys)).toMatchObject({ livemode: true });
    expect(await verifyJWS(live, testKeys)).toBeNull();
    expect(await verifyJWS(tamper(live), liveKeys)).toBeNull();
    await expect(app.vault.signReceipt({ mode: 'live', kind: 'receipt', payload: { object: 'receipt', livemode: false } }))
      .rejects.toMatchObject({ code: 'ERR_RECEIPT_MODE_MISMATCH' });
    await expect(app.vault.signReceipt({ mode: 'test', kind: 'receipt', payload: { object: 'receipt', livemode: true } }))
      .rejects.toMatchObject({ code: 'ERR_RECEIPT_MODE_MISMATCH' });
    await expect(app.vault.signReceipt({ mode: 'live', kind: 'receipt', payload: { object: 'receipt' } }))
      .rejects.toMatchObject({ code: 'ERR_RECEIPT_MODE_MISMATCH' });
  });
});

describe('the custody timeline', () => {
  it('shows each staff role, a correction beside the entry it corrects and the attestation, to the owning account and mode only', async () => {
    const { arrange, createStamped, callStaff, scan, checkAll } = intakeFixtures;
    const { live, test, otherLive, staffIDs } = await arrange(711);
    const stamped = await createStamped(live, 1, { form: { attestation: 'true' } });
    const { intake } = await scan([stamped]);
    await callStaff(STAFF.verifier, `/intakes/${intake}/claim`, {});
    const sheet = await checkAll(intake, stamped.id, { field: () => 'blank' });
    await callStaff(STAFF.verifier, `/intakes/${intake}/outcome`, { request_id: stamped.id, outcome: 'signed' });
    await callStaff(STAFF.verifier, `/intakes/${intake}/submit`, {});
    await callStaff(STAFF.admin, `/intakes/${intake}/reopen`, { staff_id: staffIDs.get('verifier') });
    const [checked] = await app.sql<{ seq: number }>(`select seq from custody_events where request_id = $1 and type = 'field.checked'`, [stamped.id]);
    const corrected = await callStaff(STAFF.verifier, `/intakes/${intake}/correct`, {
      request_id: stamped.id, seq: checked?.seq, correction: { field: 'field_result', position: sheet.fields[0]?.position, value: 'signed' }, reason: 'wrong_field_result',
    });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    await callStaff(STAFF.verifier, `/intakes/${intake}/submit`, {});
    await callStaff(STAFF.attester, `/intakes/${intake}/claim`, {});
    const attested = await callStaff(STAFF.attester, `/intakes/${intake}/attest`, {
      request_id: stamped.id, outcome: 'no_sign_of_printing',
      checklist: { pen_impression: true, surface_ink: true, varying_pressure: true, no_toner_sheen: true, examined_original: true },
    });
    expect(attested.status, JSON.stringify(attested.body)).toBe(200);

    const timeline = await live.get(timelinePath(stamped.id));
    expect(timeline.status, JSON.stringify(timeline.body)).toBe(200);
    const events = timeline.body['events'] as { seq: number; type: string; actor: string; role: string | null; corrects_seq: number | null; correction: unknown; details: Record<string, unknown> }[];
    const roleOf = (type: string) => [...new Set(events.filter((event) => event.type === type).map((event) => `${event.actor}:${String(event.role)}`))];
    expect(roleOf('intake.page_matched')).toEqual(['staff:receiver']);
    expect(roleOf('field.checked')).toEqual(['staff:verifier']);
    expect(roleOf('attestation.recorded')).toEqual(['staff:attester']);
    expect(roleOf('request.created')).toEqual(['account:null']);
    const correction = events.find((event) => event.type === 'correction');
    expect(correction).toMatchObject({
      actor: 'staff', role: 'verifier', corrects_seq: checked?.seq,
      correction: { field: 'field_result', value: 'signed', previous: 'blank', reason: 'wrong_field_result' },
    });
    expect(events.find((event) => event.seq === checked?.seq)).toMatchObject({ type: 'field.checked', details: { result: 'blank' } });
    // No hashes without traceability: not even the split scan's.
    expect(events.find((event) => event.type === 'intake.split')?.details).not.toHaveProperty('sha256');

    for (const stranger of [otherLive, test]) {
      const refused = await stranger.get(timelinePath(stamped.id));
      expect([refused.status, errorCode(refused)]).toEqual([404, 'resource_missing']);
    }
  });
});
