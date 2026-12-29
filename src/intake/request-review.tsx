// One request of a claimed intake as its review or the look at its ink
// sees it: its pages beside our stamped ones, and the form the step ends
// with.
import { useEffect, useState, type ReactNode } from 'react';
import { intakeAPI, type IntakeState } from '@/intake/intake-api-client';
import { INTAKE_RENDERER_PATH, type CheckSheet } from '@/intake/intake-shared';
import { PageComparison, usePageImages } from '@/intake/page-comparison';
import { useRenderer } from '@/intake/use-renderer-browser';
import { StaffError } from '@/web/staff-error';

type Props = {
  readonly intake: IntakeState;
  readonly requestID: string;
  readonly footer: (sheet: CheckSheet) => ReactNode;
};

export function RequestReview({ intake, requestID, footer }: Props) {
  const [sheet, setSheet] = useState<CheckSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void intakeAPI.readCheckSheet(intake.id, requestID).then((answer) => {
      if (answer.kind === 'ok') setSheet(answer.value);
      else setError(answer.code);
    });
  }, [intake.id, requestID]);
  const renderer = useRenderer();
  const images = usePageImages(renderer, intake, sheet);
  return (
    <section className="grid gap-3 border-t border-rule pt-2" data-request={requestID}>
      <p className="font-medium">{requestID}</p>
      <StaffError code={error} />
      {sheet?.pages.map((page) => (
        <PageComparison key={page.scan_page} images={images} scanPage={page.scan_page}
          fields={sheet.fields.filter((field) => field.page === page.page).map((field) => field.position)} />
      ))}
      {sheet === null ? null : footer(sheet)}
      <iframe ref={renderer.frame} src={INTAKE_RENDERER_PATH} sandbox="allow-scripts" title="renderer" hidden />
    </section>
  );
}
