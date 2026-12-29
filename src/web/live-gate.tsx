// Live screens show the go-live checklist until live is unlocked. While
// live mode is switched off for everyone, nothing live answers, so the
// checklist replaces the screen; after that it sits above the screen, which
// is where the live top-up is made.
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import type { GoLiveStatus } from '@/legal/legal-shared';
import { Notice } from '@/ui/notice';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';
import { ErrorNotice } from '@/web/error-notice';
import { useGoLive } from '@/web/use-go-live';
import { buildModeHref, useMode } from '@/web/use-mode';

type ChecklistItem = { readonly done: boolean; readonly label: CopyKey; readonly to: string | null };

function listChecklist(status: GoLiveStatus): readonly ChecklistItem[] {
  // Settings are account-wide, and test mode always answers.
  const settings = DASHBOARD_PATHS.settings;
  return [
    { done: status.checklist.legal_documents, label: 'COPY_DASH_GO_LIVE_LEGAL', to: settings },
    { done: status.checklist.business_profile, label: 'COPY_DASH_GO_LIVE_PROFILE', to: settings },
    { done: status.checklist.live_top_up, label: 'COPY_DASH_GO_LIVE_TOP_UP', to: status.live_mode_enabled ? buildModeHref(DASHBOARD_PATHS.balance, 'live') : null },
  ];
}

export function GoLiveChecklist({ status }: { status: GoLiveStatus }) {
  return (
    <Notice title={readCopy('COPY_DASH_GO_LIVE_TITLE')}>
      <p>{readCopy(status.live_mode_enabled ? 'COPY_DASH_GO_LIVE_INTRO' : 'COPY_DASH_GO_LIVE_CLOSED')}</p>
      <ul className="mt-2 flex flex-col gap-1">
        {listChecklist(status).map((entry) => (
          <li key={entry.label}>
            {entry.to === null || entry.done ? readCopy(entry.label) : <Link to={entry.to}>{readCopy(entry.label)}</Link>}
            <span className="text-ink-soft">{` (${readCopy(entry.done ? 'COPY_DASH_GO_LIVE_DONE' : 'COPY_DASH_GO_LIVE_TODO')})`}</span>
          </li>
        ))}
      </ul>
    </Notice>
  );
}

export function LiveGate({ children }: { children: ReactNode }) {
  const mode = useMode();
  const goLive = useGoLive();
  if (mode === 'test') return children;
  if (goLive.data === undefined) return <p>{readCopy('COPY_DASH_LOADING')}</p>;
  if (goLive.data.kind === 'error') return <ErrorNotice code={goLive.data.code} />;
  const status = goLive.data.value;
  if (status.live_ready && status.live_mode_enabled) return children;
  return (
    <div className="flex flex-col gap-6">
      <GoLiveChecklist status={status} />
      {status.live_mode_enabled ? children : null}
    </div>
  );
}
