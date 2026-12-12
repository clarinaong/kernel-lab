import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { ComparisonTable } from '../src/components/comparison-table';
import type { ComparisonColumn } from '../src/components/comparison-table';

const disconnect = vi.fn();
beforeEach(() => {
  disconnect.mockClear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect = disconnect;
    },
  );
});

type Row = {
  id: string;
  name: string;
  ticks: number | null;
  rate?: number;
  description?: string;
};
const columns: readonly ComparisonColumn<Row>[] = Object.freeze([
  { id: 'name', header: 'Algorithm', render: (row) => row.name },
  {
    id: 'ticks',
    header: 'Mean waiting (simulated ticks)',
    numeric: true,
    format: 'ticks',
    value: (row) => row.ticks,
  },
  {
    id: 'rate',
    header: 'Hit rate',
    numeric: true,
    format: 'percentage',
    value: (row) => row.rate,
  },
  {
    id: 'description',
    header: 'Description',
    render: (row) => row.description,
  },
]);
const rows: readonly Row[] = Object.freeze([
  Object.freeze({
    id: 'b',
    name: 'Second algorithm',
    ticks: 0,
    rate: 0.75,
    description: 'A description',
  }),
  Object.freeze({ id: 'a', name: 'First algorithm', ticks: 8.3333 }),
]);
const props = {
  caption: 'Algorithm comparison',
  columns,
  rows,
  rowKey: (row: Row) => row.id,
  rowHeader: 'name',
  emptyMessage: 'No results are available yet.',
};

test('caption, column headers, row headers, explicit cell relationships and caller row order', () => {
  render(<ComparisonTable {...props} />);
  const table = screen.getByRole('table', { name: props.caption });
  const headers = within(table).getAllByRole('columnheader');
  expect(headers.map((header) => header.textContent)).toEqual(
    columns.map((column) => column.header),
  );
  for (const header of headers) expect(header).toHaveAttribute('scope', 'col');
  expect(
    within(table)
      .getAllByRole('rowheader')
      .map((header) => header.textContent),
  ).toEqual(rows.map((row) => row.name));
  for (const row of within(table).getAllByRole('row').slice(1)) {
    const header = within(row).getByRole('rowheader');
    expect(header).toHaveAttribute('scope', 'row');
    expect(header).toHaveAttribute('headers', headers[0].id);
    for (const [index, cell] of within(row).getAllByRole('cell').entries())
      expect(cell).toHaveAttribute(
        'headers',
        `${headers[index + 1].id} ${header.id}`,
      );
  }
});

test('numeric formatting, actual zero and missing results use established presentation', () => {
  render(<ComparisonTable {...props} />);
  const first = screen.getByRole('row', { name: /Second algorithm/ });
  expect(within(first).getByRole('cell', { name: '0' })).toBeVisible();
  expect(within(first).getByRole('cell', { name: '75%' })).toBeVisible();
  expect(
    within(screen.getByRole('row', { name: /First algorithm/ })).getByRole(
      'cell',
      { name: '8.33' },
    ),
  ).toBeVisible();
  expect(screen.getAllByRole('cell', { name: 'Not available' })).toHaveLength(
    2,
  );
});

function Counter({ name }: { name: string }) {
  const [count, setCount] = useState(0);
  return (
    <button onClick={() => setCount(count + 1)}>
      {name}: {count}
    </button>
  );
}

test('typed custom renderers and stable keys preserve row identity through reordering', () => {
  const custom: ComparisonColumn<Row>[] = [
    columns[0],
    {
      id: 'custom',
      header: 'Action',
      render: (row) => <Counter name={row.name} />,
    },
  ];
  const { rerender } = render(<ComparisonTable {...props} columns={custom} />);
  fireEvent.click(screen.getByRole('button', { name: 'Second algorithm: 0' }));
  rerender(
    <ComparisonTable {...props} columns={custom} rows={[rows[1], rows[0]]} />,
  );
  expect(
    screen.getAllByRole('rowheader').map((header) => header.textContent),
  ).toEqual(['First algorithm', 'Second algorithm']);
  expect(
    screen.getByRole('button', { name: 'Second algorithm: 1' }),
  ).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'First algorithm: 0' }),
  ).toBeVisible();
  expect(rows.map((row) => row.id)).toEqual(['b', 'a']);
});

test('empty results keep the caption and headers with a caller message and no fabricated body rows', () => {
  render(<ComparisonTable {...props} rows={[]} />);
  const table = screen.getByRole('table', { name: props.caption });
  expect(table).toHaveAccessibleDescription(props.emptyMessage);
  expect(screen.getByText(props.emptyMessage)).toBeVisible();
  expect(within(table).getAllByRole('row')).toHaveLength(1);
  expect(within(table).queryByRole('rowheader')).not.toBeInTheDocument();
  expect(within(table).queryByRole('cell')).not.toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('a row-header column can appear after a numeric column; tables have distinct header IDs', () => {
  render(
    <>
      <ComparisonTable {...props} columns={[columns[1], columns[0]]} />
      <ComparisonTable {...props} caption="Other comparison" />
    </>,
  );
  const tables = screen.getAllByRole('table');
  const row = within(tables[0]).getAllByRole('row')[1];
  expect(row.firstElementChild?.tagName).toBe('TD');
  expect(row.lastElementChild?.tagName).toBe('TH');
  const ids = tables.flatMap((table) =>
    [...table.querySelectorAll('th')].map((header) => header.id),
  );
  expect(new Set(ids).size).toBe(ids.length);
});

test('no overflow means no additional region or tab stop, and observers disconnect', () => {
  const { unmount } = render(<ComparisonTable {...props} />);
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
  expect(screen.getByRole('table').parentElement).not.toHaveAttribute(
    'tabindex',
  );
  unmount();
  expect(disconnect).toHaveBeenCalledOnce();
});

test('duplicate row keys, duplicate column IDs and missing row-header columns fail clearly', () => {
  expect(() =>
    render(<ComparisonTable {...props} rows={[rows[0], rows[0]]} />),
  ).toThrow('unique row keys');
  expect(() =>
    render(<ComparisonTable {...props} columns={[columns[0], columns[0]]} />),
  ).toThrow('unique column identifiers');
  expect(() =>
    render(<ComparisonTable {...props} rowHeader="missing" />),
  ).toThrow('matching row-header column');
});
