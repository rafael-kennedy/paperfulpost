// A request's custody record, oldest first, with the signed receipt and its
// addenda to download for traceability accounts.
import { useQuery } from '@tanstack/react-query';
import type { Mode } from '@/accounts/accounts-shared';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { custodyTimelineViewSchema, type CustodyTimelineView } from '@/receipts/receipts-shared';
import { Button } from '@/ui/button';
import { DataTable } from '@/ui/data-table';
import { dashboardAPI } from '@/web/api-client';
import { ErrorNotice } from '@/web/error-notice';
import { formatTime } from '@/web/format-values';
import { saveTextFile } from '@/web/save-text-file';

type Entry = CustodyTimelineView['events'][number];

const COLUMNS: readonly CopyKey[] = ['COPY_DASH_CUSTODY_SEQ', 'COPY_DASH_CREATED', 'COPY_DASH_EVENTS_TYPE', 'COPY_DASH_CUSTODY_ACTOR', 'COPY_DASH_CUSTODY_HASH'];

const ACTORS: Record<Entry['actor'], CopyKey> = {
  account: 'COPY_DASH_ACTOR_ACCOUNT', staff: 'COPY_DASH_ACTOR_STAFF', carrier: 'COPY_DASH_ACTOR_CARRIER', system: 'COPY_DASH_ACTOR_SYSTEM',
};

function describeReview(review: NonNullable<Entry['correction']>['value']): string {
  return review.blank_fields.length === 0 ? review.answer : `${review.answer} (${review.blank_fields.join(', ')})`;
}

function describeEntry(entry: Entry): string {
  if (entry.correction === null) return entry.type;
  const { value, previous } = entry.correction;
  return readCopy('COPY_DASH_CUSTODY_CORRECTION', { seq: entry.corrects_seq ?? 0, value: describeReview(value), previous: describeReview(previous) });
}

function ReceiptDownloads({ requestID, timeline }: { requestID: string; timeline: CustodyTimelineView }) {
  const { receipt, receipt_addenda: addenda } = timeline;
  if (receipt === null) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="small" onClick={() => saveTextFile(`${requestID}-receipt.jws`, receipt)}>{readCopy('COPY_DASH_RECEIPT_DOWNLOAD')}</Button>
      {addenda.map((addendum, index) => (
        <Button key={addendum} tone="secondary" size="small" onClick={() => saveTextFile(`${requestID}-addendum-${String(index + 1)}.jws`, addendum)}>
          {readCopy('COPY_DASH_RECEIPT_ADDENDUM', { number: index + 1 })}
        </Button>
      ))}
    </div>
  );
}

export function CustodyTimeline({ mode, requestID }: { mode: Mode; requestID: string }) {
  const timeline = useQuery({
    queryKey: ['custody', mode, requestID],
    queryFn: async () => dashboardAPI.get({ mode, path: `/v1/signature_requests/${requestID}/custody_events` }, custodyTimelineViewSchema),
  });
  if (timeline.data === undefined) return <p>{readCopy('COPY_DASH_LOADING')}</p>;
  if (timeline.data.kind === 'error') return <ErrorNotice code={timeline.data.code} />;
  const rows = timeline.data.value.events.map((entry) => ({
    id: String(entry.seq),
    cells: [
      entry.seq,
      formatTime(entry.created),
      describeEntry(entry),
      entry.role === null ? readCopy(ACTORS[entry.actor]) : `${readCopy(ACTORS[entry.actor])} (${entry.role})`,
      entry.hash === null ? '' : <code key="hash" title={entry.hash}>{entry.hash.slice(0, 12)}</code>,
    ],
  }));
  return (
    <div className="flex flex-col gap-3">
      <ReceiptDownloads requestID={requestID} timeline={timeline.data.value} />
      <DataTable
        label={readCopy('COPY_DASH_CUSTODY_TITLE')}
        columns={COLUMNS.map((column) => readCopy(column))}
        rows={rows}
      />
    </div>
  );
}
