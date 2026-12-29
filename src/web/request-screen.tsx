// One signature request: its options, price lines, result (the returned
// scan by a short-lived link), postal tracking, metadata and custody record.
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import type { Mode } from '@/accounts/accounts-shared';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { requestViewSchema, scanLinkSchema, type RequestView } from '@/requests/requests-shared';
import { Button } from '@/ui/button';
import { DataTable } from '@/ui/data-table';
import { dashboardAPI } from '@/web/api-client';
import { PageTitle } from '@/web/app-shell';
import { CustodyTimeline } from '@/web/custody-timeline';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';
import { ErrorNotice } from '@/web/error-notice';
import { formatCents, formatTime } from '@/web/format-values';
import { PageSection } from '@/web/page-section';
import { ReleaseConfirm } from '@/web/release-confirm';
import { REQUEST_STATUS_COPY } from '@/web/request-labels';
import { useAction } from '@/web/use-action';
import { buildModeHref, useMode } from '@/web/use-mode';

type LineState = RequestView['price']['lines'][number]['state'];
type Result = NonNullable<RequestView['result']>;

const LINE_STATES: Record<LineState, CopyKey> = {
  refundable: 'COPY_DASH_LINE_REFUNDABLE', settled: 'COPY_DASH_LINE_SETTLED', refunded: 'COPY_DASH_LINE_REFUNDED',
};
const PRICE_COLUMNS: readonly CopyKey[] = ['COPY_DASH_PRICE_LINE', 'COPY_DASH_PRICE_QUANTITY', 'COPY_DASH_PRICE_AMOUNT', 'COPY_DASH_STATUS', 'COPY_DASH_PRICE_SETTLES_ON'];

// Label and value pairs; an empty value is left out.
function Facts({ facts }: { facts: readonly (readonly [CopyKey, string | null])[] }) {
  return (
    <dl className="grid grid-cols-label gap-x-4 gap-y-1">
      {facts.flatMap(([label, value]) => (value === null ? [] : [
        <dt key={`${label}-term`} className="text-ink-soft">{readCopy(label)}</dt>,
        <dd key={`${label}-value`} className="break-all">{value}</dd>,
      ]))}
    </dl>
  );
}

function Summary({ request }: { request: RequestView }) {
  const { options } = request;
  const hold = options.hold_days === null ? options.original : `${options.original}, ${String(options.hold_days)}`;
  return (
    <Facts
      facts={[
        ['COPY_DASH_STATUS', readCopy(REQUEST_STATUS_COPY[request.status])],
        ['COPY_DASH_REQUESTS_DETAIL', request.status_detail],
        ['COPY_DASH_CREATED', formatTime(request.created)],
        ['COPY_DASH_REQUESTS_UPDATED', formatTime(request.updated)],
        ['COPY_DASH_REQUESTS_EXPIRES', formatTime(request.expires_at)],
        ['COPY_DASH_REQUESTS_DELIVERY', options.delivery],
        ['COPY_DASH_REQUESTS_BRANDING', options.branding],
        ['COPY_DASH_REQUESTS_ATTESTATION', readCopy(options.attestation ? 'COPY_DASH_YES' : 'COPY_DASH_NO')],
        ['COPY_DASH_REQUESTS_ORIGINAL', hold],
        ['COPY_DASH_REQUESTS_SCAN_DAYS', String(options.scan_retention_days)],
      ]}
    />
  );
}

function Price({ price }: { price: RequestView['price'] }) {
  const rows = price.lines.map((line) => ({
    id: line.code,
    cells: [line.code, line.quantity, formatCents(line.amount), readCopy(LINE_STATES[line.state]), line.settles_on],
  }));
  return (
    <>
      <DataTable label={readCopy('COPY_DASH_REQUESTS_PRICE')} columns={PRICE_COLUMNS.map((column) => readCopy(column))} rows={rows} />
      <p className="font-semibold">{readCopy('COPY_DASH_PRICE_TOTAL', { amount: formatCents(price.total) })}</p>
    </>
  );
}

function ScanDownload({ mode, requestID }: { mode: Mode; requestID: string }) {
  // A new link each press: it expires after five minutes. The files origin
  // answers it as a download, so the page stays.
  const open = useAction(async (id: string) => {
    const answer = await dashboardAPI.get({ mode, path: `/v1/signature_requests/${id}/scan_link` }, scanLinkSchema);
    if (answer.kind === 'ok') window.location.assign(answer.value.url);
    return answer;
  });
  return (
    <>
      <Button size="small" busy={open.busy} onClick={() => void open.run(requestID)}>{readCopy('COPY_DASH_SCAN_DOWNLOAD')}</Button>
      <ErrorNotice code={open.errorCode} />
    </>
  );
}

function ResultDetails({ mode, request, result }: { mode: Mode; request: RequestView; result: Result }) {
  const { original } = result;
  return (
    <>
      <Facts
        facts={[
          ['COPY_DASH_RESULT_OUTCOME', result.outcome],
          ['COPY_DASH_RESULT_ATTESTATION', result.attestation],
          ['COPY_DASH_RESULT_ORIGINAL', original.state],
          ['COPY_DASH_RESULT_HELD_UNTIL', original.held_until === null ? null : formatTime(original.held_until)],
          ['COPY_DASH_RESULT_RELEASE', original.release?.status ?? null],
        ]}
      />
      {original.release?.status === 'pending' ? <ReleaseConfirm mode={mode} requestID={request.id} releaseID={original.release.id} /> : null}
      {result.scan === null || request.data_deleted ? null : <ScanDownload mode={mode} requestID={request.id} />}
    </>
  );
}

// The outbound letter's tracking, for a mailed request; null otherwise.
function OutboundEvents({ outbound }: { outbound: RequestView['tracking']['outbound'] }) {
  if (outbound === null) return null;
  if (outbound.events.length === 0) return <p className="text-ink-soft">{readCopy('COPY_DASH_POSTAL_NO_EVENTS')}</p>;
  return <ul>{outbound.events.map((event) => <li key={`${event.type}-${event.occurred}`}>{`${formatTime(event.occurred)}: ${event.type}`}</li>)}</ul>;
}

function Postal({ request }: { request: RequestView }) {
  const receivedAt = request.result?.received_at ?? null;
  const tracking = request.result?.original.release?.tracking_number ?? null;
  const { outbound } = request.tracking;
  if (outbound === null && receivedAt === null && tracking === null) return <p className="text-ink-soft">{readCopy('COPY_DASH_POSTAL_NONE')}</p>;
  return (
    <>
      <Facts facts={[['COPY_DASH_POSTAL_RECEIVED', receivedAt === null ? null : formatTime(receivedAt)], ['COPY_DASH_POSTAL_RELEASE_TRACKING', tracking]]} />
      <OutboundEvents outbound={outbound} />
    </>
  );
}

function RequestDetail({ mode, request }: { mode: Mode; request: RequestView }) {
  return (
    <div className="flex flex-col gap-8">
      {request.data_deleted ? <p>{readCopy('COPY_DASH_REQUESTS_DATA_DELETED')}</p> : null}
      <Summary request={request} />
      <PageSection title="COPY_DASH_REQUESTS_PRICE"><Price price={request.price} /></PageSection>
      {request.result === null ? null : <PageSection title="COPY_DASH_RESULT_TITLE"><ResultDetails mode={mode} request={request} result={request.result} /></PageSection>}
      <PageSection title="COPY_DASH_POSTAL_TITLE"><Postal request={request} /></PageSection>
      {Object.keys(request.metadata).length === 0 ? null : (
        <PageSection title="COPY_DASH_REQUESTS_METADATA"><pre className="overflow-x-auto text-sm">{JSON.stringify(request.metadata, null, 2)}</pre></PageSection>
      )}
      <PageSection title="COPY_DASH_CUSTODY_TITLE"><CustodyTimeline mode={mode} requestID={request.id} /></PageSection>
    </div>
  );
}

export function RequestScreen() {
  const mode = useMode();
  const { id = '' } = useParams();
  const request = useQuery({
    queryKey: ['request', mode, id],
    queryFn: async () => dashboardAPI.get({ mode, path: `/v1/signature_requests/${encodeURIComponent(id)}` }, requestViewSchema),
  });
  return (
    <>
      <p className="mb-2"><Link to={buildModeHref(DASHBOARD_PATHS.requests, mode)}>{readCopy('COPY_DASH_REQUESTS_BACK')}</Link></p>
      <PageTitle><span className="break-all">{id}</span></PageTitle>
      {request.data === undefined ? <p>{readCopy('COPY_DASH_LOADING')}</p> : null}
      {request.data?.kind === 'error' ? <ErrorNotice code={request.data.code} /> : null}
      {request.data?.kind === 'ok' ? <RequestDetail mode={mode} request={request.data.value} /> : null}
    </>
  );
}
