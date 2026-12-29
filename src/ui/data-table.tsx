import type { ReactNode } from 'react';

export type DataRow = { readonly id: string; readonly cells: readonly ReactNode[] };

// A table of records, scrolling sideways on a narrow screen.
export function DataTable({ label, columns, rows }: { label: string; columns: readonly string[]; rows: readonly DataRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table aria-label={label} className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-rule-strong">
            {columns.map((column) => <th key={column} scope="col" className="py-2 pr-4 font-semibold">{column}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-rule align-top">
              {row.cells.map((cell, index) => <td key={columns[index] ?? index} className="py-2 pr-4">{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
