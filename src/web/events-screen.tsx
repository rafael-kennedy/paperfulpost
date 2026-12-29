// The mode's events of the last 30 days, in log order, oldest first, each
// with resend.
import { Link } from 'react-router';
import type { Mode } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import { eventViewSchema, type EventView } from '@/events/events-shared';
import { Button } from '@/ui/button';
import { PageTitle } from '@/web/app-shell';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';
import { formatTime } from '@/web/format-values';
import { ListSection } from '@/web/list-section';
import { ResendButton } from '@/web/resend-button';
import { buildModeHref, useMode } from '@/web/use-mode';
import { usePagedList } from '@/web/use-paged-list';

// The object the event is about: a request links to its page.
function EventSubject({ mode, event }: { mode: Mode; event: EventView }) {
  const subject = event.data.object;
  if (subject?.id === undefined) return null;
  if (subject.object !== 'signature_request') return subject.id;
  return <Link to={buildModeHref(`${DASHBOARD_PATHS.requests}/${subject.id}`, mode)}>{subject.id}</Link>;
}

function EventsPanel({ mode }: { mode: Mode }) {
  const list = usePagedList<EventView>({ mode, path: '/v1/events', entry: eventViewSchema });
  const rows = list.entries.map((event) => ({
    id: event.id,
    cells: [
      <code key="type">{event.type}</code>,
      formatTime(event.created),
      <EventSubject key="subject" mode={mode} event={event} />,
      <ResendButton key="resend" mode={mode} eventID={event.id} />,
    ],
  }));
  return (
    <div className="flex flex-col gap-4">
      <p className="text-ink-soft">{readCopy('COPY_DASH_EVENTS_NOTE')}</p>
      <Button tone="secondary" size="small" onClick={() => void list.reload()}>{readCopy('COPY_DASH_REFRESH')}</Button>
      <ListSection
        list={list}
        label="COPY_DASH_NAV_EVENTS"
        empty="COPY_DASH_EVENTS_EMPTY"
        columns={['COPY_DASH_EVENTS_TYPE', 'COPY_DASH_CREATED', 'COPY_DASH_EVENTS_ABOUT', 'COPY_DASH_ACTIONS']}
        rows={rows}
      />
    </div>
  );
}

export function EventsScreen() {
  const mode = useMode();
  return (
    <>
      <PageTitle>{readCopy('COPY_DASH_NAV_EVENTS')}</PageTitle>
      <EventsPanel key={mode} mode={mode} />
    </>
  );
}
