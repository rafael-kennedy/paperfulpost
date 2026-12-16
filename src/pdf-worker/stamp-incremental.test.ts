// Plan 0002, Revision: streaming upload and incremental stamping. The
// survey's verdict and the incremental stamp, through the pdf Worker's
// contract client as the API calls them: the stamped file is the
// caller's original, unchanged, with the tail appended.
import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { getDocumentProxy } from 'unpdf';
import { createPageCode } from '@/crypto/crypto-contract';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient, type StampInstructions, type SurveyAnswer } from '@/pdf-worker/pdf-worker-contract';
import { makeHostilePDF, makePDF, makePlainPDF } from '@/test-utils/make-documents';

const pdfApp = createPDFApp();
const client = createPDFWorkerClient(async (request) => pdfApp.fetch(request));

function codes(count: number): string[] {
  return Array.from({ length: count }, () => createPageCode());
}

function streamOf(bytes: Uint8Array, chunk = 1000): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(at, at + chunk));
      at += chunk;
    },
  });
}

async function survey(bytes: Uint8Array): Promise<SurveyAnswer> {
  return client.surveyPDF(streamOf(bytes), 'file');
}

async function stampAppended(bytes: Uint8Array, instructions: Partial<StampInstructions> & { readonly codes: string[] }): Promise<Uint8Array> {
  const answer = await survey(bytes);
  if (answer.verdict !== 'incremental') throw new TypeError(`expected an incremental verdict, got ${answer.reason}`);
  const tail = await client.stampSkeleton(answer.bundle, { instructions: { mode: 'test', branding: 'standard', requested: [], reference: null, ...instructions }, param: 'file' });
  const whole = new Uint8Array(bytes.length + tail.length);
  whole.set(bytes);
  whole.set(tail, bytes.length);
  return whole;
}

// The hint's page counter, such as "2/4", where pdfjs draws it.
async function readCounters(bytes: Uint8Array, pages: readonly number[]): Promise<string[]> {
  const viewer = await getDocumentProxy(bytes.slice(), { verbosity: 0 });
  const counters: string[] = [];
  for (const number of pages) {
    const items = (await (await viewer.getPage(number)).getTextContent()).items;
    const counter = items.find((run) => 'str' in run && /^\d\/\d$/u.test(run.str));
    counters.push(counter !== undefined && 'str' in counter ? counter.transform.map((value: number) => Math.round(value)).join(' ') : 'missing');
  }
  await viewer.loadingTask.destroy();
  return counters;
}

describe('the incremental stamp', () => {
  it('appends a tail that pdf-lib and pdfjs read as cover sheet, caller pages and signature page, the original bytes unchanged before it', async () => {
    const original = makePlainPDF(2);
    const whole = await stampAppended(original, { codes: codes(3) });
    expect(whole.subarray(0, original.length)).toEqual(original);
    expect((await PDFDocument.load(whole)).getPageCount()).toBe(4);
    const viewer = await getDocumentProxy(whole.slice(), { verbosity: 0 });
    expect(viewer.numPages).toBe(4);
    const text = (await (await viewer.getPage(2)).getTextContent()).items.map((run) => ('str' in run ? run.str : '')).join(' ');
    await viewer.loadingTask.destroy();
    expect(text).toContain('Synthetic test page 1');
  });

  it('ends a file whose last section is an xref stream with an xref stream that pdf-lib and pdfjs follow', async () => {
    const saved = await PDFDocument.create();
    const font = await saved.embedFont(StandardFonts.Helvetica);
    for (let page = 0; page < 2; page += 1) saved.addPage([612, 792]).drawText(`Synthetic page ${String(page + 1)}`, { x: 72, y: 700, font, size: 12 });
    const original = await saved.save({ useObjectStreams: true });
    const whole = await stampAppended(original, { codes: codes(3) });
    expect(new TextDecoder('latin1').decode(whole.subarray(original.length))).toMatch(/\/Type \/XRef /u);
    expect((await PDFDocument.load(whole)).getPageCount()).toBe(4);
    const viewer = await getDocumentProxy(whole.slice(), { verbosity: 0 });
    const text = (await (await viewer.getPage(3)).getTextContent()).items.map((run) => ('str' in run ? run.str : '')).join(' ');
    await viewer.loadingTask.destroy();
    expect(text).toContain('Synthetic page 2');
  });

  it('draws the stamp in the same place on a page whose content leaves q or Q unbalanced', async () => {
    const skew = '0.5 0 0 0.5 100 100 cm ';
    const text = (label: string) => [{ text: `Synthetic ${label} page`, x: 72, y: 700 }];
    const bytes = makePDF([
      { texts: text('balanced') },
      { texts: text('unclosed'), rawOperators: `q q ${skew}` },
      { texts: text('surplus'), rawOperators: `Q Q Q ${skew}` },
    ]);
    const counters = await readCounters(await stampAppended(bytes, { codes: codes(4) }), [2, 3, 4]);
    expect(counters[0]).toMatch(/^6 0 0 6 5\d\d [23]\d$/u);
    expect(counters).toEqual([counters[0], counters[0], counters[0]]);
  });

  it('keeps the 96% shrink on a full page whose content pops more states than it pushed', async () => {
    const corner = (x: number, y: number) => ({ text: 'Synthetic corner text', x, y });
    const full = [corner(470, 40), corner(30, 40), corner(470, 740), corner(30, 740)];
    const whole = await stampAppended(makePDF([{ texts: full, rawOperators: 'Q Q ' }]), { codes: codes(2) });
    const viewer = await getDocumentProxy(whole.slice(), { verbosity: 0 });
    const items = (await (await viewer.getPage(2)).getTextContent()).items;
    await viewer.loadingTask.destroy();
    const first = items.find((run) => 'str' in run && run.str === 'Synthetic corner text');
    // The caller's text at (470, 40) is drawn at 96% of the page.
    expect(first !== undefined && 'transform' in first ? first.transform.map((value: number) => Math.round(value * 100) / 100) : null).toEqual([11.52, 0, 0, 11.52, 451.2, 70.08]);
  });

  it('sends a file with scripts and actions to the full rewrite', async () => {
    const answer = await survey(await makeHostilePDF());
    expect(answer).toMatchObject({ verdict: 'rewrite', reason: 'active_content' });
  });
});
