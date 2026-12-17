// @critical: the signer's side of a request, in a browser against the full
// local stack (pnpm dev). A test request is created through the API; its
// signer page opens at top level and inside a stand-in embedder, passes an
// accessibility scan (WCAG 2.2 AA), and downloads the stamped PDF. The
// page posts its messages only to the stored embed origin, and a page on
// any other origin cannot frame it. Each run creates its own request, so
// the test can run again against the same stack.
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Download, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { z } from 'zod';
import { readE2ECopy } from '@/test-utils/read-e2e-copy';

const API = 'http://localhost:8787';
const EMBEDDER = 'http://localhost:5173/e2e/embed-example.html';
// The same file on another origin, which the seed never stored.
const STRANGER = 'http://127.0.0.1:5173/e2e/embed-example.html';
const TITLE = readE2ECopy('COPY_SIGNER_TITLE');
const DOWNLOAD = readE2ECopy('COPY_SIGNER_DOWNLOAD');
const DOWNLOAD_FAILED = readE2ECopy('COPY_SIGNER_DOWNLOAD_FAILED');

// Two synthetic pages, the second with a {{sign}} tag.
async function makeSamplePDF(): Promise<Uint8Array<ArrayBuffer>> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.TimesRoman);
  for (const number of [1, 2]) {
    const page = document.addPage([612, 792]);
    page.drawText('Sample Agreement (synthetic)', { x: 72, y: 700, size: 20, font });
    for (let line = 0; line < 20; line += 1) {
      page.drawText(`Clause ${String(number)}.${String(line + 1)}: the parties agree to the synthetic terms in this sample paragraph.`, { x: 72, y: 660 - line * 18, size: 11, font });
    }
    if (number === 2) page.drawText('Signature: {{sign}}', { x: 72, y: 200, size: 12, font });
  }
  return new Uint8Array(await document.save());
}

async function createRequest(): Promise<{ signerURL: string; pdfURL: string }> {
  const { testKey } = z.object({ testKey: z.string() }).parse(JSON.parse(readFileSync('tmp/local-seed.json', 'utf8')));
  const form = new FormData();
  form.set('file', new Blob([await makeSamplePDF()], { type: 'application/pdf' }), 'sample.pdf');
  form.set('signer[name]', 'Test Signer');
  const response = await fetch(`${API}/v1/signature_requests`, { method: 'POST', headers: { authorization: `Bearer ${testKey}` }, body: form });
  expect(response.status).toBe(201);
  const created = z.object({ signer_url: z.string(), pdf_url: z.string() }).parse(await response.json());
  return { signerURL: created.signer_url, pdfURL: created.pdf_url };
}

async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

async function expectPDF(download: Download): Promise<void> {
  const path = await download.path();
  expect(readFileSync(path).subarray(0, 5).toString('latin1')).toBe('%PDF-');
}

function readMessages(page: Page) {
  return page.locator('#messages li');
}

test('@critical a signer opens the page, passes the accessibility scan and downloads the stamped PDF', async ({ page, context }) => {
  const { signerURL } = await createRequest();
  await page.goto(signerURL);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
  // The token left the address bar and history at once.
  expect(page.url()).not.toContain('#');
  const cookie = (await context.cookies()).find((entry) => entry.name === 'pfp_signer');
  expect([cookie?.httpOnly, cookie?.sameSite, cookie?.path, cookie?.secure]).toEqual([true, 'Strict', '/signer', true]);
  await expectAccessible(page);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: DOWNLOAD }).click();
  await expectPDF(await downloading);
  // A reload keeps working on the cookie alone.
  await page.reload();
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
});

test('@critical a failed download keeps the signer on the page with the error notice', async ({ page }) => {
  const { signerURL } = await createRequest();
  await page.goto(signerURL);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
  const pageURL = page.url();
  // The files origin fails as it did on a cold stack (verify-13, V13-6).
  await page.route('http://localhost:8789/d/**', async (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal_error"}}' }));
  await page.getByRole('button', { name: DOWNLOAD }).click();
  await expect(page.getByText(DOWNLOAD_FAILED)).toBeVisible();
  expect(page.url()).toBe(pageURL);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
});

test('@critical embedded, the page posts only to the stored origin and sets no cookie', async ({ page, context }) => {
  const { signerURL } = await createRequest();
  await page.goto(`${EMBEDDER}#signer=${encodeURIComponent(signerURL)}`);
  const frame = page.frameLocator('#signer');
  await expect(frame.getByRole('heading', { name: TITLE })).toBeVisible();
  await expect(readMessages(page)).toHaveText([JSON.stringify({ origin: API, type: 'paperful:loaded' })]);
  const downloading = page.waitForEvent('download');
  await frame.getByRole('button', { name: DOWNLOAD }).click();
  await expectPDF(await downloading);
  await expect(readMessages(page)).toHaveText([
    JSON.stringify({ origin: API, type: 'paperful:loaded' }), JSON.stringify({ origin: API, type: 'paperful:downloaded' }),
  ]);
  expect((await context.cookies()).map((entry) => entry.name)).not.toContain('pfp_signer');
});

test('@critical a claimed origin that was never stored gets no messages', async ({ page }) => {
  const { signerURL } = await createRequest();
  await page.goto(`${EMBEDDER}?claim=${encodeURIComponent('https://elsewhere.example')}#signer=${encodeURIComponent(signerURL)}`);
  await expect(page.frameLocator('#signer').getByRole('heading', { name: TITLE })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(readMessages(page)).toHaveCount(0);
});

test('@critical a page on an origin that was never stored cannot frame the signer page', async ({ page }) => {
  const { signerURL } = await createRequest();
  const blocked = page.waitForEvent('console', (message) => message.text().includes('frame-ancestors'));
  await page.goto(`${STRANGER}#signer=${encodeURIComponent(signerURL)}`);
  await blocked;
  await expect(page.frameLocator('#signer').getByRole('heading', { name: TITLE })).toHaveCount(0);
});
