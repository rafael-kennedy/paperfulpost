// Signature requests of the mode, newest first, filtered by status and by
// the day created.
import { useState } from 'react';
import { Link } from 'react-router';
import type { Mode } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import { REQUEST_STATUSES, requestViewSchema, type RequestView } from '@/requests/requests-shared';
import { Field, SelectInput, TextInput } from '@/ui/form-controls';
import { PageTitle } from '@/web/app-shell';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';
import { formatCents, formatTime } from '@/web/format-values';
import { ListSection } from '@/web/list-section';
import { REQUEST_STATUS_COPY } from '@/web/request-labels';
import { buildModeHref, useMode } from '@/web/use-mode';
import { usePagedList } from '@/web/use-paged-list';

type Filters = { readonly status: string; readonly from: string; readonly to: string };

// Days are read as UTC, the whole day included at each end.
function buildQuery({ status, from, to }: Filters): Record<string, string> {
  return {
    ...(status === '' ? {} : { status }),
    ...(from === '' ? {} : { 'created[gte]': `${from}T00:00:00Z` }),
    ...(to === '' ? {} : { 'created[lte]': `${to}T23:59:59.999Z` }),
  };
}

function FilterBar({ filters, onChange }: { filters: Filters; onChange: (filters: Filters) => void }) {
  return (
    <div className="flex flex-wrap gap-4">
      <Field label={readCopy('COPY_DASH_STATUS')}>
        {({ id }) => (
          <SelectInput id={id} value={filters.status} onChange={(event) => onChange({ ...filters, status: event.target.value })}>
            <option value="">{readCopy('COPY_DASH_REQUESTS_ANY_STATUS')}</option>
            {REQUEST_STATUSES.map((status) => <option key={status} value={status}>{readCopy(REQUEST_STATUS_COPY[status])}</option>)}
          </SelectInput>
        )}
      </Field>
      <Field label={readCopy('COPY_DASH_REQUESTS_FROM')}>
        {({ id }) => <TextInput id={id} type="date" value={filters.from} onChange={(event) => onChange({ ...filters, from: event.target.value })} />}
      </Field>
      <Field label={readCopy('COPY_DASH_REQUESTS_TO')}>
        {({ id }) => <TextInput id={id} type="date" value={filters.to} onChange={(event) => onChange({ ...filters, to: event.target.value })} />}
      </Field>
    </div>
  );
}

function RequestsPanel({ mode }: { mode: Mode }) {
  const [filters, setFilters] = useState<Filters>({ status: '', from: '', to: '' });
  const list = usePagedList<RequestView>({ mode, path: '/v1/signature_requests', filters: buildQuery(filters), entry: requestViewSchema });
  const rows = list.entries.map((request) => ({
    id: request.id,
    cells: [
      <Link key="id" to={buildModeHref(`${DASHBOARD_PATHS.requests}/${request.id}`, mode)}>{request.id}</Link>,
      formatTime(request.created),
      request.status_detail === null ? readCopy(REQUEST_STATUS_COPY[request.status]) : `${readCopy(REQUEST_STATUS_COPY[request.status])} (${request.status_detail})`,
      request.options.delivery,
      formatCents(request.price.total),
    ],
  }));
  return (
    <div className="flex flex-col gap-6">
      <FilterBar filters={filters} onChange={setFilters} />
      <ListSection
        list={list}
        label="COPY_DASH_NAV_REQUESTS"
        empty="COPY_DASH_REQUESTS_EMPTY"
        columns={['COPY_DASH_REQUESTS_ID', 'COPY_DASH_CREATED', 'COPY_DASH_STATUS', 'COPY_DASH_REQUESTS_DELIVERY', 'COPY_DASH_REQUESTS_PRICE']}
        rows={rows}
      />
    </div>
  );
}

export function RequestsScreen() {
  const mode = useMode();
  return (
    <>
      <PageTitle>{readCopy('COPY_DASH_NAV_REQUESTS')}</PageTitle>
      <RequestsPanel key={mode} mode={mode} />
    </>
  );
}
