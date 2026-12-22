// The checks of a split intake through the staff app: fields drawn on the
// stamped page through the stamp transform, the content and field checks
// and the outcome they lead to, corrections that cure a request and fire
// signature_request.corrected, the attester's look and its charge, and the
// claim and frozen-account refusals of every check step.
import { describe, expect, it } from 'vitest';
import { accountFreezesTable } from '@/accounts/accounts-schema';
import { generateAccountFreeze } from '@/accounts/generate-account-freeze';
import { AUDIT_STAFF_INTAKE_REOPENED } from '@/audit/audit-shared';
import { findDerivedScanPage, placeFieldOnStampedPage, type CheckSheet, type IntakeAnswer } from '@/intake/intake-shared';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { countDarkPixels } from '@/test-utils/count-dark-pixels';
import { createIntakeFixtures, cropsFor, STAFF } from '@/test-utils/create-intake-fixtures';
import { makeCornerPDF } from '@/test-utils/make-documents';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();
const { arrange, createStamped, callStaff, open, scan, checkAll, readRequest, eventTypes } = createIntakeFixtures(app);

const CHECKLIST = { pen_impression: false, surface_ink: false, varying_pressure: false, no_toner_sheen: false, examined_original: true };

// The latest custody entry of the type, of one scan page when given.
async function lastSeq(requestID: string, type: string, scanPage?: number): Promise<number> {
  const [row] = await app.sql<{ seq: number }>(`select max(seq)::int as seq from custody_events where request_id = $1 and type = $2
    and ($3::int is null or (body->>'scan_page')::int = $3)`, [requestID, type, scanPage ?? null]);
  return row?.seq ?? 0;
}

async function countCustody(requestID: string): Promise<number> {
  const [row] = await app.sql<{ entries: number }>('select count(*)::int as entries from custody_events where request_id = $1', [requestID]);
  return row?.entries ?? 0;
}

describe('the field check', () => {
  it('draws a field of a page stamped at 96% where the stamped PDF draws it', async () => {
    const { live } = await arrange(601);
    const corner = (x: number, y: number) => ({ text: 'Synthetic corner text', x, y });
    // Every corner taken, so the page shrinks; a dark box where the field is.
    const pdf = await makeCornerPDF([{ texts: [corner(470, 40), corner(30, 40), corner(470, 740), corner(30, 740)], fills: [[200, 300, 180, 40]] }]);
    const rect = { page: '1', x: '200', y: '300', width: '180', height: '40' };
    const stamped = await createStamped(live, 1, { pdf, form: Object.fromEntries(Object.entries(rect).map(([key, value]) => [`signature_fields[0][${key}]`, value])) });
    const { intake } = await scan([stamped]);
    await callStaff(STAFF.verifier, `/intakes/${intake}/claim`, {});
    const sheet = await callStaff(STAFF.verifier, `/intakes/${intake}/requests/${stamped.id}`);
    expect(sheet.status, JSON.stringify(sheet.body)).toBe(200);
    const [field] = (sheet.body['fields'] as Parameters<typeof placeFieldOnStampedPage>[0][]);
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

describe('the outcome from the checks', () => {
  it('refuses an outcome before every check, sends a differing page and then a blank field to requires_action, and cures each by a correction that fires corrected', async () => {
    const { live, staffIDs } = await arrange(611);
    const stamped = await createStamped(live);
    const { intake } = await scan([stamped]);
    await callStaff(STAFF.verifier, `/intakes/${intake}/claim`, {});
    const early = await callStaff(STAFF.verifier, `/intakes/${intake}/outcome`, { request_id: stamped.id, outcome: 'signed' });
    expect([early.status, early.body]).toEqual([409, { error: 'ERR_CHECKS_INCOMPLETE' }]);
    const sheet = await checkAll(intake, stamped.id, { content: (page) => (page === 1 ? 'differs' : 'matches'), field: () => 'blank' });
    // The sheet names the entry a correction of each result would name.
    const read = (await callStaff(STAFF.verifier, `/intakes/${intake}/requests/${stamped.id}`)).body as CheckSheet;
    expect(read.fields.map((one) => one.seq)).toEqual([await lastSeq(stamped.id, 'field.checked')]);
    expect(read.pages.map((one) => one.seq)).toEqual(await Promise.all(read.pages.map(async (one) => lastSeq(stamped.id, 'content.checked', one.scan_page))));
    await callStaff(STAFF.verifier, `/intakes/${intake}/outcome`, { request_id: stamped.id, outcome: 'signed' });
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'requires_action', status_detail: 'content_mismatch' });
    expect((await callStaff(STAFF.verifier, `/intakes/${intake}/submit`, {})).body).toEqual({ step: 'file' });

    // The claim is gone: a correction is refused until an admin re-opens
    // the intake for the verifier.
    const [page] = sheet.pages.filter((one) => one.page === 1);
    const contentFix = {
      request_id: stamped.id, seq: await lastSeq(stamped.id, 'content.checked', page?.scan_page),
      correction: { field: 'content_result', scan_page: page?.scan_page, value: 'matches' }, reason: 'miskeyed',
    };
    expect((await callStaff(STAFF.verifier, `/intakes/${intake}/correct`, contentFix)).body).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect((await callStaff(STAFF.verifier, `/intakes/${intake}/reopen`, { staff_id: staffIDs.get('verifier') })).body).toEqual({ error: 'ERR_STAFF_ROLE_REQUIRED' });
    expect((await callStaff(STAFF.admin, `/intakes/${intake}/reopen`, { staff_id: staffIDs.get('verifier') })).status).toBe(200);
    expect(await app.sql('select subject_id from audit_events where action = $1', [AUDIT_STAFF_INTAKE_REOPENED])).toEqual([{ subject_id: intake }]);

    // The page fixed, the blank field is next.
    const fixed = await callStaff(STAFF.verifier, `/intakes/${intake}/correct`, contentFix);
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'requires_action', status_detail: 'blank_field' });
    const [field] = sheet.fields;
    const fieldFix = {
      request_id: stamped.id, seq: await lastSeq(stamped.id, 'field.checked'),
      correction: { field: 'field_result', position: field?.position, value: 'signed' }, reason: 'wrong_field_result',
    };
    expect((await callStaff(STAFF.verifier, `/intakes/${intake}/correct`, fieldFix)).status).toBe(200);
    expect(await readRequest(live, stamped.id)).toMatchObject({
      status: 'completed', result: { outcome: 'signed', attestation: null }, signature_fields: [{ result: 'signed' }],
    });
    expect(await eventTypes(stamped.id)).toEqual([
      'signature_request.created', 'signature_request.updated', 'signature_request.requires_action',
      'signature_request.corrected', 'signature_request.requires_action', 'signature_request.corrected', 'signature_request.completed',
    ]);
    // A corrected result's next correction names the correction.
    const after = (await callStaff(STAFF.verifier, `/intakes/${intake}/requests/${stamped.id}`)).body as CheckSheet;
    expect(after.fields.map((one) => one.seq)).toEqual([await lastSeq(stamped.id, 'correction')]);
    // Both entries stay; each correction names the one it corrects.
    const corrections = await app.sql<{ corrects: number; field: string; previous: string }>(
      `select (body->>'corrects_seq')::int as corrects, body->>'field' as field, body->>'previous' as previous from custody_events
       where request_id = $1 and type = 'correction' order by seq`, [stamped.id]);
    expect(corrections).toEqual([
      { corrects: contentFix.seq, field: 'content_result', previous: 'differs' }, { corrects: fieldFix.seq, field: 'field_result', previous: 'blank' },
    ]);
  });

  it('completes a refusal at once and refunds the attestation it ordered', async () => {
    const { live } = await arrange(612);
    const stamped = await createStamped(live, 1, { form: { attestation: 'true' } });
    const { intake } = await scan([stamped]);
    await callStaff(STAFF.verifier, `/intakes/${intake}/claim`, {});
    await checkAll(intake, stamped.id, { field: () => 'blank' });
    await callStaff(STAFF.verifier, `/intakes/${intake}/outcome`, { request_id: stamped.id, outcome: 'refused' });
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'completed', result: { outcome: 'refused', attestation: null } });
    expect(await app.sql(`select state from request_charges where request_id = $1 and line = 'attestation'`, [stamped.id])).toEqual([{ state: 'refunded' }]);
  });
});

describe('the attestation', () => {
  it('waits for an attester after a signed check, refuses a frozen account, and completes printed as rejected with the line settled', async () => {
    const { live, account } = await arrange(621);
    const stamped = await createStamped(live, 1, { form: { attestation: 'true' } });
    const { intake } = await scan([stamped]);
    await callStaff(STAFF.verifier, `/intakes/${intake}/claim`, {});
    await checkAll(intake, stamped.id);
    await callStaff(STAFF.verifier, `/intakes/${intake}/outcome`, { request_id: stamped.id, outcome: 'signed' });
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'processing', status_detail: 'attesting' });
    expect((await callStaff(STAFF.verifier, `/intakes/${intake}/submit`, {})).body).toEqual({ step: 'attest' });
    expect((await callStaff(STAFF.verifier, `/intakes/${intake}/claim`, {})).body).toEqual({ error: 'ERR_STAFF_CLAIM_REFUSED' });
    expect((await callStaff(STAFF.attester, `/intakes/${intake}/claim`, {})).body).toMatchObject({ step: 'attest' });
    const attest = { request_id: stamped.id, checklist: CHECKLIST, outcome: 'printed' };
    expect((await callStaff(STAFF.attester, `/intakes/${intake}/attest`, { ...attest, checklist: { ...CHECKLIST, examined_original: false } })).status).toBe(400);

    const freeze = generateAccountFreeze({ accountID: account.accountID }, createRng(621));
    await insertGeneratedRow(app.sql, accountFreezesTable, freeze);
    const entries = await countCustody(stamped.id);
    expect((await callStaff(STAFF.attester, `/intakes/${intake}/attest`, attest)).body).toEqual({ error: 'ERR_ACCOUNT_FROZEN' });
    expect(await countCustody(stamped.id)).toBe(entries);
    await app.sql('delete from account_freezes where account_id = $1', [account.accountID]);

    const attested = await callStaff(STAFF.attester, `/intakes/${intake}/attest`, attest);
    expect(attested.status, JSON.stringify(attested.body)).toBe(200);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'completed', result: { outcome: 'rejected', attestation: 'printed' } });
    expect(await app.sql(`select state from request_charges where request_id = $1 and line = 'attestation'`, [stamped.id])).toEqual([{ state: 'settled' }]);
    expect(await app.sql('select outcome, checklist->>$2 as examined from attestations where request_id = $1', [stamped.id, 'examined_original']))
      .toEqual([{ outcome: 'printed', examined: 'true' }]);
  });
});

describe('the check steps', () => {
  it('refuse a verifier without the claim and a frozen account\'s request, writing nothing', async () => {
    const { live, account } = await arrange(631);
    const stamped = await createStamped(live);
    const { intake } = await scan([stamped]);
    await callStaff(STAFF.verifier, `/intakes/${intake}/claim`, {});
    const sheet = await checkAll(intake, stamped.id);
    const [page] = sheet.pages;
    const [field] = sheet.fields;
    const calls: readonly (readonly [string, unknown])[] = [
      ['content', { request_id: stamped.id, scan_page: page?.scan_page, result: 'differs' }],
      ['field', { request_id: stamped.id, position: field?.position, result: 'blank' }],
      ['outcome', { request_id: stamped.id, outcome: 'signed' }],
      ['correct', {
        request_id: stamped.id, seq: await lastSeq(stamped.id, 'field.checked'),
        correction: { field: 'field_result', position: field?.position, value: 'blank' }, reason: 'miskeyed',
      }],
    ];
    const entries = await countCustody(stamped.id);
    for (const [path, body] of calls) {
      expect((await callStaff(STAFF.everyone, `/intakes/${intake}/${path}`, body)).body, path).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    }
    expect((await callStaff(STAFF.everyone, `/intakes/${intake}/requests/${stamped.id}`)).body).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    await insertGeneratedRow(app.sql, accountFreezesTable, generateAccountFreeze({ accountID: account.accountID }, createRng(631)));
    for (const [path, body] of calls) {
      expect((await callStaff(STAFF.verifier, `/intakes/${intake}/${path}`, body)).body, path).toEqual({ error: 'ERR_ACCOUNT_FROZEN' });
    }
    expect(await countCustody(stamped.id)).toBe(entries);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'processing', status_detail: 'received', signature_fields: [{ result: 'signed' }] });
  });

  it('refuse scan, split review and attestation calls of the step\'s role without the claim, and a claim of another step\'s role, writing nothing', async () => {
    const { live, otherLive } = await arrange(632);
    const claim = async (email: string, intake: string) => (await callStaff(email, `/intakes/${intake}/claim`, {})).body;
    const pagesOf = async (intake: string) => app.sql('select scan_page from intake_pages where intake_id = $1', [intake]);

    // The scan step, its receiver's claim released by an admin.
    const scanned = await createStamped(live);
    const opened = await open([scanned.pdf]);
    expect((await callStaff(STAFF.admin, `/intakes/${opened}/release`, {})).status).toBe(200);
    expect(await claim(STAFF.verifier, opened)).toEqual({ error: 'ERR_STAFF_CLAIM_REFUSED' });
    expect((await callStaff(STAFF.receiver, `/intakes/${opened}/match`, { crops: await cropsFor(scanned) })).body).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect((await callStaff(STAFF.receiver, `/intakes/${opened}/finish`, {})).body).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect(await pagesOf(opened)).toEqual([]);

    // The split review of an envelope of two accounts.
    const one = await createStamped(live, 1);
    const two = await createStamped(otherLive, 1);
    const { intake: shared, outcome } = await scan([one, two]);
    expect(outcome).toBe('split_review');
    const sharedEntries = await countCustody(one.id);
    expect((await callStaff(STAFF.verifier, `/intakes/${shared}/split`, {})).body).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect(await countCustody(one.id)).toBe(sharedEntries);
    expect(await readRequest(live, one.id)).toMatchObject({ status: 'awaiting_signer' });

    // The attestation, waiting for an attester.
    const attesting = await createStamped(live, 1, { form: { attestation: 'true' } });
    const { intake } = await scan([attesting]);
    await callStaff(STAFF.verifier, `/intakes/${intake}/claim`, {});
    await checkAll(intake, attesting.id);
    await callStaff(STAFF.verifier, `/intakes/${intake}/outcome`, { request_id: attesting.id, outcome: 'signed' });
    expect((await callStaff(STAFF.verifier, `/intakes/${intake}/submit`, {})).body).toEqual({ step: 'attest' });
    expect(await claim(STAFF.receiver, intake)).toEqual({ error: 'ERR_STAFF_CLAIM_REFUSED' });
    const entries = await countCustody(attesting.id);
    expect((await callStaff(STAFF.attester, `/intakes/${intake}/attest`, { request_id: attesting.id, checklist: CHECKLIST, outcome: 'printed' })).body)
      .toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect(await countCustody(attesting.id)).toBe(entries);
    expect(await readRequest(live, attesting.id)).toMatchObject({ status: 'processing', status_detail: 'attesting' });
  });
});
