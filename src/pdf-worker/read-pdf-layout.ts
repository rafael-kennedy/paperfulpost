// Each page's text and displayed geometry, read with pdfjs (through
// unpdf) for text tags and anchors. pdfjs reads only an analysis copy,
// never a caller's bytes: its caps were measured on exactly these bytes,
// and pdfjs inflates without a cap (unit 0 spike).
import { PDF_PARAM } from '@/pdf-worker/pdf-worker-contract';
import { getDocumentProxy } from 'unpdf';
import { createParamError } from '@/errors/app-error';
import type { AnalysisCopy } from '@/pdf-worker/build-analysis-copy';
import { inspectPDF, type CheckedPDF } from '@/pdf-worker/inspect-pdf';
import { buildPageLayout, type PageLayout, type TextRun } from '@/pdf-worker/build-page-layout';

export type PDFLayout = { readonly pages: readonly PageLayout[] };

type PDFDocumentProxy = Awaited<ReturnType<typeof getDocumentProxy>>;
type PDFTextItems = Awaited<ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['getTextContent']>>['items'];

// pdfjs types a run's transform as any[]; Number makes it a number list.
function readTextRuns(items: PDFTextItems): TextRun[] {
  return items.flatMap((run) => ('str' in run ? [{ str: run.str, transform: run.transform.map(Number), width: run.width, height: run.height, hasEOL: run.hasEOL }] : []));
}

// pdfjs detaches the buffer it is given, so it gets its own copy.
export async function readPDFLayout(copy: AnalysisCopy): Promise<PDFLayout> {
  let document: PDFDocumentProxy;
  try {
    document = await getDocumentProxy(copy.bytes.slice(), { verbosity: 0, disableFontFace: true, useSystemFonts: false, stopAtErrors: true });
  } catch {
    throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  }
  try {
    const pages: PageLayout[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      pages.push(buildPageLayout({ view: page.view, rotate: page.rotate }, readTextRuns(content.items)));
    }
    return { pages };
  } catch {
    throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  } finally {
    await document.loadingTask.destroy();
  }
}

// A PDF inspected and its text read. pdf-lib counted the pages that are
// priced; pdfjs must see the same.
export async function readCheckedLayout(bytes: Uint8Array): Promise<{ readonly checked: CheckedPDF; readonly layout: PDFLayout }> {
  const checked = await inspectPDF(bytes);
  const layout = await readPDFLayout(checked.analysisCopy);
  if (layout.pages.length !== checked.inspected.pageCount) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  return { checked, layout };
}
