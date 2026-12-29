// The review of a split intake through the staff app: fields drawn on the
// stamped page through the stamp transform, each answer and the step it
// leads to, a changed answer that cures a request and fires
// signature_request.corrected, the look at the ink and its charge, an
// older envelope refused, and the claim and frozen-account refusals.
import { describe, expect, it } from 'vitest';
import { accountFreezesTable } from '@/accounts/accounts-schema';
import { generateAccountFreeze } from '@/accounts/generate-account-freeze';
import { AUDIT_STAFF_INTAKE_REOPENED } from '@/audit/audit-shared';
import { findDerivedScanPage, placeFieldOnStampedPage, type IntakeAnswer, type ReviewBody } from '@/intake/intake-shared';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { countDarkPixels } from '@/test-utils/count-dark-pixels';
import { createIntakeFixtures, cropsFor, STAFF, type Stamped } from '@/test-utils/create-intake-fixtures';
import { makeCornerPDF } from '@/test-utils/make-documents';
import { useTestApp } from '@/test-utils/setup-app';
import type { TestClient } from '@/test-utils/test-client';

const app = useTestApp();
const { arrange, createStamped, callStaff, open, scan, review, reviewed, readSheet, readRequest, eventTypes } = createIntakeFixtures(app);

// Two signature fields, both on page 1.
const TWO_FIELDS = Object.fromEntries([[0, 300], [1, 400]].flatMap(([index, y]) =>
  Object.entries({ page: '1', x: '100', y: String(y), width: '180', height: '40' }).map(([key, value]) => [`signature_fields[${String(index)}][${key}]`, value])));

async function countCustody(requestID: string): Promise<number> {
  const [row] = await app.sql<{ entries: number }>('select count(*)::int as entries from custody_events where request_id = $1', [requestID]);
  return row?.entries ?? 0;
}

async function readFieldResults(requestID: string): Promise<(string | null)[]> {
  return (await app.sql<{ result: string | null }>('select result from signature_fields where request_id = $1 order by position', [requestID])).map((row) => row.result);
}

// An envelope of the request without its last page, up to its review.
async function scanWithoutLastPage(stamped: Stamped): Promise<string> {
  const intake = await open([stamped.pdf]);
  await callStaff(STAFF.clerk, `/intakes/${intake}/match`, { crops: (await cropsFor(stamped)).slice(0, -1) });
  expect((await callStaff(STAFF.clerk, `/intakes/${intake}/finish`, {})).body).toEqual({ outcome: 'split' });
  return intake;
}

async function putBack(intake: string): Promise<void> {
  expect((await callStaff(STAFF.clerk, `/intakes/${intake}/release`, {})).status).toBe(200);
}

describe('the review sheet', () => {
  it('draws a field of a page stamped at 96% where the stamped PDF draws it', async () => {
    const { live } = await arrange(601);
    const corner = (x: number, y: number) => ({ text: 'Synthetic corner text', x, y });
    // Every corner taken, so the page shrinks; a dark box where the field is.
    const pdf = await makeCornerPDF([{ texts: [corner(470, 40), corner(30, 40), corner(470, 740), corner(30, 740)], fills: [[200, 300, 180, 40]] }]);
    const rect = { page: '1', x: '200', y: '300', width: '180', height: '40' };
    const stamped = await createStamped(live, 1, { pdf, form: Object.fromEntries(Object.entries(rect).map(([key, value]) => [`signature_fields[0][${key}]`, value])) });
    const { intake } = await scan([stamped]);
    const [field] = (await readSheet(intake, stamped.id)).fields;
    if (field === undefined) throw new TypeError('one field expected');
    expect(field.stamp_matrix.map((value) => Math.round(value * 100) / 100)).toEqual([0.96, 0, 0, 0.96, 0, 31.68]);
    const placed = placeFieldOnStampedPage(field);
    const inset = (box: { x: number; y: number; width: number; height: number }) => ({
      x: Math.ceil(box.x + 2), y: Math.ceil(box.y + 2), width: Math.floor(box.width - 4), height: Math.floor(box.height - 4),
    });
    const drawn = inset(placed);
    const unplaced = inset({ x: 200, y: 300, width: 180, height: 40 });
    const fullness = async (box: typeof drawn) => (await countDarkPixels(stamped.pdf, placed.stampedPage, box)) / (box.width * box.height);
    expect(await fullness(drawn)).toBeGreaterThan(0.95);
    expect(await fullness(unplaced)).toBeLessThan(0.8);
  });
});

describe('the derived scan page a check screen draws', () => {
  it('follows the split\'s order: a request\'s own pages by page, duplicates included, test pages left out', () => {
    const page = (scanPage: number, requestID: string, number: number, flags: { test_page?: boolean; duplicate?: boolean } = {}): IntakeAnswer['pages'][number] => ({
      scan_page: scanPage, request_id: requestID, page: number, match_method: 'qr', test_page: false, duplicate: false, ...flags,
    });
    const pages = [page(1, 'sr_a', 2), page(2, 'sr_b', 1), page(3, 'sr_a', 1), page(4, 'sr_a', 1, { duplicate: true }), page(5, 'sr_a', 1, { test_page: true })];
    expect([1, 3, 4].map((scanPage) => findDerivedScanPage(pages, 'sr_a', scanPage))).toEqual([3, 1, 2]);
  });
});

type Verdict = { readonly status: string; readonly detail: string | null; readonly outcome: string | null; readonly fields: readonly (string | null)[] };
const ANSWERS: readonly (readonly [ReviewBody['answer'], readonly number[], Verdict])[] = [
  ['signed', [], { status: 'completed', detail: null, outcome: 'signed', fields: ['signed', 'signed'] }],
  ['blank_field', [2], { status: 'requires_action', detail: 'blank_field', outcome: null, fields: ['signed', 'blank'] }],
  ['unreadable', [], { status: 'requires_action', detail: 'unreadable', outcome: null, fields: ['unclear', 'unclear'] }],
  ['content_mismatch', [], { status: 'requires_action', detail: 'content_mismatch', outcome: null, fields: [null, null] }],
  ['refused', [], { status: 'completed', detail: null, outcome: 'refused', fields: [null, null] }],
];

async function expectVerdict(live: TestClient, id: string, verdict: Verdict): Promise<void> {
  const request = await readRequest(live, id);
  const result = request['result'] as { outcome: string } | null;
  expect({ status: request['status'], detail: request['status_detail'], outcome: result?.outcome ?? null, fields: await readFieldResults(id) }).toEqual(verdict);
}

describe('the answer to a request\'s pages', () => {
  it('leads to its status and field results, with every page and with one missing', async () => {
    const { live } = await arrange(610);
    for (const [answer, blankFields, verdict] of ANSWERS) {
      const whole = await createStamped(live, 1, { form: TWO_FIELDS });
      const { intake } = await scan([whole]);
      await reviewed(intake, whole.id, { answer, blankFields });
      await expectVerdict(live, whole.id, verdict);
      await putBack(intake);

      const short = await createStamped(live, 2, { form: TWO_FIELDS });
      const shortIntake = await scanWithoutLastPage(short);
      await reviewed(shortIntake, short.id, { answer, blankFields });
      await expectVerdict(live, short.id, answer === 'refused' ? verdict : { ...verdict, status: 'requires_action', detail: 'missing_page', outcome: null });
      await putBack(shortIntake);
    }
  });

  it('refuses blank fields it cannot place, with another answer or none with blank_field, writing nothing', async () => {
    const { live } = await arrange(613);
    const pageTwo = Object.fromEntries(Object.entries({ page: '2', x: '100', y: '300', width: '180', height: '40' }).map(([key, value]) => [`signature_fields[1][${key}]`, value]));
    const stamped = await createStamped(live, 2, { form: { ...Object.fromEntries(Object.entries(TWO_FIELDS).filter(([key]) => key.startsWith('signature_fields[0]'))), ...pageTwo } });
    const intake = await scanWithoutLastPage(stamped);
    const entries = await countCustody(stamped.id);
    const refused: readonly (readonly [ReviewBody['answer'], readonly number[]])[] = [['blank_field', []], ['blank_field', [2]], ['blank_field', [1, 9]], ['signed', [1]]];
    for (const [answer, blankFields] of refused) {
      expect((await review(intake, stamped.id, { answer, blankFields })).body, answer).toEqual({ error: 'ERR_INVALID_REQUEST' });
    }
    expect(await countCustody(stamped.id)).toBe(entries);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'processing', status_detail: 'received' });
  });
});

describe('a changed answer', () => {
  it('cures a request with a problem, logging old and new and firing corrected; the same answer again changes nothing', async () => {
    const { live } = await arrange(611);
    const stamped = await createStamped(live, 1, { form: TWO_FIELDS });
    const { intake } = await scan([stamped]);
    await reviewed(intake, stamped.id, { answer: 'content_mismatch' });
    await reviewed(intake, stamped.id, { answer: 'content_mismatch' });
    await reviewed(intake, stamped.id, { answer: 'blank_field', blankFields: [1] });
    await reviewed(intake, stamped.id, { answer: 'blank_field', blankFields: [1] });
    // Which field is blank is a change of its own, in the same status.
    await reviewed(intake, stamped.id, { answer: 'blank_field', blankFields: [2] });
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'requires_action', status_detail: 'blank_field' });
    expect(await readSheet(intake, stamped.id)).toMatchObject({ answer: 'blank_field', blank_fields: [2] });
    await reviewed(intake, stamped.id);
    await expectVerdict(live, stamped.id, { status: 'completed', detail: null, outcome: 'signed', fields: ['signed', 'signed'] });
    expect(await eventTypes(stamped.id)).toEqual([
      'signature_request.created', 'signature_request.updated', 'signature_request.requires_action',
      'signature_request.corrected', 'signature_request.requires_action', 'signature_request.corrected', 'signature_request.corrected', 'signature_request.completed',
    ]);
    // Every entry stays; each correction names the one it replaces.
    const entries = await app.sql<{ seq: number; type: string; body: Record<string, unknown> }>(
      `select seq, type, body from custody_events where request_id = $1 and type in ('request.reviewed', 'correction') order by seq`, [stamped.id]);
    expect(entries.map((entry) => [entry.type, entry.body['corrects_seq'], entry.body['previous'], entry.body['value'] ?? entry.body['answer']])).toEqual([
      ['request.reviewed', undefined, undefined, 'content_mismatch'],
      ['correction', entries[0]?.seq, { answer: 'content_mismatch', blank_fields: [] }, { answer: 'blank_field', blank_fields: [1] }],
      ['correction', entries[1]?.seq, { answer: 'blank_field', blank_fields: [1] }, { answer: 'blank_field', blank_fields: [2] }],
      ['correction', entries[2]?.seq, { answer: 'blank_field', blank_fields: [2] }, { answer: 'signed', blank_fields: [] }],
    ]);
  });

  it('leaves a completed request completed, takes one out of the ink check, and keeps one that waits on a missing page there', async () => {
    const { live } = await arrange(614);
    const completed = await createStamped(live, 1);
    const { intake } = await scan([completed]);
    await reviewed(intake, completed.id);
    await reviewed(intake, completed.id, { answer: 'unreadable' });
    expect(await readRequest(live, completed.id)).toMatchObject({ status: 'completed', result: { outcome: 'signed' } });
    await putBack(intake);

    const attesting = await createStamped(live, 1, { form: { attestation: 'true' } });
    const { intake: attestIntake } = await scan([attesting]);
    await reviewed(attestIntake, attesting.id);
    expect(await readRequest(live, attesting.id)).toMatchObject({ status: 'processing', status_detail: 'attesting' });
    await reviewed(attestIntake, attesting.id, { answer: 'unreadable' });
    expect(await readRequest(live, attesting.id)).toMatchObject({ status: 'requires_action', status_detail: 'unreadable' });
    await putBack(attestIntake);

    const short = await createStamped(live, 2);
    const shortIntake = await scanWithoutLastPage(short);
    await reviewed(shortIntake, short.id);
    await reviewed(shortIntake, short.id, { answer: 'unreadable' });
    expect(await readRequest(live, short.id)).toMatchObject({ status: 'requires_action', status_detail: 'missing_page' });
  });

  it('is refused once a later envelope brought the request\'s pages, and the older envelope goes on to its paper', async () => {
    const { live } = await arrange(615);
    const stamped = await createStamped(live, 1);
    const { intake: older } = await scan([stamped]);
    await reviewed(older, stamped.id, { answer: 'unreadable' });
    await putBack(older);
    app.clock.advance(1000);
    const { intake: later } = await scan([stamped]);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'processing', status_detail: 'received' });
    await putBack(later);
    expect((await callStaff(STAFF.clerk, `/intakes/${older}/claim`, {})).body).toMatchObject({ step: 'file' });
    expect((await review(older, stamped.id)).body).toEqual({ error: 'ERR_TRANSITION_INVALID' });
    await putBack(older);
    expect((await callStaff(STAFF.clerk, `/intakes/${later}/claim`, {})).body).toMatchObject({ step: 'check' });
    await reviewed(later, stamped.id);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'completed' });
  });

  it('is decided by the envelope split last, not the one opened last, and the other\'s paper is shredded once the original is gone', async () => {
    const { live } = await arrange(616);
    const stamped = await createStamped(live, 1);
    const first = await open([stamped.pdf]);
    await putBack(first);
    app.clock.advance(1000);
    const { intake: second } = await scan([stamped]);
    await reviewed(second, stamped.id, { answer: 'unreadable' });
    await putBack(second);
    app.clock.advance(1000);
    await callStaff(STAFF.clerk, `/intakes/${first}/claim`, {});
    await callStaff(STAFF.clerk, `/intakes/${first}/match`, { crops: await cropsFor(stamped) });
    await callStaff(STAFF.clerk, `/intakes/${first}/finish`, {});
    expect((await callStaff(STAFF.clerk, `/intakes/${first}`)).body).toMatchObject({ step: 'check', requests: [{ superseded: false }] });
    await reviewed(first, stamped.id);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'completed' });
    const shred = async (intake: string) => (await callStaff(STAFF.clerk, `/intakes/${intake}/shred`, { request_id: stamped.id })).body;
    expect(await shred(first)).toEqual({ intake_state: 'completed' });
    expect((await callStaff(STAFF.clerk, `/intakes/${second}/claim`, {})).body).toMatchObject({ step: 'file', requests: [{ superseded: true }] });
    expect(await shred(second)).toEqual({ intake_state: 'completed' });
    expect((await eventTypes(stamped.id)).filter((type) => type === 'original.disposed')).toHaveLength(1);
  });

  it('still works after an envelope matched before it, but split later, brings only duplicates', async () => {
    const { live } = await arrange(617);
    const stamped = await createStamped(live, 1);
    const early = await open([stamped.pdf]);
    await callStaff(STAFF.clerk, `/intakes/${early}/match`, { crops: await cropsFor(stamped) });
    await putBack(early);
    const { intake } = await scan([stamped]);
    await reviewed(intake, stamped.id);
    await putBack(intake);
    app.clock.advance(1000);
    await callStaff(STAFF.clerk, `/intakes/${early}/claim`, {});
    expect((await callStaff(STAFF.clerk, `/intakes/${early}/finish`, {})).body).toEqual({ outcome: 'closed' });
    await callStaff(STAFF.clerk, `/intakes/${intake}/claim`, {});
    await reviewed(intake, stamped.id, { answer: 'unreadable' });
  });
});

describe('a refusal', () => {
  it('completes at once and refunds the attestation it ordered', async () => {
    const { live } = await arrange(612);
    const stamped = await createStamped(live, 1, { form: { attestation: 'true' } });
    const { intake } = await scan([stamped]);
    await reviewed(intake, stamped.id, { answer: 'refused' });
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'completed', result: { outcome: 'refused', attestation: null } });
    expect(await app.sql(`select state from request_charges where request_id = $1 and line = 'attestation'`, [stamped.id])).toEqual([{ state: 'refunded' }]);
  });
});

describe('the look at the ink', () => {
  it('waits after a signed answer, refuses a frozen account, and completes printed as rejected with the line settled, once', async () => {
    const { live, account } = await arrange(621);
    const stamped = await createStamped(live, 1, { form: { attestation: 'true' } });
    const { intake } = await scan([stamped]);
    const attest = async (outcome: string) => callStaff(STAFF.clerk, `/intakes/${intake}/attest`, { request_id: stamped.id, outcome });
    expect((await attest('printed')).body).toEqual({ error: 'ERR_TRANSITION_INVALID' });
    await reviewed(intake, stamped.id);
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}`)).body).toMatchObject({ step: 'attest' });
    expect((await attest('looks fine')).status).toBe(400);

    await insertGeneratedRow(app.sql, accountFreezesTable, generateAccountFreeze({ accountID: account.accountID }, createRng(621)));
    const entries = await countCustody(stamped.id);
    expect((await attest('printed')).body).toEqual({ error: 'ERR_ACCOUNT_FROZEN' });
    expect(await countCustody(stamped.id)).toBe(entries);
    await app.sql('delete from account_freezes where account_id = $1', [account.accountID]);

    const attested = await attest('printed');
    expect(attested.status, JSON.stringify(attested.body)).toBe(200);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'completed', result: { outcome: 'rejected', attestation: 'printed' } });
    expect(await app.sql(`select state from request_charges where request_id = $1 and line = 'attestation'`, [stamped.id])).toEqual([{ state: 'settled' }]);
    expect(await app.sql('select outcome from attestations where request_id = $1', [stamped.id])).toEqual([{ outcome: 'printed' }]);
    expect((await attest('no_sign_of_printing')).body).toEqual({ error: 'ERR_TRANSITION_INVALID' });
  });
});

describe('the steps of an envelope', () => {
  it('refuse staff without the claim and a frozen account\'s request, writing nothing', async () => {
    const { live, account } = await arrange(631);
    const scanned = await createStamped(live);
    const opened = await open([scanned.pdf]);
    const crops = await cropsFor(scanned);
    for (const [path, body] of [['match', { crops }], ['finish', {}]] as const) {
      expect((await callStaff(STAFF.colleague, `/intakes/${opened}/${path}`, body)).body, path).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    }
    expect(await app.sql('select scan_page from intake_pages where intake_id = $1', [opened])).toEqual([]);
    await putBack(opened);

    const attesting = await createStamped(live, 1, { form: { attestation: 'true' } });
    const { intake } = await scan([attesting]);
    const entries = await countCustody(attesting.id);
    expect((await review(intake, attesting.id, { by: STAFF.colleague })).body).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect((await callStaff(STAFF.colleague, `/intakes/${intake}/requests/${attesting.id}`)).body).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    await insertGeneratedRow(app.sql, accountFreezesTable, generateAccountFreeze({ accountID: account.accountID }, createRng(631)));
    expect((await review(intake, attesting.id)).body).toEqual({ error: 'ERR_ACCOUNT_FROZEN' });
    await app.sql('delete from account_freezes where account_id = $1', [account.accountID]);
    expect(await countCustody(attesting.id)).toBe(entries);
    expect(await readRequest(live, attesting.id)).toMatchObject({ status: 'processing', status_detail: 'received' });

    await reviewed(intake, attesting.id);
    const reviewedEntries = await countCustody(attesting.id);
    expect((await callStaff(STAFF.colleague, `/intakes/${intake}/attest`, { request_id: attesting.id, outcome: 'printed' })).body)
      .toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect(await countCustody(attesting.id)).toBe(reviewedEntries);
  });

  it('refuse an admin\'s reopen to staff, and every step to someone with no role', async () => {
    const { live } = await arrange(632);
    const stamped = await createStamped(live, 1);
    const { intake } = await scan([stamped]);
    await reviewed(intake, stamped.id);
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}/shred`, { request_id: stamped.id })).body).toEqual({ intake_state: 'completed' });
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}/reopen`, {})).body).toEqual({ error: 'ERR_STAFF_ROLE_REQUIRED' });
    expect((await callStaff(STAFF.admin, `/intakes/${intake}/reopen`, {})).status).toBe(200);
    expect(await app.sql('select subject_id from audit_events where action = $1', [AUDIT_STAFF_INTAKE_REOPENED])).toEqual([{ subject_id: intake }]);
    // Its paper is gone, so putting it back closes it.
    expect((await callStaff(STAFF.admin, `/intakes/${intake}/release`, {})).status).toBe(200);
    expect(await app.sql('select state, assigned_to, closed_at is not null as closed from intakes where id = $1', [intake]))
      .toEqual([{ state: 'completed', assigned_to: null, closed: true }]);

    const request = { request_id: stamped.id };
    const [crop] = await cropsFor(stamped);
    const steps: readonly (readonly [string, unknown])[] = [
      ['', undefined], [`/${intake}`, undefined], [`/${intake}/requests/${stamped.id}`, undefined], [`/${intake}/claim`, {}], [`/${intake}/release`, {}],
      [`/${intake}/match`, { crops: [crop] }], [`/${intake}/hint`, { scan_page: 1, hint: '0000-0000', request_id: stamped.id }], [`/${intake}/finish`, {}],
      [`/${intake}/review`, { ...request, answer: 'signed', blank_fields: [] }], [`/${intake}/attest`, { ...request, outcome: 'printed' }], [`/${intake}/reopen`, {}],
      [`/${intake}/file`, { ...request, sleeve: 'A-001' }], [`/${intake}/shred`, request], [`/${intake}/file_sheet`, undefined],
    ];
    for (const [path, body] of steps) expect((await callStaff(STAFF.nobody, `/intakes${path}`, body)).body, path).toEqual({ error: 'ERR_STAFF_ROLE_REQUIRED' });
  });
});
