// The /survey route's work (plan 0002, Revision: streaming upload and
// incremental stamping): one streaming pass, the cross-reference view,
// the skeleton, and today's inspection of the skeleton, then the page
// guards. An incremental verdict
// carries the skeleton bundle the API stores; anything the incremental
// path cannot carry safely is a rewrite verdict with its reason.
import { MAX_PDF_BYTES } from '@/files/files-shared';
import { buildSkeleton } from '@/pdf-worker/build-skeleton';
import { countPageGuards } from '@/pdf-worker/count-content-guards';
import { inspectPDF, type CheckedPDF } from '@/pdf-worker/inspect-pdf';
import {
  encodeSkeletonBundle, encodeSurveyAnswer, MAX_GUARD_DEPTH, PDF_PARAM, type RewriteReason, type SkeletonPageMap,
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

function addGuards(pageMap: SkeletonPageMap, checked: CheckedPDF): SkeletonPageMap | null {
  const guards = countPageGuards(checked.document);
  if (guards.length !== pageMap.pages.length || guards.some((guard) => guard.textOpen || guard.surplus > MAX_GUARD_DEPTH)) return null;
  return { ...pageMap, pages: pageMap.pages.map((page, index) => ({ ...page, guards: { surplus: guards[index]?.surplus ?? 0, open: guards[index]?.open ?? 0 } })) };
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
  const checked = await inspectPDF(built.skeleton.bytes, PDF_PARAM);
  if (checked.inspected.pageCount !== built.skeleton.pageMap.pages.length) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  const pageMap = addGuards(built.skeleton.pageMap, checked);
  if (pageMap === null) return rewrite(new Set(['content_unbalanced']));
  return encodeSurveyAnswer({ verdict: 'incremental', inspected: checked.inspected }, encodeSkeletonBundle(pageMap, built.skeleton.bytes));
}
