// The /survey route's work (plan 0002, Revision: streaming upload and
// incremental stamping): one streaming pass, the cross-reference view,
// the skeleton, today's inspection of the skeleton and the same text read
// the stamp makes of it, then the size of the content the tail will carry
// in its wrapper forms and the states each page pops that it did not push. An incremental verdict carries the skeleton bundle
// the API stores; anything the incremental path cannot carry safely is a
// rewrite verdict with its reason.
import { MAX_PDF_BYTES } from '@/files/files-shared';
import { buildSkeleton, type Skeleton } from '@/pdf-worker/build-skeleton';
import { inspectPDF, type CheckedPDF } from '@/pdf-worker/inspect-pdf';
import { countPageSurplus } from '@/pdf-worker/count-surplus-restores';
import { readFormContent } from '@/pdf-worker/read-form-content';
import { readPDFLayout } from '@/pdf-worker/read-pdf-layout';
import {
  encodeSkeletonBundle, encodeSurveyAnswer, MAX_SURPLUS_RESTORES, MAX_TAIL_CONTENT_BYTES, PDF_PARAM, type RewriteReason, type SkeletonPageMap,
} from '@/pdf-worker/pdf-worker-contract';
import { createNameCheck, surveyPass } from '@/pdf-worker/survey-pdf-stream';
import { buildXrefView } from '@/pdf-worker/survey-xref-view';
import { createParamError } from '@/errors/app-error';

// The first reason found, in this order: encryption is refused outright,
// so it is reported before anything else.
const REASON_ORDER: readonly RewriteReason[] = [
  'encrypted', 'active_content', 'signature', 'external_data', 'broken_structure', 'hybrid_xref', 'unsupported_filter', 'user_unit', 'too_complex', 'content_unbalanced',
];

function rewrite(reasons: ReadonlySet<RewriteReason>): Uint8Array {
  const reason = REASON_ORDER.find((candidate) => reasons.has(candidate)) ?? 'broken_structure';
  return encodeSurveyAnswer({ verdict: 'rewrite', reason }, new Uint8Array(0));
}

// The tail carries each page's content in its wrapper form: still
// encoded for one stream, a decoded join (compressed again, never larger
// than this but for a few bytes of framing) for several.
function fitsTail(checked: CheckedPDF): boolean {
  const { context } = checked.document;
  let total = 0;
  for (const page of checked.document.getPages()) {
    total += readFormContent(context, page).bytes.length;
    if (total > MAX_TAIL_CONTENT_BYTES) return false;
  }
  return true;
}

function addSurplus(pageMap: SkeletonPageMap, checked: CheckedPDF): SkeletonPageMap | null {
  const counts = countPageSurplus(checked.document);
  if (counts.length !== pageMap.pages.length || counts.some((count) => count > MAX_SURPLUS_RESTORES)) return null;
  return { ...pageMap, pages: pageMap.pages.map((page, index) => ({ ...page, surplus: counts[index] ?? 0 })) };
}

export async function surveyPDF(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const pass = await surveyPass(body, MAX_PDF_BYTES);
  const { reasons } = pass;
  const passed = reasons.size === 0;
  // Every object stream is read here, so its names are checked too. A
  // pass that already failed leaves the view incomplete, so the view's
  // own reason would only hide the pass's.
  const viewed = buildXrefView(pass, createNameCheck(reasons));
  if ('reason' in viewed && passed) reasons.add(viewed.reason);
  if (reasons.size > 0 || !('view' in viewed)) return rewrite(reasons);
  if (viewed.view.trailers.some((trailer) => trailer.entries.has('Encrypt'))) return rewrite(new Set(['encrypted']));
  const built = buildSkeleton(viewed.view);
  if ('reason' in built) return rewrite(new Set([built.reason]));
  return answerSkeleton(built.skeleton);
}

// The skeleton through today's inspection and text read, then what the
// tail needs of each page.
async function answerSkeleton(skeleton: Skeleton): Promise<Uint8Array> {
  const checked = await inspectPDF(skeleton.bytes, PDF_PARAM);
  if (checked.inspected.pageCount !== skeleton.pageMap.pages.length) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  // The stamp reads the skeleton's text as /skeleton/fields and
  // /skeleton/stamp will: a file it cannot read is refused here, at
  // upload, not at create (verify-24, V24-4).
  const layout = await readPDFLayout(checked.analysisCopy, PDF_PARAM);
  if (layout.pages.length !== checked.inspected.pageCount) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  if (!fitsTail(checked)) return rewrite(new Set(['too_complex']));
  const pageMap = addSurplus(skeleton.pageMap, checked);
  if (pageMap === null) return rewrite(new Set(['content_unbalanced']));
  return encodeSurveyAnswer({ verdict: 'incremental', inspected: checked.inspected }, encodeSkeletonBundle(pageMap, skeleton.bytes));
}
