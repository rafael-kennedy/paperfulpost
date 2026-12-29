// Pins where each stored document lives and what its ciphertext is bound
// to. Every expected object key and sealing context below is written out
// as a literal and opened with the vault client directly, never through
// the code that sealed it, so a change to a binding fails here even when
// seal and open change together. A changed binding would leave every
// document already stored unreadable.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { makeOneFontPDF } from '@/test-utils/make-font-pdf';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient } from '@/test-utils/test-client';
import { openBytes, type DocumentSealingContext } from '@/vault/vault-contract';

const app = useTestApp();

const SCRIPTED_URL = 'https://documents.caller-fixture.net/scripted.pdf';
const HELVETICA = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
// A script sends a file to the full rewrite, so it is stamped whole.
const SCRIPT = '<< /S /JavaScript /JS (synthetic-script) >>';

type KeyRow = { data_key_wrapped: string; key_version: number };
type RequestRow = KeyRow & { file_id: string; stamped_object_key: string; stamped_layout: string; letter_object_key: string | null; result_scan_file_id: string | null };

async function readRequest(id: string): Promise<RequestRow> {
  const rows = await app.sql<RequestRow>(
    'select data_key_wrapped, key_version, file_id, stamped_object_key, stamped_layout, letter_object_key, result_scan_file_id from requests where id = $1', [id]);
  if (rows[0] === undefined) throw new TypeError('no such request');
  return rows[0];
}

async function readFile(id: string): Promise<KeyRow & { object_key: string; skeleton_object_key: string | null }> {
  const rows = await app.sql<KeyRow & { object_key: string; skeleton_object_key: string | null }>(
    'select data_key_wrapped, key_version, object_key, skeleton_object_key from files where id = $1', [id]);
  if (rows[0] === undefined) throw new TypeError('no such file');
  return rows[0];
}

async function open(objectKey: string, context: DocumentSealingContext): Promise<Uint8Array> {
  const stored = app.blobs.objects.get(objectKey);
  if (stored === undefined) throw new TypeError(`nothing stored at ${objectKey}`);
  return openBytes(app.vault, context, stored.bytes);
}

describe('sealing bindings', () => {
  it('stores each document at its literal key, sealed to its literal account, mode, subject, kind and object ID', async () => {
    const context = startScenario(app, 611);
    await seedPriceList(context);
    const { accountID, testKey } = await seedAccount(context);
    const other = await seedAccount(context);
    const client = createTestClient(app, testKey.raw);

    // A mailed request from a clean multipart upload (stamped
    // incrementally), walked to completed so it has a letter and a scan.
    const clean = makePlainPDF(2);
    const form = new FormData();
    form.set('file', pdfBlob(clean));
    form.set('signer[name]', 'Test Signer');
    form.set('delivery', 'mail');
    form.set('signer[address][line1]', '1 Synthetic Way');
    form.set('signer[address][city]', 'Testville');
    form.set('signer[address][state]', 'KY');
    form.set('signer[address][postal_code]', '40403');
    const mailed = await client.post('/v1/signature_requests', { form });
    expect(mailed.status, JSON.stringify(mailed.body)).toBe(201);
    const mailedID = String(mailed.body['id']);
    await app.tasks.drain();
    const advanced = await client.post(`/v1/test_helpers/signature_requests/${mailedID}/advance`, { json: { status: 'completed' } });
    expect(advanced.status, JSON.stringify(advanced.body)).toBe(200);

    // A request whose file comes by URL and takes the full rewrite.
    const scripted = makeOneFontPDF(HELVETICA, 'BT /F1 12 Tf 72 720 Td (hello) Tj ET', [SCRIPT]);
    app.fetcher.handlers.set(SCRIPTED_URL, () => new Response(new Uint8Array(scripted), { headers: { 'content-type': 'application/pdf' } }));
    const byURL = await client.post('/v1/signature_requests', { json: { file: SCRIPTED_URL, signer: { name: 'Test Signer' } } });
    expect(byURL.status, JSON.stringify(byURL.body)).toBe(201);
    const byURLID = String(byURL.body['id']);

    const first = await readRequest(mailedID);
    const second = await readRequest(byURLID);
    expect([first.stamped_layout, second.stamped_layout]).toEqual(['incremental', 'whole']);
    const firstFile = await readFile(first.file_id);
    const secondFile = await readFile(second.file_id);
    const scanID = first.result_scan_file_id ?? '';
    const scanFile = await readFile(scanID);
    const root = `documents/test/${accountID}`;

    // Where each object is.
    expect({
      original: firstFile.object_key, skeleton: firstFile.skeleton_object_key, stamped: first.stamped_object_key, letter: first.letter_object_key,
      scan: scanFile.object_key, wholeOriginal: secondFile.object_key, wholeSkeleton: secondFile.skeleton_object_key, wholeStamped: second.stamped_object_key,
    }).toEqual({
      original: `${root}/${first.file_id}`, skeleton: `${root}/${first.file_id}/skeleton`, stamped: `${root}/${mailedID}/stamped`, letter: `${root}/${mailedID}/letter`,
      scan: `${root}/${scanID}`, wholeOriginal: `${root}/${second.file_id}`, wholeSkeleton: null, wholeStamped: `${root}/${byURLID}/stamped`,
    });
    expect([...app.blobs.objects.keys()].sort()).toEqual([
      `${root}/${first.file_id}`, `${root}/${first.file_id}/skeleton`, `${root}/${mailedID}/stamped`, `${root}/${mailedID}/letter`,
      `${root}/${scanID}`, `${root}/${second.file_id}`, `${root}/${byURLID}/stamped`,
    ].sort());

    // What each object is sealed to. A file's documents are under the
    // file's key with the file as subject; a request's under the request's.
    const fileContext = (fileID: string, key: KeyRow, kind: 'original' | 'skeleton' | 'result_scan'): DocumentSealingContext => ({
      accountID, mode: 'test', subjectID: fileID, dataKeyWrapped: key.data_key_wrapped, keyVersion: key.key_version, document: { kind, objectID: fileID },
    });
    const requestContext = (requestID: string, key: KeyRow, kind: 'stamped' | 'letter'): DocumentSealingContext => ({
      accountID, mode: 'test', subjectID: requestID, dataKeyWrapped: key.data_key_wrapped, keyVersion: key.key_version,
      document: { kind, objectID: `${root}/${requestID}/${kind}` },
    });
    expect(await open(`${root}/${first.file_id}`, fileContext(first.file_id, firstFile, 'original'))).toEqual(clean);
    expect((await open(`${root}/${first.file_id}/skeleton`, fileContext(first.file_id, firstFile, 'skeleton'))).length).toBeGreaterThan(0);
    expect((await open(`${root}/${mailedID}/stamped`, requestContext(mailedID, first, 'stamped'))).length).toBeGreaterThan(0);
    expect((await open(`${root}/${mailedID}/letter`, requestContext(mailedID, first, 'letter'))).length).toBeGreaterThan(0);
    expect((await open(`${root}/${scanID}`, fileContext(scanID, scanFile, 'result_scan'))).length).toBeGreaterThan(0);
    expect(await open(`${root}/${second.file_id}`, fileContext(second.file_id, secondFile, 'original'))).toEqual(scripted);
    expect((await open(`${root}/${byURLID}/stamped`, requestContext(byURLID, second, 'stamped'))).length).toBeGreaterThan(0);

    // The bindings refuse: another kind, and another account.
    await expect(open(`${root}/${mailedID}/stamped`, { ...requestContext(mailedID, first, 'stamped'), document: { kind: 'original', objectID: `${root}/${mailedID}/stamped` } })).rejects.toThrow();
    await expect(open(`${root}/${first.file_id}`, { ...fileContext(first.file_id, firstFile, 'original'), accountID: other.accountID })).rejects.toThrow();
  }, 60_000);
});
