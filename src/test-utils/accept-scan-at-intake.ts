// The staff console's side of a returned page, signed in as the seeded
// staff member: a pickup is logged, the envelope opened with the scan,
// every page matched by its QR code and the scan finished (split); the
// intake is claimed for its check, every page's content and every field
// ticked, and accepted.
import { writeFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { makeSamplePDF } from '@/test-utils/make-sample-pdf';

const CONSOLE = 'http://localhost:8792/';
const BOX = '[Placeholder: mailbox]';
const LOG_PICKUP = '[Placeholder: log the pickup]';
const ENVELOPE = '[Placeholder: choose the envelope image (PDF, JPEG or PNG)]';
const UPLOAD = '[Placeholder: choose the scan files (PDF, JPEG or PNG)]';
const NEW_ENVELOPE = '[Placeholder: new envelope]';
const OPEN_ENVELOPE = '[Placeholder: open and match]';
const FINISH_SCAN = '[Placeholder: finish the scan]';
const CLAIM = '[Placeholder: claim for the next step]';
const ACCEPT = '[Placeholder: Accept and complete]';
const CONTENT_MATCHES = '[Placeholder: content matches]';
const FIELD_SIGNED = '[Placeholder: signed]';
const SUBMIT = '[Placeholder: submit this step]';

export async function acceptScanAtIntake(page: Page, returned: { readonly requestID: string; readonly scan: Buffer }): Promise<void> {
  await page.goto(`${CONSOLE}#/pickup`);
  await page.getByLabel(BOX).fill('PO Box 100');
  await page.getByRole('button', { name: LOG_PICKUP }).click();
  writeFileSync('tmp/intake-envelope.pdf', await makeSamplePDF());
  await page.getByRole('link', { name: NEW_ENVELOPE }).last().click();
  await page.getByLabel(ENVELOPE).setInputFiles('tmp/intake-envelope.pdf');
  await page.getByLabel(UPLOAD).setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: returned.scan });
  await page.getByRole('button', { name: OPEN_ENVELOPE }).click();
  await expect(page.getByText(`request ${returned.requestID}, 0 pages not matched`)).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: FINISH_SCAN }).click();
  await page.getByRole('button', { name: CLAIM }).click();
  // The verifier ticks each page's content and each field; each tick
  // takes its buttons away.
  for (const name of [CONTENT_MATCHES, FIELD_SIGNED]) {
    const buttons = page.getByRole('button', { name, exact: true });
    await expect(buttons.first()).toBeVisible();
    for (let left = await buttons.count(); left > 0; left -= 1) {
      await buttons.first().click();
      await expect(buttons).toHaveCount(left - 1);
    }
  }
  await page.getByRole('button', { name: ACCEPT }).click();
  await expect(page.getByRole('button', { name: ACCEPT })).toHaveCount(0);
  await page.getByRole('button', { name: SUBMIT }).click();
  await expect(page.getByRole('status')).toBeVisible();
}
