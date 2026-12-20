// Cursor pagination over (created_at, id), or over a list's own position
// columns then id (the event log: plan 0002, Deviations, "Event log
// position") (api.md, Pagination): limit,
// starting_after or ending_before, and has_more. A cursor is an object ID
// the same key can see; anything else is parameter_invalid.
//
// The cursor row's position is read inside the query, never through a JS
// Date: Postgres keeps microseconds and a Date keeps milliseconds, so a
// round trip would repeat the cursor row or skip its neighbours (V3-3).
import { asc, desc, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, AnyPgTable } from 'drizzle-orm/pg-core';
import { createParamError } from '@/errors/app-error';

export type PageQuery = { readonly limit: number; readonly starting_after?: string | undefined; readonly ending_before?: string | undefined };
export type PageSource<Row> = {
  // The list's natural direction: newest first for most lists, oldest
  // first for the event log, which polling reads forward (api.md, Webhooks).
  readonly direction: 'asc' | 'desc';
  readonly table: AnyPgTable;
  // The sort key, most significant first, then id, which makes it unique.
  readonly columns: { readonly position: readonly AnyPgColumn[]; readonly id: AnyPgColumn };
  // Whether the cursor names a row this list could show; each list
  // applies its own filter (a UUID check, deleted rows left out).
  readonly cursorExists: (id: string) => Promise<boolean>;
  readonly select: (cursorCondition: SQL | undefined, orderBy: SQL[], limit: number) => Promise<Row[]>;
};

async function readCursorCondition<Row>(source: PageSource<Row>, cursorID: string | undefined, scan: { readonly direction: 'asc' | 'desc'; readonly param: string }): Promise<SQL | undefined> {
  if (cursorID === undefined) return undefined;
  if (!(await source.cursorExists(cursorID))) throw createParamError('ERR_INVALID_REQUEST', scan.param);
  const key = sql.join([...source.columns.position, source.columns.id], sql`, `);
  // Same table name inside and out: the inner qualified names bind to the
  // subquery's own FROM, and row level security applies to it as well.
  const position = sql`(select ${key} from ${source.table} where ${source.columns.id} = ${cursorID})`;
  return scan.direction === 'desc' ? sql`(${key}) < ${position}` : sql`(${key}) > ${position}`;
}

export async function fetchPage<Row>(page: PageQuery, source: PageSource<Row>): Promise<{ rows: Row[]; hasMore: boolean }> {
  if (page.starting_after !== undefined && page.ending_before !== undefined) throw createParamError('ERR_INVALID_REQUEST', 'ending_before');
  const backward = page.ending_before !== undefined;
  const direction = backward === (source.direction === 'desc') ? 'asc' : 'desc';
  const condition = await readCursorCondition(source, page.starting_after ?? page.ending_before, { direction, param: backward ? 'ending_before' : 'starting_after' });
  const by = direction === 'desc' ? desc : asc;
  const rows = await source.select(condition, [...source.columns.position, source.columns.id].map((column) => by(column)), page.limit + 1);
  const hasMore = rows.length > page.limit;
  const kept = rows.slice(0, page.limit);
  return { rows: backward ? kept.reverse() : kept, hasMore };
}
