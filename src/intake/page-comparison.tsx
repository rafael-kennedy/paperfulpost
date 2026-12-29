// Each page this envelope brought of one request, as scanned beside as we
// stamped it, with the signature fields drawn where the stamp put them.
// Both documents are asked for once (each view is audited) and drawn by
// the sandboxed renderer, which alone parses them; the console shows its
// PNGs.
import { useEffect, useState } from 'react';
import { readCopy } from '@/copy/copy-shared';
import {
  findDerivedScanPage, placeFieldOnStampedPage, type CheckSheet, type DocumentView, type DrawnPage, type IntakeAnswer, type PageDrawing,
} from '@/intake/intake-shared';
import type { Renderer } from '@/intake/use-renderer-browser';
import { askDocumentView } from '@/web/document-view-button';
import { staffAPI } from '@/web/staff-api';
import { StaffError } from '@/web/staff-error';

// A page's two pictures, by scan page.
type PageImages = ReadonlyMap<number, { readonly scan: DrawnPage | undefined; readonly stamped: DrawnPage | undefined }>;

type Images = { readonly kind: 'loading' } | { readonly kind: 'ready'; readonly pages: PageImages } | { readonly kind: 'error'; readonly code: string };

async function drawDocument(renderer: Renderer, source: { readonly intakeID: string; readonly view: DocumentView }, pages: readonly PageDrawing[]) {
  const link = await askDocumentView(source.intakeID, source.view);
  if (link.kind === 'error') return link;
  const bytes = await staffAPI.download(link.value.url);
  if (bytes.kind === 'error') return bytes;
  const drawn = await renderer.drawPages(bytes.value, pages);
  return drawn === null ? { kind: 'error', code: 'ERR_INTERNAL' } as const : { kind: 'ok', value: drawn } as const;
}

async function drawRequest(renderer: Renderer, intake: IntakeAnswer, sheet: CheckSheet): Promise<Images> {
  const first = sheet.pages[0];
  if (first === undefined) return { kind: 'ready', pages: new Map() };
  const placed = sheet.fields.map((field) => placeFieldOnStampedPage(field));
  const scanned = sheet.pages.map((page) => ({ number: findDerivedScanPage(intake.pages, sheet.request_id, page.scan_page), rectangles: [] }));
  // The cover sheet comes first, so the caller's page n is page n + 1.
  const stamped = sheet.pages.map((page) => ({ number: page.page + 1, rectangles: placed.filter((field) => field.stampedPage === page.page + 1) }));
  const source = (kind: 'scan' | 'stamped') => ({ intakeID: intake.id, view: { scanPage: first.scan_page, kind } });
  const scans = await drawDocument(renderer, source('scan'), scanned);
  if (scans.kind === 'error') return scans;
  const stamps = await drawDocument(renderer, source('stamped'), stamped);
  if (stamps.kind === 'error') return stamps;
  return { kind: 'ready', pages: new Map(sheet.pages.map((page, index) => [page.scan_page, { scan: scans.value[index], stamped: stamps.value[index] }])) };
}

export function usePageImages(renderer: Renderer, intake: IntakeAnswer, sheet: CheckSheet | null): Images {
  const [images, setImages] = useState<Images>({ kind: 'loading' });
  const loaded = sheet !== null;
  useEffect(() => {
    if (sheet === null) return;
    void drawRequest(renderer, intake, sheet).then(setImages);
  // A tick re-reads the sheet but changes neither document, so they are
  // asked for once.
  }, [intake.id, loaded]);
  return images;
}

function DrawnFigure({ drawn, caption, labels }: { readonly drawn: DrawnPage; readonly caption: string; readonly labels: readonly number[] }) {
  return (
    <figure className="grid content-start gap-1">
      <svg viewBox={`0 0 ${String(drawn.width)} ${String(drawn.height)}`} role="img" aria-label={caption} className="w-full border border-rule">
        <image href={`data:image/png;base64,${drawn.png_base64}`} width={drawn.width} height={drawn.height} />
        {drawn.rectangles.map((rectangle, index) => (
          <g key={labels[index]} data-field={labels[index]}>
            <rect {...rectangle} className="fill-none stroke-ink-red" strokeWidth={3} />
            <text x={rectangle.x + 4} y={rectangle.y - 4} fontSize={20} className="fill-ink-red">{labels[index]}</text>
          </g>
        ))}
      </svg>
      <figcaption className="text-sm text-ink-soft">{caption}</figcaption>
    </figure>
  );
}

type ComparisonProps = { readonly images: Images; readonly scanPage: number; readonly fields: readonly number[] };

export function PageComparison({ images, scanPage, fields }: ComparisonProps) {
  if (images.kind === 'error') return <StaffError code={images.code} />;
  const pair = images.kind === 'ready' ? images.pages.get(scanPage) : undefined;
  if (pair?.scan === undefined || pair.stamped === undefined) return <p className="text-ink-soft">{readCopy('COPY_STAFF_LOADING')}</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <DrawnFigure drawn={pair.scan} caption={readCopy('COPY_STAFF_SCANNED_PAGE', { scan: scanPage })} labels={[]} />
      <DrawnFigure drawn={pair.stamped} caption={readCopy('COPY_STAFF_STAMPED_PAGE', { scan: scanPage })} labels={fields} />
    </div>
  );
}
