// The account user's confirmation that a held original is mailed out. A key
// can only ask for a release; this button, after a step-up, is what sends
// the paper.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Mode } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import { releaseAddressViewSchema, releaseConfirmedSchema } from '@/requests/requests-shared';
import { Notice } from '@/ui/notice';
import { dashboardAPI } from '@/web/api-client';
import { ConfirmButton } from '@/web/confirm-button';
import { QueryResult } from '@/web/query-result';
import { StepUpOutcome } from '@/web/step-up-outcome';
import { useStepUpAction } from '@/web/use-step-up-action';

export function ReleaseConfirm({ mode, requestID, releaseID }: { mode: Mode; requestID: string; releaseID: string }) {
  const queryClient = useQueryClient();
  const confirm = useStepUpAction(
    async (id: string) => dashboardAPI.post({ mode, path: `/original_releases/${id}/confirm` }, releaseConfirmedSchema),
    () => void queryClient.invalidateQueries({ queryKey: ['request', mode, requestID] }),
  );
  const destination = useQuery({
    queryKey: ['release_address', mode, releaseID],
    queryFn: async () => dashboardAPI.get({ mode, path: `/original_releases/${releaseID}/address` }, releaseAddressViewSchema),
  });
  return (
    <Notice title={readCopy('COPY_DASH_RELEASE_TITLE')}>
      <p className="mb-3">{readCopy('COPY_DASH_RELEASE_BODY')}</p>
      <QueryResult answer={destination.data}>
        {({ address }) => (
          <>
            <p className="font-semibold">{readCopy('COPY_DASH_RELEASE_TO')}</p>
            <address className="mb-3 not-italic">
              {[address.name, address.line1, address.line2, `${address.city}, ${address.state} ${address.postal_code}`]
                .filter((line) => line !== undefined && line !== '').map((line, index) => <div key={index}>{line}</div>)}
            </address>
            <ConfirmButton label="COPY_DASH_RELEASE_CONFIRM" confirm="COPY_DASH_RELEASE_CONFIRM_NOW" busy={confirm.busy} onConfirm={() => confirm.run(releaseID)} />
          </>
        )}
      </QueryResult>
      <StepUpOutcome action={confirm} />
    </Notice>
  );
}
