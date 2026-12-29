// The original paper after its review: whoever holds the envelope files a
// hold in its sleeve or shreds it, the request closes with its receipt
// and the intake with it, the caller extends a hold before it ends and
// asks for a release it confirms with a fresh sign-in, a legal hold keeps
// a release for an admin, the shred list names what is due, later custody
// entries get addenda, and an admin reopens a closed intake to change its answer.
import { describe, expect, it } from 'vitest';
import { AUDIT_RELEASE_ADDRESS_VIEWED, AUDIT_STAFF_INTAKE_CLAIMED, AUDIT_STAFF_INTAKE_CLOSED, AUDIT_STAFF_RELEASE_ADDRESS_VIEWED } from '@/audit/audit-shared';
import { accountSessionsTable, accountUsersTable } from '@/auth/auth-schema';
import { generateAccountSession } from '@/auth/generate-account-session';
import { generateAccountUser } from '@/auth/generate-account-user';
import { priceListTable } from '@/billing/billing-schema';
import { generatePriceLine } from '@/billing/generate-price-line';
import { DAY, HOUR } from '@/clock/clock-contract';
import { generateRandomToken } from '@/crypto/crypto-contract';
import { computeSessionHMAC } from '@/http/http-contract';
import { requestViewSchema } from '@/requests/requests-shared';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { createIntakeFixtures, STAFF, type Stamped } from '@/test-utils/create-intake-fixtures';
import { callDashboard, seedSignedInAccount } from '@/test-utils/dashboard-client';
import { startScenario } from '@/test-utils/scenario';
import { TEST_API_SECRETS, useTestApp } from '@/test-utils/setup-app';
import type { TestClient } from '@/test-utils/test-client';

const app = useTestApp();
const { arrange, createStamped, callStaff, scan, reviewed, readSheet, readRequest, eventTypes } = createIntakeFixtures(app);

const HOLD = { 'original[disposition]': 'hold', 'original[hold_days]': '30' };
const TO = { name: 'Avery Quinn', line1: '100 Example St', city: 'Springfield', state: 'IL', postal_code: '62701' };

type Original = { disposition: string; state: string; held_until: string | null; release: { id: string; status: string; tracking_number: string | null } | null };

async function readOriginal(client: TestClient, id: string): Promise<Original> {
  return ((await readRequest(client, id))['result'] as { original: Original }).original;
}

async function readAddenda(client: TestClient, id: string): Promise<{ receipt: string | null; addenda: number }> {
  const timeline = (await client.get(`/v1/signature_requests/${id}/custody_events`)).body;
  return { receipt: timeline['receipt'] as string | null, addenda: (timeline['receipt_addenda'] as unknown[]).length };
}

async function chargeLines(id: string): Promise<{ line: string; state: string; amount: number }[]> {
  return app.sql('select line, state, cents as amount from request_charges where request_id = $1 and line in ($2, $3, $4) order by line, created_at',
    [id, 'hold', 'hold_extension', 'release']);
}

// Scanned and answered, all signed if not given, by one person: the intake
// waits at its file step.
async function reviewedToFile(stamped: Stamped, given: Parameters<typeof reviewed>[2] = {}): Promise<string> {
  const { intake } = await scan([stamped], given.by);
  await reviewed(intake, stamped.id, given);
  expect((await callStaff(given.by ?? STAFF.clerk, `/intakes/${intake}`)).body).toMatchObject({ step: 'file' });
  return intake;
}

async function arrangeTraceable(seed: number) {
  const arranged = await arrange(seed);
  await app.sql(`update accounts set features = array['traceability'] where id = $1`, [arranged.account.accountID]);
  return arranged;
}

// Sessions of the account's user, one stepped up and one not.
async function signIn(accountID: string, seed: number): Promise<{ readonly stale: string; readonly steppedUp: string }> {
  const rng = createRng(seed);
  const user = generateAccountUser({ accountID }, rng);
  await insertGeneratedRow(app.sql, accountUsersTable, user);
  const open = async (steppedUp: boolean): Promise<string> => {
    const token = generateRandomToken();
    const now = app.clock.now();
    await insertGeneratedRow(app.sql, accountSessionsTable, generateAccountSession({
      userID: user.id, accountID, tokenHMAC: await computeSessionHMAC(TEST_API_SECRETS.sessionPepper, token),
      createdAt: now, expiresAt: new Date(now.getTime() + 7 * DAY), idleExpiresAt: new Date(now.getTime() + HOUR),
      mfaVerifiedAt: null, stepUpAt: steppedUp ? now : null,
    }, rng));
    return token;
  };
  return { stale: await open(false), steppedUp: await open(true) };
}

function hasMarkerAt(at: string): boolean {
  return [...app.deadlines.values.keys()].some((key) => key.startsWith(`due:${at.slice(0, 13)}`));
}

describe('filing and shredding at the file step', () => {
  it('files a hold, closing the request with its receipt and the intake, and extends it until it ends, when it joins the shred list', async () => {
    const { live } = await arrangeTraceable(701);
    const stamped = await createStamped(live, 1, { form: HOLD });
    const intake = await reviewedToFile(stamped);
    expect(await readAddenda(live, stamped.id)).toEqual({ receipt: null, addenda: 0 });
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}/file_sheet`)).body).toMatchObject({
      data: [{ request_id: stamped.id, disposition: 'hold', to_dispose: true, may_shred: false }],
    });
    // A hold before it ends is never shredded.
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}/shred`, { request_id: stamped.id })).body)
      .toEqual({ error: 'ERR_TRANSITION_INVALID' });

    const filed = await callStaff(STAFF.clerk, `/intakes/${intake}/file`, { request_id: stamped.id, sleeve: 'A-001' });
    expect(filed.body).toEqual({ intake_state: 'completed' });
    const original = await readOriginal(live, stamped.id);
    expect(original).toMatchObject({ disposition: 'hold', state: 'held', release: null });
    const [received] = await app.sql<{ at: Date; closed: Date | null }>('select received_at as at, closed_at as closed from requests where id = $1', [stamped.id]);
    expect(Date.parse(original.held_until ?? '')).toBe((received?.at.getTime() ?? 0) + 30 * DAY);
    expect(received?.closed).not.toBeNull();
    expect(hasMarkerAt(original.held_until ?? '')).toBe(true);
    expect((await eventTypes(stamped.id)).filter((type) => type === 'original.disposed')).toHaveLength(1);
    expect((await readAddenda(live, stamped.id)).receipt).not.toBeNull();
    expect(await chargeLines(stamped.id)).toEqual([{ line: 'hold', state: 'settled', amount: 500 }]);
    expect((await callStaff(STAFF.clerk, '/originals/shred_list')).body).toEqual({ data: [] });

    // Extended twice: a line of its own each time, settled at once, each
    // after a signed addendum.
    for (const days of [365, 400]) {
      const extended = await live.post(`/v1/signature_requests/${stamped.id}/extend_original`, { json: { hold_days: days } });
      expect(extended.status, JSON.stringify(extended.body)).toBe(200);
    }
    const extended = await readOriginal(live, stamped.id);
    expect(Date.parse(extended.held_until ?? '')).toBe(Date.parse(original.held_until ?? '') + 765 * DAY);
    expect(hasMarkerAt(extended.held_until ?? '')).toBe(true);
    expect(await chargeLines(stamped.id)).toEqual([
      { line: 'hold', state: 'settled', amount: 500 }, { line: 'hold_extension', state: 'settled', amount: 500 }, { line: 'hold_extension', state: 'settled', amount: 1000 },
    ]);
    expect((await readAddenda(live, stamped.id)).addenda).toBe(2);

    app.clock.advance(Date.parse(extended.held_until ?? '') - app.clock.now().getTime() + HOUR);
    expect((await live.post(`/v1/signature_requests/${stamped.id}/extend_original`, { json: { hold_days: 30 } })).body)
      .toMatchObject({ error: { code: 'hold_ended' } });
    expect((await callStaff(STAFF.clerk, '/originals/shred_list')).body).toMatchObject({
      data: [{ kind: 'original', reason: 'hold_expired', request_id: stamped.id, sleeve: 'A-001' }],
    });
    expect((await callStaff(STAFF.clerk, '/originals/shred', { request_id: stamped.id })).status).toBe(200);
    expect(await readOriginal(live, stamped.id)).toMatchObject({ state: 'destroyed' });
    expect((await eventTypes(stamped.id)).filter((type) => type === 'original.disposed')).toHaveLength(2);
    expect((await readAddenda(live, stamped.id)).addenda).toBe(3);
  });

  it('lets an admin with no other role take an envelope from opening to shred in one claim, closing the request and the intake', async () => {
    const { live } = await arrangeTraceable(702);
    const stamped = await createStamped(live, 1);
    const intake = await reviewedToFile(stamped, { by: STAFF.admin });
    expect(await app.sql('select id from audit_events where action = $1', [AUDIT_STAFF_INTAKE_CLAIMED])).toEqual([]);
    const shredded = await callStaff(STAFF.admin, `/intakes/${intake}/shred`, { request_id: stamped.id });
    expect(shredded.body).toEqual({ intake_state: 'completed' });
    expect(await readOriginal(live, stamped.id)).toMatchObject({ disposition: 'destroy', state: 'destroyed', held_until: null });
    expect(await app.sql('select state, closed_at is not null as closed from intakes where id = $1', [intake])).toEqual([{ state: 'completed', closed: true }]);
    expect(await app.sql('select subject_id from audit_events where action = $1', [AUDIT_STAFF_INTAKE_CLOSED])).toEqual([{ subject_id: intake }]);
    expect((await readAddenda(live, stamped.id)).receipt).not.toBeNull();
    expect(await eventTypes(stamped.id)).toContain('original.disposed');
    // Closed: the request's charges and paper are done, so no hold may be extended.
    expect((await live.post(`/v1/signature_requests/${stamped.id}/extend_original`, { json: { hold_days: 30 } })).body)
      .toMatchObject({ error: { code: 'original_not_held' } });
  });
});

describe('new paper after the first original was shredded', () => {
  it('is filed for the hold as the original, and never offered for shredding', async () => {
    const { live } = await arrangeTraceable(704);
    const stamped = await createStamped(live, 1, { form: { ...HOLD, expires_in_days: '180' } });
    const first = await reviewedToFile(stamped, { answer: 'unreadable' });
    expect((await callStaff(STAFF.clerk, `/intakes/${first}/file`, { request_id: stamped.id, sleeve: 'F-001' })).status).toBe(200);
    app.clock.advance(31 * DAY);
    expect((await callStaff(STAFF.clerk, '/originals/shred', { request_id: stamped.id })).status).toBe(200);
    const second = await reviewedToFile(stamped);
    expect((await callStaff(STAFF.clerk, `/intakes/${second}/file_sheet`)).body).toMatchObject({ data: [{ to_dispose: true, may_shred: false, original_status: null }] });
    expect((await callStaff(STAFF.clerk, `/intakes/${second}/shred`, { request_id: stamped.id })).body).toEqual({ error: 'ERR_TRANSITION_INVALID' });
    expect((await callStaff(STAFF.clerk, `/intakes/${second}/file`, { request_id: stamped.id, sleeve: 'F-002' })).body).toEqual({ intake_state: 'completed' });
    const original = await readOriginal(live, stamped.id);
    expect(original).toMatchObject({ disposition: 'hold', state: 'held' });
    expect(Date.parse(original.held_until ?? '')).toBeGreaterThan(app.clock.now().getTime() + 29 * DAY);
    expect((await readAddenda(live, stamped.id)).receipt).not.toBeNull();
  });
});

describe('the file step without the claim', () => {
  it('refuses filing and shredding at intake from staff who do not hold the intake, writing nothing', async () => {
    const { live } = await arrangeTraceable(703);
    const held = await createStamped(live, 1, { form: HOLD });
    const shredded = await createStamped(live, 1);
    const heldIntake = await reviewedToFile(held);
    expect((await callStaff(STAFF.admin, `/intakes/${heldIntake}/release`, {})).status).toBe(200);
    const shredIntake = await reviewedToFile(shredded);
    expect((await callStaff(STAFF.admin, `/intakes/${shredIntake}/release`, {})).status).toBe(200);
    expect((await callStaff(STAFF.clerk, `/intakes/${heldIntake}/file`, { request_id: held.id, sleeve: 'D-004' })).body)
      .toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect((await callStaff(STAFF.clerk, `/intakes/${shredIntake}/shred`, { request_id: shredded.id })).body)
      .toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect(await app.sql('select request_id from originals where request_id in ($1, $2)', [held.id, shredded.id])).toEqual([]);
    expect(await app.sql('select state from intakes where id in ($1, $2) and closed_at is not null', [heldIntake, shredIntake])).toEqual([]);
  });
});

describe('a release', () => {
  it('waits for a stepped-up confirmation, waits for an admin under legal hold, and settles its line when mailed', async () => {
    const { live, account, liveKey } = await arrangeTraceable(711);
    await insertGeneratedRow(app.sql, priceListTable, generatePriceLine({ line: 'release', cents: 700, effectiveFrom: new Date(0) }, createRng(7110)));
    const stamped = await createStamped(live, 1, { form: HOLD });
    const intake = await reviewedToFile(stamped);
    await callStaff(STAFF.clerk, `/intakes/${intake}/file`, { request_id: stamped.id, sleeve: 'B-002' });

    app.fetcher.handlers.set('https://api.lob.com/v1/us_verifications', () => Response.json({ deliverability: 'deliverable' }));
    const asked = await live.post(`/v1/signature_requests/${stamped.id}/release_original`, { json: { to: TO } });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const release = (await readOriginal(live, stamped.id)).release;
    expect(release).toMatchObject({ status: 'pending', tracking_number: null });
    // The dashboard's confirm button takes the release ID from this view.
    expect(requestViewSchema.parse(await readRequest(live, stamped.id)).result?.original.release?.id).toBe(release?.id);
    expect((await callStaff(STAFF.clerk, '/originals/releases')).body).toEqual({ data: [] });

    const confirmPath = { method: 'POST', path: `/live/original_releases/${release?.id ?? ''}/confirm` };
    const tokens = await signIn(account.accountID, 7111);
    // The confirm screen shows the destination: to the account's own session
    // only, never a key or another account's, and every read is audited.
    const addressPath = { method: 'GET', path: `/live/original_releases/${release?.id ?? ''}/address` };
    const outsider = await seedSignedInAccount(app, startScenario(app, 7112));
    expect((await callDashboard(app, addressPath, { token: outsider.token })).status).toBe(404);
    expect((await callDashboard(app, addressPath, { bearer: liveKey })).status).toBe(401);
    expect((await callDashboard(app, addressPath, { token: tokens.stale })).body).toEqual({ address: TO });
    expect(await app.sql('select subject_id from audit_events where action = $1', [AUDIT_RELEASE_ADDRESS_VIEWED])).toEqual([{ subject_id: stamped.id }]);
    const stale = await callDashboard(app, confirmPath, { token: tokens.stale });
    expect([stale.status, stale.body]).toMatchObject([403, { error: { code: 'step_up_required' } }]);
    const confirmed = await callDashboard(app, confirmPath, { token: tokens.steppedUp });
    expect(confirmed.body).toMatchObject({ id: release?.id, object: 'original_release', status: 'confirmed' });
    expect(await chargeLines(stamped.id)).toContainEqual({ line: 'release', state: 'refundable', amount: 700 });
    expect((await live.post(`/v1/signature_requests/${stamped.id}/release_original`, { json: { to: TO } })).body)
      .toMatchObject({ error: { code: 'original_release_exists' } });

    await app.sql('update requests set legal_hold = true where id = $1', [stamped.id]);
    expect((await callStaff(STAFF.clerk, '/originals/releases')).body).toEqual({ data: [] });
    expect((await callStaff(STAFF.admin, '/originals/releases')).body).toMatchObject({ data: [{ request_id: stamped.id, legal_hold: true, sleeve: 'B-002' }] });
    const mail = { request_id: stamped.id, tracking_number: '9400111899223344556677' };
    expect((await callStaff(STAFF.clerk, '/originals/releases/mail', mail)).body).toEqual({ error: 'ERR_STAFF_ROLE_REQUIRED' });
    const address = await callStaff(STAFF.admin, `/originals/releases/${stamped.id}/address`, {});
    expect(address.body).toEqual({ address: TO });
    expect(await app.sql('select subject_id from audit_events where action = $1', [AUDIT_STAFF_RELEASE_ADDRESS_VIEWED])).toEqual([{ subject_id: stamped.id }]);
    expect((await callStaff(STAFF.admin, '/originals/releases/mail', mail)).status).toBe(200);

    expect(await readOriginal(live, stamped.id)).toMatchObject({ state: 'released', release: { id: release?.id, status: 'mailed', tracking_number: mail.tracking_number } });
    expect(await chargeLines(stamped.id)).toContainEqual({ line: 'release', state: 'settled', amount: 700 });
    expect(hasMarkerAt(new Date(app.clock.now().getTime() + 90 * DAY).toISOString())).toBe(true);
    expect(await app.sql(`select type from custody_events where request_id = $1 and type like 'original.%' order by seq`, [stamped.id]))
      .toEqual([{ type: 'original.filed' }, { type: 'original.release_requested' }, { type: 'original.release_confirmed' }, { type: 'original.released' }]);
  });
});

describe('an unconfirmed release', () => {
  it('is withdrawn with its sealed address by delete_data, and by the 90-day documents clock', async () => {
    const { live } = await arrangeTraceable(712);
    app.fetcher.handlers.set('https://api.lob.com/v1/us_verifications', () => Response.json({ deliverability: 'deliverable' }));
    const asked: Stamped[] = [];
    for (const sleeve of ['E-001', 'E-002']) {
      const stamped = await createStamped(live, 1, { form: HOLD });
      const intake = await reviewedToFile(stamped);
      await callStaff(STAFF.clerk, `/intakes/${intake}/file`, { request_id: stamped.id, sleeve });
      expect((await live.post(`/v1/signature_requests/${stamped.id}/release_original`, { json: { to: TO } })).status).toBe(200);
      asked.push(stamped);
    }
    const [deleted, aged] = asked;
    if (deleted === undefined || aged === undefined) throw new TypeError('two requests expected');
    const readRelease = async (id: string) => app.sql('select release_status, release_address_sealed is not null as address from originals where request_id = $1', [id]);
    expect(await readRelease(deleted.id)).toEqual([{ release_status: 'pending', address: true }]);

    expect((await live.post(`/v1/signature_requests/${deleted.id}/delete_data`)).status).toBe(200);
    expect(await readRelease(deleted.id)).toEqual([{ release_status: null, address: false }]);

    const [ended] = await app.sql<{ at: Date }>('select completed_at as at from requests where id = $1', [aged.id]);
    app.clock.set(new Date((ended?.at.getTime() ?? 0) + 90 * DAY + HOUR));
    await app.deadlinePass.run();
    expect(await readRelease(aged.id)).toEqual([{ release_status: null, address: false }]);
  });
});

describe('an answer changed after the intake closed', () => {
  it('reopens the closed intake for the admin and closes the request once the new answer completes it', async () => {
    const { live, staffIDs } = await arrangeTraceable(721);
    const stamped = await createStamped(live, 1, { form: HOLD });
    const intake = await reviewedToFile(stamped, { answer: 'blank_field', blankFields: [1] });
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'requires_action' });
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}/file`, { request_id: stamped.id, sleeve: 'C-003' })).body).toEqual({ intake_state: 'missing_page' });
    const [before] = await app.sql<{ closed: boolean }>('select closed_at is not null as closed from requests where id = $1', [stamped.id]);
    expect(before?.closed).toBe(false);

    expect((await callStaff(STAFF.admin, `/intakes/${intake}/reopen`, {})).status).toBe(200);
    expect(await app.sql('select state, closed_at, assigned_to from intakes where id = $1', [intake])).toEqual([{ state: 'split', closed_at: null, assigned_to: staffIDs.get('admin') }]);
    expect(await readSheet(intake, stamped.id, STAFF.admin)).toMatchObject({ answer: 'blank_field', blank_fields: [1] });
    await reviewed(intake, stamped.id, { by: STAFF.admin });
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'completed' });
    const [after] = await app.sql<{ closed: boolean }>('select closed_at is not null as closed from requests where id = $1', [stamped.id]);
    expect(after?.closed).toBe(true);
    expect((await readAddenda(live, stamped.id)).receipt).not.toBeNull();
  });
});
