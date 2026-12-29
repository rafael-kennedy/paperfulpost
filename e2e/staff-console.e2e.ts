// @smoke: the staff console's screens against the full local stack (pnpm
// dev), one envelope from opening to shred in one claim, signed in as an
// admin with no other role, with axe on each screen. They grant a role and
// work a new test account; look at the pages beside the stamped ones, the
// fields outlined; answer, change the answer, record the look at the ink
// and shred the paper; an envelope that matches nothing is claimed,
// searched and sent back. Each run makes its own request and leaves no
// claim.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { z } from 'zod';
import { readE2ECopy } from '@/test-utils/read-e2e-copy';

const API = 'http://localhost:8787';
const CONSOLE = 'http://localhost:8792/';
const GRANTEE = 'grantee.e2e@example.com';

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
  await page.goto(`${CONSOLE}#/envelope`);
  writeFileSync('tmp/console-envelope.pdf', await makeSamplePDF());
  await page.getByLabel(copy('choose the envelope image (PDF, JPEG or PNG)')).setInputFiles('tmp/console-envelope.pdf');
  await page.getByLabel(readE2ECopy('COPY_INTAKE_UPLOAD')).setInputFiles(scanPath);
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
  await page.getByRole('button', { name: readE2ECopy('COPY_SIGNER_DOWNLOAD') }).click();
  writeFileSync('tmp/console-stamped.pdf', readFileSync(await (await downloading).path()));
  const simulated = spawnSync(process.execPath, ['scripts/simulate-scan.ts', 'tmp/console-stamped.pdf', 'tmp/console-scan.pdf', id, '7'], { encoding: 'utf8' });
  expect(simulated.status, simulated.stderr).toBe(0);
  return id;
}

// Grants a staff member a role, and works a new test account through
// suspension.
async function workAdminScreen(page: Page): Promise<void> {
  await page.goto(`${CONSOLE}#/admin`);
  await page.getByLabel(copy('staff email')).fill(GRANTEE);
  await page.getByRole('button', { name: copy('grant role') }).click();
  await expect(page.getByRole('row').filter({ hasText: GRANTEE })).toBeVisible();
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
}

test('@smoke the staff console takes one envelope from opening to shred, each screen passing axe', async ({ page }) => {
  test.setTimeout(240_000);
  const { liveKey } = z.object({ liveKey: z.string() }).parse(JSON.parse(readFileSync('tmp/local-seed.json', 'utf8')));
  const id = await createSignedScan(page, liveKey);
  await workAdminScreen(page);

  await openEnvelope(page, 'tmp/console-scan.pdf');
  await expectNoViolations(page);
  await page.getByRole('button', { name: copy('finish the scan') }).click();

  // The review: the scanned page beside the stamped one, the field outlined
  // on it, both drawn by the sandboxed renderer.
  const stamped = page.getByRole('img', { name: /as stamped/u });
  await expect(stamped).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('img', { name: /as received/u })).toBeVisible();
  await expect(stamped.locator('[data-field="1"] rect')).toHaveCount(1);
  await page.screenshot({ path: 'tmp/console-check.png', fullPage: true });
  const answer = page.getByLabel(copy('answer for these pages'));
  const save = page.getByRole('button', { name: copy('save the answer') });
  await answer.selectOption('blank_field');
  await expect(save).toBeDisabled();
  await page.getByLabel(copy('field 1 on page 1 is blank')).check();
  await expectNoViolations(page);
  await save.click();

  // The answer changed, which sends the request on to the look at the ink.
  await page.getByRole('button', { name: copy(`change the answer for ${id}`) }).click();
  await expect(answer).toHaveValue('blank_field');
  await answer.selectOption('signed');
  await save.click();
  await expect(stamped).toBeVisible({ timeout: 60_000 });
  await page.getByLabel(copy('finding')).selectOption('no_sign_of_printing');
  await expectNoViolations(page);
  await page.getByRole('button', { name: copy('record the attestation') }).click();

  await expectNoViolations(page);
  await page.getByRole('button', { name: copy('shred'), exact: true }).click();
  await page.getByRole('button', { name: copy('shred now') }).click();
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
