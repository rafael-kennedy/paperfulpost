// Approves a test key an agent asked for, from the link the agent gave.
// Always test mode, whatever the dashboard's switch says.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { keyApprovalViewSchema } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { Notice } from '@/ui/notice';
import { forgetKeyApproval, readKeyApproval } from '@/web/after-sign-in-browser';
import { dashboardAPI } from '@/web/api-client';
import { PageTitle } from '@/web/app-shell';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';
import { ErrorNotice } from '@/web/error-notice';
import { useAction } from '@/web/use-action';

function ApprovalError({ code }: { code: string | null }) {
  if (code !== 'link_invalid') return <ErrorNotice code={code} />;
  return <Notice tone="danger" title={readCopy('COPY_DASH_APPROVE_LINK_INVALID')}>{readCopy('COPY_DASH_APPROVE_LINK_INVALID_HELP')}</Notice>;
}

function Approval({ approval }: { approval: string }) {
  const opened = useQuery({
    queryKey: ['api_key_approval', approval],
    queryFn: async () => dashboardAPI.post({ mode: 'test', path: '/api_key_approvals/read', body: { approval } }, keyApprovalViewSchema),
  });
  const approve = useAction(async () => dashboardAPI.post({ mode: 'test', path: '/api_key_approvals/approve', body: { approval } }, keyApprovalViewSchema));
  const [approved, setApproved] = useState(false);
  const onApprove = async () => {
    const answer = await approve.run(undefined);
    if (answer.kind === 'ok') setApproved(true);
  };
  if (opened.data === undefined) return <p>{readCopy('COPY_DASH_LOADING')}</p>;
  if (opened.data.kind === 'error') return <ApprovalError code={opened.data.code} />;
  if (approved) {
    return (
      <Notice tone="success" title={readCopy('COPY_DASH_APPROVE_DONE')}>
        <p>{readCopy('COPY_DASH_APPROVE_DONE_NEXT')}</p>
        <Link to={DASHBOARD_PATHS.keys}>{readCopy('COPY_DASH_NAV_KEYS')}</Link>
      </Notice>
    );
  }
  const { name, hint } = opened.data.value;
  return (
    <div className="flex max-w-xl flex-col items-start gap-4">
      <dl className="flex flex-col gap-3">
        <div>
          <dt className="text-sm text-ink-soft">{readCopy('COPY_DASH_KEYS_NAME')}</dt>
          <dd className="break-all">{name}</dd>
        </div>
        <div>
          <dt className="text-sm text-ink-soft">{readCopy('COPY_DASH_KEYS_HINT')}</dt>
          <dd><code>{hint}</code></dd>
        </div>
      </dl>
      <p>{readCopy('COPY_DASH_APPROVE_WARNING')}</p>
      <ApprovalError code={approve.errorCode} />
      <Button busy={approve.busy} onClick={() => void onApprove()}>{readCopy('COPY_DASH_APPROVE_SUBMIT')}</Button>
    </div>
  );
}

export function KeyApprovalScreen() {
  const approval = readKeyApproval(useLocation().hash);
  useEffect(forgetKeyApproval, []);
  return (
    <>
      <PageTitle>{readCopy('COPY_DASH_APPROVE_TITLE')}</PageTitle>
      {approval === null ? <ApprovalError code="link_invalid" /> : <Approval key={approval} approval={approval} />}
    </>
  );
}
