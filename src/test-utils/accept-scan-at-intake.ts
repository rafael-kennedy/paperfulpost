// The staff console's side of a returned page, signed in as the seeded
// staff member: the envelope is opened with the scan, every page
// matched by its QR code and the scan finished (split); its pages are
// answered as all signed, and the envelope put back.
import { writeFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { makeSamplePDF } from '@/test-utils/make-sample-pdf';
import { readE2ECopy } from '@/test-utils/read-e2e-copy';

const CONSOLE = 'http://localhost:8792/';
const ENVELOPE = '[Placeholder: choose the envelope image (PDF, JPEG or PNG)]';
const UPLOAD = readE2ECopy('COPY_INTAKE_UPLOAD');
const OPEN_ENVELOPE = '[Placeholder: open and match]';
const FINISH_SCAN = '[Placeholder: finish the scan]';
const ANSWER = '[Placeholder: answer for these pages]';
const SAVE_ANSWER = '[Placeholder: save the answer]';
const PUT_BACK = '[Placeholder: put the envelope back]';

export async function acceptScanAtIntake(page: Page, returned: { readonly requestID: string; readonly scan: Buffer }): Promise<void> {
  await page.goto(`${CONSOLE}#/envelope`);
  writeFileSync('tmp/intake-envelope.pdf', await makeSamplePDF());
  await page.getByLabel(ENVELOPE).setInputFiles('tmp/intake-envelope.pdf');
  await page.getByLabel(UPLOAD).setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: returned.scan });
  await page.getByRole('button', { name: OPEN_ENVELOPE }).click();
  await expect(page.getByText(`request ${returned.requestID}, 0 pages not matched`)).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: FINISH_SCAN }).click();
  await page.getByLabel(ANSWER).selectOption('signed');
  await page.getByRole('button', { name: SAVE_ANSWER }).click();
  await expect(page.getByRole('button', { name: SAVE_ANSWER })).toHaveCount(0);
  await page.getByRole('button', { name: PUT_BACK }).click();
  await expect(page.getByRole('status')).toBeVisible();
}
