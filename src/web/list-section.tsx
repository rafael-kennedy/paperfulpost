// The states every list shares: loading, an error, nothing yet, the table
// and the button for the next page.
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { DataTable, type DataRow } from '@/ui/data-table';
import { ErrorNotice } from '@/web/error-notice';

type ListState = {
  readonly loading: boolean;
  readonly errorCode: string | null;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly loadMore: () => void;
};

export function ListSection({ list, label, empty, columns, rows }: {
  list: ListState;
  label: CopyKey;
  empty: CopyKey;
  columns: readonly CopyKey[];
  rows: readonly DataRow[];
}) {
  if (list.loading) return <p>{readCopy('COPY_DASH_LOADING')}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ErrorNotice code={list.errorCode} />
      {rows.length === 0 && list.errorCode === null ? <p className="text-ink-soft">{readCopy(empty)}</p> : null}
      {rows.length === 0 ? null : <DataTable label={readCopy(label)} columns={columns.map((column) => readCopy(column))} rows={rows} />}
      {list.hasMore ? <Button tone="secondary" size="small" busy={list.loadingMore} onClick={list.loadMore}>{readCopy('COPY_DASH_LOAD_MORE')}</Button> : null}
    </div>
  );
}
