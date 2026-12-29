// One request of a claimed intake as a check, attestation or correction
// sees it: its pages beside our stamped ones, each page's controls, its
// fields' controls under it, and what the step ends with. The check sheet
// is read again after every change.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { intakeAPI, type IntakeState } from '@/intake/intake-api-client';
import { INTAKE_RENDERER_PATH, type CheckSheet } from '@/intake/intake-shared';
import { PageComparison, usePageImages } from '@/intake/page-comparison';
import { useRenderer } from '@/intake/use-renderer-browser';
import { StaffError } from '@/web/staff-error';

export type SheetPage = CheckSheet['pages'][number];
export type SheetField = CheckSheet['fields'][number];

type Props = {
  readonly intake: IntakeState;
  readonly requestID: string;
  readonly renderPage?: (page: SheetPage, reload: () => Promise<void>) => ReactNode;
  readonly renderField?: (field: SheetField, reload: () => Promise<void>) => ReactNode;
  readonly footer?: ReactNode;
};

export function RequestReview({ intake, requestID, renderPage, renderField, footer }: Props) {
  const [sheet, setSheet] = useState<CheckSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const answer = await intakeAPI.readCheckSheet(intake.id, requestID);
    setError(answer.kind === 'ok' ? null : answer.code);
    if (answer.kind === 'ok') setSheet(answer.value);
  }, [intake.id, requestID]);
  useEffect(() => {
    void reload();
  }, [reload]);
  const renderer = useRenderer();
  const images = usePageImages(renderer, intake, sheet);
  return (
    <section className="grid gap-3 border-t border-rule pt-2" data-request={requestID}>
      <p className="font-medium">{requestID}</p>
      <StaffError code={error} />
      {sheet?.pages.map((page) => {
        const fields = sheet.fields.filter((field) => field.page === page.page);
        return (
          <div key={page.scan_page} className="grid gap-2">
            <PageComparison images={images} scanPage={page.scan_page} fields={fields.map((field) => field.position)} />
            {renderPage?.(page, reload)}
            {fields.map((field) => <div key={field.position}>{renderField?.(field, reload)}</div>)}
          </div>
        );
      })}
      {footer}
      <iframe ref={renderer.frame} src={INTAKE_RENDERER_PATH} sandbox="allow-scripts" title="renderer" hidden />
    </section>
  );
}
