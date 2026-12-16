// Inserts a generator's row as the database owner (tests and seed only),
// mapping Drizzle property names to column names.
import { getTableColumns, getTableName, type Table } from 'drizzle-orm';
import { createAppError } from '@/errors/app-error';

// Runs SQL as the database owner: tests and the local seed only.
export type OwnerSQL = <Row = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<Row[]>;

function toParameter(value: unknown, dataType: string): unknown {
  if (value instanceof Date) return value.toISOString();
  if (dataType === 'json' && value !== null) return JSON.stringify(value);
  return value;
}

export async function insertGeneratedRow(sql: OwnerSQL, table: Table, row: Readonly<Record<string, unknown>>): Promise<void> {
  const columns = getTableColumns(table);
  const names: string[] = [];
  const values: unknown[] = [];
  for (const [property, value] of Object.entries(row)) {
    const column = columns[property];
    if (column === undefined) throw createAppError('ERR_INTERNAL', `${getTableName(table)}.${property}`);
    if (value === undefined) continue;
    names.push(`"${column.name}"`);
    const dataType = String(column.dataType);
    values.push(toParameter(value, dataType));
  }
  const placeholders = values.map((_value, index) => `$${String(index + 1)}`).join(', ');
  await sql(`insert into "${getTableName(table)}" (${names.join(', ')}) values (${placeholders})`, values);
}
