// @smoke: the staff console's screens against the full local stack (pnpm
// dev), one envelope from pickup to shred, with axe on each screen. The
// admin grants a witness and works a new test account; the verifier checks
// each page beside the stamped one, its fields outlined, and corrects one
// check; the attester records the attestation; the custodian shreds before
// the witness; an envelope that matches nothing is claimed, searched and
// sent back. Each run makes its own request and leaves no claim.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { z } from 'zod';

const API = 'http://localhost:8787';
const CONSOLE = 'http://localhost:8792/';
const WITNESS = 'witness.e2e@example.com';

function copy(text: string): string {
  return `[Placeholder: ${text}]`;
}

async function expectNoViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
}

async function makeSamplePDF(): Promise<Uint8Array<ArrayBuffer>> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.TimesRoman);
  const page = document.addPage([612, 792]);
  page.drawText('Example Holdings Test Co: synthetic agreement', { x: 72, y: 700, size: 18, font });
  page.drawText('Signature: {{sign}}', { x: 72, y: 300, size: 12, font });
  return new Uint8Array(await document.save());
}

async function openEnvelope(page: Page, scanPath: string): Promise<void> {
  await page.goto(`${CONSOLE}#/pickup`);
  await page.getByLabel(copy('mailbox')).fill('PO Box 100');
  await page.getByRole('button', { name: copy('log the pickup') }).click();
  await page.getByRole('link', { name: copy('new envelope') }).last().click();
  writeFileSync('tmp/console-envelope.pdf', await makeSamplePDF());
  await page.getByLabel(copy('choose the envelope image (PDF, JPEG or PNG)')).setInputFiles('tmp/console-envelope.pdf');
  await page.getByLabel(copy('choose the scan files (PDF, JPEG or PNG)')).setInputFiles(scanPath);
  await page.getByRole('button', { name: copy('open and match') }).click();
  await expect(page.getByRole('button', { name: copy('finish the scan') })).toBeVisible({ timeout: 60_000 });
}

async function createSignedScan(page: Page, liveKey: string): Promise<string> {
  const form = new FormData();
  form.set('file', new Blob([await makeSamplePDF()], { type: 'application/pdf' }), 'agreement.pdf');
  form.set('signer[name]', 'Test Signer');
  form.set('attestation', 'true');
  const created = await fetch(`${API}/v1/signature_requests`, { method: 'POST', body: form, headers: { authorization: `Bearer ${liveKey}` } });
  const body: unknown = await created.json();
  expect(created.status, JSON.stringify(body)).toBe(201);
  const { id, signer_url: signerURL } = z.object({ id: z.string(), signer_url: z.string() }).parse(body);
  await page.goto(signerURL);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: copy('download button') }).click();
  writeFileSync('tmp/console-stamped.pdf', readFileSync(await (await downloading).path()));
  const simulated = spawnSync(process.execPath, ['scripts/simulate-scan.ts', 'tmp/console-stamped.pdf', 'tmp/console-scan.pdf', id, '7'], { encoding: 'utf8' });
  expect(simulated.status, simulated.stderr).toBe(0);
  return id;
}

// Grants a second staff member, who witnesses the shred, and works a new
// test account through suspension.
async function workAdminScreen(page: Page): Promise<string> {
  await page.goto(`${CONSOLE}#/admin`);
  await page.getByLabel(copy('staff email')).fill(WITNESS);
  await page.getByRole('button', { name: copy('grant role') }).click();
  const member = page.getByRole('row').filter({ hasText: WITNESS });
  await expect(member).toBeVisible();
  const witnessID = await member.getByRole('cell').first().innerText();
  await page.getByLabel(copy('account name')).fill('Console Smoke Test Co');
  await page.getByRole('button', { name: copy('create test account') }).click();
  await expect(page.getByTestId('revealed-secret')).toContainText('pfp_test_');
  const account = /acct_[A-Za-z0-9]+/u.exec(await page.getByText(/test key of acct_/u).innerText())?.[0] ?? '';
  await page.getByLabel(copy('account ID')).fill(account);
  await page.getByRole('button', { name: copy('suspend account') }).click();
  await expect(page.getByText(copy('done'))).toBeVisible();
  await page.getByRole('button', { name: copy('lift suspension') }).click();
  await expect(page.getByText(copy('done'))).toBeVisible();
  await expectNoViolations(page);
  return witnessID;
}

test('@smoke the staff console takes one envelope from pickup to shred, each screen passing axe', async ({ page }) => {
  test.setTimeout(240_000);
  const { liveKey } = z.object({ liveKey: z.string() }).parse(JSON.parse(readFileSync('tmp/local-seed.json', 'utf8')));
  const id = await createSignedScan(page, liveKey);
  const witnessID = await workAdminScreen(page);

  await openEnvelope(page, 'tmp/console-scan.pdf');
  await expectNoViolations(page);
  await page.getByRole('button', { name: copy('finish the scan') }).click();
  await page.getByRole('button', { name: copy('claim for the next step') }).click();

  // The check: the scanned page beside the stamped one, the field outlined
  // on it, both drawn by the sandboxed renderer.
  const stamped = page.getByRole('img', { name: /as stamped/u });
  await expect(stamped).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('img', { name: /as received/u })).toBeVisible();
  await expect(stamped.locator('[data-field="1"] rect')).toHaveCount(1);
  await page.screenshot({ path: 'tmp/console-check.png', fullPage: true });
  await page.getByRole('button', { name: copy('content matches') }).click();
  await page.getByRole('button', { name: copy('signed'), exact: true }).click();
  await expect(page.getByRole('button', { name: copy('tick again') })).toHaveCount(2);
  await expectNoViolations(page);
  await page.getByRole('button', { name: copy('Accept and complete') }).click();

  // One correction of a decided check, then the step is handed on.
  await page.getByRole('button', { name: copy(`correct the checks of ${id}`) }).click();
  const correction = page.getByRole('button', { name: copy('record the correction') }).last();
  await page.getByLabel(copy('new value')).last().selectOption('alternative_method');
  await page.getByLabel(copy('reason')).last().selectOption('miskeyed');
  await correction.click();
  await expect(page.getByText(copy('field 1 on page 1: [Placeholder: alternative method]'))).toBeVisible();
  await page.getByRole('button', { name: copy('submit this step') }).click();
  await expect(page.getByText(copy('step submitted, next step: attest'))).toBeVisible();

  await page.goto(`${CONSOLE}#/`);
  await page.getByRole('row').filter({ hasText: copy('attest') }).first().getByRole('button', { name: copy('claim') }).click();
  await expect(page.getByRole('img', { name: /as stamped/u })).toBeVisible({ timeout: 60_000 });
  await page.getByLabel(copy('I examined the original paper')).check();
  await page.getByLabel(copy('pen impression in the paper')).check();
  await page.getByLabel(copy('finding')).selectOption('no_sign_of_printing');
  await expectNoViolations(page);
  await page.getByRole('button', { name: copy('record the attestation') }).click();
  await expect(page.getByRole('button', { name: copy('record the attestation') })).toHaveCount(0);
  await page.getByRole('button', { name: copy('submit this step') }).click();
  await expect(page.getByText(copy('step submitted, next step: file'))).toBeVisible();

  await page.goto(`${CONSOLE}#/`);
  await page.getByRole('row').filter({ hasText: copy('file') }).first().getByRole('button', { name: copy('claim') }).click();
  await page.getByLabel(copy('witness staff ID')).fill(witnessID);
  await expectNoViolations(page);
  await page.getByRole('button', { name: copy('shred'), exact: true }).click();
  await page.getByRole('button', { name: copy('shred now, the witness is watching') }).click();
  await expect(page.getByText(copy('intake closed: completed'))).toBeVisible();

  for (const [path, heading] of [['#/shred', 'shred list'], ['#/releases', 'releases']] as const) {
    await page.goto(`${CONSOLE}${path}`);
    await expect(page.getByRole('heading', { name: copy(heading) })).toBeVisible();
    await expectNoViolations(page);
  }

  // An envelope that matches nothing: claimed, searched and sent back.
  writeFileSync('tmp/console-unmatched.pdf', await makeSamplePDF());
  await openEnvelope(page, 'tmp/console-unmatched.pdf');
  await page.getByRole('button', { name: copy('finish the scan') }).click();
  await expect(page.getByText(copy('scan finished: unmatched'))).toBeVisible();
  await page.goto(`${CONSOLE}#/unmatched`);
  const envelope = page.locator('[data-intake]').last();
  await envelope.getByRole('button', { name: copy('claim') }).click();
  await envelope.getByLabel(copy('signer full name, exactly')).fill('Nobody Synthetic');
  await envelope.getByLabel(copy('page count')).fill('1');
  await envelope.getByRole('button', { name: copy('search') }).click();
  await expect(envelope.getByText(copy('no request matches'))).toBeVisible();
  await expectNoViolations(page);
  const intakeID = await envelope.getAttribute('data-intake');
  await envelope.getByRole('button', { name: copy('send back to scan') }).click();
  await expect(page.locator(`[data-intake="${intakeID ?? ''}"]`)).toHaveCount(0);
});
