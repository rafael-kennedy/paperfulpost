// Rule 10: every column carries a classification token. The map type is
// keyed by the table's columns, so a missing or extra column fails typecheck.
import type { Table } from 'drizzle-orm';

export type Classification = 'public' | 'internal' | 'confidential' | 'restricted';

export type ColumnClassifications<T extends Table> = {
  readonly [K in keyof T['_']['columns']]: { readonly classification: Classification };
};

export type ClassifiedTable = {
  readonly table: Table;
  readonly columns: Readonly<Record<string, { readonly classification: Classification }>>;
};

export function classifyTable<T extends Table>(
  table: T,
  columns: ColumnClassifications<T>,
): ClassifiedTable {
  return { table, columns };
}
