import type { ReactNode } from 'react';

export type FigureTableColumn = { readonly label: ReactNode; readonly align?: 'start' | 'end' };

// A plain table of figures: header row, then rows of cells. Columns marked
// `end` hold numbers and line up on the right.
export function FigureTable({ caption, columns, rows }: { readonly caption?: ReactNode; readonly columns: readonly FigureTableColumn[]; readonly rows: readonly (readonly ReactNode[])[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="figures w-full border-collapse text-base">
        {caption === undefined ? null : <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th key={index} scope="col" className={`border-b border-ink px-3 py-2 text-sm font-semibold text-ink-soft ${column.align === 'end' ? 'text-right' : 'text-left'}`}>{column.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} className={`border-b border-rule px-3 py-3 align-top ${columns[cellIndex]?.align === 'end' ? 'text-right' : 'text-left'}`}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
