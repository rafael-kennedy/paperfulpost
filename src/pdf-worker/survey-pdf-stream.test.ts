// Plan 0002, Revision: streaming upload and incremental stamping. The
// survey's verdict through the pdf Worker's contract client: a clean file
// is stamped incrementally; anything a viewer could run, fetch, or read
// differently from us goes to the full rewrite with its reason.
import { describe, expect, it } from 'vitest';
import { deflate } from 'pako';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient, type SurveyAnswer } from '@/pdf-worker/pdf-worker-contract';
import { makeOneFontPDF, makeRawPDF } from '@/test-utils/make-font-pdf';

const pdfApp = createPDFApp();
const client = createPDFWorkerClient(async (request) => pdfApp.fetch(request));

const HELVETICA = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
const TEXT = 'BT /F1 12 Tf 72 720 Td (Synthetic text) Tj ET';
const latin1 = new TextDecoder('latin1');
const encodeLatin1 = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0) & 0xff);

// In small chunks, as an upload arrives.
async function survey(bytes: Uint8Array): Promise<SurveyAnswer> {
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      if (at >= bytes.length) controller.close();
      else controller.enqueue(bytes.slice(at, (at += 777)));
    },
  });
  return client.surveyPDF(body, 'file');
}

async function verdictOf(bytes: Uint8Array): Promise<string> {
  const answer = await survey(bytes);
  return answer.verdict === 'rewrite' ? answer.reason : `incremental ${String(answer.inspected.pageCount)}`;
}

// The same text with its offsets kept: a change of the same length.
function swap(bytes: Uint8Array, from: string, to: string): Uint8Array {
  if (from.length !== to.length) throw new TypeError('same length only');
  const text = latin1.decode(bytes);
  if (!text.includes(from)) throw new TypeError(`missing ${from}`);
  return encodeLatin1(text.replace(from, to));
}

// A change in the trailer, after every offset the xref names.
function inTrailer(bytes: Uint8Array, entry: string): Uint8Array {
  return encodeLatin1(latin1.decode(bytes).replace('trailer\n<< ', `trailer\n<< ${entry} `));
}

const clean = (extra: Parameters<typeof makeOneFontPDF>[2] = []) => makeOneFontPDF(HELVETICA, TEXT, extra);

describe('the survey', () => {
  it('stamps a clean file, a pdf-lib file with object streams and a file with a second revision incrementally', async () => {
    const saved = await PDFDocument.create();
    const font = await saved.embedFont(StandardFonts.Helvetica);
    for (let page = 0; page < 3; page += 1) saved.addPage([612, 792]).drawText('Synthetic page', { x: 72, y: 700, font, size: 12 });
    const withStreams = await saved.save({ useObjectStreams: true });
    const original = clean();
    const text = latin1.decode(original);
    const startxref = Number(/startxref\n(\d+)/u.exec(text)?.[1]);
    // Object 4 (the content) redefined in a second revision with its own xref.
    const update = `4 0 obj\n<< /Length 5 >>\nstream\nBT ET\nendstream\nendobj\n`;
    const revised = `${text}${update}xref\n4 1\n${String(original.length).padStart(10, '0')} 00000 n \ntrailer\n<< /Size 6 /Root 1 0 R /Prev ${String(startxref)} >>\nstartxref\n${String(original.length + update.length)}\n%%EOF\n`;
    expect(await Promise.all([clean(), withStreams, encodeLatin1(revised)].map(verdictOf))).toEqual(['incremental 1', 'incremental 3', 'incremental 1']);
  });

  it('sends active content anywhere, escaped or in an object stream, to the rewrite', async () => {
    const files = [
      makeRawPDF(['<< /Type /Catalog /Pages 2 0 R /OpenAction 6 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
        { dictionary: '', data: encodeLatin1(TEXT) }, HELVETICA, '<< /S /JavaScript /JS (synthetic) >>']),
      // Unreachable, and spelled with #xx escapes.
      clean(['<< /S /Java#53cript /J#53 (synthetic) >>']),
      clean([{ dictionary: '/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode', data: deflate('7 0 << /S /Launch /F (synthetic.exe) >>') }]),
    ];
    expect(await Promise.all(files.map(verdictOf))).toEqual(['active_content', 'active_content', 'active_content']);
  });

  it('sends external data, a signature, a hybrid file, an open text object and a damaged structure to the rewrite, and reports encryption first', async () => {
    const base = clean([{ dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 1 1]', data: encodeLatin1('0 0 m') }]);
    const text = latin1.decode(base);
    const xrefAt = text.indexOf('xref\n');
    const files: Readonly<Record<string, Uint8Array>> = {
      external: swap(base, '/BBox [0 0 1 1]', '/F (xxxxxxxxx) '),
      signature: clean(['<< /Type /Sig /ByteRange [0 1 2 3] >>']),
      hybrid: inTrailer(base, '/XRefStm 0'),
      openText: makeOneFontPDF(HELVETICA, 'BT /F1 12 Tf 72 720 Td (x) Tj'),
      // The first object's offset moved by one byte.
      offset: swap(base, '0000000009 00000 n', '0000000010 00000 n'),
      // Text between two objects that is not a comment.
      junk: encodeLatin1(`${text.slice(0, xrefAt)}junk\n${text.slice(xrefAt).replace(/startxref\n\d+/u, `startxref\n${String(xrefAt + 5)}`)}`),
      // An indirect /Length that disagrees with endstream.
      length: makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>', `<< /Length 5 0 R >>\nstream\n0 0 m\nendstream`, '99']),
      encrypted: inTrailer(base, '/Encrypt 9 0 R'),
    };
    const verdicts = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, bytes]) => [name, await verdictOf(bytes)] as const)));
    expect(verdicts).toEqual({
      external: 'external_data', signature: 'signature', hybrid: 'hybrid_xref', openText: 'content_unbalanced',
      offset: 'broken_structure', junk: 'broken_structure', length: 'broken_structure', encrypted: 'encrypted',
    });
  });

  it('refuses a file that is not a PDF, and one of 31 pages', async () => {
    const pages = Array.from({ length: 31 }, (_, index) => `${String(4 + index)} 0 R`).join(' ');
    const many = makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages}] /Count 31 >>`, '<< >>',
      ...Array.from({ length: 31 }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>')]);
    const codes = await Promise.all([encodeLatin1('<html>synthetic</html>'), many].map(async (bytes) => survey(bytes).then(() => 'accepted', (error: unknown) => (error as { code?: string }).code)));
    expect(codes).toEqual(['ERR_FILE_NOT_PDF', 'ERR_PDF_TOO_MANY_PAGES']);
  });
});
