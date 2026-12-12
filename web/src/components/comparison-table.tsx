import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatMetric } from './metric-format';
import type { MetricFormatOptions } from './metric-format';

export type ComparisonColumn<Row> = { id: string; header: string } & (
  | ({
      numeric: true;
      value: (row: Row) => number | null | undefined;
    } & MetricFormatOptions)
  | { numeric?: false; render: (row: Row) => ReactNode }
);

type ComparisonTableProps<Row> = {
  caption: string;
  columns: readonly ComparisonColumn<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  rowHeader: string;
  emptyMessage: string;
};

export function ComparisonTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  rowHeader,
  emptyMessage,
}: ComparisonTableProps<Row>) {
  const id = useId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const container = scrollRef.current!;
    const measure = () =>
      setOverflow(container.scrollWidth > container.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    observer.observe(tableRef.current!);
    return () => observer.disconnect();
  }, [columns, rows]);

  if (!columns.some((column) => column.id === rowHeader))
    throw new Error('ComparisonTable requires a matching row-header column.');
  if (new Set(columns.map((column) => column.id)).size !== columns.length)
    throw new Error('ComparisonTable requires unique column identifiers.');
  const keyedRows = rows.map((row) => ({ row, key: rowKey(row) }));
  if (new Set(keyedRows.map(({ key }) => key)).size !== rows.length)
    throw new Error('ComparisonTable requires unique row keys.');

  return (
    <div className="comparison-table">
      <div
        ref={scrollRef}
        className="comparison-scroll"
        tabIndex={overflow ? 0 : undefined}
        role={overflow ? 'region' : undefined}
        aria-labelledby={overflow ? `${id}-caption` : undefined}
      >
        <table
          ref={tableRef}
          aria-describedby={rows.length === 0 ? `${id}-empty` : undefined}
        >
          <caption id={`${id}-caption`}>{caption}</caption>
          <thead>
            <tr>
              {columns.map((column, index) => (
                <th
                  key={column.id}
                  id={`${id}-column-${index}`}
                  scope="col"
                  className={column.numeric ? 'comparison-number' : undefined}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {keyedRows.map(({ row, key }, rowIndex) => (
              <tr key={key}>
                {columns.map((column, columnIndex) => {
                  const isRowHeader = column.id === rowHeader;
                  const Cell = isRowHeader ? 'th' : 'td';
                  const content = column.numeric
                    ? formatMetric(column.value(row), column)
                    : column.render(row);
                  return (
                    <Cell
                      key={column.id}
                      id={isRowHeader ? `${id}-row-${rowIndex}` : undefined}
                      scope={isRowHeader ? 'row' : undefined}
                      headers={`${id}-column-${columnIndex}${isRowHeader ? '' : ` ${id}-row-${rowIndex}`}`}
                      className={
                        column.numeric
                          ? 'comparison-number numeric-data'
                          : undefined
                      }
                    >
                      {content ?? 'Not available'}
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && (
        <p id={`${id}-empty`} className="mt-3 text-secondary">
          {emptyMessage}
        </p>
      )}
    </div>
  );
}
